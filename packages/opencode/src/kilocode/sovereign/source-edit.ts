import { exactReplacementPresent } from "../session/exact-replacement"
import { createHash } from "node:crypto"

export const sourceDigest = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex")

// Only bind an edit retry to bytes the authorized text read actually displayed.
export function readDigest(bytes: Buffer, fileSize: number, display: string) {
  if (bytes.length !== fileSize) return
  const text = bytes.toString("utf8")
  if (!bytes.equals(Buffer.from(text)) || text.replaceAll("\r\n", "\n").replace(/\n$/, "") !== display) return
  return sourceDigest(bytes)
}

export function matchingLines(source: string, anchor: string) {
  if (source.length > 1_000_000 || anchor.length > 4096) return ""
  const tokens = /[A-Za-z_$][\w$]{2,}|\b\d{2,}\b/g
  const words = new Set(anchor.match(tokens) ?? [])
  if (words.size < 2 || words.size > 80) return ""
  const rows = source.split(/\r?\n/)
  if (rows.length > 6000) return ""
  const scored = rows
    .flatMap((line, index) => {
      if (line.length > 450) return []
      const matches = new Set((line.match(tokens) ?? []).filter((word) => words.has(word)))
      return matches.size >= 2 ? [{ index, score: matches.size }] : []
    })
    .sort((a, b) => b.score - a.score)
  if (!scored.length) return ""
  const distinct = scored.slice(0, 2).filter((row) => row.score === scored[0].score)
  return (
    "\nExisting source lines sharing tokens with the rejected anchor. Inspect these lines and choose an exact span:\n" +
    distinct.map(({ index }) => JSON.stringify({ line: index + 1, source: rows[index] })).join("\n")
  )
}

// A stale anchor often targets text an earlier edit already replaced. When no
// line resembles it, show a small file in full so the next anchor is current.
export function currentSource(source: string) {
  if (!source || source.length > 8000) return ""
  const rows = source.replace(/\r?\n$/, "").split(/\r?\n/)
  return "\nThe current file content follows. Copy an exact span of these lines:\n" + rows.map((row, i) => `${i + 1}: ${row}`).join("\n")
}

// Keep persisted read receipts numbered for the UI and checkpoint evidence. Only
// reformat a complete native content block with consecutive presentation labels.
export function modelReadOutput(output: string) {
  const header = /^<path>([^\n]*)<\/path>\n<type>file<\/type>\n<content>\n/.exec(output)
  if (!header) return output
  const end = output.indexOf("\n</content>", header[0].length)
  if (end < 0) return output
  const body = output.slice(header[0].length, end)
  const navigation = output.slice(end + "\n</content>".length).trim()
  if (!body) return `File: ${header[1]}\n${navigation}\nSource lines follow:\n`
  const rows = body.split("\n")
  const first = Number(/^([1-9]\d*): /.exec(rows[0])?.[1])
  if (!Number.isSafeInteger(first)) return output
  const source: string[] = []
  for (const [index, row] of rows.entries()) {
    const label = `${first + index}: `
    if (!row.startsWith(label)) return output
    source.push(row.slice(label.length))
  }
  // Metadata precedes the entire source span. A model copying through the
  // end of this tool message can only copy file lines.
  return (
    `File: ${header[1]}\n${navigation}\nSource lines ${first}-${first + rows.length - 1} follow:\n` + source.join("\n")
  )
}

export function replaceSource(source: string, oldString: string, newString: string, replaceAll = false) {
  if (!oldString) throw new Error("oldString cannot be empty. Supply the exact source to replace.")
  // Native reads present line breaks as LF. Preserve the convention of uniform
  // CRLF files, and require exact line endings in files with mixed conventions.
  if (source.includes("\r\n") && !/(?<!\r)\n/.test(source)) {
    oldString = oldString.replace(/\r?\n/g, "\r\n")
    newString = newString.replace(/\r?\n/g, "\r\n")
  }
  if (oldString === newString) throw new Error("No changes to apply: oldString and newString are identical.")
  const at = source.indexOf(oldString)
  if (at < 0) {
    const hint = /^\d+: /m.test(oldString)
      ? " The submitted anchor contains a possible read display prefix. Read the current file and copy a unique contiguous span of source lines, including blank lines and any numeric prefixes in the source itself."
      : ""
    const replacement = !replaceAll && newString ? source.indexOf(newString) : -1
    const observation =
      replacement >= 0 && replacement === source.lastIndexOf(newString) ? " " + exactReplacementPresent : ""
    throw new Error(
      "Could not find oldString in the file. It must match exactly, including whitespace, indentation, and line endings." +
        hint +
        observation +
        (observation ? "" : matchingLines(source, oldString) || currentSource(source)),
    )
  }
  if (!replaceAll && at !== source.lastIndexOf(oldString)) {
    throw new Error("Found multiple matches for oldString. Provide more surrounding context to make the match unique.")
  }
  if (replaceAll) return source.replaceAll(oldString, () => newString)
  return source.slice(0, at) + newString + source.slice(at + oldString.length)
}
