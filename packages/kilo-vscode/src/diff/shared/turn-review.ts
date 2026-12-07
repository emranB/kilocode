import { createHash } from "node:crypto"
import { execFile } from "node:child_process"
import { lstat, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, relative, resolve, sep } from "node:path"
import { promisify } from "node:util"
import { formatPatch, reversePatch, structuredPatch } from "diff"

import { getReviewLines, parsed, type ReviewFile, type ReviewLine } from "./review-lines"

const exec = promisify(execFile)
const maxFileBytes = 2 * 1024 * 1024

export interface ReviewDecision {
  action: "accept" | "reject"
  file?: string
  line?: string
}

export async function readSnapshotPath(root: string, file: string) {
  if (!file || file.split("/").some((part) => !part || part === "." || part === ".." || part.toLowerCase() === ".git") ||
      /[\x00-\x1f\\:]/.test(file) || file.startsWith("/")) throw new Error("Unsupported snapshot path")
  const path = resolve(root, file)
  const parts = file.split("/")
  let current = root
  for (const part of parts) {
    current = join(current, part)
    const stat = await lstat(current).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error
      return undefined
    })
    if (!stat) return undefined
    if (stat.isSymbolicLink()) throw new Error("Cannot review changes through a symbolic link")
    if (current === path && (!stat.isFile() || stat.size > maxFileBytes)) throw new Error("File cannot be reviewed safely")
  }
  return readFile(path)
}

function snapshotMatches(content: Buffer | undefined, hash: string) {
  if (!content) return /^0+$/.test(hash)
  const algorithm = hash.length === 64 ? "sha256" : "sha1"
  return createHash(algorithm).update("blob " + content.length + "\0").update(content).digest("hex").startsWith(hash)
}

function partialText(file: ReviewFile, original: string, rejected: Set<string>) {
  const source = original.match(/[^\n]*\n|[^\n]+$/g) ?? []
  const output: string[] = []
  let cursor = 0
  for (const [index, hunk] of parsed(file).hunks.entries()) {
    const start = hunk.newLines === 0 ? hunk.newStart : hunk.newStart - 1
    if (start < cursor) throw new Error("Overlapping snapshot hunks")
    output.push(...source.slice(cursor, start))
    cursor = start
    for (const [offset, line] of hunk.lines.entries()) {
      const selected = rejected.has(index + ":" + offset)
      switch (line[0]) {
        case " ": output.push(source[cursor++]); break
        case "+": if (!selected) output.push(source[cursor]); cursor++; break
        case "-": if (selected) output.push(line.slice(1) + (hunk.lines[offset+1]?.startsWith("\\") ? "" : "\n")); break
      }
    }
  }
  output.push(...source.slice(cursor))
  return output.join("")
}

interface FileState {
  original?: Buffer
  expected?: Buffer
  decisions: Map<string, ReviewDecision["action"]>
}

export class TurnReview {
  private readonly states = new Map<string, FileState>()
  private busy = false

  constructor(private readonly dir: string, private readonly files: ReviewFile[]) {}

  decisionsFor(file: string) {
    return Object.fromEntries(this.states.get(file)?.decisions ?? [])
  }

  async decide(decision: ReviewDecision, dirty: (absolutePath: string) => boolean) {
    if (this.busy) throw new Error("A review decision is already in progress")
    this.busy = true
    try {
      const pending = await this.plan(decision, dirty)
      await this.apply(pending.map((item) => item.patch).join("\n"))
      for (const item of pending) this.states.set(item.file, item.state)
    } finally {
      this.busy = false
    }
  }

  private async plan(decision: ReviewDecision, dirty: (absolutePath: string) => boolean) {
    const root = await realpath(this.dir)
    const selected = decision.file ? this.files.filter((file) => file.file === decision.file) : this.files
    if (selected.length === 0) throw new Error("No snapshot changes match this decision")
    return Promise.all(selected.map(async (file) => {
      const units = getReviewLines(file)
      const ids = units.length ? units.map((line) => line.id) : ["file"]
      if (decision.line && (!units.length || !ids.includes(decision.line))) throw new Error("Unknown changed line")
      const prior = this.states.get(file.file)
      const decisions = new Map(prior?.decisions)
      const pending = (decision.line ? [decision.line] : ids).filter((id) => !decisions.has(id))
      if (!pending.length) return { file: file.file, patch: "", state: prior! }
      for (const id of pending) decisions.set(id, decision.action)
      if (decision.action === "accept") return { file: file.file, patch: "", state: { ...prior, decisions } }
      if (dirty(resolve(root, file.file))) throw new Error("Save or discard unsaved edits before rejecting changes")
      return this.planRejection(root, file, units, prior, decisions)
    }))
  }

  private async planRejection(root: string, file: ReviewFile, units: ReviewLine[], prior: FileState | undefined, decisions: FileState["decisions"]) {
    const current = await readSnapshotPath(root, file.file)
    const hash = /^index [0-9a-f]+\.\.([0-9a-f]+)(?: \d+)?$/m.exec(file.patch)?.[1]
    const match = prior?.original ? current?.equals(prior.expected ?? Buffer.alloc(0)) : hash && snapshotMatches(current, hash)
    if (!match) throw new Error("The working copy changed since this turn. Review it in Git before rejecting changes.")
    if (!units.length) return this.reverseFile(file, decisions)
    if (/^(old mode|new mode) /m.test(file.patch) || !current) throw new Error("Unsupported file mode")
    const original = prior?.original ?? current
    const text = original.toString("utf8")
    if (!Buffer.from(text).equals(original) || text.includes("\0")) throw new Error("Only UTF-8 text can be reviewed by line")
    const rejected = new Set([...decisions].filter(([, action]) => action === "reject").map(([id]) => id))
    const next = partialText(file, text, rejected)
    const patch = formatPatch(structuredPatch("a/" + file.file, "b/" + file.file, current.toString("utf8"), next, "", "", { context: Number.MAX_SAFE_INTEGER }))
    return { file: file.file, patch, state: { original, expected: Buffer.from(next), decisions } }
  }

  private reverseFile(file: ReviewFile, decisions: FileState["decisions"]) {
    if (file.status !== "added" && file.status !== "deleted") throw new Error("This snapshot cannot be rolled back safely")
    if (!/^((new|deleted) file mode 100(644|755))$/m.test(file.patch)) throw new Error("Unsupported file mode")
    const mode = file.patch.match(/file mode (100(?:644|755))/)?.[1]
    const operation = file.status === "added" ? "deleted" : "new"
    const name = file.file
    const reversed = reversePatch(parsed(file))
    reversed.oldFileName = file.status === "added" ? "a/" + name : "/dev/null"
    reversed.newFileName = file.status === "deleted" ? "b/" + name : "/dev/null"
    const body = formatPatch(reversed).replace(/^={3,}\n/, "")
    return {
      file: name,
      patch: "diff --git a/" + name + " b/" + name + "\n" + operation + " file mode " + mode + "\n" + body,
      state: { decisions },
    }
  }

  private async apply(patch: string) {
    if (!patch.trim()) return
    const stage = await mkdtemp(join(tmpdir(), "sovereign-review-"))
    try {
      const input = join(stage, "review.patch")
      await writeFile(input, patch, { mode: 0o600 })
      const dir = await realpath(this.dir)
      const { stdout } = await exec("git", ["rev-parse", "--show-toplevel"], { cwd: dir })
      const gitRoot = await realpath(stdout.trimEnd())
      const prefix = relative(gitRoot, dir).split(sep).join("/")
      const directory = prefix ? ["--directory=" + prefix] : []
      await exec("git", ["-c", "apply.ignoreWhitespace=no", "apply", "--whitespace=nowarn", ...directory, "--", input], {
        cwd: gitRoot,
      })
    } catch {
      throw new Error("Git could not complete the rejection. Check the working tree before retrying.")
    } finally {
      await rm(stage, { recursive: true, force: true })
    }
  }
}
