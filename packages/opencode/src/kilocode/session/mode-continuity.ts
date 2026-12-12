import type { PrivateDraftRequest, WorkerPlan } from "@/kilocode/sovereign/worker-scope"
import path from "node:path"
import { isDeepStrictEqual } from "node:util"
import type { Tool } from "ai"
import z from "zod"
import { Hash } from "@opencode-ai/core/util/hash"
import { Permission } from "@/permission"
import { mutationTools, unchangedPath } from "./unchanged-mutations"
import { permissionErrorText } from "@/kilocode/sovereign/observed-lines"
import { workerCommands } from "@/kilocode/sovereign/worker-turn"
import { readOnlyBash } from "@/kilocode/agent"
import type { MessageV2 } from "@/session/message-v2"

export function visibleText(parts: MessageV2.Part[]) {
  return parts.flatMap(part => part.type === "text" && !part.synthetic ? [part.text.trim()] : []).filter(Boolean).join("\n")
}

// These decisions come from the native permission handler. A user cancellation
// or error text that merely resembles a denial must keep its normal exit.
export function codingPolicyRefusal(parts: MessageV2.Part[], confined: boolean) {
  return parts.some(part => part.type === "tool" && part.state.status === "error" &&
    (part.state.metadata?.permissionDecision === "policy-denied" ||
      (confined && ["bash", "write", "edit"].includes(part.tool) && part.state.metadata?.permissionDecision === "rule-denied")))
}

// Recognize a response consisting solely of a simulated call to an offered tool.
// Its arguments stay in text; only a later native call can request execution.
export function simulatedTool(parts: MessageV2.Part[], available: ReadonlySet<string>) {
  if (parts.some(part => part.type === "tool")) return
  const text = visibleText(parts)
  if (text.length > 16384) return
  // Providers may strip either boundary when a serialized call leaks into
  // the text channel. The opaque body never supplies native tool arguments.
  const body = text.replace(/^<\|?tool_call\|?>\s*/i, "").replace(/\s*<(?:\/tool_call|tool_call\|)>$/i, "")
  const match = /^(?:\[(?:runs?|calls?|uses?|invokes?)\s+([\w-]+)\]\s*)?(?:call\s*:\s*)?([\w-]+)\s*(?:\{[\s\S]*\}|\(\s*\{[\s\S]*\}\s*\))$/i.exec(body)
  if (!match || (match[1] && match[1] !== match[2]) || !available.has(match[2])) return
  return match[2]
}

// Older stored calls identify a cache hit by its native title. New calls also
// carry an explicit flag. Only the failed verifier can issue this receipt.
function savedWorkerReport(part: MessageV2.ToolPart, root: string) {
  const state = part.state
  if (part.tool !== "background_process" || state.status !== "completed" || state.input.action !== "verify_parallel") return
  const report = state.metadata?.parallel
  if (!report || (report.reused !== true && state.title !== "Previous worker result at the current checkpoint") ||
      !["branch-failed", "integration-failed"].includes(report.status) ||
      typeof report.directory !== "string" || !path.isAbsolute(report.directory) || path.resolve(report.directory) !== path.resolve(root) ||
      typeof report.checkpoint !== "string" || !/^[0-9a-f]{64}$/.test(report.checkpoint) ||
      typeof report.receipt !== "string" || !report.receipt) return
  return JSON.stringify([report.checkpoint, report.receipt])
}

// Keep a failed parent check attached to its command and observed source tree.
// A success for another check cannot certify it. A new tree or worker result
// needs its own evidence.
export function lastParentFailure(history: MessageV2.WithParts[], user: MessageV2.User, root: string, commands: ReadonlySet<string>, direct?: ReadonlySet<string>) {
  return lastParentResult(history, user, root, commands, true, direct)
}

export function parentCheckPassed(history: MessageV2.WithParts[], user: MessageV2.User, root: string, command: string, snapshot: string) {
  return parentCheckResult(history, user, root, command, snapshot)?.exit === 0
}

export function parentCheckResult(history: MessageV2.WithParts[], user: MessageV2.User, root: string, command: string, snapshot: string) {
  const result = lastParentResult(history, user, root, new Set([command]), false)
  return result?.snapshot === snapshot ? result : undefined
}

// The verifier emits this metadata only after read permission and a live
// checkpoint check. The worker checkpoint and the session snapshot are
// different identities. Never derive either from the displayed draft text.
function draftReadCheckpoint(part: MessageV2.ToolPart, root: string): string | undefined {
  const state = part.state
  if (state.status !== "completed") return
  const draft = state.input.privateDraft
  const report = state.metadata?.parallel
  const page = report?.page
  if (!draft || draft.edits !== undefined || report?.status !== "draft-page" || report.directory !== path.resolve(root) ||
      typeof report.receipt !== "string" || !report.receipt ||
      typeof report.checkpoint !== "string" || !/^[0-9a-f]{64}$/.test(report.checkpoint) ||
      (draft.checkpoint !== undefined && draft.checkpoint !== report.checkpoint) ||
      !page || typeof page.branch !== "string" || !page.branch || draft.branch !== page.branch ||
      typeof page.file !== "string" || !page.file || draft.file !== page.file ||
      typeof page.candidate !== "string" || !/^[0-9a-f]{64}$/.test(page.candidate) ||
      (draft.candidate !== undefined && draft.candidate !== page.candidate) ||
      !Number.isSafeInteger(page.offset) || page.offset < 0 || page.offset !== (draft.offset ?? 0) ||
      !Number.isSafeInteger(page.end) || page.end < page.offset) return
  return report.checkpoint
}

// Offer the same native verifier that authorized the page. Its ordinary execute
// path revalidates the checkpoint, asks for grants and checks before publication.
export function privateDraftContinuation(
  part: MessageV2.ToolPart | undefined, root: string, selected: PrivateDraftRequest | undefined, verifier?: Tool,
  previousPage?: MessageV2.ToolPart,
) {
  const execute = verifier?.execute
  if (!selected || !execute || part?.tool !== "background_process" || part.state.input.action !== "verify_parallel") return
  const edits = part.state.input.privateDraft?.edits
  if (part.state.status === "error") {
    // Mixing a read with an edit failed validation before the verifier ran.
    if (part.state.metadata?.permissionDecision || !part.state.error.startsWith("Invalid input for tool background_process:") ||
        !Number.isSafeInteger(part.state.input.privateDraft?.offset) || !Array.isArray(edits)) return
  } else if (part.state.status !== "completed" || part.state.time.compacted) return
  // Only the immediately preceding authorized page may supply a retry.
  const read = edits === undefined ? part : previousPage
  if (read?.tool !== "background_process" || read.sessionID !== part.sessionID || read.state.status !== "completed" ||
      read.state.time.compacted || read.state.input.action !== "verify_parallel") return
  const checkpoint = draftReadCheckpoint(read, root)
  if (!checkpoint) return
  const { page } = read.state.metadata.parallel
  if (selected.checkpoint !== checkpoint || selected.branch !== page.branch ||
      selected.file !== page.file || selected.candidate !== page.candidate) return
  const { plan, workers } = read.state.input
  const identity = { branch: page.branch, file: page.file, candidate: page.candidate, checkpoint }
  const route = { action: "verify_parallel", privateDraft: identity, ...(plan && { plan }), ...(workers && { workers }) }
  const focus = page.textRepair
  const failures = part.state.status === "completed" && part.state.metadata?.parallel?.failures
  const anchorRejected = Array.isArray(failures) && failures.some((failure: { branch?: string; rejectedDraftAnchor?: boolean }) =>
      failure.branch === page.branch && failure.rejectedDraftAnchor === true)
  if (part.state.status === "error") {
    const { offset } = part.state.input.privateDraft
    if (!isDeepStrictEqual(part.state.input, { ...route, privateDraft: { ...identity, offset, edits } })) return
  } else if (edits !== undefined) {
    const report = part.state.metadata?.parallel
    if (!focus || report?.status !== "branch-failed" || report.reused || report.directory !== path.resolve(root) ||
        report.checkpoint !== checkpoint || !Array.isArray(edits) || !edits.length ||
        (!anchorRejected && !edits.every(edit => typeof edit?.oldString === "string" && edit.oldString === edit.newString)) ||
        !isDeepStrictEqual(part.state.input, { ...route, privateDraft: { ...identity, edits } })) return
  }
  const localEdit = edits && focus
    ? z.strictObject({ oldString: z.literal(String(focus.oldString)), newString: z.string() })
        .refine(edit => edit.newString !== edit.oldString, "Supply a changed rendering statement for the private check.")
    : undefined
  const same = (value: unknown) => z.unknown().refine(input => isDeepStrictEqual(input, value))
  const target = {
    branch: z.literal(identity.branch), file: z.literal(identity.file),
    candidate: z.literal(identity.candidate), checkpoint: z.literal(checkpoint),
  }
  const inputSchema = z.strictObject({
    action: z.literal("verify_parallel"),
    ...(plan && { plan: same(plan) }),
    ...(workers && { workers: same(workers) }),
    privateDraft: z.union([
      z.strictObject({ ...target, offset: z.number().int().nonnegative() }),
      z.strictObject({ ...target, edits: z.array(localEdit ?? z.strictObject({ oldString: z.string().min(1), newString: z.string() }))
        .min(1).max(localEdit ? 1 : 8) }),
    ]),
  })
  return {
    tools: { background_process: {
      ...verifier, inputSchema,
      execute: (args: unknown, options: Parameters<typeof execute>[1]) => execute(inputSchema.parse(args), options),
    } },
    instruction: (focus ? (anchorRejected ? "The previous edit anchor did not match a unique span. Use the exact oldString from this checked page. " :
      edits && part.state.status === "completed" ? "The approved edit copied the source unchanged. " : "") +
      "Replace the checked rendering statement with a different implementation. Create the surrounding elements and assign the complete field value to their text for every input. Preserve the control, its associations and its event wiring. " +
      "This candidate produced the following accessible name and parsed children for the required literal text. " +
      JSON.stringify(focus) + ". " :
      "Compare the failed check on this private page with the required behavior. Use any reported locator and accessible names to correct the implementation for all inputs. ") +
      "Call background_process with " + JSON.stringify(route) +
      " and add privateDraft.edits with exact oldString/newString pairs from this source. For another page, add privateDraft.offset. " +
      "The candidate identifies this private branch. A workspace edit requires its own source revision.",
  }
}

function lastParentResult(history: MessageV2.WithParts[], user: MessageV2.User, root: string, commands: ReadonlySet<string>, failedOnly: boolean, direct?: ReadonlySet<string>) {
  const turns = history.filter(row => row.info.role === "assistant" && row.info.parentID === user.id && row.info.sessionID === user.sessionID)
  const snapshot = turns.at(-1)?.parts.findLast(part => part.type === "step-finish")?.snapshot
  if (!snapshot) return
  const seen = new Set<string>()
  let checkpoint: string | undefined
  for (let i = turns.length - 1; i >= 0; i--) {
    const turn = turns[i]
    const boundary = turn.parts.findLast(part => part.type === "step-finish")
    if (boundary?.snapshot !== snapshot || turn.info.role !== "assistant" || turn.info.error) return
    const receipts = workerCommands(turn)
    for (let j = turn.parts.length - 1; j >= 0; j--) {
      const part = turn.parts[j]
      if (part.type !== "tool") continue
      const state = part.state
      if (state.status === "error" && (state.metadata?.permissionDecision || /user rejected|permission[^\n]*denied|cancell?ed|aborted/i.test(permissionErrorText(part.tool, state)))) return
      if (state.status !== "completed" && part.tool === "background_process" && state.input.action === "verify_parallel" &&
          state.input.privateDraft && state.input.privateDraft.edits === undefined) return
      if (state.status !== "completed") continue
      if (state.metadata?.committedWrite || (mutationTools.has(part.tool) && !unchangedPath(part)) ||
          (part.tool === "background_process" && state.input.action === "stop") ||
          (part.tool === "question" && state.metadata?.dismissed)) return
      if (part.tool === "background_process" && state.input.action === "verify_parallel" && !savedWorkerReport(part, root)) {
        const read = draftReadCheckpoint(part, root)
        const before = turn.parts.slice(0, j).findLast(p => p.type === "step-start" || p.type === "step-finish")
        const after = turn.parts.slice(j + 1).find(p => p.type === "step-start" || p.type === "step-finish")
        if (!read || (checkpoint && checkpoint !== read) || part.sessionID !== user.sessionID ||
            before?.type !== "step-start" || before.snapshot !== snapshot ||
            after?.type !== "step-finish" || after.snapshot !== snapshot) return
        checkpoint = read
        continue
      }
      if (part.tool !== "bash" || state.input.candidateCheck || state.input.instrumentation || state.input.sqliteSchema) continue
      const row = receipts.find(row => row.partID === part.id)
      if (!row || row.workdir !== path.resolve(root) || row.snapshot !== snapshot) continue
      // A sequence has one output log per command. Its combined transcript
      // can include other checks, including commands reserved for workers.
      const checks = Array.isArray(state.metadata.checks)
        ? state.metadata.checks
        : [{ ...row, diagnostic: state.output }]
      for (const check of checks.toReversed()) {
        if (typeof check?.command !== "string" || typeof check.exit !== "number" || !Number.isSafeInteger(check.exit)) continue
        const directMatch = direct?.has(check.command) && !Array.isArray(state.metadata.checks) && !state.input.checkOnly
        if ((!commands.has(check.command) && !directMatch) || seen.has(check.command)) continue
        seen.add(check.command)
        // Carry diagnostic evidence only. A private page cannot certify a pass.
        if ((failedOnly || checkpoint) && check.exit === 0) continue
        return {
          command: check.command,
          snapshot,
          callID: part.callID,
          exit: check.exit,
          output: typeof check.diagnostic === "string" ? check.diagnostic : "",
          outputPath: typeof check.outputPath === "string" ? check.outputPath : undefined,
        }
      }
    }
  }
}

// A provider finish can leave a native worker obligation open. Hard processor
// stops can report a blocker, but must never enter the retry route.
export function pendingWorkerExit(pending: ReturnType<typeof pendingWorkerChecks>, result: "stop" | "continue" | "compact",
  finish: string | undefined, parts: MessageV2.Part[]) {
  if (!pending || result === "compact" || finish === "content-filter" || finish === "error") return
  if (result === "stop") {
    if (!pending.blocked) return
  } else if (parts.some(part => part.type === "tool") ||
      (finish !== undefined && !["stop", "length", "unknown", "other"].includes(finish))) return
  return { ...pending, snapshot: parts.findLast(part => part.type === "step-finish")?.snapshot }
}

// Switching checks on the same source is still one repair attempt. An accepted
// edit gives the next attempt a new checkpoint, even if the same check fails.
export function pendingCheckRecovery(commands: readonly string[], failure?: { command: string; snapshot: string }, snapshot?: string) {
  if (failure && commands.includes(failure.command)) return {
    signature: "required parent check failed at " + failure.snapshot,
    instruction: "Your last reply made no tool call and changed no files. " +
      "The parent already ran " + JSON.stringify(failure.command) + " on the current source. " +
      "Use the recorded diagnostic for one permitted editing tool call. If the edit target is unclear, " +
      "read the relevant lines first. Check the tool receipt before asking for this check again.",
  }
  return {
    signature: snapshot ? "unverified worker checks at " + snapshot : "unverified worker checks",
    instruction: "The current workspace needs results for its required checks. Run the approved checks on the current files. " +
      "Use the recorded diagnostics to make a distinct permitted correction if a check fails.",
  }
}

// Keep the commands even after they pass. A later applied change in the same
// turn needs fresh checks. Reads and denied or unchanged edits preserve receipts.
export function pendingWorkerChecks(history: MessageV2.WithParts[], userID: string, root: string) {
  let pending: { commands: string[]; editableFiles: string[]; blocked: boolean; repeated?: string; failedRepair?: string } | undefined
  let reused: string | undefined
  let reuseCount = 0
  const inspected = new Set<string>()
  const attempted = new Map<string, string>()
  let failedActions = 0
  const passed = new Set<string>()
  const observations = new Map<string, number>()
  const session = history.find(message => message.info.role === "user" && message.info.id === userID)?.info.sessionID
  const directory = path.resolve(root)
  function directCheck(command: string, exit: number, diagnostic: string) {
    const result = Hash.fast(JSON.stringify([exit, diagnostic]))
    if (attempted.get(command) !== result) reuseCount = 0
    attempted.set(command, result)
    if (exit === 0) passed.add(command)
    else passed.delete(command)
  }

  for (const message of history) {
    if (message.info.role !== "assistant" || message.info.parentID !== userID || (session && message.info.sessionID !== session)) continue
    for (const part of message.parts) {
      if (part.type !== "tool") continue
      const state = part.state
      if (state.status === "error" && pending && state.metadata?.permissionDecision !== "policy-denied" &&
          /user rejected|permission[^\n]*denied|cancelled|aborted/i.test(permissionErrorText(part.tool, state))) pending.blocked = true
      if (state.status !== "completed" && state.status !== "error") continue
      if (state.status === "completed" && part.tool === "background_process" && state.input.action === "verify_parallel") {
        const verdict = state.metadata?.parallel
        if (!["passed","branch-failed","integration-failed","merged-unverified"].includes(verdict?.status) ||
            typeof verdict.directory !== "string" || !path.isAbsolute(verdict.directory) ||
            path.resolve(verdict.directory) !== directory || !Array.isArray(verdict.commands)) continue
        const commands: string[] = verdict.commands.filter((c: unknown): c is string => typeof c === "string" && !!c.trim())
        const files: string[] = Array.isArray(verdict.editableFiles) ? verdict.editableFiles.filter((f: unknown) => typeof f === "string") : []
        const saved = savedWorkerReport(part, root)
        if (saved && pending) {
          reuseCount = reused === saved ? reuseCount + 1 : 1
          reused = saved
          continue
        }
        reused = saved
        reuseCount = saved ? 1 : 0
        inspected.clear()
        attempted.clear()
        pending = {commands:[...new Set([...(pending?.commands ?? []), ...commands])],
          editableFiles:[...new Set([...(pending?.editableFiles ?? []), ...files])].slice(0,32), blocked:false}
        failedActions = 0
        observations.clear()
        passed.clear()
        if (verdict.status === "passed" && typeof verdict.publishedCheckpoint === "string" && /^[0-9a-f]{64}$/.test(verdict.publishedCheckpoint))
          for (const command of commands) passed.add(command)
        continue
      }
      if (!pending) continue
      if (part.tool === "question" && state.status === "completed" && state.metadata?.dismissed) pending.blocked = true
      const cmd = state.input.command
      const shellChange = part.tool === "bash" && state.status === "completed" && state.metadata?.exit === 0 &&
        state.input.checkOnly !== true && !Array.isArray(state.metadata?.checks) && !diagnosticCommandAllowed(cmd, new Set(pending.commands))
      if (state.status === "completed" && ((mutationTools.has(part.tool) && !unchangedPath(part)) ||
          ["mkdir","unlink","rmdir"].includes(part.tool) || shellChange || (part.tool === "task" && Array.isArray(state.metadata?.workerEdits) &&
            state.metadata.workerEdits.some(row => row?.outcome === "applied")))) {
        passed.clear()
        observations.clear()
        inspected.clear()
        attempted.clear()
        reuseCount = 0
        reused = undefined
        failedActions = 0
      }
      const observation = Hash.fast(JSON.stringify([part.tool, state.input, state.status === "completed" ? state.output : state.error]))
      const count = (observations.get(observation) ?? 0) + 1
      observations.set(observation, count)
      pending.repeated = count >= 3 ? part.tool : undefined
      pending.failedRepair = undefined
      // A changed spelling of a failed mutation or unsupported shell operation
      // still leaves the checked candidate untouched. Inspection can continue.
      if (!pending.blocked && (unchangedPath(part) || (state.status === "error" &&
          (["edit","write","apply_patch","multiedit","mkdir"].includes(part.tool) ||
            (part.tool === "bash" && /^Unsupported confined/i.test(state.error)))))) {
        if (++failedActions >= 2) pending.failedRepair = part.tool
      }
      if (part.tool === "read" && state.status === "completed" && typeof state.input.filePath === "string") {
        const file = path.relative(directory, path.resolve(directory, state.input.filePath)).split(path.sep).join("/")
        if (pending.editableFiles.includes(file) && count === 1) {
          inspected.add(file)
          reuseCount = 0
        }
      }
      if (part.tool !== "bash" || typeof cmd !== "string" || state.input.candidateCheck || state.input.instrumentation || state.input.sqliteSchema) continue
      const workdir = typeof state.input.workdir === "string" ? state.input.workdir : "."
      if (path.resolve(directory, workdir) !== directory) continue
      if (state.status === "completed" && Array.isArray(state.metadata?.checks)) {
        for (const result of state.metadata.checks) {
          if (!result || !pending.commands.includes(result.command)) continue
          if (typeof result.exit === "number") directCheck(result.command, result.exit, typeof result.diagnostic === "string" ? result.diagnostic : "")
        }
      } else if (pending.commands.includes(cmd)) {
        if (state.status === "completed" && typeof state.metadata?.exit === "number") directCheck(cmd, state.metadata.exit, state.output)
        else passed.delete(cmd)
      }
    }
  }
  if (!pending || (pending.commands.length && pending.commands.every(command => passed.has(command)))) return
  const cached = reused && reuseCount > 0 ? {
    attempts: reuseCount,
    unreadFiles: pending.editableFiles.filter(file => !inspected.has(file)),
    untriedCommands: pending.commands.filter(command => !attempted.has(command)),
  } : undefined
  return {...pending, cached}
}

// Match a failed parent command to a single declared owner and a file
// the parent actually tried to change after running that check.
export function parentRepairTarget(
  root: string,
  failure: { command: string; callID: string },
  plan: Pick<WorkerPlan, "branches" | "plans">,
  parts: MessageV2.ToolPart[],
) {
  const owners = plan.branches.filter(branch => {
    const argv = plan.plans[branch.name]
    return argv?.length && argv.every(word => /^[\w./:@+-]+$/.test(word)) && argv.join(" ") === failure.command
  })
  const check = parts.findLastIndex(part => part.tool === "bash" && part.callID === failure.callID)
  if (owners.length !== 1 || check < 0) return
  const attempted = new Set<string>()
  for (const part of parts.slice(check + 1)) {
    const state = part.state
    if (state.status !== "error" || !["edit", "edit_lines"].includes(part.tool)) continue
    if (state.metadata?.permissionDecision || /denied|cancelled|aborted|user rejected/i.test(permissionErrorText(part.tool, state))) return
    if (typeof state.input.filePath !== "string") continue
    const file = path.relative(root, path.resolve(root, state.input.filePath)).split(path.sep).join("/")
    if (owners[0].files.includes(file)) attempted.add(file)
  }
  if (attempted.size === 1) return { file: [...attempted][0], context: owners[0].context }
}

export function declinesWorkspaceTools(text: string) {
  return /\b(?:(?:only|just)\s+(?:explain|describe|suggest)|(?:do not|don't|never)\s+(?:use\s+(?:any\s+)?tools?|inspect|read|access|run\s+(?:any\s+)?tools?)|(?:ask|wait)\s+(?:me\s+)?(?:first|before))\b/i.test(text)
}

export function requestsWorkspaceWork(text: string) {
  return /^\s*(?:(?:please|kindly)\s+|(?:can|could|would)\s+you\s+(?:please\s+)?)?(?:implement|plan|design|build|create|fix|repair|debug|investigate|diagnose|update|modify|add|complete|resolve|inspect|check|run|prepare|write|develop)\b/i.test(text) &&
    !declinesWorkspaceTools(text)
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
