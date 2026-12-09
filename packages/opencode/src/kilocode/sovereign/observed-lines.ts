import path from "node:path"
import type { MessageV2 } from "@/session/message-v2"
import { sourceDigest } from "./source-edit"

type Page = { receipt: string; sourceHash: string; start: number; end: number; text: string }

export function observedPage(messages: MessageV2.WithParts[], root: string, target: string): Page | undefined {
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
        if (s.status === "completed" || /denied|rejected permission|policy declined/i.test(s.error)) return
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
      return { receipt: part.id, sourceHash: d.sourceHash, start: d.lineStart, end: d.lineEnd, text: d.text }
    }
  }
}

export const rangeDeletionAdvice = "The replacement is already present at the edge of this range. " +
  "The only change would be to delete neighboring lines. Select the lines that need to change. " +
  "For an intentional deletion, select only the lines to remove and use an empty replacement."

// Repeating an existing prefix or suffix can discard neighboring nonblank lines.
export function deletesBeyondReplacement(selected: readonly string[], replacement: string) {
  if (!replacement.trim()) return false
  const kept = replacement.replace(/\r?\n$/, "").split(/\r?\n/)
  const removed = selected.length - kept.length
  if (removed <= 0) return false
  const sameAt = (offset: number) => kept.every((line, index) => line === selected[offset + index].replace(/\r$/, ""))
  return (sameAt(0) && selected.slice(kept.length).some(line => line.trim())) ||
    (sameAt(removed) && selected.slice(0, removed).some(line => line.trim()))
}

// A caller may add a stricter precondition. It cannot substitute another
// revision for a file the current turn already observed.
export function checkedEditRevision(page: Page | undefined, bytes: Buffer, supplied?: string) {
  if (!page && supplied === undefined) return
  const current = sourceDigest(bytes)
  if (page && current !== page.sourceHash)
    throw new Error("The file changed after the authorized read. Read the current file before preparing another edit.")
  if (supplied !== undefined && supplied !== current)
    throw new Error(page
      ? "The supplied expectedSourceHash differs from the authorized read (" + page.sourceHash + "). Omit expectedSourceHash to use that read, or copy its exact SHA-256."
      : "The supplied expectedSourceHash does not match this file. Read the current file to obtain its revision, then retry using that read.")
  return current
}

export function replaceObservedLines(
  page: Page | undefined,
  bytes: Buffer,
  source: string,
  start: number,
  end: number,
  newString: string,
) {
  if (
    !page ||
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start < page.start ||
    end < start ||
    end > page.end
  )
    throw new Error("Read the intended lines in one current page, then choose its inclusive startLine and endLine.")
  if (sourceDigest(bytes) !== page.sourceHash)
    throw new Error("The file changed since this read. Read the current lines before selecting a range.")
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
  if (deletesBeyondReplacement(observed, newString)) throw new Error(rangeDeletionAdvice)
  return {
    after: rows.slice(0, start - 1).join("") + inserted + rows.slice(end).join(""),
    oldString: oldString.slice(0, oldString.length - terminator.length),
    receipt: page.receipt,
  }
}
