import { expect, test } from "bun:test"
import { applyPrivateStatement, canWidenStatement, checkedRegression, lostObservedRole, privateStatement, statementRejection, statementScope } from "@/kilocode/sovereign/private-statement"
import { ownedIntegrationFailure } from "@/kilocode/sovereign/integration-observation"

test("a checked unresolved builtin call binds the enclosing statement, preserves adjacent work, and accepts a model-written replacement", () => {
  const file = "unit.mjs",
    source = [
      "import {open} from 'node:fs/promises'",
      "const builtinFs = 2",
      "export async function save(path) {",
      "  await prepare(path)",
      "  await new Promise(resolve => {",
      "    require('fs').close(1,resolve)",
      "  })",
      "  await finish(path)",
      "}",
    ].join("\n")
  const files = { [file]: source }
  const evidence = {
    failure: "failed check",
    sites: [],
    runtime: [
      {
        failure: "ReferenceError: require is not defined",
        site: { file, line: 6, text: "require('fs').close(1,resolve)" },
      },
    ],
  }
  const target = privateStatement(files, [file], evidence)!
  const previous = { candidate: "regressed", regression: "lost a passing check", failure: "duplicate binding" }
  expect(checkedRegression("other", [previous])).toBeUndefined()
  expect(checkedRegression("regressed", [])).toBeUndefined()
  expect(checkedRegression("regressed", [{ candidate: "regressed", failure: "transport closed" }])).toBeUndefined()
  const repeated = checkedRegression("regressed", [previous])!
  const delivered = { body: "    await release(file)", imports: ["import {release} from './peer.mjs'"] }
  const rejection = statementRejection(target, "retained", delivered, repeated)
  expect(rejection).toMatchObject({ snapshot: "retained", file, start: target.start, end: target.end, ...delivered })
  expect(rejection.failure).toContain("repeated a previously checked regression")
  expect(rejection.failure).toContain("duplicate binding")
  expect([target.from, target.to, target.name]).toEqual([5, 7, "save"])
  expect(target).not.toHaveProperty("refactor")
  const proposed = applyPrivateStatement(target, files, { body: "    await close(file)", imports: ["import { close } from './bridge.mjs'"] })[0].content
  expect(proposed).toContain("await close(file)")
  expect(proposed).toContain("await prepare(path)")
  expect(proposed).toContain("await finish(path)")
  expect(() => applyPrivateStatement(target, { [file]: "stale" }, { codeAction: "import-checked-builtin" })).toThrow()
  expect(() => applyPrivateStatement(target, files, { codeAction: "different" })).toThrow()
  expect(() => applyPrivateStatement(target, files, { body: "x()", imports: ["import('other')"] })).toThrow()
  expect(privateStatement(files, [], evidence)).toBeUndefined()
})

test("a combined check reports only a confirmed owned frame and paths already present in that source", () => {
  const file = "reader.mjs",
    other = "peer.mjs",
    text = "return readFile(target)"
  const files = {
    [file]: [
      "import {join} from 'node:path'",
      "function load(key) {",
      "const pages={'/':'views/view.html'}",
      "const target=join('views', pages[key])",
      text,
      "}",
    ].join("\n"),
    [other]: "throw secret",
  }
  const events = { location: { path: "/", query: false }, events: [{ type: "document", status: 404, path: "/" }] }
  const runtime = [
    {
      failure: "Error: ENOENT: no such file or directory, open 'views/views/view.html'",
      site: { file, line: 5, text },
    },
    { failure: "Error: SECRET-VALUE", site: { file: other, line: 1, text: files[other] } },
  ]
  const facts = { failure: "from combined check", sites: [], runtime, page: events }
  const issue = ownedIntegrationFailure(facts, [file], files)!
  expect(issue.sites).toHaveLength(1)
  expect(issue.sites[0]).toMatchObject({ file, code: "ENOENT", operation: "open", attempted: "views/views/view.html" })
  expect(issue.sites[0].calculation?.literalOperandsMatchingFailedPath.map((r) => r.value)).toEqual([
    "views",
    "views/view.html",
  ])
  expect(JSON.stringify(issue)).not.toContain("SECRET")
  expect(ownedIntegrationFailure(facts, [file], { ...files, [file]: "changed" })).toBeUndefined()
  expect(
    ownedIntegrationFailure(
      { ...facts, runtime: [{ ...runtime[0], failure: "Error: EACCES: access denied, open 'unowned/sentinel'" }] },
      [file],
      files,
    )?.sites[0].attempted,
  ).toBeUndefined()
})

test("observed element names select only a unique source statement and preserve sibling event wiring", () => {
  const js =
    "export function show(node,item) {\n  node.className='row'\n  node.innerHTML='<a>'+item+'</a><label>data</label>'\n  subscribe(node)\n}"
  const facts = {
    failure: "locator timeout",
    sites: [],
    nameSources: [
      {
        role: "link",
        accessibleName: "data",
        control: { tag: "a", children: [] },
        labels: [{ tag: "label", children: [] }],
        labelledBy: [],
        hasAriaLabel: false,
      },
    ],
  }
  const files = { "view.js": js }
  const target = privateStatement(files, ["view.js"], facts)!
  expect([target.from, target.to]).toEqual([3, 3])
  expect(applyPrivateStatement(target, files, { body: "node.textContent=item", imports: [] })[0].content).toBe(
    js.replace(target.previousStatement, "node.textContent=item"),
  )
  expect(privateStatement({ ...files, "other.js": js }, ["view.js", "other.js"], facts)).toBeUndefined()
})


test("a failed local repair can select another checked source location once per snapshot", () => {
  const target = { file: "render.js", name: "format", signature: "format(value)", start: 5, end: 7, from: 25, to: 50, importAt: 0, previousStatement: "return identifier" }
  const scope = statementScope("node assertions.mjs", target)
  const moved = statementScope("node assertions.mjs", { ...target, start: 6, end: 8 })
  expect(canWidenStatement("public source selection", moved, scope, false)).toBe(true)
  expect(canWidenStatement("public source selection", moved, scope, true)).toBe(false)
  expect(canWidenStatement("parser", moved, scope, false)).toBe(false)
  expect(canWidenStatement("public source selection", statementScope("node other.mjs", target), scope, false)).toBe(false)
  expect(canWidenStatement("public source selection", undefined, undefined, false)).toBe(false)
})

test("a public locator retains the observed role when its accessible name still fails", () => {
  const required = { role: "combobox", name: "Region", exact: true }
  const before = {
    failure: "locator timeout",
    sites: [{ file: "forms.cjs", line: 8, text: "await picker.waitFor()" }],
    progress: { file: "forms.cjs", scope: "same public function", steps: [] },
    locator: { required, reportedWithRole: 1, reportedWithExactName: 0, reportedNames: [""] },
  }
  const after = { ...before, locator: { ...before.locator, reportedWithRole: 0, reportedNames: [] } }
  expect(lostObservedRole(before, after)).toContain("required role")
  expect(lostObservedRole(before, { ...after, sites: [] })).toBeUndefined()
  expect(lostObservedRole(before, { ...after, locator: { ...after.locator, required: { ...required, role: "listbox" } } })).toBeUndefined()
  expect(lostObservedRole(before, { ...after, progress: { ...after.progress, scope: "another call" } })).toBeUndefined()
  expect(lostObservedRole(after, before)).toBeUndefined()
})
