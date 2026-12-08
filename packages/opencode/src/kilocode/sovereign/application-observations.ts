import { constants } from "node:os"
import { parse, type AnyNode } from "acorn"
import { createHash } from "node:crypto"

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
  const matches: { issue: FileError; file: string; line: number; text: string }[] = []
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
    function visit(node: AnyNode, caught?: string) {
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
              file,
              line: node.loc.start.line,
              text: lines[node.loc.start.line - 1].trim().slice(0, 260),
            })
      }
      for (const child of Object.values(node).flatMap((v) => (Array.isArray(v) ? v : [v])))
        if (child && typeof child === "object" && "type" in child && typeof child.type === "string")
          visit(child as AnyNode, caught)
    }
    visit(program)
  }
  return matches
    .filter((r) => matches.filter((x) => x.issue === r.issue).length === 1)
    .map(({ issue, ...site }) => ({
      site,
      code: issue.code,
      operation: issue.operation,
      occurrences: issue.occurrences,
    }))
}

export type WriteObservation = ReturnType<typeof applicationWriteExceptions>[number]

/** Offer serialization only for an owned, locally scoped asynchronous mutation
 * which has repeatedly logged a native write error and is awaited by its callers. */
export function privateWriterAlternative(
  files: Record<string, string | null>,
  writable: readonly string[],
  observation: WriteObservation,
) {
  const { file, line, text } = observation.site,
    source = files[file]
  if (
    !writable.includes(file) ||
    typeof source !== "string" ||
    observation.occurrences < 2 ||
    !["rename", "write", "copyfile"].includes(observation.operation) ||
    source.split(/\r?\n/)[line - 1]?.trim().slice(0, 260) !== text
  )
    return
  let program: ReturnType<typeof parse>
  try {
    program = parse(source, { ecmaVersion: "latest", sourceType: "module", locations: true })
  } catch {
    return
  }
  type Arrow = Extract<AnyNode, { type: "ArrowFunctionExpression" }>
  type Owner = { name: string; declaration: AnyNode; fn: Arrow; block: AnyNode }
  const owners: Owner[] = []
  const walk = (n: AnyNode, visit: (n: AnyNode, p?: AnyNode) => void, parent?: AnyNode) => {
    visit(n, parent)
    for (const x of Object.values(n).flatMap((v) => (Array.isArray(v) ? v : [v])))
      if (x && typeof x === "object" && "type" in x && typeof x.type === "string") walk(x as AnyNode, visit, n)
  }
  walk(program, (n) => {
    if (n.type !== "BlockStatement") return
    for (const s of n.body)
      if (s.type === "VariableDeclaration" && s.kind === "const" && s.declarations.length === 1) {
        const d = s.declarations[0],
          fn = d.init
        if (
          d.id.type === "Identifier" &&
          fn?.type === "ArrowFunctionExpression" &&
          fn.async &&
          fn.body.type === "BlockStatement" &&
          fn.loc &&
          fn.loc.start.line < line &&
          fn.loc.end.line > line
        )
          owners.push({ name: d.id.name, declaration: s, fn, block: n })
      }
  })
  const owner = owners.sort((a, b) => a.fn.end - a.fn.start - (b.fn.end - b.fn.start))[0]
  if (!owner || owner.fn.body.type !== "BlockStatement" || owner.declaration.end - owner.declaration.start > 6000)
    return
  let matches = 0,
    unsupported = false,
    mutation = false
  walk(owner.block, (n, p) => {
    if (n.type === "Identifier" && n.name === owner.name) {
      if (p?.type === "VariableDeclarator" && p.id === n && p.init === owner.fn) return
      if (p?.type !== "CallExpression" || p.callee !== n || (n.start >= owner.fn.start && n.end <= owner.fn.end))
        unsupported = true
    }
    if (n.type === "CallExpression" && n.callee.type === "Identifier" && n.callee.name === owner.name) {
      if (p?.type !== "AwaitExpression") unsupported = true
      matches++
    }
    if (
      n.start >= owner.fn.start &&
      n.end <= owner.fn.end &&
      n.type === "CallExpression" &&
      n.callee.type === "MemberExpression" &&
      !n.callee.computed &&
      n.callee.property.type === "Identifier" &&
      n.callee.property.name === observation.operation
    )
      mutation = true
  })
  if (unsupported || !mutation || matches < 2) return
  let queue = "pendingWrite",
    job = "writeResult"
  while (new RegExp("\\b" + queue + "\\b").test(source)) queue += "Queue"
  while (new RegExp("\\b" + job + "\\b").test(source)) job += "Value"
  const body = owner.fn.body
  const indent = source.slice(source.lastIndexOf("\n", owner.declaration.start) + 1, owner.declaration.start)
  if (
    !/^\s*$/.test(indent) ||
    !body.body.length ||
    body.body.some((n) => n.type === "ExpressionStatement" && "directive" in n)
  )
    return
  const opening = "let " + queue + " = Promise.resolve();\n" + indent
  const changedBody =
    "{\n" +
    indent +
    "  const " +
    job +
    " = " +
    queue +
    ".then(async () => " +
    source.slice(body.start, body.end) +
    ");\n" +
    indent +
    "  " +
    queue +
    " = " +
    job +
    ".then(() => undefined, () => undefined);\n" +
    indent +
    "  return " +
    job +
    ";\n" +
    indent +
    "}"
  const content =
    source.slice(0, owner.declaration.start) +
    opening +
    source.slice(owner.declaration.start, body.start) +
    changedBody +
    source.slice(body.end)
  try {
    parse(content, { ecmaVersion: "latest", sourceType: "module" })
  } catch {
    return
  }
  return {
    file,
    name: owner.name,
    checkedSource: createHash("sha256").update(source).digest("hex"),
    callSites: matches,
    original: source.slice(owner.declaration.start, owner.declaration.end),
    replacement:
      opening +
      source.slice(owner.declaration.start, body.start) +
      changedBody +
      source.slice(body.end, owner.declaration.end),
    content,
  }
}
