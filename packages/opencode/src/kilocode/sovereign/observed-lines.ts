import path from "node:path"
import type { MessageV2 } from "@/session/message-v2"
import { sourceDigest } from "./source-edit"

type Page = { receipt: string; sourceHash: string; start: number; end: number; text: string }

export function observedPage(messages: MessageV2.WithParts[], root: string, target: string): Page | undefined {
  const user = messages.findLast((row) => row.info.role === "user")?.info.id
  if (!user) return
  for (let n = messages.length - 1; n >= 0; n--) {
    const row = messages[n]
    if (row.info.role !== "assistant" || row.info.parentID !== user) continue
    for (let i = row.parts.length - 1; i >= 0; i--) {
      const part = row.parts[i]
      if (part.type !== "tool" || !["read", "edit", "write"].includes(part.tool)) continue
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
  // Restating an unchanged edge of a range can silently delete the lines beside it.
  // A deliberate deletion can name just the lines to remove and use an empty replacement.
  const kept = newString.replace(/\r?\n$/, "").split(/\r?\n/)
  const removed = observed.length - kept.length
  if (removed > 0 && newString.trim()) {
    const keepsStart = kept.every((line, index) => line === observed[index])
    const keepsEnd = kept.every((line, index) => line === observed[removed + index])
    if (
      (keepsStart && observed.slice(kept.length).some((line) => line.trim())) ||
      (keepsEnd && observed.slice(0, removed).some((line) => line.trim()))
    )
      throw new Error(
        "The replacement is already present at the edge of this range. The only change would be to delete neighboring lines. " +
          "Check what still needs changing. To delete lines intentionally, select only those lines and provide an empty newString.",
      )
  }
  return {
    after: rows.slice(0, start - 1).join("") + inserted + rows.slice(end).join(""),
    oldString: oldString.slice(0, oldString.length - terminator.length),
    receipt: page.receipt,
  }
}
