import { parse, type AnyNode } from "acorn"

type Group = { from: number; to: number; method: string; text: string }
const ast = (source: string) => parse(source, { ecmaVersion: "latest", sourceType: "module", locations: true })

function normalize(value: unknown, position?: string): unknown {
  if (Array.isArray(value)) return value.map((item) => normalize(item))
  if (!value || typeof value !== "object") return value
  const n = value as AnyNode
  if (
    (position === "consequent" || position === "alternate") &&
    n.type === "BlockStatement" &&
    n.body.length === 1 &&
    n.body[0].type === "ExpressionStatement"
  )
    return normalize(n.body[0])
  return Object.fromEntries(
    Object.entries(n)
      .filter(([key]) => !["start", "end", "loc"].includes(key) && !(key === "raw" && n.type === "Literal"))
      .map(([key, item]) => [key, normalize(item, key)]),
  )
}

export function equivalentOperationGroup(before: string, after: string) {
  try {
    return JSON.stringify(normalize(ast(before))) === JSON.stringify(normalize(ast(after)))
  } catch {
    return false
  }
}

function literalData(n: AnyNode): boolean {
  if (n.type === "Literal") return n.value === null || ["boolean", "string", "number"].includes(typeof n.value)
  return (
    n.type === "ObjectExpression" &&
    n.properties.every(
      (p) =>
        p.type === "Property" &&
        !p.computed &&
        !p.method &&
        !p.shorthand &&
        p.kind === "init" &&
        (p.key.type === "Identifier" || p.key.type === "Literal") &&
        literalData(p.value),
    )
  )
}

// A verified alternative for a one-shot operation with one default and disjoint, literal overrides.
// Preserve the tested predicate, every distinct call's receiver and arguments, and the default case.
export function operationSelection(group: Group, code: string | undefined, frame: number) {
  const nativeMethod =
    code === "ERR_HTTP_HEADERS_SENT" ? "writeHead" : code === "ERR_SERVER_ALREADY_LISTEN" ? "listen" : undefined
  if (!nativeMethod || group.method.split(".")[1] !== nativeMethod) return
  let nodes
  try {
    nodes = ast(group.text).body
  } catch {
    return
  }
  if (nodes.length < 2 || nodes.length > 8) return
  const source = (n: AnyNode) => group.text.slice(n.start, n.end)
  const call = (n: AnyNode) => {
    if (n.type === "BlockStatement" && n.body.length === 1) n = n.body[0]
    if (n.type !== "ExpressionStatement" || n.expression.type !== "CallExpression" || n.expression.optional) return
    const e = n.expression
    if (
      e.callee.type !== "MemberExpression" ||
      e.callee.computed ||
      e.callee.optional ||
      e.callee.object.type !== "Identifier" ||
      e.callee.property.type !== "Identifier" ||
      e.callee.object.name + "." + e.callee.property.name !== group.method ||
      !e.arguments.every(literalData)
    )
      return
    return { source: source(n), line: group.from + n.loc!.start.line - 1 }
  }
  const fallback = call(nodes[0])
  if (!fallback) return
  const cases: { condition: string; value: string; invocation: NonNullable<ReturnType<typeof call>> }[] = []
  let variable: string | undefined
  for (const n of nodes.slice(1)) {
    if (
      n.type !== "IfStatement" ||
      n.alternate ||
      n.test.type !== "BinaryExpression" ||
      n.test.operator !== "===" ||
      n.test.left.type !== "Identifier" ||
      n.test.right.type !== "Literal" ||
      typeof n.test.right.value !== "string"
    )
      return
    const value = n.test.right.value
    if ((variable && variable !== n.test.left.name) || cases.some((c) => c.value === value)) return
    variable = n.test.left.name
    const invocation = call(n.consequent)
    if (!invocation) return
    cases.push({ condition: source(n.test), value: n.test.right.value, invocation })
  }
  if (!cases.some((c) => c.invocation.line === frame)) return
  const replacement =
    cases.map((c) => "if (" + c.condition + ") { " + c.invocation.source + " }").join(" else ") +
    " else { " +
    fallback.source +
    " }"
  const paths = cases.map((c) => ({
    condition: c.condition,
    possibleCalls: [fallback.line, c.invocation.line],
    proposedCall: c.invocation.line,
  }))
  return {
    before: group.text,
    after: replacement,
    method: group.method,
    frame,
    paths: [...paths, { condition: "otherwise", possibleCalls: [fallback.line], proposedCall: fallback.line }],
  }
}
