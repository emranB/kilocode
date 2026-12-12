import path from "node:path"
import { createHash } from "node:crypto"
import { structuredPatch } from "diff"
import type { JSONSchema7 } from "ai"
import type { MessageV2 } from "@/session/message-v2"
import { deletesBeyondReplacement, rangeDeletionAdvice } from "./observed-lines"
import { workerCheck, type WorkerPlan } from "./worker-scope"
import type { Permission } from "@/permission"
import { mutationFiles } from "./verification-progress"

function buildDirectory(command: unknown) {
  if (typeof command !== "string") return
  const match = /^npm (?:--prefix ([\w./-]+) )?run build$/.exec(command)
  const dir = match?.[1] ?? "."
  if (!match || path.isAbsolute(dir) || dir.split("/").includes("..")) return
  return dir
}

export function registeredBuild(manifest: string) {
  const data = JSON.parse(manifest)
  const workdir = buildDirectory((data?.success?.success ?? data?.success)?.build)
  return workdir ? { command: "npm run build", workdir, checkOnly: true } : undefined
}

// Schedule a declared package build once for each group of source changes
// inside its project. Permission checks and command execution use native bash.
export function pendingBuild(build: { command: string; workdir: string }, root: string, parts: MessageV2.ToolPart[]) {
  const project = path.resolve(root, build.workdir)
  let needed = false
  for (const part of parts) {
    for (const file of mutationFiles([part])) {
      const relative = path.relative(project, path.resolve(root, file))
      if (relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative)) needed = true
    }
    if (part.tool !== "bash" || !["completed", "error"].includes(part.state.status)) continue
    const { command, workdir } = part.state.input
    const prefix = buildDirectory(command)
    if (prefix && path.resolve(root, typeof workdir === "string" ? workdir : ".", prefix) === project) needed = false
  }
  return needed
}

// Only an explicit request to run a project check activates the single-test
// workflow. Multi-check and parallel declarations have their own controllers.
export function requestsPublicTest(task: string) {
  return permitsPublicTest(task) &&
    /\b(?:run|execute)\s+(?:the\s+)?(?:(?:registered|supplied|public|project)\s+)+(?:checks?|tests?)\b/i.test(task)
}

export function permitsPublicTest(task: string) {
  return !/\b(?:after|until|when|unless|once)\s+(?:I|we|you receive|approved|authori[sz]ed|confirmed)\b/i.test(task) &&
    !/\b(?:do not|don't|don’t|never|skip|avoid|without|no)\s+(?:(?:run|execute|running|executing)\s+)?(?:the\s+)?(?:(?:registered|supplied|public|project|any)\s+)*(?:checks?|tests?|testing|verification|verifying|verify)\b/i.test(task)
}

// These are the published parent checks. A parallel branch's private plan
// can use different arguments and does not authorize a parent shell command.
export function registeredParentChecks(manifest: string, includeSingle = false) {
  const data = JSON.parse(manifest)
  const success = data?.success?.success ?? data?.success
  if (!success || Array.isArray(success) || typeof success !== "object") return
  const commands = Object.values(success).filter((command): command is string =>
    typeof command === "string" && command.trim().length > 0 && command.length <= 1000)
  if (commands.length && (includeSingle || commands.length > 1 || data.parallel) && commands.length <= 32) return new Set(commands)
}

// A branch check may also have its own exact parent shell grant. It is a
// diagnostic on the parent tree, independent of the combined publication gates.
export function directBranchChecks(
  declaration: { plan: WorkerPlan; sha?: string } | undefined,
  pins: Record<string, string> | undefined,
  resolve: (command: string) => Permission.Rule,
) {
  const checks = new Set<string>()
  if (!pins || !declaration?.sha || declaration.sha !== pins["sovereign.verify.json"]) return checks
  for (const args of Object.values(declaration.plan.plans)) {
    const command = args.join(" ")
    const rule = resolve(command)
    if (pins[workerCheck(args)] && rule.permission === "bash" && rule.pattern === command && rule.action === "allow")
      checks.add(command)
  }
  return checks
}

// A private worker result describes a different tree. Before the parent starts
// repairing, request the failed branch's check on the parent tree if its scope permits it.
export function parentBaseline(
  parts: MessageV2.ToolPart[],
  root: string,
  plan: WorkerPlan | undefined,
  published: ReadonlySet<string>,
  direct?: ReadonlySet<string>,
) {
  const last = parts.at(-1)
  if (!plan || last?.tool !== "background_process" || last.state.status !== "completed" ||
      last.state.input.action !== "verify_parallel") return
  const report = last.state.metadata?.parallel
  if (report?.directory !== root || report.status !== "branch-failed" || report.resumable !== false ||
      !Array.isArray(report.failures) || !Array.isArray(report.commands)) return
  for (const failure of report.failures) {
    if (typeof failure?.branch !== "string" || !Object.hasOwn(plan.plans, failure.branch)) continue
    const command = plan.plans[failure.branch].join(" ")
    const directBaseline = direct?.has(command) && (!failure.command || failure.command === command)
    if (!directBaseline && (!published.has(command) || !report.commands.includes(command))) continue
    const tried = parts.some(part => part.tool === "bash" && part.state.input.command === command &&
      path.resolve(root, String(part.state.input.workdir ?? ".")) === root)
    if (!tried) return command
  }
}

export function committedParentFile(root: string, part: MessageV2.ToolPart) {
  const state = part.state
  if ((part.tool !== "edit" && part.tool !== "write") || state.status !== "completed") return
  const write = state.metadata?.committedWrite
  const target = state.metadata?.filepath
  if (!write || typeof target !== "string" || !path.isAbsolute(target) ||
      typeof write.after !== "string" || !/^[a-f0-9]{64}$/.test(write.after) || write.before === write.after) return
  const file = path.relative(root, target)
  if (file && !path.isAbsolute(file) && file !== ".." && !file.startsWith(".." + path.sep)) return file.split(path.sep).join("/")
}

// A committed parent write invalidates the owning branch's published check.
// A later shell attempt consumes the offer even on failure. Only its normal
// receipt can establish what actually ran and which revision it checked.
export function pendingParentChecks(
  parts: MessageV2.ToolPart[], root: string, plan: WorkerPlan | undefined, published: ReadonlySet<string>,
) {
  if (!plan) return []
  return pendingWriteChecks(parts, root, file => {
    const owner = plan.branches.find(branch => branch.files.includes(file))
    const command = owner && plan.plans[owner.name]?.join(" ")
    return command && published.has(command) ? command : undefined
  })
}

export function pendingWriteChecks(parts: MessageV2.ToolPart[], root: string, check: (file: string) => string | undefined) {
  const pending = new Map<string, number>()
  const denied = new Set<string>()
  for (const part of parts) {
    const { tool, state } = part
    if (state.status === "pending" || state.status === "running") return []
    if ((tool === "question" && state.status === "completed" && state.metadata?.dismissed) ||
        (state.status === "error" &&
          /user rejected|user dismissed|cancelled|canceled|aborted/i.test(state.error))) return []
    if (tool === "background_process" && state.status === "completed" && state.input.action === "verify_parallel" &&
        state.metadata?.parallel?.directory === root && state.metadata.parallel.publishedFiles?.length) pending.clear()
    const file = committedParentFile(root, part)
    if (file && state.status === "completed") {
      const command = check(file)
      if (command) pending.set(command, Math.max(pending.get(command) ?? 0, state.time.end))
      continue
    }
    if (tool !== "bash") continue
    const { command, workdir, candidateCheck, instrumentation, sqliteSchema } = state.input
    if (typeof command !== "string" || path.resolve(root, String(workdir ?? ".")) !== root) continue
    if (state.status === "error" && state.metadata?.permissionDecision) denied.add(command)
    if (candidateCheck || instrumentation || sqliteSchema || state.input.checkOnly) continue
    const checked = state.status === "completed" && Array.isArray(state.metadata?.checks)
      ? state.metadata.checks.filter(row => Number.isSafeInteger(row?.exit)).map(row => row.command) : []
    for (const name of [command, ...checked]) {
      const committed = pending.get(name)
      if (committed !== undefined && state.time.start >= committed) pending.delete(name)
    }
  }
  return [...pending.keys()].filter(command => !denied.has(command))
}

export function registeredPublicTest(manifest: string) {
  const data = JSON.parse(manifest)
  const checks = data?.success
  if (!checks || data.parallel || Object.keys(checks).length !== 1 || typeof checks.test !== "string") return
  return checks.test.trim() || undefined
}

// Only native read receipts from the current turn may supply context. A later
// edit invalidates the corresponding read even if the path occurs again.
export function checkedRepairContext(root: string, target: string, parts: MessageV2.ToolPart[], maximum: number, immutable?: Record<string,string>) {
  const sources = new Map<string, string>()
  const verified = new Set<string>()
  let original: string | undefined
  let sourceHash: string | undefined
  let changed = false
  for (const part of parts) {
    for (const file of mutationFiles([part])) {
      const absolute = path.resolve(root, file)
      sources.delete(absolute)
      if (absolute === target) changed = true
    }
    if (part.tool !== "read" || part.state.status !== "completed" || typeof part.state.input.filePath !== "string") continue
    const file = path.resolve(root, part.state.input.filePath)
    const relative = path.relative(root, file)
    if (!relative || relative === ".." || relative.startsWith(".." + path.sep) || path.isAbsolute(relative)) continue
    const output = part.state.output
    const contents = /<type>file<\/type>\s*<content>\n([\s\S]*?)\n<\/content>\s*\n\s*\(End of file - total (\d+) lines?\)\s*$/.exec(output)
    if (!contents) continue
    const lines = contents[1].split("\n")
    if (lines.length !== Number(contents[2]) || !lines.every((line, i) => line.startsWith((i + 1) + ": "))) continue
    const value = lines.map(line => line.slice(line.indexOf(": ") + 2)).join("\n")
    if (file === target && !changed && original === undefined) original = value
    sources.set(file, value)
    const display = part.state.metadata?.display
    if (file === target) sourceHash = display?.truncated === false && typeof display.sourceHash === "string" ? display.sourceHash : undefined
    if (immutable?.[relative] && display?.sourceHash === immutable[relative] && !display.truncated) verified.add(file)
    else verified.delete(file)
  }
  const source = sources.get(target)
  if (source === undefined) return { observed: false } as const
  if (source.length > maximum / 2) return { observed: true } as const
  const sections: string[] = []
  const documents: Record<string,string> = {}
  const callers: Record<string,string> = {}
  let remaining = maximum - Math.max(source.length, original?.length ?? 0)
  for (const [file, content] of sources) {
    if (file === target) continue
    const section = "Observed project file " + path.relative(root, file) + "\n" + content
    if (section.length > remaining) continue
    remaining -= section.length
    sections.push(section)
    if (verified.has(file) && /\.(?:md|txt|rst)$/i.test(file)) documents[path.relative(root,file)] = content
    if (verified.has(file) && file.endsWith(".py")) callers[path.relative(root,file)] = content
  }
  return { observed: true, source, sourceHash, original, documents, callers, context: sections.join("\n\n"), content: sections.concat("Current file " + path.relative(root, target) + "\n" + source).join("\n\n") } as const
}

// A stalled repair may request one complete source. Its native write gets a
// verification even when earlier edits used the ordinary public-check budget.
export function publicCheckRecovery() {
  let state: "available" | "pending" | "used" = "available"
  let recoveryWrite: string | undefined
  return {
    request() {
      if (state !== "available") return false
      state = "pending"
      return true
    },
    get pending() { return state === "pending" },
    finish(write?: string) {
      if (state !== "pending") return
      state = "used"
      recoveryWrite = write
    },
    canCheck(attempts: number, write?: string) {
      return attempts < 16 || (!!write && write === recoveryWrite)
    },
  }
}

export function checkedProposalSchema(patch: boolean, anchors?: string[]): JSONSchema7 {
  const text = { type: "string" as const }
  return patch ? {
    type: "object", properties: { edits: { type: "array", minItems: 1, maxItems: 4, items: {
      type: "object", properties: { before: { ...text, minLength: 1, ...(anchors?.length && { enum: anchors }) }, after: text }, required: ["before", "after"], additionalProperties: false,
    } } }, required: ["edits"], additionalProperties: false,
  } : {
    type: "object", properties: { sourceCode: { type: "string", minLength: 1,
      description: "Complete compilable source code for the approved implementation file." } }, required: ["sourceCode"], additionalProperties: false,
  }
}

// Each before string identifies bytes in the original snapshot. Never let one
// replacement supply the location of another edit in the same proposal.
export function checkedProposalContent(response: string, source: string, patch: boolean, report?: (reason: string) => void) {
  let value
  try { value = JSON.parse(response) } catch {
    report?.("The response could not be parsed as JSON.")
    return
  }
  if (!value || typeof value !== "object") {
    report?.("A proposal must be a JSON object.")
    return
  }
  if (!patch) {
    if (typeof value.sourceCode !== "string" || !value.sourceCode.trim() || value.sourceCode.length > 256000) return
    const framed = /^\s*`{3}[a-z0-9+#.-]*[ \t]*\r?\n([\s\S]+?)\r?\n`{3}\s*$/i.exec(value.sourceCode)
    return framed && !/^\s*`{3}/m.test(framed[1]) ? framed[1] + "\n" : value.sourceCode
  }
  if (!Array.isArray(value.edits) || !value.edits.length || value.edits.length > 4) {
    report?.("Supply between one and four exact edits.")
    return
  }
  type Span = { index: number; start: number; end: number; after: string }
  const spans = new Map<string, Span>()
  const replacements: string[] = []
  let invalid = false
  function reject(reason: string) {
    invalid = true
    report?.(reason)
  }
  for (const [index, edit] of value.edits.entries()) {
    // Quote only the model-supplied anchor. Truncate after escaping control characters.
    const label = "Edit " + (index + 1)
    if (!edit || typeof edit.before !== "string" || !edit.before || typeof edit.after !== "string") {
      reject(label + " needs a nonempty before string and a string replacement.")
      continue
    }
    const before = edit.before
    const shown = JSON.stringify(before.slice(0, 80))
    const anchor = before.length <= 80 && shown.length <= 82 ? shown : shown.slice(0, 80).replace(/"$/, "") + '..."'
    const start = source.indexOf(before)
    if (start < 0) {
      const introduced = replacements.findIndex(after => after?.includes(before))
      reject(label + " anchor " + anchor + (introduced < 0 ? " is absent from the original file." :
        " is absent from the original file and occurs in the replacement from edit " + (introduced + 1) + ". Combine dependent changes in one edit."))
    } else if (source.indexOf(before, start + 1) >= 0) {
      reject(label + " anchor " + anchor + " matches multiple places in the original file. Include unique neighboring text.")
    } else {
      const prior = spans.get(before)
      if (prior && prior.after !== edit.after) {
        reject(label + " conflicts with edit " + (prior.index + 1) + " at the same original anchor " + anchor + ".")
      } else if (!prior) {
        spans.set(before, { index, start, end: start + before.length, after: edit.after })
      }
    }
    replacements[index] = edit.after
  }
  const ordered = [...spans]
    .filter(([before, span]) => before !== span.after)
    .map(([, span]) => span)
    .sort((a, b) => b.start - a.start)
  for (let n = 1; n < ordered.length; n++) {
    const left = ordered[n]
    const right = ordered[n - 1]
    if (left.end > right.start) {
      reject("Edits " + (left.index + 1) + " and " + (right.index + 1) + " overlap in the original file. Combine them in one edit.")
    }
  }
  if (invalid) return
  let next = source
  for (const span of ordered) next = next.slice(0, span.start) + span.after + next.slice(span.end)
  if (next === source) {
    report?.("The proposed edits leave the original bytes unchanged.")
    return
  }
  if (!next.trim() || next.length > 256000) {
    report?.("The resulting file is empty or exceeds the allowed size.")
    return
  }
  return next
}

// Discover literal local source references in the user's request and the
// output of its approved test. Only digest-pinned files already read in this
// turn can contribute further references such as a public header or caller.
export function publicSourcePaths(root: string, material: string, parts: MessageV2.ToolPart[], pinned: Record<string, string>) {
  const sources = new Set<string>()
  const scan = (text: string) => {
    for (const match of text.replaceAll(root + "/", "").matchAll(/(?<![\w./-])(?:[\w-]+\/)*[\w-]+\.(?:[cm]?[jt]sx?|py|[ch](?:pp|xx)?|rs|go|java|rb|sql|md)\b/gi)) {
      const file = match[0]
      if (sources.size < 32 && !file.split("/").some(component => component === ".." || component.startsWith("."))) sources.add(file)
    }
  }
  scan(material)
  for (const part of parts) {
    if (part.tool !== "read" || part.state.status !== "completed" || typeof part.state.input.filePath !== "string") continue
    const relative = path.relative(root, path.resolve(root, part.state.input.filePath))
    const display = part.state.metadata.display
    if (!sources.has(relative) || !pinned[relative] || display?.sourceHash !== pinned[relative] ||
        display.type !== "file" || typeof display.text !== "string") continue
    scan(display.text.slice(0, 16000))
  }
  return [...sources]
}

// The additional run uses the exact registered command and only the system
// compiler inside its disposable worker. A pinned public caller and a stated
// C arithmetic requirement must both be present on the current turn.
export function requiresUndefinedBehaviorCheck(root: string, command: string, request: string, parts: MessageV2.ToolPart[], pinned: Record<string, string>) {
  const match = /^node +([\w./-]+\.[cm]?js)$/.exec(command)
  if (!match) return false
  let compiler = false
  let requirement = /\b(?:overflow|undefined behavio[u]?r)\b/i.test(request)
  let source = false
  for (const part of parts) {
    if (part.tool !== "read" || part.state.status !== "completed" || typeof part.state.input.filePath !== "string") continue
    const file = path.relative(root, path.resolve(root, part.state.input.filePath))
    const display = part.state.metadata.display
    if (/\.c$/i.test(file) && !pinned[file]) source = true
    if (!pinned[file] || display?.sourceHash !== pinned[file] || typeof display.text !== "string") continue
    if (file === match[1] && /["']cc["']/.test(display.text)) compiler = true
    if (/\.(?:md|txt|rst)$/i.test(file) && /\b(?:overflow|undefined behavio[u]?r)\b/i.test(display.text)) requirement = true
  }
  return source && requirement && compiler
}

const draftRadius = 8
const diffPreviewLength = 4096

export function draftRepairScope(saved: string | undefined, draft: string, line: number) {
  const length = draft.split("\n").length
  const lines: number[] = []
  if (!Number.isSafeInteger(line) || line < 1 || line > length) return { lines }
  for (let n = Math.max(1, line - draftRadius); n <= Math.min(length, line + draftRadius); n++) lines.push(n)
  if (saved === undefined) return { lines }
  const patch = structuredPatch("", "", saved.replaceAll("\r\n", "\n"), draft.replaceAll("\r\n", "\n"), "", "", {
    context: 2,
    maxEditLength: 512,
    timeout: 50,
  })
  const changes: string[] = []
  for (const hunk of patch?.hunks ?? []) {
    if (hunk.newStart > line + draftRadius || hunk.newStart + hunk.newLines < line - draftRadius) continue
    let draftLine = hunk.newStart
    for (const entry of hunk.lines) {
      if (entry.startsWith("\\")) continue
      if (Math.abs(draftLine - line) <= draftRadius) changes.push(entry)
      if (!entry.startsWith("-")) draftLine++
    }
  }
  const excerpt = changes.join("\n")
  if (changes.some(entry => /^[+-]/.test(entry))) {
    return { lines, changes: excerpt.length <= diffPreviewLength ? excerpt : undefined }
  }

  // A parser can reject an unchanged statement after an earlier edit. If
  // there is one small preceding hunk, expose its changed draft lines too.
  const hunk = patch?.hunks.length === 1 ? patch.hunks[0] : undefined
  if (!hunk || hunk.newStart >= lines[0]) return { lines }
  const preview = hunk.lines.join("\n")
  if (preview.length > diffPreviewLength) return { lines }
  const changed = new Set<number>()
  let next = hunk.newStart
  for (const entry of hunk.lines) {
    if (entry.startsWith("\\")) continue
    // Deleted lines can be restored before the next surviving draft line.
    if (/^[+-]/.test(entry)) changed.add(Math.max(1, Math.min(length, next)))
    if (!entry.startsWith("-")) next++
  }
  const earlier = [...changed]
  if (!earlier.length || earlier.length > draftRadius || earlier.some(n => n >= lines[0])) return { lines }
  return { lines: [...earlier, ...lines], changes: preview }
}

export function correctDraft(source: string, response: string, allowed: readonly number[]) {
  let value
  try { value = JSON.parse(response) } catch { return }
  if (!Array.isArray(value?.replacements) || !value.replacements.length || value.replacements.length > 4) return
  const lines = source.split(/\r?\n/)
  const newline = source.includes("\r\n") ? "\r\n" : "\n"
  const seen = new Set<number>()
  for (const replacement of value.replacements) {
    if (!replacement || !Number.isSafeInteger(replacement.line) || replacement.line < 1 || replacement.line > lines.length ||
        !allowed.includes(replacement.line) || seen.has(replacement.line) || typeof replacement.source !== "string" ||
        /\r(?!\n)/.test(replacement.source)) return
    seen.add(replacement.line)
    // Assign to the original slot so earlier insertions cannot shift a later replacement.
    lines[replacement.line - 1] = replacement.source.replace(/\r?\n/g, newline)
  }
  const next = lines.join(newline)
  if (next !== source) return next
}

export function draftCorrectionSchema(allowed: number[]): JSONSchema7 {
  return {
    type: "object",
    required: ["replacements"],
    additionalProperties: false,
    properties: {
      replacements: {
        type: "array", minItems: 1, maxItems: 4,
        items: {
          type: "object", required: ["line", "source"], additionalProperties: false,
          properties: {
            line: { type: "integer", enum: allowed },
            source: { type: "string", description: "Source replacing this draft line, including any additional lines needed." },
          },
        },
      },
    },
  }
}

export function supplementalRuntimeError(root: string, target: string, primary: string, output: string) {
  for (const line of output.split(/\r?\n/)) {
    const match = /^(.+?):[1-9]\d*:[1-9]\d*: runtime error: [^\x00-\x1f]{1,600}$/.exec(line)
    if (match && path.resolve(root, match[1]) === target) {
      const [failure, ...context] = primary.split("\n")
      return [failure, "Supplemental UndefinedBehaviorSanitizer: " + line, ...context].join("\n")
    }
  }
  return primary
}

export function checkedRuntimeLine(root: string, target: string, diagnostic: string) {
  let line: number | undefined
  for (const match of diagnostic.matchAll(/File "([^"\n]+)", line (\d+)|(?:^|\s)([^\s:]+):(\d+):\d+: (?:runtime error|(?:fatal )?error):/gm)) {
    if (path.resolve(root, match[1] ?? match[3]) === target) line = Number(match[2] ?? match[4])
  }
  return line
}

type PublicDiagnosis = { cause: string; lines: number[]; intended: string }
export function checkedDiagnosisSchema(lines: number): JSONSchema7 {
  return { type:"object", additionalProperties:false, required:["intended","cause","lines"], properties:{
    intended:{type:"string"}, cause:{type:"string"}, lines:{type:"array", minItems:1, maxItems:4,
      items:{type:"integer",minimum:1,maximum:lines}},
  } }
}

export function checkedDiagnosis(response: string, count: number): PublicDiagnosis | undefined {
  let value
  try { value = JSON.parse(response) } catch { return }
  if (typeof value?.cause !== "string" || typeof value.intended !== "string" || !Array.isArray(value.lines) ||
      !value.lines.length || value.lines.length > 4 || !value.lines.every((line: unknown) => typeof line === "number" && Number.isInteger(line) && line >= 1 && line <= count)) return
  return { intended:value.intended.slice(0,600), cause:value.cause.slice(0,900), lines:value.lines }
}

export function checkedRegionsSchema(count: number): JSONSchema7 {
  const line = { type:"integer" as const, minimum:1, maximum:count }
  return {type:"object",required:["regions"],additionalProperties:false,properties:{regions:{type:"array",minItems:1,maxItems:4,items:{
    type:"object",required:["startLine","endLine","sourceCode"],additionalProperties:false,
    properties:{startLine:line,endLine:line,sourceCode:{type:"string"}},
  }}}}
}

// Read the location reported by the native guard for this particular file.
export function rejectedSyntaxLine(file: string, diagnostic: string) {
  const python = "Proposed change introduces a Python syntax error in " + file + ": "
  let location: RegExpExecArray | null = null
  if (diagnostic.startsWith(python)) {
    location = / at line (\d+)(?:\.|$)/.exec(diagnostic.slice(python.length))
  } else {
    const prefix = ["JavaScript", "JSX", "C"].map(language => "Proposed change would break " + language + " in " + file + ": ")
      .find(prefix => diagnostic.startsWith(prefix))
    if (prefix) location = /\((\d+):\d+\) The file was not changed\./.exec(diagnostic.slice(prefix.length))
  }
  const line = location && Number(location[1])
  if (line && Number.isSafeInteger(line) && line > 0) return line
}

export function parserRejection(file: string, source: string, diagnostic: string) {
  const line = rejectedSyntaxLine(file, diagnostic)
  if (!diagnostic.startsWith("Proposed change introduces a Python syntax error in " + file + ": ") &&
      !line &&
      !diagnostic.startsWith("Proposed complete Python source contains only imports or a docstring") &&
      !diagnostic.startsWith("Proposed C source ends before an opened block is closed.") &&
      !diagnostic.startsWith("Proposed write contains only the existing function ")) return
  const sourceHash = createHash("sha256").update(source).digest("hex")
  const sourceLine = line ? source.split(/\r?\n/, line)[line - 1]?.slice(0, 320) : undefined
  return { diagnostic: diagnostic.slice(0, 1000), sourceHash, line, sourceLine }
}

// A native parser rejection belongs to the exact draft and saved file.
// Keep its location for the next repair even if a later public check reports a different failure.
export function parserRejections() {
  const failures = new Map<string, {
    file: string
    base: string
    checkpoint?: string
    rejection: { diagnostic: string; sourceHash: string; line?: number; sourceLine?: string }
  }>()
  const digest = (source: string) => createHash("sha256").update(source).digest("hex")
  return {
    remember(file: string, base: string, source: string, diagnostic: string, checkpoint?: string) {
      const rejection = parserRejection(file, source, diagnostic)
      if (!rejection) return
      const id = JSON.stringify([file, base, checkpoint, rejection.sourceHash])
      failures.delete(id)
      failures.set(id, { file, base, checkpoint, rejection })
      if (failures.size > 48) failures.delete(failures.keys().next().value!)
    },
    get: (file: string, base: string, source: string, checkpoint?: string) =>
      failures.get(JSON.stringify([file, base, checkpoint, digest(source)]))?.rejection.diagnostic,
    latest(file: string, base: string, checkpoint?: string) {
      return Array.from(failures.values()).findLast(failure => failure.file === file && failure.base === base && failure.checkpoint === checkpoint)?.rejection
    },
  }
}

// Consume the wider opportunity only on an edit request. A separate diagnosis
// may inspect the source first. The scope belongs to a single registered workflow.
export function repairLocations() {
  const broadNext = new Set<string>()
  const tried = new Map<string, {evidence: string; locations: Set<string>}>()
  return {
    needsFullSource: (file: string) => broadNext.has(file),
    next(file: string, anchors: string[] | undefined, comparingBody: boolean, evidence: string) {
      if (broadNext.delete(file)) return {chooseRegions: true, anchors: undefined}
      if (!anchors?.length || comparingBody) return {chooseRegions: false, anchors}
      broadNext.add(file)
      const prior = tried.get(file)
      const locations = prior?.evidence === evidence ? prior.locations : new Set<string>()
      const key = JSON.stringify([...new Set(anchors)].sort())
      // The intervening full-file opportunity did not establish this diagnosis.
      // Keep those statements as suggestions until the source or evidence changes.
      if (locations.has(key)) return {chooseRegions: false, anchors: undefined, suggested: anchors}
      locations.add(key)
      tried.set(file, {evidence, locations})
      return {chooseRegions: false, anchors}
    },
  }
}

export const unchangedRegionsAdvice = "The proposed regions leave the source unchanged. Select the original lines that need to change and supply different replacement text."

export function checkedRegionContent(source: string, response: string, file?: string, rejected?: (reason: string) => void) {
  let value
  try { value = JSON.parse(response) } catch { return }
  if (!Array.isArray(value?.regions) || !value.regions.length || value.regions.length > 4) return
  const lines = source.split("\n")
  const crlf = source.includes("\r\n") && !/(?<!\r)\n/.test(source)
  const regions = value.regions.slice().sort((a: any, b: any) => (b?.startLine ?? 0) - (a?.startLine ?? 0))
  // All coordinates refer to the original source, before any replacement can add or remove lines.
  for (const [i, region] of regions.entries()) {
    if (!region || !Number.isInteger(region.startLine) || !Number.isInteger(region.endLine) || region.startLine < 1 ||
        region.endLine > lines.length || region.endLine < region.startLine || region.endLine-region.startLine > 48 ||
        typeof region.sourceCode !== "string" || region.sourceCode.length > 32000) {
      rejected?.("A region has an invalid original line range or replacement. The atomic proposal did not run.")
      return
    }
    const following = regions[i - 1]
    if (following && region.endLine >= following.startLine) {
      rejected?.(`Line ranges ${region.startLine}-${region.endLine} and ${following.startLine}-${following.endLine} overlap. Combine them into one replacement or use disjoint ranges from the original source.`)
      return
    }
  }
  for (const region of regions) {
    const replacement = region.sourceCode.replace(/\r?\n$/, "")
    const body: string[] = replacement ? replacement.split(/\r?\n/) : []
    const original = lines.slice(region.startLine-1,region.endLine)
    const selected = original.map(line => line.replace(/\r$/, ""))
    // Keep a Python function declaration when the selected stub spans both
    // the signature and body, but the replacement consists solely of a body.
    const signature = file?.endsWith(".py") && selected.length === 2 &&
      /^([ \t]*)(?:async\s+)?def\s+[A-Za-z_]\w*\s*\(.*\)\s*(?:->\s*[^:]+)?\s*:\s*$/.exec(selected[0])
    const stub = signature && /^([ \t]+)(?:pass|\.\.\.|raise\s+NotImplementedError(?:\(.*\))?)\s*$/.exec(selected[1])
    const nonempty = body.filter(line => line.trim())
    if (stub && stub[1].length > signature[1].length && nonempty.length &&
        nonempty.every(line => line.startsWith(stub[1])) &&
        nonempty.some(line => line[stub[1].length] && !/\s/.test(line[stub[1].length]))) {
      body.unshift(selected[0])
    }
    // A model may select the stub and its outer closing brace but supply just
    // an indented body. Retain that scope delimiter when no replacement line closes it.
    const nativeEnd = file && /\.(?:cc|cpp|cxx)$/.test(file) && selected.length === 2 &&
      /^\s*throw\s+.*;\s*$/.test(selected[0]) && /^([ \t]*)}\s*$/.exec(selected[1])
    if (nativeEnd && nonempty.length && nonempty.every(line =>
      line.startsWith(nativeEnd[1]) && /^[ \t]/.test(line.slice(nativeEnd[1].length)))) body.push(selected[1])
    if (deletesBeyondReplacement(selected, body.join("\n"))) {
      rejected?.(rangeDeletionAdvice)
      return
    }
    const inserted = body.map((line, i) => {
      // Keep the separator on rewritten lines when the source mixes LF and CRLF.
      const terminated = i + 1 < body.length || region.endLine < lines.length
      const prior = original[Math.min(i, original.length - 1)]
      return terminated && (crlf || prior.endsWith("\r")) ? line + "\r" : line
    })
    lines.splice(region.startLine-1,region.endLine-region.startLine+1,...inserted)
  }
  const next = lines.join("\n")
  if (next === source) {
    rejected?.(unchangedRegionsAdvice)
    return
  }
  if (next.trim() && next.length <= 256000) return next
}

// A complete unittest result names each failed subcase. An incomplete or
// truncated report cannot establish which public cases were preserved.
export function publicUnitFailures(output: string): string[] | undefined {
  const summary = /\nRan (\d+) tests? in [^\n]+\n\s*\nFAILED \(([^)\n]+)\)/.exec(output)
  if (!summary || Number(summary[1]) < 1) return
  const counts = summary[2].split(/,\s*/)
  if (counts.some(count => !/^(?:errors|failures)=\d+$/.test(count))) return
  const cases = [...output.matchAll(/^(?:ERROR|FAIL): (.+)$/gm)].map(match => match[1].trim())
  if (!cases.length || cases.length > 64 || cases.some(name => name.length > 600) ||
      new Set(cases).size !== cases.length || counts.reduce((sum, count) => sum + Number(count.split("=")[1]), 0) !== cases.length) return
  return cases.sort()
}

export type PublicUnitLocations = Record<string, {
  kind: "ERROR" | "FAIL"
  file: string
  line: number
  progress?: { command: string; callerHash: string; completed: number[]; stoppedBefore?: number[] }
}>
export function publicUnitLocations(root: string, output: string, immutable: Record<string,string>, caller?: {file: string; lines: string[]}): PublicUnitLocations | undefined {
  const cases = publicUnitFailures(output)
  if (!cases) return
  const locations: PublicUnitLocations = Object.create(null)
  const groups = output.split(/^(?=(?:ERROR|FAIL): )/m).filter(group => /^(?:ERROR|FAIL): /.test(group))
  for (const group of groups) {
    const header = /^(ERROR|FAIL): ([^\n]+)\n/.exec(group)
    if (!header) return
    const name = header[2].trim()
    const method = /^([A-Za-z_]\w*) \(/.exec(name)?.[1]
    if (!method) return
    const trace = [...group.matchAll(/^  File "([^"\n]+)", line (\d+), in ([A-Za-z_]\w*)\n([^\n]*)/gm)]
      .find(match => match[3] === method && path.isAbsolute(match[1]) && Object.hasOwn(immutable,path.relative(root,match[1])))
    if (!trace || (caller && (path.relative(root, trace[1]) !== caller.file ||
        caller.lines[Number(trace[2]) - 1]?.trim() !== trace[4].trim()))) return
    if (header[1] === "FAIL" && (!/^\s*(?:self\.assert\w*\(|with self\.assert\w*\(|assert\s)/.test(trace[4]) ||
        !/^AssertionError(?:$|:)/m.test(group))) return
    locations[name] = {kind:header[1] as "FAIL" | "ERROR",file:path.relative(root,trace[1]),line:Number(trace[2])}
  }
  if (cases.every(name => Object.hasOwn(locations,name))) return locations
}

export function publicEqualAssertion(root: string, output: string, immutable: Record<string, string>) {
  const locations = publicUnitLocations(root, output, immutable)
  if (!locations) return
  for (const block of output.split(/^(?=(?:FAIL|ERROR): )/m)) {
    const name = /^FAIL: ([^\n]+)\n/.exec(block)?.[1].trim()
    const caller = name && locations[name]
    if (!caller || caller.line < 1 || caller.line > 16384) continue
    const frame = [...block.matchAll(/^  File "([^"\n]+)", line (\d+), in [^\n]+\n([^\n]*)/gm)]
      .find(item => item[1] === path.resolve(root, caller.file) && Number(item[2]) === caller.line)
    if (frame && /^\s*self\.assertEqual\([^\n]*?\b[A-Za-z_]\w*\s*\(/.test(frame[3]) && /^AssertionError:/m.test(block))
      return {file: caller.file, line: caller.line}
  }
}

// Keep failures from distinct test cases visible when a long traceback or diff dominates the raw log.
function publicUnitReport(root: string, output: string, immutable: Record<string, string>) {
  const locations = publicUnitLocations(root, output, immutable)
  if (!locations) return
  const failures = Object.keys(locations).sort()
  const limit = Math.min(failures.length, 6)
  const records: {name: string; diagnostic: string}[] = []
  const clip = (text: string, size: number) => text.length <= size ? text :
    text.slice(0, Math.ceil((size - 3) / 2)) + "..." + text.slice(text.length - Math.floor((size - 3) / 2))
  for (const block of output.split(/^(?=(?:FAIL|ERROR): )/m)) {
    if (records.length === limit) break
    const name = /^(?:FAIL|ERROR): (.+)$/m.exec(block)?.[1].trim()
    const location = name && locations[name]
    if (!location) continue
    const frames = [...block.matchAll(/^  File "([^"\n]+)", line (\d+), in ([^\n]+)\n([^\n]*)/gm)]
    const caller = frames.find(frame => Number(frame[2]) === location.line && frame[1] === path.resolve(root, location.file))
    const last = frames.at(-1)
    if (!caller || !last) continue
    const exception = /^([A-Za-z_][\w.]*(?:: [^\n]*)?)$/m.exec(block.slice(last.index! + last[0].length))?.[1]
    const header = clip(name, 76) + " (" + clip(location.file, 64) + ":" + location.line + ")"
    const budget = Math.floor(1680 / limit) - header.length - 4
    records.push({name, diagnostic: header + "\n" + clip(caller[4].trim(), Math.min(160, Math.floor(budget / 3))) +
      "\n" + clip(exception ?? location.kind, Math.min(480, Math.floor(2 * budget / 3)))})
  }
  if (!records.length) return
  return {failures, locations, records}
}

export function publicUnitEvidence(root: string, output: string, immutable: Record<string, string>) {
  const report = publicUnitReport(root, output, immutable)
  if (!report) return
  const records = report.records.map(record => record.diagnostic)
  if (report.failures.length > records.length) records.push((report.failures.length - records.length) + " additional failures in the full output.")
  return {failures: report.failures, locations: report.locations, diagnostic: records.join("\n\n")}
}

// A unittest method stops at its reported uncaught failure. Changing that
// location alone does not establish what a different assertion would return.
export function publicAssertionHistory() {
  type Observation = {name: string; file: string; line: number; diagnostic: string; snapshot: string; receipt: string}
  const observed = new Map<string, Observation>()
  return (root: string, output: string, immutable: Record<string, string>, snapshot: string, receipt: string, checked?: PublicUnitLocations) => {
    const report = publicUnitReport(root, output, immutable)
    if (!report) return
    for (const [key, item] of observed) if (!report.locations[item.name]) observed.delete(key)
    const previous = [...observed.values()].reverse().filter(item => {
      const now = report.locations[item.name]
      return now?.file === item.file && now.line !== item.line && !checked?.[item.name]?.progress?.completed.includes(item.line)
    }).slice(0, 4).map(item => ({
      diagnostic: item.diagnostic, snapshot: item.snapshot, receipt: item.receipt,
      currentFailure: {file: item.file, line: report.locations[item.name].line},
    }))
    for (const {name, diagnostic} of report.records) {
      const {kind, file, line} = report.locations[name]
      if (kind !== "FAIL") continue
      const key = JSON.stringify([name, file, line])
      observed.delete(key)
      observed.set(key, {name, file, line, diagnostic: diagnostic.slice(0, 400), snapshot, receipt})
      if (observed.size > 24) observed.delete(observed.keys().next().value!)
    }
    if (previous.length) return {currentSnapshot: snapshot, currentReceipt: receipt,
      status: "Last observed failing on the cited snapshots. The current run stopped at a different location in the same test. The earlier assertions have no current result.", previous}
  }
}

export function unmetPublicExceptions(root: string, output: string, immutable: Record<string,string>) {
  const locations = publicUnitLocations(root,output,immutable)
  if (!locations) return
  const unmet: {test:string;file:string;line:number;expects:string}[] = []
  for (const group of output.split(/^(?=(?:ERROR|FAIL): )/m)) {
    const name = /^FAIL: ([^\n]+)\n/.exec(group)?.[1].trim()
    if (!name || !locations[name] || !/^AssertionError: [^\n]+ not raised(?:$| )/m.test(group)) continue
    const expected = /^\s*(?:with\s+)?self\.assertRaises(?:Regex)?\(\s*([A-Za-z_]\w*(?:\.\w+)*)\s*[,)]/m.exec(group)?.[1]
    if (expected) unmet.push({test:name,file:locations[name].file,line:locations[name].line,expects:expected})
  }
  return unmet.length ? unmet : undefined
}

// A public test observed a normal return where it expected a raised exception.
// Offer the model existing exits from conditional branches in the diagnosed
// function, including each distinct guarded occurrence of a repeated statement.
export function conditionalPythonExits(source:string, diagnosis:readonly number[], executed?:ReadonlySet<number>) {
  const lines = source.split(/\r?\n/)
  const found = new Set<number>()
  for (const location of diagnosis) {
    let start = Math.min(location-1,lines.length-1)
    while (start>=0 && !/^\s*(?:async )?def \w+\s*\(/.test(lines[start])) start--
    if (start<0) continue
    const base = lines[start].match(/^\s*/)![0].length
    for (let i=start+1; i<lines.length; i++) {
      if (!lines[i].trim() || /^\s*#/.test(lines[i])) continue
      const indent = lines[i].match(/^\s*/)![0].length
      if (indent<=base) break
      if (executed && !executed.has(i+1)) continue
      if (!/^\s*(?:continue|pass|return(?:\s+[^#]+)?)\s*(?:#.*)?$/.test(lines[i])) continue
      for (let j=i-1;j>start;j--) {
        if (!lines[j].trim() || /^\s*#/.test(lines[j]) || lines[j].match(/^\s*/)![0].length>=indent) continue
        if (/^\s*(?:if|elif|else|except)\b.*:\s*(?:#.*)?$/.test(lines[j])) {found.add(j+1);found.add(i+1)}
        break
      }
    }
  }
  return found.size && found.size<=32 ? found : undefined
}

// Match completed assertions to the stop itself or to assertions the same
// pinned caller could no longer reach. A changed traceback alone is ambiguous.
function interruptedPublicAssertions(completed?: PublicUnitLocations, interrupted?: PublicUnitLocations) {
  if (!completed || !interrupted) return []
  return Object.entries(interrupted).flatMap(([name, now]) => {
    const from = completed[name]
    if (!from?.progress || !now.progress || from.file !== now.file ||
        from.progress.command !== now.progress.command || from.progress.callerHash !== now.progress.callerHash) return []
    const stoppedBefore = now.progress.stoppedBefore ?? []
    return from.progress.completed.filter(line => line === now.line || stoppedBefore.includes(line))
      .map(line => ({ location: now.file + ":" + line, failed: line === now.line && now.kind === "FAIL" }))
  })
}

export function lostPublicAssertions(previous?: PublicUnitLocations, current?: PublicUnitLocations) {
  return interruptedPublicAssertions(previous, current).map(step => step.location)
}

export function publicAssertionProgress(previous?: PublicUnitLocations, current?: PublicUnitLocations, source: "workspace" | "candidate" = "workspace") {
  const steps = interruptedPublicAssertions(current, previous)
  if (!steps.length) return
  const failed = steps.filter(step => step.failed).map(step => step.location)
  const additional = steps.filter(step => !step.failed).map(step => step.location)
  if (source === "candidate") {
    const completed = [
      failed.length && "the previously failing public " + (failed.length === 1 ? "assertion" : "assertions") + " at " + failed.join(", "),
      additional.length && "additional public assertions at " + additional.join(", "),
    ].filter(Boolean)
    return "This disposable candidate completed " + completed.join(" and ")
  }
  return [
    failed.length && "On this checked source the previously failing public " +
      (failed.length === 1 ? "assertion" : "assertions") + " completed at " + failed.join(", "),
    additional.length && "Additional public assertions completed at " + additional.join(", "),
  ].filter(Boolean).join(". ") + ". The registered command still failed later. Preserve the completed assertions during repair."
}

export function advancedPublicUnit(previous?: PublicUnitLocations, current?: PublicUnitLocations) {
  if (!previous || !current || Object.keys(previous).length !== Object.keys(current).length) return false
  const cases = Object.entries(previous)
  if (!cases.every(([name, from]) => {
    const to = current[name]
    return to && to.file === from.file && from.progress?.command === to.progress?.command &&
      from.progress?.callerHash === to.progress?.callerHash
  })) return false
  if (lostPublicAssertions(previous, current).length) return false
  if (cases.some(([name, from]) => current[name].progress?.completed.includes(from.line))) return true
  let advance = false
  for (const [name, from] of cases) {
    const to = current[name]
    if (from.kind === "ERROR" && to.kind === "FAIL") advance = true
    else if (to.kind !== from.kind || to.line !== from.line) return false
  }
  return advance
}

export function publicRegression(best: string[], current: string[]) {
  return best.length < current.length && best.every(name => current.includes(name))
}

export function exactSourceAnchors(source: string, focus?: number | ReadonlySet<number>) {
  const lines = source.split(/\r?\n/)
  const sep = source.includes("\r\n") ? "\r\n" : "\n"
  if (lines.length > 300) return
  const found = new Set<string>()
  for (let i = 0; i < lines.length; i++) {
    if (typeof focus === "number" ? Math.abs(i+1-focus)>8 : focus && !focus.has(i+1)) continue
    if (!lines[i].trim() || /^\s*(?:\/\/|#|\/\*|\*)/.test(lines[i])) continue
    for (let back = 0; back <= Math.min(i,3); back++) {
      const text = lines.slice(i-back,i+1).join(sep)
      const at = source.indexOf(text)
      if (at >= 0 && text.length <= 420 && source.indexOf(text,at+1) < 0) {
        found.add(text)
        break
      }
    }
  }
  if (found.size && [...found].join("").length <= 18000) return [...found]
}

// A runtime assertion in an operator-pinned public source is evidence that
// this C candidate compiled. Only a later compiler diagnostic for the same
// implementation is used to establish a loss of that property.
/** A pinned public caller reported a literal C++ exception from the checked source. */
export function nativeExceptionLines(root: string, target: string, output: string, pinned: Record<string,string>, source: string) {
  if (!/\.(?:cc|cpp|cxx|mm)$/i.test(target) || source.length > 64_000 || output.length > 64_000) return
  if (/^.+?:\d+(?::\d+)?: (?:fatal )?error:/im.test(output)) return
  const publicCaller = [...output.matchAll(/^\s*File "([^"\n]+)", line \d+, in /gm)].some(match =>
    Object.hasOwn(pinned, path.relative(root, path.resolve(root, match[1]))))
  if (!publicCaller) return
  const diagnostics = new Set(output.split(/\r?\n/).map(row => row.trim().replace(/^[\w .()[\]-]{1,72}: /, "")))
  const sites = new Set<number>()
  for (const [index, row] of source.split(/\r?\n/).entries()) {
    const literal = /^\s*(?:if\s*\([^;]+\)\s*)?throw\s+std::(?:runtime_error|logic_error|invalid_argument|out_of_range|domain_error|length_error|range_error|overflow_error|underflow_error)\s*\(\s*"([^"\\\n]{4,160})"\s*\)\s*;/.exec(row)
    if (literal && diagnostics.has(literal[1])) sites.add(index + 1)
  }
  return sites.size ? sites : undefined
}

export function nativePublicPhase(root: string, target: string, output: string, pinned: Record<string,string>, exceptionLines?: ReadonlySet<number>) {
  if (!/\.(?:c|cc|cpp|cxx|m|mm)$/i.test(target)) return
  let assertion = false
  for (const row of output.split(/\r?\n/)) {
    const error = /^(.+?):\d+(?::\d+)?: (?:fatal )?error:/i.exec(row)
    if (error && path.resolve(root,error[1]) === target) return "compiler"
    const fail = /\b(?:check|assertion) failed at (.+?):\d+:/i.exec(row)
    if (fail && Object.hasOwn(pinned, path.relative(root,path.resolve(root,fail[1])))) assertion = true
  }
  if (assertion || exceptionLines?.size) return "runtime"
}

export function publicTraceLines(file: string, diagnostic: string, preferred: readonly string[] = []) {
  const match = /Diagnostic replay of ([A-Za-z_][A-Za-z0-9_]*\.py): ([^\n]+)/.exec(diagnostic)
  if (!match || path.basename(file) !== match[1]) return
  const lines = new Set<number>()
  const functions = new Set<number>()
  const publicApi = new Set<number>()
  for (const location of match[2].split(" -> ").slice(-16)) {
    const hit = /^(<module>|[A-Za-z_][A-Za-z0-9_]*):(\d+)(?: \(return\))?$/.exec(location.trim())
    if (!hit) continue
    const line = Number(hit[2])
    lines.add(line)
    if (hit[1] !== "<module>") functions.add(line)
    if (preferred.includes(hit[1])) publicApi.add(line)
  }
  return publicApi.size ? publicApi : functions.size ? functions : lines.size ? lines : undefined
}

export function publicCheckText(root: string, output: string) {
  return output.replaceAll(root + path.sep,"").replace(/^Ran (\d+ tests?) in [0-9.]+s$/gm,"Ran $1")
}

export function checkedEnvironment(entries: string[]) {
  return entries.map(entry => entry.replace(/^[ \t]*Global config: [^\n]*\n?/gm,""))
}

export function checkedSourceWindow(lines: string[], focus?: number | ReadonlySet<number>) {
  const selected = typeof focus === "number" ? [focus] : focus && [...focus]
  return lines.map((source,i) => ({line:i+1,source})).filter(row =>
    !selected?.length || selected.some(line => Math.abs(line-row.line)<=5))
}

export function changedPublicStatements(current: string, alternative: string) {
  const old = current.split(/\r?\n/)
  const next = alternative.split(/\r?\n/)
  // The split after a final newline does not supply a source line to anchor an insertion.
  if (old.at(-1) === "") old.pop()
  if (next.at(-1) === "") next.pop()
  let start = 0, a = old.length, b = next.length
  while (start < a && start < b && old[start] === next[start]) start++
  while (a > start && b > start && old[a-1] === next[b-1]) { a--; b-- }
  if (a === start && b === start && current.endsWith("\n") === alternative.endsWith("\n")) return
  if (a === start) {
    let left = start - 1, right = start
    while (left > 0 && !old[left].trim()) left--
    while (right + 1 < old.length && !old[right].trim()) right++
    const context = [left, right].filter(i => i >= 0 && i < old.length)
      .map(i => ({ line: i + 1, source: old[i].slice(0, 400) }))
    if (b === start) return alternative.endsWith("\n")
      ? { kind: "insertion", line: start, context, inserted: "\n" }
      : { kind: "deletion", line: start, context, removed: "\n" }
    return { kind: "insertion", line: start + 1, context, inserted: next.slice(start, b).join("\n").slice(0, 1200) }
  }
  return {line:start+1,current:old.slice(start,a).join("\n").slice(0,1200),alternative:next.slice(start,b).join("\n").slice(0,1200)}
}

// The rolled-back edit and the latest proposal describe different events on the same base.
export function rejectedRepairs() {
  const latest = new Map<string, string>()
  const rollback = new Map<string, string>()
  return {
    set(key: string, reason: string) { latest.set(key, reason) },
    restored(key: string, before: string, after: string, regression: string, diagnostic: string) {
      latest.set(key, regression)
      rollback.set(key, JSON.stringify({rejectedChange: changedPublicStatements(before, after), regression,
        diagnostic: diagnostic.slice(-1200)}))
    },
    get(key: string) {
      return latest.get(key)
    },
    messages(root: string, key: string | undefined, input: string, feedback = "",
      {comparison = "", drafts}: {comparison?: string; drafts?: string} = {}) {
      const previous = key && rollback.get(key)
      if (key && previous) {
        const recent = latest.get(key)
        const included = input + feedback + comparison
        if (recent && !included.includes(recent) && !included.includes(JSON.stringify(recent))) feedback += "\n" + recent
      }
      // Normalize prose separately so verified changes, receipts and draft bytes stay exact.
      const proposal = drafts === undefined ? publicCheckText(root, input) : input
      return [{role: "user" as const, content: proposal + publicCheckText(root, feedback) + comparison +
        (previous ? "\n" + previous : "") + (drafts ?? "") +
        "\nReturn only the requested JSON object. The host will request approval before applying the proposal."}]
    },
  }
}

export function universalValidation(reference: string | undefined) {
  const quote = reference?.match(/\bif any [^.\n]{1,100}?\b(?:is|are) invalid\b[^.\n]{0,160}/i)?.[0]
  if (quote) return {requirement:quote,examples:["a single invalid item","an invalid item among valid items","all items invalid"]}
}

export function alternativePatchSchema(anchors?: string[]): JSONSchema7 {
  return {type:"object",required:["alternatives"],additionalProperties:false,properties:{alternatives:{
    type:"array",minItems:2,maxItems:3,items:checkedProposalSchema(true,anchors),
  }}}
}

export function distinctPatches(response: string, source: string, anchors: string[] | undefined, seen: Set<string>,
  report?: (reason: string) => void, previouslyRejected?: (content: string) => string | undefined,
  invalidAlternative?: (response: string, reason: string, index: number) => void) {
  let value
  try { value = JSON.parse(response) } catch {
    report?.("The alternatives could not be parsed as JSON.")
    return []
  }
  if (!Array.isArray(value?.alternatives) || !value.alternatives.length || value.alternatives.length > 3) {
    report?.("Supply one to three independent alternatives.")
    return []
  }
  const result = new Set<string>()
  for (const [index, item] of value.alternatives.entries()) {
    const issue = (reason: string) => report?.("Alternative " + (index + 1) + ". " + reason)
    const reasons: string[] = []
    const response = JSON.stringify(item)
    const content = checkedProposalContent(response, source, true, reason => { issue(reason); reasons.push(reason) })
    if (!content) {
      invalidAlternative?.(response, "Alternative " + (index + 1) + ". " + reasons.join(" "), index + 1)
      continue
    }
    const outside = anchors && item.edits.findIndex((edit: { before: string }) => !anchors.includes(edit.before))
    if (outside !== undefined && outside >= 0) {
      issue("Edit " + (outside + 1) + " uses an anchor outside this request's permitted choices.")
      continue
    }
    const rejected = previouslyRejected?.(content)
    if (Buffer.byteLength(content) > 65536) issue("The result exceeds the 65536-byte candidate limit.")
    else if (seen.has(content)) issue("This complete candidate was already checked on this snapshot.")
    else if (rejected) issue(rejected)
    else if (result.has(content)) issue("The result duplicates another alternative in this response.")
    else result.add(content)
  }
  return [...result]
}

export function tracedPublicLines(output:string, file:string) {
  if (output.length>4096) return
  try {
    const value=JSON.parse(output.trim())
    if (!value || value.file!==file || !Array.isArray(value.lines) || value.lines.length>256 ||
        !value.lines.every((line:unknown)=>Number.isInteger(line) && Number(line)>0 && Number(line)<=16384)) return
    return [...new Set<number>(value.lines)]
  } catch { return }
}
