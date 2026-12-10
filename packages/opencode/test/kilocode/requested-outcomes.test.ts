import { checkSyntax } from "@/kilocode/sovereign/source-syntax"
import { sqliteEvidence, sqlitePlanSchema, publicVersionCases, completedSqliteChecks, publicCliFunctions, documentedUnsupportedCli, sqliteRequirements, validatedSqlitePlan } from "@/kilocode/sovereign/sqlite-contract"
import { inspectCModule, nativePublicApi, nativeFunctionScope, nativeBodyAlternatives } from "@/kilocode/sovereign/module-fragment"
import { checkPythonRepair } from "@/kilocode/sovereign/python-edit"
import { createHash } from "node:crypto"
import path from "node:path"
import { expect, test } from "bun:test"
import type { MessageV2 } from "@/session/message-v2"
import { alternativePatchSchema, changedPublicStatements, unmetPublicExceptions, conditionalPythonExits, tracedPublicLines, distinctPatches, universalValidation, checkedSourceWindow, checkedEnvironment, publicCheckText, publicTraceLines, checkedProposalSchema, exactSourceAnchors, nativeExceptionLines, nativePublicPhase, publicUnitLocations, rejectedSyntaxLine, parserRejections, repairLocations, publicAssertionHistory, advancedPublicUnit, publicRegression, publicUnitFailures, checkedDiagnosis, checkedRegionContent, checkedRuntimeLine, correctDraft, draftRepairScope, draftCorrectionSchema, publicCheckRecovery, checkedProposalContent, checkedRepairContext, publicSourcePaths, requiresUndefinedBehaviorCheck, supplementalRuntimeError, pendingBuild, registeredBuild, registeredPublicTest, requestsPublicTest } from "@/kilocode/sovereign/edit-build"
import { outcomeFindings, outcomeProbeKey, outcomeReadback, outcomeSearch, requestedOutcomes, tacticForOutcome } from "@/kilocode/session/requested-outcomes"

const cwd = process.cwd()
const task = 'Create a panel named Glacier Desk and install dependencies. Make the panel say Ready for pickup.'
const read = (filePath: string, output: string) => ({ id: "read", type: "tool", tool: "read",
  state: { status: "completed", input: { filePath }, output, metadata: {} } }) as unknown as MessageV2.ToolPart

test("exact heading and page title need separate current readback, including punctuation and conflicting titles", () => {
  const criteria = requestedOutcomes("Change the page to have a visible heading with the exact text Harbor says hello. The browser tab title must be Harbor Console. Read back both values after editing.")
  expect(criteria.map(x => [x.field, x.value, x.readback])).toEqual([["heading","Harbor says hello",true],["title","Harbor Console",true]])
  const wrong = read("ui/view.tsx", "<h1>Harbor says hello.</h1>\n<p>Harbor says hello</p>\n<title>Harbor Console</title>")
  const before = read("index.html", "<html><head><title>Starter</title></head></html>")
  const failures = outcomeFindings(criteria, [before, wrong], cwd)
  expect(failures.map(x => x.passed)).toEqual([false,false])
  expect(failures[1].observed).toMatchObject({file:"index.html",value:"Starter"})
  const search = { type: "tool", tool: "grep", id: "find", state: { status: "completed", input: {}, metadata: {exit: 0},
    output: "./ui/view.tsx:2:<h1>Harbor says hello</h1>" } } as unknown as MessageV2.ToolPart
  const found = outcomeFindings(criteria, [search], cwd)[0]
  expect(found.observed?.file).toBe(path.join("ui","view.tsx"))
  expect(found.passed).toBe(false)
  const build = {type:"tool", tool:"bash", id:"build", state:{status:"completed",input:{command:"npm run build"},metadata:{exit:0}}} as unknown as MessageV2.ToolPart
  const history = [before, wrong, build]
  const stale = outcomeFindings(criteria, history, cwd)
  expect(stale.every(row => !row.passed && !row.observed)).toBe(true)
  const next = outcomeReadback(stale, history, cwd, new Set())
  expect(next?.file).toBe(path.join("ui","view.tsx"))
  expect(requestedOutcomes("Change the heading with the exact text welcome home.")[0].value).toBe("welcome home")
  expect(outcomeFindings(criteria, [read("ui/view.tsx","<h1>Harbor says hello</h1>"),read("index.html","<head><title>Harbor Console</title></head>")], cwd)
    .map(x => x.passed)).toEqual([true,true])
})

test("a browser tab title requires reading the page head even when package and nested markup claim the desired value", () => {
  const criteria = requestedOutcomes("Create a web app titled Harbor Console.")
  expect(criteria[0].artifact).toBe("webpage")
  const decoys = [
    read("ui/package.json", '{"name":"Harbor Console","title":"Harbor Console"}'),
    read("ui/view.tsx", "<title>Harbor Console</title>"),
    read("ui/index.html", "<html><head><!-- <title>Harbor Console</title> --></head><body><svg><title>Harbor Console</title></svg></body></html>"),
    read("ui/dist/index.html", "<head><title>Harbor Console</title></head>"),
  ]
  expect(outcomeFindings(criteria, decoys, cwd)[0].passed).toBe(false)
  const search = {id:"titles",type:"tool",tool:"grep",state:{status:"completed",input:{},metadata:{exit:0},
    output:'./ui/index.html:2:<title>Starter</title>\n./ui/package.json:1:{"title":"Harbor Console"}'}} as unknown as MessageV2.ToolPart
  const built = {id:"build",type:"tool",tool:"bash",state:{status:"completed",input:{command:"npm run build"},metadata:{exit:0}}} as unknown as MessageV2.ToolPart
  const transcript = [search, built, decoys[0]]
  const findings = outcomeFindings(criteria, transcript, cwd)
  expect(findings[0].passed).toBe(false)
  expect(outcomeReadback(findings, transcript, cwd, new Set())?.file).toBe(path.join("ui","index.html"))
  expect(outcomeFindings(criteria, [...transcript,read("ui/index.html","<head><title>Harbor Console</title></head>")], cwd)[0].passed).toBe(true)
  const namedPage = requestedOutcomes("The browser tab title must be Harbor Console. Read back ui/docs.html after editing.")
  expect(outcomeFindings(namedPage,[read("ui/docs.html","<head><title>Harbor Console</title></head>")],cwd)[0].passed).toBe(true)
  const scaffold = {...built,id:"scaffold",state:{...built.state,input:{command:"cd ui && npm create generator ."}}} as unknown as MessageV2.ToolPart
  expect(outcomeProbeKey("title",[built])).toBe(outcomeProbeKey("title",[]))
  expect(outcomeProbeKey("title",[scaffold])).not.toBe(outcomeProbeKey("title",[]))
  expect(outcomeProbeKey("title", [scaffold], "before")).toBe(outcomeProbeKey("title", [], "before"))
  expect(outcomeProbeKey("title", [built], "after")).not.toBe(outcomeProbeKey("title", [built], "before"))
})

test("a declared package build is due only after an affected source edit and goes through its normal permission again after a later edit", () => {
  const manifest = (build: string) => JSON.stringify({success:{build}})
  const build = registeredBuild(manifest("npm --prefix ui run build"))!
  expect(build).toEqual({command:"npm run build", workdir:"ui", checkOnly:true})
  for (const cmd of ["npm run build && exit 0", "npm --prefix ../external run build", "node generate.js", "npm --prefix /tmp run build"])
    expect(registeredBuild(manifest(cmd))).toBeUndefined()
  const receipt = (tool: string, input: object, status = "completed") => ({
    type:"tool", tool, state:{status, input, metadata:{}, output:""},
  }) as unknown as MessageV2.ToolPart
  const edit = receipt("edit",{filePath:"ui/main.jsx"})
  expect(pendingBuild(build,cwd,[receipt("edit",{filePath:"other/a.js"})])).toBe(false)
  expect(pendingBuild(build,cwd,[edit,receipt("read",{filePath:"ui/main.jsx"})])).toBe(true)
  expect(pendingBuild(build,cwd,[edit,receipt("bash",build,"error")])).toBe(false)
  expect(pendingBuild(build,cwd,[edit,receipt("bash",{command:"npm --prefix ui run build"})])).toBe(false)
  expect(pendingBuild(build,cwd,[edit,receipt("bash",build),edit])).toBe(true)
})

test("explicit wording and named properties keep independent evidence", () => {
  const criteria = requestedOutcomes(task)
  expect(criteria).toEqual([{ kind: "field", field: "name", value: "Glacier Desk" }, { kind: "display", field: "text", value: "Ready for pickup" }])
  const manifest = read("manifest.json", '{"description":"Glacier Desk", "metadata":{"name":"Glacier Desk"}}')
  const source = read("panel.xml", "<name>Glacier Desk</name>\n<label>Ready for pickup.</label>")
  expect(outcomeFindings(criteria, [manifest], cwd).map(row => row.passed)).toEqual([false, false])
  const rows = outcomeFindings(criteria, [manifest, source], cwd)
  expect(rows.map(row => row.passed)).toEqual([true, false])
  expect(rows[1].observed?.value).toBe("Ready for pickup.")
  expect(tacticForOutcome(path.join(cwd, "panel.xml"), "<label>Ready for pickup.</label>", rows, cwd)).toBe(true)
  expect(tacticForOutcome(path.join(cwd, "panel.xml"), "<label>Unrelated</label>", rows, cwd)).toBe(false)
  const conflicting = outcomeFindings(criteria, [read("unrelated.json", '{"name":"Other"}'), source], cwd)
  expect(conflicting[0].passed).toBe(false)
  expect(conflicting[0].conflict?.value).toBe("Other")
  expect(tacticForOutcome(path.join(cwd, "manifest.json"), "<label>Ready for pickup.</label>", rows, cwd)).toBe(false)
  expect(outcomeFindings(criteria, [manifest, source, read("panel.xml", "<label>Ready for pickup</label>")], cwd).every(row => row.passed)).toBe(true)
})

test("ordinary prose is not a literal and quoted terminal punctuation is preserved", () => {
  expect(requestedOutcomes("Investigate intermittent timeouts. Keep the existing interfaces and show all active records.")).toEqual([])
  expect(requestedOutcomes('Make the lamp say "All clear."').at(0)?.value).toBe("All clear.")
  for (const incidental of ["Diagnose an existing service called North Wind.", "Create a report using a library named Blue Sea.",
    "Do not create a widget named Red Button.", "Make recovery reliable when the status reads Failed."])
    expect(requestedOutcomes(incidental)).toEqual([])
  const display = requestedOutcomes('Make the lamp say "All clear."')
  expect(outcomeFindings(display, [read("index.xml", "<label>All clear</label>")], cwd)[0].passed).toBe(false)
  expect(outcomeFindings(display, [read("index.xml", "<label>All clear.</label>")], cwd)[0].passed).toBe(true)
  expect(new RegExp(outcomeSearch(outcomeFindings(display, [], cwd)[0])).test("All clearX")).toBe(false)
  expect(requestedOutcomes('Keep the mode set to "idle".')).toEqual([{kind:"field",field:"mode",value:"idle"}])
  expect(requestedOutcomes('Keep the display label North Harbor.')).toEqual([{kind:"field",field:"label",value:"North Harbor"}])
})

test("nested artwork metadata and documentation examples do not prove the containing project property", () => {
  const project = requestedOutcomes("Create a workspace named North Harbor.")
  const icon = read("assets/marker.svg", "<svg><name>North Harbor</name></svg>")
  const guide = read("docs/start.md", 'name = "North Harbor"')
  const metadata = read("workspace.xml", "<name>Default workspace</name>")
  const result = outcomeFindings(project, [metadata, icon, guide], cwd)[0]
  expect(result.passed).toBe(false)
  expect(result.observed?.file).toBe("workspace.xml")
  const artwork = requestedOutcomes("Create a vector icon named North Harbor.")
  expect(outcomeFindings(artwork, [icon], cwd)[0].passed).toBe(true)
})

test.skipIf(!process.env.SOVEREIGN_OUTCOME_REPLAY)("replays both native turns, including the final manifest read and rendered punctuation", async () => {
  for (const num of [3,4]) {
    const record = await Bun.file(path.join(process.env.SOVEREIGN_OUTCOME_REPLAY!, "turn-" + num + ".json")).json()
    const root = record.messages.find((message: MessageV2.WithParts) => message.info.role === "assistant").info.path.cwd
    const tools = record.messages.flatMap((message: MessageV2.WithParts) => message.parts.filter(p => p.type === "tool"))
    const findings = outcomeFindings(requestedOutcomes(record.prompt), tools, root)
    expect(findings.filter(row => !row.passed)).toHaveLength(1)
    if (num === 3) {
      expect(findings.length).toBe(1)
      expect(findings[0].kind).toBe("field")
    } else {
      expect(findings.length).toBe(2)
      const miss = findings.find(row => !row.passed)!
      expect(miss.kind).toBe("display")
      expect(miss.observed?.value).toBe(miss.value + ".")
    }
  }
})

test("registered public tests require explicit verification and a single-test declaration", () => {
  expect(requestsPublicTest("Implement the change and run the supplied public check.")).toBe(true)
  expect(requestsPublicTest("Implement the change but do not run the supplied public check.")).toBe(false)
  expect(requestsPublicTest("Run the supplied test after I review the changes.")).toBe(false)
  expect(requestsPublicTest("Describe the public checks.")).toBe(false)
  expect(registeredPublicTest('{"success":{"test":"python -m unittest smoke"}}')).toBe("python -m unittest smoke")
  for (const other of [
    {success: {test: "node a.cjs", build: "node b.cjs"}},
    {success: {test: "node a.cjs"}, parallel: {}},
    {success: {test: []}},
    {success: {build: "node a.cjs"}},
  ]) expect(registeredPublicTest(JSON.stringify(other))).toBeUndefined()
})

test("one complete source recovery can verify its own write after ordinary checks are exhausted", () => {
  for (const attempts of [14, 15, 16, 21]) {
    const recovery = publicCheckRecovery()
    expect(recovery.canCheck(attempts, "earlier edit")).toBe(attempts < 16)
    expect(recovery.request()).toBe(true)
    expect(recovery.pending).toBe(true)
    expect(recovery.request()).toBe(false)
    recovery.finish("complete source write")
    expect(recovery.pending).toBe(false)
    expect(recovery.canCheck(attempts, "complete source write")).toBe(true)
    expect(recovery.canCheck(21, "unrelated edit")).toBe(false)
    expect(recovery.request()).toBe(false)
    recovery.finish("another write")
    expect(recovery.canCheck(21, "another write")).toBe(false)
  }
  const rejected = publicCheckRecovery()
  rejected.request()
  rejected.finish()
  expect(rejected.request()).toBe(false)
  expect(rejected.canCheck(16)).toBe(false)
})

test.skipIf(process.platform !== "linux")("verified Python repairs preserve a parseable source across malformed edit proposals", async () => {
  const messages = [{info: {role: "user"}, parts: [{type: "text", text: "Implement the change and run the supplied public check."}]}] as MessageV2.WithParts[]
  const good = "def convert(value):\n    return value\n"
  const bad = "def convert(value):\nreturn value\n"
  await expect(checkPythonRepair("convert.py", good, bad, messages)).rejects.toThrow("line 2")
  await expect(checkPythonRepair("convert.py", good, "if True:\n    return 2\n", messages)).rejects.toThrow("outside function")
  await checkPythonRepair("convert.py", good, "def convert(value):\n    return 2 * value\n", messages)
  await checkPythonRepair("convert.py", bad, "if True:\n", messages)
  await checkPythonRepair("convert.py", good, bad, [])
})

test("a proposed standalone C function is identified against the previous module", async () => {
  const original = '#include "units.h"\nvoid reset(int *p) { *p = 0; }\nint value(int input) { return input; }\n'
  const proposed = "int value(int input) { return input + 1; }\n"
  expect(await inspectCModule("units.c", original, proposed)).toEqual({kind:"fragment",name:"value", start:3, end:3})
  expect(await inspectCModule("units.c", original, original.replace("return input;", "return input + 1;"))).toBeUndefined()
  expect(await inspectCModule("units.c", original, "int new_value(void) { return 0; }")).toBeUndefined()
})

test("a checked proposal sees current complete native reads without rejected or stale candidates", () => {
  const file = path.join(cwd, "module.ts")
  const page = (value: string) => "<type>file</type>\n<content>\n1: " + value + "\n</content>\n\n(End of file - total 1 lines)"
  const write = {type:"tool",tool:"write",state:{status:"completed",input:{filePath:file},metadata:{}}} as unknown as MessageV2.ToolPart
  const history = [read("README.md", page("Return an integer.")), read(file, page("stale")), write, read("../outside", page("external"))]
  expect(checkedRepairContext(cwd, file, history, 800)).toEqual({observed:false})
  const current = read(file, page("current"))
  if (current.state.status !== "completed") throw new Error("Expected a completed read")
  current.state.metadata = { display: { sourceHash: "current hash", truncated: false } }
  const { content, sourceHash } = checkedRepairContext(cwd, file, [...history, current], 800)
  expect(sourceHash).toBe("current hash")
  current.state.metadata.display.truncated = true
  expect(checkedRepairContext(cwd, file, [...history, current], 800).sourceHash).toBeUndefined()
  expect(checkedRepairContext(cwd, file, [...history, current, write], 800).sourceHash).toBeUndefined()
  expect(content).toContain("current")
  expect(content).toContain("Return an integer.")
  expect(content).not.toContain("external")
  expect(content).not.toContain("stale")
})

test("a source-bound checked correction is atomic, exact and may preserve the remaining module", () => {
  const source = "function result() { return false }"
  const patch = (edits: unknown[]) => checkedProposalContent(JSON.stringify({edits}), source, true)
  expect(patch([{before:"false",after:"true"}])).toBe("function result() { return true }")
  expect(patch([{before:"false",after:"true"},{before:"absent",after:""}])).toBeUndefined()
  expect(patch([{before:"function",after:"function"},{before:"false",after:"true"},{before:"false",after:"true"}])).toBe("function result() { return true }")
  expect(patch([{before:"false",after:"true"},{before:"false",after:"zero"}])).toBeUndefined()
  expect(patch([{before:"absent",after:"absent"},{before:"false",after:"true"}])).toBeUndefined()
  expect(checkedProposalContent('{"edits":[{"before":"x","after":"y"}]}', "xx", true)).toBeUndefined()
  expect(checkedProposalContent("invalid", source, false)).toBeUndefined()
  expect(checkedProposalContent(JSON.stringify({sourceCode:"def value():\n    return 2\n"}), "old\n", false)).toBe("def value():\n    return 2\n")
  expect(checkedProposalContent(JSON.stringify({sourceLines:["one\ntwo"]}), "", false)).toBeUndefined()
})

test("multiple source edits bind to one snapshot, regardless of proposal order", () => {
  const source = "function from() { return '\u03b1' }\r\nfunction to() { return '\u03b2' }\r\n"
  const first = { before: "'\u03b1'", after: "'\u03b2'" }
  const second = { before: "'\u03b2'", after: "'\u03b1'" }
  const expected = "function from() { return '\u03b2' }\r\nfunction to() { return '\u03b1' }\r\n"
  const proposal = (edits: typeof first[]) => checkedProposalContent(JSON.stringify({ edits }), source, true)
  for (const edits of [[first, second], [second, first]]) {
    expect(proposal(edits)).toBe(expected)
    expect(distinctPatches(JSON.stringify({ alternatives: [{ edits }] }), source, [first.before, second.before], new Set())).toEqual([expected])
  }
})

test("repairs reject overlapping, ambiguous, and newly introduced anchors", () => {
  const source = "const label = 'north'\nconst region = 'north annex'\n"
  const proposal = (edits: { before: string; after: string }[]) =>
    checkedProposalContent(JSON.stringify({ edits }), source, true)
  expect(proposal([{ before: "'north'", after: "'WEST'" }, { before: "WEST", after: "south" }])).toBeUndefined()
  expect(proposal([{ before: "'north'", after: "'WEST'" }, { before: "north", after: "south" }])).toBeUndefined()
  expect(proposal([{ before: "const label", after: "let label" }, { before: "label = ", after: "x = " }])).toBeUndefined()
})

test("initial checked repair follows only project source paths and matching native receipts", () => {
  const doc = read("guide.md", "")
  if (doc.state.status !== "completed") throw new Error("fixture")
  doc.state.metadata = { display: {type:"file", sourceHash:"doc", text:"Implement units.c with units.h and skip ../sibling.py"} }
  const material = "Read guide.md. " + cwd + "/checks/public.c:9. Outside /etc/private.py"
  expect(publicSourcePaths(cwd, material, [doc], {"guide.md":"doc"})).toEqual(["guide.md","checks/public.c","units.c","units.h"])
  expect(publicSourcePaths(cwd, material, [doc], {"guide.md":"changed"})).toEqual(["guide.md","checks/public.c"])
})

test("overflow verification requires a pinned public compiler caller and an observed C source", () => {
  const caller = read("public.js","")
  const doc = read("README.md","")
  if (caller.state.status !== "completed" || doc.state.status !== "completed") throw new Error("fixture")
  caller.state.metadata = {display:{sourceHash:"check", text:'spawnSync("cc", args)'}}
  doc.state.metadata = {display:{sourceHash:"doc", text:"Avoid signed overflow for extreme inputs."}}
  const parts = [caller,doc,read("logic.c","")]
  const pins = {"public.js":"check","README.md":"doc"}
  expect(requiresUndefinedBehaviorCheck(cwd,"node public.js","",parts,pins)).toBe(true)
  expect(requiresUndefinedBehaviorCheck(cwd,"node public.js","",parts,{...pins,"public.js":"changed"})).toBe(false)
  expect(requiresUndefinedBehaviorCheck(cwd,"node public.js","",parts.filter(x=>x!==doc),pins)).toBe(false)
})

test("a supplemental sanitizer report preserves the primary assertion and passing observations", () => {
  const source = path.join(cwd, "mix.c")
  const primary = "Check failed at palette.c:16: mix(9) == 6\nPrevious observation: mix(3) returned 3"
  const error = source + ":7:12: runtime error: signed integer overflow"
  const reported = supplementalRuntimeError(cwd, source, primary, error)
  expect(reported.split("\n")).toEqual([primary.split("\n")[0], "Supplemental UndefinedBehaviorSanitizer: " + error, primary.split("\n")[1]])
  expect(supplementalRuntimeError(cwd, source, primary, primary)).toBe(primary)
  expect(supplementalRuntimeError(cwd, source, primary, error.replace(source, "caller.c"))).toBe(primary)
  expect(supplementalRuntimeError(cwd, source, primary, error.replace("runtime error", "error"))).toBe(primary)
})

test("a rejected draft correction can only change specific lines near its parser diagnostic", () => {
  const source = "def value():\n    return max(2, 3\n"
  const { lines } = draftRepairScope(source, source, 2)
  expect(correctDraft(source, JSON.stringify({replacements:[{line:2,source:"    return max(2, 3)"}]}),lines)).toBe("def value():\n    return max(2, 3)\n")
  expect(correctDraft(source, JSON.stringify({replacements:[{line:20,source:"pass"}]}),lines)).toBeUndefined()
})

test("a parser retry can restore a dropped block without shifting later replacements", () => {
  const saved = "def choose(active):\r\n    if active:\r\n        return 1\r\n    return 0\r\n"
  const draft = "def choose(active):\r\n    if active:\r\n    return -1\r\n"
  const { changes, lines } = draftRepairScope(saved, draft, 3)
  expect(changes).toContain("-        return 1")
  expect(changes).toContain("+    return -1")
  expect(draftRepairScope(saved, draft, 80).changes).toBeUndefined()
  expect(draftRepairScope(saved, saved, 3).changes).toBeUndefined()
  const payload = (replacements: { line: number; source: string }[]) => JSON.stringify({ replacements })
  const block = { line: 2, source: "    if active:\n        return 1" }
  const fallback = { line: 3, source: "    return 0" }
  expect(correctDraft(draft, payload([block, fallback]), lines)).toBe(saved)
  expect(correctDraft(draft, payload([fallback, block]), lines)).toBe(saved)
  expect(correctDraft(draft, payload([block, block]), lines)).toBeUndefined()
  expect(correctDraft(draft, payload([{ line: 2, source: "bad\rline" }]), lines)).toBeUndefined()
  const longLine = "message = " + JSON.stringify("x".repeat(8192))
  expect(correctDraft(draft, payload([{ line: 3, source: longLine }]), lines)).toContain(longLine + "\r\n")
  expect(draftCorrectionSchema(lines)).toHaveProperty("properties.replacements.items.properties.line.enum", lines)
})

test("a distant parser error can be repaired at a single earlier edit", async () => {
  const saved = [
    "def measure(value):",
    "    result = value",
    "    if value:",
    "        result = abs(value)",
    ...Array.from({ length: 30 }, (_, i) => "    # sample " + i),
    "    return result",
    "",
  ].join("\n")
  const draft = saved.replace("    if value:", "if value:").replace("        result = abs", "    result = abs")
  const reportedLine = 35
  if (process.platform === "linux") {
    const messages = [{ info: { role: "user" }, parts: [{ type: "text", text: "Implement the change and run the supplied public check." }] }] as MessageV2.WithParts[]
    await expect(checkPythonRepair("measure.py", saved, draft, messages)).rejects.toThrow("at line " + reportedLine)
  }
  const scope = draftRepairScope(saved, draft, reportedLine)
  expect(scope.lines).toEqual([3, 4, ...Array.from({ length: 10 }, (_, i) => 27 + i)])
  expect(scope.changes).toContain("+if value:")
  expect(draftCorrectionSchema(scope.lines)).toHaveProperty("properties.replacements.items.properties.line.enum", scope.lines)
  const replacements = [{ line: 3, source: "    if value:" }, { line: 4, source: "        result = abs(value)" }]
  expect(correctDraft(draft, JSON.stringify({ replacements }), scope.lines)).toBe(saved)
  expect(correctDraft(draft, JSON.stringify({ replacements: [{ line: 16, source: "    pass" }] }), scope.lines)).toBeUndefined()

  const severalEdits = draft.replace("# sample 12", "# other sample")
  expect(draftRepairScope(saved, severalEdits, reportedLine).lines).toEqual(scope.lines.slice(2))
})

test("public fault locations and diagnosed source regions stay bound to the editable file", () => {
  const source = "one\ntwo\nthree\n"
  const input = (regions: unknown[]) => JSON.stringify({regions})
  expect(checkedRuntimeLine(cwd,path.join(cwd,"table.py"),'File "caller.py", line 8\nFile "table.py", line 2')).toBe(2)
  expect(checkedDiagnosis('{"cause":"wrong guard","intended":"idempotence","lines":[5]}', 3)).toBeUndefined()
  expect(checkedRegionContent(source,input([{startLine:2,endLine:2,sourceCode:"changed"}]))).toBe("one\nchanged\nthree\n")
  expect(checkedRegionContent(source,input([{startLine:1,endLine:2,sourceCode:"x"},{startLine:2,endLine:3,sourceCode:"y"}]))).toBeUndefined()
})

test("overlap feedback names both inclusive ranges and leaves adjacent edits available", () => {
  const original = "oak\r\nash\r\nelm\r\nyew\r\n"
  const region = (startLine: number, endLine: number, sourceCode: string) => ({ startLine, endLine, sourceCode })
  const reasons: string[] = []
  const check = (...regions: ReturnType<typeof region>[]) =>
    checkedRegionContent(original, JSON.stringify({ regions }), "trees.txt", reason => reasons.push(reason))
  const lower = region(1, 2, "birch")
  const higher = region(2, 3, "pine")
  for (const pair of [[lower, higher], [higher, lower]]) {
    expect(check(...pair)).toBeUndefined()
    expect(reasons.pop()).toMatch(/1-2 and 2-3 overlap.*disjoint ranges/)
  }
  expect(check(region(1, 1, "oak"), region(3, 3, "elm"))).toBeUndefined()
  expect(reasons.pop()).toMatch(/source unchanged/)
  expect(check(region(1, 2, "birch\nmaple\nwillow"), region(3, 4, "pine"))).toBe("birch\r\nmaple\r\nwillow\r\npine\r\n")
  expect(reasons).toEqual([])
})

test("SQLite requirement assertions require actual pinned public evidence and only bound data identifiers", () => {
  const docs = {"guide.md":"At version 2 the items table enforces a nonnegative amount. The token is unique."}
  const helper = (table:string,column:string,kind:string,quote:string) => ({table,column,kind,quote})
  const quote = "enforces a nonnegative amount"
  const plan = JSON.stringify({version:2,constraints:[helper("items","amount","nonnegative",quote),helper("items","amount; DROP","not_null",quote)]})
  expect(validatedSqlitePlan(plan,docs)).toEqual({version:2,constraints:[{table:"items",column:"amount",kind:"nonnegative"}]})
  expect(validatedSqlitePlan(plan.replace("nonnegative amount","invented"),docs)).toBeUndefined()
  const module = read("public_suite.py",""), guide=read("guide.md","")
  if (module.state.status!=="completed" || guide.state.status!=="completed") throw new Error("fixture")
  module.state.metadata={display:{sourceHash:"module",text:"import sqlite3"}}
  guide.state.metadata={display:{sourceHash:"guide",text:docs["guide.md"]}}
  expect(sqliteRequirements(cwd,"python -m unittest public_suite",[module,guide],{"public_suite.py":"module","guide.md":"guide"})?.module).toBe("public_suite")
  expect(sqliteRequirements(cwd,"python -m unittest public_suite",[module,guide],{"public_suite.py":"changed","guide.md":"guide"})).toBeUndefined()
})

test("SQLite requirements use pinned workspace paths for nested callers and documentation", () => {
  const command = "python -m unittest tests.checks"
  const caller = "import sqlite3"
  const guide = "The labels table has a unique code."
  const digest = (text: string) => createHash("sha256").update(text).digest("hex")
  const pins = { "tests/checks.py": digest(caller), "docs/guide.md": digest(guide) }
  function receipt(name: string, text: string, displayed = name) {
    const part = read(path.resolve(cwd, name), text)
    if (part.state.status !== "completed") throw new Error("Expected a completed read")
    part.state.metadata = {
      display: { type: "file", path: path.resolve(cwd, displayed), text, sourceHash: digest(text), truncated: false },
    }
    return part
  }
  const module = receipt("tests/checks.py", caller)
  const doc = receipt("docs/guide.md", guide)
  expect(sqliteRequirements(cwd, command, [module, doc], pins)).toEqual({
    module: "tests.checks",
    caller,
    docs: { "docs/guide.md": guide },
  })
  expect(sqliteRequirements(cwd, command, [module, receipt("docs/guide.md", guide + " changed")], pins)).toBeUndefined()
  expect(sqliteRequirements(cwd, command, [module, doc], { "tests/checks.py": digest(caller) })).toBeUndefined()
  const outside = "../other/guide.md"
  expect(
    sqliteRequirements(cwd, command, [module, receipt(outside, guide)], { ...pins, [outside]: digest(guide) }),
  ).toBeUndefined()
  expect(sqliteRequirements(cwd, command, [module, receipt("docs/guide.md", guide, outside)], pins)).toBeUndefined()
})

test("only complete public unittest reports can establish a regression across named cases", () => {
  const summary = "\nRan 2 tests in 0.001s\n\nFAILED (failures=1, errors=1)\n"
  const report = "FAIL: test_order (Checks) (row=4)\nERROR: test_reject (Checks)\n" + summary
  expect(publicUnitFailures(report)).toEqual(["test_order (Checks) (row=4)","test_reject (Checks)"])
  expect(publicUnitFailures("FAIL: test_order (Checks)\n" + summary)).toBeUndefined()
  expect(publicRegression(["a"],["a","b"])).toBe(true)
  expect(publicRegression(["a"],["b","c"])).toBe(false)
  expect(publicRegression(["a","b"],["a","b"])).toBe(false)
})

test("a truncated generated C module keeps its previous parseable source", async () => {
  const src = '#include "units.h"\nint unit(int x) { return x; }\n'
  expect(await inspectCModule("units.c",src,'#include "units.h"\nint unit(int x) {\n if (x) {\n // unfinished')).toEqual({kind:"incomplete"})
  expect(await inspectCModule("units.c",src,src.replace("return x;","/* { */ return x;"))).toBeUndefined()
  expect(await inspectCModule("units.c",src,src + "#if ENABLED\nint extra() {\n#endif")).toBeUndefined()
})

test("C closing-brace evidence excludes preprocessing, quoted tokens and existing parse failures", async () => {
  const source = '#include "blocks.h"\r\nint shade(int n) { return n; }\r\n'
  const prefix = '#include "blocks.h"\n'
  const inspect = (next: string, previous = source) => inspectCModule("shade.c", previous, next)
  expect(await inspect(source + "}\r\n")).toEqual({ kind: "extraClose", line: 3, column: 1 })
  expect(await inspect(source.replace("return n;", "/* } */ const char *s = \"} {\"; return s[0] + n;"))).toBeUndefined()
  expect(await inspect(prefix + "#ifdef LOCAL\nint shade(int n) {\n#else\nint shade(int n) {\n#endif\nreturn n;\n}")).toBeUndefined()
  expect(await inspect(prefix + "#define ENTER() {\nint shade(int n) { ENTER(); return n; } }")).toBeUndefined()
  expect(await inspect(prefix + "int shade(int n) { enter_scope(); return n; } }")).toBeUndefined()
  expect(await inspect(source.replace('"blocks.h"', '"alternate.h"') + "}")).toBeUndefined()
  expect(await inspect(source, source + "}")).toBeUndefined()
})

test("exact patch anchors preserve whitespace and distinguish repeated statements", () => {
  const text = "if invalid:\n    stop()\nif stale:\n    stop()\n"
  expect(exactSourceAnchors(text)).toContain("if stale:\n    stop()")
  expect(exactSourceAnchors(text)).not.toContain("    stop()")
  const long = Array.from({length:30},(_,i) => "step_"+i+"()").join("\n")
  expect(exactSourceAnchors(long,16)).toContain("step_15()")
  expect(exactSourceAnchors(long,16)).not.toContain("step_1()")
  expect(nativePublicPhase("/w","/w/unit.c","Check failed at /w/public.c:19: x == 4",{"public.c":"hash"})).toBe("runtime")
  expect(nativePublicPhase("/w","/w/unit.c","Check failed at /w/ignored.c:19: x == 4",{"public.c":"hash"})).toBeUndefined()
  expect(nativePublicPhase("/w","/w/unit.c","/w/unit.c:4:5: error: undeclared",{})).toBe("compiler")
})

test("only a documented CLI imported by the public test can exercise an unsupported database version", () => {
  const doc = {spec:"Version 3 to version 4. Reject unsupported versions. CLI python item.py DATABASE prints an error and exits nonzero."}
  expect(documentedUnsupportedCli(doc,"from item import convert",4)).toEqual({file:"item.py",version:5})
  expect(documentedUnsupportedCli({spec:doc.spec+" A second run is a no-op."},"from item import convert",4)).toEqual({file:"item.py",version:5,repeatNoop:true})
  expect(documentedUnsupportedCli(doc,"from private import convert",4)).toBeUndefined()
  expect(documentedUnsupportedCli(doc,"from item import convert",3)).toBeUndefined()
  expect(documentedUnsupportedCli({spec:doc.spec.replace("Reject unsupported versions.","")},"from item import convert",4)).toBeUndefined()
  expect(JSON.stringify(checkedProposalSchema(true,["    return 1"]))).toContain('"enum":["    return 1"]')
})

test("parser rejection belongs only to the unchanged file and the identical proposed bytes", () => {
  const failures = parserRejections()
  const file = path.resolve("ticket.py")
  const broken = "def load():\nreturn 3\n"
  const diagnostic = "Proposed change introduces a Python syntax error in " + file + ": expected an indented block at line 2"
  failures.remember(file, "base-A", broken, diagnostic)
  const first = failures.latest(file, "base-A")
  expect(first).toMatchObject({ diagnostic, line: 2, sourceLine: "return 3" })
  // A second proposal can fail on the same reported line with different source.
  const another = broken.replace("return 3", "return 9")
  failures.remember(file, "base-A", another, diagnostic)
  expect(failures.latest(file, "base-A")).toMatchObject({ diagnostic, line: 2, sourceLine: "return 9" })
  expect(failures.latest(file, "base-A")?.sourceHash).not.toBe(first?.sourceHash)
  expect(failures.latest(file, "base-B")).toBeUndefined()
  expect(failures.latest(file + ".other", "base-A")).toBeUndefined()
  expect(parserRejections().latest(file, "base-A")).toBeUndefined()
  expect(failures.get(file, "base-A", broken)).toBe(diagnostic)
  expect(failures.get(file, "base-A", broken.replace("return", "    return"))).toBeUndefined()
  expect(failures.get(file, "base-B", broken)).toBeUndefined()
  expect(failures.get(file + ".other", "base-A", broken)).toBeUndefined()
  for (const error of ["User rejected the write", "Worker unavailable", "Permission denied"]) {
    failures.remember(file, "base-B", broken, error)
    expect(failures.get(file, "base-B", broken)).toBeUndefined()
    expect(failures.latest(file, "base-B")).toBeUndefined()
  }
})

test("a rejected JavaScript or JSX draft retains the actual parser line and exact source identity", () => {
  const failures = parserRejections()
  for (const [name, before, proposed] of [
    ["handler.mjs", "export function value() {\n  return 4\n}", "export function value() {\n  return await 4\n}"],
    ["label.jsx", "const label = <span>\nhello</span>", "const label = <span>\nhello</section>"],
  ]) {
    const file = path.resolve(name)
    let diagnostic = ""
    try { checkSyntax(file, before, proposed) } catch (error) { diagnostic = (error as Error).message }
    expect(rejectedSyntaxLine(file, diagnostic)).toBe(2)
    expect(rejectedSyntaxLine(file + ".other", diagnostic)).toBeUndefined()
    failures.remember(file, "base", proposed, diagnostic)
    expect(failures.get(file, "base", proposed)).toBe(diagnostic)
    expect(failures.get(file, "base", before)).toBeUndefined()
    expect(failures.get(file, "new base", proposed)).toBeUndefined()
  }
})

test("checked regions preserve neighboring lines and report an ambiguous deletion", () => {
  for (const newline of ["\n", "\r\n"]) {
    const source = ["before", "section", "first value", "second value", "footer", "after", ""].join(newline)
    let feedback: string | undefined
    const apply = (startLine: number, endLine: number, sourceCode: string) =>
      checkedRegionContent(source, JSON.stringify({regions: [{startLine, endLine, sourceCode}]}), "palette.txt", reason => { feedback = reason })
    expect(apply(2, 5, "section" + newline + "first value")).toBeUndefined()
    expect(feedback).toContain("delete neighboring lines")
    expect(apply(2, 5, "footer")).toBeUndefined()
    expect(apply(2, 5, "section" + newline)).toBeUndefined()
    expect(apply(3, 4, "")).toBe(["before", "section", "footer", "after", ""].join(newline))
    expect(apply(3, 4, "  ")).toBe(["before", "section", "  ", "footer", "after", ""].join(newline))
    expect(apply(2, 4, "section updated")).toBe(["before", "section updated", "footer", "after", ""].join(newline))
    expect(checkedRegionContent(source, JSON.stringify({regions:[
      {startLine: 2, endLine: 5, sourceCode: "footer"}, {startLine: 6, endLine: 6, sourceCode: "changed"},
    ]}))).toBeUndefined()
  }
  const mixed = "first\nrepeat\r\nremain\nend\r\n"
  expect(checkedRegionContent(mixed, JSON.stringify({regions:[{startLine:2,endLine:3,sourceCode:"repeat"}]}))).toBeUndefined()
  expect(checkedRegionContent(mixed, JSON.stringify({regions:[{startLine:2,endLine:2,sourceCode:"new"}]}))).toBe("first\nnew\r\nremain\nend\r\n")
})

test("failed restricted edits reopen distant regions of the same file across source revisions", () => {
  const scope = repairLocations()
  const source = Array.from({length: 80}, (_, i) => "value_" + i + "()").join("\n")
  const anchors = exactSourceAnchors(source, new Set([11, 12, 13, 14]))!
  expect(scope.next("codec", anchors, false, "baseline")).toEqual({chooseRegions: false, anchors})
  expect(scope.needsFullSource("codec")).toBe(true)
  expect(scope.needsFullSource("independent")).toBe(false)
  expect(scope.next("codec", anchors, false, "baseline")).toEqual({chooseRegions: true, anchors: undefined})
  const changed = source.replace("value_11()", "retry_codec()")
  const regions = [{startLine: 3, endLine: 3, sourceCode: "start_codec()"}, {startLine: 76, endLine: 76, sourceCode: "finish_codec()"}]
  const result = checkedRegionContent(changed, JSON.stringify({regions}))
  expect(result).toBe(changed.replace("value_2()", "start_codec()").replace("value_75()", "finish_codec()"))
  expect(checkedRegionContent(changed, JSON.stringify({regions: [{...regions[0], endLine: 80}]}))).toBeUndefined()
  expect(scope.needsFullSource("codec")).toBe(false)
  expect(scope.next("native", anchors, true, "baseline").chooseRegions).toBe(false)
  expect(scope.needsFullSource("native")).toBe(false)
})

test("a failed reader diagnosis allows a coordinated edit to the writer and reader on the same evidence", () => {
  const scope = repairLocations()
  const file = "palette.js"
  const source = [
    "export function pack(label) {", "  return [label]", "}", "",
    "export function unpack(record) {", "  return record[0]", "}",
  ].join("\n")
  const reader = ["  return record[0]"]
  const writer = "  return [label]"
  const evidence = "unchanged source and public round-trip diagnostic"
  expect(scope.next(file, reader, false, evidence).anchors).toEqual(reader)
  expect(scope.next(file, reader, false, evidence).chooseRegions).toBe(true)
  const retry = scope.next(file, reader, false, evidence)
  expect(retry.anchors).toBeUndefined()
  expect(retry.suggested).toEqual(reader)
  const schema = checkedProposalSchema(true, retry.anchors)
  expect(JSON.stringify(schema)).not.toContain('"enum"')
  const answer = {edits: [
    {before: writer, after: "  return {label}"},
    {before: reader[0], after: "  return record.label"},
  ]}
  expect(checkedProposalContent(JSON.stringify(answer), source, true)).toBe(
    source.replace(writer, answer.edits[0].after).replace(reader[0], answer.edits[1].after),
  )
  const expected = source.replace(writer, answer.edits[0].after).replace(reader[0], answer.edits[1].after)
  const alternatives = JSON.stringify({alternatives: [answer, {edits: [{before: "unknown", after: "invalid"}]}]})
  expect(distinctPatches(alternatives, source, reader, new Set())).toEqual([])
  expect(distinctPatches(alternatives, source, retry.anchors, new Set())).toEqual([expected])
  expect(distinctPatches(alternatives, source, retry.anchors, new Set([expected]))).toEqual([])
  expect(scope.next(file, reader, false, evidence).chooseRegions).toBe(true)
  expect(scope.next(file, reader, false, "new public failure").anchors).toEqual(reader)
  expect(scope.next(file, reader, false, "new public failure").chooseRegions).toBe(true)
  expect(scope.next(file, [writer], false, "new public failure").anchors).toEqual([writer])
  expect(scope.next("another.js", reader, false, evidence).anchors).toEqual(reader)
})

test("a different failing assertion in the same pinned method retains its last observed snapshot", () => {
  const next = publicAssertionHistory()
  const root = path.resolve("public-project")
  const file = path.join(root, "checks.py")
  const pinned = {"checks.py": "original"}
  const result = (line: number, actual: string, method = "test_round_trip") =>
    `FAIL: ${method} (suite.Codec)\nTraceback (most recent call last):\n  File "${file}", line ${line}, in ${method}\n    self.assertEqual(result, expected)\nAssertionError: ${actual}\n\nRan 2 tests in 0.02s\n\nFAILED (failures=1)\n`
  expect(next(root, result(83, "saved != loaded"), pinned, "tree-A", "receipt-A")).toBeUndefined()
  const history = next(root, result(41, "invalid prefix"), pinned, "tree-B", "receipt-B")
  expect(history?.currentSnapshot).toBe("tree-B")
  expect(history?.currentReceipt).toBe("receipt-B")
  expect(history?.previous).toHaveLength(1)
  expect(history?.previous[0]).toMatchObject({snapshot: "tree-A", receipt: "receipt-A", currentFailure: {file: "checks.py", line: 41}})
  expect(history?.previous[0].diagnostic).toContain("checks.py:83")
  expect(history?.previous[0].diagnostic).toContain("saved != loaded")
  expect(history?.status).toContain("no current result")
  expect(next(root, result(41, "invalid prefix"), {}, "untrusted", "unknown")).toBeUndefined()
  expect(next(root, result(58, "new failure", "test_headers"), pinned, "tree-C", "receipt-C")).toBeUndefined()
  expect(next(root, result(41, "invalid prefix"), pinned, "tree-D", "receipt-D")).toBeUndefined()
})

test("failure replay anchors only observed lines of the named public CLI", () => {
  const trace = "Expected rejection. Diagnostic replay of check.py: <module>:11 -> run:3 -> run:4 (return) -> <module>:11 (return)\n"
  expect([...publicTraceLines("/work/check.py",trace)!]).toEqual([3,4])
  expect(publicTraceLines("/work/other.py",trace)).toBeUndefined()
  expect(exactSourceAnchors("first()\n    second()\nthird()",new Set([2]))).toEqual(["    second()"])
})

test("structured public repairs preserve case details while removing transient runtime locations and duration", () => {
  expect(publicCheckText("/scratch/run","File /scratch/run/units.py\nRan 2 tests in 0.091s\nexpected 0.091s"))
    .toBe("File units.py\nRan 2 tests\nexpected 0.091s")
  expect(checkedEnvironment(["<env>\n  Platform: linux\n  Global config: /run1/config (same structure)\n</env>"]))
    .toEqual(["<env>\n  Platform: linux\n</env>"])
})

test("CLI repairs use the public entrypoint reached and preserve previously verified obligations", () => {
  const trace = "Diagnostic replay of items.py: <module>:40 -> main:32 -> convert:4 -> convert:5 (return) -> main:32 (return)"
  expect(publicCliFunctions("from items import convert as run, clean\nimport other","items.py")).toEqual(["convert","clean"])
  expect([...publicTraceLines("items.py",trace,["convert"])!]).toEqual([4,5])
  const plan = {version:2,constraints:[{table:"items",column:"n",kind:"nonnegative" as const}],unsupportedCli:{file:"items.py",version:3,repeatNoop:true as const}}
  const schema = "Verified 1 SQLite constraints in 1 public snapshot(s)"
  expect(completedSqliteChecks(schema,plan)).toEqual(["schema"])
  expect(completedSqliteChecks(schema+"\nPublic Python CLI preserved the target-version 2 database on a second run",plan)).toEqual(["schema","repeat at version 2"])
})

test("the repair input presents actual public version cases and a bounded window of observed source", () => {
  const plan = {version:6,constraints:[],unsupportedCli:{file:"items.py",version:7,repeatNoop:true as const}}
  expect(publicVersionCases(plan)?.map(row=>row.user_version)).toEqual([6,7,8])
  expect(publicVersionCases({...plan,unsupportedCli:undefined})).toBeUndefined()
  const rows = checkedSourceWindow(Array.from({length:40},(_,i)=>"line "+(i+1)),new Set([18,19]))
  expect(rows[0].line).toBe(13)
  expect(rows.at(-1)?.line).toBe(24)
})

test("a universal public validation clause is also considered for a singleton collection", () => {
  expect(universalValidation("If any record is invalid, leave the input intact.")?.examples).toContain("a single invalid item")
  expect(universalValidation("Skip entries that cannot be converted.")).toBeUndefined()
})

test("SQLite schema constraints cite enumerated statements from the observed public requirements", () => {
  const docs = {"guide.md":"Version 3 has books. Require a nonnegative count.\nDo not change the interface."}
  const refs = sqliteEvidence(docs)
  expect(refs.map(x=>[x.id,x.line,x.text])).toEqual([[1,1,"Version 3 has books."],[2,1,"Require a nonnegative count."],[3,2,"Do not change the interface."]])
  expect(JSON.stringify(sqlitePlanSchema(refs))).toContain('"enum":[1,2,3]')
  const candidate=(sourceRef:number)=>JSON.stringify({version:3,constraints:[{table:"books",column:"count",kind:"nonnegative",sourceRef}]})
  expect(validatedSqlitePlan(candidate(2),docs)?.constraints).toHaveLength(1)
  expect(validatedSqlitePlan(candidate(3),docs)).toBeUndefined()
  expect(validatedSqlitePlan(candidate(4),docs)).toBeUndefined()
})

test("private comparisons select only distinct checked replacements at the observed anchors", () => {
  const source="x = 1\ny = 4\n"
  const make=(before:string,after:string)=>({edits:[{before,after}]})
  const alt=JSON.stringify({alternatives:[make("x = 1","x = 3"),make("x = 1","x = 3"),make("y = 4","y = 2")]})
  expect(distinctPatches(alt,source,["x = 1"],new Set())).toEqual(["x = 3\ny = 4\n"])
  expect(distinctPatches(alt,source,["x = 1"],new Set(["x = 3\ny = 4\n"]))).toEqual([])
  expect(JSON.stringify(alternativePatchSchema(["x = 1"]))).toContain('"maxItems":3')
})

test("region replacement preserves a selected Python stub signature for an indented body", () => {
  const source = "class Clock:\n    async def tick(self, rate: int) -> int:\n        raise NotImplementedError()\n"
  const change = (sourceCode:string) => JSON.stringify({regions:[{startLine:2,endLine:3,sourceCode}]})
  expect(checkedRegionContent(source,change("        return rate + 1"),"clock.py")).toBe(source.replace("raise NotImplementedError()", "return rate + 1"))
  expect(checkedRegionContent(source,change("    async def tick(self, rate: int) -> int:\n        return rate + 1"),"clock.py")).toBe(source.replace("raise NotImplementedError()", "return rate + 1"))
  expect(checkedRegionContent(source,change("        return rate + 1"),"clock.txt")).not.toContain("def tick")
  expect(checkedRegionContent(source.replace("raise NotImplementedError()", "return -1"),change("        return rate + 1"),"clock.py")).not.toContain("def tick")
})

test("a private unittest candidate can replace an error with an original assertion while preserving every other failing assertion", () => {
  const output = (first:"ERROR"|"FAIL",line:number,other="self.assertEqual(other, 3)") => [
    first+": test_one (suite.Probe)", "------", "Traceback (most recent call last):",
    '  File "/project/suite.py", line 7, in test_one', first==="ERROR"?"    value=get()":"    self.assertEqual(value, 2)",
    first==="ERROR"?"TypeError: invalid argument":"AssertionError: wrong value",
    "======", "FAIL: test_two (suite.Probe)", "-----", "Traceback (most recent call last):",
    '  File "/project/suite.py", line '+line+', in test_two', "    "+other, "AssertionError: wrong value",
    "-----", "Ran 2 tests in 0.001s", "", first==="ERROR"?"FAILED (errors=1, failures=1)":"FAILED (failures=2)",
  ].join("\n")
  const locations=(text:string)=>publicUnitLocations("/project",text,{"suite.py":"pinned"})
  const initial=locations(output("ERROR",15)),partial=locations(output("FAIL",15))
  expect(advancedPublicUnit(initial,partial)).toBe(true)
  expect(advancedPublicUnit(initial,locations(output("FAIL",12)))).toBe(false)
  expect(advancedPublicUnit(partial,initial)).toBe(false)
  expect(publicUnitLocations("/project",output("FAIL",15),{})).toBeUndefined()
  expect(locations(output("FAIL",15,"candidate_code()"))).toBeUndefined()
})

test("repair context preserves the published wording of conversion rules for any editable language", () => {
  const target = path.join(cwd, "phase.js")
  const requirements = "Never convert missing values to zero. Convert pending dates to midnight."
  const page = (value: string) => "<type>file</type>\n<content>\n1: " + value + "\n</content>\n\n(End of file - total 1 line)"
  const guide = read("rules.txt", page(requirements))
  if (guide.state.status !== "completed") throw new Error("Expected a completed read")
  guide.state.metadata = { display: { sourceHash: "current" } }
  const reads = [guide, read(target, page("export default 0"))]
  expect(checkedRepairContext(cwd, target, reads, 2000, { "rules.txt": "current" }).documents).toEqual({ "rules.txt": requirements })
  expect(checkedRepairContext(cwd, target, reads, 2000, { "rules.txt": "stale" }).documents).toEqual({})
})

test("compared alternatives report their changed public statements", () => {
  expect(changedPublicStatements("def f():\n    return 10\n","def f():\n    return 20\n")).toEqual({line:2,current:"    return 10",alternative:"    return 20"})
  expect(changedPublicStatements("no change","no change")).toBeUndefined()
})

test("published assertRaises cases focus conditional exits inside their diagnosed Python function", () => {
  const log = "F\nFAIL: test_rejects (cases.Spec)\n------\nTraceback (most recent call last):\n  File \"/p/cases.py\", line 8, in test_rejects\n    with self.assertRaises(ValueError):\nAssertionError: ValueError not raised\n-----\nRan 1 test in 0.001s\n\nFAILED (failures=1)"
  expect(unmetPublicExceptions("/p",log,{"cases.py":"pin"})).toEqual([{test:"test_rejects (cases.Spec)",file:"cases.py",line:8,expects:"ValueError"}])
  expect(unmetPublicExceptions("/p",log,{})).toBeUndefined()
  expect(unmetPublicExceptions("/p",log.replace("ValueError not raised","unexpected value"),{"cases.py":"pin"})).toBeUndefined()
  const code=["def parse(data):","    for x in data:","        if not x:","            continue","        if x < 0:","            continue","    return data","","def other():","    if True:","        pass"].join("\n")
  expect([...conditionalPythonExits(code,[4])!]).toEqual([3,4,5,6])
  expect([...conditionalPythonExits(code,[4],new Set([2,3,4,5,7]))!]).toEqual([3,4])
  expect(tracedPublicLines('{"file":"field.py","lines":[4,4,5]}',"field.py")).toEqual([4,5])
  expect(tracedPublicLines('{"file":"field.py","lines":[1,-2]}',"field.py")).toBeUndefined()
  expect(tracedPublicLines('untrusted log\n{"file":"field.py","lines":[4]}',"field.py")).toBeUndefined()
})

test("numeric constraints must apply to the cited field inside a sentence containing several fields", () => {
  const docs={"g.md":"Version 4 has contacts(code TEXT, priority INTEGER, cost_units INTEGER). Reject repeated codes and negative priorities. A CHECK(cost_units >= 0) is required."}
  const json=(column:string,sourceRef:number)=>JSON.stringify({version:4,constraints:[{table:"contacts",column,kind:"nonnegative",sourceRef}]})
  expect(validatedSqlitePlan(json("code",2),docs)).toBeUndefined()
  expect(validatedSqlitePlan(json("priority",2),docs)?.constraints[0].column).toBe("priority")
  expect(validatedSqlitePlan(json("cost_units",3),docs)?.constraints[0].column).toBe("cost_units")
  expect(validatedSqlitePlan(json("priority",3),docs)).toBeUndefined()
})

test("a schema probe must cite the constrained field and the exact foreign key target", () => {
  const docs = { "protocol.md": [
    "Version 7 has flocks with tag, label, owner_id, and route_id, plus ports with id and code.",
    "The label is optional, but tag must be unique.",
    "Duplicate labels are allowed.",
    "The tag is required.",
    "owner_id INTEGER NOT NULL REFERENCES ports(id).",
    "The label must not be unique.",
    "Reject duplicate normalized tags and negative balances.",
  ].join("\n") }
  const plan = (column: string, kind: string, sourceRef: number, other = {}) =>
    validatedSqlitePlan(JSON.stringify({ version: 7, constraints: [{ table: "flocks", column, kind, sourceRef, ...other }] }), docs)
  expect(plan("tag", "unique", 2)?.constraints).toHaveLength(1)
  expect(plan("label", "unique", 2)).toBeUndefined()
  expect(plan("label", "unique", 3)).toBeUndefined()
  expect(plan("label", "unique", 6)).toBeUndefined()
  expect(plan("tag", "unique", 7)?.constraints).toHaveLength(1)
  expect(plan("label", "unique", 7)).toBeUndefined()
  expect(plan("tag", "not_null", 4)?.constraints).toHaveLength(1)
  expect(plan("label", "not_null", 4)).toBeUndefined()
  expect(plan("owner_id", "not_null", 5)?.constraints).toHaveLength(1)
  const target = { refTable: "ports", refColumn: "id" }
  expect(plan("owner_id", "foreign_key", 5, target)?.constraints).toHaveLength(1)
  expect(plan("route_id", "foreign_key", 5, target)).toBeUndefined()
  expect(plan("owner_id", "foreign_key", 5, { ...target, refColumn: "code" })).toBeUndefined()
})

test("checked alternatives accept model-authored edits to an executed guard with an arbitrary expression", () => {
  const line = "    if state.get('phase') in closed:"
  const source = ["def apply(state, closed):", line, "        return", "    advance(state)", ""].join("\n")
  const anchors = exactSourceAnchors(source, new Set([2, 3]))!
  const changed = "    if state.get('phase') == closed[-1]:"
  const proposal = JSON.stringify({ alternatives: [
    { edits: [{ before: line, after: changed }] },
    { edits: [{ before: "    advance(state)", after: "    return" }] },
  ] })
  expect(distinctPatches(proposal, source, anchors, new Set())).toEqual([source.replace(line, changed)])
  expect(distinctPatches(proposal, source, anchors, new Set([source.replace(line, changed)]))).toEqual([])
})

test("native exceptions identify executed throw sites only with a pinned public caller", () => {
  const source = 'void handle() {\n  if (bad) {\n    throw std::runtime_error("Unexpected state");\n  }\n}'
  const failure = 'child: Unexpected state\n  File "/w/check.py", line 12, in main\n    run(command)'
  const pinned = {"check.py": "hash"}
  const sites = nativeExceptionLines("/w","/w/unit.cpp",failure,pinned,source)
  expect(sites).toEqual(new Set([3]))
  expect(nativePublicPhase("/w","/w/unit.cpp",failure,pinned,sites)).toBe("runtime")
  expect(nativeExceptionLines("/w","/w/unit.cpp",failure,{},source)).toBeUndefined()
  expect(nativeExceptionLines("/w","/w/unit.cpp",failure,pinned,source.replace("Unexpected", "Different"))).toBeUndefined()
  expect(nativeExceptionLines("/w","/w/unit.cpp",failure.replace("Unexpected state","Unexpected state later"),pinned,source)).toBeUndefined()
  const mixed = failure + "\nCheck failed at /w/check.py:12: expected\n/w/unit.cpp:6:9: error: undeclared"
  expect(nativeExceptionLines("/w","/w/unit.cpp",mixed,pinned,source)).toBeUndefined()
  expect(nativePublicPhase("/w","/w/unit.cpp",mixed,pinned,sites)).toBe("compiler")
})

test("C++ replacements retain a selected stub's outer brace and bind alternatives to its function", async () => {
  const text = 'void previous() {}\nint convert(bool flag) {\n  if (!flag) {\n    throw std::runtime_error("Bad value");\n  }\n  return 4;\n}\nvoid later() {}\n'
  const scope = await nativeFunctionScope("unit.cpp",text,new Set([4]))
  expect(scope?.guards).toEqual([3])
  expect(scope?.lines.has(1)).toBe(false)
  const fixed = "{\n  if (flag) throw std::runtime_error(\"Bad value\");\n  return 4;\n}"
  expect(await nativeBodyAlternatives("unit.cpp",text,scope!,JSON.stringify({bodies:["int convert(bool flag) "+fixed,"int unrelated() {}"]}),new Set()))
    .toEqual(["void previous() {}\nint convert(bool flag) "+fixed+"\nvoid later() {}\n"])

  expect(await nativeBodyAlternatives("unit.cpp",text,scope!,JSON.stringify({bodies:[fixed,fixed,"{} void extra() {}"]}),new Set()))
    .toEqual(["void previous() {}\nint convert(bool flag) "+fixed+"\nvoid later() {}\n"])
  const stub = 'void run() {\n  throw std::runtime_error("implement me");\n}\n'
  const edit = (body:string) => JSON.stringify({regions:[{startLine:2,endLine:3,sourceCode:body}]})
  expect(checkedRegionContent(stub,edit("  if (ok) {\n    work();\n  }"),"unit.cpp")).toBe('void run() {\n  if (ok) {\n    work();\n  }\n}\n')
  expect(checkedRegionContent(stub,edit("  work();\n}"),"unit.cpp")).toBe('void run() {\n  work();\n}\n')
})

test("native recovery sees only pinned project implementations of the included public API", async () => {
  const files:Record<string,string> = {"api.hpp":"int read_value();", "helper.cpp":'#include "api.hpp"\nint read_value() { return 7; }\nint main(){return 3;}',
    "private.cpp":'#include "api.hpp"\nint read_value() { return 8; }'}
  const api=await nativePublicApi("unit.cpp",'#include "api.hpp"\nvoid run(){ throw std::logic_error("TODO"); }',
    {"api.hpp":"h","helper.cpp":"c"},async name=>files[name])
  expect(api?.incomplete).toBe(true)
  expect(api?.definitions).toEqual(["int read_value() { return 7; }"])
})

test("exact edit alternatives report evidence from one original snapshot without applying invalid subsets", () => {
  const source = "north\r\nsignal\r\nwest\r\nsignal\r\n"
  const renamed = { before: "north", after: "south" }
  const alternative = (...edits: { before: string; after: string }[]) => ({ edits })
  const chained = alternative(renamed, { before: "south", after: "east" }, { before: "signal", after: "ready" })
  const conflicting = alternative(renamed, { before: "north", after: "west" })
  const overlap = alternative(renamed, { before: "north\r\nsignal", after: "east" })
  const reports: string[] = []
  const check = (...alternatives: ReturnType<typeof alternative>[]) =>
    distinctPatches(JSON.stringify({ alternatives }), source, undefined, new Set(), reason => reports.push(reason))
  expect(check(chained, conflicting, overlap)).toEqual([])
  expect(reports).toHaveLength(4)
  expect(reports[0]).toContain('Alternative 1. Edit 2 anchor "south" is absent from the original file and occurs in the replacement from edit 1.')
  expect(reports[1]).toContain('Alternative 1. Edit 3 anchor "signal" matches multiple places')
  expect(reports[2]).toContain("Alternative 2. Edit 2 conflicts with edit 1")
  expect(reports[3]).toMatch(/Alternative 3\. Edits [12] and [12] overlap/)
  reports.length = 0
  const valid = alternative({ before: "west\r\nsignal", after: "west\r\nready" }, renamed)
  expect(check(chained, valid)).toEqual(["south\r\nsignal\r\nwest\r\nready\r\n"])
  expect(reports).toHaveLength(2)
  reports.length = 0
  expect(check(alternative({ before: "later", after: "now" }), alternative({ before: "west", after: "west" }))).toEqual([])
  expect(reports).toEqual(['Alternative 1. Edit 1 anchor "later" is absent from the original file.',
    "Alternative 2. The proposed edits leave the original bytes unchanged."])
  reports.length = 0
  expect(distinctPatches(JSON.stringify({ alternatives: [valid] }), source, ["north"], new Set(), reason => reports.push(reason))).toEqual([])
  expect(reports[0]).toContain("outside this request's permitted choices")
  const prior = source.replace("north", "south")
  reports.length = 0
  expect(distinctPatches(JSON.stringify({ alternatives: [alternative(renamed)] }), source, undefined, new Set([prior]), reason => reports.push(reason))).toEqual([])
  expect(reports[0]).toContain("already checked")
})
