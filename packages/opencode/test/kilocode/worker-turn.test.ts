import { expect, test } from "bun:test"
import type { MessageV2 } from "../../src/session/message-v2"
import { workerCommandFault, workerCommands, workerRequest, workerTurn } from "../../src/kilocode/sovereign/worker-turn"

test("worker invocation owns generated continuation and ends at a genuine resumed instruction", () => {
  const user = (id: string, parts: unknown[]) => ({ info: { id, role: "user" }, parts })
  const assistant = (id: string, parentID: string) => ({ info: { id, role: "assistant", parentID }, parts: [] })
  const history = [
    user("first", [{ type: "text", text: "First instruction" }]), assistant("original", "first"),
    user("compact", [{ type: "compaction" }]), assistant("summary", "compact"),
    user("continue", [{ type: "text", synthetic: true, text: "Continue" }]), assistant("continued", "continue"),
    assistant("unrelated", "another"), user("next", [{ type: "text", text: "Continue" }]), assistant("resumed", "next"),
  ] as unknown as MessageV2.WithParts[]
  expect(history.filter(workerRequest).map(row => String(row.info.id))).toEqual(["first", "next"])
  expect([...workerTurn(history, "first")].map(row => String(row.info.id))).toEqual(["original", "summary", "continued"])
  expect([...workerTurn(history, "next")].map(row => String(row.info.id))).toEqual(["resumed"])
})

test("worker shell evidence preserves real exits and only binds an unchanged observed snapshot", () => {
  const shell = (command: string, exit?: number) => ({ id: command, type: "tool", tool: "bash",
    state: { status: "completed", input: { command }, metadata: { exit, outputPath: "/receipts/result", byteLength: 17 } } })
  const message = { info: { id: "child-message", sessionID: "child", role: "assistant", path: {cwd: "/project"} }, parts: [
    {type: "step-start", snapshot: "initial"}, shell("inspect", 1), {type: "step-finish", snapshot: "initial"},
    {type: "step-start", snapshot: "initial"}, shell("generate", 0), {type: "step-finish", snapshot: "changed"},
    {type: "step-start", snapshot: "changed"}, shell("validate", 0), shell("unknown"), {type: "step-finish", snapshot: "changed"},
  ] } as unknown as MessageV2.WithParts
  const receipts = workerCommands(message)
  expect(receipts.map(({command, exit, snapshot}) => [command, exit, snapshot])).toEqual([
    ["inspect", 1, "initial"], ["generate", 0, undefined], ["validate", 0, "changed"],
  ])
  const active = workerCommandFault()
  const fault = {check: "contract", detail: "failed comparison", file: "module", line: 2}
  const failed = receipts[0]
  expect(active(fault, failed)).toEqual(fault)
  for (const change of [{command: "other"}, {workdir: "/elsewhere"}, {snapshot: undefined}, {exit: 1}]) {
    expect(active(undefined, {...failed, exit: 0, snapshot: "repaired", ...change})).toEqual(fault)
  }
  expect(active(undefined, {...failed, exit: 0, snapshot: "repaired"})).toBeUndefined()
  expect(active(fault)).toEqual(fault)
  expect(active(undefined, {...failed, exit: 0, snapshot: "repaired"})).toEqual(fault)
  expect(receipts.at(-1)).toMatchObject({sessionID: "child", messageID: "child-message", partID: "validate",
    outputPath: "/receipts/result", outputBytes: 17})
})
