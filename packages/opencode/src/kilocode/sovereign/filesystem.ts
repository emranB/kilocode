import type { Effect } from "effect"
import { constants, type BigIntStats } from "node:fs"
import {
  copyFile,
  mkdtemp,
  rm,
  lstat,
  mkdir,
  open,
  readFile,
  readdir,
  realpath,
  rename,
  link,
  unlink,
  type FileHandle,
} from "node:fs/promises"
import { randomUUID } from "node:crypto"
import path from "node:path"
import { tmpdir } from "node:os"

export type Removal = "rmdir" | "unlink"
export type Operation = Removal | "mkdir" | "create" | "edit" | "write"
export type ReadHandle = Pick<FileHandle, "fd" | "stat" | "read" | "readFile" | "close" | typeof Symbol.asyncDispose>

export function removal(op: Operation): op is Removal {
  return op === "rmdir" || op === "unlink"
}
export type Intent = { operation: Operation; leaf: string; parent?: string; confirm?: boolean }

export type Authority = {
  readonly editCheckpoint?: Effect.Effect<string | undefined>
  readonly root: string
  readonly intent?: Intent
  readonly scope?: { directory: string; files: string[] }
  readonly read: (file: string) => boolean
  readonly packageWrite?: (file: string) => boolean
  readonly choose: (prompt: string, choices: readonly string[], custom?: boolean) => Effect.Effect<string>
}

const token = "(?:`([^`\\r\\n]+)`|\"([^\"\\r\\n]+)\"|'([^'\\r\\n]+)'|([\\w./\\\\-]+))"
const request = new RegExp(
  "^(?:please\\s+)?(create|make|edit|update|write|delete|remove)\\s+(?:(?:a|an|the|new)\\s+)*(?:(directory|folder|file)\\s+)?" +
    "(?:(?:called|named)\\s+)?" +
    token +
    "(?:\\s+(?:in|under|inside)(?: of)?\\s+(?:(?:the|my)\\s+)?(?:(?:folder|directory)\\s+)?" +
    token +
    "(?:\\s+(?:folder|directory))?)?$",
  "i",
)

// Only a complete, standalone user instruction supplies authority. Other prose
// can produce a proposal, which needs a separate, interactive target decision.
export function intent(text: string): Intent | undefined {
  const raw = text.trim()
  // Content-bearing requests constrain a proposal but still need an explicit target decision.
  const create = new RegExp(
    "^(?:please +)?(?:use (?:the )?write tool to +)?create (?:a (?:new )?file +|file +)?" +
      token +
      "(?: in (?:this|the) workspace)? with (?:content|exactly|the text)\\b",
    "i",
  ).exec(raw)
  const edit = new RegExp(
    "^(?:please +)?(?:use (?:the )?edit tool to +)?replace [^\\n]+? with [^\\n]+? in " + token + "(?=[.!]?(?:\\s|$))",
    "i",
  ).exec(raw)
  const directed = create ?? edit
  if (directed) {
    const leaf = directed.slice(1, 5).find(Boolean)!.replace(/\.$/, "")
    return { operation: create ? "create" : "edit", leaf, confirm: true }
  }
  const instruction = /^(?:please\s+)?(?:remove|delete)\b/i.test(raw)
    ? raw
    : raw.replace(
        /(?:\s+in this workspace)?[.!]?(\s+verify it exists(?: and reply with the path(?: in backticks)?)?[.!]?)?$/i,
        "",
      )
  const match = request.exec(
    instruction.replace(
      /\s+(?:in|under|inside)\s+(?:(?:the|this|my)\s+)?(?:workspace root|session root|current (?:directory|folder|workspace)|working directory|workspace)$/i,
      " in .",
    ),
  )
  if (!match) return undefined
  const verb = match[1].toLowerCase()
  const kind = match[2]?.toLowerCase()
  const leaf = match.slice(3, 7).find(Boolean)!
  const parent = match.slice(7, 11).find(Boolean)
  const directory = kind === "directory" || kind === "folder" || (!kind && verb === "create" && /[/\\]/.test(leaf))
  if (verb === "delete" || verb === "remove") {
    if (!kind) return undefined
    return { operation: directory ? "rmdir" : "unlink", leaf, parent }
  }
  if (directory && verb !== "create" && verb !== "make") return undefined
  const operation = directory
    ? "mkdir"
    : verb === "write"
      ? "write"
      : ["edit", "update"].includes(verb)
        ? "edit"
        : "create"
  return { operation, leaf, parent, ...(!kind && ["create", "make"].includes(verb) ? { confirm: true } : {}) }
}

function components(value: string) {
  if (!value || /[\x00-\x1f<>:"|?*~]/.test(value) || /^[\\/]{2}/.test(value)) throw new Error("Invalid workspace path")
  const parts = value.replaceAll("\\", "/").split("/")
  if (parts.includes("..")) throw new Error("Parent traversal is outside the filesystem grant")
  return parts.filter((part) => part && part !== ".")
}

// Validate the spelling before normalization can erase a device prefix, ADS or alias.
export function windowsRelative(root: string, input: string) {
  const local = /^[a-z]:[\\/]/i
  if (!local.test(root) || !components(root.slice(3) || ".").length)
    throw new Error("A local Windows session workspace is required")
  for (const value of [root, input]) {
    if (!local.test(value) && /^[a-z]:|^[\\/]/i.test(value)) throw new Error("Invalid Windows workspace path")
    for (const part of components(local.test(value) ? value.slice(3) || "." : value)) {
      if (/[. ]$/.test(part) || /^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[1-9¹²³])(?:\.|$)/i.test(part))
        throw new Error("Invalid Windows workspace name")
    }
  }
  if (!local.test(input)) return components(input).join("\\")
  const base = path.win32.resolve(root)
  const target = path.win32.resolve(input)
  if (target === base) return ""
  if (!target.startsWith(base + "\\")) throw new Error("Target is outside the workspace")
  return components(target.slice(base.length + 1)).join("\\")
}

export function relative(root: string, input: string) {
  if (!path.isAbsolute(root) || root === path.parse(root).root) throw new Error("A session workspace is required")
  if (input.split(/[\\/]/).includes("..")) throw new Error("Parent traversal is outside the filesystem grant")
  if (process.platform === "win32") return windowsRelative(root, input)
  const value = path.isAbsolute(input) ? path.relative(root, input) || "." : input
  if (value.startsWith("\\") || path.isAbsolute(value)) throw new Error("Invalid workspace path")
  return components(value).join(path.sep)
}

const flags = constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW
const fd = (handle: FileHandle) => `/proc/self/fd/${handle.fd}`
const same = (a: BigIntStats, b: BigIntStats) => a.dev === b.dev && a.ino === b.ino
export function fileVersion(stat: BigIntStats) {
  return { dev: String(stat.dev), ino: String(stat.ino), ctime: String(stat.ctimeNs), mode: Number(stat.mode & 0o777n) }
}
const changed = () => new Error("The filesystem target changed. Request authorization again.")

async function mountID(handle: FileHandle) {
  const info = await readFile(`/proc/self/fdinfo/${handle.fd}`, "utf8")
  const mount = /^mnt_id:\s*(\d+)$/m.exec(info)?.[1]
  if (!mount) throw new Error("Workspace mount identity is unavailable")
  return mount
}

// O_PATH permits inspecting an entry without opening a device or consuming a FIFO.
const inspectFlags = 0o10000000 | constants.O_NOFOLLOW

// Linux descriptor-relative traversal. Every lookup after the root uses one
// component with O_NOFOLLOW. Never fall back to a string-path mutation.
export async function directory(root: string, name = ".") {
  if (process.platform !== "linux")
    throw new Error("Descriptor-confined workspace access is unavailable on this platform")
  const parts = relative(root, name)
  if (components(parts || ".").some(protectedName)) throw new Error("Protected workspace target")
  const canonical = await realpath(root)
  if (canonical !== path.resolve(root) || canonical === path.parse(canonical).root)
    throw new Error("A session workspace is required")
  let handle = await open(canonical, flags)
  try {
    const mount = await mountID(handle)
    for (const part of components(parts || ".")) {
      const next = await open(path.join(fd(handle), part), flags)
      await handle.close()
      handle = next
      if ((await mountID(handle)) !== mount) throw new Error("Nested mounts require a separate session root")
    }
    const target = path.join(canonical, parts)
    if ((await realpath(fd(handle))) !== target) throw changed()
    return {
      handle,
      target,
      mount,
      async [Symbol.asyncDispose]() {
        await handle.close()
      },
    }
  } catch (error) {
    await handle.close()
    throw error
  }
}

const protectedNames = new Set([
  ".git",
  ".kilo",
  ".kilocode",
  ".opencode",
  ".vscode",
  "node_modules",
  "kilo.json",
  "kilo.jsonc",
  "opencode.json",
  "opencode.jsonc",
])

export function protectedName(name: string) {
  const key = process.platform === "win32" ? name.toUpperCase().toLowerCase() : name
  return protectedNames.has(key) || key.startsWith(".sovereign-")
}

async function entries(root: string, name: string) {
  if (process.platform === "win32") {
    const win = await import("./windows")
    return win.entries(root, name)
  }
  await using dir = await directory(root, name)
  return await readdir(fd(dir.handle), { withFileTypes: true })
}

export async function candidates(root: string, spec: Intent) {
  const leaf = relative(root, spec.leaf)
  if (!leaf || (spec.parent && (path.isAbsolute(spec.leaf) || components(spec.leaf).length !== 1)))
    throw new Error("Specify one leaf name under the requested parent")
  const parent = spec.parent
  const lookup =
    !parent &&
    (removal(spec.operation) || spec.operation === "edit" || spec.operation === "write") &&
    !/[/\\]/.test(spec.leaf)
  if (!parent && !lookup) return [leaf]
  if (parent === "." || (parent && /[/\\]/.test(parent))) return [path.join(relative(root, parent), leaf)]
  if (parent) relative(root, parent)
  const matches: string[] = !removal(spec.operation) && parent === path.basename(root) ? [leaf] : []
  const pending = ["."]
  let visited = 0
  while (pending.length) {
    const name = pending.pop()!
    for (const entry of await entries(root, name)) {
      if (++visited > 50000) return [] // require an explicit parent when the search is incomplete
      if (protectedName(entry.name) || entry.name.includes("\\")) continue
      const child = path.join(name, entry.name)
      const match = lookup || (removal(spec.operation) && parent === path.basename(name === "." ? root : name))
      if (match && entry.name === spec.leaf && (spec.operation === "rmdir" ? entry.isDirectory() : entry.isFile()))
        matches.push(child)
      if (!entry.isDirectory()) continue
      if (!removal(spec.operation) && entry.name === parent) matches.push(path.join(child, leaf))
      pending.push(child)
    }
  }
  return !matches.length && lookup && spec.operation === "write" ? [leaf] : matches.sort()
}

async function inspect(file: string) {
  return lstat(file, { bigint: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error
    return undefined
  })
}

const writing = new Set<string>()

// POSIX unlink is name-based. Capture the entry in a private directory first,
// then compare it to the still-open inode before issuing unlink/rmdir.
async function bindRemoval(root: string, operation: Removal, name: string) {
  const parent = await directory(root, path.dirname(name))
  const leaf = path.basename(name)
  const entry = path.join(fd(parent.handle), leaf)
  const target = path.join(parent.target, leaf)
  const file = await open(entry, inspectFlags).catch(async (err) => {
    await parent.handle.close()
    throw err
  })
  const close = async () => {
    await Promise.all([file.close(), parent.handle.close()])
  }
  try {
    const before = await file.stat({ bigint: true })
    if (
      (await mountID(file)) !== parent.mount ||
      !(operation === "rmdir" ? before.isDirectory() : before.isFile() && before.nlink === 1n)
    )
      throw new Error("The target must be an empty directory or a single regular file of the requested type")
    const verify = async () => {
      const now = await inspect(entry)
      if (
        (await realpath(fd(parent.handle))) !== parent.target ||
        !now ||
        !same(before, now) ||
        before.ctimeNs !== now.ctimeNs
      )
        throw changed()
      if (operation === "rmdir" && (await readdir(fd(file))).length) throw new Error("Directory is not empty")
    }
    await verify()
    let used = false
    return {
      target,
      operation,
      exists: true,
      async read(): Promise<Buffer> {
        throw new Error("A removal grant does not allow reading file contents")
      },
      async commit(data?: Buffer) {
        if (used || data || writing.has(target)) throw changed()
        used = true
        writing.add(target)
        try {
          await verify()
          const { capture } = await import("./linux-removal")
          await capture(parent.handle, file, leaf, operation, async () => {
            if ((await realpath(fd(parent.handle))) !== parent.target) throw changed()
          })
          if (
            (await inspect(entry)) ||
            (await file.stat({ bigint: true })).nlink !== 0n ||
            (await realpath(fd(parent.handle))) !== parent.target
          )
            throw changed()
        } finally {
          writing.delete(target)
        }
      },
      [Symbol.asyncDispose]: close,
    }
  } catch (err) {
    await close()
    throw err
  }
}

export async function bind(root: string, operation: Operation, input: string) {
  const name = relative(root, input)
  if (!name || components(name).some(protectedName)) throw new Error("Protected workspace target")
  if (process.platform === "win32") {
    const win = await import("./windows")
    if (removal(operation)) return win.bind(root, operation, name)
    if (operation === "edit") return win.bindEdit(path.join(root, name))
    return win.bindWrite(path.join(root, name), operation)
  }
  if (removal(operation)) return bindRemoval(root, operation, name)
  const parent = await directory(root, path.dirname(name))
  try {
    const target = path.join(parent.target, path.basename(name))
    const entry = path.join(fd(parent.handle), path.basename(name))
    const before = await inspect(entry)
    if (before) {
      await using check = await open(entry, inspectFlags)
      if ((await mountID(check)) !== parent.mount || !same(before, await check.stat({ bigint: true }))) throw changed()
    }
    if (before && (!before.isFile() || before.nlink !== 1n || operation === "mkdir" || operation === "create"))
      throw new Error("The target exists or is not a single regular file")
    if (!before && operation === "edit") throw new Error("The edit target does not exist")
    async function verify() {
      if ((await realpath(fd(parent.handle))) !== parent.target) throw changed()
      const now = await inspect(entry)
      if (before ? !now || !same(before, now) || now.nlink !== 1n || before.ctimeNs !== now.ctimeNs : now)
        throw changed()
    }
    async function apply(data?: Buffer) {
      await verify()
      if (operation === "mkdir") {
        if (data) throw new Error("Invalid directory operation")
        await mkdir(entry)
        await using created = await open(entry, flags)
        if ((await realpath(fd(created))) !== target || (await mountID(created)) !== parent.mount) throw changed()
        return
      }
      if (!data) throw new Error("File content is required")
      const temp = path.join(fd(parent.handle), ".sovereign-" + randomUUID())
      await using file = await open(temp, "wx", 0o600)
      try {
        await file.writeFile(data)
        if (before) await file.chmod(Number(before.mode & 0o777n))
        await verify()
        if (before) {
          await rename(temp, entry)
          // Sample the installed inode through our open descriptor. A new lookup
          // could attribute someone else's same-byte replacement to this commit.
          const stats = await Promise.all([parent.handle.stat({ bigint: true }), file.stat({ bigint: true })]).catch(() => undefined)
          if (stats && stats[1].mode === before.mode) {
            const [directory, installed] = stats
            return { parent: [String(directory.dev), String(directory.ino)], before: fileVersion(before), after: fileVersion(installed) }
          }
          return
        }
        await link(temp, entry) // exclusive publication, including after an approval delay
      } finally {
        await unlink(temp).catch((error: NodeJS.ErrnoException) => {
          if (error.code !== "ENOENT") throw error
        })
      }
    }
    return {
      target,
      operation,
      exists: Boolean(before),
      async read() {
        await verify()
        if (!before) return Buffer.alloc(0)
        await using file = await open(entry, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW)
        if ((await mountID(file)) !== parent.mount || !same(before, await file.stat({ bigint: true }))) throw changed()
        return await file.readFile()
      },
      async commit(data?: Buffer) {
        if (writing.has(target)) throw changed()
        writing.add(target)
        try {
          return await apply(data)
        } finally {
          writing.delete(target)
        }
      },
      [Symbol.asyncDispose]: () => parent.handle.close(),
    }
  } catch (error) {
    await parent.handle.close()
    throw error
  }
}

export async function readable(root: string, input: string) {
  const name = relative(root, input)
  if (components(name || ".").some(protectedName)) throw new Error("Protected workspace target")
  if (process.platform === "win32") return (await import("./windows")).readable(path.join(root, name))
  if (process.platform === "linux" && input.includes("\\")) throw new Error("Use a native workspace path")
  await using parent = await directory(root, path.dirname(name))
  if (!name) return
  const file = path.join(fd(parent.handle), path.basename(name))
  const entry = await inspect(file)
  if (!entry) throw new Error("Workspace read target does not exist")
  await using check = await open(file, inspectFlags)
  if ((await mountID(check)) !== parent.mount || !same(entry, await check.stat({ bigint: true }))) throw changed()
  if (!(entry.isDirectory() || (entry.isFile() && entry.nlink === 1n)))
    throw new Error("Only workspace directories and single regular files can be read")
}

export async function listing(root: string, target: string) {
  if (process.platform === "win32") {
    const name = relative(root, target)
    if (components(name || ".").some(protectedName)) throw new Error("Protected workspace target")
    return (await import("./windows"))
      .entries(root, name)
      .map((item) => item.name + (item.isDirectory() ? "/" : ""))
      .sort()
  }
  await using dir = await directory(root, target)
  const entries = await readdir(fd(dir.handle), { withFileTypes: true })
  return entries.map((entry) => entry.name + (entry.isDirectory() ? "/" : "")).sort()
}

export async function openReadable(root: string, target: string) {
  const name = relative(root, target)
  if (process.platform === "win32") {
    if (!name || components(name).some(protectedName)) throw new Error("Protected workspace target")
    return (await import("./windows")).openReadable(path.join(root, name))
  }
  await using dir = await directory(root, path.dirname(name))
  await using entry = await open(path.join(fd(dir.handle), path.basename(name)), inspectFlags)
  const stat = await entry.stat({ bigint: true })
  if (
    !stat.isFile() ||
    stat.nlink !== 1n ||
    (await mountID(entry)) !== dir.mount ||
    (await realpath(fd(entry))) !== target
  )
    throw changed()
  return await open(fd(entry), constants.O_RDONLY | constants.O_NONBLOCK)
}

// Materialize regular files only. A live directory mount would also export
// sockets, FIFOs, nested mounts and hard links outside the session's authority.
export async function projection(
  root: Awaited<ReturnType<typeof directory>>,
  signal: AbortSignal,
  allowed: (file: string) => boolean = () => true,
) {
  const tmp = await realpath(tmpdir())
  const within = path.relative(root.target, tmp)
  if (within === "" || (!within.startsWith(".." + path.sep) && within !== ".." && !path.isAbsolute(within)))
    throw new Error("The sandbox temporary directory must be outside the workspace")
  const stage = await mkdtemp(path.join(tmp, "sovereign-process-"))
  const clean = () => rm(stage, { recursive: true, force: true })
  const pending = ["."]
  try {
    while (pending.length) {
      signal.throwIfAborted()
      const name = pending.pop()!
      await using source = await directory(root.target, name)
      if (source.mount !== root.mount || (await realpath(fd(root.handle))) !== root.target) throw changed()
      for (const entry of await readdir(fd(source.handle), { withFileTypes: true })) {
        signal.throwIfAborted()
        const child = path.join(name, entry.name)
        const target = path.join(stage, child)
        if (protectedName(entry.name) || entry.name.includes("\\") || !allowed(path.join(root.target, child))) continue
        if (entry.isDirectory()) {
          await mkdir(target)
          pending.push(child)
          continue
        }
        if (!entry.isFile()) continue
        await using file = await open(path.join(fd(source.handle), entry.name), inspectFlags)
        const stat = await file.stat({ bigint: true })
        if (!stat.isFile() || stat.nlink !== 1n || (await mountID(file)) !== root.mount) continue
        await copyFile(fd(file), target, constants.COPYFILE_FICLONE | constants.COPYFILE_EXCL)
      }
    }
    const dir = await directory(stage)
    return {
      handle: dir.handle,
      async [Symbol.asyncDispose]() {
        try {
          await dir.handle.close()
        } finally {
          await clean()
        }
      },
    }
  } catch (error) {
    await clean()
    throw error
  }
}
