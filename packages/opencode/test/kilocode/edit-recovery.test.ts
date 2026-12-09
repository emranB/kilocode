import { mkdtemp, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { expect, test } from "bun:test"
import { applyPatch, parsePatch } from "diff"
import { PartID } from "@/session/schema"
import type { MessageV2 } from "@/session/message-v2"
import { editGuidance, pendingEdits, laterEdit, replacementEvidence, observedWorkspacePath } from "@/kilocode/session/edit-recovery"

import { replace } from "@/tool/edit"

const cwd = process.cwd()
const failed = "Could not find oldString in the file."
function edit(filePath: string, oldString: string, newString: string, error?: string) {
  const input = { filePath, oldString, newString }
  return {
    type: "tool",
    tool: "edit",
    state: error ? { input, status: "error", error } : { input, status: "completed" },
  }
}
function turn(parts: unknown[], parentID = "request") {
  return { info: { role: "assistant", parentID }, parts } as MessageV2.WithParts
}

test("tracks the requested replacement across a rejected broad edit and a successful narrow retry", () => {
  const target = path.join(cwd, "panel.txt")
  const receipts = [
    turn([edit("title.txt", "Old Title", "New Title")]),
    turn([edit(target, "header\r\nOld Heading\r\nfooter", "header\r\nNew Heading\r\nfooter", failed)]),
    turn([edit("panel.txt", "other text", "other replacement")]),
    turn([edit("panel.txt", "Old Heading", "New Heading")], "different request"),
  ]
  expect(pendingEdits(receipts, "request", cwd).pending.map((item) => item.path)).toEqual([target])
  receipts.push(turn([edit("panel.txt", "Old Heading", "New Heading")]))
  expect(pendingEdits(receipts, "request", cwd).pending).toEqual([])
})

test("only a completed later mutation warrants checking a rejected edit", () => {
  const file = path.join(cwd, "palette.mjs")
  const reject = { ...edit(file, "teal", "green", failed), id: "rejected" }
  const prior = { ...edit(file, "one", "two"), id: "earlier" }
  const later = { ...edit(file, "blue", "violet"), id: PartID.ascending() }
  const same = { ...later, state: { ...later.state, metadata: { unchanged: true, filepath: file } } }
  const inspect = (...items: unknown[]) => {
    const row = turn(items)
    const pending = pendingEdits([row], "request", cwd).pending
    expect(pending.map(item => item.failureReceipt)).toEqual(["rejected"])
    return laterEdit(row.parts.filter(part => part.type === "tool"), pending)
  }
  expect(inspect(prior, reject, same)).toBeUndefined()
  expect(inspect(reject, { ...edit(file, "blue", "violet", "The user rejected permission"), id: "denied" })).toBeUndefined()
  expect(inspect(reject, later)).toBe(later.id)
})

test.skipIf(process.platform !== "linux")("reports rejected replacement text from current permitted source", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "replacement-evidence-"))
  try {
    const file = path.join(root, "palette.txt")
    const pending = pendingEdits([turn([{ ...edit(file, "teal", "green", failed), id: "rejected" }])], "request", root).pending
    await writeFile(file, "violet\n")
    expect((await replacementEvidence(root, pending, () => true))[0]).toMatch(/at [0-9a-f]{64}: submitted replacement text is absent/)
    await writeFile(file, "green\n")
    expect((await replacementEvidence(root, pending, () => true))[0]).toContain("submitted replacement text is present")
    expect((await replacementEvidence(root, pending, () => false))[0]).toContain("no authorized source comparison")
    expect((await replacementEvidence(root, [{ ...pending[0], path: path.dirname(root) }], () => true))[0])
      .toContain("no authorized source comparison")
  } finally {
    await rm(root, { recursive: true })
  }
})

test("locates an unmatched edit using only observed lines from its current workspace file", () => {
  const page = Array.from({ length: 90 }, (_, index) => "setting " + index)
  const read = (filePath: string, text: string) => turn([{ type: "tool", tool: "read", state: {
    status: "completed", input: { filePath }, metadata: { display: {
      type: "file", path: path.resolve(cwd, filePath), text, lineStart: 301,
    } },
  } }])
  const prefix = "unapplied setting\n".repeat(160)
  const reject = turn([edit("prefs.txt", prefix + "setting 60", prefix + "active", failed)])
  const checked = read("prefs.txt", page.join("\n"))
  const offset = (...previous: MessageV2.WithParts[]) => pendingEdits([...previous, reject], "request", cwd).pending[0].change.offset
  expect(offset(checked)).toBe(341)
  expect(offset(read("other.txt", page.join("\\n")))).toBe(1)
  expect(offset(read("prefs.txt", "setting 60\nsetting 60"))).toBe(1)
  expect(offset(read("prefs.txt", "short live file"))).toBe(1)
  expect(offset(checked, turn([edit("prefs.txt", "setting 60", "changed")]))).toBe(1)
  expect(offset()).toBe(1)
})

test("keeps two distinct rejected changes on the same file independent", () => {
  const receipts = [
    turn([edit("value.txt", "a", "b", failed), edit("value.txt", "c", "d", failed), edit("value.txt", "a", "b")]),
  ]
  expect(pendingEdits(receipts, "request", cwd).pending.map((item) => item.change.before)).toEqual(["c"])
})

test("a punctuation mismatch leads to a different exact edit in the next prompt after an authorized read", () => {
  const target = path.join(cwd, "logger.js")
  const oldString = "log.record(410).end();"
  const newString = "log.record(200).end();"
  const actual = "run(() => log.record(410).end());"
  const denied = edit(target, oldString, newString, failed)
  const hash = "a".repeat(64)
  const read = (text: string, truncated = false) => ({ type: "tool", tool: "read", state: {
    status: "completed", input: { filePath: target }, metadata: {
      display: { type: "file", path: target, text, lineStart: 1, lineEnd: 1, totalLines: 1, truncated, sourceHash: hash },
    },
  } })
  const record = (...parts: unknown[]) => pendingEdits([turn(parts)], "request", cwd)
  const item = record(denied, read(actual), denied).pending[0]
  const retry = { oldString: "log.record(410).end()", newString: "log.record(200).end()" }
  expect(item.retry).toEqual(retry)
  expect(item.expectedSourceHash).toBe(hash)
  expect(record(denied, read(actual)).pending[0].expectedSourceHash).toBeUndefined()
  expect(editGuidance(item)).toContain(JSON.stringify({ filePath: target, ...retry }))
  expect(editGuidance(item)).not.toContain(oldString)
  expect(record(denied, read(actual), edit(target, retry.oldString, retry.newString)).pending).toEqual([])
  for (const history of [
    [denied], [denied, read(actual, true)], [denied, read(actual + actual)],
    [denied, read("un" + actual.slice(actual.indexOf("log.record")))],
    [denied, read(actual), edit("other.js", "a", "b")],
    [denied, read(actual), { type: "tool", tool: "read", state: {
      status: "error", input: { filePath: target }, error: "Permission denied",
    } }],
    [{ ...denied, state: { ...denied.state, input: {...denied.state.input, replaceAll: true} } }, read(actual)],
    [edit(target, oldString, newString, "Found multiple matches for oldString"), read(actual)],
    [denied, read("run(() => log.record(404).end());")],
  ]) {
    const pending = record(...history).pending[0]
    expect(pending.retry).toBeUndefined()
    expect(pending.expectedSourceHash).toBeUndefined()
    expect(editGuidance(pending)).not.toContain(oldString)
  }
})

test("a missing target needs a fresh unique search, successful read, and the requested replacement", () => {
  const target = path.join(cwd, "app", "label.txt")
  const wrong = path.join(cwd, "app", "parts", "label.txt")
  const search = (count: number, truncated = false) => turn([{ type: "tool", tool: "glob", state: {
    status: "completed", input: { path: path.dirname(target), pattern: "**/label.txt" },
    metadata: { count, truncated }, output: target,
  }}])
  const read = turn([{ type: "tool", tool: "read", state: { status: "completed", input: { filePath: target } } }])
  const missing = turn([edit(wrong, "Wrong old value", "Desired value", "File " + wrong + " not found")])
  const applied = turn([edit(target, "Actual old value", "label: Desired value")])
  const other = turn([edit(target, "Another old value", "Unrelated change")])
  for (const parts of [[missing, read, applied], [missing, search(1), applied],
    [missing, search(1, true), read, applied], [missing, search(2), read, applied], [missing, search(1), read, other]]) {
    expect(pendingEdits(parts, "request", cwd).pending).toHaveLength(1)
  }
  expect(pendingEdits([missing, search(1), read, applied], "request", cwd).pending).toEqual([])
})

test("never automatically broadens a missing edit search outside the current workspace", () => {
  const target = path.join(path.dirname(cwd), "elsewhere", "label.txt")
  const state = pendingEdits([turn([edit(target, "old", "new", "File " + target + " not found")])], "request", cwd)
  expect(state.pending[0].search).toBeUndefined()
})

test("retires an alternate tactic only after the matching successful check", () => {
  const old = "start\nold setting\nold value\nwrong context"
  const goal = "start\nmode enabled\nlabel requested"
  const rejected = turn([{ ...edit("prefs.txt", old, goal, failed), id: "reject" }])
  function applied(file: string, lines: string[]) {
    const call = edit(file, "old setting\nold value", lines.join("\n"))
    return turn([{ ...call, id: "apply", state: { ...call.state, metadata: { filediff: {
      patch: ["@@ -1,4 +1,4 @@", "-old setting", "-old value", "-wrong context", ...lines.map(line => "+" + line)].join("\n"),
    } } } }, { type: "step-finish", snapshot: "candidate" }])
  }
  function checked(after = "candidate", passed = true, automatic = true) {
    return turn([{ type: "tool", tool: "background_process", id: "check", state: { status: "completed",
      input: { action: "verify_project", automatic }, metadata: { testedSnapshot: "candidate", beforeCheck: "candidate", afterCheck: after, checks: [{ passed }] },
    } }])
  }
  const alternate = applied("prefs.txt", ["mode enabled", "label requested"])
  const patch = "@@ -1,3 +1,2 @@\n-old setting\n-old value\n-wrong context\n+mode enabled\n+label requested"
  const otherTool = (name: string, patchType = "update") => turn([{ type: "tool", id: "replacement", tool: name, state: {
    status: "completed", input: { filePath: "prefs.txt" }, metadata: { filediff: { patch }, files: [{filePath: "prefs.txt", type: patchType, patch}] },
  } }, {type: "step-finish", snapshot: "candidate"}])
  const tracker = (...rest: MessageV2.WithParts[]) => pendingEdits([rejected, ...rest], "request", cwd)
  for (const testCase of [[alternate], [alternate, checked("different")], [alternate, checked("candidate", false)],
    [alternate, checked("candidate", true, false)], [applied("other.txt", ["mode enabled", "label requested"]), checked()],
    [applied("prefs.txt", ["mode enabled", "label different"]), checked()], [applied("prefs.txt", ["label requested", "mode enabled"]), checked()],
    [alternate, applied("prefs.txt", ["change unrelated value"]), checked()]]) {
    expect(tracker(...testCase).pending).toHaveLength(1)
  }
  for (const name of ["write", "apply_patch"]) {
    expect(tracker(otherTool(name)).pending).toHaveLength(1)
    expect(tracker(otherTool(name), checked()).superseded[0].replacementReceipt).toBe("replacement")
  }
  expect(tracker(otherTool("apply_patch", "delete"), checked()).pending).toHaveLength(1)
  expect(tracker(alternate, checked()).superseded).toEqual([{path: path.join(cwd, "prefs.txt"), failureReceipt: "reject", replacementReceipt: "apply", verificationReceipt: "check", snapshot: "candidate"}])
})

test.skipIf(!process.env.SOVEREIGN_EDIT_REPLAY)("checks a retained turn through its actual native diff and snapshot receipts", async () => {
  const record = await Bun.file(process.env.SOVEREIGN_EDIT_REPLAY!).json()
  const msgs = record.messages as MessageV2.WithParts[]
  const user = msgs.find(message => message.info.role === "user")!.info.id
  const full = pendingEdits(msgs, user, cwd)
  expect(full.pending).toEqual([])
  expect(full.superseded).toHaveLength(2)
  const proofs = new Set(full.superseded.map(item => item.verificationReceipt))
  const cutoff = msgs.findIndex(message => message.parts.some(part => proofs.has(part.id)))
  const prefix = msgs.slice(0, cutoff + 1).map(message => ({...message, parts: message.parts.filter(part => !proofs.has(part.id))}))
  expect(pendingEdits(prefix, user, cwd).pending).toHaveLength(2)
})

test("retires an exact replay only with a successful receipt, the same snapshot and current unique replacement", () => {
  const target = "layout.txt"
  const old = "retired title"
  const installed = "published title"
  const request = edit(target, old, installed)
  const accepted = turn([{ ...request, id: "installed", state: { ...request.state,
    metadata: { filediff: { patch: "-retired title\n+published title" } } } }, { type: "step-finish", snapshot: "tree" }])
  function reject(content: string, after = installed, snapshot = "tree") {
    let error = ""
    try { replace(content, old, after) } catch (cause) { error = String(cause) }
    return turn([{ ...edit(target, old, after, error), id: "rejected" }, { type: "step-finish", snapshot }])
  }
  const replay = reject(installed)
  const proven = pendingEdits([accepted, replay], "request", cwd)
  expect(proven.pending).toHaveLength(0)
  expect(proven.replays).toEqual([{ failureReceipt: "rejected", replacementReceipt: "installed", snapshot: "tree" }])
  for (const history of [[replay], [accepted, reject("different")], [accepted, reject(installed, installed, "later")],
    [accepted, reject(installed + "\n" + installed)], [accepted, reject("different", "different")]]) {
    expect(pendingEdits(history, "request", cwd).pending).toHaveLength(1)
  }
})

test("guidance identifies the newest rejected proposal and shows its actual changed lines", () => {
  const a = { ...edit("ledger.ts", "return value", "return parse(value)", failed), id: "parse-edit" }
  const old = "function load() {\n  return parse(value)\n}\n"
  const desired = "const locks = new Map()\n" + old + "function release() {}\n"
  const b = { ...edit("ledger.ts", old, desired, failed), id: "locking-edit" }
  const outstanding = pendingEdits([turn([a, b])], "request", cwd).pending
  expect(outstanding).toHaveLength(2)
  const summary = editGuidance(outstanding.at(-1)!)
  expect(summary).toContain("const locks = new Map()")
  expect(summary).toContain("function release() {}")
  expect(summary).toContain("locking-edit")
  expect(summary).not.toContain("parse(value)")
  const retried = pendingEdits([turn([a, b, { ...a, id: "retried" }])], "request", cwd)
  expect(retried.pending.at(-1)?.failureReceipt).toBe("retried")
  expect(retried.pending).toHaveLength(2)
})

test.skipIf(!process.env.SOVEREIGN_GUIDED_CASE)("replays recorded duplicate and multi-edit recovery from their original receipts", async () => {
  const root = process.env.SOVEREIGN_GUIDED_CASE!
  const workspace = path.join(root, "workspace")
  const first = await Bun.file(path.join(root, "turn-1/messages.json")).json() as MessageV2.WithParts[]
  const firstUser = first.find(message => message.info.role === "user")!.info.id
  const diff = await Bun.file(path.join(root, "turn-1/after.diff")).text()
  const [patch] = parsePatch(diff)
  const file = patch.newFileName!.replace(/^b\//, "")
  const original = Bun.spawnSync(["git", "show", "HEAD:" + file], { cwd: workspace })
  expect(original.exitCode).toBe(0)
  const installed = applyPatch(original.stdout.toString(), patch)
  if (typeof installed !== "string") throw Error("Saved patch no longer applies to the recorded baseline")
  const rejected = first.flatMap(message => message.parts).findLast(part => part.type === "tool" && part.tool === "edit" && part.state.status === "error")
  if (rejected?.type !== "tool" || rejected.state.status !== "error") throw Error("Saved rejection missing")
  const { oldString, newString } = rejected.state.input
  try { replace(installed, oldString, newString) } catch (cause) { rejected.state.error = String(cause) }
  const proof = pendingEdits(first, firstUser, workspace)
  expect(proof.replays.map(row => row.failureReceipt)).toEqual([rejected.id])
  expect(proof.pending).toHaveLength(0)

  const later = await Bun.file(path.join(root, "turn-3/messages.json")).json() as MessageV2.WithParts[]
  const lastUser = later.findLast(message => message.info.role === "user")!.info.id
  const pending = pendingEdits(later, lastUser, workspace).pending
  expect(pending).toHaveLength(2)
  const latest = pending.at(-1)!
  const recorded = later.flatMap(message => message.parts).findLast(part => part.type === "tool" && part.tool === "edit" && part.state.status === "error")
  if (!recorded) throw Error("Latest recorded edit missing")
  expect(latest.failureReceipt).toBe(recorded.id)
  const firstAdded = latest.replacement.split("\n").find(line => line.length && !latest.originalText.includes(line))!
  expect(editGuidance(latest)).toContain(firstAdded)
})

test("recovers a mistyped workspace prefix only from a successful read in this workspace", () => {
  const relative = path.join("web", "src", "panel.jsx")
  const valid = path.join(cwd, relative)
  const wrong = path.join(path.dirname(cwd), path.basename(cwd) + "-typo", relative)
  const read = (file: string) => ({ type: "tool", tool: "read", state: {
    status: "completed", metadata: { display: { type: "file", path: file } },
  } })
  const parts = turn([read(valid)]).parts
  expect(observedWorkspacePath(parts, wrong, cwd)).toBe(relative)
  expect(observedWorkspacePath(parts, valid, cwd)).toBeUndefined()
  expect(observedWorkspacePath(parts, path.join(path.dirname(cwd), "panel.jsx"), cwd)).toBeUndefined()
  expect(observedWorkspacePath(turn([read(wrong)]).parts, wrong, cwd)).toBeUndefined()
  expect(observedWorkspacePath(turn([read(valid), read(path.join(cwd, "src", "panel.jsx"))]).parts, wrong, cwd)).toBeUndefined()
})

test("recovers a wrong root lookup only when a complete glob identifies one in-workspace file", () => {
  const target = path.join(cwd, "nested", "page.html")
  const glob = (file: string, count = 1, partial = false) => ({ type: "tool", tool: "glob", state: {
    status: "completed", output: file, metadata: { count, partial, truncated: false },
  } })
  const resolve = (...parts: unknown[]) => observedWorkspacePath(turn(parts).parts, "page.html", cwd)
  expect(resolve(glob(target))).toBe(path.join("nested", "page.html"))
  expect(resolve(glob(target, 2))).toBeUndefined()
  expect(resolve(glob(target, 1, true))).toBeUndefined()
  expect(resolve(glob(path.join(cwd, "..", "page.html")))).toBeUndefined()
  expect(resolve(glob(target), glob(path.join(cwd, "other", "page.html")))).toBeUndefined()
})
