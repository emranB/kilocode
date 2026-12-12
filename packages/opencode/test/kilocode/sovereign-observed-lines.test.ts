import { expect, test } from "bun:test"
import path from "node:path"
import { MessageID, PartID, SessionID } from "../../src/session/schema"
import type { MessageV2 } from "../../src/session/message-v2"
import { checkedEditRevision, editSelectorGuidance, missingRangePage, observedPage, projectEditReplays, rejectedEditRevision, replaceObservedLines } from "../../src/kilocode/sovereign/observed-lines"
import { ObservedSelectorError, replaceSource, sourceDigest } from "../../src/kilocode/sovereign/source-edit"
import { editGuidance, pendingEdits } from "../../src/kilocode/session/edit-recovery"
import { retryEvidence } from "../../src/kilocode/sovereign/recovery"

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

test("a rejected block offers one revision-bound exact edit from the observed page", () => {
  const old = "label = `first\n  literal ${unit}\nlast`\n\nreturn label"
  const replacement = "label = `permission denied\n    literal ${unit}\nlast`\nreturn label"
  for (const ending of ["\n", "\r\n"]) {
    const block = old.split("\n").map(line => line && "\t" + line)
    const source = ["header", ...block, "footer"].join(ending)
    const file = Buffer.from(source)
    const sourceHash = sourceDigest(file)
    const page = { start: 2, end: 6, text: block.join("\n"), sourceHash }
    const display = { ...read.state.metadata.display, text: page.text, lineStart: 2, lineEnd: 6, sourceHash }
    const receipt = { ...read, state: { ...read.state, metadata: { display } } }
    const input = { filePath: target, oldString: old, newString: replacement }
    try {
      replaceSource(source, old, replacement, false, { filePath: target, page })
      throw new Error("Expected the original proposal to fail")
    } catch (error) {
      if (!(error instanceof ObservedSelectorError)) throw error
      expect(error.message).toContain("lines 2-6")
      const args = JSON.parse(error.message.split("\n").at(-1)!)
      expect(args).toEqual({ ...input, oldString: block.join(ending), expectedSourceHash: sourceHash })
      const rejected = { type: "tool", tool: "edit", id: "reject", state: {
        status: "error", input, error: error.message, metadata: { observedSelector: error.selector },
      } }
      const pending = (...more: unknown[]) => pendingEdits(messages(user, turn(receipt, rejected, ...more)), "u", root).pending
      const item = pending()[0]
      expect(item.read).toBe(true)
      expect(item.retry).toBeUndefined()
      expect(editGuidance(item)).toContain("lines 2-6")
      const evidence = retryEvidence()
      for (const id of ["rejected-once", "rejected-again"]) {
        const row = messages(turn({ ...rejected, id }, { type: "step-finish", snapshot: "tree" }))[0]
        evidence.observe(row, root, {})
      }
      const direction = (tree: string, tools: string[]) =>
        evidence.render("repair", "v1", root, "tree", tree, [], editGuidance(item), tools).split("\n")[1]
      expect(direction("tree", ["edit"])).toContain("lines 2-6")
      expect(direction("tree", ["read"])).not.toContain("edit receipt")
      expect(direction("different", ["edit"])).not.toContain("edit receipt")
      expect(() => checkedEditRevision({ ...page, receipt: "page" }, Buffer.concat([file, Buffer.from("!")]), args.expectedSourceHash)).toThrow("file changed")
      expect(replaceSource(source, args.oldString, args.newString)).toBe(["header", ...replacement.split("\n"), "footer"].join(ending))
      const accepted = (before: string) => ({ type: "tool", tool: "edit", id: "accept", state: {
        status: "completed", input: args, metadata: { committedWrite: { before } },
      } })
      expect(pending(accepted("another revision"))).toHaveLength(1)
      expect(pending(accepted(sourceHash))).toHaveLength(0)
    }
  }
})

test("indentation guidance requires a unique whole block, visible in full, with every relative indent intact", () => {
  const old = "begin\n  body\nend"
  const block = "  begin\n    body\n  end"
  const page = { start: 1, end: 3, text: block, sourceHash: hash }
  const context = { filePath: target, page }
  for (const attempt of [
    () => replaceSource(block, old, "next"),
    () => replaceSource(block, old, "next", true, context),
    () => replaceSource(block + "\n\tbegin\n\t  body\n\tend", old, "next", false, context),
    () => replaceSource(block + "\nembedded" + block + "ing", old, "next", false, context),
    () => replaceSource(block, old, "next", false, { ...context, page: { ...page, end: 2 } }),
    () => replaceSource(block, old, "next", false, { ...context, page: { ...page, text: block + "?" } }),
    () => replaceSource(block, old.replace("  body", " body"), "next", false, context),
    () => replaceSource(block, old.replace("body", "body "), "next", false, context),
    () => replaceSource(block.replace("\n", "\r\n"), old, "next", false, context),
    () => replaceSource(block, old, "body", false, context),
  ]) {
    expect(attempt).toThrow("Could not find oldString")
    expect(attempt).not.toThrow(ObservedSelectorError)
  }
  const huge = "many bytes ".repeat(1000)
  const attempt = () => replaceSource(block, old, huge, false, context)
  expect(attempt).toThrow("add your reviewed newString")
  expect(attempt).not.toThrow(huge)
})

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
  expect(() => apply(2, 9, "x")).toThrow("current page covers lines 2-3")
  expect(() => apply(2, 9, "x", Buffer.concat([bytes, Buffer.from("!")]))).toThrow("file changed")
  expect(() => replaceObservedLines(undefined, bytes, bytes.toString(), 2, 9, "x")).toThrow("Read the intended lines")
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
  expect(() => checkedEditRevision(page, bytes, "b".repeat(64))).toThrow("differs from the authorized read")
  const changed = Buffer.concat([bytes, Buffer.from(" outside the page")])
  expect(() => checkedEditRevision(page, changed)).toThrow("file changed")
  expect(() => checkedEditRevision(page, changed, sourceDigest(changed))).toThrow("file changed")
  expect(checkedEditRevision(undefined, bytes)).toBeUndefined()
  expect(() => checkedEditRevision(undefined, bytes, "wrong")).toThrow("Read the current file")
  expect(observedPage(messages(user, {...e4b, info: {...e4b.info, sessionID: "other"}}), root, target)).toBeUndefined()
  expect(observedPage(messages(user, e4b, turn({...read, tool: "edit_lines"})), root, target)).toBeUndefined()
})

test("refreshes a stale source page without replaying its accepted edit or sending the replacement twice", () => {
  const original = "duplicate"
  const replacement = "long replacement ".repeat(100)
  const input = { filePath: target, oldString: original, newString: replacement, expectedSourceHash: hash }
  const accepted = { id: "accepted", type: "tool", tool: "edit", state: {
    status: "completed", input, metadata: { filepath: target, observedRead: "page", filediff: { patch: "native diff" } },
  } }
  const error = (f: () => unknown) => { try { f() } catch (e) { return String((e as Error).message) } return "" }
  const stale = error(() => checkedEditRevision(undefined, Buffer.from("new file"), hash))
  const rejected: MessageV2.ToolPart = {
    id: PartID.make("prt_rejected"), sessionID: SessionID.make("ses_test"), messageID: MessageID.make("msg_test"),
    type: "tool", tool: "edit", callID: "edit-rejected",
    state: {status: "error", input, error: stale, time: {start: 0, end: 1}},
  }
  const history = messages(user, turn(read, accepted, rejected))
  const repair = rejectedEditRevision(history, root, rejected)
  expect(String(repair?.accepted)).toBe("accepted")
  expect(repair?.read?.filePath).toBe(target)
  expect(repair?.read?.limit).toBeLessThanOrEqual(48)
  expect(rejectedEditRevision(messages(user, turn(rejected)), root, rejected)).toBeUndefined()
  const projected = projectEditReplays(history, new Map([[rejected.id, "accepted"]]))
  expect(JSON.stringify(projected).split(replacement)).toHaveLength(2)
  expect(JSON.stringify(history).split(replacement)).toHaveLength(3)

  const mismatched = { ...rejected, state: { ...rejected.state, status: "error",
    error: error(() => checkedEditRevision(observedPage(messages(user, turn(read)), root, target), bytes, "a".repeat(64))),
  } } as MessageV2.ToolPart
  const current = rejectedEditRevision(messages(user, turn(read, mismatched)), root, mismatched)
  expect(current?.read).toBeUndefined()
  expect(current?.page.receipt).toBe("page")
})

test("selector recovery uses the current authorized page and preserves the edit precondition", () => {
  const page = observedPage(messages(user, turn(read)), root, target)!
  const args = { filePath: target, newString: "value", expectedSourceHash: page.sourceHash }
  expect(editSelectorGuidance("edit", args, page)).toContain("lines 2-3")
  expect(editSelectorGuidance("edit", args, undefined)).toContain("No current authorized page")
  expect(editSelectorGuidance("edit", { ...args, expectedSourceHash: "a".repeat(64) }, page)).toContain("revision differs")
  expect(editSelectorGuidance("edit_lines", { ...args, oldString: "duplicate", endLine: 3 }, page)).toContain("Choose both inclusive")
  expect(editSelectorGuidance("edit_lines", { ...args, oldString: "duplicate\nduplicate", endLine: 3 }, page)).toContain("Omit the line numbers")
  expect(editSelectorGuidance("edit", { ...args, oldString: "duplicate" }, page)).toBeUndefined()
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

test("a single bounded page covers the entire missing in-file selection", () => {
  const page = { ...observedPage(messages(user, turn(read)), root, target)!, start: 51, end: 60, totalLines: 100 }
  expect(missingRangePage(page, 1, 40)).toEqual({ offset: 1, limit: 40 })
  expect(missingRangePage(page, 59, 62)).toEqual({ offset: 59, limit: 4 })
  expect(missingRangePage(page, 100, 100)).toEqual({ offset: 100, limit: 1 })
  for (const [start, end] of [[51, 60], [0, 1], [1, 41], [99, 101], [8, 7], [2.5, 3]])
    expect(missingRangePage(page, start, end)).toBeUndefined()
  expect(missingRangePage({ ...page, totalLines: undefined }, 1, 2)).toBeUndefined()
})
