import { parse, type AnyNode } from "acorn"
import { builtinReceiver, receiverRevision, type BuiltinReceiver } from "./builtin-receiver"
import type { checkContract } from "./check-contract"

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
  builtin?: BuiltinReceiver
}

export function lostObservedRole(previous: Facts, next: Facts) {
  const before = previous.locator
  const after = next.locator
  const caller = previous.progress
  if (!before || !after || !caller || caller.file !== next.progress?.file || caller.scope !== next.progress.scope) return
  if (!previous.sites.some(site => next.sites.some(current =>
    site.file === caller.file && current.file === site.file && current.line === site.line && current.text === site.text))) return
  if (before.required.role !== after.required.role || before.required.name !== after.required.name ||
    before.required.exact !== after.required.exact || before.reportedWithRole !== 1 || after.reportedWithRole !== 0) return
  return "the same public locator previously observed a control with the required role and now observes none"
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
  proposal: { body: string; imports: string[] } | { action: "bind_existing_builtin" },
  failure: string,
): RejectedStatement {
  const edit = "action" in proposal ? target.builtin! : proposal
  return {
    snapshot, file: target.file, start: target.start, end: target.end,
    body: edit.body, imports: edit.imports, failure: failure.slice(0, 1600),
  }
}

export function checkedRegression(
  candidate: string,
  observations: readonly { candidate: string; regression?: string; failure: string }[],
) {
  const previous = observations.findLast(row => row.candidate === candidate && row.regression)
  if (previous) return "This proposal repeated a previously checked regression. " + previous.regression + "\n" + previous.failure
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
  if (!runtime && tags.length < 2) return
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
  return selected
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
