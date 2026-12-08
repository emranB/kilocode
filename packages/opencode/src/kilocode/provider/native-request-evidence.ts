import { AsyncLocalStorage } from "node:async_hooks"
import { randomUUID } from "node:crypto"
import { constants } from "node:fs"
import { open, rename, unlink, type FileHandle } from "node:fs/promises"
import path from "node:path"
import { Global } from "@opencode-ai/core/global"

export const nativeRequestSession = new AsyncLocalStorage<string>()

// An operator opts in by creating a private per-session directory in the
// backend state volume. The workspace and provider request cannot choose it.
async function privateDirectory(file: string): Promise<FileHandle | undefined> {
  let dir: FileHandle
  try {
    dir = await open(file, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW)
  } catch (error) {
    if (["ENOENT", "ENOTDIR", "ELOOP"].includes((error as NodeJS.ErrnoException).code ?? "")) return
    throw error
  }
  const stat = await dir.stat()
  if (stat.uid === process.getuid?.() && !(stat.mode & 0o077)) return dir
  await dir.close()
}

export async function recordNativeRequest(session: string | undefined, body: string) {
  if (process.platform !== "linux" || !session || !/^ses_[a-zA-Z0-9]+$/.test(session)) return
  await using parent = await privateDirectory(path.join(Global.Path.state, "native-request-evidence"))
  if (!parent) return
  await using dir = await privateDirectory(`/proc/self/fd/${parent.fd}/${session}`)
  if (!dir) return
  const file = `/proc/self/fd/${dir.fd}/${Date.now()}-${randomUUID()}`
  const pending = file + ".part"
  await using handle = await open(pending, "wx", 0o600)
  try {
    await handle.writeFile(body)
    await rename(pending, file + ".json")
  } finally {
    await unlink(pending).catch((error) => {
      if (error.code !== "ENOENT") throw error
    })
  }
}
