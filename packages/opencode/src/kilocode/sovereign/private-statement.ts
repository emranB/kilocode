import { parse, type AnyNode } from "acorn"
import { builtinReceiver, receiverRevision, type BuiltinReceiver } from "./builtin-receiver"
import { parameterLine, type checkContract } from "./check-contract"

type Facts = NonNullable<Awaited<ReturnType<typeof checkContract>>>
type Files = Record<string, string | null>
type Owner = { name: string; signature: string }
export type RejectedStatement = {
  snapshot: string
  file: string
  start: number
  end: number
  failure: string
  body: string
  imports: string[]
}
export type PrivateStatement = Owner & {
  file: string
  start: number
  end: number
  from: number
  to: number
  previousStatement: string
  importAt: number
  textValue?: { expected: string; observed: string; child: string; value: string; start: number; end: number; revision: string }
  builtin?: BuiltinReceiver
}

// Observe balanced plain element tags. Attributes and character references need a full HTML parser.
function literalElementText(expected: string) {
  const stack: string[] = [], elements: string[] = [], text: string[] = []
  for (const token of expected.split(/(<\/?[A-Za-z][A-Za-z0-9-]*>)/)) {
    const tag = /^<(\/?)([A-Za-z][A-Za-z0-9-]*)>$/.exec(token)
    if (!tag) {
      if (/[<>]|&(?:#x?[\da-f]+|[a-z][a-z0-9]*);/i.test(token)) return
      text.push(token)
      continue
    }
    const name = tag[2].toLowerCase()
    if (tag[1]) {
      if (stack.pop() !== name) return
    } else {
      if (!stack.length) elements.push(name)
      stack.push(name)
    }
  }
  if (!stack.length && elements.length) return { elements, text: text.join("") }
}

function observedHtmlText(target: PrivateStatement, source: string, facts: Facts) {
  const locator = facts.locator
  if (!locator || !locator.required.exact || locator.reportedWithRole !== 1 || locator.reportedWithExactName !== 0) return
  const fragment = literalElementText(locator.required.name)
  if (!fragment) return
  const names = facts.nameSources?.filter(item => item.role === locator.required.role && item.accessibleName === fragment.text)
  if (names?.length !== 1 || names[0].hasAriaLabel) return
  const name = names[0]
  const origins: { tag: string; children: string[] }[] = name.labelledBy.length ? name.labelledBy : name.labels.length ? name.labels : [name.control]
  if (origins.length !== 1 || origins[0].children.length !== fragment.elements.length ||
    origins[0].children.some((tag, index) => tag !== fragment.elements[index])) return
  const origin = origins[0]
  let statement: AnyNode
  try {
    const program = parse(target.previousStatement, { ecmaVersion: "latest", sourceType: "module" })
    if (program.body.length !== 1 || program.body[0].type !== "ExpressionStatement") return
    statement = program.body[0].expression
  } catch { return }
  if (statement.type !== "AssignmentExpression" || statement.operator !== "=" || statement.left.type !== "MemberExpression" ||
    statement.left.computed || statement.left.property.type !== "Identifier" || statement.left.property.name !== "innerHTML" ||
    statement.right.type !== "TemplateLiteral") return
  const template = statement.right
  let prefix = ""
  const values = template.expressions.flatMap((expression, index) => {
    prefix += template.quasis[index].value.cooked ?? ""
    const opening = /<([a-z][a-z0-9-]*)(?:\s+[^<>]*)?>\s*$/i.exec(prefix)
    const closing = /^\s*<\/([a-z][a-z0-9-]*)>/i.exec(template.quasis[index + 1].value.cooked ?? "")
    prefix += "value"
    if (opening?.[1].toLowerCase() !== origin.tag || closing?.[1].toLowerCase() !== origin.tag) return []
    return [{ start: target.start + expression.start, end: target.start + expression.end }]
  })
  if (values.length !== 1) return
  const [{ start, end }] = values
  return { expected: locator.required.name, observed: fragment.text, child: fragment.elements.join(", "), value: source.slice(start, end),
    start, end, revision: receiverRevision(source) }
}

// A logged error can point to a copied call whose text also exists inside a callback.
function parameterBoundCall(source: string, name: string, line: number, column: number) {
  let bound: boolean | undefined
  function visit(node: AnyNode, inScope: boolean) {
    if (!node.loc || line < node.loc.start.line || line > node.loc.end.line) return
    if (node.type === "CallExpression" && node.callee.type === "Identifier" && node.callee.name === name &&
        node.callee.loc?.start.line === line && node.callee.loc.start.column + 1 === column) bound = inScope
    if (node.type === "FunctionDeclaration" || node.type === "FunctionExpression" || node.type === "ArrowFunctionExpression") {
      visit(node.body, inScope || node.params.some(param => parameterLine(param, name) !== undefined))
      return
    }
    for (const child of children(node)) visit(child, inScope)
  }
  try {
    visit(parse(source, { ecmaVersion: "latest", sourceType: "module", locations: true }), false)
  } catch { return }
  return bound
}

export function samePublicFailure(previous: Facts, proposed: Facts, writable: readonly string[]) {
  return previous.failure === proposed.failure && previous.sites.some(left =>
    !writable.includes(left.file) && proposed.sites.some(right =>
      left.file === right.file && left.line === right.line && left.text === right.text))
}

export function newUnresolvedLine(previous: Facts, proposed: Facts, before: Files, after: Files, writable: readonly string[]) {
  if (!samePublicFailure(previous, proposed, writable)) return
  for (const issue of proposed.runtime ?? []) {
    const name = /^ReferenceError: ([\w$]+) is not defined$/.exec(issue.failure)?.[1]
    if (!name ||
      previous.runtime?.some(known => known.failure === issue.failure && known.site.file === issue.site.file)) continue
    const { file, line, text } = issue.site
    if (!writable.includes(file) || !text || typeof before[file] !== "string" || typeof after[file] !== "string") continue
    const original = before[file]!
    const updated = after[file]!
    const current = updated.split(/\r?\n/)[line - 1]
    if (current?.trim() !== text) continue
    const earlier = original.split(/\r?\n/)
    const matches = earlier.flatMap((row, index) => row.trim() === text ? [index] : [])
    if (matches.length) {
      if (matches.length !== 1 || !issue.column || !/\.[cm]?js$/.test(file)) continue
      const prior = matches[0]
      const indent = (row: string) => row.length - row.trimStart().length
      const priorColumn = issue.column - indent(current) + indent(earlier[prior])
      if (parameterBoundCall(original, name, prior + 1, priorColumn) !== true ||
          parameterBoundCall(updated, name, line, issue.column) !== false) continue
    }
    return "the changed source introduced " + issue.failure + " at " + file + ":" + line + " while the same public assertion still fails"
  }
}

export function lostObservedRole(previous: Facts, next: Facts) {
  const before = previous.locator
  const after = next.locator
  const caller = previous.progress
  if (!before || !after || !caller || caller.file !== next.progress?.file || caller.scope !== next.progress.scope) return
  if (!previous.sites.some(site => next.sites.some(current =>
    site.file === caller.file && current.file === site.file && current.line === site.line && current.text === site.text))) return
  if (before.required.role !== after.required.role || before.required.name !== after.required.name ||
    before.required.exact !== after.required.exact || before.reportedWithRole !== 1) return
  if (after.reportedWithRole === 0)
    return "the same public locator previously observed a control with the required role and now observes none"
  const site = previous.sites[0]
  const current = next.sites[0]
  const name = before.reportedNames[0]
  if (previous.requirement === next.requirement && previous.page?.location.path === next.page?.location.path &&
      site.file === current.file && site.line === current.line && site.text === current.text &&
      after.reportedWithRole === 1 && name?.trim() && after.reportedNames[0]?.trim() === "")
    return "the unique control for the same public locator previously had accessible name " + JSON.stringify(name) + " and now has an empty name"
}

// A control can appear before the wait for its exact name succeeds. Use this
// evidence to choose a repair page, without crediting a completed assertion.
export function recoveredLocator(parent: Facts | undefined, draft: Facts | undefined, checkFile: string) {
  const before = parent?.progress
  const after = draft?.progress
  if (!parent || !draft || !before || !after || before.file !== checkFile || after.file !== checkFile) return false
  const site = parent.sites[0]
  const sameWait = site?.file === checkFile && draft.sites[0]?.file === checkFile &&
    site.line === draft.sites[0].line && site.text === draft.sites[0].text
  return sameWait && before.steps.length === after.steps.length &&
    before.steps.every((step, index) => step.id === after.steps[index].id) && !!lostObservedRole(draft, parent)
}

export function statementScope(command: string, target: PrivateStatement) {
  return JSON.stringify([command, target.file, target.name, target.signature])
}

export function canWidenStatement(
  kind: string | undefined,
  scope: string | undefined,
  previousScope: string | undefined,
  alreadyWidened: boolean,
) {
  return kind === "public source selection" && !!scope && scope === previousScope && !alreadyWidened
}

export function statementRejection(
  target: PrivateStatement,
  snapshot: string,
  proposal: { body: string; imports: string[] } | { action: "bind_existing_builtin" } | { replacement: string },
  failure: string,
): RejectedStatement {
  const edit = "action" in proposal ? target.builtin! : "replacement" in proposal ? { body: proposal.replacement, imports: [] } : proposal
  return {
    snapshot, file: target.file, start: target.start, end: target.end,
    body: edit.body, imports: edit.imports, failure: failure.slice(0, 1600),
  }
}

export function checkedRegression(
  candidate: string,
  observations: readonly { candidate: string; regression?: string; failure: string; receipt?: string }[],
) {
  const previous = observations.findLast(row => row.candidate === candidate && row.regression)
  if (previous) return {
    receipt: previous.receipt,
    reason: "This proposal repeated a previously checked regression. " + previous.regression + "\n" + previous.failure,
  }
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

export function privateStatement(files: Files, writable: readonly string[], facts?: Facts, command?: string) {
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
  const checkSingleTag = !runtime && tags.length === 1 && facts.locator && literalElementText(facts.locator.required.name)
  if (!runtime && tags.length < 2 && !checkSingleTag) return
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
    const first = program.body.find((s) => !(s.type === "ExpressionStatement" && "directive" in s))
    const importAt = first?.start ?? source.length
    function walk(node: AnyNode, owner?: Owner, inCallback = false, declared?: string) {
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
  }
  if (!runtime && matches.length !== 1) return
  const selected = matches.sort((a, b) => a.end - a.start - (b.end - b.start))[0]
  if (selected && runtime && command?.startsWith("node --test ")) selected.builtin = builtinReceiver(files[selected.file]!, selected, runtime)
  if (selected && !runtime) selected.textValue = observedHtmlText(selected, files[selected.file]!, facts)
  if (checkSingleTag && !selected?.textValue) return
  return selected
}

// A page can anchor an exact edit only when it shows the complete, unique checked statement.
export function privatePageTextRepair(files: Files, writable: readonly string[], facts: Facts | undefined,
  file: string, page: { offset: number; text: string }) {
  if (!facts?.locator) return
  const target = privateStatement(files, writable, facts)
  if (!target?.textValue || target.file !== file || target.start < page.offset || target.end > page.offset + page.text.length) return
  const oldString = target.previousStatement
  const source = files[file]!
  if (source.indexOf(oldString) !== source.lastIndexOf(oldString)) return
  const { value, expected, observed, child } = target.textValue
  return { oldString, value, required: expected, observed, children: child }
}

export function applyPrivateStatement(target: PrivateStatement, files: Files, value: unknown) {
  const original = files[target.file]
  if (typeof original !== "string" || original.slice(target.start, target.end) !== target.previousStatement)
    throw new Error("The selected private statement changed before verification.")
  if (value && typeof value === "object" && "action" in value) {
    const choice = target.builtin
    if (value.action !== "bind_existing_builtin" || Object.keys(value).length !== 1 || !choice ||
        receiverRevision(original) !== choice.revision) throw new Error("The requested builtin repair is unavailable on this revision.")
    value = { body: choice.body, imports: choice.imports }
  }
  if (!value || typeof value !== "object") throw new Error("Missing private statement proposal.")
  if ("replacement" in value) {
    const field = target.textValue
    if (!field || Object.keys(value).length !== 1 || typeof value.replacement !== "string" || !value.replacement.trim() ||
      value.replacement.length > 128000 || receiverRevision(original) !== field.revision || original.slice(field.start, field.end) !== field.value)
      throw new Error("The proposed expression does not match the observed private source.")
    const expression = parse("(" + value.replacement + "\n)", { ecmaVersion: "latest", sourceType: "module" })
    if (expression.body.length !== 1 || expression.body[0].type !== "ExpressionStatement")
      throw new Error("Supply one complete JavaScript expression.")
    const content = original.slice(0, field.start) + value.replacement + original.slice(field.end)
    parse(content, { ecmaVersion: "latest", sourceType: "module", allowHashBang: true })
    if (Buffer.byteLength(content) > 256000) throw new Error("Private expression result exceeds the source size limit.")
    return [{ path: target.file, content }]
  }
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
  const imports = value.imports.length ? value.imports.join("\n") + "\n" : ""
  if (
    imports &&
    parse(imports, { ecmaVersion: "latest", sourceType: "module" }).body.some((s) => s.type !== "ImportDeclaration")
  )
    throw new Error("Only import declarations can be added at the import location.")
  if (target.importAt > target.start) throw new Error("Invalid private import location.")
  const content = original.slice(0, target.importAt) + imports + original.slice(target.importAt, target.start) +
    value.body + original.slice(target.end)
  if (Buffer.byteLength(content) > 256000) throw new Error("Private statement result exceeds the source size limit.")
  return [{ path: target.file, content }]
}
