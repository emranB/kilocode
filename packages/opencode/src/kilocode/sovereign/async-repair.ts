import { parse, type AnyNode } from "acorn"
import type { WriteObservation } from "./application-observations"
import { namedProducer, type checkContract } from "./check-contract"

type Files = Record<string, string | null>
type Facts = NonNullable<Awaited<ReturnType<typeof checkContract>>>
type Repair = { file: string; kind: string; content: string; changes: { before: string; after: string }[] }

const functionType = (node: AnyNode): node is FunctionNode =>
  node.type === "ArrowFunctionExpression" || node.type === "FunctionExpression" || node.type === "FunctionDeclaration"
function children(node: AnyNode): AnyNode[] {
  return Object.values(node)
    .flatMap((value) => (Array.isArray(value) ? value : [value]))
    .filter(
      (value): value is AnyNode =>
        !!value && typeof value === "object" && typeof value.type === "string" && Number.isSafeInteger(value.start),
    )
}
type FunctionNode = Extract<AnyNode, { type: "FunctionDeclaration" | "FunctionExpression" | "ArrowFunctionExpression" }>
function walkTree(node: AnyNode, visit: (value: AnyNode, parent?: AnyNode) => void, parent?: AnyNode) {
  visit(node, parent)
  for (const child of children(node)) walkTree(child, visit, node)
}

// Be conservative about shadowing, including declarations inside nested scopes.
function localBindings(node: FunctionNode) {
  const names = new Set<string>()
  walkTree(node, n => {
    const patterns = functionType(n) ? [...n.params, "id" in n ? n.id : undefined] :
      n.type === "CatchClause" ? [n.param] : n.type === "VariableDeclarator" ||
      n.type === "ClassDeclaration" || n.type === "ClassExpression" ? [n.id] : []
    for (const pattern of patterns) {
      if (pattern) walkTree(pattern, binding => {
        if (binding.type === "Identifier") names.add(binding.name)
      })
    }
  })
  return names
}

function initializationAlternative(
  files: Files,
  writable: readonly string[],
  facts: Facts,
) {
  const suggestions: Repair[] = []
  for (const observation of facts.ignoredLocalPromises ?? []) {
    const file = observation.callWhosePromiseIsDiscarded.file,
      source = files[file]
    if (typeof source !== "string" || !writable.includes(file) || observation.asyncDeclaration.file !== file) continue
    const lines = source.split(/\r?\n/)
    if (![observation.asyncDeclaration, observation.callWhosePromiseIsDiscarded].every(
      site => lines[site.line - 1]?.trim().slice(0, 360) === site.text)) continue
    const producer = namedProducer(source, observation.producer)
    if (!producer || producer.async || producer.body.type !== "BlockStatement") continue
    const body = producer.body.body
    const initCall = body.find((s) => s.loc?.start.line === observation.callWhosePromiseIsDiscarded.line)
    if (
      initCall?.type !== "ExpressionStatement" ||
      initCall.expression.type !== "CallExpression" ||
      initCall.expression.callee.type !== "Identifier"
    )
      continue
    const locals = new Map<string, AnyNode>()
    const state = new Set<string>()
    for (const node of body) {
      if (node.type === "FunctionDeclaration" && node.id) locals.set(node.id.name, node)
      if (node.type === "VariableDeclaration")
        for (const d of node.declarations)
          if (d.id.type === "Identifier") {
            if (d.init && node.kind === "const") locals.set(d.id.name, d.init)
            if (d.start < initCall.start && node.kind === "let") state.add(d.id.name)
          }
    }
    const init = locals.get(initCall.expression.callee.name)
    if (
      !init ||
      !functionType(init) ||
      !init.async ||
      init.loc?.start.line !== observation.asyncDeclaration.line
    )
      continue
    const writes = new Set<string>()
    const excluded = localBindings(init)
    walkTree(init, (n) => {
      if (
        n.type === "AssignmentExpression" &&
        n.left.type === "Identifier" &&
        state.has(n.left.name) &&
        !excluded.has(n.left.name)
      )
        writes.add(n.left.name)
    })
    if (!writes.size) continue
    for (const returned of body) {
      if (returned.type !== "ReturnStatement" || !returned.argument) continue
      const object = returned.argument.type === "Identifier" ? locals.get(returned.argument.name) : returned.argument
      if (object?.type !== "CallExpression" && object?.type !== "NewExpression") continue
      for (const arg of object.arguments) {
        const handler = arg.type === "Identifier" ? locals.get(arg.name) : arg
        if (!handler || !functionType(handler)) continue
        if (!handler.async || handler === init || handler.body.type !== "BlockStatement" || !handler.body.loc) continue
        let shared = false
        const shadowed = localBindings(handler)
        walkTree(handler.body, (n, p) => {
          if (
            n.type === "Identifier" &&
            writes.has(n.name) &&
            !shadowed.has(n.name) &&
            !(p?.type === "MemberExpression" && p.property === n && !p.computed) &&
            !(p?.type === "Property" && p.key === n && !p.computed && !p.shorthand) &&
            !(p?.type === "AssignmentExpression" && p.left === n && p.operator === "=")
          )
            shared = true
        })
        if (!shared) continue
        const at =
          handler.body.body.find((n) => !(n.type === "ExpressionStatement" && "directive" in n))?.start ?? handler.body.end - 1
        if (at <= initCall.end || !initCall.loc) continue
        let name = "initialization"
        while (new RegExp("\\b" + name + "\\b").test(source)) name += "Ready"
        const before = source.slice(initCall.start, initCall.end)
        const after = "const " + name + " = " + source.slice(initCall.expression.start, initCall.expression.end) + ";"
        const insert = "await " + name + ";\n" + (/^[ \t]*/.exec(source.slice(source.lastIndexOf("\n", at - 1) + 1, at))?.[0] ?? "")
        suggestions.push({
          file, kind: "await initialization",
          changes: [{ before, after }, { before: source.slice(at, at + 64), after: insert + source.slice(at, at + 64) }],
          content: source.slice(0, initCall.start) + after + source.slice(initCall.end, at) + insert + source.slice(at),
        })
      }
    }
  }
  return suggestions.length === 1 ? suggestions[0] : undefined
}

function privateWriterAlternative(
  files: Record<string, string | null>,
  writable: readonly string[],
  observation: WriteObservation,
  overlap: boolean,
) {
  const { file, line, text } = observation.site
  const source = files[file]
  const block = observation.protectedBlock
  if (
    !writable.includes(file) ||
    typeof source !== "string" ||
    (!overlap && observation.occurrences < 2) ||
    !block ||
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
  walkTree(program, (n) => {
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
  walkTree(owner.block, (n, p) => {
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
      n.loc && n.loc.start.line >= block.from && n.loc.end.line <= block.to &&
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
  if (unsupported || !mutation || !matches) return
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
  const changedBody = `{
${indent}  const ${job} = ${queue}.then(async () => ${source.slice(body.start, body.end)});
${indent}  ${queue} = ${job}.then(() => undefined, () => undefined);
${indent}  return ${job};
${indent}}`
  const before = source.slice(owner.declaration.start, owner.declaration.end)
  const after = opening + source.slice(owner.declaration.start, body.start) + changedBody + source.slice(body.end, owner.declaration.end)
  const content = source.slice(0, owner.declaration.start) + after + source.slice(owner.declaration.end)
  try {
    parse(content, { ecmaVersion: "latest", sourceType: "module" })
  } catch {
    return
  }
  return {
    file,
    kind: "serialize writer",
    changes: [{ before, after }],
    content,
  } satisfies Repair
}

type Verdict = { command: string; passed: boolean; receipt?: string; applicationExceptions: WriteObservation[] }

// Work on the captured branch source. Only return bytes that completed all registered checks.
export async function checkedAsyncRepair(
  files: Files, writable: readonly string[], facts: Facts | undefined, issues: WriteObservation[],
  verify: (files: Files, kind: string) => Promise<Verdict[]>,
) {
  if (facts?.runtime?.length || facts?.parser || facts?.endOfInput) return
  const overlap = facts?.loopback?.some(row => row.otherPending > 0) ?? false
  const startup = facts && initializationAlternative(files, writable, facts)
  let candidate = files
  const edits: Record<string, string> = {}
  const changes: Omit<Repair, "content">[] = []
  const checks: Verdict[] = []
  async function preview(option: Repair) {
    if (Buffer.byteLength(option.content) > 32768) return false
    edits[option.file] = option.content
    candidate = { ...candidate, [option.file]: option.content }
    changes.push({ file: option.file, kind: option.kind, changes: option.changes })
    const result = await verify(candidate, option.kind)
    checks.push(...result)
    return result.length > 0 && result.every(row => row.passed && !row.applicationExceptions.length)
  }

  const started = startup && await preview(startup)
  const observed = checks.flatMap(row => row.applicationExceptions)
  const alternatives = (source: Files, errors: WriteObservation[]) => errors.flatMap(issue => {
    const repair = privateWriterAlternative(source, writable, issue, overlap)
    return repair ? [repair] : []
  })
  const fresh = alternatives(candidate, observed)
  const writers = fresh.length ? fresh : alternatives(files, issues)
  if (writers.length === 1) {
    const writer = writers[0]
    // The original error can be intermittent. Carry its exact writer across the startup edit
    // only when the complete declaration is still present and unambiguous.
    if (!fresh.length && startup?.file === writer.file) {
      const source = candidate[writer.file]!
      const [{ before, after }] = writer.changes
      const at = source.indexOf(before)
      if (at < 0 || at !== source.lastIndexOf(before)) return
      writer.content = source.slice(0, at) + after + source.slice(at + before.length)
    }
    if (!await preview(writer)) return
    const repeat = await verify(candidate, writer.kind)
    if (!repeat.length || repeat.some(row => !row.passed || row.applicationExceptions.length)) return
    checks.push(...repeat)
  } else if (!started) return
  return { edits, changes, checks }
}
