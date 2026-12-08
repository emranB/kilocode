import { createHash } from "node:crypto"
import { spawn } from "node:child_process"
import { lstat, mkdir, writeFile } from "node:fs/promises"
import path from "node:path"
import type { Writable } from "node:stream"
import { workspaceCommand } from "@kilocode/sandbox"
import { directory, openReadable } from "./filesystem"
import { packageOutput } from "./packages"

type FileIdentity = { dev: string; ino: string; ctime: string; sha: string; mode: number }
export type Entry = { file: FileIdentity | null; parent: string[]; content: string | null }
export type Checkpoint = Record<string, Entry>

export async function captureFile(root: string, relative: string, missing: boolean): Promise<Entry> {
  const full = path.join(root, relative)
  await using parent = await directory(root, path.dirname(relative))
  const info = await parent.handle.stat({ bigint: true })
  const parentKey = [String(info.dev), String(info.ino)]
  const leaf = path.join(`/proc/self/fd/${parent.handle.fd}`, path.basename(relative))
  if (
    missing &&
    !(await lstat(leaf).catch((err: NodeJS.ErrnoException) => {
      if (err.code !== "ENOENT") throw err
      return undefined
    }))
  )
    return { file: null, parent: parentKey, content: null }
  await using handle = await openReadable(root, full)
  const before = await handle.stat({ bigint: true })
  if (before.size > 1048576n) throw new Error("Worker input exceeds one MiB: " + relative)
  const data = await handle.readFile()
  const after = await handle.stat({ bigint: true })
  if (before.ctimeNs !== after.ctimeNs || data.includes(0))
    throw new Error("Changed or non-text worker input: " + relative)
  const content = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(data)
  return {
    parent: parentKey,
    content,
    file: {
      dev: String(after.dev),
      ino: String(after.ino),
      ctime: String(after.ctimeNs),
      mode: Number(after.mode & 0o777n),
      sha: createHash("sha256").update(data).digest("hex"),
    },
  }
}

export async function candidate(files: Record<string, string | null>, inputs: Checkpoint) {
  const stage = await packageOutput()
  try {
    for (const [name, content] of Object.entries(files)) {
      if (content === null) continue
      const target = path.join(stage.root, name)
      await mkdir(path.dirname(target), { recursive: true })
      await writeFile(target, content, { flag: "wx", mode: (inputs[name]?.file?.mode ?? 0) & 0o111 ? 0o700 : 0o600 })
    }
    return stage
  } catch (error) {
    await stage[Symbol.asyncDispose]()
    throw error
  }
}

export async function applyCheckpoint(
  root: string,
  fd: number,
  entries: Checkpoint,
  outputs: Record<string, string>,
  check: boolean,
  signal: AbortSignal,
) {
  signal.throwIfAborted()
  const base = Object.fromEntries(Object.entries(entries).map(([name, { parent, file }]) => [name, { parent, file }]))
  const { executable, args } = workspaceCommand({ op: "bash", command: "true" })
  const merge = path.join(path.dirname(args[1]), "worker_merge.py")
  const proc = spawn(executable, ["-I", merge, root, "--cancel-fd", ...(check ? ["--check"] : [])], {
    cwd: "/",
    env: {},
    stdio: ["pipe", "ignore", "pipe", fd, "pipe"],
  })
  const cancellation = proc.stdio[4] as Writable
  cancellation.on("error", () => {})
  const stop = () => {
    cancellation.end("stop")
  }
  signal.addEventListener("abort", stop, { once: true })
  let diagnostic = ""
  proc.stderr!.on("data", (chunk) => {
    diagnostic = (diagnostic + chunk).slice(-4000)
  })
  proc.stdin!.on("error", () => {})
  proc.stdin!.end(JSON.stringify({ base, outputs }))
  await new Promise<void>((resolve, reject) => {
    proc.once("error", reject)
    proc.once("close", (code) => (code === 0 ? resolve() : reject(new Error(diagnostic || "Worker checkpoint failed"))))
  }).finally(() => signal.removeEventListener("abort", stop))
}
