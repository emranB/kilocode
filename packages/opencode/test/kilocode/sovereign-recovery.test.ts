import { expect, test } from "bun:test"
import { dedupeObservations, exhaustedReasoning, invalidToolRetries, narratedParallelTool, recovery, retryEvidence } from "@/kilocode/sovereign/recovery"
import { affectedBuild, changedHunk } from "@/kilocode/sovereign/verification-progress"
import { completesParallelRequest, parallelScope, requestedParallelPlan } from "@/kilocode/sovereign/parallel"
import type { MessageV2 } from "@/session/message-v2"

const initial = "{ before edit }".repeat(20)
const changed = "{ after edit }".repeat(20)

test("a parent's malformed calls reach its remaining installed tier before the final alternative", () => {
  const small = {providerID: "ollama", modelID: "first"} as MessageV2.User["model"]
  const large = {...small, modelID: "second"} as MessageV2.User["model"]
  const parent = recovery([small, large])
  const retry = invalidToolRetries()
  expect(parent.model).toEqual(small)
  expect(retry(parent)).toBe("handoff")
  expect(parent.model).toEqual(large)
  expect(retry(parent)).toBe("alternative")
  expect(retry(parent)).toBe("stalled")
  const only = recovery([small])
  const pinned = invalidToolRetries()
  expect(pinned(only)).toBe("alternative")
  expect(pinned(only)).toBe("stalled")
  expect(only.model).toEqual(small)
})

function tool(name: string, output: string) {
  return { type: "tool", tool: name, state: { status: "completed", output, time: {} } }
}

test("elides only duplicate observations from the model input", () => {
  const messages = [
    { parts: [tool("read", initial), tool("background_process", initial)] },
    { parts: [tool("read", changed), tool("read", initial)] },
  ] as unknown as MessageV2.WithParts[]
  const projected = dedupeObservations(messages)
  const outputs = (input: MessageV2.WithParts[]) => input.flatMap(message =>
    message.parts.flatMap(part => part.type === "tool" && part.state.status === "completed" ? [part.state.output] : []),
  )
  expect(outputs(projected)).toEqual([
    "Identical result. See the most recent copy of this observation.", initial, changed, initial,
  ])
  expect(outputs(messages)).toEqual([initial, initial, changed, initial])
})

test("a repeated source observation supersedes the worker's earlier request to read the target", () => {
  const evidence = retryEvidence()
  evidence.observe({info: {role: "assistant"}, parts: [{
    id: "worker", type: "tool", tool: "task", state: {
      status: "completed", input: {}, output: "edit rejected: missing anchor",
      metadata: {}, time: {},
    },
  }]} as unknown as MessageV2.WithParts, process.cwd(), {})
  expect(evidence.nextEditAction).toContain("Read the current target")
  evidence.notice("observation", "index.js", "No new lines", "Use the source already observed.")
  expect(evidence.nextEditAction).toBe("Use the source already observed.")
})

test("retains verified worker ownership and the complete receipt through projected context until integration", () => {
  const evidence = retryEvidence()
  const record = (id: string, action: string, parallel?: object) => evidence.observe({
    info: {role: "assistant"}, parts: [{id, type: "tool", tool: "background_process", state: {
      status: "completed", input: {action}, output: "diagnostic ".repeat(300), metadata: {parallel}, time: {},
    }}],
  } as unknown as MessageV2.WithParts, "/project", {})
  const view = () => evidence.render("plan", "v1", "/project", "base", "new", [], "repair", [], 640)
  record("plan", "verify_parallel", {status: "branch-failed", workerHandoff: {scope: "verified in isolation: decoder.ts", receipt: "/receipts/tool_full"}})
  record("build", "verify_project")
  expect(view()).toContain("verified in isolation: decoder.ts")
  expect(view()).toContain("Full worker handoff: /receipts/tool_full")
  record("applied", "verify_project", {status: "passed"})
  expect(view()).not.toContain("Full worker handoff:")
})

test("discloses configured branch descriptions and write scopes as bounded project data", () => {
  const branch = { name: "codec", files: ["codec.ts"], context: ["format.md"], request: "Encode the record." }
  expect(JSON.parse(parallelScope({branches: [branch]}))).toEqual([
    {name: "codec", files: ["codec.ts"], request: "Encode the record."},
  ])
  const oversized = {...branch, request: "x".repeat(10000)}
  expect(parallelScope({branches: [oversized]}).length).toBeLessThan(650)
})

test("distinguishes capped reasoning, rejected calls, completed work and actionable text", () => {
  const parts = (extra: object[]) => [{type: "reasoning", text: "thinking"}, ...extra] as MessageV2.WithParts["parts"]
  expect(exhaustedReasoning(parts([{type: "text", text: "length warning", ignored: true}]), false)).toBe(true)
  expect(exhaustedReasoning(parts([{type: "text", text: "partial call"}, {type: "tool", state: {status: "error"}}]), true)).toBe(true)
  expect(exhaustedReasoning(parts([{type: "tool", state: {status: "completed"}}]), true)).toBe(false)
  expect(exhaustedReasoning(parts([{type: "text", text: "The server is healthy."}]), false)).toBe(false)
})

test("recognizes narrated plan execution only in the absence of an actual call", () => {
  const parts = (text: string) => [{type: "text", text}] as MessageV2.WithParts["parts"]
  const described = parts("[uses task tool to implement a configured worker plan]")
  expect(narratedParallelTool(described)).toBe(true)
  expect(narratedParallelTool(parts("The isolated worker plan has two branches."))).toBe(false)
  expect(narratedParallelTool([...described, tool("read", "source")] as MessageV2.WithParts["parts"])).toBe(false)
})

test("a new ambiguous anchor supersedes a stale read notice even when a later retry confirms the checkpoint", () => {
  const evidence = retryEvidence()
  evidence.notice("observation", "engine.ts", "Repeated source", "The latest read overlaps earlier inspection.")
  evidence.observe({info: {role: "assistant", modelID: "local"}, parts: [{
    id: "edit-failure", type: "tool", tool: "edit", state: {status: "error",
      input: {filePath: "engine.ts", oldString: "return 1", newString: "return 2"},
      error: "Found multiple matches for oldString", metadata: {}, time: {}},
  }]} as unknown as MessageV2.WithParts, process.cwd(), {})
  evidence.notice("retry", "current action", "retry", "Try another action.")
  const message = evidence.render("plan", "v1", ".", "base", "current", ["engine.ts"], "repair")
  expect(message.split("Session recovery record.")[0]).toContain("matches multiple locations")
  expect(message.split("Session recovery record.")[0]).not.toContain("overlaps earlier inspection")
})

test("a compiler failure retains only repeated reads on its checked revision", () => {
  const evidence = retryEvidence()
  const root = process.cwd()
  const check = {name: "build", command: "node --check runner.mjs", passed: false,
    output: root + "/runner.mjs:2\n})\n ^\nSyntaxError: Unexpected token ')'"}
  evidence.checks("saved", "local", [check], [], root)
  evidence.notice("observation", "runner.mjs", "Repeated read.", "Choose a different source page.", "saved")
  const guidance = (revision: string) =>
    evidence.render("fix syntax", "plan", root, "base", revision, ["runner.mjs"], "fix syntax").split("Session recovery record.")[0]
  expect(guidance("saved")).toContain("Choose a different source page.")
  evidence.checks("changed", "local", [check], [], root)
  expect(guidance("changed")).not.toContain("Choose a different source page.")
})

test("detects affected declared builds and gives exact nearby diff lines", () => {
  expect(affectedBuild("node --check core.mjs", ["docs.md"], "/project")).toBe(false)
  expect(affectedBuild("node --check core.mjs", ["/project/core.mjs"], "/project")).toBe(true)
  expect(affectedBuild("npm --prefix ui run build", ["ui2/file"], "/project")).toBe(false)
  expect(affectedBuild("npm --prefix ui run build", ["ui/app.ts"], "/project")).toBe(true)
  expect(affectedBuild("bash -c script", ["src/app.ts"], "/project")).toBe(true)
  expect(changedHunk("@@ -2,1 +2,2 @@\n context\n+  });", 3)).toBe("3:   });")
})

test("drives explicitly scoped isolated work and keeps narrow or informational turns direct", () => {
  const branches = ["encoder", "decoder"].map(name => ({name, files: [name + ".ts"], context: ["design/spec.md"], request: "Implement the " + name}))
  expect(requestedParallelPlan("Build the whole feature described in design/spec.md.", {branches})).toBe(true)
  expect(requestedParallelPlan("Explain the full design/spec.md.", {branches})).toBe(false)
  expect(requestedParallelPlan("Fix one section of design/spec.md.", {branches})).toBe(false)
  expect(completesParallelRequest("Implement the complete task in design/spec.md. Work only in this workspace, preserve the starter tests, run the supplied public check, and report the outcome. Do not install dependencies.",{branches})).toBe(true)
  expect(completesParallelRequest("Run the configured parallel worker plan.",{branches})).toBe(true)
  for(const request of [
    "Run the configured parallel worker plan, then create release notes.",
    "Run the configured parallel worker plan. Start its development server.",
    "Implement the complete task in design/spec.md and write a deployment tutorial.",
    "Implement the complete task in design/spec.md. Do not report the outcome until I review it.",
    "Implement the complete task in another.md.",
  ]) expect(completesParallelRequest(request,{branches})).toBe(false)
  expect(requestedParallelPlan("Build the whole feature from design/spec.md. Do not use workers.", {branches})).toBe(false)
})

test("compact recovery keeps addressable applied edits and successful checks at their tested revisions", () => {
  const evidence = retryEvidence()
  const source = "long implementation ".repeat(80)
  for (const [key, outcome] of [["first", "applied"], ["second", "unchanged"], ["third", "rejected"]]) {
    evidence.importWorkerEdits([{
      key, receiptID: "receipt-" + key, sessionID: "session", requestID: "request", model: "small",
      checkpoint: "saved", tool: "edit", path: "labels.js", outcome, detail: source, before: source, after: source, count: 1,
    }])
  }
  evidence.checks("saved", "small", [
    { name: "build", passed: true, output: source, outputPath: "/receipts/build" },
    { name: "test", passed: false, output: "unexpected value", outputPath: "/receipts/test" },
  ], ["labels.js"], "/project")
  const summary = evidence.render("plan", "v1", "/project", "base", "saved", ["labels.js"], "repair")
  const record = JSON.parse(summary.split("Recheck after changes.\n")[1])
  expect(record.editResults).toContainEqual(expect.objectContaining({
    receiptID: "receipt-first", checkpoint: "saved", path: "labels.js", outcome: "applied",
  }))
  expect(record.attempts[0]).toMatchObject({ check: "test", passed: false, snapshot: "saved" })
  expect(record.attempts).toContainEqual(expect.objectContaining({
    check: "build", passed: true, snapshot: "saved", stale: false, outputPath: "/receipts/build",
  }))
  expect(summary).not.toContain(source)
})
