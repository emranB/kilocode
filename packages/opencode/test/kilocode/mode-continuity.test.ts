import { recovery } from "@/kilocode/sovereign/recovery"
import path from "node:path"
import { registeredParentChecks } from "@/kilocode/sovereign/edit-build"
import { test, expect } from "bun:test"
import type { MessageV2 } from "@/session/message-v2"
import { PartID, SessionID, MessageID } from "@/session/schema"
import { Permission } from "@/permission"
import { planAllowlistExceptions } from "@/kilocode/agent"
import { codingPolicyRefusal, debugApproval, decisionQuestion, namedWorkspaceFiles, narratedInspections, pendingDiagnosis, scopedEditAllowed, awaitsModeDecision, debugFixApproved, diagnosticCommandAllowed, availableDuringDiagnosis, turnEvidence } from "@/kilocode/session/mode-continuity"
import { lastParentFailure, parentCheckResult, parentCheckPassed, parentRepairTarget, pendingCheckRecovery, pendingWorkerExit, pendingWorkerChecks, simulatedTool } from "@/kilocode/session/mode-continuity"

test("a reported parent failure gets a bounded repair turn after outstanding checks were requested", () => {
  const commands = ["check palette", "check layout"]
  const untested = pendingCheckRecovery(commands)
  const failed = pendingCheckRecovery(commands, { command: "check palette", snapshot: "source-A" })
  expect(pendingCheckRecovery(commands, { command: "private branch check", snapshot: "source-A" })).toEqual(untested)
  expect(failed.instruction).toContain("made no tool call and changed no files")
  expect(failed.instruction).toContain("before asking for this check again")
  expect(untested.signature).not.toBe(failed.signature)
  expect(pendingCheckRecovery(commands, { command: "check layout", snapshot: "source-A" }).signature).toBe(failed.signature)
  const selection = {providerID: "ollama", modelID: "final"} as MessageV2.User["model"]
  const route = recovery([selection])
  expect(route.fail(untested.signature)).toBe("diagnostic")
  expect(route.fail(failed.signature)).toBe("requirements")
  expect(route.fail(failed.signature)).toBe("diagnostic")
  expect(route.fail(failed.signature)).toBe("stalled")
  const changed = pendingCheckRecovery(commands, { command: "check palette", snapshot: "source-B" })
  expect(route.fail(changed.signature)).not.toBe("stalled")
})

test("a tool-free output cap keeps pending checks on the bounded repair route", () => {
  const pending = { commands: ["check palette", "check layout"], editableFiles: ["palette.ts"], blocked: false, cached: undefined }
  const parts = (snapshot: string) => [{ type: "step-finish", snapshot }] as MessageV2.Part[]
  const route = recovery([{ providerID: "ollama", modelID: "final" } as MessageV2.User["model"]])
  function attempt(finish: string | undefined, snapshot: string) {
    const reply = pendingWorkerExit(pending, "continue", finish, parts(snapshot))
    if (!reply || reply.blocked) throw new Error("Expected a repair turn")
    const next = pendingCheckRecovery(reply.commands, undefined, reply.snapshot)
    expect(next.instruction).toContain("Run the approved checks")
    return route.fail(next.signature)
  }
  expect(attempt("length", "A")).toBe("diagnostic")
  expect(attempt("unknown", "A")).toBe("requirements")
  expect(attempt("other", "B")).toBe("diagnostic")
  expect(attempt(undefined, "B")).toBe("requirements")
  expect(attempt("stop", "B")).toBe("stalled")
  expect(pendingWorkerExit(undefined, "continue", "length", parts("B"))).toBeUndefined()
  expect(pendingWorkerExit(pending, "continue", "content-filter", parts("B"))).toBeUndefined()
  expect(pendingWorkerExit(pending, "continue", "error", parts("B"))).toBeUndefined()
  expect(pendingWorkerExit(pending, "compact", "length", parts("B"))).toBeUndefined()
  expect(pendingWorkerExit(pending, "stop", "stop", parts("B"))).toBeUndefined()
})

test("a parent check keeps its own failed receipt until the same source passes or the task moves on", () => {
  const root = path.resolve("project")
  const commands = registeredParentChecks(JSON.stringify({
    success: {test: "check colors", lint: "check form"},
    parallel: {plans: {preview: ["check", "colors", "--private"]}},
  }))!
  expect([...commands]).toEqual(["check colors", "check form"])
  expect(registeredParentChecks('{"success":{"test":"single"}}')).toBeUndefined()
  const user = {role: "user", id: "request", sessionID: "current"} as MessageV2.User
  const step = (command: string, exit: number, tree = "source-A", options = {}, metadata = {}) => ({
    info: {role: "assistant", parentID: user.id, sessionID: user.sessionID, id: "reply", path: {cwd: root}},
    parts: [{type: "step-start", snapshot: tree}, {type: "tool", tool: "bash", id: "part", callID: "call",
      state: {status: "completed", input: {command, ...options}, output: "invalid color", metadata: {exit, ...metadata}}},
      {type: "step-finish", snapshot: tree}],
  }) as unknown as MessageV2.WithParts
  const failed = step("check colors", 1)
  const passed = step("check colors", 0)
  expect(parentCheckPassed([passed, step("check form", 1)], user, root, "check colors", "source-A")).toBe(true)
  expect(parentCheckPassed([passed, failed], user, root, "check colors", "source-A")).toBe(false)
  expect(parentCheckPassed([passed, step("check form", 1, "source-B")], user, root, "check colors", "source-B")).toBe(false)
  const find = (...rows: MessageV2.WithParts[]) => lastParentFailure(rows, user, root, commands)
  expect(find(failed, step("check form", 0))).toMatchObject({command: "check colors", callID: "call", snapshot: "source-A", output: "invalid color"})
  expect(find(failed, step("check colors", 0))).toBeUndefined()
  expect(find(failed, step("check form", 0, "source-B"))).toBeUndefined()
  expect(find(step("check colors --private", 1))).toBeUndefined()
  const direct = new Set(["check colors --sample"])
  const sample = step("check colors --sample", 1)
  expect(lastParentFailure([sample], user, root, commands, direct)?.command).toBe("check colors --sample")
  const nested = step("sequence", 1, "source-A", {}, { checks: [{ command: "check colors --sample", exit: 1 }] })
  expect(lastParentFailure([nested], user, root, commands, direct)).toBeUndefined()
  expect(find(step("check colors", 1, "source-A", {candidateCheck: "private"}))).toBeUndefined()
  expect(find(step("check colors", 1, "source-A", {workdir: "branch"}))).toBeUndefined()
  expect(find(failed, step("compound", 0, "source-A", {}, {checks: [{command: "check colors", exit: 0}]}))).toBeUndefined()
  const sequence = step("check form && check colors", 2, "source-A", {}, {checks: [
    {command: "check form", exit: 0},
    {command: "check colors", exit: 2, diagnostic: "ambiguous palette", outputPath: "colors.log"},
  ]})
  for (const history of [[sequence], [failed, sequence]]) {
    expect(find(...history)).toMatchObject({
      command: "check colors", exit: 2, output: "ambiguous palette", outputPath: "colors.log",
    })
  }
  expect(find(sequence, step("check colors", 0))).toBeUndefined()
  const older = step("check form && check colors", 2, "source-A", {}, {checks: [
    {command: "check colors", exit: 2, outputPath: "old-colors.log"},
  ]})
  expect(find(older)).toMatchObject({command: "check colors", exit: 2, output: "", outputPath: "old-colors.log"})
  expect(lastParentFailure([failed], {...user, sessionID: SessionID.make("ses_another")}, root, commands)).toBeUndefined()
  const denied = step("check colors", 1)
  denied.parts[1] = {...denied.parts[1], type: "tool", tool: "bash", state: {status: "error", input: {}, error: "The user rejected permission"}} as MessageV2.ToolPart
  expect(find(failed, denied)).toBeUndefined()
  const worker = step("check form", 0, "source-A", {action: "verify_parallel"})
  const workerPart = worker.parts[1]
  if (workerPart.type !== "tool") throw new Error("Expected a worker tool receipt")
  worker.parts[1] = {...workerPart, tool: "background_process"}
  expect(find(worker, failed)).toMatchObject({command: "check colors", exit: 1})
  expect(find(failed, worker)).toBeUndefined()
  const cached = structuredClone(worker)
  const part = cached.parts[1]
  if (part.type !== "tool" || part.state.status !== "completed") throw new Error("Expected a completed worker")
  part.state.title = "Previous worker result at the current checkpoint"
  part.state.metadata = {parallel: {status: "branch-failed", reused: true, checkpoint: "1".repeat(64),
    directory: root, receipt: "/receipts/first.json"}}
  expect(find(failed, cached)).toMatchObject({command: "check colors", output: "invalid color"})
  expect(find(failed, cached, worker)).toBeUndefined()
  expect(find(failed, cached, denied)).toBeUndefined()
  part.state.metadata.parallel.directory = "/another-project"
  expect(find(failed, cached)).toBeUndefined()

  const checkpoint = "a".repeat(64)
  const candidate = "b".repeat(64)
  const draft = {branch: "colors", file: "palette.txt", candidate, checkpoint}
  const page = (offset: number, tree = "source-A", input = {}, report = {}) => {
    const turn = structuredClone(worker)
    turn.parts = [
      {...failed.parts[0], snapshot: tree} as MessageV2.StepStartPart,
      {...workerPart, sessionID: user.sessionID, tool: "background_process", state: {
        status: "completed", title: "Checked private draft", time: {start: 1, end: 2},
        input: {action: "verify_parallel", privateDraft: {...draft, offset, ...input}},
        metadata: {parallel: {status: "draft-page", receipt: "/receipts/page", directory: root, checkpoint,
          page: {...draft, offset, end: offset + 20}, ...report}},
        output: "A different diagnostic from the private revision",
      }},
      {...failed.parts[2], snapshot: tree} as MessageV2.StepFinishPart,
    ]
    return turn
  }
  const first = page(0)
  const second = page(20)
  const receipt = find(sequence)
  expect(receipt).toBeDefined()
  expect(find(sequence, first, second)).toEqual(receipt)
  expect(parentCheckResult([sequence, first, second], user, root, "check colors", "source-A")).toEqual(receipt)
  expect(find(sequence, first, passed, second)).toBeUndefined()
  expect(parentCheckPassed([passed, first], user, root, "check colors", "source-A")).toBe(false)
  const changed = page(20, "source-B")
  const interrupted = page(20)
  interrupted.parts.shift()
  const write = structuredClone(worker)
  write.parts[1] = {...workerPart, tool: "write"}
  const stop = structuredClone(worker)
  stop.parts[1] = {...part, state: {...part.state, input: {action: "stop"}}}
  const refused = structuredClone(second)
  refused.parts[1] = {...workerPart, tool: "background_process", state: {
    status: "error", time: {start: 1, end: 2}, input: {action: "verify_parallel", privateDraft: draft},
    error: "No checked private draft for this file at the current project checkpoint.",
  }}
  const deniedRead = structuredClone(refused)
  const refusal = deniedRead.parts[1]
  if (refusal.type !== "tool" || refusal.state.status !== "error") throw new Error("Expected a refused private read")
  refusal.state.metadata = {permissionDecision: "rule-denied"}
  refusal.state.error = "Blocked by the read rule"
  for (const boundary of [
    worker, denied, refused, deniedRead, write, stop, changed, interrupted,
    page(20, "source-A", {edits: []}), page(20, "source-A", {}, {directory: "/elsewhere"}),
    page(20, "source-A", {candidate: "stale"}), page(20, "source-A", {checkpoint: "stale"}),
    page(20, "source-A", {checkpoint: candidate}, {checkpoint: candidate}),
  ]) {
    expect(find(sequence, first, boundary)).toBeUndefined()
    expect(find(sequence, first, boundary, second)).toBeUndefined()
  }

})

function message(role: string, id: string, text: string, sessionID = "s", parentID = "u") {
  return { info: {role, id, agent: "debug", sessionID, parentID}, parts: [{type:"text", text}] } as MessageV2.WithParts
}
const request = message("user", "u", "Repair the failure.")
const diagnosis = message("assistant", "a", "I observed the wrong counter. May I apply the correction?")
test("diagnosis authorization needs an actual affirmative in the same owning session and turn", () => {
  for (const reply of ["Yes.", "I confirm the diagnosis. Apply the proposed one-line correction."]) {
    expect(debugFixApproved([request, diagnosis, message("user", "v", reply)], "v", "s")).toBe(true)
  }
  for (const reply of ["Yes, but do not fix it.", "No.", "Can you show me the issue?", "I confirm the diagnosis is wrong."]) {
    expect(debugFixApproved([request, diagnosis, message("user", "v", reply)], "v", "s")).toBe(false)
  }
  expect(debugFixApproved([request, diagnosis, message("user", "v", "Yes.", "another")], "v", "another")).toBe(false)
  expect(debugFixApproved([request, diagnosis, message("user", "later", "Another task."), message("user", "v", "Yes.")], "v", "s")).toBe(false)
  expect(debugFixApproved([request, message("assistant", "old", "Do you like this?"), message("user", "v", "Yes.")], "v", "s")).toBe(false)
})
test("diagnostic tool projection preserves reads and registered checks and prevents preapproval source edits", () => {
  expect(availableDuringDiagnosis("read")).toBe(true)
  for (const name of ["write", "edit", "task", "apply_patch", "background_process", "execute"]) expect(availableDuringDiagnosis(name)).toBe(false)
  expect(diagnosticCommandAllowed("node verify.cjs", new Set(["node verify.cjs"]))).toBe(true)
  expect(diagnosticCommandAllowed("node unregistered.cjs", new Set(["node verify.cjs"]))).toBe(false)
})
test("repeat evidence keys ignore duplicate reads and change with actual native output", () => {
  const m = (output: string) => ({...diagnosis,parts:[{type:"tool", id:PartID.ascending(), sessionID:SessionID.make("ses_meter"), messageID:MessageID.make("msg_meter"), callID:"read", tool:"read", state:{status:"completed", input:{filePath:"meter.js"}, output, title:"meter.js", metadata:{}, time:{start:0, end:1}}}]}) as MessageV2.WithParts
  expect(turnEvidence([m("one"), m("one")], "u").key).toEqual(turnEvidence([m("one")], "u").key)
  expect(turnEvidence([m("one"), m("two")], "u").key).not.toEqual(turnEvidence([m("one")], "u").key)
})

test("deny-by-default project exceptions remain bounded by native Plan permissions", () => {
  const guard = Permission.fromConfig({"*":"deny",read:{"*":"allow","*.env":"ask"},glob:"allow",
    edit:{"*":"deny","plans/*.md":"allow"},bash:{"*":"deny",ls:"allow"}})
  const project = Permission.fromConfig({"*":"deny",read:"allow",edit:"allow",bash:{"ls":"allow","node verify.cjs":"allow"}})
  const exceptions = planAllowlistExceptions(guard, project)
  const action = (name: string, pattern: string) => Permission.evaluate(name, pattern, Permission.fromConfig({"*":"deny"}), exceptions).action
  expect(action("read", "meter.cjs")).toBe("allow")
  expect(action("read", "secret.env")).toBe("ask")
  expect(action("edit", "plans/meter.md")).toBe("allow")
  expect(action("edit", "meter.cjs")).toBe("deny")
  expect(action("bash", "ls")).toBe("allow")
  expect(action("bash", "node verify.cjs")).toBe("deny")
  expect(action("glob", "*")).toBe("deny")
  expect(action("unknown", "*")).toBe("deny")
})

test("explicit questions with a recommendation stay at the user decision boundary", () => {
  expect(awaitsModeDecision("Which format do you need? I recommend a compact report.")).toBe(true)
  expect(awaitsModeDecision("Please choose the output format.")).toBe(true)
  expect(awaitsModeDecision("A ternary `flag ? a : b` controls the result.")).toBe(false)
  expect(debugFixApproved([request, message("assistant", "a", "I cannot confirm the diagnosis until I inspect the file."), message("user", "v", "Yes.")], "v", "s")).toBe(false)
})

test("scope-bearing approval answers only the prior decision with its original file authority", () => {
  const request = message("user","u","Repair modules/units.ts and run the registered tests.")
  const response = message("assistant","a","The conversion is off by one. Do you confirm this diagnosis before I modify `modules/units.ts`?")
  const scope = (answer: string) => debugApproval([request,response,message("user","v",answer)], "v", "s")
  const yes = "Yes, apply the fix to modules/units.ts and run the registered check."
  expect(scope(yes)).toEqual({files:["modules/units.ts"]})
  for (const answer of ["Yes, apply the fix to private.ts and run the registered check.", "Yes, but do not apply the fix.",
    "Yes, apply the fix to modules/units.ts only if deployment succeeds.", "Yes, apply the fix to modules/units.ts and publish it."]) expect(scope(answer)).toBeUndefined()
  const decision = pendingDiagnosis((response.parts[0] as MessageV2.TextPart).text, (request.parts[0] as MessageV2.TextPart).text, "s", "u", "a")!
  const marked = {...response,parts:[{...response.parts[0],metadata:{diagnosisDecision:{...decision,sessionID:"other"}}}]} as MessageV2.WithParts
  expect(debugApproval([request,marked,message("user","v",yes)],"v","s")).toBeUndefined()
  expect(scopedEditAllowed("units.ts",{directory:"/tmp/example",files:["modules/units.ts"]})).toBe(false)
})

test("only real user-named workspace files become reads from a simulated action trace", () => {
  const task = "Plan repairs for stations/core.ts and tests/core.test.ts."
  const parts = (text: string) => [message("assistant","a",text).parts[0]]
  expect(narratedInspections(parts("[actions: stations/core.ts]\\n[observes tests/core.test.ts]".replace("\\n","\n")),task)).toEqual(["stations/core.ts","tests/core.test.ts"])
  expect(narratedInspections(parts("[runs echo report; read config.env]"),task)).toEqual([])
  expect(narratedInspections(parts("The plan is complete."),task)).toEqual([])
  expect(namedWorkspaceFiles("../config.env /credentials.json https://example.org/chart.js modules/item.ts")).toEqual(["modules/item.ts"])
})

test("recognizes a terminal simulated call without accepting its arguments or matching ordinary prose", () => {
  const detect = (s: string) => simulatedTool(message("assistant","a",s).parts,new Set(["glob","read"]))
  expect(detect('[runs glob]\nglob{pattern: "**/*.md"}')).toBe("glob")
  expect(detect('read({"filePath":"relative.txt"})')).toBe("read")
  expect(detect('call:glob{pattern:<|"|>README.md<|"|>}<tool_call|>')).toBe("glob")
  expect(detect('<|tool_call>call:read{filePath:<|"|>index.ts<|"|>}<tool_call|>')).toBe("read")
  expect(detect('<tool_call>read({})</tool_call>')).toBe("read")
  for (const text of ['Example: glob{pattern:"*.md"}', '[runs read]\nglob{}','absent{}','`glob{}`','The task is complete.',
    'Example: call:glob{}<tool_call|>', 'call:absent{}<tool_call|>', 'call:read{}<tool_call|> then continue', 'call:read'])
    expect(detect(text)).toBeUndefined()
})

test("a failed worker verdict requires all exact project checks after the last edit", () => {
  const root = "/project"
  const receipt = (tool: string, input: object, metadata: object) => ({
    ...message("assistant","a",""),
    parts: [{type:"tool",tool,state:{status:"completed",input,metadata,output:""}}],
  }) as MessageV2.WithParts
  const failed = receipt("background_process",{action:"verify_parallel"},{parallel:{
    status:"branch-failed", directory:root, commands:["node check.mjs","node browser.mjs"], editableFiles:["app.js"],
  }})
  const api = receipt("bash",{command:"node check.mjs"},{exit:0})
  const browser = receipt("bash",{command:"node browser.mjs"},{exit:0})
  const pending = (...messages: MessageV2.WithParts[]) => pendingWorkerChecks([failed,...messages],"u",root)
  const read = receipt("read",{filePath:"app.js"},{})
  const error = (tool: string, input: object, error: string) => ({...message("assistant","a",""),
    parts:[{type:"tool",tool,state:{status:"error",input,error,metadata:{}}}]} as MessageV2.WithParts)
  const noParent = error("write",{filePath:"new/file.js"},"ENOENT during write")
  const unsupported = error("bash",{command:"npm install lib"},"Unsupported confined npm command.")
  expect(pending(noParent,read,unsupported)).toMatchObject({failedRepair:"bash",editableFiles:["app.js"],blocked:false})
  expect(pending(noParent,receipt("write",{filePath:"app.js"},{filepath:"app.js",unchanged:true}))).toMatchObject({failedRepair:"write"})
  expect(pending(noParent,receipt("edit",{filePath:"app.js"},{diff:"changed"}),unsupported)?.failedRepair).toBeUndefined()
  expect(pending(noParent,error("bash",{command:"pkg"},"The user rejected permission"),unsupported)).toMatchObject({blocked:true})
  expect(pending(noParent,error("bash",{command:"pkg"},"The user rejected permission"),unsupported)?.failedRepair).toBeUndefined()
  expect(pending(read, read, read)?.repeated).toBe("read")
  expect(pending(read, read, receipt("edit",{filePath:"app.js"},{diff:"changed"}), read)?.repeated).toBeUndefined()
  expect(pending(message("assistant","b","Finished."))).toBeDefined()
  expect(pending(api,receipt("bash",{command:"node browser.mjs",workdir:"sibling"},{exit:0}))).toBeDefined()
  expect(pending(api,receipt("bash",{command:"node browser.mjs"},{exit:1}))).toBeDefined()
  expect(pending(api,browser)).toBeUndefined()
  expect(pending(api,browser,receipt("edit",{filePath:"app.js"},{diff:"changed"}))).toBeDefined()
  expect(pending(api,browser,receipt("edit",{filePath:"app.js"},{diff:"changed"}),api,browser)).toBeUndefined()
})

test("saved worker reports retain parent checks, direct reads and denials on the same checkpoint", () => {
  const root = "/project"
  const commands = ["node palette.cjs", "node sketch.cjs"]
  const files = ["tone.txt", "shape.txt"]
  const receipt = (tool: string, input: object, metadata: object, title = "") => ({
    ...message("assistant", "a", ""), parts: [{type: "tool", tool, state: {status: "completed", input, metadata, title, output: "public result"}}],
  }) as MessageV2.WithParts
  const batch = (reused: boolean, number = 1, legacy = false) =>
    receipt("background_process", {action: "verify_parallel"}, {parallel: {
      status: "branch-failed", directory: root, commands, editableFiles: files, checkpoint: "a".repeat(64),
      receipt: "/receipts/" + number, ...(!legacy && reused && {reused: true}),
    }}, legacy ? "Previous worker result at the current checkpoint" : "Worker verification failed")
  const publicCheck = (command: string, exit: number) => receipt("bash", {command, workdir: "."}, {exit})
  const read = receipt("read", {filePath: "/project/tone.txt"}, {})
  const denial = {...message("assistant", "a", ""), parts: [{type: "tool", tool: "edit", state: {
    status: "error", input: {}, error: "The user rejected permission",
  }}]} as MessageV2.WithParts
  const history = (...parts: MessageV2.WithParts[]) => pendingWorkerChecks([batch(false), ...parts], "u", root)
  const saved = batch(true)
  expect(history(publicCheck(commands[0], 0), read, saved)?.cached).toMatchObject({
    attempts: 1, unreadFiles: [files[1]], untriedCommands: [commands[1]],
  })
  expect(history(saved, saved, read, saved)?.cached?.attempts).toBe(1)
  expect(history(saved, read, saved, read, saved)?.cached?.attempts).toBe(2)
  expect(history(saved, publicCheck(commands[0], 1), saved)?.cached?.attempts).toBe(1)
  const changed = publicCheck(commands[0], 1)
  const changedPart = changed.parts[0]
  if (changedPart.type !== "tool" || changedPart.state.status !== "completed") throw new Error("Expected a public check")
  changedPart.state.output = "another behavior failed"
  expect(history(publicCheck(commands[0], 1), saved, changed, saved)?.cached?.attempts).toBe(1)
  expect(history(saved, read, saved, receipt("read", {filePath: "/project/tone.txt", offset: 10}, {}), saved)?.cached?.attempts).toBe(1)
  expect(history(saved, saved, batch(false, 2))?.cached).toBeUndefined()
  expect(history(saved, saved, batch(true, 2))?.cached?.attempts).toBe(1)
  expect(history(denial, saved)?.blocked).toBe(true)
  expect(history(read, receipt("edit", {filePath: files[0]}, {diff: "changed"}), saved)?.cached?.unreadFiles).toEqual(files)
  expect(history(publicCheck(commands[0], 0), batch(true, 1, true), publicCheck(commands[1], 0))).toBeUndefined()
  expect(history(publicCheck(commands[0], 0), saved, batch(false, 2), publicCheck(commands[1], 0))).toBeDefined()
})

test("published worker verification stays bound to its turn, root and last workspace change", () => {
  const root = "/project"
  const commands = ["node api.cjs", "node ui.cjs"]
  const receipt = (tool: string,input: object,metadata: object) => ({
    ...message("assistant","a",""), parts:[{type:"tool",tool,state:{status:"completed",input,metadata,output:""}}],
  }) as MessageV2.WithParts
  const publication = (data: object = {}) => receipt("background_process",{action:"verify_parallel"},{parallel:{
    status:"passed",directory:root,publishedCheckpoint:"a".repeat(64),commands,editableFiles:["app.js"],...data}})
  const edit = receipt("edit",{filePath:"app.js"},{diff:"changed"})
  const denied: MessageV2.WithParts = {...edit,parts:[{type:"tool",tool:"edit",id:PartID.ascending(),sessionID:edit.info.sessionID,
    messageID:edit.info.id,callID:"denied-edit",state:{status:"error",input:{filePath:"app.js"},error:"user rejected",time:{start:1,end:2}}}]}
  const checks = commands.map(command => receipt("bash",{command},{exit:0}))
  const history = (...steps: MessageV2.WithParts[]) => [message("user","u","Apply the plan and update the other document."),publication(),...steps]
  const pending = (...steps: MessageV2.WithParts[]) => pendingWorkerChecks(history(...steps),"u",root)
  expect(pending(receipt("read",{filePath:"app.js"},{}),receipt("todowrite",{todos:[]},{}),denied)).toBeUndefined()
  expect(pending(receipt("write",{filePath:"app.js"},{unchanged:true,filepath:"app.js"}))).toBeUndefined()
  expect(pending(edit,checks[0])?.commands).toEqual(commands)
  expect(pending(edit,...checks)).toBeUndefined()
  expect(pending(edit,checks[0],edit,checks[1])?.commands).toEqual(commands)
  expect(pending(edit,publication({directory:"/different"}))?.commands).toEqual(commands)
  expect(pending(edit,publication({publishedCheckpoint:undefined}))?.commands).toEqual(commands)
  expect(pending(edit,publication({status:"merged-unverified"}))?.commands).toEqual(commands)
  expect(pending(edit,publication({commands:["node extra.cjs"]}))?.commands).toEqual([...commands,"node extra.cjs"])
  expect(pending(edit,publication())).toBeUndefined()
  const boundary = {type: "step-finish", snapshot: "declined-source"} as MessageV2.Part
  for (const metadata of [{ rejectedAnchor: { file: "app.js" } }, { staleEditReplay: "rejected" }]) {
    const quoted = structuredClone(denied)
    const part = quoted.parts[0]
    if (part.type !== "tool" || part.state.status !== "error") throw new Error("Expected edit failure")
    part.state.metadata = metadata
    part.state.error = 'Original selector correction: {"newString":"permission denied"}'
    expect(pending(edit, quoted)?.blocked).toBe(false)
  }
  const blocked = pending(edit, denied)
  expect(pendingWorkerExit(blocked, "stop", "tool-calls", [...denied.parts, boundary])).toMatchObject({
    blocked: true, commands, snapshot: "declined-source",
  })
  // A native action or passing final receipt keeps its own settlement.
  expect(pendingWorkerExit(pending(edit), "continue", "stop", edit.parts)).toBeUndefined()
  expect(pendingWorkerExit(pending(edit, ...checks), "continue", "stop", [boundary])).toBeUndefined()
  expect(pending(receipt("unlink",{filePath:"app.js"},{}),denied)).toMatchObject({blocked:true})
  expect(pending(receipt("task",{},{workerEdits:[{outcome:"applied"}]}))?.commands).toEqual(commands)
  expect(pending(receipt("bash",{command:"npm install"},{exit:0}))?.commands).toEqual(commands)
  expect(pending(receipt("bash",{command:"npm run build",checkOnly:true},{exit:0}))).toBeUndefined()
  expect(pending(receipt("bash",{command:commands.join(" && ")},{checks:commands.map(command=>({command,exit:0})),exit:0}))).toBeUndefined()
  expect(pending({...edit,info:{...edit.info,parentID:"another-turn"}} as MessageV2.WithParts)).toBeUndefined()
  expect(pending({...edit,info:{...edit.info,sessionID:"other-session"}} as MessageV2.WithParts)).toBeUndefined()
  expect(pendingWorkerChecks(history(edit),"other-turn",root)).toBeUndefined()
})

test("discovered approval scope requires a completed read from the decision's own turn", () => {
  const m = message("assistant", "sample", "")
  const observed = {...m, parts:[{type:"tool",tool:"read",id:PartID.ascending(),sessionID:SessionID.make("ses_meter"),
    messageID:MessageID.make("msg_meter"),callID:"file",state:{status:"completed",input:{filePath:"/project/module.cjs"},output:"ok", title:"module",metadata:{},time:{start:1,end:2}}}]} as MessageV2.WithParts
  const prompt = "The issue is in `module.cjs` and perhaps `other.cjs`. May I apply the proposed fix?"
  expect(pendingDiagnosis(prompt,"Diagnose the counters.","s","u","a",[observed],"/project")?.files).toEqual(["module.cjs"])
  expect(pendingDiagnosis(prompt,"Diagnose the counters.","s","v","a",[observed],"/project")?.files).toEqual([])
})

test("a grounded diagnosis leads to the user's requested scoped decision independently of the closing punctuation", () => {
  const read = {...diagnosis, parts:[{type:"tool",tool:"read",id:PartID.ascending(),sessionID:SessionID.make("ses_meter"),
    messageID:MessageID.make("msg_meter"),callID:"input",state:{status:"completed",input:{filePath:"/project/clock.js"},output:"wrong",
      title:"Clock",metadata:{},time:{start:1,end:2}}}]} as MessageV2.WithParts
  const task = "The contract is wrong. Ask me to confirm the diagnosis before any changes. Change only clock.js. Leave check.js unchanged."
  for (const end of ["Confirm if I should change `clock.js` to the expected value.", "The repair is ready for review."]) {
    const report = "Reading `clock.js` shows the invalid initial value.\\n\\n".replace(/\\n/g,"\n") + end
    const gate = pendingDiagnosis(report,task,"s","u","a",[read],"/project")
    expect(gate?.evidenceReady).toBe(true)
    expect(gate?.files).toEqual(["clock.js"])
    expect(pendingDiagnosis(report,task,"s","other","a",[read],"/project")?.evidenceReady).not.toBe(true)
  }
  expect(pendingDiagnosis("Reading `clock.js` showed two options. Which timezone should the date use?", task,"s","u","a",[read],"/project")).toBeUndefined()
})

test("persisted native approval belongs to the exact owner, question and displayed file ceiling", () => {
  const task = "Change only clock.js. Leave suite.js unchanged."
  const user = message("user","u",task)
  const report = "The clock starts at zero. May I apply the correction?"
  const response = message("assistant","a",report)
  const marker = {...pendingDiagnosis(report,task,"s","u","a")!,transport:"native",callID:"owned"}
  const marked = (data: typeof marker) => ({...response,parts:[{...response.parts[0],metadata:{diagnosisDecision:data}}]}) as MessageV2.WithParts
  const reply = (session = "s", id = "owned", files = ["clock.js"], answer = "Apply fix") => ({
    info: {...response.info, id:"q", sessionID:session},
    parts:[{type:"tool",tool:"question",callID:id,state:{status:"completed",input:{questions:[{question:decisionQuestion(files)}]},
      metadata:{answers:[[answer]]}}}]
  }) as unknown as MessageV2.WithParts
  const approved = (parts: MessageV2.WithParts[]) => debugApproval([user,...parts],"u","s")
  expect(approved([marked(marker),reply()])).toEqual({files:["clock.js"]})
  for (const other of [reply("elsewhere"), reply("s","different"), reply("s","owned",["suite.js"]),
    reply("s","owned",["clock.js"],"Keep unchanged")]) expect(approved([marked(marker),other])).toBeUndefined()
  for (const amended of [{...marker,questionHash:"stale"}, {...marker,files:[]}, {...marker,files:["suite.js"]}]) {
    expect(approved([marked(amended),reply("s","owned",amended.files)])).toBeUndefined()
  }
  expect(debugApproval([user,marked(marker),message("user","next","Yes.")],"next","s")).toBeUndefined()
})

test("confined coding recovery recognizes only rule decisions on repair tools", () => {
  const result = (tool: string, decision?: string, status: "error" | "completed" = "error"): MessageV2.Part[] => {
    const state = { input: {}, metadata: { permissionDecision: decision }, time: { start: 0, end: 1 } }
    return [{ type: "tool", id: PartID.ascending(), messageID: MessageID.ascending(), sessionID: SessionID.make("ses_fixture"),
      callID: "call", tool, state: status === "error" ? { ...state, status, error: "rule-denied" }
        : { ...state, status, title: "Completed", output: "" } }]
  }
  for (const tool of ["write", "edit", "bash"]) {
    expect(codingPolicyRefusal(result(tool, "rule-denied"), true)).toBe(true)
    expect(codingPolicyRefusal(result(tool, "rule-denied"), false)).toBe(false)
    expect(codingPolicyRefusal(result(tool, "policy-denied"), false)).toBe(true)
    expect(codingPolicyRefusal(result(tool), true)).toBe(false)
  }
  expect(codingPolicyRefusal(result("question", "rule-denied"), true)).toBe(false)
  expect(codingPolicyRefusal(result("edit", "rule-denied", "completed"), true)).toBe(false)
})

test("a final parent proposal needs one check owner and one attempted implementation file", () => {
  const root = path.resolve("project")
  const failure = { command: "node check-notes.cjs", callID: "check" }
  const notes = {name: "notes", request: "Update the notes", files: ["notes.ts", "format.ts"], context: ["guide.md"]}
  const plan = {branches: [notes], plans: {notes: ["node", "check-notes.cjs"]}}
  const receipt = (tool: string, callID: string, filePath: string, error: string): MessageV2.ToolPart => ({
    type: "tool", id: PartID.ascending(), sessionID: SessionID.make("ses_notes"), messageID: MessageID.make("msg_notes"), tool, callID,
    state: {status: "error", input: {filePath}, error, time: {start: 0, end: 1}},
  })
  const check = receipt("bash", failure.callID, "", "")
  const attempt = receipt("edit", "edit", path.join(root, "notes.ts"), "No matching text")
  const other = receipt("edit", "other", "format.ts", "No matching text")
  expect(parentRepairTarget(root, failure, plan, [check, attempt])).toEqual({file: "notes.ts", context: ["guide.md"]})
  expect(parentRepairTarget(root, failure, plan, [attempt, check])).toBeUndefined()
  expect(parentRepairTarget(root, failure, plan, [check, attempt, other])).toBeUndefined()
  expect(parentRepairTarget(root, failure, plan, [check, receipt("edit", "x", "../notes.ts", "No match")])).toBeUndefined()
  expect(parentRepairTarget(root, failure, plan, [check, receipt("edit", "x", "notes.ts", "The user rejected permission")])).toBeUndefined()
  expect(parentRepairTarget(root, {...failure, command: "node check-other.cjs"}, plan, [check, attempt])).toBeUndefined()
  expect(parentRepairTarget(root, failure, {...plan, branches: [notes, {...notes, name:"also"}],
    plans: {...plan.plans, also: plan.plans.notes}}, [check, attempt])).toBeUndefined()
})
