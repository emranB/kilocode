// Pin each NTFS ancestor without write/delete sharing. Approvals and reads
// retain their original file handles across the entire operation.
import { dlopen } from "bun:ffi"
import { open } from "node:fs/promises"
import path from "node:path"
import type { ReadHandle, Removal } from "./filesystem"

const kernel = dlopen("kernel32.dll", {
  CreateFileW: { args: ["ptr", "u32", "u32", "ptr", "u32", "u32", "ptr"], returns: "u64" },
  CreateFileTransactedW: {
    args: ["ptr", "u32", "u32", "ptr", "u32", "u32", "ptr", "u64", "ptr", "ptr"],
    returns: "u64",
  },
  CreateDirectoryW: { args: ["ptr", "ptr"], returns: "i32" },
  GetFileSizeEx: { args: ["u64", "ptr"], returns: "i32" },
  SetFilePointerEx: { args: ["u64", "i64", "ptr", "u32"], returns: "i32" },
  ReadFile: { args: ["u64", "ptr", "u32", "ptr", "ptr"], returns: "i32" },
  WriteFile: { args: ["u64", "ptr", "u32", "ptr", "ptr"], returns: "i32" },
  SetEndOfFile: { args: ["u64"], returns: "i32" },
  GetFileAttributesW: { args: ["ptr"], returns: "u32" },
  GetDriveTypeW: { args: ["ptr"], returns: "u32" },
  GetVolumeInformationByHandleW: { args: ["u64", "ptr", "u32", "ptr", "ptr", "ptr", "ptr", "u32"], returns: "i32" },
  GetFinalPathNameByHandleW: { args: ["u64", "ptr", "u32", "u32"], returns: "u32" },
  GetFileInformationByHandle: { args: ["u64", "ptr"], returns: "i32" },
  GetFileInformationByHandleEx: { args: ["u64", "u32", "ptr", "u32"], returns: "i32" },
  SetFileInformationByHandle: { args: ["u64", "u32", "ptr", "u32"], returns: "i32" },
  CloseHandle: { args: ["u64"], returns: "i32" },
  GetLastError: { args: [], returns: "u32" },
}).symbols
const wide = (value: string) => Buffer.from(value + "\0", "utf16le")
const failure = (action: string) => new Error(`${action} failed (Windows error ${kernel.GetLastError()})`)
const namespaced = (name: string) => path.win32.toNamespacedPath(name)
const invalid = 0xffffffffffffffffn

// FILE_FULL_DIR_INFO enumeration on the pinned directory. A reparse point
// is never a candidate, even when its attributes also include DIRECTORY.
function* children(handle: bigint) {
  const buf = Buffer.alloc(65536)
  let kind = 15 // FileFullDirectoryRestartInfo
  while (kernel.GetFileInformationByHandleEx(handle, kind, buf, buf.length)) {
    kind = 14 // FileFullDirectoryInfo continues this enumeration
    let offset = 0
    for (;;) {
      const next = buf.readUInt32LE(offset)
      const attrs = buf.readUInt32LE(offset + 56)
      const size = buf.readUInt32LE(offset + 60)
      const end = offset + 68 + size
      if (size % 2 || end > buf.length || (next && (offset + next < end || offset + next >= buf.length)))
        throw new Error("Invalid Windows directory information")
      const name = buf.toString("utf16le", offset + 68, end)
      if (name !== "." && name !== "..")
        yield {
          name,
          isDirectory: () => !(attrs & 0x440) && Boolean(attrs & 0x10),
          isFile: () => !(attrs & 0x450),
        }
      if (!next) break
      offset += next
    }
  }
  if (kernel.GetLastError() !== 18) throw failure("Enumerating the workspace directory")
}

function chain(target: string, op?: Removal | "inspect" | "read" | "edit", transaction?: bigint) {
  const drive = path.parse(target).root
  if (!/^[a-z]:\\$/i.test(drive) || kernel.GetDriveTypeW(wide(drive)) !== 3)
    throw new Error("A local fixed Windows drive is required")
  const handles: { handle: bigint; name: string; file: boolean | undefined }[] = []
  function release() {
    const item = handles.pop()
    if (item && !kernel.CloseHandle(item.handle)) throw failure("CloseHandle")
  }
  function close() {
    while (handles.length) release()
  }
  function verify(item: (typeof handles)[number]) {
    const info = Buffer.alloc(52) // BY_HANDLE_FILE_INFORMATION
    if (!kernel.GetFileInformationByHandle(item.handle, info)) throw failure("Inspecting the workspace target")
    const attrs = info.readUInt32LE(0)
    const file = !(attrs & 0x10)
    if (
      attrs & (0x400 | 0x40) ||
      (item.file !== undefined && file !== item.file) ||
      (file && info.readUInt32LE(40) !== 1)
    )
      throw new Error("Reparse points, devices, hard links and mismatched workspace target types are unsupported")
    const buf = Buffer.alloc(65536)
    const size = kernel.GetFinalPathNameByHandleW(item.handle, buf, buf.length / 2, 0)
    if (!size || size >= buf.length / 2) throw failure("Resolving the workspace handle")
    if (buf.toString("utf16le", 0, size * 2) !== namespaced(item.name))
      throw new Error("The Windows workspace path is aliased or changed")
  }
  function pin(name: string) {
    const leaf = Boolean(op && name === target)
    const list = name === target && (!op || op === "rmdir")
    const deleting = leaf && (op === "unlink" || op === "rmdir")
    // Metadata-only opens do not participate in Windows sharing checks. Pin
    // directories with TRAVERSE and readable leaves with READ_DATA.
    const access = 0x80 | (deleting ? 0x10000 : 0) | (list || (leaf && op === "read") ? 1 : 0) | (!leaf ? 0x20 : 0)
    const filename = wide(namespaced(name))
    const flags = 0x02000000 | 0x00200000 // BACKUP_SEMANTICS | OPEN_REPARSE_POINT
    const handle =
      leaf && op === "edit" && transaction !== undefined
        ? kernel.CreateFileTransactedW(filename, 0xc0000000, 1, null, 3, flags, null, transaction, null, null)
        : kernel.CreateFileW(filename, access, 1, null, 3, flags, null)
    if (handle === invalid) throw failure("Opening " + name)
    const item = { handle, name, file: leaf && op === "inspect" ? undefined : leaf && op !== "rmdir" }
    handles.push(item)
    verify(item)
    return handle
  }
  try {
    let name = drive
    const volume = pin(drive)
    const fs = Buffer.alloc(64)
    if (!kernel.GetVolumeInformationByHandleW(volume, null, 0, null, null, null, fs, fs.length / 2))
      throw failure("Identifying the workspace volume")
    if (fs.toString("utf16le").split("\0", 1).at(0) !== "NTFS") throw new Error("Local NTFS is required")
    for (const part of target.slice(drive.length).split("\\").filter(Boolean)) {
      name = path.join(name, part)
      pin(name)
    }
    return {
      get handle() {
        return handles.at(-1)!.handle
      },
      verify: () => handles.forEach(verify),
      release,
      close,
    }
  } catch (err) {
    close()
    throw err
  }
}

export function readable(target: string) {
  chain(target, "inspect").close()
}

export async function openReadable(target: string): Promise<ReadHandle> {
  const bound = chain(target, "read")
  let file
  try {
    file = await open(target, "r")
    bound.verify()
  } catch (error) {
    await file?.close()
    bound.close()
    throw error
  }
  const handle = file
  async function close() {
    try {
      await handle.close()
    } finally {
      bound.close()
    }
  }
  return {
    fd: handle.fd,
    stat: handle.stat.bind(handle),
    read: handle.read.bind(handle),
    readFile: handle.readFile.bind(handle),
    close,
    [Symbol.asyncDispose]: close,
  }
}

// An NTFS transaction makes content and length visible together while retaining
// the authorized file's identity, ACL and alternate streams. Closing an
// uncommitted transaction rolls back all of its writes.
const transactions = () =>
  dlopen("KtmW32.dll", {
    CreateTransaction: { args: ["ptr", "ptr", "u32", "u32", "u32", "u32", "ptr"], returns: "u64" },
    CommitTransaction: { args: ["u64"], returns: "i32" },
  })
let ktm: ReturnType<typeof transactions> | undefined

function transfer(handle: bigint, data: Buffer, write: boolean) {
  if (!kernel.SetFilePointerEx(handle, 0n, null, 0)) throw failure("Seeking the bound file")
  const count = new Uint32Array(1)
  for (let offset = 0; offset < data.length; ) {
    const chunk = data.subarray(offset, offset + 1024 * 1024)
    const ok = (write ? kernel.WriteFile : kernel.ReadFile)(handle, chunk, chunk.length, count, null)
    if (!ok || !count[0]) throw failure(write ? "Writing the bound file" : "Reading the bound file")
    offset += count[0]
  }
}

export function bindWrite(target: string, operation: "write" | "create" | "mkdir") {
  const pinned = chain(path.dirname(target))
  const name = wide(namespaced(target))
  try {
    if (kernel.GetFileAttributesW(name) !== 0xffffffff) {
      if (operation !== "write") throw new Error("The workspace target already exists")
      const edit = bindEdit(target)
      pinned.close()
      return { ...edit, operation }
    }
    if (kernel.GetLastError() !== 2) throw failure("Inspecting the workspace target")
  } catch (error) {
    pinned.close()
    throw error
  }
  let ended = false
  return {
    target,
    operation,
    exists: false,
    async read() {
      if (ended) throw new Error("The creation grant has ended")
      pinned.verify()
      return Buffer.alloc(0)
    },
    async commit(data?: Buffer) {
      if (ended) throw new Error("The creation grant has ended")
      ended = true
      pinned.verify()
      if (operation === "mkdir") {
        if (data) throw new Error("Directory creation does not accept file content")
        if (!kernel.CreateDirectoryW(name, null)) throw failure("Creating the workspace directory")
        return
      }
      if (!data) throw new Error("File content is required")
      const api = (ktm ??= transactions()).symbols
      const tx = api.CreateTransaction(null, null, 0, 0, 0, 0, null)
      if (tx === invalid) throw failure("Opening the NTFS transaction")
      try {
        // CREATE_NEW leaves a competing entry untouched, even if it appeared
        // while the user was deciding whether to approve the operation.
        const handle = kernel.CreateFileTransactedW(name, 0x40000000, 0, null, 1, 0x00200000, null, tx, null, null)
        if (handle === invalid) throw failure("Creating the workspace file")
        try {
          transfer(handle, data, true)
        } finally {
          kernel.CloseHandle(handle)
        }
        if (!api.CommitTransaction(tx)) throw failure("Committing the new file")
      } finally {
        kernel.CloseHandle(tx)
      }
    },
    async [Symbol.asyncDispose]() {
      ended = true
      pinned.close()
    },
  }
}

export function bindEdit(target: string) {
  const api = (ktm ??= transactions()).symbols
  const tx = api.CreateTransaction(null, null, 0, 0, 0, 0, null)
  if (tx === invalid) throw failure("Opening the NTFS transaction")
  let bound
  try {
    bound = chain(target, "edit", tx)
  } catch (error) {
    kernel.CloseHandle(tx)
    throw error
  }
  const pinned = bound
  let used = false
  let closed = false
  return {
    target,
    operation: "edit" as const,
    exists: true,
    async read() {
      if (used) throw new Error("The edit grant has ended")
      pinned.verify()
      const size = new BigInt64Array(1)
      if (!kernel.GetFileSizeEx(pinned.handle, size)) throw failure("Reading the bound file size")
      if (size[0] < 0n || size[0] > 0x7fffffffn) throw new Error("File exceeds the supported edit size")
      const bytes = Buffer.alloc(Number(size[0]))
      transfer(pinned.handle, bytes, false)
      return bytes
    },
    async commit(data?: Buffer) {
      if (used || !data) throw new Error("Invalid edit grant")
      used = true
      pinned.verify()
      transfer(pinned.handle, data, true)
      if (!kernel.SetEndOfFile(pinned.handle)) throw failure("Setting the bound file length")
      pinned.verify()
      if (!api.CommitTransaction(tx)) throw failure("Committing the bound edit")
    },
    async [Symbol.asyncDispose]() {
      if (closed) return
      closed = true
      used = true
      try {
        pinned.close()
      } finally {
        kernel.CloseHandle(tx)
      }
    },
  }
}

export function entries(root: string, name: string) {
  const target = path.join(root, name)
  const dir = chain(target)
  try {
    return Array.from(children(dir.handle))
  } finally {
    dir.close()
  }
}

export async function bind(root: string, operation: Removal, name: string) {
  const target = path.join(root, name)
  const bound = chain(target, operation)
  let used = false
  try {
    if (operation === "rmdir" && !children(bound.handle).next().done) throw new Error("Directory is not empty")
    return {
      target,
      operation,
      exists: true,
      async read(): Promise<Buffer> {
        throw new Error("A removal grant does not allow reading file contents")
      },
      async commit(data?: Buffer) {
        if (used || data) throw new Error("Invalid removal grant")
        used = true
        bound.verify()
        // FileDispositionInfoEx, DELETE | POSIX_SEMANTICS. NTFS also enforces
        // directory emptiness here, including additions during approval.
        if (!kernel.SetFileInformationByHandle(bound.handle, 21, new Uint32Array([3]), 4))
          throw failure("Removing " + target)
        bound.release()
        bound.verify()
        if (kernel.GetFileAttributesW(wide(namespaced(target))) !== 0xffffffff || kernel.GetLastError() !== 2)
          throw new Error("Could not verify removal of " + target)
      },
      async [Symbol.asyncDispose]() {
        used = true
        bound.close()
      },
    }
  } catch (err) {
    bound.close()
    throw err
  }
}
