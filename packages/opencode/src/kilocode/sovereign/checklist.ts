import { createHash, randomUUID } from "node:crypto"
import { mkdir, open, readFile, rename, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { Flock } from "@opencode-ai/core/util/flock"
import { Global } from "@opencode-ai/core/global"
import { MAX_BYTES } from "@/tool/truncate"
import type { MessageV2 } from "@/session/message-v2"
import { relative, protectedName } from "./filesystem"
import { outputRoot } from "./output"
import { checkFault } from "./check-context"
import { workerCommands } from "./worker-turn"

export type Item = { title: string; files: string[]; read: string[]; check: string }
export const heading = "# Verified checklist"

export class ChecklistFormatError extends Error {}

export function parseChecklist(text: string, root: string, plan: string): Item[] {
  const source = text.split(/\r?\n/)
  const lines = source.map((line, index) => ({ text: line.trim(), number: index + 1 })).filter(line => line.text)
  let i = 0
  function invalid(expected: string) {
    const number = lines[i]?.number ?? source.length + (source.at(-1) ? 1 : 0)
    const start = Math.max(0, number - 3)
    const context = source.slice(start, number + 2).map((line, offset) =>
      (start + offset + 1) + " | " + (line.length > 240 ? line.slice(0, 240) + "…" : line))
    return new ChecklistFormatError(`Checklist line ${number}: expected ${expected}.\n${context.join("\n")}`)
  }
  if (lines[i]?.text !== heading) throw invalid(heading)
  i++
  const paths = (label: string) => {
    const line = lines[i]?.text ?? ""
    const value = line.slice(label.length)
    if (!line.startsWith(label) || !/^`[^`]+`(?:,\s*`[^`]+`)*$/.test(value))
      throw invalid(label + "`relative/path` (separate multiple paths with commas)")
    i++
    return value.split(/`\s*,\s*`/).map((s) => {
      const file = s.replace(/^`|`$/g, "")
      if (
        !file ||
        path.isAbsolute(file) ||
        relative(root, file) !== file ||
        file === relative(root, plan) ||
        file.split(path.sep).some(protectedName)
      )
        throw new Error("Invalid checklist file: " + file)
      return file
    })
  }
  const items: Item[] = []
  while (i < lines.length) {
    if (items.length >= 64) throw invalid("the end of the checklist after item 64")
    const title = /^- \[ \] (.+)$/.exec(lines[i].text)?.[1]
    if (!title) throw invalid("an unchecked item title beginning with - [ ]")
    i++
    const files = paths("Files: ")
    const read = lines[i]?.text.startsWith("Read: ") ? paths("Read: ") : []
    const check = /^Check: `([^`]+)`$/.exec(lines[i]?.text ?? "")?.[1]
    if (!check) throw invalid("Check: `command`")
    i++
    items.push({ title, files, read, check })
  }
  if (!items.length) throw invalid("an unchecked item title beginning with - [ ]")
  return items
}

export function instruction(item: Item) {
  return [
    item.title,
    "Editable files: " + JSON.stringify(item.files),
    "Additional read-only files: " + JSON.stringify(item.read),
    "Run this public check from the workspace root: " + item.check,
  ].join("\n")
}

export function resume(row?: MessageV2.WithParts) {
  const parts = row?.parts.filter((p) => p.type !== "text" || (!p.synthetic && !p.ignored))
  return parts?.length === 1 && parts[0].type === "text" && parts[0].text.trim().toLowerCase() === "continue checklist"
}

// The registered verifier also needs its pinned inputs and their ancestor directories.
export function projection(root: string, item: Item, pins?: Record<string, string>) {
  const grant = new Set([root])
  for (const file of [...item.files, ...item.read, ...Object.keys(pins ?? {})]) {
    let name = path.resolve(root, relative(root, file))
    while (!grant.has(name)) {
      grant.add(name)
      name = path.dirname(name)
    }
  }
  return grant
}

export function workerCall(args: Record<string, unknown>) {
  return args.action === "verify_parallel" && Object.keys(args).every(key => key === "action" || key === "resumeParallel") &&
    (args.resumeParallel === undefined || args.resumeParallel === true)
}

export function allowed(item: Item, tool: string, args: Record<string, unknown>, root: string) {
  if (tool === "bash")
    return (
      args.command === item.check &&
      Object.keys(args).every((k) => ["command", "workdir", "description", "timeout"].includes(k)) &&
      (args.workdir === undefined || (typeof args.workdir === "string" && path.resolve(root, args.workdir) === root))
    )
  if (!["read", "edit", "write"].includes(tool) || typeof args.filePath !== "string") return false
  const file = relative(root, args.filePath)
  return item.files.includes(file) || (tool === "read" && item.read.includes(file))
}

async function checked(
  item: Item,
  turn: string,
  session: string,
  root: string,
  row: MessageV2.WithParts,
  tree?: string,
) {
  if (
    !tree ||
    row.info.role !== "assistant" ||
    row.info.agent !== "code" ||
    row.info.parentID !== turn ||
    row.info.sessionID !== session ||
    row.info.path.cwd !== root ||
    row.info.error ||
    row.info.finish === "error" ||
    row.info.finish === "content-filter"
  )
    return
  const calls = row.parts.filter((p) => p.type === "tool")
  const part = calls[0]
  if (
    calls.length !== 1 ||
    !part.callID ||
    part.sessionID !== session ||
    part.messageID !== row.info.id ||
    part.tool !== "bash" ||
    part.state.status !== "completed" ||
    !allowed(item, part.tool, part.state.input, root)
  )
    return
  const { metadata } = part.state
  if (metadata.checks || metadata.reused || metadata.permissionDecision) return
  if (metadata.timedOut && (metadata.timedOut !== true || metadata.exit !== 124 ||
      !/^[a-f0-9]{64}$/.test(metadata.publicObservation ?? "") || !metadata.contract?.failure)) return
  const [check] = workerCommands(row)
  if (
    !check ||
    check.snapshot !== tree ||
    check.workdir !== root ||
    !check.outputPath ||
    !outputRoot(session, check.outputPath)
  )
    return
  await using handle = await open(check.outputPath, "r")
  const stat = await handle.stat()
  if (!stat.isFile() || stat.size !== check.outputBytes) return
  // A deadline has no final test result. Admit only a projected diagnostic
  // corroborated by the retained bytes of this same invocation.
  let diagnostic: string | undefined
  if (metadata.timedOut) {
    const prefix = Buffer.alloc(Math.min(MAX_BYTES, stat.size))
    const { bytesRead } = await handle.read(prefix, 0, prefix.length, 0)
    const fault = checkFault(item.check, prefix.toString("utf8", 0, bytesRead), root)
    if (!fault || fault.detail !== metadata.contract.failure ||
        ![...item.read, ...item.files].includes(fault.file) ||
        !Array.isArray(metadata.contract.sites) ||
        !metadata.contract.sites.some((s: { file: string; line: number }) => s.file === fault.file && s.line === fault.line)) return
    // Elapsed times can change the TAP bytes even when every checked site and error repeats.
    diagnostic = createHash("sha256").update(JSON.stringify(metadata.contract)).digest("hex")
  }
  const hash = createHash("sha256")
  const buffer = Buffer.alloc(65536)
  for (;;) {
    const { bytesRead } = await handle.read(buffer)
    if (!bytesRead) break
    hash.update(buffer.subarray(0, bytesRead))
  }
  return { ...check, snapshot: tree, call: part.callID, turn, sha256: hash.digest("hex"), ...(diagnostic && { diagnostic }) }
}

type Receipt = NonNullable<Awaited<ReturnType<typeof checked>>>
export type Checklist = {
  root: string
  plan: string
  sha256: string
  owner: string
  submission: string
  session: string
  turn: string
  status: "running" | "queued" | "blocked" | "completed" | "archived"
  reason?: string
  revision?: string
  items: (Item & {
    status: "planned" | "current" | "completed"
    receipt?: Receipt
    attempt?: { part: string; call: string; turn: string; exit?: number; checked?: Pick<Receipt, "snapshot" | "sha256" | "diagnostic"> }
  })[]
}

// Store authority outside the workspace and client-writable session metadata.
// SessionPrompt serializes turns. Atomic replacement keeps a stopped write recoverable.
function location(session: string) {
  return path.join(Global.Path.data, "plan-checklists", createHash("sha256").update(session).digest("hex") + ".json")
}

export async function load(session: string): Promise<Checklist | undefined> {
  try {
    const state: Checklist = JSON.parse(await readFile(location(session), "utf8"))
    if (state.session !== session) throw new Error("Checklist session mismatch")
    return state
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
  }
}

export async function save(state: Checklist, replace = false) {
  const file = location(state.session)
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 })
  await Flock.withLock("checklist:" + state.session, async () => {
    if (!replace && (await load(state.session))?.revision !== state.revision)
      throw new Error("The approved checklist changed in another turn")
    const revision = randomUUID()
    const temp = file + "." + revision
    try {
      await writeFile(temp, JSON.stringify({ ...state, revision }), { flag: "wx", mode: 0o600 })
      await rename(temp, file)
      state.revision = revision
    } finally {
      await rm(temp, { force: true })
    }
  })
}

// A published command can depend on any project input. Re-open its item when
// the tree changes, preserving the old receipt as historical evidence.
export function revalidate(state: Checklist, tree: string | undefined) {
  for (const item of state.items)
    if (item.status === "completed" && (!tree || item.receipt?.snapshot !== tree)) item.status = "planned"
  const current = state.items.find((item) => item.status !== "completed")
  for (const item of state.items) {
    if (item.status !== "completed") item.status = item === current ? "current" : "planned"
  }
  return current
}

export async function verify(state: Checklist, row: MessageV2.WithParts, tree: string | undefined) {
  const item = state.items.find((item) => item.status === "current")
  if (!item || state.status !== "running") return
  const call = row.parts.findLast((p) => p.type === "tool" && p.tool === "bash")
  if (
    call?.type === "tool" &&
    row.info.role === "assistant" &&
    row.info.parentID === state.turn &&
    row.info.sessionID === state.session &&
    row.info.path.cwd === state.root &&
    call.messageID === row.info.id &&
    call.sessionID === state.session &&
    allowed(item, call.tool, call.state.input, state.root)
  )
    item.attempt = {
      part: call.id,
      call: call.callID,
      turn: state.turn,
      exit:
        call.state.status === "completed" && Number.isSafeInteger(call.state.metadata.exit)
          ? Number(call.state.metadata.exit)
          : undefined,
    }
  const receipt = await checked(item, state.turn, state.session, state.root, row, tree)
  if (!receipt) return
  if (receipt.exit !== 0) {
    if (item.attempt) item.attempt.checked = { snapshot: receipt.snapshot, sha256: receipt.sha256,
      ...(receipt.diagnostic && { diagnostic: receipt.diagnostic }) }
    return
  }
  item.receipt = receipt
  item.status = "completed"
  const next = revalidate(state, receipt.snapshot)
  state.status = next ? "queued" : "completed"
  return (
    "Verified item " +
    (state.items.indexOf(item) + 1) +
    " with receipt " +
    receipt.partID +
    " at " +
    receipt.snapshot +
    "." +
    (next
      ? " Item " + (state.items.indexOf(next) + 1) + " is queued. Send “Continue checklist” to run it."
      : " Checklist complete.")
  )
}
