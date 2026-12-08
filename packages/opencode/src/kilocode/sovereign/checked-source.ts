import { constants } from "node:fs"
import { createHash } from "node:crypto"
import { open, realpath } from "node:fs/promises"
import path from "node:path"
import type { MessageV2 } from "@/session/message-v2"
import type { Tool } from "@/tool/tool"
import { createOutput, outputRoot } from "./output"
import { captureFile, type Entry } from "./worker-checkpoint"
import { workerFile } from "./worker-scope"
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
  if (
    !verdict ||
    !verdict.commands?.includes(command) ||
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
  return { text, offer }
}
