import { createHash } from "node:crypto"
import { lstat, mkdir, mkdtemp, open, readdir, readFile, rm, stat } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { assertWrite, current, normalizeDestinations } from "@kilocode/sandbox"
import { Effect } from "effect"
import { scopedEditAllowed } from "@/kilocode/session/mode-continuity"
import type { Authority } from "./filesystem"
import { protectedName, relative } from "./filesystem"
import { ConfigProtection } from "@/kilocode/permission/config-paths"
import { blockedInput, type ImmutableInputs } from "./immutable-inputs"

export type PackageRequest =
  | { op: "package"; action: "install" | "ci" | "build" }
  | { op: "package"; action: "create"; name: string; version: string; args: string[] }

export function packageCommand(text: string, workdir: string) {
  const change = /^cd\s+(?:"([^"$`]+)"|'([^']+)'|([\w./-]+))\s*&&\s*(.+)$/s.exec(text.trim())
  const raw = change?.[4] ?? text.trim()
  if (!/^npm\s+(?:create|init|ci|install|(?:--prefix\s+\S+\s+)?run\s+build)(?:\s|$)/.test(raw)) return
  if (!/^[\w./@=+~^\s-]+$/.test(raw) || /[\r\n]/.test(raw))
    throw new Error(
      "Submit one npm operation per call. Set workdir to the project directory and run the initializer and installation separately.",
    )
  let cwd = change ? path.resolve(workdir, change[1] ?? change[2] ?? change[3]) : workdir
  const tokens = raw.split(/\s+/).slice(1)
  if (tokens[0] === "--prefix") {
    cwd = path.resolve(cwd, tokens[1])
    tokens.splice(0, 2)
  }
  let request: PackageRequest
  if ((tokens[0] === "install" || tokens[0] === "ci") && tokens.length === 1)
    request = { op: "package", action: tokens[0] }
  else if (tokens.join(" ") === "run build") request = { op: "package", action: "build" }
  else if (
    (tokens[0] === "create" || tokens[0] === "init") &&
    tokens[2] === "." &&
    (tokens.length === 3 || tokens[3] === "--")
  ) {
    const spec = /^((?:@[\w.-]+\/)?[\w.-]+)(?:@([\w.^~+-]+))?$/.exec(tokens[1])
    if (!spec) throw new Error("Use a named public registry initializer")
    request = { op: "package", action: "create", name: spec[1], version: spec[2] ?? "latest", args: tokens.slice(4) }
  } else
    throw new Error(
      "Unsupported confined npm command. Use a single npm create <name> . -- <arguments>, npm install, npm ci, or npm run build.",
    )
  return { cwd, command: ["npm", ...tokens].join(" "), request }
}

export function initializerRetry(task: string, root: string, attempted: NonNullable<ReturnType<typeof packageCommand>>) {
  if (attempted.request.action !== "create") return
  const choices = new Map<string, { command: string; workdir: string }>()
  // Only quote an initializer that the user explicitly paired with its directory.
  const location = /(?:^|[.!?\n]\s*)(?:from|in)\s+(?:`([^`\n]+)`|"([^"\n]+)"|([\w./-]+)),?\s+(?:run|use|execute)\s+/gi
  for (const match of task.matchAll(location)) {
    const rest = task.slice(match.index! + match[0].length)
    const quoted = /^`([^`\n]+)`/.exec(rest)
    const command = quoted?.[1] ?? rest.split(/,(?=\s)|\n|(?<=\S)[.!?](?=\s|$)/, 1)[0].trim()
    if (!command || (attempted.command !== command && !attempted.command.startsWith(command + " "))) continue
    try {
      const workdir = relative(root, match[1] ?? match[2] ?? match[3])
      if (workdir.split(path.sep).some(protectedName)) continue
      const expected = packageCommand(command, path.resolve(root, workdir))
      if (expected?.request.action !== "create") continue
      choices.set(JSON.stringify([expected.cwd, command]), { command, workdir: workdir || "." })
    } catch {
      // A path outside the workspace or an unsupported command cannot be offered.
    }
  }
  if (choices.size !== 1) return
  const requested = [...choices.values()][0]
  if (path.resolve(root, requested.workdir) !== attempted.cwd) return requested
}

export async function packageOutput() {
  const root = await mkdtemp(path.join(tmpdir(), "sovereign-package-"))
  const handle = await open(root)
  return {
    root,
    handle,
    async [Symbol.asyncDispose]() {
      await handle.close()
      await rm(root, { recursive: true, force: true })
    },
  }
}

export const authorizeRegistry = Effect.gen(function* () {
  const profile = yield* current
  if (!profile) return
  const { mode, allowedHosts } = profile.network
  if (mode === "allow" && !allowedHosts.length) return
  if (mode === "proxy" && normalizeDestinations(allowedHosts).includes("registry.npmjs.org:443")) return
  throw new Error("The session network policy excludes the public npm registry")
})

export const validatePackageOutput = Effect.fn("validatePackageOutput")(function* (
  root: string,
  output: string,
  action: PackageRequest["action"],
  auth: Authority,
  worktree: string,
  inputs?: ImmutableInputs,
) {
  if (auth.intent || !auth.packageWrite) throw new Error("No package output authority")
  const entries = yield* Effect.promise(() => readdir(output, { withFileTypes: true, recursive: true }))
  if (inputs && Object.keys(inputs).length) {
    const targets = entries.filter((entry) => entry.parentPath === output).map((entry) => path.join(root, entry.name))
    if (yield* Effect.promise(() => blockedInput(worktree, inputs, targets))) throw new Error("Protected package input")
  }
  for (const entry of entries) {
    const relative = path.relative(output, path.join(entry.parentPath, entry.name))
    const target = path.join(root, relative)
    const dependency = (action === "install" || action === "ci") && relative.split(path.sep)[0] === "node_modules"
    if (
      (!entry.isDirectory() && !entry.isFile()) ||
      (!dependency && protectedName(entry.name)) ||
      ConfigProtection.isRelative(path.relative(worktree, target)) ||
      ConfigProtection.isAbsolute(target) ||
      !auth.packageWrite(target) ||
      (auth.scope && !scopedEditAllowed(target, auth.scope))
    )
      throw new Error("The approved package operation cannot write " + relative)
    yield* assertWrite(target)
  }
})

// Reuse only the resolver's private regular-file output. A workspace-supplied
// node_modules directory is never imported into another tool's read grant.
export async function cacheDirectory(session: string, root: string) {
  const parent = path.join(tmpdir(), "sovereign-packages-" + process.getuid!())
  await mkdir(parent, { recursive: true, mode: 0o700 })
  const info = await lstat(parent)
  if (!info.isDirectory() || info.uid !== process.getuid!() || (info.mode & 0o077) !== 0)
    throw new Error("Unsafe package store")
  const source = await stat(root, { bigint: true })
  const store = path.join(
    parent,
    createHash("sha256").update([session, root, source.dev, source.ino].join("\0")).digest("hex"),
  )
  await mkdir(store, { recursive: true, mode: 0o700 })
  return store
}

export async function dependencyStore(session: string, root: string, projectedLock: string) {
  const store = await cacheDirectory(session, root)
  const modules = await lstat(path.join(root, "node_modules"), { bigint: true })
  if (!modules.isDirectory()) throw new Error("The approved dependency tree is missing")
  const hash = createHash("sha256")
    .update(await readFile(projectedLock))
    .digest("hex")
  return path.join(store, [modules.dev, modules.ino, hash].join("-"))
}
