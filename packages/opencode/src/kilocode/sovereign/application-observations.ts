import { constants } from "node:os"
import { parse, type AnyNode } from "acorn"

type FileError = { label: string; code: string; operation: string; occurrences: number }
export function applicationWriteExceptions(
  output: string,
  files: Record<string, string | null>,
  writable: readonly string[],
) {
  const errors = new Map<string, FileError>()
  for (const hit of output.matchAll(
    /^(?:# )?([^\r\n]{1,120}:) \[Error: (E[A-Z0-9]+): [^\r\n]{1,1000}\] \{\r?\n((?:(?:# )?  [^\r\n]{1,1000}\r?\n){1,8})(?:# )?\}/gm,
  )) {
    const [, label, code, fields] = hit
    const reported = /^(?:# )?  code: '([A-Z0-9]+)'/m.exec(fields)?.[1]
    const operation = /^(?:# )?  syscall: '(write|rename|unlink|mkdir|rmdir|fsync|truncate|link|copyfile)'/m.exec(
      fields,
    )?.[1]
    if (code !== reported || !Object.hasOwn(constants.errno, code) || !operation) continue
    const key = JSON.stringify([label, code, operation]),
      saved = errors.get(key)
    if (saved) saved.occurrences++
    else if (errors.size < 8) errors.set(key, { label, code, operation, occurrences: 1 })
  }
  if (!errors.size) return []
  type ProtectedBlock = { from: number; to: number; statements: { from: number; to: number; firstLine: string }[] }
  const matches: { issue: FileError; file: string; line: number; text: string; protectedBlock?: ProtectedBlock }[] = []
  for (const file of writable) {
    const source = files[file]
    if (
      typeof source !== "string" ||
      !/[.][cm]?js$/.test(file) ||
      ![...errors.values()].some((x) => source.includes(x.label))
    )
      continue
    let program: ReturnType<typeof parse>
    try {
      program = parse(source, { ecmaVersion: "latest", sourceType: "module", locations: true })
    } catch {
      continue
    }
    const lines = source.split(/\r?\n/)
    function visit(node: AnyNode, caught?: string, block?: ProtectedBlock) {
      if (node.type === "TryStatement" && node.handler && node.block.loc) {
        visit(node.block, caught, block)
        const statements = node.block.body.slice(0, 12).flatMap(statement => statement.loc ? [{
          from: statement.loc.start.line, to: statement.loc.end.line,
          firstLine: lines[statement.loc.start.line - 1].trim().slice(0, 180),
        }] : [])
        visit(node.handler, undefined, { from: node.block.loc.start.line, to: node.block.loc.end.line, statements })
        if (node.finalizer) visit(node.finalizer, caught, block)
        return
      }
      if (node.type === "CatchClause") caught = node.param?.type === "Identifier" ? node.param.name : undefined
      else if (
        node.type === "FunctionExpression" ||
        node.type === "ArrowFunctionExpression" ||
        node.type === "FunctionDeclaration"
      )
        caught = undefined
      if (
        caught &&
        node.type === "CallExpression" &&
        node.callee.type === "MemberExpression" &&
        !node.callee.computed &&
        node.callee.object.type === "Identifier" &&
        node.callee.object.name === "console" &&
        node.callee.property.type === "Identifier" &&
        ["error", "warn"].includes(node.callee.property.name) &&
        node.arguments.length === 2 &&
        node.arguments[0].type === "Literal" &&
        node.arguments[1].type === "Identifier" &&
        node.arguments[1].name === caught &&
        node.loc
      ) {
        for (const issue of errors.values())
          if (issue.label === node.arguments[0].value)
            matches.push({
              issue,
              protectedBlock: block,
              file,
              line: node.loc.start.line,
              text: lines[node.loc.start.line - 1].trim().slice(0, 260),
            })
      }
      for (const child of Object.values(node).flatMap((v) => (Array.isArray(v) ? v : [v])))
        if (child && typeof child === "object" && "type" in child && typeof child.type === "string")
          visit(child as AnyNode, caught, block)
    }
    visit(program)
  }
  return matches
    .filter((r) => matches.filter((x) => x.issue === r.issue).length === 1)
    .map(({ issue, protectedBlock, ...site }) => ({
      site,
      ...(protectedBlock && { protectedBlock }),
      code: issue.code,
      operation: issue.operation,
      occurrences: issue.occurrences,
    }))
}

export type WriteObservation = ReturnType<typeof applicationWriteExceptions>[number]
