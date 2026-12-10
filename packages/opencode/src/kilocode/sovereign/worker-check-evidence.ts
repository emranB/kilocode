import { createHash } from "node:crypto"
import type { FileHandle } from "node:fs/promises"
import type { BigIntStats } from "node:fs"
import { Effect } from "effect"
import { KiloReadObject } from "../tool/read-object"
import { fileVersion } from "./filesystem"
import { outputRoot } from "./output"

export class RepeatedCheckPage extends Error {}

export const checkOutputSeal = Symbol("worker check output seal")

export type WorkerCheckReceipt = {
  receipt: string
  scope: string
  branch: string
  checkpoint: string
  candidate: string
  command: string
  passed: boolean
  rejected?: boolean
  outputPath: string
  outputBytes: number
  [checkOutputSeal]: Awaited<ReturnType<typeof sealCheckOutput>>
}

export function checkDescription({ receipt, branch, checkpoint, candidate, command, passed, rejected, outputBytes }: WorkerCheckReceipt) {
  return { receipt, branch, checkpoint, candidate, command, passed, rejected, totalBytes: outputBytes }
}

const failedTapRow = /^[ \t]*not ok \d+\b/m
const excerptLength = 420

export function failureExcerpt(output: string, failure?: string, savedExcerpt?: string) {
  const start = failedTapRow.exec(output)?.index ?? 0
  const detail = savedExcerpt ?? output.slice(start, start + excerptLength)
  return [failure?.slice(0, 160), detail.replace(/[\uD800-\uDBFF]$/, "")].filter(Boolean).join("\n")
}

const blockSize = 8192
const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex")

// Count top-level numbered TAP passes while sealing the output. A block can
// split the number, the directive, or the word boundary following SKIP / TODO.
function tapCounter() {
  const results = new Map<number, boolean>()
  // A TAP producer may put its plan before or after the result lines.
  let planEnd = Infinity
  // "not ok ", up to 16 safe-integer digits, and the delimiter after the number.
  const prefixLength = 24
  let header = ""
  let tail = ""
  let excluded = false
  return (chunk: string, eof: boolean) => {
    const lines = chunk.split("\n")
    for (const [index, line] of lines.entries()) {
      const end = index < lines.length - 1 || eof
      if (header.length < prefixLength) header += line.slice(0, prefixLength - header.length)
      const result = /^(ok|not ok) (\d{1,16})(?:\s|$)/.exec(header)
      if (result?.[1] === "ok" && !excluded) {
        // Normalize spacing so even a directive split after arbitrary whitespace
        // fits in the suffix " # skip". A block ending in "skip" may say "skipper".
        const label = (tail + line + (end ? " " : "")).replace(/\s+/g, " ")
        excluded = / # ?(?:skip|todo)(?=\W)/i.test(label)
        tail = label.slice(-7)
      }
      if (end) {
        const plan = /^1\.\.(\d{1,16})(?:\s|$)/.exec(header)
        if (plan) planEnd = Math.min(planEnd, Number(plan[1]))
        if (result) {
          const ordinal = Number(result[2])
          if (Number.isSafeInteger(ordinal) && ordinal > 0 && ordinal <= planEnd) {
            // Application output can repeat a slot. A failure or directive for
            // that slot rules it out, regardless of the order of the records.
            const passed = result[1] === "ok" && !excluded
            results.set(ordinal, passed && results.get(ordinal) !== false)
          }
        }
        header = ""
        tail = ""
        excluded = false
      }
    }
    // Until a top-level plan confirms the range, numbered lines may just be command output.
    if (!eof || !Number.isSafeInteger(planEnd)) return 0
    let passes = 0
    for (const [ordinal, passed] of results) {
      if (passed && ordinal <= planEnd) passes++
    }
    return passes
  }
}

// ctime may have coarser resolution than two consecutive same-length writes.
// Capture block digests once, while the verifier still owns the output descriptor.
export async function sealCheckOutput(handle: FileHandle, stat: BigIntStats, signal: AbortSignal) {
  const blocks: string[] = []
  const buffer = Buffer.alloc(blockSize)
  const size = Number(stat.size)
  const decoder = new TextDecoder()
  const count = tapCounter()
  let passingSubtests = 0
  let overlap = ""
  let excerpt: string | undefined
  for (let start = 0; start < size; start += blockSize) {
    const length = Math.min(blockSize, size - start)
    let filled = 0
    while (filled < length) {
      signal.throwIfAborted()
      const { bytesRead } = await handle.read(buffer, filled, length - filled, start + filled)
      if (!bytesRead) throw new Error("Incomplete worker check output.")
      filled += bytesRead
    }
    const bytes = buffer.subarray(0, length)
    blocks.push(digest(bytes))
    const last = start + length === size
    const chunk = decoder.decode(bytes, { stream: !last })
    passingSubtests = count(chunk, last)
    if (!excerpt) {
      const window = overlap + chunk
      const row = failedTapRow.exec(window)
      if (row && (last || window.length - row.index >= excerptLength))
        excerpt = window.slice(row.index, row.index + excerptLength)
      // A row or its details can cross a block boundary. The prefix prevents
      // a span cut from the middle of a long line from looking like a TAP row.
      overlap = "…" + window.slice(-2 * excerptLength)
    }
  }
  const after = await handle.stat({ bigint: true })
  if (after.ctimeNs !== stat.ctimeNs || after.size !== stat.size) throw new Error("Worker check output changed.")
  return { version: fileVersion(stat), blocks, excerpt, passingSubtests }
}

function validateOutput(row: WorkerCheckReceipt, stat: BigIntStats) {
  const current = fileVersion(stat)
  if (current.dev !== row[checkOutputSeal].version.dev || current.ino !== row[checkOutputSeal].version.ino || current.ctime !== row[checkOutputSeal].version.ctime ||
      stat.size !== BigInt(row.outputBytes)) throw new Error("Worker check output changed.")
}

// The storage identity comes from the writer's descriptor after the child closes.
// Revalidate the opened object on both sides of the positional read.
export function workerCheckPages(session: string, scope: string, receipts: WorkerCheckReceipt[]) {
  const available = new Map(receipts.filter(row => row.scope === scope).map(row => [row.receipt, row]))
  const next = new Map<string, number | null>()
  return {
    checks: [...available.values()].map(checkDescription),
    async read(request: unknown, signal: AbortSignal, authorize: (row: WorkerCheckReceipt, offset: number) => Promise<void>) {
      signal.throwIfAborted()
      if (!request || typeof request !== "object" || Object.keys(request).length !== 2 ||
          !("receipt" in request) || typeof request.receipt !== "string" ||
          !("byteOffset" in request) || typeof request.byteOffset !== "number" || !Number.isSafeInteger(request.byteOffset))
        throw new Error("Invalid worker check page.")
      const row = available.get(request.receipt)
      const offset = request.byteOffset
      if (!row) throw new Error("Unknown worker check receipt at this checkpoint.")
      if (offset !== (next.has(row.receipt) ? next.get(row.receipt) : 0))
        throw new RepeatedCheckPage("Worker check page made no progress. Use the advertised next byte offset.")
      const root = outputRoot(session, row.outputPath)
      if (!root) throw new Error("Invalid worker check receipt.")
      await authorize(row, offset)
      signal.throwIfAborted()
      const page = await Effect.runPromise(Effect.gen(function* () {
        const info = yield* KiloReadObject.file(row.outputPath)
        if (info.target !== row.outputPath) throw new Error("Worker check output moved.")
        return yield* KiloReadObject.use(info, bound => Effect.promise(async () => {
          validateOutput(row, bound.stat)
          const endOffset = Math.min(offset + 2048, row.outputBytes)
          const start = offset - offset % blockSize
          const chunks = []
          for (let at = start; at < endOffset; at += blockSize) {
            const block = await bound.page(at, Math.min(blockSize, row.outputBytes - at), signal)
            if (digest(block) !== row[checkOutputSeal].blocks[at / blockSize]) throw new Error("Worker check output changed.")
            chunks.push(block)
          }
          const bytes = Buffer.concat(chunks).subarray(offset - start, endOffset - start)
          validateOutput(row, await bound.handle.stat({ bigint: true }))
          signal.throwIfAborted()
          const more = offset + bytes.length < row.outputBytes
          // Streaming decode withholds a partial final scalar. Resume at its first byte.
          let content: { text: string } | { base64: string }
          try {
            content = { text: new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes, { stream: more }) }
          } catch {
            content = { base64: bytes.toString("base64") }
          }
          const end = offset + ("text" in content ? Buffer.byteLength(content.text) : bytes.length)
          if (end === offset && end < row.outputBytes) throw new Error("Incomplete worker check page.")
          return { ...checkDescription(row), byteOffset: offset, endByteOffset: end,
            nextByteOffset: end < row.outputBytes ? end : null, ...content }
        }), root)
      }), { signal })
      signal.throwIfAborted()
      next.set(row.receipt, page.nextByteOffset)
      return page
    },
  }
}
