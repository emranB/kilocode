import { createHash } from "node:crypto"
import type { FileHandle } from "node:fs/promises"
import type { BigIntStats } from "node:fs"
import { Effect } from "effect"
import { KiloReadObject } from "../tool/read-object"
import { fileVersion } from "./filesystem"
import { outputRoot } from "./output"

export class RepeatedCheckPage extends Error {}

export const checkOutputSeal = Symbol("worker check output seal")

type RunnerTest = { line: number; column: number; name: string; passed: boolean }
type OutputSeal = Awaited<ReturnType<typeof sealCheckOutput>> & { runnerTests?: RunnerTest[] }

// Execute only in the disposable verifier projection. The coordinator never imports
// workspace code. Node runs the registered file in a child and delivers console
// output as stdout/stderr events, separate from registration locations and verdicts.
export const runnerProbe = `
const { run } = require("node:test")
const { resolve } = require("node:path")
const file = resolve(process.argv[2])
const tests = []
let complete = false
let eligible = true
const stream = run({ files: [file], isolation: "process" })
stream.on("data", ({ type, data }) => {
  if (type === "test:summary" && !data.file)
    complete = !data.success && data.counts.tests === tests.length && data.counts.failed > 0
  if (type !== "test:pass" && type !== "test:fail") return
  if (tests.length >= 128 || data.file !== file || data.nesting !== 0 ||
      data.details?.type !== "test" || data.skip !== undefined || data.todo !== undefined ||
      typeof data.name !== "string" || data.name.length > 140) {
    eligible = false
    return
  }
  tests.push({ line: data.line, column: data.column, name: data.name, passed: type === "test:pass" })
})
stream.on("end", () => {
  if (eligible && complete) process.stdout.write(JSON.stringify(tests))
})
`

export function confirmedRunnerTests(output: string, labels: Map<string, boolean | null>): RunnerTest[] | undefined {
  let rows: unknown
  try { rows = JSON.parse(output) } catch { return }
  if (!Array.isArray(rows) || rows.length !== labels.size || rows.length < 2 || rows.length > 128) return
  const names = new Set<string>()
  const sites = new Set<string>()
  for (const row of rows) {
    if (!row || !Number.isSafeInteger(row.line) || row.line < 1 || !Number.isSafeInteger(row.column) || row.column < 1 ||
        typeof row.passed !== "boolean" || labels.get(row.name) !== row.passed) return
    names.add(row.name)
    sites.add(row.line + ":" + row.column)
  }
  if (names.size === rows.length && sites.size === rows.length) return rows
}

// Kept only in the scoped in-memory receipt, including its explicit continuation.
const delivered = Symbol("authorized complete check output")
type OutputPage = { text: string } | { base64: string }

export type WorkerCheckReceipt = {
  [delivered]?: { session: string; scope: string; candidate: string; content: OutputPage }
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
  [checkOutputSeal]: OutputSeal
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

// A named TAP result can warn that a proposed edit lost an earlier pass.
// Repeated or conflicting labels cannot identify the same subtest across runs.
export function reportedSubtests(output: string, labels = new Map<string, boolean | null>()) {
  for (const match of output.matchAll(/^(not )?ok \d{1,16} - (.{1,140})\r?$/gm)) {
    const name = match[2]
    if (!/\s#\s*(?:skip|todo)\b/i.test(name))
      labels.set(name, labels.has(name) ? null : !match[1])
  }
  return labels
}

// ctime may have coarser resolution than two consecutive same-length writes.
// Capture block digests once, while the verifier still owns the output descriptor.
export async function sealCheckOutput(handle: FileHandle, stat: BigIntStats, signal: AbortSignal) {
  const blocks: string[] = []
  const buffer = Buffer.alloc(blockSize)
  const size = Number(stat.size)
  const decoder = new TextDecoder()
  const subtests = new Map<string, boolean | null>()
  let partial = ""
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
    const lines = partial + chunk
    const end = last ? lines.length : lines.lastIndexOf("\n") + 1
    reportedSubtests(lines.slice(0, end), subtests)
    // A result row is at most 167 code units. Discard the rest of a long
    // unfinished diagnostic without mistaking the next block for a new row.
    partial = lines.length - end > 167 ? "…" : lines.slice(end)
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
  return { version: fileVersion(stat), blocks, excerpt, subtests }
}

function validateOutput(row: WorkerCheckReceipt, stat: BigIntStats) {
  const current = fileVersion(stat)
  if (current.dev !== row[checkOutputSeal].version.dev || current.ino !== row[checkOutputSeal].version.ino || current.ctime !== row[checkOutputSeal].version.ctime ||
      stat.size !== BigInt(row.outputBytes)) throw new Error("Worker check output changed.")
}

// The storage identity comes from the writer's descriptor after the child closes.
// Revalidate the opened object on both sides of the positional read.
export function workerCheckPages(session: string, scope: string, receipts: WorkerCheckReceipt[], candidate?: string) {
  const available = new Map(receipts.filter(row => row.scope === scope).map(row => [row.receipt, row]))
  const next = new Map<string, number | null>()
  return {
    checks: [...available.values()].map(row => {
      const prior = row[delivered]
      if (prior && prior.session === session && prior.scope === scope && prior.candidate === candidate)
        return { ...checkDescription(row), completeOutput: prior.content }
      delete row[delivered]
      return checkDescription(row)
    }),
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
          let content: OutputPage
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
      if (candidate && offset === 0 && page.nextByteOffset === null)
        row[delivered] = { session, scope, candidate, content: "text" in page ? { text: page.text } : { base64: page.base64 } }
      next.set(row.receipt, page.nextByteOffset)
      return page
    },
  }
}
