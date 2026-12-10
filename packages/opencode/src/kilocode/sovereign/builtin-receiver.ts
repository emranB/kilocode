import { createHash } from "node:crypto"
import { parse, type AnyNode } from "acorn"

// Bun also reports third-party packages as builtins. Limit this Node action to portable public modules.
const portableBuiltins = new Set([
  "assert", "assert/strict", "async_hooks", "buffer", "child_process", "cluster", "console", "crypto",
  "dgram", "diagnostics_channel", "dns", "dns/promises", "events", "fs", "fs/promises", "http", "http2", "https",
  "module", "net", "os", "path", "path/posix", "path/win32", "perf_hooks", "process", "readline",
  "stream", "stream/promises", "stream/web", "string_decoder", "timers", "timers/promises", "tls", "tty",
  "url", "util", "util/types", "vm", "worker_threads", "zlib",
])

type Site = { file: string; line: number; text: string }
type Target = { file: string; start: number; end: number; previousStatement: string }
export type BuiltinReceiver = {
  revision: string
  receiver: string
  dependency: string
  replacement: string
  body: string
  imports: string[]
}

export const receiverRevision = (source: string) => createHash("sha256").update(source).digest("hex")

export function builtinReceiver(
  source: string,
  target: Target,
  error: { failure: string; site: Site; column?: number },
): BuiltinReceiver | undefined {
  if (
    !error.column ||
    !/^ReferenceError: require is not defined(?: in ES module scope(?:,.*)?)?$/.test(error.failure) ||
    !target.file.endsWith(".mjs") ||
    target.file !== error.site.file ||
    source.split(/\r?\n/)[error.site.line - 1]?.trim().slice(0, 360) !== error.site.text ||
    source.slice(target.start, target.end) !== target.previousStatement
  )
    return
  const program = parse(source, { ecmaVersion: "latest", sourceType: "module", locations: true, allowHashBang: true })
  const names = new Set<string>()
  const calls: { start: number; end: number; dependency: string }[] = []
  let ambiguous = false
  let usesMeta = false

  function visit(node: AnyNode, parent?: AnyNode, grandparent?: AnyNode, owner?: AnyNode) {
    if (node.type === "MetaProperty" && node.meta.name === "import") usesMeta = true
    if (node.type === "Identifier") {
      names.add(node.name)
      if (node.name === "eval") ambiguous = true
      if (node.name === "require") {
        if (parent?.type !== "CallExpression" || parent.callee !== node) ambiguous = true
        else if (node.loc?.start.line === error.site.line) {
          const arg = parent.arguments[0]
          if (
            node.loc.start.column + 1 !== error.column ||
            parent.end - parent.start > 256 ||
            parent.optional ||
            parent.arguments.length !== 1 ||
            arg?.type !== "Literal" ||
            typeof arg.value !== "string" ||
            source.slice(node.start, node.end) !== "require" ||
            !portableBuiltins.has(arg.value.replace(/^node:/, "")) ||
            parent.start < target.start ||
            parent.end > target.end ||
            grandparent?.type !== "MemberExpression" ||
            owner?.type !== "CallExpression" ||
            owner.callee !== grandparent ||
            owner.optional ||
            grandparent.object !== parent ||
            grandparent.computed ||
            grandparent.optional
          )
            ambiguous = true
          else calls.push({ start: parent.start, end: parent.end, dependency: arg.value })
        }
      }
    }
    if (
      node.type === "MemberExpression" &&
      node.computed &&
      node.property.type === "Literal" &&
      node.property.value === "require"
    )
      ambiguous = true
    for (const value of Object.values(node)) {
      for (const child of Array.isArray(value) ? value : [value])
        if (child && typeof child === "object" && "type" in child && Number.isSafeInteger(child.start))
          visit(child as AnyNode, node, parent, grandparent)
    }
  }
  visit(program)
  if (ambiguous || calls.length !== 1) return
  const { start, end, dependency } = calls[0]
  const alreadyLoaded =
    dependency.startsWith("node:") &&
    program.body.some((node) => node.type === "ImportDeclaration" && node.source.value === dependency)
  if (!alreadyLoaded && usesMeta) return
  let name = "builtinModule"
  for (let i = 2; names.has(name); i++) name = "builtinModule" + i
  const receiver = source.slice(start, end)
  // The default export is the actual CommonJS object. Other builtins stay lazy at the original call site.
  const replacement = alreadyLoaded
    ? name + ".default"
    : name + ".default.createRequire(import.meta.url)" + receiver.slice("require".length)
  const imports = ["import * as " + name + " from " + JSON.stringify(alreadyLoaded ? dependency : "node:module") + ";"]
  return {
    revision: receiverRevision(source),
    receiver,
    replacement,
    dependency,
    imports,
    body: source.slice(target.start, start) + replacement + source.slice(end, target.end),
  }
}
