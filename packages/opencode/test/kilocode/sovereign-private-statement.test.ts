import { expect, test } from "bun:test"
import { applyPrivateStatement, contextRepair, privateStatement } from "@/kilocode/sovereign/private-statement"
import { ownedIntegrationFailure } from "@/kilocode/sovereign/integration-observation"

test("a checked unresolved builtin call binds the enclosing statement, preserves adjacent work, and validates the selected action", () => {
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
  expect([target.from, target.to, target.name]).toEqual([5, 7, "save"])
  expect(target.refactor?.after).toBe("builtinFs2")
  const proposed = applyPrivateStatement(target, files, { codeAction: "import-checked-builtin" })[0].content
  expect(proposed).toContain("builtinFs2.close(1,resolve)")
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

test("an explicitly selected edit can recover exact copied statement context from a private duplicate-binding failure", () => {
  const file = "view.js",
    snapshot = "checked"
  const source =
    "function paint(node,data) {\n const el = createNode();\n el.id = data.id;\n el.innerHTML='<input><label>'+data.name+'</label>';\n node.append(el);\n}"
  const files = { [file]: source }
  const evidence = {
    failure: "locator timeout",
    sites: [],
    nameSources: [
      {
        role: "checkbox",
        accessibleName: "",
        control: { tag: "input", children: [] },
        labels: [{ tag: "label", children: [] }],
        labelledBy: [],
        hasAriaLabel: false,
      },
    ],
  }
  const statement = privateStatement(files, [file], evidence)!
  const rejected = {
    snapshot,
    file,
    start: statement.start,
    end: statement.end,
    failure: "SyntaxError: Identifier 'el' has already been declared",
    imports: [],
    body: "const el = createNode();\nel.id = data.id;\nel.textContent=data.name;\nnode.append(el);",
  }
  const offer = contextRepair(statement, files, rejected, snapshot)
  expect(offer?.after).toBe("el.textContent=data.name;")
  expect(applyPrivateStatement({ ...statement, refactor: offer }, files, { codeAction: offer!.id })[0].content).toBe(
    source.replace(statement.previousStatement, "el.textContent=data.name;"),
  )
  expect(
    contextRepair(
      statement,
      files,
      { ...rejected, body: rejected.body.replace("createNode()", "createNode(data)") },
      snapshot,
    ),
  ).toBeUndefined()
  expect(contextRepair(statement, files, { ...rejected, failure: "runtime error" }, snapshot)).toBeUndefined()
  expect(contextRepair(statement, files, { ...rejected, snapshot: "stale" }, snapshot)).toBeUndefined()
  expect(contextRepair(statement, files, { ...rejected, imports: ["import x from 'other'"] }, snapshot)).toBeUndefined()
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

test("a synchronous factory can privately test an initialization barrier only for an async callback reading its owned assigned state", async () => {
  const file = "search.mjs"
  const source = [
    "export function makeSearch(makeSource) {",
    "  let cache = 'old';",
    "  const rebuild = async () => { cache = await makeSource(); };",
    "  rebuild();",
    "  const query = async () => { return cache; };",
    "  return Object.freeze(query);",
    "}",
  ].join("\n")
  const facts = {
    failure: "first query returned old value",
    sites: [],
    ignoredLocalPromises: [
      {
        producer: "makeSearch",
        asyncDeclaration: { file, line: 3, text: source.split("\n")[2] },
        callWhosePromiseIsDiscarded: { file, line: 4, text: "rebuild();" },
      },
    ],
  }
  const files = { [file]: source }
  const statement = privateStatement(files, [file], facts)!
  expect(statement.refactor?.callback?.shared).toEqual(["cache"])
  const candidate = applyPrivateStatement(statement, files, { codeAction: "await-owned-initialization" })[0].content
  const load = async (js: string) =>
    (await import("data:text/javascript;base64," + Buffer.from(js).toString("base64"))).makeSearch
  const { promise, resolve } = Promise.withResolvers<string>()
  expect(await (await load(source))(() => promise)()).toBe("old")
  const run = (await load(candidate))(() => promise)
  expect(typeof run).toBe("function")
  const actual = run()
  resolve("new")
  expect(await actual).toBe("new")
  for (const other of [
    source.replace("return cache;", "return 'independent';"),
    source.replace("async () => { return cache;", "async (cache) => { return cache;"),
    source.replace("return Object.freeze(query);", "return Object.freeze({query});"),
  ])
    expect(privateStatement({ [file]: other }, [file], facts)).toBeUndefined()
  expect(privateStatement(files, [], facts)).toBeUndefined()
})
