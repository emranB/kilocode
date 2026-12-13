import { parse } from "@babel/parser"
import { createHash } from "node:crypto"

type Scope = { request: string; files: readonly string[] }
type Files = Record<string, string | null>

function moduleBody(text: string) {
  return parse(text, { sourceType: "module" }).program.body
}

// A contiguous import prologue has exactly one trailing edge. Only use it
// when the surrounding whitespace belongs to neither a comment nor a statement.
export function standaloneInsertion(scope: Scope, files: Files, candidate: string) {
  const names = [...scope.request.matchAll(/\bexport\s+(?:a\s+)?standalone\s+(?:async\s+)?(?:function\s+)?([A-Za-z_$][\w$]*)\s*\(/gi)]
  if (names.length !== 1 || scope.files.length !== 1 ||
      /\b(?:before|after|above|below|inside|between|prepend|at (?:the )?(?:start|end|bottom|top))\b/i.test(scope.request)) return
  const path = scope.files[0]
  const source = files[path]
  if (!/\.m?js$/.test(path) || typeof source !== "string" || source.length > 131072) return
  const name = names[0][1]
  try {
    const nodes = moduleBody(source)
    const first = nodes.findIndex(node => node.type !== "ImportDeclaration")
    if (first < 1 || nodes.slice(first).some(node => node.type === "ImportDeclaration")) return
    const end = nodes[first - 1].end!
    if (!/^\r?\n\s*$/.test(source.slice(end, nodes[first].start!))) return
    // Includes lexical collisions and already exported aliases.
    moduleBody(source + "\nexport function " + name + "() {}")
    const revision = createHash("sha256").update(source).digest("hex")
    return { path, revision, candidate, end, name, request: scope.request }
  } catch { return }
}

type Boundary = NonNullable<ReturnType<typeof standaloneInsertion>>

export function applyStandaloneInsertion(boundary: Boundary, scope: Scope, files: Files, candidate: string,
  value: unknown, signal: AbortSignal) {
  signal.throwIfAborted()
  const current = standaloneInsertion(scope, files, candidate)
  if (!current || current.path !== boundary.path || current.end !== boundary.end || current.revision !== boundary.revision ||
      current.candidate !== boundary.candidate || current.request !== boundary.request || current.name !== boundary.name)
    throw new Error("Standalone insertion scope or source revision changed")
  const source = files[current.path]!
  const rows = (value as { files?: unknown[] })?.files
  const row = rows?.[0] as { path?: string; fragment?: string; edits?: { oldString: string; newString: string }[] }
  if (!value || Object.keys(value).length !== 1 || !Array.isArray(rows) || rows.length !== 1 || row?.path !== current.path || Object.keys(row).length !== 2)
    throw new Error("Expected one scoped standalone addition")
  let text = row.fragment
  if (Array.isArray(row.edits) && row.edits.length === 1) {
    // Older workers sometimes wrapped module source in a replacement edit.
    // Require its observed anchor and the exact original module prefix.
    const edit = row.edits[0]
    const prefix = source.slice(0, current.end)
    if (Object.keys(edit).length !== 2 || typeof edit.oldString !== "string" || !edit.oldString || source.indexOf(edit.oldString) < 0 || source.indexOf(edit.oldString) !== source.lastIndexOf(edit.oldString) ||
        typeof edit.newString !== "string" || edit.newString.length > 131072 || !edit.newString.startsWith(prefix))
      throw new Error("Unbound standalone replacement")
    const proposed = moduleBody(edit.newString)
    const declaration = proposed.find(node => node.type === "ExportNamedDeclaration" &&
      node.declaration?.type === "FunctionDeclaration" && node.declaration.id?.name === current.name)
    if (!declaration) throw new Error("Missing requested standalone declaration")
    text = edit.newString.slice(current.end, declaration.end!)
  }
  if (typeof text !== "string" || !text.trim() || text.length > 32768) throw new Error("Missing standalone fragment")
  const fragment = text.trim()
  const program = parse(fragment, { sourceType: "module" }).program
  const nodes = program.body
  const fn = nodes.at(-1)
  if (!nodes.slice(0, -1).every(node => node.type === "ImportDeclaration" && node.specifiers.length) ||
      fn?.type !== "ExportNamedDeclaration" || fn.declaration?.type !== "FunctionDeclaration" ||
      fn.declaration.id?.name !== current.name || program.directives.length)
    throw new Error("Expected imports followed by the requested exported function")
  const newline = source.startsWith("\r\n", current.end) ? "\r\n" : "\n"
  const content = source.slice(0, current.end) + newline + fragment + source.slice(current.end)
  moduleBody(content)
  return [{ path: current.path, content }]
}
