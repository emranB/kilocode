import path from "node:path"
import { pathToFileURL } from "node:url"
import { parse, type Identifier, type Literal } from "acorn"
import type { ImmutableInputs } from "./immutable-inputs"
import { captureFile } from "./worker-checkpoint"
import { workerFile } from "./worker-scope"

function moduleBody(source: string) {
  if (Buffer.byteLength(source) > 65536) return
  try {
    return parse(source, { ecmaVersion: "latest", sourceType: "module", locations: true }).body
  } catch {
    return
  }
}

const nameOf = (node: Identifier | Literal) => (node.type === "Identifier" ? node.name : String(node.value))

function exportsOf(source: string) {
  const body = moduleBody(source)
  if (!body) return
  const names = new Map<string, number>()
  let star = false
  for (const stmt of body) {
    if (stmt.type === "ExportDefaultDeclaration") names.set("default", stmt.loc!.start.line)
    if (stmt.type === "ExportAllDeclaration") {
      if (stmt.exported) names.set(nameOf(stmt.exported), stmt.loc!.start.line)
      else star = true
    }
    if (stmt.type !== "ExportNamedDeclaration") continue
    for (const spec of stmt.specifiers) names.set(nameOf(spec.exported), spec.loc!.start.line)
    const decl = stmt.declaration
    if (decl?.type === "VariableDeclaration") {
      for (const { id } of decl.declarations) {
        if (id.type !== "Identifier") return // A destructuring pattern may supply the name.
        names.set(id.name, id.loc!.start.line)
      }
    } else if (decl?.id) names.set(decl.id.name, decl.id.loc!.start.line)
  }
  return { names, star }
}

// Only an explicit static import or re-export from this exact ESM file requires a
// particular name. Never load a module or follow its imports to resolve an export star.
export async function missingPublicImport(
  root: string,
  target: string,
  before: string,
  after: string,
  pins: ImmutableInputs,
  readable: (absolute: string) => boolean,
) {
  if (process.platform !== "linux" || !target.endsWith(".mjs") || before === after) return
  const callers = Object.keys(pins).filter((file) => file.endsWith(".mjs"))
  if (!callers.length || callers.length > 256) return
  const original = exportsOf(before),
    proposal = exportsOf(after)
  if (!original || !proposal) return
  const removed = new Map(
    [...original.names].filter(([name]) => !proposal.names.has(name) && !(proposal.star && name !== "default")),
  )
  if (!removed.size) return
  const moduleURL = pathToFileURL(target).href
  for (const caller of callers) {
    const file = path.join(root, caller)
    // Use the same confined read and host digest as public verification. A stale
    // pin, inaccessible path, or unsupported input supplies no evidence.
    const entry = await capturePinnedCaller(root, caller, pins[caller], readable)
    if (!entry) continue
    const base = pathToFileURL(file)
    for (const stmt of moduleBody(entry) ?? []) {
      if (stmt.type !== "ImportDeclaration" && stmt.type !== "ExportNamedDeclaration") continue
      const specifier = stmt.source?.value
      if (typeof specifier !== "string" || !/^\.\.?\//.test(specifier) || new URL(specifier, base).href !== moduleURL)
        continue
      for (const spec of stmt.specifiers) {
        if (spec.type === "ImportNamespaceSpecifier") continue
        const forwarded = spec.type === "ExportSpecifier"
        const name = forwarded
          ? nameOf(spec.local)
          : spec.type === "ImportDefaultSpecifier"
            ? "default"
            : nameOf(spec.imported)
        const binding = forwarded ? nameOf(spec.exported) : spec.local.name
        const line = removed.get(name)
        if (line !== undefined && name.length <= 256 && binding.length <= 256) {
          const alias = binding === name ? "" : " as " + JSON.stringify(binding)
          const operation = forwarded ? "re-exports" : "imports"
          const source = { file: path.relative(root, target), line }
          const related = { file: caller, line: spec.loc!.start.line }
          return {
            source, related,
            diagnostic: `Immutable caller ${related.file}:${related.line} ${operation} ${JSON.stringify(name)}${alias}. ` +
              `The current export is at ${source.file}:${line}. The proposed module omits it. ` +
              "Keep or re-export the required binding, or narrow the edit to its implementation. The file was not changed.",
          }
        }
      }
    }
  }
}

async function capturePinnedCaller(root: string, file: string, pin: string, readable: (absolute: string) => boolean) {
  try {
    workerFile(file)
    if (!readable(path.join(root, file)) || !/^[a-f0-9]{64}$/i.test(pin)) return
    const entry = await captureFile(root, file, false)
    if (entry.file?.sha === pin.toLowerCase()) return entry.content
  } catch {
    return
  }
}
