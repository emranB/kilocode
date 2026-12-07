import path from "node:path"
import type { MessageV2 } from "@/session/message-v2"

type Outcome = { kind: "field" | "display"; field: string; value: string; artifact?: "graphic" | "document" }
type Witness = { file: string; value: string; receipt: string; edited: boolean }
type Finding = Outcome & { observed?: Witness; conflict?: Witness; passed: boolean }

const normalize = (key: string) => key.toLowerCase().replace(/[^a-z0-9]+/g, "")
const escape = (value: string) => [...value].map(char => "\\^$.*+?()[]{}|".includes(char) ? "\\" + char : char).join("")
const quotes: Record<string, string> = { '"': '"', "'": "'", "\x60": "\x60", "“": "”", "‘": "’" }

function valueAt(tail: string, properName: boolean) {
  const text = tail.trimStart()
  const close = quotes[text[0]]
  if (close) {
    const end = text.indexOf(close, 1)
    return end > 1 ? text.slice(1, end) : undefined
  }
  if (!/^[\p{Lu}\p{N}]/u.test(text)) return
  if (properName) {
    return text.match(/^[\p{Lu}\p{N}][\p{L}\p{N}'’-]*(?:\s+(?:(?:of|the|and|for)\s+)?[\p{Lu}\p{N}][\p{L}\p{N}'’-]*)*/u)?.[0]
  }
  // A period delimiting an unquoted instruction is prose punctuation. Quoted
  // values above preserve everything between their delimiters, including it.
  return text.split(/\.(?=\s|$)|\r?\n|[;,](?=\s)/u, 1)[0]?.trim()
}

// Only recognize explicit assignments or requested wording. Leave descriptions,
// technology choices and unconstrained behavior to the normal project checks.
export function requestedOutcomes(request: string): Outcome[] {
  const outcomes = new Map<string, Outcome>()
  const add = (kind: Outcome["kind"], field: string, value: string | undefined, subject: string) => {
    if (!value) return
    const key = normalize(field)
    const words = subject.toLowerCase().trim().split(/\s+/).slice(-6).join(" ")
    const artifact = /\b(?:svg|graphic|vector|artwork|icon|logo|illustration)\b/.test(words) ? "graphic" :
      /\b(?:markdown|readme|manual|guide|documentation)\b/.test(words) ? "document" : undefined
    outcomes.set(JSON.stringify([kind, key, value, artifact]), { kind, field: key, value, ...(artifact ? {artifact} : {}) })
  }
  const naming: Record<string, string> = {
    titled: "title", named: "name", called: "name", labeled: "label", labelled: "label",
    captioned: "caption", tagged: "tag",
  }
  for (const sentence of request.split(/(?<=[.!?])\s+(?=[\p{Lu}])|\r?\n/u)) {
    const action = /\b(?:make|create|change|update|set|replace|implement|render|write|publish|print|display|show)\b/i.test(sentence)
    const negated = /\b(?:do not|don't|never|avoid)\s+(?:make|create|set|change|update|name|display|show)\b/i.test(sentence)
    if (negated) continue
    for (const match of sentence.matchAll(/\b(titled|named|called|labeled|labelled|captioned|tagged)\s+/gi)) {
      const before = sentence.slice(0, match.index)
      const creation = [...before.matchAll(/\b(?:create|generate|scaffold|build|make|add|produce|initialize|rename)\b/gi)].at(-1)
      if (!/\b(?:should|must|to)\s+be\s*$/i.test(before) &&
          (!creation || /\b(?:existing|using|within|inside|from|when|if)\b/i.test(before.slice(creation.index)))) continue
      add("field", naming[match[1].toLowerCase()], valueAt(sentence.slice(match.index + match[0].length), true), before)
    }
    if (action) {
      const speech = /\b(?:(?:say|says|reads)\s+|(?:show|display|render|print)(?:s)?\s+(?=(?:exactly\s+|the (?:exact )?(?:text|words|message)\s+|["'\x60“‘])))(?:exactly\s+|the (?:exact )?(?:text|words|message)\s+)?/i.exec(sentence)
      if (speech && !/\b(?:when|if|unless|which|that currently)\b/i.test(sentence.slice(0, speech.index)))
        add("display", "text", valueAt(sentence.slice(speech.index + speech[0].length), false), sentence.slice(0, speech.index))
    }
    // Bind the nearest explicit property in a set/keep/change clause to the
    // scalar after its delimiter, or to a capitalized/quoted name after "keep".
    const assignment = /\b(?:set|keep|change|update|publish|assign)\s+([^.!?;,\n]{1,100}?)\s+(?:to|as|at|=)\s+(?:exactly\s+)?/i.exec(sentence)
    const kept = !assignment && /\bkeep\s+((?:[a-z][\w-]*\s+){1,7})(?=[\p{Lu}\p{N}"'\x60“‘])/u.exec(sentence.replace(/\bKeep\b/g, "keep"))
    const clause = assignment || kept
    if (clause) {
      const field = clause[1].trim().replace(/\s+set$/i, "").split(/\s+/).at(-1)!
      const tail = sentence.slice(clause.index + clause[0].length)
      add("field", field, valueAt(tail, true), clause[1])
    }
  }
  return [...outcomes.values()]
}

function valuesIn(source: string, outcome: Outcome, file: string) {
  const values: string[] = []
  // A graphic's metadata and a documentation example describe their own artifacts.
  // They can witness an outcome when the request actually targets that artifact.
  const extension = path.extname(file).toLowerCase()
  if ((extension === ".svg" && outcome.artifact !== "graphic") ||
      ([".md", ".mdx", ".rst"].includes(extension) && outcome.artifact !== "document")) return values
  if (outcome.kind === "field" && path.extname(file).toLowerCase() === ".json") {
    try {
      const json = JSON.parse(source.replace(/\n\s*\(End of file[^\n]*\)\s*$/i, "").trim())
      if (json && typeof json === "object" && !Array.isArray(json)) {
        return Object.entries(json).filter(([key, value]) => normalize(key) === outcome.field && ["string", "number", "boolean"].includes(typeof value))
          .map(([,value]) => String(value))
      }
    } catch { /* A diff or line search can contain just the observed property. */ }
  }
  const markup = outcome.artifact === "document" || /\.(?:html?|xhtml|xml|jsx|tsx|vue|svelte|astro|svg|hbs|erb|cshtml|razor)$/i.test(file)
  if (markup) {
    for (const match of source.matchAll(/<([\w:-]+)\b[^<>]*>([^<>]+)<\/\1\s*>/gi)) {
      const tag = normalize(match[1])
      if (outcome.kind === "field" ? tag === outcome.field : !["title", "script", "style", "template"].includes(tag)) values.push(match[2].trim())
    }
  }
  for (const match of source.matchAll(/(?:^|[,{;\s])["']?([\w.-]+)["']?\s*[:=]\s*(?:"([^"\r\n]*)"|'([^'\r\n]*)'|\x60([^\x60\r\n]*)\x60|([\w.-]+)(?=\s*(?:[,;}\r\n]|$)))/gm)) {
    const key = normalize(match[1].split(".").at(-1)!)
    if (outcome.kind === "field" ? key === outcome.field : ["innertext", "textcontent"].includes(key))
      values.push(match[2] ?? match[3] ?? match[4] ?? match[5])
  }
  return values
}

function receiptFiles(part: MessageV2.ToolPart, cwd: string) {
  const state = part.state
  if (state.status !== "completed") return []
  const native = (file: unknown, text: unknown, changed = false) => {
    if (typeof file !== "string" || typeof text !== "string") return []
    const target = path.resolve(cwd, file)
    const relative = path.relative(cwd, target)
    if (!relative || relative === ".." || relative.startsWith(".." + path.sep) || path.isAbsolute(relative)) return []
    return [{ file: relative, text, changed }]
  }
  const postimage = (patch: unknown) => typeof patch === "string"
    ? patch.split(/\r?\n/).filter(line => /^ /.test(line) || (line.startsWith("+") && !line.startsWith("+++"))).map(line => line.slice(1)).join("\n")
    : ""
  if (part.tool === "read") return native(state.input.filePath, state.output.split("<content>").at(-1)!.split("</content>")[0].replace(/^\s*\d+:\s?/gm, ""))
  if (part.tool === "write" || part.tool === "edit") return native(state.input.filePath,
    part.tool === "write" ? state.input.content : postimage(state.metadata?.filediff?.patch), !state.metadata?.unchanged)
  if (part.tool === "apply_patch" && Array.isArray(state.metadata?.files)) return state.metadata.files.flatMap((f: {filePath?: string; patch?: string}) => native(f.filePath, postimage(f.patch), true))
  if (part.tool !== "grep" || !state.metadata?.matches) return []
  const found = new Map<string, string[]>()
  let current: string[] | undefined
  for (const line of state.output.split(/\r?\n/)) {
    if (path.isAbsolute(line.slice(0, -1)) && line.endsWith(":")) {
      current = []
      found.set(line.slice(0, -1), current)
    } else if (current && /^\s*Line \d+:/.test(line)) current.push(line.replace(/^\s*Line \d+:\s?/, ""))
  }
  return [...found].flatMap(([file, lines]) => native(file, lines.join("\n")))
}

export function outcomeFindings(criteria: Outcome[], parts: MessageV2.ToolPart[], cwd: string, immutable: Record<string, string> = {}) {
  if (!criteria.length) return []
  const snapshots = criteria.map(() => new Map<string, Witness>())
  for (const part of parts) {
    if (part.tool === "bash" && part.state.status === "completed") for (const snapshot of snapshots) snapshot.clear()
    for (const row of receiptFiles(part, cwd)) {
      if (Object.hasOwn(immutable, row.file.split(path.sep).join("/"))) continue
      for (const [i, outcome] of criteria.entries()) {
        const snapshot = snapshots[i]
        if (row.changed) snapshot.delete(row.file)
        const values = valuesIn(row.text, outcome, row.file)
        const best = values.find(value => value === outcome.value) ??
          values.find(value => value.toLowerCase().includes(outcome.value.toLowerCase())) ??
          (outcome.kind === "field" ? values[0] : undefined)
        if (best !== undefined) snapshot.set(row.file, { file: row.file, value: best, receipt: part.id,
          edited: row.changed || (snapshot.get(row.file)?.edited === true && snapshot.get(row.file)?.value === best) })
      }
    }
  }
  return criteria.map((outcome, i): Finding => {
    const candidates = [...snapshots[i].values()]
    const edited = candidates.filter(row => row.edited)
    const relevant = edited.length ? edited : candidates
    const observed = relevant.find(row => row.value === outcome.value) ?? relevant.at(-1)
    const conflict = outcome.kind === "field" && observed ? relevant.find(row => row.value !== observed.value) : undefined
    return { ...outcome, observed, conflict, passed: observed?.value === outcome.value && !conflict }
  })
}

export function outcomeGuidance(findings: Finding[]) {
  return findings.map(item => {
    const target = item.kind === "display" ? "displayed wording" : "property " + JSON.stringify(item.field)
    const seen = item.observed ? "; observed " + JSON.stringify(item.observed.value) + " in " + item.observed.file + " [" + item.observed.receipt + "]" : "; no matching source observation"
    return (item.passed ? "Confirmed " : "Pending ") + target + " = " + JSON.stringify(item.value) + seen + (item.conflict ? "; conflicting value " + JSON.stringify(item.conflict.value) + " in " + item.conflict.file : "")
  }).join("\n")
}

export function outcomeSearch(item: Finding) {
  return item.kind === "display" ? escape(item.value) : "(?i)\\b" + escape(item.field) + "\\b"
}

export function tacticForOutcome(file: string, replacement: string, findings: Finding[], cwd: string) {
  const relative = path.relative(cwd, file)
  return findings.some(item => item.observed?.file === relative && valuesIn(replacement, item, relative)
    .some(value => value === item.value || value === item.observed!.value || value.replace(/\.$/, "") === item.value.replace(/\.$/, "")))
}
