import path from "node:path"
import type { MessageV2 } from "@/session/message-v2"
import { sourceDigest } from "./source-edit"

type Page = { receipt: string; sourceHash: string; start: number; end: number; text: string; totalLines?: number; complete?: boolean }

// Missing-anchor diagnostics quote arbitrary source and replacement text. A quoted
// denial is not a native permission decision.
export function permissionErrorText(tool: string, state: Extract<MessageV2.ToolPart["state"], { status: "error" }>) {
  const meta = state.metadata
  return tool === "edit" && !meta?.permissionDecision && (meta?.rejectedAnchor || meta?.staleEditReplay)
    ? "" : state.error
}

export function observedPage(messages: MessageV2.WithParts[], root: string, target: string): Page | undefined {
  return findPage(messages, root, target, false)
}

function findPage(messages: MessageV2.WithParts[], root: string, target: string, beforeEdit: boolean): Page | undefined {
  const user = messages.findLast((row) => row.info.role === "user")?.info
  if (!user) return
  for (let n = messages.length - 1; n >= 0; n--) {
    const row = messages[n]
    if (row.info.role !== "assistant" || row.info.parentID !== user.id || row.info.sessionID !== user.sessionID) continue
    for (let i = row.parts.length - 1; i >= 0; i--) {
      const part = row.parts[i]
      if (part.type !== "tool" || !["read", "edit", "edit_lines", "write"].includes(part.tool)) continue
      const s = part.state
      if (
        (s.status !== "completed" && s.status !== "error") ||
        typeof s.input.filePath !== "string" ||
        path.resolve(root, s.input.filePath) !== target
      )
        continue
      if (part.tool !== "read") {
        if (s.status === "completed") {
          if (!beforeEdit) return
        } else if (s.metadata?.permissionDecision ||
          (!s.metadata?.observedSelector && /denied|rejected permission|policy declined|user dismissed/i.test(permissionErrorText(part.tool, s)))) return
        continue
      }
      if (s.status !== "completed") return
      const d = s.metadata?.display
      if (
        d?.type !== "file" ||
        d.path !== target ||
        typeof d.text !== "string" ||
        typeof d.sourceHash !== "string" ||
        !/^[a-f0-9]{64}$/.test(d.sourceHash) ||
        !Number.isSafeInteger(d.lineStart) ||
        d.lineStart < 1 ||
        !Number.isSafeInteger(d.lineEnd) ||
        d.lineEnd < d.lineStart ||
        d.text.split("\n").length !== d.lineEnd - d.lineStart + 1
      )
        return
      return { receipt: part.id, sourceHash: d.sourceHash, start: d.lineStart, end: d.lineEnd, text: d.text,
        totalLines: Number.isSafeInteger(d.totalLines) && d.totalLines >= d.lineEnd ? d.totalLines : undefined,
        complete: d.lineStart === 1 && d.lineEnd === d.totalLines && d.truncated === false }
    }
  }
}

// Request a single checklist page only when the entire selection exists on the observed revision.
export function missingRangePage(page: Page, start: number, end: number) {
  if (!page.totalLines || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) ||
      start < 1 || end < start || end > page.totalLines || end - start >= 40 ||
      (start >= page.start && end <= page.end)) return
  return { offset: start, limit: end - start + 1 }
}

export function editSelectorGuidance(tool: string, input: Record<string, unknown>, page: Page | undefined) {
  if (typeof input.filePath !== "string" || typeof input.newString !== "string") return
  const missingAnchor = tool === "edit" && input.oldString === undefined && input.startLine === undefined && input.endLine === undefined
  const mixedRange = tool === "edit_lines" && typeof input.oldString === "string" && input.oldString.length > 0 &&
    (input.startLine === undefined || input.endLine === undefined)
  if (!missingAnchor && !mixedRange) return
  const file = JSON.stringify(input.filePath)
  if (!page) return "Read the intended source in " + file + " before preparing a new edit. No current authorized page is available for this target."
  const location = "the authorized read of " + file + ", lines " + page.start + "-" + page.end
  if (input.expectedSourceHash !== undefined && input.expectedSourceHash !== page.sourceHash)
    return "The supplied revision differs from " + location + ". Check the requested revision before preparing another edit."
  const precondition = input.expectedSourceHash === undefined ? "" : " Preserve the supplied revision precondition."
  if (missingAnchor)
    return "The edit did not run. Use " + location + " to choose a unique exact oldString. Submit edit with filePath, oldString and your newString." + precondition
  const old = (input.oldString as string).replaceAll("\r\n", "\n")
  const at = page.text.indexOf(old)
  if (at >= 0 && at === page.text.lastIndexOf(old))
    return "The submitted oldString occurs once in " + location + ". For that exact replacement, submit edit with filePath, oldString and newString. Omit the line numbers. The editor checks uniqueness and requests normal approval." + precondition
  return "Choose both inclusive startLine and endLine from " + location + " for edit_lines. Omit oldString. Read another page if the intended lines are outside this one."
}

export const rangeDeletionAdvice = "The replacement is already present at the edge of this range. " +
  "The only change would be to delete neighboring lines. Select the lines that need to change. " +
  "For an intentional deletion, select only the lines to remove and use an empty replacement."

// Repeating an existing prefix or suffix can discard neighboring nonblank lines.
export function repeatedEdge(selected: readonly string[], replacement: string) {
  if (!replacement.trim()) return
  const kept = replacement.replace(/\r?\n$/, "").split(/\r?\n/)
  const removed = selected.length - kept.length
  if (removed <= 0) return
  const sameAt = (offset: number) => kept.every((line, index) => line === selected[offset + index].replace(/\r$/, ""))
  if (sameAt(0) && selected.slice(kept.length).some(line => line.trim())) return { offset: 0, length: kept.length }
  if (sameAt(removed) && selected.slice(0, removed).some(line => line.trim())) return { offset: removed, length: kept.length }
}

export function deletesBeyondReplacement(selected: readonly string[], replacement: string) {
  return !!repeatedEdge(selected, replacement)
}

const changedAfterRead = "The file changed after the authorized read. Read the current file before preparing another edit."
export const staleSuppliedRevision = "The supplied expectedSourceHash does not match this file. Read the current file to obtain its revision, then retry using that read."
const differsFromRead = (hash: string) => "The supplied expectedSourceHash differs from the authorized read (" + hash +
  "). Prepare a new edit from the read only if that revision meets the user's requirements."

// Keep the entire selector. Two replacements can have the same diff while targeting different occurrences.
export function editRevisionKey(name: string, hash: string, input: Record<string, unknown>, crlf = false) {
  const exact = (s: unknown) => crlf && typeof s === "string" ? s.replaceAll("\r\n", "\n") : s
  return sourceDigest(Buffer.from(JSON.stringify([name, hash, input.expectedSourceHash ?? hash,
    exact(input.oldString), exact(input.newString), input.startLine, input.endLine, input.replaceAll ?? false])))
}

export function rejectedEditRevision(messages: MessageV2.WithParts[], root: string, part: MessageV2.ToolPart) {
  const state = part.state
  if (!["edit", "edit_lines"].includes(part.tool) || state.status !== "error" || state.metadata?.permissionDecision ||
      typeof state.input.filePath !== "string") return
  if (state.error !== changedAfterRead && state.error !== staleSuppliedRevision &&
      !state.error.startsWith("The supplied expectedSourceHash differs from the authorized read (")) return
  const filePath = path.resolve(root, state.input.filePath)
  const name = path.relative(root, filePath)
  if (!name || name === ".." || name.startsWith(".." + path.sep) || path.isAbsolute(name)) return
  const current = observedPage(messages, root, filePath)
  const available = current && state.error === differsFromRead(current.sourceHash)
  if (!available && state.error !== changedAfterRead && state.error !== staleSuppliedRevision) return
  // A historical page locates a new read. Only a current authorized page can bind an edit.
  const page = current ?? findPage(messages, root, filePath, true)
  if (!page) return
  const user = messages.findLast(row => row.info.role === "user")!.info
  const parts = messages.filter(row => row.info.role === "assistant" && row.info.parentID === user.id && row.info.sessionID === user.sessionID)
    .flatMap(row => row.parts)
  const accepted = parts.findLast(p => p.type === "tool" && p.tool === "edit" && p.state.status === "completed" &&
    p.state.metadata?.filepath === filePath && p.state.metadata?.observedRead === page.receipt && p.state.metadata?.filediff?.patch &&
    typeof state.input.oldString === "string" && p.state.input.oldString === state.input.oldString &&
    p.state.input.newString === state.input.newString && p.state.input.replaceAll === state.input.replaceAll &&
    p.state.input.expectedSourceHash === state.input.expectedSourceHash)
  const anchor = typeof state.input.oldString === "string" ? state.input.oldString.replaceAll("\r\n", "\n") : ""
  const at = anchor ? page.text.indexOf(anchor) : -1
  const line = at >= 0 && at === page.text.lastIndexOf(anchor) ? page.start + page.text.slice(0, at).split("\n").length - 1 :
    Number.isSafeInteger(state.input.startLine) && state.input.startLine >= page.start && state.input.startLine <= page.end
      ? state.input.startLine : page.start
  const offset = Math.max(1, line - 4)
  const limit = Math.min(48, Math.max(12, line - offset + anchor.split("\n").length + 4))
  const key = editRevisionKey(name, page.sourceHash, state.input)
  return { filePath, key, page, read: available ? undefined : { filePath, offset, limit }, accepted: accepted?.id }
}

// Keep the full tool calls in session storage. On the wire, refer back to an identical
// completed edit when a rejected replay would resend a large replacement.
export function projectEditReplays(messages: MessageV2.WithParts[], replays: ReadonlyMap<string, string>) {
  if (!replays.size) return messages
  const receipts = new Set<string>(messages.flatMap(message => message.parts.map(part => part.id)))
  return messages.map(message => ({
    ...message,
    parts: message.parts.map(part => {
      const accepted = replays.get(part.id)
      if (!accepted || !receipts.has(accepted) || part.type !== "tool" || part.state.status !== "error") return part
      const input = part.state.input
      if (typeof input.oldString !== "string" || typeof input.newString !== "string" ||
          input.oldString.length + input.newString.length <= 1024) return part
      const reference = "[identical to completed edit receipt " + accepted + "]"
      return { ...part, state: { ...part.state, input: { ...input, oldString: reference, newString: reference } } }
    }),
  }))
}

export function revisionGuidance(file: string, page: Page, accepted?: string) {
  return (accepted ? "The identical earlier edit completed in receipt " + accepted + ". " : "") +
    "Use the authorized read of " + JSON.stringify(file) + ", lines " + page.start + "-" + page.end + ", SHA-256 " + page.sourceHash +
    ". Compare the current source with the outstanding requirement. For a distinct change, use edit with a unique oldString and your newString, " +
    "or edit_lines with inclusive startLine, endLine and your newString from this page. Read a different page if needed. " +
    "Preserve any revision required by the user. The rejected edit did not run."
}

// A caller may add a stricter precondition. It cannot substitute another
// revision for a file the current turn already observed.
export function checkedEditRevision(page: Page | undefined, bytes: Buffer, supplied?: string) {
  if (!page && supplied === undefined) return
  const current = sourceDigest(bytes)
  if (page && current !== page.sourceHash)
    throw new Error(changedAfterRead)
  if (supplied !== undefined && supplied !== current)
    throw new Error(page ? differsFromRead(page.sourceHash) : staleSuppliedRevision)
  return current
}

export class ObservedRangeError extends Error {}
export class RangeDeletionError extends Error {}

export function replaceObservedLines(
  page: Page | undefined,
  bytes: Buffer,
  source: string,
  start: number,
  end: number,
  newString: string,
) {
  if (!page)
    throw new Error("Read the intended lines in one current page, then choose its inclusive startLine and endLine.")
  if (sourceDigest(bytes) !== page.sourceHash)
    throw new Error("The file changed since this read. Read the current lines before selecting a range.")
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < page.start || end < start || end > page.end)
    throw new ObservedRangeError(
      `The current page covers lines ${page.start}-${page.end}. Choose inclusive startLine and endLine within this range, or read the intended lines.`,
    )
  const rows = source.match(/[^\n]*\n|[^\n]+$/g) ?? []
  const selection = rows.slice(start - 1, end)
  const observed = page.text.split("\n").slice(start - page.start, end - page.start + 1)
  if (selection.length !== observed.length || selection.some((row, i) => row.replace(/\r?\n$/, "") !== observed[i]))
    throw new Error("The selected source lines differ from the read receipt.")
  const oldString = selection.join("")
  const terminator = /\r?\n$/.exec(oldString)?.[0] ?? ""
  const replacement =
    source.includes("\r\n") && !/(?<!\r)\n/.test(source) ? newString.replace(/\r?\n/g, "\r\n") : newString
  const inserted = replacement && replacement + terminator
  if (oldString === inserted) throw new Error("No changes to apply: the selected lines already contain this text.")
  if (deletesBeyondReplacement(observed, newString)) throw new RangeDeletionError(rangeDeletionAdvice)
  return {
    after: rows.slice(0, start - 1).join("") + inserted + rows.slice(end).join(""),
    oldString: oldString.slice(0, oldString.length - terminator.length),
    receipt: page.receipt,
  }
}
