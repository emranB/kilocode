import type { WorkerCommandHandoff } from "./worker-turn"
import path from "node:path"
import { Effect } from "effect"
import { ollamaHasModel, ollamaInstalledModels } from "@opencode-ai/core/util/ollama"
import { handoffOrder, inModelSuite } from "@opencode-ai/core/util/sovereign-routing"
import type { MessageV2 } from "@/session/message-v2"
import type { Provider } from "@/provider/provider"
import { browserFailure, type Check } from "./evidence"
import { editReceipts, mutationTools } from "./edit-receipts"
import { unchangedPath } from "@/kilocode/session/unchanged-mutations"
import { checkContext, checkFault } from "./check-context"
import { readModelRouting } from "./routing"
import { modelReadOutput } from "./source-edit"

type Selection = MessageV2.User["model"]

export function installed(provider: Provider.Interface, requested: Selection) {
  const suite = readModelRouting()
  if (!suite || suite === true || !suite.autoEscalation || !inModelSuite(suite, requested)) {
    return Effect.succeed([requested])
  }
  return Effect.gen(function* () {
    const catalog = yield* provider.list()
    const options = Object.values(catalog).find((provider) => provider.id === "ollama")?.options
    const found = options ? yield* Effect.tryPromise(() => ollamaInstalledModels(
      typeof options.baseURL === "string" ? options.baseURL : undefined,
      typeof options.apiKey === "string" ? options.apiKey : undefined,
    )).pipe(Effect.orElseSucceed(() => new Set<string>())) : new Set<string>()
    const choices = Object.values(catalog).flatMap((provider) => Object.values(provider.models))
      .filter((model) => model.providerID !== "ollama" || ollamaHasModel(found, model.id))
      .map((model) => ({ providerID: model.providerID, modelID: model.id }))
    const ordered = handoffOrder(suite, choices).reverse()
    const index = ordered.findIndex((model) => model.providerID === requested.providerID && model.modelID === requested.modelID)
    return index >= 0 ? [requested, ...ordered.slice(index + 1)] : [requested]
  })
}

export const parallel = [
  "Use the task tool for distinct, independent work when there is enough work to overlap.",
  "Run independent investigations in background at the current model tier. Keep writes in the parent unless workers have disjoint, explicit scope.",
  "Collect required results, apply their findings to the working tree, and verify the combined candidate before reporting success.",
].join(" ")

export function diagnostic(check: Pick<Check, "name" | "output" | "evidence">) {
  const browser = browserFailure(check.output)
  if (browser) return check.name + "\n" + browser
  if (check.evidence) return JSON.stringify(check.evidence)
  const output = check.output.replace(/^(?:id|pid|lifetime|cwd|command): .*$/gm, "").replace(/\n{3,}/g, "\n\n").trim()
  return check.name + "\n" + output
}

export function checkIdentity(check: Check, root: string) {
  const fault = checkFault(check.name, check.raw ?? check.output, root, undefined, check.command)
  if (fault) return JSON.stringify([check.name, fault.file, fault.line, fault.detail, fault.requirement])
  return diagnostic(check).replace(/^Full output saved to: .*$/gm, "").trim()
}

export function recovery(route: readonly Selection[]) {
  let tier = 0
  let count = 0
  const history: string[] = []
  let repeated = false
  const advance = () => {
    if (tier + 1 >= route.length) return false
    tier++
    count = 0
    history.length = 0
    return true
  }
  return {
    advance,
    get recovering() { return count > 0 },
    get repeated() { return repeated },
    get model() {
      return route.at(tier)
    },
    fail(signature: string) {
      count++
      repeated = history.includes(signature)
      history.push(signature)
      if (history.length > 4) history.shift()
      const same = history.slice(-3).every((value) => value === signature) && history.length >= 3
      const cycle = history.length >= 4 && history.at(-1) === history.at(-3) && history.at(-2) === history.at(-4)
      if (count >= 2 && advance()) return "handoff"
      if (tier + 1 === route.length && (same || cycle)) return "stalled"
      return count % 2 ? "diagnostic" : "requirements"
    },
  }
}

export { mutationTools } from "./edit-receipts"

// Each installed tier gets its chance before the parent uses its final alternative.
export function invalidToolRetries() {
  let usedAlternative = false
  return (route: ReturnType<typeof recovery>) => {
    if (route.advance()) return "handoff"
    if (usedAlternative) return "stalled"
    usedAlternative = true
    return "alternative"
  }
}

export function exhaustedReasoning(parts: MessageV2.WithParts["parts"], invalidTool: boolean) {
  if (!parts.some(part => part.type === "reasoning" && part.text.trim())) return false
  if (parts.some(part => part.type === "tool" && part.state.status === "completed")) return false
  return invalidTool || !parts.some(part => part.type === "text" && !part.ignored && !part.synthetic && part.text.trim())
}

export function narratedParallelTool(parts: MessageV2.WithParts["parts"]) {
  if (parts.some(part => part.type === "tool")) return false
  return parts.some(part => part.type === "text" && !part.ignored && !part.synthetic &&
    /\b(?:worker plan|isolated (?:worker )?plan|verify_parallel)\b/i.test(part.text) &&
    /^(?:\[\s*(?:uses?|using|calls?|calling|invokes?|invoking|runs?|running)\s+|I(?:'ll| will| am going to)\s+(?:use|call|invoke|run)\s+)/i.test(part.text.trim()))
}

export const observationTools = new Set(["read", "glob", "grep"])

// Preserve the latest copy of each identical observation in the model input.
export function dedupeObservations(messages: MessageV2.WithParts[]): MessageV2.WithParts[] {
  const seen = new Map<string, Set<string>>()
  return messages.slice().reverse().map(message => ({
    ...message,
    parts: message.parts.slice().reverse().map(part => {
      if (part.type !== "tool" || !observationTools.has(part.tool) ||
        part.state.status !== "completed" || part.state.attachments?.length || part.state.time.compacted ||
        part.state.output.length < 160) return part
      const outputs = seen.get(part.tool) ?? new Set<string>()
      seen.set(part.tool, outputs)
      if (!outputs.has(part.state.output)) {
        outputs.add(part.state.output)
        return part
      }
      return { ...part, state: { ...part.state, output: "Identical result. See the most recent copy of this observation." } }
    }).reverse(),
  })).reverse()
}

type Attempt = {
  snapshot?: string
  model?: string
  check: string
  passed: boolean
  details: string
  outputPath?: string
  outputBytes?: number
  edits: string[]
}

// The verification tool persists each complete receipt. Keep a turn-local
// index independent of the compacted message window for choosing prior evidence.
export function retryEvidence() {
  const focus = checkContext()
  const attempts = new Map<string, Attempt>()
  const browserReads = new Map<string, {file: string; input: boolean; excerpt: string}>()
  type RejectedWorkerEdit = Pick<ReturnType<ReturnType<typeof editReceipts>["results"]>[number],
    "receiptID" | "sessionID" | "tool" | "path" | "outcome" | "detail">
  const workers = new Map<string, { tool: string; result: string; rejectedEdit?: RejectedWorkerEdit }>()
  const rejected = new Map<string, {tool: string; fields: string[]; error: string; model: string; count: number}>()
  const interruptions = new Map<string, {checkpoint?: string; model: string; detail: string; count: number}>()
  const consumed = new Set<string>()
  const edits = editReceipts()
  const observations = new Map<string, string>()
  type Repeat = { kind: "ambiguous" | "edit" | "denial" | "tool" | "check" | "retry" | "unchanged" | "observation"; target: string; detail: string; direction?: string; snapshot?: string }
  let repeat: Repeat | undefined
  let ambiguousEdit: { file: string; before: string; after: string; snapshot?: string } | undefined
  let repeatedEditReceipt: string | undefined
  let lastFailedTarget: string | undefined
  let boundaryRejection: string | undefined
  const failedEdits = new Set<string>()
  let workerFailed = false
  let workerChanges = false
  let verifyAccepted = false
  let workerCommand: WorkerCommandHandoff | undefined
  let pendingWorkerPlan: { scope: string; receipt?: string } | undefined
  const workerGuidance = () => pendingWorkerPlan && [
    "Verified worker changes are still isolated. Only change the pending scope. Preserve the verified sibling files for the parent project verifier to integrate.",
    pendingWorkerPlan.scope,
    pendingWorkerPlan.receipt ? "Full worker handoff: " + pendingWorkerPlan.receipt : "See the original verification tool receipt for the full handoff.",
  ].join("\n")
  return {
    workerGuidance,
    importWorkerEdits: edits.merge,
    fullyRepeatedRead: focus.fullyRepeated,
    testedFailure: focus.tested,
    parserEdit(checkpoint?: string) { return focus.parserEdit(checkpoint, ambiguousEdit?.snapshot === checkpoint ? ambiguousEdit : undefined) },
    notice(kind: Repeat["kind"], target: string, detail: string, direction?: string, snapshot?: string) {
      // A repeated verification at the same candidate can confirm the same
      // blocked edit. Keep its concrete file and tool error in the foreground.
      if ((kind === "check" || kind === "retry") && (repeat?.kind === "edit" || repeat?.kind === "ambiguous" || repeat?.kind === "denial" || repeat?.kind === "observation")) return
      repeat = {kind, target, detail, direction, snapshot}
    },
    interruption(checkpoint: string | undefined, model: string, detail: string) {
      const key = JSON.stringify([checkpoint, detail])
      const count = (interruptions.get(key)?.count ?? 0) + 1
      interruptions.delete(key)
      interruptions.set(key, {checkpoint, model, detail: detail.slice(0, 1200), count})
      return count
    },
    supersedeEdits(receipts: string[]) {
      for (const id of receipts) failedEdits.delete(id)
      if (repeatedEditReceipt && receipts.includes(repeatedEditReceipt) && repeat?.kind === "edit") {
        repeat = undefined
        lastFailedTarget = undefined
      }
    },
    get hasEditFailure() { return failedEdits.size > 0 || workerFailed || workerChanges },
    get nextEditAction() {
      if (repeat?.kind === "observation" || repeat?.kind === "ambiguous") return repeat.direction
      if (boundaryRejection) return boundaryRejection
      if (verifyAccepted) return "Run the applicable project checks against the current changes and report their results."
      if (workerFailed || failedEdits.size) return "Read the current target at the affected lines. Copy a short unique exact oldString, or use apply_patch with matching context when available. Preserve accepted edits and run the applicable checks."
    },
    invalidTool(tool: string, fields: string[], error: string, model: string) {
      const row = {tool, fields: fields.toSorted().slice(0, 20), error: error.slice(0, 1600), model}
      const key = JSON.stringify(row)
      const count = (rejected.get(key)?.count ?? 0) + 1
      rejected.set(key, {...row, count})
      if (count > 1) repeat = {kind: "tool", target: tool, detail: error,
        direction: "Inspect the available definition for " + tool + " and correct the rejected fields, or take a different permitted action directly."}
      return count
    },
    checks(snapshot: string | undefined, model: string | undefined, checks: Check[], edits: string[], root?: string) {
      for (const check of checks) {
        if (root) focus.record(check.name, check.passed, check.passed ? undefined : checkFault(check.name, check.raw ?? check.output, root, snapshot, check.command), snapshot)
        const output = (check.raw ?? check.output).replace(/^(?:id|pid|lifetime|cwd|command): .*$/gm, "").trim()
        const lines = output.split(/\r?\n/).filter(line =>
          /(?:^\s*(?:ok |not ok |[✔✖✓×]|expected:|actual:|at )|AssertionError|failed|error:)/i.test(line))
        const details = browserFailure(output) ?? (output.length <= 1200 || !lines.length ? output : lines.slice(0, 22).join("\n")).slice(0, 1200)
        const row = { snapshot, model, check: check.name, passed: check.passed, details, edits, outputPath: check.outputPath, outputBytes: check.outputBytes }
        attempts.set(JSON.stringify(row), row)
      }
    },
    observe(message: MessageV2.WithParts, root: string, inputs: Record<string, string> | undefined) {
      edits.observe(message, root)
      const parts = message.parts
      for (const [index, part] of parts.entries()) {
        if (part.type === "text" && part.synthetic && part.metadata?.background && part.metadata.workerCommandHandoff)
          workerCommand = part.metadata.workerCommandHandoff
        if (part.type === "text" && part.synthetic && part.metadata?.background && part.metadata.workerCheckFault) {
          const fault = part.metadata.workerCheckFault
          focus.record(fault.check, false, fault)
        }
        if (part.type !== "tool" || (part.state.status !== "completed" && part.state.status !== "error") ||
          consumed.has(part.id)) continue
        consumed.add(part.id)
        const state = part.state
        const boundary = parts.slice(index + 1).find(p => p.type === "step-finish" || p.type === "step-start")
        const snapshot = boundary?.type === "step-finish" ? boundary.snapshot : undefined
        if (part.tool === "task" && state.metadata?.workerCommandHandoff) workerCommand = state.metadata.workerCommandHandoff
        if (state.status === "completed") {
          if (part.tool === "background_process" && ["verify_parallel", "verify_project"].includes(state.input.action)) {
            const plan = state.metadata.parallel
            if (plan?.status === "passed") pendingWorkerPlan = undefined
            else if (typeof plan?.workerHandoff?.scope === "string") pendingWorkerPlan = plan.workerHandoff
          }
          const fault = state.metadata.workerCheckFault
          if (fault && (part.tool === "task" || part.tool === "bash" || part.tool === "background_process"))
            focus.record(fault.check, false, fault)
          if (part.tool === "background_process" && state.input.action === "verify_project" && Array.isArray(state.metadata.checks)) {
            const tested = typeof state.metadata.testedSnapshot === "string" ? state.metadata.testedSnapshot : snapshot
            for (const check of state.metadata.checks as Check[]) {
              const failure = !check.passed ? checkFault(check.name, check.raw ?? check.output, root, tested, check.command) : undefined
              if (tested) focus.record(check.name, check.passed, failure, tested)
            }
          }
        }
        if (state.status === "completed" && repeat?.kind === "tool" && repeat.target === part.tool) repeat = undefined
        if (mutationTools.has(part.tool)) {
          const file = typeof state.input.filePath === "string" ? path.relative(root, path.resolve(root, state.input.filePath)) : ""
          const outcome = state.status === "error" ? "rejected" : unchangedPath(part) ? "unchanged" : "applied"
          const detail = state.status === "error" ? state.error.slice(0, 900) :
            state.status === "completed" ? state.title.slice(0, 140) : ""
          if (part.tool === "write" && state.status === "completed" && state.metadata?.confirmedExistingContent === true &&
              typeof state.input.content === "string" && file && !file.startsWith("..") && !path.isAbsolute(file))
            focus.confirmedContent(file.replaceAll("\\","/"), state.input.content, snapshot)
          if (repeat && (repeat.kind === "edit" || repeat.kind === "denial") && repeat.target !== file) repeat = undefined
          if (outcome === "rejected" && detail.startsWith("Edit would duplicate the existing multiline suffix")) boundaryRejection = detail
          if (outcome === "applied") {
            ambiguousEdit = undefined
            boundaryRejection = undefined
            lastFailedTarget = undefined
            repeat = undefined
          } else {
            if (file && state.status === "error" && !state.metadata?.observedSelector && /Found multiple matches for oldString/i.test(state.error)) {
              const { oldString, newString, replaceAll } = state.input
              ambiguousEdit = typeof oldString === "string" && typeof newString === "string" && !replaceAll
                ? { file: file.replaceAll("\\", "/"), before: oldString, after: newString, snapshot } : undefined
              repeat = {kind: "ambiguous", target: file, detail: state.error,
                direction: "The oldString matches multiple locations in " + file + ". Use a distinct unique anchor with surrounding source lines, or an available permitted patch."}
            } else if (file && lastFailedTarget === file) {
              const immutable = Object.hasOwn(inputs ?? {}, file.replaceAll("\\", "/"))
              const denied = immutable || state.metadata?.permissionDecision === "rule-denied" || detail.startsWith("The user has specified a rule")
              repeat = outcome === "unchanged"
                ? {kind: "unchanged", target: file, detail: "The tool completed without changing this file."}
                : {kind: denied ? "denial" : "edit", target: file, detail, snapshot,
                  direction: !denied && state.metadata?.observedSelector
                    ? "Review the exact selector and replacement in edit receipt " + part.id +
                      ` for lines ${state.metadata.observedSelector.start}-${state.metadata.observedSelector.end}.`
                    : undefined}
            }
            repeatedEditReceipt = part.id
            lastFailedTarget = file
          }
          verifyAccepted = outcome === "applied"
          if (outcome === "rejected" || outcome === "unchanged") failedEdits.add(part.id)
        }
        if (failedEdits.size && part.tool === "read" && state.status === "completed" && typeof state.input.filePath === "string")
          observations.set(path.relative(root, path.resolve(root, state.input.filePath)), modelReadOutput(state.output).slice(0, 700))
        if (part.tool === "task" || (part.tool === "background_process" && state.input.action === "verify_parallel")) {
          // A context reset can remove the original tool reply. Keep the cause and
          // the child receipt together even when the display text must be shortened.
          const delegated = editReceipts()
          delegated.merge(state.metadata?.workerEdits)
          const failed = delegated.results(Infinity).findLast(edit => edit.outcome === "rejected")
          const rejectedEdit = failed && {receiptID: failed.receiptID, sessionID: failed.sessionID,
            tool: failed.tool, path: failed.path, outcome: failed.outcome, detail: failed.detail}
          const row = {tool: part.tool, result: (state.status === "error" ? state.error : state.output).slice(0, 1500), rejectedEdit}
          if (part.tool === "task" && Array.isArray(state.metadata?.workerEdits) && state.metadata.workerEdits.some(row => row?.outcome === "applied")) {
            workerChanges = true
            verifyAccepted = true
          }
          if (state.status === "error" || state.metadata?.workerCheckFault || / rejected: |Worker ended without a text report/.test(row.result)) {
            workerFailed = true
            verifyAccepted = false
          }
          workers.set(JSON.stringify(row), row)
        }
        if (part.state.status !== "completed" || part.state.time.compacted) continue
        if (part.tool === "read" && typeof part.state.input.filePath === "string") {
          const file = path.relative(root, path.resolve(root, part.state.input.filePath)).replaceAll("\\", "/")
          if (file && !file.startsWith("../") && !path.isAbsolute(file)) {
            focus.observe(file, part.state.output, snapshot, inputs?.[file])
            if (repeat?.kind === "observation" && !focus.fullyRepeated(file,snapshot)) repeat = undefined
            const lines = part.state.output.split(/\r?\n/).filter(line => /^\s*\d+:/.test(line))
            const relevant = lines.filter(line =>
              /getByRole\(|getByLabel\(|aria-|innerHTML|textContent|createElement\(|accessible|as text|checkbox|textbox/i.test(line))
            if (relevant.length) browserReads.set(file, { file, input: Object.hasOwn(inputs ?? {}, file),
              excerpt: relevant.slice(0, 10).map(line => line.slice(0, 220)).join("\n").slice(0, 900) })
          }
        }

      }
    },
    render(plan: string, revision: string, scope: string, checkpoint: string | undefined,
           candidate: string | undefined, files: string[], unresolved: string, tools: readonly string[] = [], projectionLimit = 11000) {
      const words = new Set(unresolved.toLowerCase().match(/[a-z0-9_.-]{4,}/g) ?? [])
      const rows = [...attempts.values()]
      const latest = rows.slice(-2)
      const score = (row: Attempt) => [...new Set(row.details.toLowerCase().match(/[a-z0-9_.-]{4,}/g) ?? [])]
        .filter(word => words.has(word)).length
      const ranked = rows.slice().reverse().sort((a, b) => score(b) - score(a))
      const latestPasses = [...new Set(rows.filter(row => row.passed).map(row => row.check))]
        .map(check => rows.findLast(row => row.check === check && row.passed))
      const selected = [...new Set([...latest, ...latestPasses, rows[0], ...ranked])].filter(row => !!row).slice(0, 6)
      const readRows = [...browserReads.values()]
      const browserContext = /waiting for (?:getBy|locator\()/.test(unresolved) ? [
        ...readRows.filter(row => !row.input).slice(-2),
        ...readRows.filter(row => row.input).slice(-2),
      ] : undefined
      const record = { projection: "Selected excerpts for this turn. See original session messages, tool receipts, and project files for complete evidence.", planRevision: revision, plan, scope, originalCheckpoint: checkpoint, currentCandidate: candidate,
          workingTreeChanges: files.slice(0, 20).map(file => file.slice(0, 120)),
          workerCommand: workerCommand && {...workerCommand, matchesCurrentSnapshot: !!candidate && candidate === workerCommand.snapshot},
          attemptCount: rows.length, attempts: selected.map(row => ({...row, stale: !candidate || row.snapshot !== candidate})),
          editResults: edits.results(8, unresolved),
          acceptedEdits: edits.accepted().slice(-12),
          interruptedAttempts: [...interruptions.values()].slice(-3),
          latestReads: Object.fromEntries([...observations].slice(-2)),
          invalidToolAttempts: [...rejected.values()].slice(-4), workerFindings: [...workers.values()].slice(-2), priorBrowserReads: browserContext, nextAction: unresolved.length <= 2000 ? unresolved : unresolved.slice(0, 1000) + "\n[…]\n" + unresolved.slice(-990) }
      // Keep originals in tool receipts. Preserve the current contract, checks,
      // and checkpoint when older worker output would crowd the active turn.
      const parser = focus.parserCheck(candidate)
      const priorPass = parser && rows.findLast(row => row.check===parser && row.passed && row.snapshot && row.snapshot!==candidate)
      const checkpointNote = priorPass ? "Previously passed " + priorPass.check + " at checkpoint " + priorPass.snapshot + ". Preserve the unrelated changes from that checkpoint.\n" : ""
      const limit = Math.min(1500, Math.floor(projectionLimit * 0.16))
      const lead = checkpointNote + (boundaryRejection ? boundaryRejection + "\n" : "")
      const publicContext = (lead + focus.render(candidate, Math.max(0,limit-lead.length))).slice(0,limit)
      // The foreground task is the current failure. Keep the plan, prior receipts
      // and observed source addressable without repeating every older diagnostic.
      const currentFailure = rows.findLast(row => !row.passed && row.snapshot === candidate)
      if (currentFailure?.outputPath && focus.tested(candidate)) {
        const related = record.attempts.filter(row => row.stale || row.passed).map(row => ({
          ...row, details: !row.stale && row.passed && row.outputPath ? "" : row.details.slice(0, 180), edits: row.edits.slice(-1),
        }))
        record.attempts = [{
          ...currentFailure, stale: false, details: currentFailure.details.slice(0, publicContext ? 240 : 800), edits: currentFailure.edits.slice(-1),
        }, ...related]
        record.latestReads = {}
        if (focus.parserCheck(candidate)) {
          record.attempts[0].details = "See the current parser diagnostic and full output receipt."
          record.workerFindings = record.workerFindings.filter(row => row.rejectedEdit)
          record.interruptedAttempts = []
        }
        // A context reset can remove every original tool message from the next request.
        const recentEdits = new Set(record.editResults.slice(-2))
        record.editResults = record.editResults.filter(row => row.outcome === "applied" || recentEdits.has(row)).map(row => ({
          ...row, before: undefined, after: undefined, detail: recentEdits.has(row) ? row.detail.slice(0, 160) : "",
        }))
        const lastDelegatedFailure = record.workerFindings.findLast(row => row.rejectedEdit)
        record.workerFindings = record.workerFindings.filter((row, index, all) =>
          row === lastDelegatedFailure || index === all.length - 1).map(row => ({...row, result: row.result.slice(0, 240)}))
        record.nextAction = record.nextAction.split("\n\nLatest verification failure:")[0]
      }
      projectionLimit -= publicContext.length
      if (JSON.stringify(record).length > projectionLimit) {
        record.workerFindings = record.workerFindings.map(row => ({...row, result: row.result.slice(0, 300)}))
        record.attempts = record.attempts.map(row => ({...row, edits: row.edits.slice(-1),
          details: row.stale || row.passed ? row.details.slice(0, 180) : row.details.slice(0, 900)}))
        record.invalidToolAttempts = record.invalidToolAttempts.slice(-1)
        if (JSON.stringify(record).length > projectionLimit) {
          record.latestReads = Object.fromEntries(Object.entries(record.latestReads).map(([file,text]) => [file,text.slice(0,180)]))
          record.editResults = record.editResults.map(row => ({...row, before:row.before?.slice(0,72), after:row.after?.slice(0,72), detail:row.detail.slice(0,240)}))
          record.interruptedAttempts = record.interruptedAttempts.map(row => ({...row, detail:row.detail.slice(0,240)}))
          record.nextAction = record.nextAction.slice(0,1000)
        }
      }
      const history = "Session recovery record. Earlier checks apply only to their tested snapshot. Recheck after changes.\n" + JSON.stringify(record)
      const context = [publicContext, workerGuidance(), history].filter(Boolean).join("\n\n")
      // A new rejection or repeated read on this checked revision still needs an actionable response.
      const currentRetry = candidate && (repeat?.kind === "ambiguous" && ambiguousEdit?.snapshot === candidate ||
        repeat?.kind === "observation" && repeat.snapshot === candidate)
      if (!repeat || (parser && !currentRetry)) return context
      const failure = rows.findLast(row => !row.passed && row.snapshot === candidate)
      const file = JSON.stringify(repeat.target)
      let action = repeat.direction
      if (repeat.kind === "ambiguous" && tools.includes("edit") && focus.parserEdit(candidate, ambiguousEdit?.snapshot === candidate ? ambiguousEdit : undefined)) {
        action = "Use the compiler location and distinct exact edit in nextAction. Its surrounding lines identify one occurrence."
      } else if (repeat.kind === "unchanged") {
        action = "Leave the identical write behind. Use the public failure and observed implementation below to choose a distinct permitted correction."
      } else if (repeat.kind === "denial") {
        action = "Leave " + file + " unchanged. Locate the permitted implementation behind " +
          (failure ? "the failing " + JSON.stringify(failure.check) + " check" : "the unmet requirement") + " and correct it there."
      } else if (repeat.kind === "edit" && !(action && tools.includes("edit") && candidate && repeat.snapshot === candidate)) {
        const diagnostic = failure?.details.replaceAll("\\", "/") ?? ""
        const where = [...diagnostic.matchAll(/([^\s():]+):(\d+)(?::\d+)?/g)].find(match =>
          match[1] === repeat!.target || match[1].endsWith("/" + repeat!.target))
        const read = tools.includes("read") ? "Read " + file + (where
          ? " near the reported line " + where[2] + " (offset " + Math.max(1, Number(where[2]) - 4) + ", limit 12)"
          : " around the intended change, using currently present text") + ". " : ""
        const edit = tools.includes("apply_patch") ? "Use apply_patch with fresh surrounding context." :
          tools.includes("edit") ? "Use edit with a different short, unique oldString copied from that source." :
          "Choose a different permitted implementation change."
        action = focus.redundant(repeat.target, candidate)
          ? "The latest read substantially overlaps lines already inspected in " + file + " at this checkpoint. " +
            (tools.includes("edit") || tools.includes("apply_patch") ? "Use a small change anchored in the observed lines, or inspect a different public caller or implementation path." : "Inspect a different public caller or implementation path.")
          : read + edit
      }
      // Lead the latest feedback with the current decision. Keep the typed
      // record intact for compaction, promotion and machine verification.
      const observed = repeat.detail.replace(/\s+/g, " ").trim().slice(0, 240)
      return ["Repeated attempt detected", action ?? "Choose a different permitted action from the available tools.",
        "Observed " + repeat.kind + " " + file + " — " + observed,
        ...(candidate ? ["Current checkpoint " + candidate] : []), "", context].join("\n")

    },
  }
}
