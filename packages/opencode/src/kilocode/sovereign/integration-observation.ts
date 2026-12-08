import { constants } from "node:os"
import path from "node:path"
import { parse, type AnyNode } from "acorn"
import type { checkContract } from "./check-contract"

type Contract = NonNullable<Awaited<ReturnType<typeof checkContract>>>
// Fixed public diagnostics can cross a branch boundary without forwarding
// runtime-supplied filenames, object values, response bodies or log messages.
const nodeDiagnostics = new Map([
  ["ERR_HTTP_HEADERS_SENT", "Response headers were set again after they had already been sent."],
  ["ERR_STREAM_WRITE_AFTER_END", "A write occurred after the stream ended."],
  ["ERR_STREAM_ALREADY_FINISHED", "The operation was attempted on a finished stream."],
  ["ERR_STREAM_DESTROYED", "The operation was attempted on a destroyed stream."],
  ["ERR_SERVER_ALREADY_LISTEN", "A server was asked to listen while it was already listening."],
  ["ERR_SERVER_NOT_RUNNING", "The requested server operation requires a running server."],
  ["ERR_INVALID_ARG_TYPE", "The API received an argument of the wrong type."],
  ["ERR_OUT_OF_RANGE", "A supplied argument was outside the supported range."],
])
type Operand = { expression: string; value: string; lookupKey?: string }
function repeatedOperation(source: string, line: number) {
  let tree: ReturnType<typeof parse>
  try {
    tree = parse(source, { ecmaVersion: "latest", sourceType: "module", locations: true })
  } catch {
    return
  }
  function method(s: AnyNode): string | undefined {
    if (s.type === "IfStatement" && !s.alternate) return method(s.consequent)
    if (s.type === "BlockStatement" && s.body.length === 1) return method(s.body[0])
    if (s.type !== "ExpressionStatement" || s.expression.type !== "CallExpression") return
    const callee = s.expression.callee
    if (
      callee.type === "MemberExpression" &&
      !callee.computed &&
      callee.object.type === "Identifier" &&
      callee.property.type === "Identifier"
    )
      return callee.object.name + "." + callee.property.name
  }
  function visit(n: AnyNode): { from: number; to: number; method: string; text: string } | undefined {
    if (n.loc && (line < n.loc.start.line || line > n.loc.end.line)) return
    if (n.type === "BlockStatement") {
      const nodes = n.body,
        i = nodes.findIndex((s) => s.loc && s.loc.start.line <= line && s.loc.end.line >= line),
        name = i >= 0 && method(nodes[i])
      if (name) {
        let a = i,
          b = i
        while (a > 0 && method(nodes[a - 1]) === name) a--
        while (b + 1 < nodes.length && method(nodes[b + 1]) === name) b++
        if (a < b && b - a < 8 && nodes[b].end - nodes[a].start <= 1800)
          return {
            from: nodes[a].loc!.start.line,
            to: nodes[b].loc!.end.line,
            method: name,
            text: source.slice(nodes[a].start, nodes[b].end),
          }
      }
    }
    for (const child of Object.values(n).flatMap((v) => (Array.isArray(v) ? v : [v])))
      if (child && typeof child === "object" && "type" in child && typeof child.type === "string") {
        const result = visit(child as AnyNode)
        if (result) return result
      }
  }
  return visit(tree)
}
function pathOperands(source: string, line: number, attempted: string) {
  let tree: ReturnType<typeof parse>
  try {
    tree = parse(source, { ecmaVersion: "latest", sourceType: "module", locations: true })
  } catch {
    return
  }
  const joins = new Set(
    tree.body.flatMap((n) =>
      n.type === "ImportDeclaration" && ["node:path", "path"].includes(String(n.source.value))
        ? n.specifiers.flatMap((s) =>
            s.type === "ImportSpecifier" && s.imported.type === "Identifier" && s.imported.name === "join"
              ? [s.local.name]
              : [],
          )
        : [],
    ),
  )
  if (!joins.size) return
  let inputs: Operand[][] = []
  let expression = ""
  function examine(node: AnyNode, bindings: Map<string, AnyNode>) {
    if (node.loc && (node.loc.start.line > line || node.loc.end.line < line)) return
    if (node.type === "Program" || node.type === "BlockStatement") {
      const locals = new Map(bindings)
      for (const statement of node.body) {
        if (statement.loc && statement.loc.start.line > line) break
        examine(statement, locals)
        if (statement.type === "VariableDeclaration")
          for (const d of statement.declarations)
            if (d.id.type === "Identifier") {
              locals.delete(d.id.name)
              if (statement.kind === "const" && d.init) locals.set(d.id.name, d.init)
            }
      }
      return
    }
    if (node.type === "CallExpression" && node.loc?.start.line === line) {
      const operand = node.arguments[0]
      const build = operand?.type === "Identifier" ? bindings.get(operand.name) : operand
      if (
        build?.type === "CallExpression" &&
        build.callee.type === "Identifier" &&
        joins.has(build.callee.name) &&
        !bindings.has(build.callee.name) &&
        build.arguments.length === 2
      ) {
        const possibilities = (n: AnyNode): Operand[] => {
          const text = source.slice(n.start, n.end).slice(0, 200)
          if (n.type === "Literal" && typeof n.value === "string") return [{ expression: text, value: n.value }]
          if (n.type === "LogicalExpression" && n.operator === "||")
            return possibilities(n.left).filter((row) => row.value !== "")
          if (n.type !== "MemberExpression" || n.object.type !== "Identifier") return []
          const map = bindings.get(n.object.name)
          if (map?.type !== "ObjectExpression" || map.properties.length > 32) return []
          return map.properties.flatMap((p) =>
            p.type === "Property" &&
            !p.computed &&
            p.kind === "init" &&
            p.key.type === "Literal" &&
            typeof p.key.value === "string" &&
            p.value.type === "Literal" &&
            typeof p.value.value === "string"
              ? [{ expression: text, lookupKey: p.key.value, value: p.value.value }]
              : [],
          )
        }
        for (const a of possibilities(build.arguments[0]))
          for (const b of possibilities(build.arguments[1])) {
            if (path.posix.join(a.value, b.value) === attempted) {
              inputs.push([a, b])
              expression = source.slice(build.start, build.end).slice(0, 260)
            }
          }
      }
    }
    for (const child of Object.values(node).flatMap((v) => (Array.isArray(v) ? v : [v])))
      if (child && typeof child === "object" && "type" in child && typeof child.type === "string")
        examine(child as AnyNode, bindings)
  }
  examine(tree, new Map())
  if (inputs.length === 1) return { expression, literalOperandsMatchingFailedPath: inputs[0], result: attempted }
}

export function ownedIntegrationFailure(
  contract: Contract | undefined,
  writable: readonly string[],
  files: Record<string, string | null>,
) {
  const sites = (contract?.runtime ?? [])
    .flatMap(({ site, failure }) => {
      const source = files[site.file]
      if (!writable.includes(site.file) || typeof source !== "string") return []
      const lines = source.split(/\r?\n/)
      if (lines[site.line - 1]?.trim().slice(0, 360) !== site.text) return []
      const system = /^Error:\s*(E[A-Z0-9]+):/.exec(failure)?.[1]
      const framework = /^\w*Error \[(ERR_[A-Z_]+)\]:/.exec(failure)?.[1]
      const code =
        system && Object.hasOwn(constants.errno, system)
          ? system
          : framework && nodeDiagnostics.has(framework)
            ? framework
            : undefined
      const kind = /^(?:ReferenceError|TypeError|SyntaxError|RangeError|Error)\b/.exec(failure)?.[0]
      const access = /,\s*(open|stat|lstat|rename|read|write|unlink|mkdir) ['"]([\w./-]{1,220})['"]/.exec(failure)
      // The parent saw the combined tree. Forward a path only when the complete
      // value is already in this source or is reproduced by its literal operands.
      const known =
        access &&
        !access[2].startsWith("/") &&
        access[2].split("/").every((p) => p.length > 0 && p !== "." && p !== ".." && source.includes(p))
      const calculation = known ? pathOperands(source, site.line, access![2]) : undefined
      const adjacentCalls = repeatedOperation(source, site.line)
      return [
        {
          file: site.file,
          line: site.line,
          source: site.text,
          kind,
          code,
          ...(code && nodeDiagnostics.has(code) && { meaning: nodeDiagnostics.get(code) }),
          ...(access && { operation: access[1] }),
          ...(known && (calculation || source.includes(access![2])) && { attempted: access![2] }),
          ...(calculation && { calculation }),
          ...(adjacentCalls && { adjacentCalls }),
        },
      ]
    })
    .slice(0, 4)
  if (!sites.length) return
  const responses = contract?.page?.events
    .flatMap((e) =>
      e.type === "document" && typeof e.status === "number"
        ? [{ status: e.status, ...(e.path === "/" ? { path: "/" } : {}) }]
        : [],
    )
    .slice(-3)
  return { sites, ...(responses?.length && { responses }) }
}
