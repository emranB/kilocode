import { parse, type AnyNode } from "acorn"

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
