import { parse, type AnyNode, type ObjectExpression } from "acorn"
import { createHash } from "node:crypto"

type Files = Readonly<Record<string, string | null>>
export type RecordReview = {
  kind: "returned-record" | "input-type"
  file: string
  snapshot: string
  start: number
  end: number
  before: string
  context: string
  fields: string[]
  requirements: string
  relatedReturns: string[]
  serialized?: true
  missingFields?: string[]
  collection?: { record: string; insertion: string; otherResults: string[] }
}

const simple = /^[A-Za-z_$][\w$]*$/
const walk = (node: AnyNode, visit: (node: AnyNode, parents: AnyNode[]) => void, parents: AnyNode[] = []) => {
  visit(node, parents)
  for (const child of Object.values(node).flatMap((value) => (Array.isArray(value) ? value : [value])))
    if (child && typeof child === "object" && typeof child.type === "string")
      walk(child as AnyNode, visit, [...parents, node])
}

function plainFields(node: ObjectExpression) {
  const keys: string[] = []
  for (const prop of node.properties) {
    if (
      prop.type !== "Property" ||
      prop.kind !== "init" ||
      prop.method ||
      prop.computed ||
      prop.key.type !== "Identifier" ||
      !simple.test(prop.key.name) ||
      Object.hasOwn(Object.prototype, prop.key.name) ||
      keys.includes(prop.key.name)
    )
      return []
    keys.push(prop.key.name)
  }
  return keys
}

function jsonArgument(call?: AnyNode) {
  if (
    call?.type === "CallExpression" && !call.optional && call.arguments.length === 1 &&
    call.callee.type === "MemberExpression" && !call.callee.computed && !call.callee.optional &&
    call.callee.object.type === "Identifier" && call.callee.object.name === "JSON" &&
    call.callee.property.type === "Identifier" && call.callee.property.name === "stringify"
  ) return call.arguments[0]
}

// Review only public shape declarations from granted prose and the worker request.
// Do not interpret an illustrative JSON object in arbitrary code as a public schema.
export function publicRecordReviews(
  files: Files,
  writable: readonly string[],
  context: readonly string[],
  request: string,
): RecordReview[] {
  const documents = context
    .filter((name) => /\.(?:md|rst|txt)$/i.test(name))
    .map((name) => files[name])
    .filter((v): v is string => !!v)
  const requirements = [request, ...documents].join("\n")
  if (requirements.length > 10000) return []
  const shapes = [
    ...requirements.matchAll(
      /\b(?:is|shape(?:\s+is)?|fields?(?:\s+are)?|contains|has|returns?)\s*[:=]?\s*`?\{\s*([\w$]+(?:\s*,\s*[\w$]+){1,15})\s*\}/gi,
    ),
  ].map((match) => match[1].split(",").map((key) => key.trim()))
  if (!shapes.length) return []
  // A documented summary or visibility boundary can belong to one of several
  // operations. Without an unambiguous binding, leave projections unchanged.
  const limitedReturn =
    requirements.split(/[.!?\n]/).some((sentence) => {
      const action = /\b(?:return\w*|respond\w*|repl(?:y|ies)|response|output)\b/i.exec(sentence)
      if (!action) return false
      const restriction =
        /\b(?:only|exactly|just|solely|exclusively|acknowledge?ment|summary|subset|omit\w*|exclud\w*|redact\w*|private|confidential|internal)\b/i
      return (
        restriction.test(sentence.slice(action.index)) ||
        /\b(?:only|exactly|solely|exclusively|summary|acknowledge?ment|redacted|private|internal)\s*$/i.test(
          sentence.slice(0, action.index),
        )
      )
    }) || /\b(?:never|must not|do not|don't)\s+(?:expose|publish|disclose|serialize|return)\b/i.test(requirements)
  const results: RecordReview[] = []
  for (const file of writable) {
    const source = files[file]
    if (!source || !/\.[cm]?js$/i.test(file) || source.length > 140000) continue
    let ast: ReturnType<typeof parse>
    try {
      ast = parse(source, { ecmaVersion: "latest", sourceType: "module" })
    } catch {
      continue
    }
    const slice = (n: AnyNode) => source.slice(n.start, n.end)
    const relatedReturns: string[] = []
    const resultExpressions: { source: string; base: string }[] = []
    const declarations = new Map<string, number>()
    const proposals: RecordReview[] = []
    walk(ast, (node, parents) => {
      const parent = parents.at(-1)
      if (
        (node.type === "VariableDeclarator" && node.id.type === "Identifier") ||
        (node.type === "Identifier" &&
          parent &&
          (parent.type === "FunctionExpression" ||
            parent.type === "ArrowFunctionExpression" ||
            parent.type === "FunctionDeclaration") &&
          parent.params.some((p) => p === node))
      ) {
        const name = node.type === "VariableDeclarator" ? (node.id as { name: string }).name : node.name
        declarations.set(name, (declarations.get(name) ?? 0) + 1)
      }
      const scope = parents.findLast((n) => n.type === "BlockStatement" || n.type === "Program")
      const emit = (kind: RecordReview["kind"], fields: string[]) => {
        if (proposals.length >= 4 || node.end - node.start > 650) return
        const lines = source.split("\n")
        const row = source.slice(0, node.start).split("\n").length - 1
        proposals.push({
          kind,
          file,
          snapshot: createHash("sha256").update(source).digest("hex"),
          start: node.start,
          end: node.end,
          before: slice(node),
          fields,
          requirements,
          relatedReturns,
          context: lines
            .slice(Math.max(0, row - 10), row + 8)
            .join("\n")
            .slice(0, 2000),
        })
      }
      // A truthy coercion accepts non-string JSON inputs in a string-only field.
      if (
        node.type === "ConditionalExpression" &&
        node.test.type === "MemberExpression" &&
        !node.test.computed &&
        node.test.object.type === "Identifier" &&
        node.test.property.type === "Identifier" &&
        node.alternate.type === "Literal" &&
        node.alternate.value === "" &&
        node.consequent.type === "CallExpression" &&
        node.consequent.arguments.length === 0 &&
        node.consequent.callee.type === "MemberExpression" &&
        !node.consequent.callee.computed &&
        node.consequent.callee.property.type === "Identifier" &&
        node.consequent.callee.property.name === "trim"
      ) {
        const field = node.test.property.name,
          receiver = node.consequent.callee.object
        if (
          !simple.test(field) ||
          !shapes.some((shape) => shape.includes(field)) ||
          receiver.type !== "CallExpression" ||
          receiver.callee.type !== "Identifier" ||
          receiver.callee.name !== "String" ||
          receiver.arguments.length !== 1 ||
          slice(receiver.arguments[0]) !== slice(node.test)
        )
          return
        const quoted = field.replace(/\$/g, "\\$")
        if (
          !new RegExp(
            "\\bstring\\s+[`\x22']?" +
              quoted +
              "\\b|\\b" +
              quoted +
              "[`\x22']?\\s+(?:(?:must|should)\\s+be\\s+|is\\s+|:\\s*)a?\\s*string\\b",
            "i",
          ).test(requirements)
        )
          return
        emit("input-type", [field])
        return
      }
      const serialized = !!parent && jsonArgument(parent) === node
      const envelope = parents.at(-2)
      const output =
        serialized &&
        (envelope?.type === "ReturnStatement" ||
          (envelope?.type === "CallExpression" &&
            envelope.callee.type === "MemberExpression" &&
            !envelope.callee.computed &&
            envelope.callee.property.type === "Identifier" &&
            ["end", "send"].includes(envelope.callee.property.name)))
      if (output || (parent?.type === "ReturnStatement" && parent.argument === node)) {
        if (
          relatedReturns.length < 32 &&
          (serialized || node.type === "ObjectExpression" || node.type === "Identifier")
        )
          relatedReturns.push(slice(parent).slice(0, 220))
        const base =
          node.type === "Identifier"
            ? node.name
            : node.type === "MemberExpression" && node.computed && node.object.type === "Identifier"
              ? node.object.name
              : undefined
        if (base && resultExpressions.length < 64) resultExpressions.push({ base, source: slice(parent).slice(0, 220) })
      }
      if (
        limitedReturn ||
        (!output && parent?.type !== "ReturnStatement") ||
        node.type !== "ObjectExpression" ||
        !scope ||
        (scope.type !== "BlockStatement" && scope.type !== "Program")
      )
        return
      const keys = plainFields(node)
      if (!keys.length) return
      const bindings = node.properties.flatMap((prop) =>
        prop.type === "Property" &&
        prop.value.type === "MemberExpression" &&
        !prop.value.computed &&
        prop.value.object.type === "Identifier" &&
        prop.value.property.type === "Identifier" &&
        prop.key.type === "Identifier" &&
        prop.key.name === prop.value.property.name
          ? [prop.value.object.name]
          : [],
      )
      if (!bindings.length || new Set(bindings).size !== 1) return
      const binding = bindings[0]
      const def = scope.body.flatMap((stmt) =>
        stmt.type === "VariableDeclaration" && stmt.kind === "const" && stmt.end <= node.start
          ? stmt.declarations.filter((d) => d.id.type === "Identifier" && d.id.name === binding)
          : [],
      )
      if (def.length !== 1 || def[0].init?.type !== "ObjectExpression") return
      const declared = plainFields(def[0].init)
      const matching = shapes.find(
        (shape) =>
          shape.length === declared.length &&
          new Set(shape).size === shape.length &&
          shape.every((key) => declared.includes(key)),
      )
      if (!matching || !keys.every((key) => matching.includes(key)) || matching.length === keys.length) return
      emit("returned-record", matching)
      const review = proposals.at(-1)
      if (!review || review.start !== node.start) return
      if (serialized) review.serialized = true
      review.missingFields = matching.filter((key) => !keys.includes(key))
      for (const statement of scope.body) {
        if (statement.start <= def[0].end || statement.end >= node.start || statement.type !== "ExpressionStatement")
          continue
        const call = statement.expression
        if (
          call.type === "CallExpression" &&
          call.arguments.length === 1 &&
          call.arguments[0].type === "Identifier" &&
          call.arguments[0].name === binding &&
          call.callee.type === "MemberExpression" &&
          !call.callee.computed &&
          call.callee.object.type === "Identifier" &&
          call.callee.property.type === "Identifier" &&
          call.callee.property.name === "push"
        ) {
          review.collection = {
            record: slice(def[0]).slice(0, 500),
            insertion: slice(call),
            otherResults: [call.callee.object.name],
          }
        }
      }
    })
    for (const proposal of proposals) {
      proposal.relatedReturns = relatedReturns.filter((row) => !/\berror\s*:/i.test(row)).slice(-10)
      if (proposal.collection) {
        const name = proposal.collection.otherResults[0]
        const peers =
          declarations.get(name) === 1 ? resultExpressions.filter((r) => r.base === name).map((r) => r.source) : []
        if (peers.length) proposal.collection.otherResults = peers
        else delete proposal.collection
      }
      results.push(proposal)
    }
  }
  return results.slice(0, 4)
}

function recordReplacement(review: RecordReview, replacement: string): { expression: string } | { issue: string } {
  const expected = review.kind === "returned-record"
    ? "Supply one object expression with all declared public fields: " + review.fields.join(", ")
    : "Supply one expression that preserves valid string inputs and the surrounding validation."
  if (replacement.length > 2000) return { issue: expected }
  try {
    const wrapped = "(" + replacement + "\n)"
    const { body } = parse(wrapped, { ecmaVersion: "latest", sourceType: "module" })
    if (body.length !== 1 || body[0].type !== "ExpressionStatement") return { issue: expected }
    let expression = body[0].expression
    if (review.kind === "returned-record") {
      // A reviewer may repeat the serializer that already encloses this span.
      const argument = review.serialized && jsonArgument(expression)
      if (argument && argument.type === "ObjectExpression") {
        expression = argument
        replacement = wrapped.slice(argument.start, argument.end)
      }
      if (expression.type !== "ObjectExpression") return { issue: expected }
      const keys = plainFields(expression)
      if (keys.length !== review.fields.length || !review.fields.every((key) => keys.includes(key))) return { issue: expected }
    } else if (expression.type === "Literal" && expression.value === null) {
      return { issue: "The JavaScript expression null discards every input. " + expected }
    }
    return { expression: replacement }
  } catch {
    return { issue: expected }
  }
}

type RejectedExpression = { replacement: string; issue: string }

// An actual abstention has no replacement. Only retry a concrete, invalid edit.
export async function reviewedRecordChoice(
  review: RecordReview,
  retry: boolean,
  ask: (previous?: RejectedExpression) => Promise<string | undefined>,
) {
  const first = await ask()
  if (!first || !retry) return first
  const result = recordReplacement(review, first)
  return "issue" in result ? ask({ replacement: first, issue: result.issue }) : first
}

// Only apply an expression authored for this observed source and its declared public fields.
export function applyRecordReviews(files: Files, reviews: RecordReview[], choices: readonly (string | undefined)[]) {
  const changed: Record<string, string> = Object.create(null)
  for (const r of [...reviews].sort((a, b) => b.start - a.start)) {
    const replacement = choices[reviews.indexOf(r)]?.trim()
    if (!replacement) continue
    const result = recordReplacement(r, replacement)
    if ("issue" in result || result.expression === r.before) continue
    if (typeof files[r.file] !== "string" || createHash("sha256").update(files[r.file]!).digest("hex") !== r.snapshot)
      throw new Error("The reviewed private source changed")
    const source = changed[r.file] ?? files[r.file]
    if (typeof source !== "string" || source.slice(r.start, r.end) !== r.before)
      throw new Error("The reviewed private source changed")
    changed[r.file] = source.slice(0, r.start) + result.expression + source.slice(r.end)
  }
  return changed
}
