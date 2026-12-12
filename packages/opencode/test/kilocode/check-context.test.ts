import { test, expect } from "bun:test"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { checkContext, checkFault } from "@/kilocode/sovereign/check-context"

test("public failure uses a confined frame and only a matching checkpoint's native source", () => {
  const root = process.cwd()
  const url = (name: string) => pathToFileURL(path.resolve(root, name)).href
  const output = "TypeError: object.method is not a function\n    at " + url("../private.mjs") + ":1:2\n    at " + url("check.mjs") + ":3:4"
  const fault = checkFault("test", output, root, "tested")!
  expect(fault.file).toBe("check.mjs")
  const index = checkContext()
  index.record("test", false, fault)
  const read = (s: string) => "<type>file</type>\n<content>\n" + s + "\n</content>\n4: outside the read body"
  index.observe("check.mjs", read('1: import { resource } from "./app.mjs";\n2: const object = resource();\n3: object.method();'), "tested")
  index.observe("app.mjs", read("1: export function resource() {\n2:   return stale;\n3: }"), "older")
  const current = index.render("tested", 950)
  expect(current).toContain("object.method();")
  expect(current).toContain("Read its current definition")
  expect(current).not.toContain("stale")
  expect(current).not.toContain("outside the read body")
  expect(index.render("newer", 950)).toBe("")
  expect(index.render("tested", 180).length).toBeLessThanOrEqual(180)
  index.record("test", true)
  expect(index.render("tested", 950)).toBe("")
})

test("recognizes Node spec reporter error classes with a diagnostic code", () => {
  const root = process.cwd()
  const url = pathToFileURL(path.resolve(root, "public.mjs")).href
  const output = "  TypeError [Error]: object.method is not a function\n      at " + url + ":11:49"
  expect(checkFault("test", output, root, "tested")?.line).toBe(11)
})

test("TAP assertion keeps multiline comparison and the outer workspace caller", () => {
  const root=process.cwd(), file=pathToFileURL(path.resolve(root,"public.mjs")).href
  const output=["not ok 1 - preserves updates","  error: |-","    Values differ:", "    3 !== 2",
    "  expected: 2","  actual: 3","  stack: |-","    check ("+file+":8:2)","    async Test ("+file+":32:3)"].join("\n")
  const fault=checkFault("test",output,root,"tree")!
  expect(fault.detail).toContain("expected: 2 actual: 3")
  expect(fault.requirement).toBe("preserves updates")
  expect(fault.outer).toEqual({file:"public.mjs",line:32})
  const index=checkContext(), read=(text:string) => "<type>file</type><content>\n"+text+"\n</content>"
  index.observe("impl",read("1: first\n2: second"),"tree")
  index.observe("impl",read("2: second\n3: new"),"tree")
  expect(index.fullyRepeated("impl","tree")).toBe(false)
  index.observe("impl",read("2: second"),"tree")
  expect(index.fullyRepeated("impl","tree")).toBe(true)
  expect(index.fullyRepeated("impl","other")).toBe(false)
})

test("a TAP error keeps its own frame and excludes the next subtest's comparison", () => {
  const root = process.cwd()
  const file = pathToFileURL(path.join(root, "request.mjs")).href
  const first = ["not ok 1 - list records", "  error: 'Unexpected end of JSON input'", "  stack: |-",
    "    at Test (" + file + ":15:22)"]
  const second = ["not ok 2 - add a record", "  error: |-", "    Expected values to be strictly equal:",
    "  expected: 201", "  actual: 200", "  stack: |-", "    at Test (" + file + ":34:12)"]
  for (const boundary of [["  ...", "# Subtest: add a record"], []]) {
    expect(checkFault("test", [...first, ...boundary, ...second].join("\n"), root)).toMatchObject({
      detail: "error: 'Unexpected end of JSON input'", requirement: "list records", line: 15,
    })
  }
})

test("TAP deep comparison quotes the actual empty collection and multiline expected value", () => {
  const file = pathToFileURL(path.resolve(process.cwd(),"check.mjs")).href
  const output = ["not ok 1 - retained values", "  error: |-", "    Values differ:",
    "    + actual - expected", "", "    + []","    - [","    -   'A',","    -   'B'","    - ]",
    "  expected:", "    0: 'A'", "    1: 'B'", "  actual:", "  stack: |-", "    at "+file+":6:8"].join("\n")
  const fault = checkFault("test",output,process.cwd(),"tested")
  expect(fault?.detail).toContain("actual: [] expected: [ 'A', 'B' ]")
})

test("compiler-only stack retains the offending workspace line and caret before the error", () => {
  const file=path.join(process.cwd(),"parser.mjs")
  const output=[file+":18","} name) next();","      ^","","SyntaxError: Unexpected token ')'","  at checkSyntax (node:internal/main/check_syntax:74:5)"].join("\n")
  const fault=checkFault("build",output,process.cwd(),"bad")
  expect(fault?.file).toBe("parser.mjs")
  expect(fault?.line).toBe(18)
  expect(checkFault("test",output.split("\n").map(s=>"# "+s).join("\n"),process.cwd(),"bad")?.line).toBe(18)
  expect(fault?.parser?.caret).toBe("      ^")
  expect(checkFault("build",output,process.cwd()+"/elsewhere","bad")).toBeUndefined()
})

test("boxed compiler diagnostics use the package directory and exclude tool internals", () => {
  const output = [
    "[compiler:transform] Adjacent elements require an enclosing tag.",
    "  ╭─[ src/View.jsx:125:17 ]",
    "  │",
    "125 │                 </svg>",
    "  ╰──",
  ].join("\n")
  const fault = checkFault("build", output, process.cwd(), "bad", "npm --prefix packages/ui run build")
  expect(fault?.file).toBe("packages/ui/src/View.jsx")
  expect(fault?.line).toBe(125)
  expect(fault?.parser).toEqual({ source: "                </svg>", caret: "                ^" })
  expect(checkFault("build", output, process.cwd(), "bad", "npm --prefix ../../outside run build")).toBeUndefined()
})

test("parser repair projects only observed lines at the failed checkpoint", () => {
  const index = checkContext()
  index.record("build", false, {
    file: "config.mjs", line: 3, check: "build", detail: "SyntaxError", checkpoint: "now",
    parser: {source: "});", caret: " ^"},
  })
  const contents = "<type>file</type>\n<content>\n2:   return item;\n3: });\n4: start();\n</content>"
  index.observe("config.mjs", contents, "older")
  expect(index.render("now", 1000)).toContain("Inspect this exact location")
  expect(index.render("now", 1000)).not.toContain("return item")
  index.observe("config.mjs", contents, "now")
  const feedback = index.render("now", 1000)
  expect(feedback).toContain("2:   return item;")
  expect(feedback).toContain("4: start();")
  expect(feedback).not.toContain("Inspect this exact location")
})

test("anchors only the compiler's occurrence using complete current source and preserves both neighbors", () => {
  const name = "schedule.mjs", first = 'import { basename as part } from "node:path";'
  const rows = [first, "", first, 'import { join } from "node:path";', "export const x = part(join('a', 'b'))"]
  const viewed = (lines: string[], complete = true) => "<type>file</type>\n<content>\n" +
    lines.map((row,i) => (i+1) + ": " + row).join("\n") + "\n</content>\n" +
    (complete ? "(End of file - total " + lines.length + " lines)" : "(Showing lines 1-4 of 5)")
  const focus = checkContext()
  const fault = { check: "build", detail: "SyntaxError: Identifier 'part' has already been declared",
    file: name, line: 3, parser: {source: first, caret: "^^^^"}, checkpoint: "known" }
  focus.record("build", false, fault)
  focus.observe(name, viewed(rows.slice(0,4), false), "known")
  expect(focus.parserEdit("known")).toBeUndefined()
  focus.observe(name, viewed(rows), "known")
  const fix = focus.parserEdit("known")!
  expect(fix.replaceAll).toBe(false)
  expect(rows.join("\n").split(fix.oldString)).toHaveLength(2)
  expect(rows.join("\n").replace(fix.oldString, fix.newString)).toBe([first, "", "", ...rows.slice(3)].join("\n"))
  expect(focus.parserEdit("different")).toBeUndefined()
  focus.record("build", false, {...fault, detail: "SyntaxError: Unexpected token"})
  expect(focus.parserEdit("known")).toBeUndefined()
  expect(focus.parserEdit("known", {file: name, before: first, after: ""})).toEqual(fix)
})

test.skipIf(!process.env.SOVEREIGN_SCOPED_REPAIR_CASE)("replays the compiler caret and exact native source from a retained failed run", async () => {
  const root = process.env.SOVEREIGN_SCOPED_REPAIR_CASE!
  const messages = await Bun.file(path.join(root, "messages.json")).json()
  const context = checkContext()
  let checks = 0, suggestions = 0
  for (const message of messages) {
    const cwd = message.info.path?.cwd
    if (!cwd) continue
    for (const part of message.parts) {
      const state = part.state
      if (part.type !== "tool" || state.status !== "completed") continue
      const metadata = state.metadata
      if (part.tool === "background_process") for (const check of metadata.checks ?? []) {
        const tree = metadata.testedSnapshot
        if (!tree) continue
        const fault = checkFault(check.name, check.raw ?? check.output, cwd, tree)
        context.record(check.name, check.passed, fault, tree)
        if (fault?.parser) checks++
      }
      if (part.tool === "read") {
        const tree = message.parts.find((piece: { type: string }) => piece.type === "step-finish")?.snapshot
        const name = path.relative(cwd, path.resolve(cwd, state.input.filePath))
        context.observe(name, state.output, tree)
        const edit = context.parserEdit(tree)
        if (edit) {
          expect(edit.filePath).toBe(name)
          expect(edit.oldString).not.toBe(edit.newString)
          expect(edit.replaceAll).toBe(false)
          suggestions++
        }
      }
    }
  }
  expect(checks).toBeGreaterThan(0)
  expect(suggestions).toBeGreaterThan(0)
})
