import { expect, test } from "bun:test"
import { checkContract } from "@/kilocode/sovereign/check-contract"
import { applyPrivateStatement, canWidenStatement, checkedRegression, lostObservedRole, recoveredLocator, newUnresolvedLine, privateStatement, statementRejection, statementScope } from "@/kilocode/sovereign/private-statement"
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
  const rejection = statementRejection(target, "retained", delivered, repeated.reason)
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
  expect(recoveredLocator(after, before, "forms.cjs")).toBe(true)
  expect(recoveredLocator(before, after, "forms.cjs")).toBe(false)
  expect(recoveredLocator(before, before, "forms.cjs")).toBe(false)
  expect(recoveredLocator(after, before, "other.cjs")).toBe(false)
  expect(recoveredLocator(after, { ...before, sites: [{ ...before.sites[0], line: 9 }] }, "forms.cjs")).toBe(false)
  const step = { id: "submit", line: 7, text: "await submit()" }
  expect(recoveredLocator({ ...after, progress: { ...after.progress, steps: [step] } }, before, "forms.cjs")).toBe(false)
})

test("the same failed locator preserves a unique control's previously observed name", async () => {
  const caller = [
    "const picker = page.getByRole('listbox', { name: 'Regions', exact: true })",
    "await picker.waitFor()",
    "await picker.waitFor()",
  ].join("\n")
  const observe = async (names: string[], line = 2) => (await checkContract("node forms.mjs", [
    "[sovereign browser controls] " + JSON.stringify(names.map(name => ({ role: "listbox", name }))),
    "locator.waitFor: timed out",
    "waiting for getByRole('listbox', { name: 'Regions', exact: true })",
    "    at /app/forms.mjs:" + line + ":1",
  ].join("\n"), "/app", async file => file === "forms.mjs" ? caller : undefined))!
  const named = await observe(["Area"])
  const unnamed = await observe([""])
  expect(lostObservedRole(named, unnamed)).toContain('"Area"')
  expect(lostObservedRole(unnamed, named)).toBeUndefined()
  expect(lostObservedRole(named, await observe(["District"]))).toBeUndefined()
  expect(lostObservedRole(named, await observe(["", ""]))).toBeUndefined()
  expect(lostObservedRole(await observe(["Area", "Area"]), unnamed)).toBeUndefined()
  expect(lostObservedRole(named, await observe([""], 3))).toBeUndefined()
  expect(lostObservedRole({ ...named, requirement: "editor" }, { ...unnamed, requirement: "viewer" })).toBeUndefined()
  const page = (path: string) => ({ location: { path, query: false }, events: [] })
  expect(lostObservedRole({ ...named, page: page("/edit") }, { ...unnamed, page: page("/view") })).toBeUndefined()
})

function receiverTest(
  source: string,
  needle: string,
  file = "palette.mjs",
  failure = "ReferenceError: require is not defined",
  command = "node --test checks.mjs",
) {
  const lines = source.split("\n")
  const i = lines.findIndex((text) => text.includes(needle))
  if (i < 0) throw Error("Missing test line")
  return privateStatement(
    { [file]: source },
    [file],
    { failure, sites: [], runtime: [{ failure, column: lines[i].indexOf("require") + 1, site: { file, line: i + 1, text: lines[i].trim() } }] },
    command,
  )
}

test("requires one confirmed, unshadowed builtin receiver in Node ESM", () => {
  const src = "export function shade(s) {\n const result = require('node:path').basename(s)\n return result\n}"
  const at = " const result"
  const offered = receiverTest(src, at)!
  expect(offered.builtin?.dependency).toBe("node:path")
  expect(() =>
    applyPrivateStatement(
      offered,
      { "palette.mjs": src + "\nconst newer = true" },
      { action: "bind_existing_builtin" },
    ),
  ).toThrow("revision")
  const badFrame = { failure: "ReferenceError: require is not defined", site: { file: "palette.mjs", line: 2, text: src.split("\n")[1].trim() } }
  for (const column of [undefined, 1]) {
    expect(privateStatement({"palette.mjs": src}, ["palette.mjs"], {failure: badFrame.failure, sites: [], runtime: [{...badFrame, column}]}, "node --test file.mjs")?.builtin).toBeUndefined()
  }
  for (const [file, command] of [
    ["palette.cjs", "node --test file.cjs"],
    ["palette.mjs", "node browser.mjs"],
  ]) {
    expect(receiverTest(src, at, file, undefined, command)?.builtin).toBeUndefined()
  }
  for (const original of [
    src.replace("shade(s)", "shade(require)"),
    src.replace("'node:path'", "s"),
    src.replace("'node:path'", "'color-package'"),
    src.replace("require('node:path')", "require('node:path') + require('node:path')"),
    src.replace(".basename(s)", ".basename"),
    src.replace(" const result", " const builtin = eval(s)\n const result"),
    src + "\nconst location = import.meta.url",
  ]) {
    expect(receiverTest(original, at)?.builtin).toBeUndefined()
  }
  for (const dependency of ["ws", "undici", "bun:test", "node:bun", "node:internal/fs"]) {
    const module = src.replace("node:path", dependency)
    expect(receiverTest(module, at)?.builtin).toBeUndefined()
  }
  expect(receiverTest(src, at, undefined, "TypeError: require is not a function")?.builtin).toBeUndefined()
  expect(() => applyPrivateStatement(offered, { "palette.mjs": src }, { action: "decline" })).toThrow()
  expect(() =>
    applyPrivateStatement(
      offered,
      { "palette.mjs": src },
      { action: "bind_existing_builtin", body: "change other code" },
    ),
  ).toThrow()
})

test("builtin receiver keeps the CommonJS object, callback timing and unrelated statements", async () => {
  const { mkdtempSync, writeFileSync, rmSync } = await import("node:fs")
  const { tmpdir } = await import("node:os")
  const { join } = await import("node:path")
  const dir = mkdtempSync(join(tmpdir(), "builtin-receiver-"))
  const file = "palette.mjs",
    prefix = "#!/usr/bin/env node\n'use strict';\n"
  try {
    for (const lazy of [false, true]) {
      const spec = lazy ? "path" : "node:path"
      const prefixImports = lazy ? "" : "import { delimiter } from 'node:path';\n"
      const src =
        prefix +
        prefixImports +
        "const builtinModule = 12;\nexport function shade(s, cb) {\n const result = require('" +
        spec +
        "').format(s, cb)\n return [result,builtinModule]\n}\n"
      const target = receiverTest(src, " const result")!,
        options = { action: "bind_existing_builtin" }
      const fixed = applyPrivateStatement(target, { [file]: src }, options)[0].content
      expect(fixed.startsWith(prefix + "import * as builtinModule2 from ")).toBe(true)
      expect(fixed).toContain(".format(s, cb)")
      expect(fixed).toContain(lazy ? ".default.createRequire(import.meta.url)" : ".default.format")
      expect(statementRejection(target, "snapshot", { action: "bind_existing_builtin" }, "failed check").body).toBe(
        target.builtin!.body,
      )
      writeFileSync(join(dir, file), fixed)
      const setup = lazy
        ? "const expected={}; make(import.meta.url).cache.path={exports:expected};"
        : "const expected=path;"
      writeFileSync(
        join(dir, "verify.mjs"),
        "import {createRequire as make} from 'node:module';\nimport path from 'node:path';\nimport assert from 'node:assert/strict';\nimport {shade} from './palette.mjs';\n" +
          setup +
          "\nconst events=[]; expected.format=function(s,cb){assert.equal(this,expected);events.push(s);cb(s);return 7};\n" +
          "assert.deepEqual(shade('blue',s=>events.push(s+'!')),[7,12]); assert.deepEqual(events,['blue','blue!']);",
      )
      const proc = Bun.spawnSync(["node", join(dir, "verify.mjs")])
      expect(proc.stderr.toString()).toBe("")
      expect(proc.exitCode).toBe(0)
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("a builtin action requires the exact failing token in the innermost public frame", async () => {
  const root = "/workspace", file = "palette.mjs", command = "node --test checks.mjs"
  const source = "export function shade(s) {\n  const value = require('node:path').basename(s)\n  return value\n}"
  const line = source.split("\n")[1]
  const column = line.indexOf("require") + 1
  for (const [first, offered] of [[file + ":2:" + column, true], [file + ":2:3", false], ["../outside.cjs:8:2", false]] as const) {
    const output = ["ReferenceError: require is not defined", "    at " + root + "/" + first, "    at " + root + "/" + file + ":2:" + column].join("\n")
    const facts = await checkContract(command, output, root, async path => path === file ? source : undefined)
    expect(!!privateStatement({[file]:source}, [file], facts, command)?.builtin).toBe(offered)
  }
})

test("a literal name observed as a nested element selects only its interpolated value", () => {
  const file = "catalog.js"
  const code = "export function paint(row, entry) {\n  row.innerHTML = `<input><label for=\"entry-${entry.id}\">${entry.caption}</label>`;\n  wire(row);\n}"
  const source = { [file]: code }
  const facts = {
    failure: "locator mismatch", sites: [],
    locator: { required: {role: "combobox", name: "<i>A&B</i>", exact: true},
      reportedWithRole: 1, reportedWithExactName: 0, reportedNames: ["A&B"] },
    nameSources: [{ role: "combobox", accessibleName: "A&B", control: { tag: "input", children: [] },
      labels: [{ tag: "label", children: ["i"] }], labelledBy: [], hasAriaLabel: false }],
  }
  const selected = privateStatement(source, [file], facts)!
  expect(selected.textValue?.value).toBe("entry.caption")
  const expression = { replacement: "formatLabel(entry.caption)" }
  expect(applyPrivateStatement(selected, source, expression)[0].content).toBe(code.replace("entry.caption", expression.replacement))
  expect(() => applyPrivateStatement(selected, { [file]: code + "\n" }, expression)).toThrow("observed private source")
  expect(() => applyPrivateStatement(selected, source, { replacement: "let x=3;" })).toThrow()
  const multi = {
    ...facts,
    locator: { ...facts.locator, required: { role: "button", name: "Press <kbd>Ctrl</kbd> + <kbd>K</kbd>", exact: true } },
    nameSources: [{ role: "button", accessibleName: "Press Ctrl + K", control: { tag: "button", children: ["kbd", "kbd"] },
      labels: [], labelledBy: [], hasAriaLabel: false }],
  }
  const other = "export function update(card, hint) { card.innerHTML = `<button>${hint.shortcut}</button>`; }"
  const keyboard = privateStatement({ "help.js": other }, ["help.js"], multi)
  expect(keyboard?.textValue?.value).toBe("hint.shortcut")
  expect(keyboard?.textValue?.observed).toBe("Press Ctrl + K")
  const uncertain = { ...multi, locator: { ...multi.locator, required: { ...multi.locator.required, name: "<small>A &amp; B</small>" } } }
  expect(privateStatement({ "help.js": other }, ["help.js"], uncertain)?.textValue).toBeUndefined()
  expect(privateStatement(source, [file], { ...facts, locator: { ...facts.locator, required: { ...facts.locator.required, name: "A" } } })?.textValue).toBeUndefined()
  expect(privateStatement(source, [file], { ...facts, nameSources: [{ ...facts.nameSources[0], hasAriaLabel: true }] })?.textValue).toBeUndefined()
  expect(privateStatement({ [file]: code.replace("</label>", "</label><label>${entry.other}</label>") }, [file], facts)?.textValue).toBeUndefined()
})

test("a newly introduced unresolved binding cannot replace an unchanged public failure", () => {
  const before = { "meter.js": "function update(n) {\n  return n + 1\n}" }
  const after = { "meter.js": "function update(n) {\n  return missing + n\n}" }
  const facts = { failure: "expected 4", sites: [{ file: "meter-check.js", line: 8, text: "assert.equal(next, 4)" }] }
  const issue = { failure: "ReferenceError: missing is not defined", site: { file: "meter.js", line: 2, text: "return missing + n" } }
  const proposed = { ...facts, runtime: [issue] }
  expect(newUnresolvedLine(facts, proposed, before, after, ["meter.js"])).toContain("meter.js:2")
  expect(newUnresolvedLine({ ...facts, runtime: [issue] }, proposed, before, after, ["meter.js"])).toBeUndefined()
  expect(newUnresolvedLine(facts, proposed, after, after, ["meter.js"])).toBeUndefined()
  expect(newUnresolvedLine(facts, { ...proposed, failure: "another assertion" }, before, after, ["meter.js"])).toBeUndefined()
  expect(newUnresolvedLine(facts, proposed, before, after, [])).toBeUndefined()
})

test("a copied call loses its parameter binding only at the exact checked token", () => {
  const file = "paint.mjs"
  const source = "colors.forEach(shade => {\n  shade();\n});"
  const before = { [file]: source }
  const after = { [file]: source + "\nshade();" }
  const facts = { failure: "missing color", sites: [{ file: "proof.mjs", line: 3, text: "assert.ok(color)" }] }
  const issue = { failure: "ReferenceError: shade is not defined", site: { file, line: 4, text: "shade();" }, column: 1 }
  const checked = { ...facts, runtime: [issue] }
  expect(newUnresolvedLine(facts, checked, before, after, [file])).toContain("paint.mjs:4")
  for (const column of [undefined, 2]) {
    expect(newUnresolvedLine(facts, { ...facts, runtime: [{ ...issue, column }] }, before, after, [file])).toBeUndefined()
  }
  expect(newUnresolvedLine(facts, checked, { [file]: "shade();" }, after, [file])).toBeUndefined()
  expect(newUnresolvedLine(facts, checked, { [file]: source + "\nshade();" }, after, [file])).toBeUndefined()
  expect(newUnresolvedLine(facts, checked, before, { [file]: "\n" + source.replace("  shade();", "\nshade();") }, [file])).toBeUndefined()
})

test("a public repair carries the actual direct calls to a selected local binding on this source revision", async () => {
  const file = "palette.mjs"
  const source = [
    "export function initialize(display) {",
    "  const notify = async () => display()",
    "  async function paint() { await notify() }",
    "  async function tint() { await notify() }",
    "  return { paint, tint }",
    "}",
  ].join("\n")
  const files = { [file]: source, "public.mjs": "assert.deepEqual(await updated(), 'purple')" }
  const contract = {
    failure: "Expected values to be strictly deep-equal",
    sites: [{ file: "public.mjs", line: 1, text: files["public.mjs"] }],
  }
  const { localCallReferences } = await import("@/kilocode/sovereign/local-call-references")
  const expected = [
    {
      path: file,
      name: "notify",
      declarationLine: 2,
      callCount: 2,
      calls: [
        { line: 3, column: 34, directlyAwaited: true },
        { line: 4, column: 33, directlyAwaited: true },
      ],
    },
  ]
  const selected = [{ path: file, line: 3 }]
  expect(localCallReferences(files, [file], selected)).toEqual(expected)
  expect(localCallReferences(files, ["public.mjs"], selected)).toEqual([])
  const ambiguousCases: [string, number][] = [
    [source + "\nfunction shadow(notify) { notify() }", 3],
    [source.replace("  return", "  const backup = notify\n  return"), 3],
    [source + "\nfunction outside() { notify() }", 3],
    [source.replace("  return", "  const ping = () => null\n  ping(); notify()\n  return"), 6],
  ]
  for (const [changed, line] of ambiguousCases)
    expect(localCallReferences({ [file]: changed }, [file], [{ path: file, line }])).toEqual([])
  const returned = source.replace("await notify()", "return notify()")
  expect(
    localCallReferences({ [file]: returned }, [file], selected)[0].calls.map((call) => call.directlyAwaited),
  ).toEqual([false, true])
  const repeated = source.replace("  return", "  notify()\n".repeat(12) + "  return")
  const many = localCallReferences({ [file]: repeated }, [file], [{ path: file, line: 16 }])[0]
  expect(many.callCount).toBe(14)
  expect(many.calls).toHaveLength(8)
  expect(many.calls.at(-1)?.line).toBe(16)
  const calls: { diagnosis?: { cause: string }; staticLocalCalls?: unknown }[] = []
  const api = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const body = await req.json()
      const input = JSON.parse(body.messages[1].content)
      calls.push(input)
      const reply = body.format.properties.cause
        ? {
            expected: "purple",
            observed: "grey",
            cause: "notify is never called by paint",
            changes: [{ path: file, line: 3, change: "Call notify when painting" }],
          }
        : {
            files: [
              {
                path: file,
                regions: [
                  { startLine: 3, lineCount: 1, replacementText: "  async function paint() { await notify() }" },
                ],
              },
            ],
          }
      return new Response(
        JSON.stringify({ message: { content: JSON.stringify(reply) }, done: true, done_reason: "stop" }) + "\n",
      )
    },
  })
  try {
    const engine = await import(new URL("../../../../../plugins/parallel.mjs", import.meta.url).href)
    const options = {
      url: api.url.href,
      model: "neutral",
      think: false,
      contextWindow: 32768,
      task: { request: "Repair the checked color update.", files: [file] },
      files,
      diagnostic: "public check failed",
      diagnoses: {},
      recovery: {
        currentCandidate: "checked-palette",
        latestCheck: { snapshot: "checked-palette", command: "node public.mjs", contract },
        previousChecks: [],
        focusPublicCheck: true,
      },
      checkedLocalCalls: (rows: { path: string; line: number }[]) => localCallReferences(files, [file], rows),
    }
    await engine.ollamaProposal(options)
    expect(calls).toHaveLength(2)
    expect(calls[1].diagnosis?.cause).toBe("notify is never called by paint")
    expect(calls[1].staticLocalCalls).toEqual(expected)
    await engine.ollamaProposal({
      ...options, recovery: { ...options.recovery, currentCandidate: "different-revision" },
      checkedLocalCalls: () => { throw new Error("stale diagnosis reached reference lookup") },
    })
    expect(calls).toHaveLength(3)
    expect(calls[2].staticLocalCalls).toBeUndefined()
  } finally {
    api.stop(true)
  }
})

test("private indentation comparisons preserve changed literals and abstain on unparsed formats", async () => {
  const { onlyJavaScriptIndentation } = await import("@/kilocode/sovereign/operation-selection")
  const file = "icons.mjs"
  const original = "export function choose() {\n  return 'star'\n}"
  const changed = original.replace("  return", "    return")
  const compare = (original: string, content: string, path = file) =>
    onlyJavaScriptIndentation({ [path]: original }, [{ path, content }])
  expect(compare(original, changed)).toBe(true)
  expect(compare(original, original)).toBe(false)
  expect(compare(original, changed.replace("star", "moon"))).toBe(false)
  expect(compare("const s = `\n one`", "const s = `\n  one`")).toBe(false)
  expect(compare(" if }", "   if }")).toBe(false)
  expect(compare(" name: item", "   name: item", "icons.yml")).toBe(false)
  expect(onlyJavaScriptIndentation({[file]: original, other: "a"}, [{path:file,content:changed},{path:"other",content:"b"}])).toBe(false)
})
