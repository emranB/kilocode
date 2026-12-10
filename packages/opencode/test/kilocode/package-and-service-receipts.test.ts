import path from "node:path"
import { expect, test } from "bun:test"
import type { MessageV2 } from "@/session/message-v2"
import { packageCheckReceipts, packageCommand, pendingPackageChecks } from "@/kilocode/session/package-check"
import { pendingServiceChanges, trackedStop } from "@/kilocode/session/tracked-stop"

function turn(parts: unknown[], sessionID = "session") {
  return { info: { role: "assistant", parentID: "request", sessionID }, parts } as MessageV2.WithParts
}

test("a failed start or stop stays unconfirmed until the same service operation has a verified receipt", () => {
  const start = { action: "start", workdir: "app", command: "npm run dev", ready: { port: 8980 } }
  const stop = { action: "stop", id: "p1" }
  const fail = (input: object) => ({ type: "tool", tool: "background_process", state: { input, status: "error", error: "refused" } })
  const ok = (input: object, metadata: object) => ({ type: "tool", tool: "background_process", state: { input, status: "completed", metadata } })
  const started = { processID: "p1", status: "ready" }
  const stopped = { processID: "p1", status: "stopped", portReleased: true }
  const calls = [fail(start), ok({ ...start, workdir: "other" }, started), ok({ ...start, ready: { port: 8981 } }, started)]
  const unresolved = () => pendingServiceChanges([turn(calls)], "request", process.cwd())
  expect(unresolved()).toHaveLength(1)
  expect(unresolved()[0]).toContain("refused")
  calls.push(ok({ ...start, workdir: "./app" }, started), fail(stop), ok(stop, { ...stopped, portReleased: false }))
  expect(unresolved()).toHaveLength(1)
  expect(unresolved()[0]).toContain("stop unconfirmed")
  calls.push(ok(stop, { ...stopped, status: "running" }), ok({ action: "status", id: "p1" }, stopped))
  expect(unresolved()).toHaveLength(1)
  calls.push(ok(stop, stopped))
  expect(unresolved()).toEqual([])
  expect(pendingServiceChanges([turn([fail(start)])], "other-request", process.cwd())).toEqual([])
})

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

test("only a failed package operation that ran in scope can advance a model route", () => {
  const root = process.cwd()
  const call = (workdir: string, status: "error" | "completed", exit?: number) => ({
    type: "tool", tool: "bash", state: {
      input: { command: "npm ci", workdir }, status, metadata: { exit }, output: "npm diagnostic",
      error: "The user rejected permission to use this specific tool call.",
    },
  })
  const history = [turn([call("studio", "completed", 1), call("../other", "completed", 1)])]
  const failures = () => packageCheckReceipts(history, "request", root)
  expect(failures().map(item => item.eligible)).toEqual([true, false])
  expect(failures()[0].detail).toContain("npm ci in " + path.join(root, "studio") + ": exit code 1.")
  history.push(turn([call("studio", "error")]))
  expect(failures()[0].eligible).toBe(false)
  expect(failures()[0].detail).toContain("did not run: The user rejected permission")
  history.push(turn([call("studio", "completed", 0)]))
  expect(failures().map(item => item.eligible)).toEqual([false])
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
