import { expect, test } from "bun:test"
import path from "node:path"
import type { MessageV2 } from "../../src/session/message-v2"
import { checkedEditRevision, observedPage, replaceObservedLines } from "../../src/kilocode/sovereign/observed-lines"
import { sourceDigest } from "../../src/kilocode/sovereign/source-edit"
import { editGuidance, pendingEdits } from "../../src/kilocode/session/edit-recovery"

const root = process.cwd()
const target = path.join(root, "service.txt")
const bytes = Buffer.from("first\r\nduplicate\r\nduplicate\r\nlast")
const hash = sourceDigest(bytes)
const user = { info: { role: "user", id: "u" }, parts: [] }
const turn = (...parts: unknown[]) => ({ info: { role: "assistant", parentID: "u" }, parts })
const read = {
  type: "tool",
  tool: "read",
  id: "page",
  state: {
    status: "completed",
    input: { filePath: target },
    metadata: {
      display: {
        type: "file",
        path: target,
        text: "duplicate\nduplicate",
        lineStart: 2,
        lineEnd: 3,
        totalLines: 4,
        truncated: true,
        sourceHash: hash,
      },
    },
  },
}
const messages = (...rows: unknown[]) => rows as MessageV2.WithParts[]

test("a partial read binds an explicit line occurrence and preserves untouched bytes", () => {
  const page = observedPage(messages(user, turn(read)), root, target)
  const apply = (start: number, end: number, value: string, source = bytes) =>
    replaceObservedLines(page, source, source.toString(), start, end, value).after
  expect(apply(3, 3, "second")).toBe("first\r\nduplicate\r\nsecond\r\nlast")
  expect(apply(2, 3, "one\ntwo")).toBe("first\r\none\r\ntwo\r\nlast")
  expect(apply(3, 3, "")).toBe("first\r\nduplicate\r\nlast")
  expect(() => apply(2, 2, "duplicate")).toThrow("No changes")
  for (const [from, to] of [
    [1, 2],
    [2, 4],
    [3, 2],
    [2.5, 3],
  ])
    expect(() => apply(from, to, "x")).toThrow("current page")
  expect(() => apply(2, 2, "change", Buffer.concat([bytes, Buffer.from(" outside view")]))).toThrow("file changed")
  expect(() =>
    replaceObservedLines({ ...page!, text: "different\nduplicate" }, bytes, bytes.toString(), 2, 2, "x"),
  ).toThrow("differ")
  expect(
    observedPage(messages(user, turn(read), { ...user, info: { role: "user", id: "later" } }), root, target),
  ).toBeUndefined()
  expect(
    observedPage(
      messages(user, turn(read, { ...read, state: { ...read.state, status: "error", error: "Denied" } })),
      root,
      target,
    ),
  ).toBeUndefined()
  expect(observedPage(messages(user, turn(read)), root, path.join(root, "other"))).toBeUndefined()
})

test("exact edits across models bind to the read and detect changes outside its page", () => {
  const e4b = {...turn(read), info: {...turn().info, modelID: "first"}}
  const nano = {...turn(), info: {...turn().info, modelID: "second"}}
  const page = observedPage(messages(user, e4b, nano), root, target)
  expect(page?.start).toBe(2)
  expect(checkedEditRevision(page, bytes)).toBe(hash)
  expect(checkedEditRevision(page, bytes, hash)).toBe(hash)
  expect(() => checkedEditRevision(page, bytes, "b".repeat(64))).toThrow("Omit expectedSourceHash")
  const changed = Buffer.concat([bytes, Buffer.from(" outside the page")])
  expect(() => checkedEditRevision(page, changed)).toThrow("file changed")
  expect(() => checkedEditRevision(page, changed, sourceDigest(changed))).toThrow("file changed")
  expect(checkedEditRevision(undefined, bytes)).toBeUndefined()
  expect(() => checkedEditRevision(undefined, bytes, "wrong")).toThrow("Read the current file")
  expect(observedPage(messages(user, {...e4b, info: {...e4b.info, sessionID: "other"}}), root, target)).toBeUndefined()
  expect(observedPage(messages(user, e4b, turn({...read, tool: "edit_lines"})), root, target)).toBeUndefined()
})

test("restating a range boundary preserves adjacent content unless it is explicitly deleted", () => {
  for (const newline of ["\n", "\r\n"]) {
    const lines = ["section", "first value", "second value", "footer", ""]
    const source = lines.join(newline)
    const bytes = Buffer.from(source)
    const page = { receipt: "read", sourceHash: sourceDigest(bytes), start: 1, end: 5, text: lines.join("\n") }
    const apply = (start: number, end: number, value: string) =>
      replaceObservedLines(page, bytes, source, start, end, value).after

    expect(() => apply(1, 4, ["section", "first value"].join(newline))).toThrow("delete neighboring lines")
    expect(() => apply(1, 4, "footer")).toThrow("delete neighboring lines")
    expect(() => apply(1, 4, "section" + newline)).toThrow("delete neighboring lines")
    expect(apply(2, 3, "")).toBe(["section", "footer", ""].join(newline))
    expect(apply(2, 3, "merged value")).toBe(["section", "merged value", "footer", ""].join(newline))
  }
})

test("broad rejection feedback shows the checked fault at the read checkpoint and omits rejected source", () => {
  const bad = "unexecuted proposal".repeat(80)
  const rejected = {
    type: "tool",
    tool: "edit",
    id: "reject",
    state: {
      status: "error",
      input: { filePath: target, oldString: bad, newString: bad + "!" },
      error: "Could not find oldString",
    },
  }
  const check = (sha: string) => ({
    type: "tool",
    tool: "bash",
    state: {
      status: "completed",
      input: { command: "run tests" },
      metadata: {
        checkedSource: { root, exit: 1, files: { "service.txt": sha } },
        contract: { failure: "unexpected duplicate", sites: [{ file: "service.txt", line: 3, text: "duplicate" }] },
      },
    },
  })
  const advice = (sha: string) =>
    editGuidance(pendingEdits(messages(user, turn(check(sha), rejected, read)), "u", root).pending[0])
  expect(advice(hash)).toContain("unexpected duplicate")
  expect(advice(hash)).toContain('Observed line 3 "duplicate"')
  expect(advice(hash)).toContain("startLine and endLine")
  expect(advice(hash)).not.toContain("unexecuted proposal")
  expect(advice("stale")).not.toContain("unexpected duplicate")
})
