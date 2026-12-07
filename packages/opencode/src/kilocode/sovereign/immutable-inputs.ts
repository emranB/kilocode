import { createHash } from "node:crypto"
import { createReadStream } from "node:fs"
import { realpath, stat } from "node:fs/promises"
import path from "node:path"

export type ImmutableInputs = Record<string, string>

function relativeFile(root: string, file: string) {
  const relative = path.relative(root, file)
  return relative !== "" && !path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(".." + path.sep)
}

function resolveInput(root: string, file: string) {
  if (!file || path.isAbsolute(file) || file.split(/[\\/]/).includes("..")) return
  const full = path.resolve(root, file)
  if (relativeFile(root, full)) return full
}

export async function blockedInput(root: string, inputs: ImmutableInputs, patterns: readonly string[]) {
  const requested = await Promise.all(patterns.map(async value => {
    const file = path.resolve(root, value)
    return {file, canonical: await realpath(file).catch(() => file), identity: await stat(file, {bigint: true}).catch(() => undefined)}
  }))
  for (const name of Object.keys(inputs)) {
    const file = resolveInput(root, name)
    if (!file) continue
    const canonical = await realpath(file).catch(() => file)
    const identity = await stat(file, {bigint: true}).catch(() => undefined)
    if (requested.some(item => path.relative(item.file, file) === "" || relativeFile(item.file, file) ||
        path.relative(item.canonical, canonical) === "" || relativeFile(item.canonical, canonical) ||
        (identity?.ino && identity.ino === item.identity?.ino && identity.dev === item.identity.dev))) return name
  }
}

export async function changedInput(root: string, inputs: ImmutableInputs) {
  const canonicalRoot = await realpath(root)
  for (const [name, expected] of Object.entries(inputs)) {
    const file = resolveInput(root, name)
    if (!file || !/^[a-f0-9]{64}$/i.test(expected)) return name
    try {
      const actual = await realpath(file)
      if (!relativeFile(canonicalRoot, actual) || !(await stat(actual)).isFile()) return name
      const hash = createHash("sha256")
      for await (const data of createReadStream(actual)) hash.update(data)
      if (hash.digest("hex") !== expected.toLowerCase()) return name
    } catch {
      return name
    }
  }
}
