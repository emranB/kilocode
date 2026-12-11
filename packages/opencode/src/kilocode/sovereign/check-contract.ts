import path from "node:path"
import { open } from "node:fs/promises"
import { createHash } from "node:crypto"
import {
  parse,
  type AnyNode,
  type ArrowFunctionExpression,
  type FunctionDeclaration,
  type FunctionExpression,
  type Pattern,
} from "acorn"
import { checkCalls, checkFault } from "./check-context"
import { workerFile } from "./worker-scope"

type Site = { file: string; line: number; text: string }
type Source = (file: string) => Promise<string | undefined>
type BrowserPage = { location: { path: string; query: boolean }; events: Record<string, string | number | boolean>[] }
type ElementShape = { tag: string; children: string[] }
function nameSources(output: string, controls: { role: string; name: string }[]) {
  const match = /^(?:# )?\[sovereign accessible name sources\] (\[[^\r\n]{0,7600}\])$/m.exec(output)
  if (!match) return
  const tag = (s: unknown): s is string => typeof s === "string" && /^[a-z][a-z0-9-]{0,39}$/.test(s)
  const shape = (s: unknown): s is ElementShape =>
    !!s &&
    typeof s === "object" &&
    "tag" in s &&
    tag(s.tag) &&
    "children" in s &&
    Array.isArray(s.children) &&
    s.children.length <= 5 &&
    s.children.every(tag)
  try {
    const rows: unknown = JSON.parse(match[1])
    if (!Array.isArray(rows) || rows.length > 3) return
    return rows.flatMap((row) => {
      if (
        !controls.some((c) => c.role === row?.role && c.name === row?.name) ||
        !Array.isArray(row.shapes) ||
        row.shapes.length > 2
      )
        return []
      return row.shapes.flatMap((s: Record<string, unknown>) => {
        if (
          !shape(s?.control) ||
          !Array.isArray(s.labels) ||
          s.labels.length > 3 ||
          !s.labels.every(shape) ||
          !Array.isArray(s.labelledBy) ||
          s.labelledBy.length > 3 ||
          !s.labelledBy.every(shape) ||
          typeof s.hasAriaLabel !== "boolean"
        )
          return []
        const onlyTags = (e: ElementShape) => ({ tag: e.tag, children: e.children })
        return [
          {
            role: String(row.role),
            accessibleName: String(row.name),
            control: onlyTags(s.control),
            labels: s.labels.map(onlyTags),
            labelledBy: s.labelledBy.map(onlyTags),
            hasAriaLabel: s.hasAriaLabel,
          },
        ]
      })
    })
  } catch {
    return
  }
}
export function reportedRoleMatch(output: string, controls: { role: string; name: string }[]) {
  const link =
    /waiting for getByRole\((['"])([a-z][a-z0-9-]*)\1,\s*\{\s*name:\s*(['"])([^'"\\\r\n]{1,160})\3,\s*exact:\s*true\s*\}\)/.exec(
      output,
    )
  if (!link) return
  const [, , role, , name] = link
  const matches = controls.filter((control) => control.role === role)
  return {
    required: { role, name, exact: true },
    reportedWithRole: matches.length,
    reportedWithExactName: matches.filter((control) => control.name === name).length,
    reportedNames: matches.map((control) => control.name).slice(0, 8),
  }
}
export function browserParserFailure(page?: BrowserPage, matchesPath?: (pathname: string) => boolean) {
  return page?.events.find(
    (event): event is typeof event & { path: string; line: number; detail: string } =>
      event.type === "exception" &&
      typeof event.path === "string" &&
      typeof event.line === "number" &&
      event.line > 0 &&
      typeof event.detail === "string" &&
      /^SyntaxError:/.test(event.detail) &&
      (!matchesPath || matchesPath(event.path)),
  )
}
const browserFields = new Set([
  "type",
  "method",
  "path",
  "query",
  "status",
  "line",
  "column",
  "detail",
  "name",
  "message",
])
function browserEvent(event: Record<string, unknown>) {
  const result: Record<string, string | number | boolean> = {}
  for (const [key, value] of Object.entries(event)) {
    if (!browserFields.has(key)) continue
    if (typeof value === "string") result[key] = value.slice(0, 180)
    else if (typeof value === "boolean" || (typeof value === "number" && Number.isSafeInteger(value)))
      result[key] = value
  }
  return result
}
const site = (file: string, lines: string[], index: number): Site => ({
  file,
  line: index + 1,
  text: lines[index].trim().slice(0, 360),
})

function completedOperations(file: string, source: string, line: number) {
  let block: { start: number; end: number; before: AnyNode[] } | undefined
  try {
    const visit = (node: AnyNode) => {
      if (!node.loc || node.loc.start.line > line || node.loc.end.line < line) return
      if (node.type === "BlockStatement" || node.type === "Program") {
        const at = node.body.findIndex((s) => s.loc && s.loc.start.line <= line && s.loc.end.line >= line)
        if (at >= 0) block = { start: node.start, end: node.end, before: node.body.slice(0, at) }
      }
      for (const value of Object.values(node))
        for (const child of Array.isArray(value) ? value : [value])
          if (child && typeof child === "object" && typeof child.type === "string") visit(child)
    }
    visit(parse(source, { ecmaVersion: "latest", sourceType: "module", locations: true }))
  } catch {
    return
  }
  if (!block) return
  const hash = (s: string) => createHash("sha256").update(s).digest("hex")
  const scopeStart = block.start
  const steps = block.before
    .flatMap((statement) => {
      if (!statement.loc) return []
      const expr = statement.type === "ExpressionStatement" ? statement.expression : undefined
      const asserted =
        expr?.type === "CallExpression" &&
        ((expr.callee.type === "Identifier" && expr.callee.name === "assert") ||
          (expr.callee.type === "MemberExpression" &&
            expr.callee.object.type === "Identifier" &&
            expr.callee.object.name === "assert"))
      const awaited =
        expr?.type === "AwaitExpression" ||
        (statement.type === "VariableDeclaration" &&
          statement.declarations.some((d) => d.init?.type === "AwaitExpression"))
      if (!asserted && !awaited) return []
      const text = source.slice(statement.start, statement.end)
      return [{ id: hash(JSON.stringify([statement.start - scopeStart, text])), line: statement.loc.start.line, text: text.slice(0, 230) }]
    })
    .slice(0, 32)
  return { file, scope: hash(source.slice(block.start, block.end)), steps }
}

export function namedProducer(source: string, symbol: string) {
  let producer: FunctionDeclaration | FunctionExpression | ArrowFunctionExpression | undefined
  try {
    for (const statement of parse(source, { ecmaVersion: "latest", sourceType: "module", locations: true }).body) {
      const node = statement.type === "ExportNamedDeclaration" ? statement.declaration : statement
      if (node?.type === "FunctionDeclaration" && node.id?.name === symbol) producer = node
      if (node?.type === "VariableDeclaration") {
        const value = node.declarations.find((d) => d.id.type === "Identifier" && d.id.name === symbol)?.init
        if (value?.type === "FunctionExpression" || value?.type === "ArrowFunctionExpression") producer = value
      }
      if (producer) break
    }
  } catch {
    return
  }
  return producer
}

/** Report observable call structure in the exact producer reached by this public check. */
function ignoredLocalPromises(file: string, source: string, symbol: string) {
  const producer = namedProducer(source, symbol)
  if (producer?.body.type !== "BlockStatement") return []
  const locals = new Map<string, number>()
  const lines = source.split(/\r?\n/)
  for (const statement of producer.body.body) {
    if (statement.type === "FunctionDeclaration" && statement.async && statement.id && statement.loc)
      locals.set(statement.id.name, statement.loc.start.line)
    if (statement.type === "VariableDeclaration" && statement.kind === "const")
      for (const d of statement.declarations) {
        if (
          d.id.type === "Identifier" &&
          d.loc &&
          (d.init?.type === "ArrowFunctionExpression" || d.init?.type === "FunctionExpression") &&
          d.init.async
        )
          locals.set(d.id.name, d.loc.start.line)
      }
  }
  return producer.body.body
    .flatMap((s) => {
      if (
        s.type !== "ExpressionStatement" ||
        !s.loc ||
        s.expression.type !== "CallExpression" ||
        s.expression.callee.type !== "Identifier"
      )
        return []
      const line = locals.get(s.expression.callee.name)
      if (!line || line >= s.loc.start.line) return []
      return [
        {
          producer: symbol,
          asyncDeclaration: site(file, lines, line - 1),
          callWhosePromiseIsDiscarded: site(file, lines, s.loc.start.line - 1),
        },
      ]
    })
    .slice(0, 4)
}

function producerSites(file: string, source: string, symbol: string): Site[] {
  const lines = source.split(/\r?\n/)
  const producer = namedProducer(source, symbol)
  if (!producer?.loc) return []
  const positions = new Set([producer.loc.start.line])
  if (producer.body.type === "BlockStatement") {
    const body = producer.body.body
    const receivers = new Set<string>()
    for (const statement of body) {
      if (statement.type !== "ReturnStatement" || !statement.loc) continue
      positions.add(statement.loc.start.line)
      if (statement.argument?.type === "Identifier") receivers.add(statement.argument.name)
    }
    for (const statement of body) {
      if (!statement.loc) continue
      if (
        statement.type === "VariableDeclaration" &&
        statement.declarations.some((d) => d.id.type === "Identifier" && receivers.has(d.id.name))
      )
        positions.add(statement.loc.start.line)
      if (statement.type !== "ExpressionStatement") continue
      const expr =
        statement.expression.type === "AwaitExpression" ? statement.expression.argument : statement.expression
      if (
        expr.type === "CallExpression" &&
        expr.callee.type === "MemberExpression" &&
        expr.callee.object.type === "Identifier" &&
        receivers.has(expr.callee.object.name)
      )
        positions.add(statement.loc.start.line)
    }
  } else if (producer.body.loc) positions.add(producer.body.loc.start.line)
  return [...positions]
    .slice(0, 8)
    .sort((a, b) => a - b)
    .map((n) => site(file, lines, n - 1))
}

type RuntimeScope = { start: number; end: number; async: boolean; header: string }
function unresolvedName(failure: string) {
  return /(?:\bReferenceError:\s*|^error:\s*['"])([A-Za-z_$][\w$]*) is not defined\b/.exec(failure)?.[1]
}
export function parameterLine(node: Pattern | null, name: string): number | undefined {
  if (!node) return
  switch (node.type) {
    case "Identifier":
      return node.name === name ? node.loc?.start.line : undefined
    case "AssignmentPattern":
      return parameterLine(node.left, name)
    case "RestElement":
      return parameterLine(node.argument, name)
    case "ObjectPattern":
      return node.properties
        .map((p) => parameterLine(p.type === "RestElement" ? p.argument : (p.value as Pattern), name))
        .find((n) => n !== undefined)
    case "ArrayPattern":
      return node.elements.map((e) => parameterLine(e, name)).find((n) => n !== undefined)
  }
}
function runtimeScope(file: string, source: string, line: number, failure: string) {
  const lines = source.split(/\r?\n/)
  const scopes: RuntimeScope[] = []
  const imports: Site[] = []
  const parameterBindings: (Site & { name: string; start: number; end: number; containsFailure: boolean })[] = []
  const missing = unresolvedName(failure)
  try {
    const program = parse(source, { ecmaVersion: "latest", sourceType: "module", locations: true })
    for (const statement of program.body)
      if (statement.type === "ImportDeclaration" && statement.loc && imports.length < 6)
        imports.push(site(file, lines, statement.loc.start.line - 1))
    function visit(value: unknown) {
      if (!value || typeof value !== "object" || !("type" in value) || !("loc" in value)) return
      const node = value as {
        type: string
        async?: boolean
        params?: Pattern[]
        loc: { start: { line: number }; end: { line: number } }
      }
      if (!node.loc) return
      const containsFailure = node.loc.start.line <= line && node.loc.end.line >= line
      if (!containsFailure && (!missing || parameterBindings.length >= 4)) return
      if (["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression"].includes(node.type)) {
        const bounds = { start: node.loc.start.line, end: node.loc.end.line }
        if (containsFailure)
          scopes.push({ ...bounds, async: node.async === true, header: lines[bounds.start - 1].trim().slice(0, 300) })
        if (missing && parameterBindings.length < 4)
          for (const parameter of node.params ?? []) {
            const at = parameterLine(parameter, missing)
            if (at) {
              parameterBindings.push({ ...site(file, lines, at - 1), name: missing, ...bounds, containsFailure })
              break
            }
          }
      }
      for (const child of Object.values(node)) {
        if (Array.isArray(child)) child.forEach(visit)
        else visit(child)
      }
    }
    visit(program)
  } catch {
    return
  }
  if (!imports.length && !scopes.length && !parameterBindings.length) return
  return {
    imports,
    scopes: scopes.slice(-2),
    parameterBindings,
    surrounding: lines
      .slice(Math.max(0, line - 3), line + 2)
      .map((_, i) => site(file, lines, Math.max(0, line - 3) + i)),
  }
}

async function loggedRuntimeErrors(command: string, output: string, root: string, read: Source) {
  const rows = output.split(/\r?\n/).map((line) => line.replace(/^#\s?/, ""))
  const seen = new Set<string>()
  const found: { failure: string; site: Site; column?: number; context?: ReturnType<typeof runtimeScope> }[] = []
  for (const [i, line] of rows.entries()) {
    const header = /(?:^|:\s+)((?:[A-Z]\w*Error|Error|Exception)(?:\s+\[[\w-]+\])?:\s*\S[^\r\n]{0,320})/.exec(
      line.trim(),
    )
    if (!header || !/^\s*at\s/.test(rows[i + 1] ?? "")) continue
    const trace = [header[1]]
    for (const frame of rows.slice(i + 1, i + 9)) {
      if (!/^\s*at\s/.test(frame)) break
      trace.push(frame)
    }
    const fault = checkFault(command, trace.join("\n"), root)
    if (!fault) continue
    const key = JSON.stringify([fault.detail, fault.file, fault.line])
    if (seen.has(key)) continue
    seen.add(key)
    // A receiver edit needs the faulting token, not an outer caller on the same line.
    const first = unresolvedName(fault.detail) && checkFault(command, trace.slice(0, 2).join("\n"), root)
    const column = first && first.file === fault.file && first.line === fault.line
      ? Number(trace[1]?.match(/:(\d+)\)?\s*$/)?.[1])
      : undefined
    const source = await read(fault.file)
    const lines = source?.split(/\r?\n/)
    if (source && lines && fault.line > 0 && fault.line <= lines.length)
      found.push({
        failure: fault.detail,
        ...(column ? { column } : {}),
        site: site(fault.file, lines, fault.line - 1),
        context: runtimeScope(fault.file, source, fault.line, fault.detail),
      })
    if (found.length >= 4 || seen.size >= 16) break
  }
  return found
}

// Resolve only named local imports actually present in the checked source.
// The reader is bound to the immutable input projection for this execution.
export async function checkContract(command: string, output: string, root: string, read: Source) {
  const fault = checkFault(command, output, root)
  if (!fault) return
  const evidence: {
    failure: string
    requirement?: string
    sites: Site[]
    setup?: Site[]
    producer?: Site[]
    errors?: string[]
    ignoredLocalPromises?: ReturnType<typeof ignoredLocalPromises>
    runtime?: Awaited<ReturnType<typeof loggedRuntimeErrors>>
    progress?: ReturnType<typeof completedOperations>
    loopback?: { seq: number; method: string; path: string; otherPending: number; status: number | string }[]
    parser?: { source: string; caret: string }
    endOfInput?: { file: string; line: number }
    controls?: { role: string; name: string }[]
    nameSources?: ReturnType<typeof nameSources>
    locator?: ReturnType<typeof reportedRoleMatch>
    page?: BrowserPage
  } = {
    failure: fault.detail,
    sites: [],
    ...(fault.requirement && { requirement: fault.requirement }),
    ...(fault.parser && { parser: fault.parser }),
  }
  const errors = new Set<string>()
  const nativeCodes = new Set<string>()
  for (const line of output.split(/\r?\n/)) {
    const native =
      /^\s*(?:#\s*)?(?:[^:\r\n]{1,110}:\s*)?\[((?:[A-Z]\w*Error|Error|Exception):\s*([A-Z][A-Z_0-9]+):\s*[^\r\n]{1,1400})\]\s*\{?\s*$/.exec(
        line,
      )
    if (!native) continue
    const pattern = native[1].split(/['"]/)[0]
    if (nativeCodes.has(pattern)) continue
    nativeCodes.add(pattern)
    errors.add(native[1].slice(0, 420))
    if (nativeCodes.size >= 4) break
  }
  for (const match of output.matchAll(
    /^\s*(?:#\s*)?(error:\s*[^\r\n]+|(?:[\w.]*Error|Exception)(?:\s+\[[\w-]+\])?:\s*[^\r\n]+)/gm,
  )) {
    errors.add(match[1].slice(0, 280))
    if (errors.size >= 6) break
  }
  if (errors.size) evidence.errors = [...errors]
  const runtime = await loggedRuntimeErrors(command, output, root, read)
  if (runtime.length) evidence.runtime = runtime
  const requests = [...output.matchAll(/^(?:# )?\[sovereign loopback requests\] (\[[^\r\n]{0,6500}\])$/gm)].at(-1)
  if (requests) {
    try {
      const rows = JSON.parse(requests[1])
      if (Array.isArray(rows) && rows.length <= 16)
        evidence.loopback = rows
          .filter(
            (r) =>
              Number.isSafeInteger(r?.seq) &&
              /^[A-Z]{1,12}$/.test(r.method) &&
              typeof r.path === "string" &&
              r.path.startsWith("/") &&
              !/[?#]/.test(r.path) &&
              Number.isSafeInteger(r.otherPending) &&
              (Number.isInteger(r.status) || r.status === "error"),
          )
          .map(({ seq, method, path, otherPending, status }) => ({
            seq,
            method,
            path: path.slice(0, 140),
            otherPending,
            status,
          }))
    } catch {
      /* Malformed diagnostic data is not a verification result. */
    }
  }
  if (/^(?:locator|page)\.\w+:/.test(fault.detail)) {
    const page = /^(?:# )?\[sovereign browser page\] (\{[^\r\n]{0,4096}\})$/m.exec(output)
    if (page) {
      try {
        const { location, events } = JSON.parse(page[1])
        if (
          typeof location?.path === "string" &&
          typeof location.query === "boolean" &&
          Array.isArray(events) &&
          events.length <= 6 &&
          events.every((event) => event && typeof event.type === "string")
        )
          evidence.page = {
            location: { path: location.path.slice(0, 140), query: location.query },
            events: events.map(browserEvent),
          }
      } catch {
        /* An incomplete observation cannot replace the check result. */
      }
    }
    const row = /^(?:# )?\[sovereign browser controls\] (\[[^\r\n]{0,16000}\])$/m.exec(output)
    if (row) {
      try {
        const value = JSON.parse(row[1])
        if (
          Array.isArray(value) &&
          value.length <= 24 &&
          value.every((c) => c && typeof c.role === "string" && typeof c.name === "string")
        )
          evidence.controls = value.map((c) => ({ role: c.role.slice(0, 20), name: c.name.slice(0, 120) }))
        if (evidence.controls) {
          evidence.locator = reportedRoleMatch(output, evidence.controls)
          evidence.nameSources = nameSources(output, evidence.controls)
        }
      } catch {
        /* Preserve the public check result if diagnostic output is incomplete. */
      }
    }
  }
  const context = await read(fault.file)
  if (!context) return
  const lines = context.split(/\r?\n/)
  const at = fault.line - 1
  if (fault.endOfInput && at >= 0 && at <= lines.length) {
    evidence.endOfInput = { file: fault.file, line: fault.line }
    for (let index = Math.max(0, at - 4); index <= Math.min(at, lines.length - 1); index++)
      evidence.sites.push(site(fault.file, lines, index))
    return evidence
  }
  if (at < 0 || at >= lines.length) return
  if (
    unresolvedName(fault.detail) &&
    !evidence.runtime?.some((row) => row.site.file === fault.file && row.site.line === fault.line)
  )
    (evidence.runtime ??= []).push({
      failure: fault.detail,
      site: site(fault.file, lines, at),
      context: runtimeScope(fault.file, context, fault.line, fault.detail),
    })
  evidence.sites.push(site(fault.file, lines, at))
  if (fault.outer) {
    const outer = fault.outer.file === fault.file ? lines : (await read(fault.outer.file))?.split(/\r?\n/)
    if (outer?.[fault.outer.line - 1]) evidence.sites.push(site(fault.outer.file, outer, fault.outer.line - 1))
  }
  const position = fault.outer ?? fault
  const sequence = position.file === fault.file ? context : await read(position.file)
  if (sequence) evidence.progress = completedOperations(position.file, sequence, position.line)
  if (fault.requirement && !fault.outer && /\b(?:assert|expect)\b/.test(lines[at])) {
    const numbered = new Map(lines.map((text, i) => [i + 1, text]))
    const window = [...numbered].filter(([n]) => n >= at - 3 && n <= at + 1)
    const { helpers, imports } = checkCalls(fault.file, numbered, window, true)
    const imported = imports[0]
    if (imported && helpers.length) {
      const implementation = await read(imported.file)
      const code = implementation?.split(/\r?\n/)
      const declaration = new RegExp(
        "^\\s*(?:export\\s+)?(?:default\\s+)?(?:(?:async\\s+)?function\\s+" +
          imported.name +
          "\\s*\\(|(?:const|let|var)\\s+" +
          imported.name +
          "\\s*=)",
      )
      const index = code?.findIndex((s) => declaration.test(s)) ?? -1
      if (code && index >= 0) {
        const promises = ignoredLocalPromises(imported.file, implementation!, imported.name)
        if (promises.length) evidence.ignoredLocalPromises = promises
        const setup = new Set(window.slice(0, -1).map(([n]) => n - 1))
        for (const [n, text] of helpers.slice(0, 3)) {
          setup.add(n - 1)
          for (const m of text.matchAll(/\{\s*([A-Za-z_]\w*)\s*\}/g)) {
            const binding = new RegExp("\\b(?:const|let)\\s+" + m[1] + "\\s*=")
            const previous = lines.slice(0, n - 1).findLastIndex((s) => binding.test(s))
            if (previous >= 0 && n - previous < 40) setup.add(previous)
          }
        }
        evidence.setup = [...setup].sort((a, b) => a - b).map((i) => site(fault.file, lines, i))
        for (let i = index; i < Math.min(index + 4, code.length); i++) evidence.setup.push(site(imported.file, code, i))
      }
    }
  }
  // Identify the receiver named in the runtime error, then follow its local
  // construction to the definition used by this public check.
  const failedMethod =
    /^(?:locator|page)\.(\w+):/.exec(fault.detail)?.[1] ??
    /Cannot read properties of (?:undefined|null) \(reading ['"]([A-Za-z_]\w*)['"]\)/.exec(fault.detail)?.[1]
  const observedCaller =
    failedMethod && new RegExp("\\b([A-Za-z_]\\w*)\\." + failedMethod + "\\s*\\(").exec(lines[at])?.[1]
  const receiver = /\b([A-Za-z_]\w*)\.[A-Za-z_]\w* is not a function\b/.exec(fault.detail)?.[1] || observedCaller
  if (!receiver) return evidence
  const binding = new RegExp("\\b" + receiver + "\\s*=\\s*(?:await\\s+)?([A-Za-z_]\\w*(?:\\.[A-Za-z_]\\w*)*)\\s*\\(")
  let factory: string | undefined
  for (let index = at; index >= Math.max(0, at - 80); index--) {
    const match = binding.exec(lines[index])
    if (!match) continue
    factory = match[1]
    if (index !== at) evidence.sites.push(site(fault.file, lines, index))
    break
  }
  if (!factory) return evidence
  for (const match of context.matchAll(/\bimport\s*\{([^{}]{1,700})\}\s*from\s*["'](\.[^"'\r\n]+)["']/g)) {
    const symbol = match[1]
      .split(",")
      .map((s) => s.trim().split(/\s+as\s+/))
      .find(([name, alias]) => (alias ?? name) === factory)?.[0]
    if (!symbol || !/^[A-Za-z_]\w*$/.test(symbol)) continue
    const file = path.posix.normalize(path.posix.join(path.posix.dirname(fault.file), match[2]))
    const implementation = await read(file)
    if (!implementation) continue
    const code = implementation.split(/\r?\n/)
    const declaration = new RegExp(
      "^\\s*(?:export\\s+)?(?:default\\s+)?(?:(?:async\\s+)?function\\s+" +
        symbol +
        "\\s*\\(|(?:const|let|var)\\s+" +
        symbol +
        "\\s*=)",
    )
    const index = code.findIndex((line) => declaration.test(line))
    if (index >= 0) {
      evidence.sites.push(site(file, code, index))
      const producer = producerSites(file, implementation, symbol)
      if (producer.length) evidence.producer = producer
    }
    break
  }
  return evidence
}

export function projectedSource(fd: number): Source {
  return async (file) => {
    try {
      if (!/\.[cm]?js$/.test(file)) return
      const relative = workerFile(file)
      await using handle = await open(path.join("/proc/self/fd", String(fd), relative), "r")
      const stat = await handle.stat()
      if (!stat.isFile() || stat.size > 256_000) return
      return await handle.readFile("utf8")
    } catch {
      return
    }
  }
}
