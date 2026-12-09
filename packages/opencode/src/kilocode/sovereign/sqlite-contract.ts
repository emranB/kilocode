import path from "node:path"
import type { JSONSchema7 } from "ai"
import type { MessageV2 } from "@/session/message-v2"

const kinds = ["not_null", "unique", "nonnegative", "foreign_key"] as const
export type SqliteSchemaPlan = {
  version: number
  unsupportedCli?: { file: string; version: number; repeatNoop?: true }
  constraints: readonly {
    table: string
    column: string
    kind: (typeof kinds)[number]
    refTable?: string
    refColumn?: string
  }[]
}

export function sqliteModule(command: string) {
  return /^python3? -m unittest ([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*)$/.exec(command)?.[1]
}

export function sqliteRequirements(
  root: string,
  command: string,
  parts: MessageV2.ToolPart[],
  pinned: Record<string, string>,
) {
  const module = sqliteModule(command)
  if (!module) return
  const test = module.replaceAll(".", "/") + ".py"
  const docs = new Map<string, string>()
  let caller: string | undefined
  for (const part of parts) {
    if (part.tool !== "read" || part.state.status !== "completed" || typeof part.state.input.filePath !== "string")
      continue
    const target = path.resolve(root, part.state.input.filePath)
    const relative = path.relative(root, target)
    if (!relative || path.isAbsolute(relative) || relative === ".." || relative.startsWith(".." + path.sep)) continue
    const file = relative.split(path.sep).join("/")
    const display = part.state.metadata.display
    const expected = Object.hasOwn(pinned, file) ? pinned[file] : undefined
    if (!expected || display?.sourceHash !== expected || typeof display.text !== "string" || display.truncated) continue
    if (
      display.path !== undefined &&
      (typeof display.path !== "string" || path.relative(target, path.resolve(root, display.path)) !== "")
    )
      continue
    if (file === test && /\b(?:import sqlite3|from sqlite3 import)\b/.test(display.text)) caller = display.text
    if (
      /\.(?:md|txt|rst)$/i.test(file) &&
      /\b(?:schema|table)\b/i.test(display.text) &&
      /\b(?:not null|uniqueness|unique|nonnegative|non-negative|foreign key|references)\b/i.test(display.text)
    )
      docs.set(file, display.text)
  }
  if (caller && docs.size) return { module, caller, docs: Object.fromEntries(docs) }
}

export function sqliteEvidence(documents: Record<string, string>) {
  const evidence: { id: number; file: string; line: number; text: string }[] = []
  for (const [file, content] of Object.entries(documents).sort(([a], [b]) => a.localeCompare(b))) {
    for (const [index, line] of content.split(/\r?\n/).entries()) {
      for (const piece of line.split(/(?<=[.!?])\s+(?=\S)/)) {
        const text = piece.trim()
        if (text.length >= 3 && text.length <= 700 && evidence.length < 128)
          evidence.push({ id: evidence.length + 1, file, line: index + 1, text })
      }
    }
  }
  return evidence
}

export function sqlitePlanSchema(references: ReturnType<typeof sqliteEvidence>): JSONSchema7 {
  const id = { type: "string" as const, pattern: "^[A-Za-z_][A-Za-z0-9_]{0,63}$" }
  return {
    type: "object",
    required: ["version", "constraints"],
    additionalProperties: false,
    properties: {
      version: { type: "integer", minimum: 0, maximum: 2147483647 },
      constraints: {
        type: "array",
        minItems: 1,
        maxItems: 32,
        items: {
          type: "object",
          additionalProperties: false,
          required: ["table", "column", "kind", "sourceRef"],
          properties: {
            table: id,
            column: id,
            kind: { type: "string", enum: [...kinds] },
            sourceRef: { type: "integer", enum: references.map((row) => row.id) },
            refTable: id,
            refColumn: id,
          },
        },
      },
    },
  }
}

// A sentence may name multiple fields with different constraints. Require
// the numeric property to be attached to this column, including SQL CHECK
// syntax and ordinary singular/plural spellings in the published prose.
function columnPattern(column: string) {
  const last = column.split("_").at(-1)!
  const plural = /[^aeiou]y$/i.test(last)
    ? column.slice(0, -1) + "ies"
    : /(?:s|x|z|ch|sh)$/i.test(last)
      ? column + "es"
      : column + "s"
  return "(?:" + [column, plural].map((word) => word.replaceAll("_", "[_ ]")).join("|") + ")"
}

function nonnegativeColumn(quote: string, column: string) {
  const name = columnPattern(column)
  const bound = new RegExp("\\b" + name + "\\b\\s*>=\\s*0\\b|\\b0\\s*<=\\s*" + name + "\\b", "i")
  if (bound.test(quote)) return true
  const attribute = (term: string) =>
    new RegExp(
      "\\b" +
        term +
        "\\s+(?:(?:values?|numbers?)\\s+(?:of|for|in)\\s+)?" +
        name +
        "\\b|\\b" +
        name +
        "\\b\\s+(?:(?:values?|must|shall|may|can|is|are|be|not|never|remain|stay)\\s+){0,5}" +
        term +
        "\\b",
      "i",
    )
  if (attribute("non[- ]?negative").test(quote)) return true
  return (
    /\b(?:reject(?:s|ed)?|invalid|forbid(?:den)?|prohibit(?:ed)?|disallow(?:ed)?|cannot|never|no|not)\b/i.test(quote) &&
    attribute("negative").test(quote)
  )
}

// Supplemental probes should assert only field relationships the citation actually states.
function citesConstraint(quote: string, row: SqliteSchemaPlan["constraints"][number]) {
  const field = "\\b" + row.column + "\\b"
  const type = "(?:\\s+(?:INTEGER|TEXT|REAL|BLOB|NUMERIC))?"
  if (row.kind === "foreign_key") {
    const key = "(?:" + field + type + "(?:\\s+NOT\\s+NULL)?|FOREIGN\\s+KEY\\s*\\(\\s*" + field + "\\s*\\))"
    const target = "\\b" + row.refTable + "\\s*\\(\\s*" + row.refColumn + "\\s*\\)"
    return new RegExp(key + "\\s+REFERENCES\\s+" + target, "i").test(quote)
  }
  if (row.kind === "nonnegative") return nonnegativeColumn(quote, row.column)
  const property = row.kind === "unique" ? "unique" : "(?:not\\s+null|non[- ]null|required)"
  const qualified = new RegExp(
    field +
      type +
      (row.kind === "unique" ? "(?:\\s+NOT\\s+NULL)?" : "") +
      "\\s+(?:(?:is|are|must be|shall be)\\s+)?" +
      property +
      "\\b|\\b" +
      property +
      "\\s+" +
      field,
    "i",
  )
  const unique = new RegExp("\\bUNIQUE\\s*\\(\\s*" + field + "\\s*\\)", "i")
  const duplicate = new RegExp("\\b(?:duplicate|repeated)\\s+(?:\\w+\\s+)?" + columnPattern(row.column) + "\\b", "i")
  return quote.split(/[,;]|\b(?:but|whereas|however)\b/i).some((clause) => {
    if (
      /\b(?:never|without|not|no|optional|permit(?:ted)?|allow(?:ed)?)\b/i.test(clause.replace(/\bnot\s+null\b/gi, ""))
    )
      return false
    if (qualified.test(clause)) return true
    return (
      row.kind === "unique" &&
      (unique.test(clause) ||
        (/\b(?:reject|forbid|disallow|prohibit)(?:s|ted|ed)?\b/i.test(clause) && duplicate.test(clause)))
    )
  })
}

export function validatedSqlitePlan(output: string, documents: Record<string, string>): SqliteSchemaPlan | undefined {
  let value
  try {
    value = JSON.parse(output)
  } catch {
    return
  }
  const docs = Object.values(documents).join("\n")
  if (
    !Number.isInteger(value?.version) ||
    value.version < 0 ||
    value.version > 2147483647 ||
    !new RegExp("\\b(?:v(?:ersion)?\\s*|user_version\\s*=\\s*)" + value.version + "\\b", "i").test(docs) ||
    !Array.isArray(value.constraints) ||
    value.constraints.length > 32
  )
    return
  const identifier = (x: unknown) =>
    typeof x === "string" && /^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(x) && new RegExp("\\b" + x + "\\b", "i").test(docs)
  const references = sqliteEvidence(documents)
  const result: SqliteSchemaPlan["constraints"][number][] = []
  for (const c of value.constraints) {
    if (!c || !identifier(c.table) || !identifier(c.column) || !kinds.includes(c.kind)) continue
    const citation =
      c.sourceRef === undefined && typeof c.quote === "string" && c.quote.trim().length >= 3
        ? references.filter((row) => row.text.toLowerCase().includes(c.quote.toLowerCase()))
        : references.filter((row) => row.id === c.sourceRef)
    if (citation.length !== 1) continue
    const row: SqliteSchemaPlan["constraints"][number] = { table: c.table, column: c.column, kind: c.kind }
    if (c.kind === "foreign_key") {
      if (!identifier(c.refTable) || !identifier(c.refColumn)) continue
      row.refTable = c.refTable
      row.refColumn = c.refColumn
    }
    if (citesConstraint(citation[0].text, row) && !result.some((x) => JSON.stringify(x) === JSON.stringify(row)))
      result.push(row)
  }
  if (result.length) return { version: value.version, constraints: result }
}

export function documentedUnsupportedCli(documents: Record<string, string>, caller: string, target: number) {
  if (target < 1 || target >= 2147483647) return
  for (const text of Object.values(documents)) {
    if (
      !/\breject(?:s|ed)?\s+unsupported\s+(?:database\s+)?versions?\b/i.test(text) ||
      !/\b(?:nonzero|non-zero|non zero)\b/i.test(text) ||
      !/\b(?:error|diagnostic)\b/i.test(text)
    )
      continue
    const match = /\bpython3?\s+([A-Za-z_][A-Za-z0-9_]{0,63})\.py\s+(?:DATABASE|DB_PATH|DBFILE)\b/i.exec(text)
    const versions = [...text.matchAll(/\b(?:v(?:ersion)?\s*|user_version\s*=\s*)(\d+)\b/gi)].map((row) =>
      Number(row[1]),
    )
    if (
      match &&
      new Set(versions).size >= 2 &&
      Math.max(...versions) === target &&
      new RegExp("^\\s*(?:from\\s+" + match[1] + "\\s+import\\b|import\\s+" + match[1] + "\\b)", "m").test(caller)
    )
      return {
        file: match[1] + ".py",
        version: target + 1,
        ...(/\b(?:second|repeat(?:ed)?|subsequent)\s+(?:run|invocation)\s+(?:is|must be|should be|remains)\s+(?:a\s+)?no[- ]?op\b|\bidempotent\b/i.test(
          text,
        )
          ? { repeatNoop: true as const }
          : {}),
      }
  }
}

export function publicCliFunctions(caller: string, file: string) {
  const module = /^([A-Za-z_][A-Za-z0-9_]*)\.py$/.exec(file)?.[1]
  if (!module) return []
  const imports = new RegExp("^\\s*from\\s+" + module + "\\s+import\\s+([^#\\n]+)", "gm")
  const names = new Set<string>()
  for (const match of caller.matchAll(imports)) {
    for (const entry of match[1].replace(/[()]/g, "").split(",")) {
      const name = /^([A-Za-z_][A-Za-z0-9_]*)(?:\s+as\s+[A-Za-z_][A-Za-z0-9_]*)?$/.exec(entry.trim())?.[1]
      if (name) names.add(name)
    }
  }
  return [...names]
}

export function completedSqliteChecks(output: string, plan: SqliteSchemaPlan) {
  const rows = output.split(/\r?\n/)
  const result: string[] = []
  if (
    !rows.some((row) =>
      new RegExp("^Verified " + plan.constraints.length + " SQLite constraints in [1-8] public snapshot\\(s\\)$").test(
        row,
      ),
    )
  )
    return result
  result.push("schema")
  if (
    plan.unsupportedCli?.repeatNoop &&
    rows.includes("Public Python CLI preserved the target-version " + plan.version + " database on a second run")
  ) {
    result.push("repeat at version " + plan.version)
    for (const version of [plan.version + 1, plan.version + 2]) {
      if (
        rows.includes(
          "Public Python CLI rejected database version " + version + " with a diagnostic and preserved its contents",
        )
      )
        result.push("rejection at version " + version)
    }
  }
  return result
}

export function publicVersionCases(plan: SqliteSchemaPlan | null | undefined) {
  if (!plan?.unsupportedCli?.repeatNoop) return
  return [
    { user_version: plan.version, expected: "Successful no-op. Keep the existing data." },
    ...[plan.version + 1, plan.version + 2]
      .filter((version) => version <= 2147483647)
      .map((version) => ({
        user_version: version,
        expected: "Reject an unsupported version. Exit with an error and preserve data.",
      })),
  ]
}
