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

function matchingLines(source: string, anchor: string) {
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

// Keep persisted read receipts numbered for the UI and checkpoint evidence. Only
// reformat a complete native content block with consecutive presentation labels.
export function modelReadOutput(output: string, display?: {type?: string; path?: string; sourceHash?: string}) {
  const header = /^<path>([^\n]*)<\/path>\n<type>file<\/type>\n<content>\n/.exec(output)
  if (!header) return output
  const end = output.indexOf("\n</content>", header[0].length)
  if (end < 0) return output
  const body = output.slice(header[0].length, end)
  const navigation = output.slice(end + "\n</content>".length).trim()
  const revision = display?.type === "file" && display.path === header[1] && typeof display.sourceHash === "string" &&
    /^[0-9a-f]{64}$/.test(display.sourceHash) ? "\nObserved file SHA-256: " + display.sourceHash +
      ". Native edits bind to this read automatically. Omit expectedSourceHash unless you need an explicit precondition." : ""
  if (!body) return `File: ${header[1]}\n${navigation}${revision}\nSource lines follow:\n`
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
    `File: ${header[1]}\n${navigation}${revision}\nSource lines ${first}-${first + rows.length - 1} follow:\n` + source.join("\n")
  )
}

type Observation = {
  filePath: string
  page: { start: number; end: number; text: string; sourceHash: string }
}

export class ObservedSelectorError extends Error {
  constructor(message: string, readonly selector: { filePath: string; start: number; end: number; oldString: string; sourceHash: string }) {
    super(message)
  }
}

// Search whole lines across the file, including occurrences outside the displayed page.
// One literal prefix must account for the shift on every line, including nested content.
function indentationMismatch(source: string, before: string, replacement: string, observation: Observation) {
  if (source.length > 1_000_000 || before.length > 2048) return
  const newline = source.includes("\r\n") ? "\r\n" : "\n"
  if (newline === "\r\n" && /(?<!\r)\n/.test(source)) return
  const rows = source.split(newline, 6001)
  const terminated = before.endsWith(newline)
  const lines = (terminated ? before.slice(0, -newline.length) : before).split(newline)
  if (rows.length > 6000 || lines.length < 2 || lines.length > 48) return
  const pivot = lines.findIndex(line => /[^ \t]/.test(line))
  if (pivot < 0) return
  let indent = /^[ \t]*/.exec(lines[pivot])![0]
  for (const line of lines) {
    if (!line) continue
    while (!line.startsWith(indent)) indent = indent.slice(0, -1)
  }
  const relative = lines.map(line => line.slice(indent.length))
  const key = relative[pivot]
  let start: number | undefined
  for (let i = 0; i <= rows.length - lines.length; i++) {
    if (terminated && i + lines.length === rows.length) break
    const row = rows[i + pivot]
    if (!row.endsWith(key)) continue
    const prefix = row.slice(0, row.length - key.length)
    if (/[^ \t]/.test(prefix)) continue
    if (!relative.every((line, j) => rows[i + j] === prefix + line || (!lines[j] && !rows[i + j]))) continue
    if (start !== undefined) return
    start = i + 1
  }
  if (start === undefined) return
  const { page, filePath } = observation
  const end = start + lines.length - 1
  if (start < page.start || end > page.end) return
  const block = rows.slice(start - 1, end)
  const oldString = block.join(newline) + (terminated ? newline : "")
  if (oldString === replacement || source.indexOf(oldString) !== source.lastIndexOf(oldString) ||
      block.join("\n") !== page.text.split("\n").slice(start - page.start, end - page.start + 1).join("\n")) return
  const selector = { filePath, oldString, expectedSourceHash: page.sourceHash }
  const fields = JSON.stringify(selector)
  if (Buffer.byteLength(fields) > 2048) return
  const args = replacement.length <= 2048 && JSON.stringify({ ...selector, newString: replacement })
  const retry = args && Buffer.byteLength(args) <= 2048
    ? "If intended, submit edit with these arguments:\n" + args
    : "For edit, add your reviewed newString to these selector fields:\n" + fields
  return new ObservedSelectorError(
    `Could not find oldString. The authorized read matches at lines ${start}-${end} with different common indentation. ` +
    "Review newString, including indentation and literal whitespace. " + retry,
    { filePath, start, end, oldString, sourceHash: page.sourceHash },
  )
}

export function uniformCRLF(source: string) {
  return source.includes("\r\n") && !/(?<!\r)\n/.test(source)
}

export function replaceSource(source: string, oldString: string, newString: string, replaceAll = false, observation?: Observation) {
  if (!oldString) throw new Error("oldString cannot be empty. Supply the exact source to replace.")
  // Native reads present line breaks as LF. Preserve the convention of uniform
  // CRLF files, and require exact line endings in files with mixed conventions.
  const submitted = newString
  if (uniformCRLF(source)) {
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
    const present =
      replacement >= 0 && replacement === source.lastIndexOf(newString) ? " " + exactReplacementPresent : ""
    if (observation && !present && !replaceAll) {
      const error = indentationMismatch(source, oldString, submitted, observation)
      if (error) throw error
    }
    throw new Error(
      "Could not find oldString in the file. It must match exactly, including whitespace, indentation, and line endings." +
        hint +
        present +
        (present ? "" : matchingLines(source, oldString)),
    )
  }
  if (!replaceAll && at !== source.lastIndexOf(oldString)) {
    throw new Error("Found multiple matches for oldString. Provide more surrounding context to make the match unique.")
  }
  if (replaceAll) return source.replaceAll(oldString, () => newString)
  return source.slice(0, at) + newString + source.slice(at + oldString.length)
}
