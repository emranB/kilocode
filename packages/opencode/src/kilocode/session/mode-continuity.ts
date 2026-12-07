import path from "node:path"
import { Hash } from "@opencode-ai/core/util/hash"
import { Permission } from "@/permission"
import { unchangedPath } from "./unchanged-mutations"
import { readOnlyBash } from "@/kilocode/agent"
import type { MessageV2 } from "@/session/message-v2"

export function visibleText(parts: MessageV2.Part[]) {
  return parts.flatMap(part => part.type === "text" && !part.synthetic ? [part.text.trim()] : []).filter(Boolean).join("\n")
}

export function requestsWorkspaceWork(text: string) {
  return /^\s*(?:(?:please|kindly)\s+|(?:can|could|would)\s+you\s+(?:please\s+)?)?(?:implement|plan|design|build|create|fix|repair|debug|investigate|diagnose|update|modify|add|complete|resolve|inspect|check|run|prepare|write|develop)\b/i.test(text) &&
    !/\b(?:(?:only|just)\s+(?:explain|describe|suggest)|(?:do not|don't|never)\s+(?:use\s+(?:any\s+)?tools?|inspect|read|access|run\s+(?:any\s+)?tools?)|(?:ask|wait)\s+(?:me\s+)?(?:first|before))\b/i.test(text)
}

export function awaitsModeDecision(text: string) {
  const prose = text.replace(/```[\s\S]*?```|`[^`\n]+`/g, "")
  return /[?？](?=\s|$)|\bplease (?:confirm|approve|choose|select)\b/i.test(prose)
}

// A user-supplied relative filename is a possible diagnostic target. Treat model
// text as a description only; never turn free-form model commands into tool input.
export function namedWorkspaceFiles(text: string) {
  const files = new Set<string>()
  for (const match of text.matchAll(/`([^`\n]+)`|"([^"\n]+)"|'([^'\n]+)'|([^\s`"'()[\]{}<>,;!?]+)/g)) {
    const file = (match[1] ?? match[2] ?? match[3] ?? match[4]).replace(/[.:]+$/, "").replace(/^\.\//, "")
    if (!/^[\w.-][\w./ -]*\.[\w-]+$/.test(file) || file.split("/").some(part => !part || part === ".." || part === ".")) continue
    files.add(file)
  }
  return [...files]
}

export function narratedInspections(parts: MessageV2.Part[], task: string) {
  if (!requestsWorkspaceWork(task) || parts.some(part => part.type === "tool")) return []
  const lines = visibleText(parts).split("\n").map(line => line.trim()).filter(Boolean)
  if (!lines.length || !lines.every(line => /^\[[^\]\n]+\]$/.test(line))) return []
  const described = new Set(namedWorkspaceFiles(lines.join(" ")))
  return namedWorkspaceFiles(task).filter(file => described.has(file))
}

function observedDecisionFiles(text: string, history: MessageV2.WithParts[], sessionID: string, userID: string, directory?: string) {
  if (!directory) return []
  const mentioned = new Set(namedWorkspaceFiles(text))
  const files = new Set<string>()
  for (const m of history) {
    if (m.info.sessionID !== sessionID || m.info.role !== "assistant" || m.info.parentID !== userID) continue
    for (const p of m.parts) {
      if (p.type !== "tool" || p.tool !== "read" || p.state.status !== "completed" || typeof p.state.input.filePath !== "string") continue
      const file = path.relative(directory, path.resolve(directory, p.state.input.filePath)).split(path.sep).join("/")
      if (mentioned.has(file)) files.add(file)
    }
  }
  return [...files]
}

export function requestsDiagnosisApproval(task: string) {
  return /\b(?:ask\s+(?:me|the user)\s+(?:to\s+confirm|for\s+(?:confirmation|approval))|(?:get|obtain|wait for)\s+(?:my|user)\s+(?:confirmation|approval))\b/i.test(task)
}

function repairScope(task: string, available: string[]) {
  const clauses = task.split(/[.!?](?=\s|$)|[\n;]|\s+(?:and|then|but)\s+(?=(?:run|verify|read|inspect|leave|keep|preserve|edit|modify|change)\b)/i)
  const excluded = new Set(clauses.filter(c => /\b(?:(?:leave|keep)\b.*\bunchanged|preserve|(?:do not|don't|never)\s+(?:change|modify|edit|write))\b/i.test(c)).flatMap(namedWorkspaceFiles))
  const only = clauses.filter(c => /\b(?:(?:change|modify|edit|write|fix|repair)\s+only|only\s+(?:change|modify|edit|write|fix|repair))\b/i.test(c))
  const changes = clauses.filter(c => /\b(?:repair|fix|change|modify|edit|correct|update)\b/i.test(c) &&
    !/\b(?:unchanged|before|do not|don't|never)\b/i.test(c)).flatMap(namedWorkspaceFiles)
  const selected = only.length ? only.flatMap(namedWorkspaceFiles) : changes.length ? changes : available
  return { files: [...new Set(selected.filter(f => available.includes(f) && !excluded.has(f)))],
    restricted: !!only.length || !!excluded.size }
}

export const APPLY_DIAGNOSIS = "Apply fix"
export const DECLINE_DIAGNOSIS = "Keep unchanged"

export function decisionQuestion(files: string[]) {
  return files.length ? "Apply the diagnosed fix to " + files.map(file => JSON.stringify(file)).join(", ") + "?" :
    "Apply the diagnosed fix in this workspace using the current project permissions?"
}

export function pendingDiagnosis(text: string, task: string, sessionID: string, userID: string, assistantID: string,
  history: MessageV2.WithParts[] = [], directory?: string) {
  const named = namedWorkspaceFiles(task)
  const observed = observedDecisionFiles(text, history, sessionID, userID, directory)
  const conclusion = text.trim().split(/\n\s*\n/).at(-1) ?? ""
  const asked = requestsDiagnosisApproval(task)
  // A completed diagnostic plus a report grounded in its actual source is ready
  // for the requested decision. A separate clarification still belongs to the user.
  const clarification = awaitsModeDecision(conclusion) && !/\b(?:confirm|approval|approve|apply|proceed|permission|should I)\b/i.test(conclusion)
  const evidenceReady = asked && observed.length > 0 && !clarification && !/^\s*\[/.test(text) &&
    !/^(?:I(?:'ll| will)|let me)\s+(?:read|inspect|check|look)/i.test(conclusion)
  if (!evidenceReady && !requestsDiagnosisDecision(text)) return
  const scope = repairScope(task, [...new Set([...named, ...observed])])
  if (scope.restricted && !scope.files.length) return
  return { kind: "debug-diagnosis", sessionID, userID, assistantID, questionHash: Hash.fast(text), ...scope, evidenceReady } as const
}

function requestsDiagnosisDecision(text: string) {
  const last = text.trim().split(/\n\s*\n/).at(-1) ?? ""
  return /(?:^|[.!]\s+)(?:please\s+)?(?:confirm|approve)\b[^?!.]*\b(?:diagnosis|fix|correction|repair|change)\b[^?!.]*[.?!]?$/i.test(last) ||
    /(?:^|[.!]\s+)(?:(?:may|shall|should|can)\s+I\s+(?:\w+\s+){0,2}(?:apply|fix|repair|implement|proceed)|do\s+you\s+(?:approve|confirm))\b[^?]*\?$/i.test(last)
}

function affirmative(text: string) {
  return /^(?:yes(?:,\s*(?:please|go ahead|proceed|apply (?:it|the (?:fix|correction))))?|approved|confirmed|go ahead|proceed|I (?:approve|confirm)(?: the (?:diagnosis|proposed (?:fix|change|correction)))?)[.!]?(?:\s+(?:Please\s+)?(?:apply|implement|make|proceed with) (?:it|the (?:proposed |one-line |targeted )*(?:fix|correction|change|repair))[.!]?)?$/i.test(text.trim())
}

function decisionReply(text: string, decision: {files: string[]; restricted: boolean}) {
  if (affirmative(text)) return { files: decision.restricted ? decision.files : [] as string[] }
  // An affirmative with named scope grants only that subset of the original
  // request. Conditions, new targets, or an unrecognized second action stay pending.
  const scoped = /^(?:yes|approved|confirmed)[,!.]?\s+(?:please\s+)?(?:apply|make|implement)\s+(?:the\s+)?(?:proposed\s+)?(?:fix|change|repair|correction)\s+(?:to|in|for)\s+(.+?)(?:\s+(?:and(?:\s+then)?|then)\s+(?:run|rerun)\s+(?:(?:the|its)\s+)?(?:registered|supplied|project|public)\s+(?:checks?|tests?))?[.!]?$/i.exec(text.trim())
  if (!scoped) return
  const targets = scoped[1].split(/\s*,\s*|\s+and\s+/).map(value => value.trim().replace(/^[`'"]|[`'"]$/g, "").replace(/^\.\//, ""))
  if (!targets.length || !targets.every(file => decision.files.includes(file))) return
  return { files: [...new Set(targets)] }
}

export function debugApproval(messages: MessageV2.WithParts[], userID: string, sessionID: string) {
  const history = messages.filter(message => message.info.sessionID === sessionID)
  const index = history.findLastIndex(m => m.info.role === "user" && m.info.id === userID)
  if (index < 0) return
  const previous = history.slice(0, index).findLast(m => m.info.role === "assistant")
  const previousUser = history.slice(0, index).findLast(m => m.info.role === "user")
  if (previous?.info.role === "assistant" && previousUser && !previous.info.error && previous.info.agent === "debug" &&
      previous.info.parentID === previousUser.info.id) {
    const report = visibleText(previous.parts)
    const task = visibleText(previousUser.parts)
    const markedPart = previous.parts.findLast(part => part.type === "text" && part.metadata?.diagnosisDecision)
    const marker = markedPart?.type === "text" ? markedPart.metadata?.diagnosisDecision : undefined
    if (marker && marker.transport !== "native") {
      // Recompute the path ceiling, without reclassifying the assistant's wording.
      const available = [...new Set([...namedWorkspaceFiles(task),
        ...observedDecisionFiles(report, history, sessionID, previousUser.info.id, previous.info.path?.cwd)])]
      const scope = repairScope(task, available)
      if (marker.kind !== "debug-diagnosis" || marker.sessionID !== sessionID ||
          marker.userID !== previousUser.info.id || marker.assistantID !== previous.info.id || marker.questionHash !== Hash.fast(report) ||
          !Array.isArray(marker.files) || !marker.files.every((file: unknown) => typeof file === "string" && scope.files.includes(file)) ||
          (scope.restricted && !marker.files.length)) return
      return decisionReply(visibleText(history[index].parts), {files: marker.files,
        restricted: scope.restricted || (marker.evidenceReady === true && marker.files.length > 0)})
    }
    if (!marker) {
      // Older sessions do not yet have a structured decision record.
      const decision = pendingDiagnosis(report, task, sessionID, previousUser.info.id, previous.info.id, history, previous.info.path?.cwd)
      if (decision) {
        const grant = decisionReply(visibleText(history[index].parts), decision)
        if (grant) return grant
      }
    }
  }
  // The controller issued this call ID while the source was still read-only.
  // Only the owning question's persisted native answer can unlock its displayed files.
  const turn = history.slice(index + 1).filter(m => m.info.role === "assistant" && m.info.parentID === userID && !m.info.error)
  let controllerDecision = false
  for (const message of turn) {
    for (const part of message.parts) {
      if (part.type !== "text") continue
      const record = part.metadata?.diagnosisDecision
      if (record?.transport !== "native") continue
      controllerDecision = true
      if (record.kind !== "debug-diagnosis" || record.sessionID !== sessionID ||
          record.userID !== userID || record.assistantID !== message.info.id || record.questionHash !== Hash.fast(visibleText(message.parts)) ||
          typeof record.callID !== "string" || !Array.isArray(record.files)) continue
      const task = visibleText(history[index].parts)
      const scope = repairScope(task, [...namedWorkspaceFiles(task), ...observedDecisionFiles(visibleText(message.parts), history,
        sessionID, userID, message.info.role === "assistant" ? message.info.path?.cwd : undefined)])
      if (scope.restricted && !record.files.length || !record.files.every((file: unknown) => typeof file === "string" && scope.files.includes(file))) continue
      const authorized = turn.some(m => m.parts.some(p => p.type === "tool" && p.tool === "question" && p.callID === record.callID &&
        p.state.status === "completed" && !p.state.metadata.dismissed && p.state.input.questions?.[0]?.question === decisionQuestion(record.files) &&
        p.state.metadata.answers?.length === 1 && p.state.metadata.answers[0]?.length === 1 && p.state.metadata.answers[0][0] === APPLY_DIAGNOSIS))
      if (authorized) return { files: record.files as string[] }
    }
  }
  if (controllerDecision) return
  const accepted = turn.some(m => m.parts.some(part => {
    if (part.type !== "tool" || part.tool !== "question" || part.state.status !== "completed") return false
    const questions = part.state.input.questions
    const answers = part.state.metadata?.answers
    return Array.isArray(questions) && Array.isArray(answers) && questions.some((q, i) =>
      typeof q?.question === "string" && requestsDiagnosisDecision(q.question) &&
      Array.isArray(answers[i]) && answers[i].length === 1 && typeof answers[i][0] === "string" && affirmative(answers[i][0]))
  }))
  if (accepted) {
    const task = visibleText(history[index].parts)
    const scope = repairScope(task, namedWorkspaceFiles(task))
    if (!scope.restricted || scope.files.length) return { files: scope.restricted ? scope.files : [] as string[] }
  }
}

export function debugFixApproved(messages: MessageV2.WithParts[], userID: string, sessionID: string) {
  return !!debugApproval(messages, userID, sessionID)
}

export function scopedEditAllowed(target: unknown, scope: {directory: string; files: string[]}) {
  return typeof target === "string" && scope.files.some(file => path.resolve(scope.directory, file) === path.resolve(scope.directory, target))
}

const diagnosticTools = new Set(["read", "glob", "grep", "list", "question", "suggest", "todowrite", "bash",
  "semantic_search", "codebase_search", "websearch", "webfetch"])
const diagnosticShell = Permission.fromConfig({ bash: readOnlyBash })

export function availableDuringDiagnosis(name: string) {
  return diagnosticTools.has(name)
}

export function diagnosticCommandAllowed(command: unknown, checks: Set<string>) {
  return typeof command === "string" &&
    (checks.has(command) || Permission.evaluate("bash", command, diagnosticShell).action === "allow")
}

export function turnEvidence(history: MessageV2.WithParts[], userID: string) {
  const seen = new Set<string>()
  let modified = false
  let verified: boolean | undefined
  for (const message of history) {
    if (message.info.role !== "assistant" || message.info.parentID !== userID) continue
    for (const part of message.parts) {
      if (part.type !== "tool" || part.state.status !== "completed") continue
      if (["edit", "write", "apply_patch", "multiedit"].includes(part.tool) && !unchangedPath(part)) {
        modified = true
        verified = undefined
      }
      if (part.tool === "background_process" && part.state.input.action === "verify_project" && !part.state.input.phase &&
          Array.isArray(part.state.metadata?.checks) && part.state.metadata.checks.length)
        verified = part.state.metadata.checks.every((check: { passed: boolean }) => check.passed === true)
      if (!["glob", "grep", "read", "list", "bash", "background_process", "write", "edit", "apply_patch", "multiedit"].includes(part.tool)) continue
      const {input, output} = part.state
      seen.add(Hash.fast(JSON.stringify([part.tool, input.filePath, input.path, input.command, input.pattern, input.offset, input.action, output])))
    }
  }
  return { key: Hash.fast(JSON.stringify([...seen].sort())), modified, verified }
}
