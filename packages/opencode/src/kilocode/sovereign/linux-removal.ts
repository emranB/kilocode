import { dlopen } from "bun:ffi"
import { constants } from "node:fs"
import { lstat, mkdtemp, open, rmdir, unlink, type FileHandle } from "node:fs/promises"
import path from "node:path"
import type { Removal } from "./filesystem"

// Never overwrite a concurrent replacement, including when putting a stale entry back.
const libc = dlopen("libc.so.6", {
  renameat2: { args: ["i32", "ptr", "i32", "ptr", "u32"], returns: "i32" },
})
function move(from: FileHandle, source: string, to: FileHandle, dest: string) {
  return libc.symbols.renameat2(from.fd, Buffer.from(source + "\0"), to.fd, Buffer.from(dest + "\0"), 1) === 0
}

export async function capture(
  parent: FileHandle,
  file: FileHandle,
  leaf: string,
  op: Removal,
  verify: () => Promise<void>,
) {
  const stage = await mkdtemp(`/proc/self/fd/${parent.fd}/.sovereign-`)
  try {
    await using dir = await open(stage, constants.O_DIRECTORY | constants.O_NOFOLLOW)
    const entry = path.join(`/proc/self/fd/${dir.fd}`, leaf)
    const before = await file.stat({ bigint: true })
    await verify()
    if (!move(parent, leaf, dir, leaf)) throw new Error("Could not bind the directory entry for removal")
    try {
      const now = await lstat(entry, { bigint: true })
      if (
        now.ino !== before.ino ||
        now.dev !== before.dev ||
        (op === "unlink" && (now.nlink !== 1n || now.mtimeNs !== before.mtimeNs))
      )
        throw new Error("The filesystem target changed")
      await verify()
      if (op === "rmdir") await rmdir(entry)
      else await unlink(entry)
    } catch (err) {
      if (!move(dir, leaf, parent, leaf))
        throw new Error(`The original name is occupied. The preserved entry is in ${path.basename(stage)}/${leaf}`, {
          cause: err,
        })
      throw err
    }
  } finally {
    // ENOTEMPTY means rollback preserved an entry for recovery.
    await rmdir(stage).catch((err: NodeJS.ErrnoException) => {
      if (err.code !== "ENOTEMPTY") throw err
    })
  }
}
