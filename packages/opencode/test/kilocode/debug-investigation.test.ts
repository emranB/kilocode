import { expect, test } from "bun:test"
import type { MessageV2 } from "@/session/message-v2"
import { debugShellDenial, nextDebugInspection, openingDebugLookup, unansweredDebugReceipt } from "@/kilocode/session/debug-investigation"

const root = "/workspace"
const user = "user-1"
const promise = "I'll start by reading `ledger.js`."
const text = (text: string) => [{ type: "text", text }] as MessageV2.Part[]
const glob = (overrides = {}) => ({ type: "tool", tool: "glob", state: { status: "completed", output: root + "/ledger.js", metadata: { truncated: false, ...overrides } } })
const history = (parts: unknown[], parentID = user) => [{ info: { role: "assistant", parentID }, parts }] as MessageV2.WithParts[]
const next = (message: string, messages = history([glob()])) => nextDebugInspection(text(message), messages, user, root)

test("a promised observation can reuse only a discovered in-workspace path from this turn", () => {
  expect(next(promise)?.file).toBe(root + "/ledger.js")
  expect(next(promise, history([glob()], "another-user"))?.file).toBeUndefined()
  expect(next(promise, history([glob({ truncated: true })]))?.file).toBeUndefined()
  expect(next("Let me read `../secrets`.")?.file).toBeUndefined()
  expect(next("I will examine `other.js`.")?.file).toBeUndefined()
  expect(next(promise, history([glob(), { type: "tool", tool: "read", state: { status: "completed", input: {filePath: "ledger.js"} } }]))?.key).toBe("review:ledger.js")
})

test("confirmation, completed work and conditional offers do not trigger a diagnostic", () => {
  for (const response of ["May I apply the fix?", "Please confirm the diagnosis before I continue.", "I inspected `ledger.js`.",
    "I will inspect `ledger.js` if you approve.", "I will edit `ledger.js`.", "Confirm this diagnosis?\\n\\n" + promise]) {
    expect(next(response)).toBeUndefined()
  }
})

test("shell feedback distinguishes policy denials from human rejections and unrelated tool failures", () => {
  const failure = (tool: string, metadata: object) => [{ type: "tool", tool, state: {status: "error", metadata} }] as MessageV2.Part[]
  expect(debugShellDenial(failure("bash", {permissionDecision: "rule-denied"}))).toBe(true)
  expect(debugShellDenial(failure("bash", {}))).toBe(false)
  expect(debugShellDenial(failure("read", {permissionDecision: "rule-denied"}))).toBe(false)
})

test("opening lookups require an actionable request and a single user-supplied workspace path", () => {
  const task = "Please investigate docs/calibration.md. Do not install dependencies."
  const command = "Check for `docs/calibration.md` existence in the current workspace."
  expect(openingDebugLookup(text(command), task)).toBe("docs/calibration.md")
  expect(openingDebugLookup(text("Locate `source files/item.md`."), "Fix the issue described in `source files/item.md`.")).toBe("source files/item.md")
  for (const request of ["How can I investigate docs/calibration.md?", "Explain docs/calibration.md.",
    "Investigate docs/calibration.md, but do not use tools.", "Please investigate docs/calibration.md.invalid",
    "Please investigate docs/calibration.md, but ask me first."]) expect(openingDebugLookup(text(command), request)).toBeUndefined()
  for (const reply of ["Should I check `docs/calibration.md`?", "Check `../secret`.", "Read `*.md`.",
    "Look for `/etc/hosts`.", "Check this file.", "Check `docs/calibration.md` and `other.md`."]) {
    expect(openingDebugLookup(text(reply), task + " ../secret *.md /etc/hosts")).toBeUndefined()
  }
})

test("empty follow-ups retain one recovery identity for the same completed diagnostic evidence", () => {
  const result = (output: string, callID = "a") => ({type: "tool", tool: "read", callID,
    state: {status: "completed", input: {filePath: "notes.txt"}, output} })
  const receipt = (output: string, callID?: string) => unansweredDebugReceipt(text(" \n"), history([result(output, callID)]), user)
  expect(receipt("observed")?.label).toBe('read "notes.txt"')
  expect(receipt("observed", "another-call")?.key).toBe(receipt("observed")?.key)
  expect(receipt("new evidence")?.key).not.toBe(receipt("observed")?.key)
  const seen = history([result("observed")])
  for (const response of ["May I apply the fix?", "The check passed."]) expect(unansweredDebugReceipt(text(response), seen, user)).toBeUndefined()
  expect(unansweredDebugReceipt([], [...seen, ...history(text("Please confirm the diagnosis."))], user)).toBeUndefined()
  expect(unansweredDebugReceipt([], history([result("x")], "old-turn"), user)).toBeUndefined()
  for (const tool of ["edit", "question"]) expect(unansweredDebugReceipt([], history([{...result("x"), tool}]), user)).toBeUndefined()
  expect(unansweredDebugReceipt([], history([{ type: "tool", tool: "bash", state: {status: "error"} }]), user)).toBeUndefined()
})
