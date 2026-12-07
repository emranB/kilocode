import { expect, test } from "bun:test"
import type { MessageV2 } from "@/session/message-v2"
import { packageCommand, pendingPackageChecks } from "@/kilocode/session/package-check"
import { trackedStop } from "@/kilocode/session/tracked-stop"

function turn(parts: unknown[], sessionID = "session") {
  return { info: { role: "assistant", parentID: "request", sessionID }, parts } as MessageV2.WithParts
}

test("a later manifest install resolves ci in the same directory while the build still needs its own exit", () => {
  const shell = (command: string, exit: number) => ({
    type: "tool", tool: "bash", state: { status: "completed", input: { command }, metadata: { exit }, output: "diagnostic" },
  })
  const receipts = [turn([
    shell("cd demo; npm.cmd ci --no-audit --no-fund", 1),
    shell("cd demo; npm.cmd install --no-audit --no-fund", 0),
    shell("cd demo; npm.cmd run build", 7),
    shell("cd other; npm.cmd run build", 0),
  ])]
  expect(pendingPackageChecks(receipts, "request", process.cwd())).toHaveLength(1)
  expect(pendingPackageChecks(receipts, "request", process.cwd())[0]).toContain("exit code 7")
  receipts.push(turn([shell("cd demo && npm run build", 0)]))
  expect(pendingPackageChecks(receipts, "request", process.cwd())).toEqual([])
  expect(packageCommand("cd demo; npm install; npm run dev", process.cwd())).toBeUndefined()
})

test("only an affirmative request with one matching owned ready service can select its tracked ID", () => {
  const start = (id: string, persistent = false) => ({
    type: "tool", tool: "background_process", state: { status: "completed",
      input: { action: "start", ready: { port: 8980 }, persistent }, metadata: { processID: id, status: "ready" } },
  })
  const question = (text: string) => [{ type: "text", text }] as MessageV2.Part[]
  const request = question("Stop the tracked app process with Sovereign's background process tool and verify port 8980 is free with Get-NetTCPConnection -LocalPort 8980 -State Listen. Keep the app source.")
  expect(trackedStop(request, [turn([start("a")])], "session")).toBe("a")
  expect(trackedStop(request, [turn([start("a"), start("b")])], "session")).toBeUndefined()
  expect(trackedStop(request, [turn([start("a", true)])], "session")).toBeUndefined()
  expect(trackedStop(request, [turn([start("a")], "other")], "session")).toBeUndefined()
  expect(trackedStop(question("Stop the app if port 8980 is unused."), [turn([start("a")])], "session")).toBeUndefined()
})
