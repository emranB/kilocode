import { isBuiltin } from "node:module"
import { parse, type AnyNode } from "acorn"
import type { checkContract } from "./check-contract"

type Facts = NonNullable<Awaited<ReturnType<typeof checkContract>>>
type Files = Record<string, string | null>
type Owner = { name: string; signature: string }
type Refactor = {
  id: string
  description: string
  importText: string
  before: string
  after: string
  start: number
  end: number
  callback?: { at: number; anchor: string; insert: string; shared: string[]; line: number }
}
export type RejectedStatement = {
  snapshot: string
  file: string
  start: number
  end: number
  failure: string
  body: string
  imports: string[]
  triedContext?: boolean
}
export type PrivateStatement = Owner & {
  file: string
  start: number
  end: number
  from: number
  to: number
  previousStatement: string
  importAt: number
  refactor?: Refactor
}

const functionType = (node: AnyNode) =>
  node.type === "ArrowFunctionExpression" || node.type === "FunctionExpression" || node.type === "FunctionDeclaration"
function children(node: AnyNode): AnyNode[] {
  return Object.values(node)
    .flatMap((value) => (Array.isArray(value) ? value : [value]))
    .filter(
      (value): value is AnyNode =>
        !!value && typeof value === "object" && typeof value.type === "string" && Number.isSafeInteger(value.start),
    )
}
function literals(node: AnyNode): string[] {
  if (functionType(node)) return []
  if (node.type === "Literal" && typeof node.value === "string") return [node.value]
  if (node.type === "TemplateElement") return [node.value.raw]
  return children(node).flatMap(literals)
}

type FunctionNode = Extract<AnyNode, { type: "FunctionDeclaration" | "FunctionExpression" | "ArrowFunctionExpression" }>
function walkTree(node: AnyNode, visit: (value: AnyNode, parent?: AnyNode) => void, parent?: AnyNode) {
  visit(node, parent)
  for (const child of children(node)) walkTree(child, visit, node)
}

function initializationAlternative(
  files: Files,
  writable: readonly string[],
  facts: Facts,
): PrivateStatement | undefined {
  const suggestions: PrivateStatement[] = []
  for (const observation of facts.ignoredLocalPromises ?? []) {
    const file = observation.callWhosePromiseIsDiscarded.file,
      source = files[file]
    if (typeof source !== "string" || !writable.includes(file)) continue
    let parsed: ReturnType<typeof parse>
    try {
      parsed = parse(source, { ecmaVersion: "latest", sourceType: "module", locations: true })
    } catch {
      continue
    }
    const producer = parsed.body
      .flatMap((n) =>
        n.type === "ExportNamedDeclaration" && n.declaration?.type === "FunctionDeclaration" ? [n.declaration] : [],
      )
      .find((f) => f.id?.name === observation.producer && !f.async)
    if (!producer) continue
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
      !(init as FunctionNode).async ||
      init.loc?.start.line !== observation.asyncDeclaration.line
    )
      continue
    const writes = new Set<string>()
    const excludeBindings = (node: AnyNode, excluded: Set<string>) =>
      walkTree(node, (n) => {
        // Ignore a name entirely if a nested declaration or parameter could shadow the outer binding.
        if (n.type === "VariableDeclarator" || n.type === "CatchClause" || functionType(n)) {
          const patterns =
            n.type === "VariableDeclarator" ? [n.id] : n.type === "CatchClause" ? [n.param] : (n as FunctionNode).params
          for (const pat of patterns)
            if (pat)
              walkTree(pat, (b) => {
                if (b.type === "Identifier") excluded.add(b.name)
              })
        }
      })
    const excluded = new Set<string>()
    excludeBindings(init, excluded)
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
        const fn = handler as FunctionNode
        if (!fn.async || fn === init || fn.body.type !== "BlockStatement" || !fn.body.loc) continue
        const shared = new Set<string>(),
          shadowed = new Set<string>()
        excludeBindings(fn, shadowed)
        walkTree(fn.body, (n, p) => {
          if (
            n.type === "Identifier" &&
            writes.has(n.name) &&
            !shadowed.has(n.name) &&
            !(p?.type === "MemberExpression" && p.property === n && !p.computed) &&
            !(p?.type === "Property" && p.key === n && !p.computed && !p.shorthand) &&
            !(p?.type === "AssignmentExpression" && p.left === n && p.operator === "=")
          )
            shared.add(n.name)
        })
        if (!shared.size) continue
        const at =
          fn.body.body.find((n) => !(n.type === "ExpressionStatement" && "directive" in n))?.start ?? fn.body.end - 1
        if (at <= initCall.end || !initCall.loc) continue
        let name = "initialization"
        while (new RegExp("\\b" + name + "\\b").test(source)) name += "Ready"
        const before = source.slice(initCall.start, initCall.end)
        const refactor = {
          id: "await-owned-initialization",
          description:
            "Private hypothesis: keep the public factory synchronous, retain the ignored local initialization promise, and await it before the returned object's callback reads the shared binding. Public verification will test whether ordering fixes the observed failure.",
          importText: "",
          before,
          after: "const " + name + " = " + source.slice(initCall.expression.start, initCall.expression.end) + ";",
          start: initCall.start,
          end: initCall.end,
          callback: {
            at,
            anchor: source.slice(at, at + 64),
            insert: "await " + name + ";\n",
            line: fn.body.loc.start.line,
            shared: [...shared],
          },
        }
        suggestions.push({
          file,
          name: observation.producer,
          signature: source.slice(producer.start, producer.body.start),
          start: initCall.start,
          end: initCall.end,
          from: initCall.loc.start.line,
          to: initCall.loc.end.line,
          previousStatement: before,
          importAt: 0,
          refactor,
        })
      }
    }
  }
  return suggestions.length === 1 ? suggestions[0] : undefined
}

export function privateStatement(files: Files, writable: readonly string[], facts?: Facts) {
  if (!facts || facts.parser || facts.endOfInput) return
  const runtime = facts.runtime?.find((r) => writable.includes(r.site.file))
  const tags = [
    ...new Set<string>(
      facts.nameSources?.flatMap((row) => [
        row.control.tag,
        ...row.labels.map((label: { tag: string }) => label.tag),
      ]) ?? [],
    ),
  ]
    .filter((tag) => /^[a-z][a-z0-9-]{0,39}$/.test(tag))
    .slice(0, 8)
  if (!runtime && tags.length < 2) return initializationAlternative(files, writable, facts)
  const matches: PrivateStatement[] = []
  for (const file of writable) {
    const source = files[file]
    if (
      typeof source !== "string" ||
      !/\.[cm]?js$/.test(file) ||
      (runtime &&
        (runtime.site.file !== file ||
          source.split(/\r?\n/)[runtime.site.line - 1]?.trim().slice(0, 360) !== runtime.site.text))
    )
      continue
    let program: ReturnType<typeof parse>
    try {
      program = parse(source, { ecmaVersion: "latest", sourceType: "module", locations: true, allowHashBang: true })
    } catch {
      continue
    }
    const names = new Set<string>()
    const requires: { node: AnyNode; specifier: string }[] = []
    const first = program.body.find((s) => !(s.type === "ExpressionStatement" && "directive" in s))
    const importAt = first?.start ?? source.length
    function walk(node: AnyNode, owner?: Owner, inCallback = false, declared?: string) {
      if (node.type === "Identifier") names.add(node.name)
      if (
        runtime &&
        node.type === "CallExpression" &&
        node.callee.type === "Identifier" &&
        node.callee.name === "require" &&
        node.arguments.length === 1 &&
        node.arguments[0].type === "Literal" &&
        typeof node.arguments[0].value === "string" &&
        isBuiltin(node.arguments[0].value) &&
        node.loc?.start.line === runtime.site.line
      )
        requires.push({ node, specifier: node.arguments[0].value })
      if (node.type === "VariableDeclarator" && node.id.type === "Identifier" && node.init && functionType(node.init)) {
        walk(node.id, owner, inCallback)
        walk(node.init, owner, inCallback, node.id.name)
        return
      }
      if (
        node.type === "FunctionDeclaration" ||
        node.type === "ArrowFunctionExpression" ||
        node.type === "FunctionExpression"
      ) {
        const name = declared ?? ("id" in node ? node.id?.name : undefined)
        if (name) {
          owner = { name, signature: source!.slice(node.start, node.body.start) }
          inCallback = false
        } else inCallback = true
      }
      if (owner && node.loc && (node.type === "ExpressionStatement" || node.type === "VariableDeclaration")) {
        const from = node.loc.start.line,
          to = node.loc.end.line
        const literalText = !runtime && tags.length ? literals(node).join("\n") : ""
        const bound = runtime
          ? !inCallback && from <= runtime.site.line && to >= runtime.site.line
          : tags.every((tag) => new RegExp("<" + tag + "(?:\\s|>)", "i").test(literalText))
        if (bound)
          matches.push({
            ...owner,
            file,
            start: node.start,
            end: node.end,
            from,
            to,
            previousStatement: source!.slice(node.start, node.end),
            importAt,
          })
      }
      for (const child of children(node)) walk(child, owner, inCallback)
    }
    walk(program)
    const offer =
      requires.length === 1 &&
      runtime &&
      /\brequire is not defined\b/.test(runtime.failure) &&
      (/\.mjs$/.test(file) ||
        program.body.some((s) => s.type === "ImportDeclaration" || s.type === "ExportNamedDeclaration"))
    if (offer) {
      const { node, specifier } = requires[0]
      const base =
        "builtin" +
        specifier.replace(/^node:/, "").replace(/(^|[^a-z0-9]+)([a-z0-9])/gi, (_, unused, c: string) => c.toUpperCase())
      let name = base
      for (let n = 2; names.has(name); n++) name = base + n
      for (const match of matches.filter((m) => m.file === file && m.start <= node.start && m.end >= node.end))
        match.refactor = {
          id: "import-checked-builtin",
          description:
            "Use an ES module namespace import for the built-in module loaded by this exact failing require call.",
          importText: "import * as " + name + " from " + JSON.stringify(specifier) + ";",
          before: source.slice(node.start, node.end),
          after: name,
          start: node.start,
          end: node.end,
        }
    }
  }
  if (!runtime && matches.length !== 1) return
  return matches.sort((a, b) => a.end - a.start - (b.end - b.start))[0]
}

/** Recognize complete, byte-identical neighboring statements supplied as context in a rejected replacement. */
export function contextRepair(
  target: PrivateStatement,
  files: Files,
  rejected: RejectedStatement,
  snapshot: string,
): Refactor | undefined {
  const source = files[target.file]
  if (
    typeof source !== "string" ||
    rejected.snapshot !== snapshot ||
    rejected.file !== target.file ||
    rejected.start !== target.start ||
    rejected.end !== target.end ||
    rejected.imports.length ||
    !/Identifier ['"][^'"]+['"] has already been declared/.test(rejected.failure) ||
    source.slice(target.start, target.end) !== target.previousStatement
  )
    return
  const options = { ecmaVersion: "latest", sourceType: "module", allowHashBang: true } as const
  try {
    // Verify the parser's duplicate-binding verdict on these candidate bytes independently of the check output.
    try {
      parse(source.slice(0, target.start) + rejected.body + source.slice(target.end), options)
      return
    } catch (error) {
      if (!(error instanceof SyntaxError) || !error.message.includes("has already been declared")) return
    }
    const before = parse(source, options)
    const proposal = parse(rejected.body, { ...options, allowReturnOutsideFunction: true }).body
    function siblings(node: AnyNode): AnyNode[] | undefined {
      if (
        (node.type === "Program" || node.type === "BlockStatement") &&
        node.body.some((s) => s.start === target.start && s.end === target.end)
      )
        return node.body
      for (const child of children(node)) {
        const found = siblings(child)
        if (found) return found
      }
    }
    const block = siblings(before)
    if (!block) return
    const index = block.findIndex((s) => s.start === target.start)
    const same = (a: AnyNode, b: AnyNode) => source.slice(a.start, a.end) === rejected.body.slice(b.start, b.end)
    let prefix = Math.min(8, index, proposal.length)
    while (prefix && !block.slice(index - prefix, index).every((s, i) => same(s, proposal[i]))) prefix--
    if (!prefix || !proposal.slice(0, prefix).some((s) => s.type === "VariableDeclaration" && s.kind !== "var")) return
    let suffix = Math.min(8, block.length - index - 1, proposal.length - prefix)
    while (
      suffix &&
      !block.slice(index + 1, index + 1 + suffix).every((s, i) => same(s, proposal[proposal.length - suffix + i]))
    )
      suffix--
    const remaining = proposal.slice(prefix, proposal.length - suffix)
    if (!remaining.length) return
    const body = rejected.body.slice(remaining[0].start, remaining.at(-1)!.end)
    parse(source.slice(0, target.start) + body + source.slice(target.end), options)
    return {
      id: "reuse-existing-context",
      description:
        "Use the rejected model replacement with its verbatim copies of the surrounding statements removed. The existing declarations and operations stay in place.",
      importText: "",
      before: target.previousStatement,
      after: body,
      start: target.start,
      end: target.end,
    }
  } catch {
    return
  }
}

export function applyPrivateStatement(target: PrivateStatement, files: Files, value: unknown) {
  const original = files[target.file]
  if (typeof original !== "string" || original.slice(target.start, target.end) !== target.previousStatement)
    throw new Error("The selected private statement changed before verification.")
  if (!value || typeof value !== "object") throw new Error("Missing private statement proposal.")
  let start = target.start,
    end = target.end,
    body: string,
    imports: string
  if ("codeAction" in value) {
    const action = target.refactor
    if (
      !action ||
      value.codeAction !== action.id ||
      Object.keys(value).length !== 1 ||
      original.slice(action.start, action.end) !== action.before
    )
      throw new Error("Unknown or stale code action.")
    start = action.start
    end = action.end
    body = action.after
    imports = action.importText ? action.importText + "\n" : ""
  } else {
    if (
      !("body" in value) ||
      typeof value.body !== "string" ||
      value.body.length > 128000 ||
      !("imports" in value) ||
      !Array.isArray(value.imports) ||
      value.imports.length > 3 ||
      !value.imports.every((s) => typeof s === "string" && s.length <= 500) ||
      Object.keys(value).some((k) => k !== "body" && k !== "imports")
    )
      throw new Error("Invalid private statement replacement.")
    body = value.body
    imports = value.imports.length ? value.imports.join("\n") + "\n" : ""
    if (
      imports &&
      parse(imports, { ecmaVersion: "latest", sourceType: "module" }).body.some((s) => s.type !== "ImportDeclaration")
    )
      throw new Error("Only import declarations can be added at the import location.")
  }
  if (target.importAt > start) throw new Error("Invalid private import location.")
  let trailing = original.slice(end)
  const extra = "codeAction" in value && target.refactor?.callback
  if (extra) {
    if (extra.at < end || original.slice(extra.at, extra.at + extra.anchor.length) !== extra.anchor)
      throw new Error("The private callback site changed.")
    trailing = original.slice(end, extra.at) + extra.insert + original.slice(extra.at)
  }
  const content =
    original.slice(0, target.importAt) + imports + original.slice(target.importAt, start) + body + trailing
  if (Buffer.byteLength(content) > 256000) throw new Error("Private statement result exceeds the source size limit.")
  return [{ path: target.file, content }]
}
