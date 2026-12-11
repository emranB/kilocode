import { constants } from "node:fs"
import { createHash } from "node:crypto"
import { open, realpath } from "node:fs/promises"
import path from "node:path"
import type { MessageV2 } from "@/session/message-v2"
import type { Tool } from "@/tool/tool"
import { createOutput, outputRoot } from "./output"
import { captureFile, type Entry } from "./worker-checkpoint"
import { workerFile } from "./worker-scope"
import { listing, protectedName } from "./filesystem"
import { browserParserFailure } from "./check-contract"

type Checked = {
  root: string
  command: string
  receipt: string
  files: Record<string, string>
  exit: number | null
  failure: string
  loader: boolean
}
type Restore = {
  filePath: string
  source: string
  previous: Checked
  current: Checked
  identity: Entry["file"]
  parent: string[]
  replay?: { edit: string; inputs?: string; excerpt: string }
}
type Result = {
  exit: number | null
  outputPath: string
  contract?: { failure: string; page?: Parameters<typeof browserParserFailure>[0] }
}

function turnTools(messages: MessageV2.WithParts[]) {
  const user = messages.findLast((m) => m.info.role === "user")?.info.id
  return messages
    .filter((m) => m.info.role === "assistant" && m.info.parentID === user)
    .flatMap((m) => m.parts.filter((p) => p.type === "tool"))
}

export function pendingRestore(messages: MessageV2.WithParts[]): Restore | undefined {
  const part = turnTools(messages).at(-1)
  if (part?.tool === "bash" && part.state.status === "completed") return part.state.metadata?.restoreChecked
}

// Hash the small, readable check projection, including directory entries so a new
// helper or configuration file invalidates the result. The target bytes have a
// separate precondition. Incomplete inventories never establish a duplicate.
async function checkInputs(ctx: Tool.Context, tree: string, root: string, target: string, expected: string) {
  const pending = ["."]
  const rows: ([string] | [string, number, string | null])[] = []
  let bytes = 0
  let found = false
  while (pending.length) {
    const dir = pending.pop()!
    if (!ctx.filesystem?.read(path.join(root, dir))) return
    for (const entry of await listing(tree, dir)) {
      ctx.abort.throwIfAborted()
      const leaf = entry.replace(/\/$/, "")
      if (protectedName(leaf)) continue
      const name = path.join(dir, leaf)
      if (rows.length >= 128 || leaf.includes("\\") || !ctx.filesystem.read(path.join(root, name))) return
      if (entry.endsWith("/")) {
        rows.push([name])
        pending.push(name)
        continue
      }
      const { file, content } = await captureFile(tree, name, false)
      if (!file || content === null || (bytes += Buffer.byteLength(content)) > 1048576) return
      if (name === target) {
        if (file.sha !== expected) return
        found = true
      }
      rows.push([name, file.mode, name === target ? null : file.sha])
    }
  }
  if (found) return createHash("sha256").update(JSON.stringify(rows)).digest("hex")
}

type Reverted = {
  file: string
  before: string
  after: string
  inputs?: string
  edit: string
  excerpt: string
  command: string
  failure: string
  baseline: string
}

export function revertedPatches(messages: MessageV2.WithParts[], root: string, session: string): Reverted[] {
  // A new user turn (including a request to reapply) starts a new repair history.
  return turnTools(messages).flatMap(part => {
    if (part.sessionID !== session || part.tool !== "write" || part.state.status !== "completed") return []
    const meta = part.state.metadata
    const patch: Reverted | undefined = meta?.revertedPatch
    if (!patch || meta.filepath !== path.join(root, patch.file) || meta.restoredCheckedSource !== patch.before ||
        meta.committedWrite?.before !== patch.after || meta.committedWrite.after !== patch.before ||
        typeof meta.priorVerification !== "string" || !outputRoot(session, meta.priorVerification)) return []
    return [patch]
  })
}

export function revertedGuidance(patch: Reverted) {
  return `Edit ${patch.edit} changed ${patch.file} from ${patch.before} to ${patch.after}. ${patch.command} failed: ${patch.failure}. ` +
    `The approved restore put back ${patch.before}. Its earlier check reported: ${patch.baseline}. ` +
    "Earlier diff excerpt:\n" + patch.excerpt + "\n" +
    "For a different replacement on these inputs, read the current file, select a unique oldString or an observed line range, " +
    "and address the outstanding check. For a full-file write, preserve the surrounding source."
}

export async function repeatedPatch(ctx: Tool.Context, root: string, name: string, before: string, after: string) {
  const candidates = revertedPatches(ctx.messages, root, ctx.sessionID)
    .filter(p => p.inputs && p.file === name && p.before === before && p.after === after)
  if (!candidates.length) return
  const inputs = await checkInputs(ctx, root, root, name, before).catch(() => undefined)
  ctx.abort.throwIfAborted()
  if (inputs) return candidates.find(p => p.inputs === inputs)
}

export function sourceCheckpoint(ctx: Tool.Context, root: string, command: string) {
  const history = turnTools(ctx.messages)
  const plan = history.findLast(
    (p) =>
      p.tool === "background_process" &&
      p.state.status === "completed" &&
      p.state.input.action === "verify_parallel" &&
      p.state.metadata?.parallel?.directory === root,
  )
  const verdict = plan?.state.status === "completed" && plan.state.metadata?.parallel
  const projectCheck = verdict?.commands?.includes(command)
  const branchCheck = verdict?.status === "branch-failed" && Array.isArray(verdict.failures) &&
    verdict.failures.some((failure: { command?: string }) => failure?.command === command)
  if (
    !verdict ||
    (!projectCheck && !branchCheck) ||
    !Array.isArray(verdict.editableFiles) ||
    !verdict.editableFiles.length ||
    verdict.editableFiles.length > 16 ||
    ctx.filesystem?.root !== root
  )
    return
  const files: string[] = verdict.editableFiles.map((name: string) => workerFile(name))
  const previousPart = history.findLast(
    (p) =>
      p.tool === "bash" &&
      p.state.status === "completed" &&
      p.state.metadata?.checkedSource?.root === root &&
      p.state.metadata.checkedSource.command === command,
  )
  const previous: Checked | undefined =
    previousPart?.state.status === "completed" ? previousPart.state.metadata.checkedSource : undefined
  return async (fd: number, result: Result) => {
    const staged = await realpath("/proc/self/fd/" + fd)
    const contents: Record<string, string> = Object.create(null)
    const hashes: Record<string, string> = Object.create(null)
    const entries: Record<string, Entry> = Object.create(null)
    let size = 0
    for (const name of files) {
      const full = path.join(root, name)
      if (!ctx.filesystem?.read(full) || !ctx.filesystem.packageWrite?.(full)) return
      const projected = await captureFile(staged, name, false)
      const live = await captureFile(root, name, false)
      if (
        !projected.file ||
        projected.content == null ||
        projected.file.sha !== live.file?.sha ||
        (size += Buffer.byteLength(projected.content)) > 262144
      )
        return
      contents[name] = projected.content
      hashes[name] = projected.file.sha
      entries[name] = live
    }
    const artifact = await createOutput(ctx.sessionID)
    await using handle = artifact.handle
    await handle.writeFile(JSON.stringify({ contents, command, outputPath: result.outputPath }))
    const failure = result.contract?.failure ?? ""
    const loader =
      /^(?:SyntaxError|ParseError|Error \[ERR_MODULE_NOT_FOUND\]):/.test(failure) ||
      !!browserParserFailure(result.contract?.page)
    const current: Checked = {
      root,
      command,
      files: hashes,
      receipt: artifact.file,
      exit: result.exit,
      failure,
      loader,
    }
    const metadata: { checkedSource: Checked; restoreChecked?: Restore } = { checkedSource: current }
    if (
      !projectCheck ||
      !previous ||
      result.exit === 0 ||
      (!previous.failure && previous.exit !== 0) ||
      Object.keys(previous.files).length !== files.length ||
      files.some((name) => !Object.hasOwn(previous.files, name))
    )
      return metadata
    if (previous.exit !== 0 && (!loader || previous.loader !== false)) return metadata
    const changed = files.filter((name) => previous.files[name] !== hashes[name])
    if (changed.length === 1) {
      const name = changed[0]
      metadata.restoreChecked = {
        filePath: name,
        source: previous.files[name],
        previous,
        current,
        identity: entries[name].file,
        parent: entries[name].parent,
      }
      const accepted = history.slice(history.indexOf(previousPart!) + 1).findLast(part =>
        part.sessionID === ctx.sessionID && (part.tool === "edit" || part.tool === "write") &&
        part.state.status === "completed" && part.state.metadata?.filepath === path.join(root, name) &&
        part.state.metadata.committedWrite)
      const write = accepted?.state.status === "completed" ? accepted.state.metadata : undefined
      if (accepted && write && !write.restoredCheckedSource && write.committedWrite.before === previous.files[name] &&
          write.committedWrite.after === hashes[name] && typeof result.exit === "number" && result.exit !== 0 && failure) {
        metadata.restoreChecked.replay = {
          edit: accepted.id,
          inputs: await checkInputs(ctx, staged, root, name, hashes[name]).catch(() => undefined),
          excerpt: String(write.filediff?.patch ?? "").split("\n").filter(line => /^[-+](?![-+])/.test(line))
            .slice(0, 8).map(line => line.slice(0, 100)).join("\n"),
        }
      }
    }
    return metadata
  }
}

export async function restoration(ctx: Tool.Context, root: string, name: string, source: string) {
  const offer = pendingRestore(ctx.messages)
  if (
    !offer ||
    offer.filePath !== name ||
    offer.source !== source ||
    offer.current.root !== root ||
    !outputRoot(ctx.sessionID, offer.previous.receipt)
  )
    throw new Error("No matching checked source restoration for this request")
  for (const [file, sha] of Object.entries(offer.current.files)) {
    if (!ctx.filesystem?.read(path.join(root, file))) throw new Error("The checked source read grant changed")
    const current = await captureFile(root, workerFile(file), false)
    if (
      current.file?.sha !== sha ||
      (file === name &&
        (current.file?.dev !== offer.identity?.dev ||
          current.file?.ino !== offer.identity?.ino ||
          current.file?.ctime !== offer.identity?.ctime ||
          JSON.stringify(current.parent) !== JSON.stringify(offer.parent)))
    )
      throw new Error("The checked source changed since verification")
  }
  await using handle = await open(offer.previous.receipt, constants.O_RDONLY | constants.O_NOFOLLOW)
  const stat = await handle.stat()
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > 1600000) throw new Error("Invalid checked source receipt")
  const { contents } = JSON.parse(await handle.readFile("utf8"))
  const text = contents[name]
  if (typeof text !== "string" || createHash("sha256").update(text).digest("hex") !== source)
    throw new Error("The retained checked source does not match its receipt")
  const check = turnTools(ctx.messages).at(-1)!
  const ordinary = !check.state.input.instrumentation && !check.state.input.sqliteSchema
  const reverted: Reverted | undefined = ordinary && offer.replay ? {
    ...offer.replay, file: name, before: source, after: offer.current.files[name],
    command: offer.current.command, failure: offer.current.failure.slice(0, 400),
    baseline: offer.previous.exit === 0 ? "passed" : offer.previous.failure.slice(0, 400),
  } : undefined
  return { text, offer, reverted }
}
