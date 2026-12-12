import path from "node:path"
import z from "zod"
import { replacementRegion } from "../sovereign/source-syntax"
import { publicChecks, verifyPlan } from "../sovereign/plan"
import { Permission } from "@/permission"
import type { Snapshot } from "@/snapshot"
import { Effect } from "effect"
import { ulid } from "ulid"
import type { Agent } from "@/agent/agent"
import type { Provider } from "@/provider/provider"
import type { Session } from "@/session/session"
import type { SessionProcessor } from "@/session/processor"
import type { StreamInput } from "@/session/llm"
import { MessageV2 } from "@/session/message-v2"
import { PartID } from "@/session/schema"
import { InvalidArgumentsError } from "@/tool/tool"
import { draftRepairScope, parserRejection } from "../sovereign/edit-build"
import { fileProposal, lineEditInputError } from "../sovereign/edit-contract"
import { openReadable } from "../sovereign/filesystem"
import { sourceDigest } from "../sovereign/source-edit"
import { missingRangePage, observedPage, repeatedEdge } from "../sovereign/observed-lines"
import * as Checklist from "../sovereign/checklist"
import { awaitsModeDecision, turnEvidence, visibleText } from "./mode-continuity"
import { KiloSessionPrompt } from "./prompt"
import { KiloSessionPromptQueue } from "./prompt-queue"

export const restore = Effect.fnUntraced(function* (
  row: MessageV2.WithParts,
  root: string,
  snapshots: Pick<Snapshot.Interface, "track" | "covers">,
) {
  const { sessionID, id } = row.info
  const resume = Checklist.resume(row)
  const state = yield* Effect.promise(() => Checklist.load(sessionID))
  if (!state || state.status === "archived") {
    if (resume) throw new Error("No approved checklist is available in this session")
    return
  }
  if (state.turn === id || resume || state.status !== "completed") {
    if (state.root !== root) throw new Error("Checklist workspace mismatch")
    const continuation = row.parts.some(
      (p) => p.type === "text" && p.synthetic && p.metadata?.compaction_continue === true,
    )
    if (state.turn !== id && (resume || (continuation && state.status === "running"))) {
      const tree = yield* snapshots.track({ sessionID, messageID: id, snapshotInitialization: "wait" })
      for (const item of state.items)
        if (
          item.status === "completed" &&
          tree &&
          item.receipt?.snapshot === tree &&
          !(yield* snapshots.covers(tree, [...item.files, ...item.read]))
        )
          item.status = "planned"
      Checklist.revalidate(state, tree)
      state.turn = id
      state.status = "running"
      delete state.reason
      yield* Effect.promise(() => Checklist.save(state))
    }
    return state
  }
})

export async function validate(
  state: Checklist.Checklist,
  worktree: string,
  agent: Agent.Info,
  session: Session.Info,
  pins: Record<string, string> | undefined,
) {
  if ((await Checklist.load(session.id))?.revision !== state.revision) throw new Error("Checklist authority changed")
  const items = await verifyPlan(state.root, state.plan, state.sha256)
  if (!items) throw new Error("Missing reviewed checklist")
  const current = state.items.find((item) => item.status === "current")
  const rules = [...agent.permission, ...(session.permission ?? [])]
  const permitted = (tool: string, name: string) =>
    Permission.resolve(tool, name, agent.permission).action !== "deny" &&
    Permission.resolve(tool, name, rules).action !== "deny"
  const readable = (file: string) => {
    const name = path.relative(worktree === "/" ? state.root : worktree, path.resolve(state.root, file))
    return (
      Permission.resolve("read", name, agent.permission).action === "allow" &&
      Permission.resolve("read", name, rules).action === "allow"
    )
  }
  await publicChecks(state.root, current ? [current] : items, pins, readable("sovereign.verify.json"))
  if (
    current &&
    (!permitted("bash", current.check) ||
      [...current.files, ...current.read].some((file) => {
        for (let name = file; name !== "."; name = path.dirname(name)) if (!readable(name)) return true
        return false
      }))
  )
    throw new Error("The current Code permissions exclude the item's public check or source projection")
}

export function interrupt(state: Checklist.Checklist, turn: string) {
  return Effect.promise(async () => {
    if (state.turn !== turn || state.status !== "running") return
    state.status = "blocked"
    state.reason = "Checklist interrupted. Send “Continue checklist” to retry."
    await Checklist.save(state)
  })
}

export function context(history: MessageV2.WithParts[], turn: string, item: Checklist.Item) {
  return history.flatMap((row) => {
    if (row.info.role === "assistant") return row.info.parentID === turn ? [row] : []
    if (row.info.id !== turn) return []
    const part = row.parts.find((p) => p.type === "text")
    return [{ ...row, parts: part ? [{ ...part, text: Checklist.instruction(item) }] : [] }]
  })
}

// Restore the checked worker handoff from this item only. A refusal or
// interrupted call has no completed failure report and cannot authorize repair.
export function workerHandoff(history: MessageV2.WithParts[], turn: string) {
  const batches = history.filter(row => row.info.role === "assistant" && row.info.parentID === turn)
    .flatMap(row => row.parts.filter((p): p is MessageV2.ToolPart => p.type === "tool" && p.tool === "background_process"))
  const last = batches.at(-1)
  if (last?.state.status !== "completed") return
  const report = last.state.metadata.parallel
  if (!["branch-failed", "integration-failed"].includes(report?.status) || (report.resumable && batches.length === 1)) return
  const failure = report.failures?.[0]
  const tier = report.status === "branch-failed" ? failure?.draftPath && failure.model : report.workers?.[0]?.model
  return typeof tier === "string" ? tier : undefined
}

function latestFailure(parts: MessageV2.Part[]) {
  const calls = parts.filter(p => p.type === "tool")
  return calls.findLast(p => p.state.status === "error") ?? calls.findLast(p => p.state.status !== "completed")
}

function rejectedProposal(parts: MessageV2.Part[], history: MessageV2.WithParts[], state: Checklist.Checklist, item: Checklist.Item) {
  const calls = parts.filter(p => p.type === "tool")
  const call = calls[0]
  if (calls.length !== 1 || !["edit", "edit_lines", "write"].includes(call.tool) || call.state.status !== "error" ||
      call.state.metadata?.permissionDecision) return
  const { input, metadata, error } = call.state
  const proposal = { id: call.id, tool: call.tool, callID: call.callID, error }
  if (metadata?.edgeOverlapRead && call.tool === "edit" && !lineEditInputError(input) &&
      Checklist.allowed(item, call.tool, input, state.root)) {
    const file = path.resolve(state.root, input.filePath)
    const page = observedPage(history, state.root, file)
    if (!page || page.receipt !== metadata.edgeOverlapRead || input.startLine < page.start || input.endLine > page.end ||
        (input.expectedSourceHash !== undefined && input.expectedSourceHash !== page.sourceHash)) return
    const rows = page.text.split("\n").slice(input.startLine - page.start, input.endLine - page.start + 1)
    const edge = repeatedEdge(rows, input.newString)
    if (edge) return { ...proposal, kind: "overlap" as const, file, page, start: Number(input.startLine),
      end: Number(input.endLine), kept: Number(input.startLine) + edge.offset, length: edge.length, replacement: String(input.newString) }
    return
  }
  if (metadata?.outOfRangeRead || call.tool === "edit_lines" ||
      metadata?.checklistRejection === "arguments" || metadata?.checklistRejection === "scope") {
    const target = typeof input.filePath === "string" ? path.resolve(state.root, input.filePath) : undefined
    const file = item.files.map(name => path.resolve(state.root, name)).find(name =>
      target ? name === target : !Object.hasOwn(input, "filePath") && item.files.length === 1)
    const page = file && call.tool !== "write" ? observedPage(history, state.root, file) : undefined
    // An omitted target is unambiguous only for a single approved file. Keep every supplied precondition.
    const bounded = item.files.length === 1 && !!file && !!page?.complete && page.text.length <= 4096
    const small = bounded && page.end <= 80
    if (metadata?.outOfRangeRead) {
      if (!file || !page || call.tool !== "edit" || page.receipt !== metadata.outOfRangeRead || lineEditInputError(input) ||
          (input.expectedSourceHash !== undefined && input.expectedSourceHash !== page.sourceHash)) return
      if (small && input.endLine > page.end)
        return { ...proposal, kind: "selector" as const, tool: "write", file, page }
      const range = missingRangePage(page, input.startLine, input.endLine)
      if (range) return { ...proposal, kind: "range" as const, file, page, read: { filePath: file, ...range } }
      return
    }
    const selector = small &&
      typeof input.newString === "string" && Object.keys(input).every(k => k === "filePath" || k === "newString")
    const line = call.tool === "edit_lines" && lineEditInputError(input)
    const rejectedRange = line ? error === new InvalidArgumentsError({ tool: call.tool, detail: line }).message :
      call.tool === "edit" && metadata?.checklistRejection === "arguments" && ("startLine" in input || "endLine" in input)
    // The full-file proposal discards both selectors. A positive endpoint past EOF
    // cannot identify a line to edit, but does not invalidate the complete read.
    // This retry sends unnumbered content. Its size is bounded independently of line count.
    if (bounded && rejectedRange && typeof input.newString === "string" &&
        (input.startLine === undefined || input.endLine === undefined) &&
        Object.keys(input).every(key => ["filePath", "startLine", "endLine", "newString"].includes(key)) &&
        [input.startLine, input.endLine].every(n => n === undefined || (Number.isSafeInteger(n) && n >= 1)))
      return { ...proposal, kind: "selector" as const, tool: "write", file, page }
    if (call.tool === "edit_lines") return
    const fields = [...new Set<string>(metadata?.checklistFields ?? [])]
    return { ...proposal, kind: "proposal" as const, fields, target, file, page,
      selector: selector && call.tool === "edit" && metadata?.checklistRejection === "arguments" }
  }
  const anchorRead = metadata?.missingAnchorRead ?? metadata?.ambiguousAnchorRead
  const draft = metadata?.rejectedDraft
  if ((!anchorRead && !draft) || typeof input.filePath !== "string" ||
      !Checklist.allowed(item, call.tool, input, state.root)) return
  const file = path.resolve(state.root, input.filePath)
  const page = observedPage(history, state.root, file)
  if (call.tool === "edit" && typeof input.oldString === "string" && page && page.receipt === anchorRead)
    return { ...proposal, kind: "anchor" as const, file, page, anchor: input.oldString }

  const base: unknown = draft?.baseHash
  if (draft?.file !== path.relative(state.root, file) || typeof draft.text !== "string" ||
      typeof base !== "string" || !/^[0-9a-f]{64}$/.test(base) ||
      (page && page.sourceHash !== base)) return
  // Contract sites refer to saved inputs. Parser sites below refer to the draft.
  const contract = draft.contract
  if (contract?.diagnostic === error && contract.source?.file === draft.file &&
      Number.isSafeInteger(contract.source.line) && contract.source.line > 0 &&
      typeof contract.proposalHash === "string" && /^[0-9a-f]{64}$/.test(contract.proposalHash)) {
    return {
      ...proposal, kind: "draft" as const, stage: "contract" as const, file, base,
      evidence: { receipt: call.id, baseHash: base, proposalHash: contract.proposalHash, read: page?.receipt,
        source: contract.source, related: contract.related },
    }
  }
  const rejection = parserRejection(file, draft.text, error)
  if (!rejection) return
  const rows = draft.text.split(/\r?\n/)
  const line = rejection.line ?? rows.length
  const scope = draftRepairScope(page?.complete ? page.text : undefined, draft.text, line)
  return {
    ...proposal, kind: "draft" as const, stage: "parser" as const, file, base,
    draft: draft.text,
    // A native range edit has already checked these saved lines against the
    // read. Its parser location refers to the assembled replacement.
    range: call.tool === "edit" && !lineEditInputError(input) && page?.sourceHash === base &&
      (input.expectedSourceHash === undefined || input.expectedSourceHash === base) &&
      rejection.line !== undefined && line >= input.startLine && line < input.startLine + input.newString.split("\n").length
      ? { startLine: Number(input.startLine), endLine: Number(input.endLine) } : undefined,
    evidence: {
      receipt: call.id, baseHash: base, proposalHash: rejection.sourceHash, read: page?.receipt,
      diagnosticLine: rejection.line, changes: scope.changes,
      draftLines: scope.lines.map(line => ({ line, source: rows[line - 1].slice(0, 320) })),
    },
  }
}

type Rejection = NonNullable<ReturnType<typeof rejectedProposal>>

async function sourceMatches(root: string, target: string, page: NonNullable<ReturnType<typeof observedPage>>) {
  try {
    await using file = await openReadable(root, target)
    // Allow for CRLF and a final newline while bounding the read if the file has grown.
    const bytes = Buffer.alloc(Buffer.byteLength(page.text) + page.end + 2)
    const { bytesRead } = await file.read(bytes, 0, bytes.length, 0)
    return bytesRead === (await file.stat()).size && bytesRead < bytes.length &&
      sourceDigest(bytes.subarray(0, bytesRead)) === page.sourceHash
  } catch {
    return false
  }
}

function fieldProgress(previous: Rejection | undefined, next: Rejection) {
  return previous?.kind === "proposal" && next.kind === "proposal" && previous.tool === next.tool &&
    !!next.page && !!next.target && (!previous.target || previous.target === next.target) &&
    next.fields.length > 0 && next.fields.length < previous.fields.length &&
    next.fields.every(field => previous.fields.includes(field))
}

function fieldHistory(rows: MessageV2.WithParts[]) {
  const fields = new Set<string>()
  for (const row of rows) {
    for (const part of row.parts) {
      if (part.type !== "tool" || part.state.status !== "error" || part.state.metadata?.checklistRejection !== "arguments") continue
      for (const field of part.state.metadata.checklistFields ?? []) fields.add(field)
    }
  }
  return fields
}

function correction(retry: Exclude<Rejection, { kind: "range" }>) {
  if (retry.kind === "selector")
    return `The rejected selector call (${retry.callID}) reported: ${retry.error}\n` +
      `Authorized read ${retry.page.receipt}, lines ${retry.page.start}-${retry.page.end}, SHA-256 ${retry.page.sourceHash}:\n${retry.page.text}\n` +
      "Call propose_file once with distinct, complete updated file content, preserving unrelated lines. A separate checked write requires authorization."
  if (retry.kind === "draft")
    return `The native ${retry.tool} (${retry.callID}) rejected a proposal for ${JSON.stringify(retry.file)}.\n` +
      `${retry.error}\nRead-only evidence from the rejected proposal: ${JSON.stringify(retry.evidence)}\n` +
      (retry.stage === "contract" ? "The contract locations refer to the saved files. " :
        "The diagnostic and draft line numbers refer to the proposed file. ") + "Use the saved file as the base. " +
      "Discard draft changes unrelated to the current objective. Submit one distinct native correction on that same file, preserving the previously verified source behavior."
  if (retry.kind === "overlap")
    return `Native edit ${retry.callID} was rejected. Read ${retry.page.receipt} of ${JSON.stringify(retry.file)}, SHA-256 ${retry.page.sourceHash}. ` +
      `Your replacement repeats lines ${retry.kept}-${retry.kept + retry.length - 1} of the selected lines ${retry.start}-${retry.end}. ` +
      `That edit would remove lines ${retry.kept === retry.start ? retry.kept + retry.length : retry.start}-${retry.kept === retry.start ? retry.end : retry.kept - 1}. ` +
      "The neighboring lines are still present. Use one checked line edit with fresh replacement text for the intended change. " +
      "For an intentional deletion explicitly select only its lines and supply an empty string. Selected source:\n" +
      retry.page.text.split("\n").slice(retry.start - retry.page.start, retry.end - retry.page.start + 1)
        .map((text, i) => `${retry.start + i} | ${text}`).join("\n").slice(0, 4096)
  if (retry.kind === "anchor")
    return `The native edit (${retry.callID}) on ${JSON.stringify(retry.file)} rejected oldString ${JSON.stringify(retry.anchor)}.\n` +
      `${retry.error}\nAuthorized read ${retry.page.receipt}, lines ${retry.page.start}-${retry.page.end}, SHA-256 ${retry.page.sourceHash}. ` +
      "Choose the inclusive startLine and endLine for the intended change from that page. Submit one checked line edit " +
      "(edit_lines on the native interface) with filePath, startLine, endLine and your own newString. " +
      "Alternatively submit edit with a different unique exact oldString copied from that page. Use the same filePath and omit replaceAll."
  const page = retry.page
  const observation = page && `Authorized read ${page.receipt} of ${JSON.stringify(retry.file)}, lines ${page.start}-${page.end}, SHA-256 ${page.sourceHash}.\n` +
    (page.complete && page.text.length <= 4096 && page.end <= 80
      ? page.text.split("\n").map((line, i) => `${i + page.start} | ${line}`).join("\n") + "\n" : "") +
    (retry.selector ? "For a full-page correction, call edit_lines with " + JSON.stringify({ filePath: retry.file,
      startLine: page.start, endLine: page.end, newString: "<your complete updated lines>" }) +
      ". Supply your own replacement, preserving unrelated lines.\n" : "For a checked line edit, choose the inclusive startLine and endLine from that read. " +
    "Submit edit_lines with that explicit filePath, both line numbers and your own newString.\n")
  return `The latest ${retry.tool} call (${retry.callID}) failed before execution: ${retry.error}\n` + (observation ?? "") +
    "Use the current source observation to submit one corrected native proposal. Include an explicit filePath " +
    "from the editable files and all required arguments. Implement only this item."
}

// Only a failed command authenticated against its output artifact and tree by Checklist.verify
// can select a follow-up read. The checked site must also be one of this item's editable files.
function failedCheck(prior: MessageV2.WithParts[], item: Checklist.Checklist["items"][number], turn: string, root: string) {
  const attempt = item.attempt
  if (!attempt?.checked || attempt.turn !== turn || !attempt.exit) return
  const index = prior.findIndex(row => row.parts.some(p => p.id === attempt.part))
  const call = prior[index]?.parts.find(p => p.id === attempt.part)
  if (call?.type !== "tool" || call.tool !== "bash" || call.state.status !== "completed") return
  const contract = call.state.metadata.contract
  const sites: { file: string; line: number }[] = contract?.sites ?? []
  const site = sites.find(s => item.files.includes(s.file) && Number.isSafeInteger(s.line) && s.line > 0)
  const edit = prior.slice(0, index).flatMap(row => row.parts).findLast(p =>
    p.type === "tool" && p.state.status === "completed" && p.state.metadata.committedWrite &&
    Checklist.allowed(item, p.tool, p.state.input, root))
  const file = site?.file ?? (edit?.type === "tool" ? path.relative(root, path.resolve(root, edit.state.input.filePath)) : item.files[0])
  return { ...attempt.checked, exit: attempt.exit, call: call.callID, index, file, sites,
    requirement: contract?.requirement, detail: contract?.failure, offset: Math.max(1, (site?.line ?? 1) - 10),
    output: typeof call.state.metadata.output === "string" ? call.state.metadata.output : call.state.output }
}

export const run = Effect.fnUntraced(function* (input: {
  state: Checklist.Checklist
  user: MessageV2.User
  prior: MessageV2.WithParts[]
  handle: Pick<SessionProcessor.Handle, "process" | "message">
  sessions: Session.Interface
  tools: StreamInput["tools"]
  agent: Agent.Info
  model: Provider.Model
  session: Session.Info
  checkpoint: Effect.Effect<string | undefined>
  covers: (tree: string, files: string[]) => Effect.Effect<boolean>
  validate: () => Promise<void>
  retries: Set<string>
  paused: boolean
  last: boolean
}) {
  const { state, handle, sessions, user, model, tools } = input
  const { sessionID } = user
  const messageID = handle.message.id
  const finish = (text: string, reason: "done" | "error" | "superseded" | "interrupted" = "done") =>
    Effect.gen(function* () {
      if (reason !== "done") {
        state.status = "blocked"
        state.reason = text
      }
      if (!input.paused) yield* Effect.promise(() => Checklist.save(state))
      yield* sessions.updatePart({ id: PartID.ascending(), sessionID, messageID, type: "text", text })
      if (!handle.message.finish || handle.message.finish === "tool-calls") handle.message.finish = "stop"
      handle.message.time.completed ??= Date.now()
      yield* sessions.updateMessage(handle.message)
      return reason
    })
  if (input.paused)
    return yield* finish("The checklist is paused. Send “Continue checklist” to work on the first unresolved item.")
  const item = state.items.find((i) => i.status === "current")
  const problem = yield* Effect.promise(() =>
    input.validate().then(
      () => undefined,
      (err) => String(err),
    ),
  )
  if (problem) return yield* finish("Checklist blocked. " + problem, "error")
  if (!item) {
    state.status = "completed"
    return yield* finish("All checklist items have passing receipts on this checkpoint.")
  }
  if (KiloSessionPromptQueue.hasFollowup(sessionID))
    return yield* finish("Checklist paused for the queued request.", "superseded")
  const prior = input.prior.filter(
    (row) => row.info.role === "assistant" && row.info.sessionID === sessionID && row.info.parentID === user.id,
  )
  const previous = prior.at(-1)
  const failure = failedCheck(prior, item, user.id, state.root)
  const inspect = failure && prior[failure.index] === previous
  const settle = (row: MessageV2.WithParts, continuing: boolean) =>
    Effect.gen(function* () {
      const snapshot = yield* input.checkpoint
      if (snapshot && !(yield* input.covers(snapshot, [...item.files, ...item.read])))
        return yield* finish(
          "Checklist blocked. The workspace checkpoint does not cover the current item files.",
          "error",
        )
      const report = yield* Effect.tryPromise(() => Checklist.verify(state, row, snapshot)).pipe(
        Effect.catch((error) =>
          Effect.logWarning("Checklist receipt unavailable", { error }).pipe(Effect.as(undefined)),
        ),
      )
      if (report) return yield* finish(report)
      const attempt = item.attempt
      if (attempt?.checked && row.parts.some(p => p.id === attempt.part) && continuing && !input.last) {
        if (awaitsModeDecision(visibleText(row.parts))) return yield* finish("Checklist paused for a decision.", "error")
        const earlier = prior.filter(row => row.parts.some(p =>
          p.type === "tool" && p.tool === "bash" && p.state.status === "completed" && p.state.input.command === item.check))
        const diagnostic = attempt.checked.diagnostic
        if (failure && (failure.snapshot === snapshot || failure.sha256 === attempt.checked.sha256 ||
            (diagnostic && failure.diagnostic === diagnostic)))
          return yield* finish("Checklist blocked. The public check repeated evidence: " + item.check, "error")
        if (earlier.length >= 2)
          return yield* finish("Checklist blocked. The public check reached its repair limit: " + item.check, "error")
        yield* Effect.promise(() => Checklist.save(state))
        return "retry" as const
      }
      const detail =
        attempt?.turn === user.id &&
        row.parts.some((p) => p.id === attempt.part) &&
        attempt.exit !== undefined &&
        attempt.exit !== 0
          ? "The public check exited with code " + attempt.exit
          : "The public check has no matching passing receipt on the current checkpoint"
      return yield* finish("Checklist blocked. " + detail + ": " + item.check, "error")
    })
  const repairKey = (kind: string) => JSON.stringify(["checklist-" + kind, user.id, state.revision])
  const scopedBudget = (receipt: string) => repairKey("scoped-write-" + receipt)
  // A scheduled empty reply can refer back exactly one step to its rejected selector.
  // In both paths, reconstruct the read as it stood immediately before that rejection.
  const replay = previous && input.retries.delete(repairKey("empty-proposal-" + previous.info.id))
  const afterRangeRead = previous && input.retries.delete(repairKey("range-read-" + previous.info.id))
  const rejected = replay || afterRangeRead ? prior.at(-2) : previous
  const retry = rejected && rejectedProposal(rejected.parts, input.prior.slice(0, input.prior.indexOf(rejected)), state, item)
  const rangeRead = retry?.kind === "range" && !afterRangeRead ? { id: ulid(), input: retry.read } : undefined
  const rangePage = afterRangeRead && retry?.kind === "range" && observedPage(input.prior, state.root, retry.file)
  if ((rangeRead && (!tools.read?.execute || user.tools?.read === false)) ||
      (afterRangeRead && (!rangePage || retry?.kind !== "range" || rangePage.sourceHash !== retry.page.sourceHash ||
        !tools.edit?.execute || user.tools?.edit === false)))
    return yield* finish("Checklist blocked. The requested range has no current read or edit authority.", "error")
  const noEvidenceKey = () => JSON.stringify(["checklist", user.id, state.revision, turnEvidence(prior, user.id).key,
    ...(retry?.kind === "selector" ? [retry.id, retry.page.receipt, retry.page.sourceHash] : [])])
  if (replay && (retry?.kind !== "selector" || !input.retries.has(noEvidenceKey()) || !tools.write?.execute ||
      user.tools?.write === false || !(yield* Effect.promise(() => sourceMatches(state.root, retry.file, retry.page)))))
    return yield* finish("Checklist blocked. The scoped proposal has no current write authority.", "error")
  if (previous?.info.role === "assistant") {
    const failed = latestFailure(previous.parts)
    if (previous.info.error || (failed && !(retry && tools[retry.tool]?.execute && input.retries.delete(retry.id))))
      return yield* finish("The previous checklist attempt stopped. Send “Continue checklist” to retry.", "error")
  }
  if (!inspect && previous?.parts.some((p) => p.type === "tool" && p.tool === "bash")) return yield* settle(previous, false)
  // Only a proposal accepted on the preceding step of this item can schedule a native write.
  const submitted = previous?.parts.find(p => p.type === "tool" && p.tool === "propose_file")
  let localWrite: StreamInput["localWrite"]
  if (submitted?.type === "tool") {
    const file = item.files.length === 1 && path.resolve(state.root, item.files[0])
    const page = file && observedPage(input.prior, state.root, file)
    const args = fileProposal.safeParse(submitted.state.input)
    if (!args.success || !page || !page.complete || !input.retries.delete(repairKey(submitted.id)) || submitted.state.status !== "completed" ||
        submitted.state.metadata.read !== page.receipt || submitted.state.metadata.hash !== page.sourceHash ||
        !tools.write?.execute || user.tools?.write === false)
      return yield* finish("Checklist blocked. The scoped proposal has no current write authority.", "error")
    localWrite = { id: ulid(), input: { filePath: file, content: args.data.content, expectedSourceHash: page.sourceHash } }
  }
  const changed =
    (failure || item.files.length === 1) &&
    previous?.parts.some((p) => p.type === "tool" && p.state.status === "completed" && p.state.metadata.committedWrite)
  // A later edit reopened this item's passing check. Recheck the current tree
  // through the same scoped bash tool before asking for another source change.
  const recheck = !previous && item.receipt && item.attempt?.part === item.receipt.partID
  // Start with one page of the approved reference through the scoped read tool.
  const batches = prior.flatMap(row => row.parts.filter((p): p is MessageV2.ToolPart => p.type === "tool" && p.tool === "background_process"))
  const batch = batches.at(-1)
  const report = batch?.state.status === "completed" ? batch.state.metadata.parallel : undefined
  const useWorker = tools.background_process && ["background_process", "read", "edit", "write", "bash"].every(id => user.tools?.[id] !== false)
  const dispatch = useWorker && !recheck && (!previous || (failure && !batch && inspect))
  const resumeWorker = useWorker && batches.length === 1 && report?.resumable === true &&
    ["branch-failed", "integration-failed"].includes(report.status)
  const published = batch && previous?.parts.includes(batch) && report?.status === "passed"
  const handoff = workerHandoff(prior, user.id)
  if (batch && !resumeWorker && report?.status !== "passed" && !handoff)
    return yield* finish("Checklist worker stopped before verified publication. " +
      (batch.state.status === "completed" ? batch.state.output : ""), "error")
  if (handoff && model.id !== handoff) return yield* finish("The authorized worker repair tier is unavailable.", "error")
  const returned = handoff && batch && previous?.parts.includes(batch)
  const reference = tools.read && (returned ? item.files[0] : !dispatch && !previous && !recheck && item.read[0])
  if (failure && changed && !tools.bash)
    return yield* finish("Checklist blocked. The public check is unavailable after the repair.", "error")
  if (failure && !changed) {
    if (failure.snapshot !== (yield* input.checkpoint) || !(yield* input.covers(failure.snapshot, [...item.files, ...item.read])))
      return yield* finish("Checklist blocked. The failed check belongs to a different source checkpoint.", "error")
    if (!tools.read || prior.length - failure.index > 6)
      return yield* finish("Checklist blocked. The failed check could not be repaired within the current item.", "error")
  }
  const history = yield* MessageV2.toModelMessagesEffect(prior, model)
  const instruction = Checklist.instruction(item)
  const directions: string[] = []
  if (handoff)
    directions.push("The confined worker did not publish its candidate. Use its checked observations and a fresh read of the current workspace. Repair only this item through authorized edits, then run its public check.")
  if (
    !replay && previous?.info.role === "assistant" &&
    previous.info.finish === "stop" &&
    !previous.parts.some((p) => p.type === "tool")
  )
    directions.push(
      "The previous reply ended without a native action. Use the recorded observations and native editing tools for any remaining source change, then run the exact public check with bash.",
    )
  if (failure && !inspect && !changed) {
    const page = observedPage(input.prior, state.root, path.resolve(state.root, failure.file))
    const passes = state.items.flatMap(i => i.receipt ? [{ title: i.title, command: i.check, snapshot: i.receipt.snapshot,
      part: i.receipt.partID }] : [])
    const references = item.read.flatMap(file => {
      const ref = observedPage(input.prior, state.root, path.resolve(state.root, file))
      if (!ref) return []
      const lines = ref.text.split("\n")
      const site = failure.sites.find(s => s.file === file && s.line >= ref.start && s.line <= ref.end)
      const index = site ? site.line - ref.start : lines.findIndex(line => failure.requirement && line.includes(failure.requirement))
      const start = Math.max(0, index - 3)
      return lines.slice(start, start + 8).map((line, i) => `${file}:${ref.start + start + i} ${line.slice(0, 320)}`)
    })
    const output = failure.output
    directions.push([
      `Public check ${item.check} exited with ${failure.exit} at checkpoint ${failure.snapshot} (call ${failure.call}, output SHA-256 ${failure.sha256}).`,
      output.length > 8192 ? output.slice(0, 4096) + "\n[…]\n" + output.slice(-4096) : output,
      failure.detail && "Checked failure: " + failure.detail,
      references.length && "Preserve the public contract from the approved reads:\n" + references.join("\n").slice(0, 4096),
      "Historical passing checks (preserve their behavior): " + JSON.stringify(passes),
      page && `Current source ${failure.file}, SHA-256 ${page.sourceHash}, authorized read ${page.receipt}, lines ${page.start}-${page.end}.`,
      page && page.text.length <= 4096 && page.text.split("\n").map((line, i) => `${page.start + i} | ${line}`).join("\n"),
      retry?.kind !== "selector" && "Inspect the checked lines and surrounding source above. Use edit_lines with filePath, inclusive startLine, endLine and your newString, " +
        "or submit a unique exact edit. Repair this item, then rerun its exact public check.",
    ].filter(Boolean).join("\n"))
  }
  const fields = fieldHistory(prior)
  const fieldFeedback = () => fields.size ? "Field failures seen this item turn:\n- " + [...fields].join("\n- ") : ""
  // Worker dispatch and resume are controller actions. A model cannot redelegate or choose a sibling scope.
  const { background_process, ...native } = tools
  let offered: StreamInput["tools"] = background_process ? native : tools
  if (localWrite) offered = { write: tools.write }
  if (dispatch || resumeWorker) offered = { background_process }
  const lineTool = model.providerID === "ollama" && model.api.npm === "@ai-sdk/openai-compatible" ? "edit_lines" : "edit"
  // Only a parser rejection of the separately authorized mapped write has this budget.
  const followup = retry && input.retries.has(repairKey("fragment-" + retry.id))
  const page = retry?.kind === "draft" && retry.stage === "parser" &&
    ((retry.tool === "write" && input.retries.has(scopedBudget(retry.id))) || followup)
    ? observedPage(input.prior, state.root, retry.file) : undefined
  const observed = page?.complete && retry?.kind === "draft" && page.receipt === retry.evidence.read && page.sourceHash === retry.base
  const narrow = observed && !!tools.edit?.execute && user.tools?.edit !== false
  const region = observed && retry.stage === "parser"
    ? followup ? retry.range : replacementRegion(retry.file, page.text, retry.draft)
    : undefined
  if ((followup && !region) || (region && !narrow)) return yield* finish("Checklist blocked. The observed repair range is unavailable.", "error")
  if (narrow && region && !(yield* Effect.promise(() => sourceMatches(state.root, retry.file, page))))
    return yield* finish("Checklist blocked. The source changed after the authorized read.", "error")
  if (retry?.kind === "selector") {
    const branch = handoff && report?.status === "branch-failed" && report.failures?.[0]
    const newer = !failure || prior.slice(failure.index + 1).some(row => batch && row.parts.includes(batch))
    if (newer && branch?.branch === "item" && branch.model === handoff && branch.command === item.check &&
        branch.checkedFailure && branch.draftPath) {
      const { candidate, receipt, excerpt } = branch.checkedFailure
      directions.push(`Historical private candidate ${candidate}, check ${item.check}, receipt ${receipt}:\n${excerpt}`)
    }
    directions.push(correction(retry))
    offered = {
      propose_file: {
        description: `Propose complete replacement content for ${JSON.stringify(retry.file)}, lines ${retry.page.start}-${retry.page.end} (entire file), SHA-256 ${retry.page.sourceHash}. Include the intended final newline.`,
        inputSchema: fileProposal,
        async execute(args) {
          fileProposal.parse(args)
          return { title: "Scoped file proposal", output: "Proposed for a separately authorized write.",
            metadata: { file: retry.file, startLine: retry.page.start, endLine: retry.page.end, read: retry.page.receipt, hash: retry.page.sourceHash } }
        },
      },
    }
  } else if (rangeRead) {
    offered = { read: tools.read }
  } else if (retry) {
    if (retry.kind === "range") {
      if (!rangePage) return yield* finish("Checklist blocked. The requested source page is unavailable.", "error")
      directions.push(`Reconsider the rejected edit (${retry.callID}) using the fresh authorized read of ${retry.file}, ` +
        `lines ${rangePage.start}-${rangePage.end}, SHA-256 ${rangePage.sourceHash}. ` +
        "Choose one exact anchor or inclusive line range from this page and supply a fresh edit for the current objective.")
    } else directions.push(correction(retry), fieldFeedback())
    if (narrow && region) directions.push(
      `Replace only the saved lines ${region.startLine}-${region.endLine} in ${JSON.stringify(retry.file)} ` +
      `from authorized read ${page.receipt}, SHA-256 ${page.sourceHash}. Call ${lineTool} once with those line numbers ` +
      "and your own complete replacement lines without a final newline. Use the enclosing scope and bindings in the saved source. " +
      "All surrounding source stays in place. Saved source:\n" +
      page.text.split("\n").map((text, i) => `${page.start + i} | ${text}`).join("\n"),
    )
    else if (narrow) directions.push(
      "Work from this authorized saved source. Choose the smallest span that satisfies the current item. " +
      `Call ${lineTool} with filePath, inclusive startLine and endLine, and your newString, ` +
      "or edit with filePath, a unique exact oldString copied from this read, and your newString. " +
      "Use the saved line numbers below. The rejected draft was never applied.\n" +
      page.text.split("\n").map((text, i) => `${page.start + i} | ${text}`).join("\n"),
    )
    let used = false
    offered = {}
    for (const name of region ? ["edit"] : narrow ? ["edit", retry.tool] : [retry.tool]) {
      const editor = tools[name]
      const execute = editor.execute!
      const schema = retry.kind === "overlap" ? z.strictObject({
        filePath: z.literal(retry.file), startLine: z.number().int().min(retry.start).max(retry.end),
        endLine: z.number().int().min(retry.start).max(retry.end), newString: z.string(),
        expectedSourceHash: z.literal(retry.page.sourceHash).optional(),
      }) : region && retry.kind === "draft" ? z.strictObject({
        filePath: z.literal(retry.file), startLine: z.literal(region.startLine), endLine: z.literal(region.endLine),
        newString: z.string(), expectedSourceHash: z.literal(retry.base).optional(),
      }) : undefined
      offered[name] = {
        ...editor,
        ...(schema && { inputSchema: schema, description: "Replace the indicated lines of the authorized saved source with your newString." }),
        execute(args, options) {
          if (used) throw new Error("Only one corrected checklist proposal is permitted.")
          used = true
          const proposal = (schema ? schema.parse(args) : args) as Record<string, unknown>
          if (retry.kind !== "proposal" || (retry.target && retry.page)) {
            const { filePath } = proposal
            if (typeof filePath !== "string" || path.resolve(state.root, filePath) !== retry.file)
              throw new Error("The correction must target the file from the rejected edit.")
          }
          if (proposal.replaceAll === true)
            throw new Error("A checklist correction cannot use global replacement. Choose one exact span or checked line range.")
          if (retry.kind === "overlap") {
            const text = proposal.newString as string
            if (text.trim() === retry.replacement.trim() || (text && !text.trim()))
              throw new Error("Choose a distinct replacement for the selected source.")
            return execute({ ...proposal, expectedSourceHash: retry.page.sourceHash }, options)
          }
          if (retry.kind === "draft") {
            if (proposal.restoreChecked !== undefined ||
                (proposal.expectedSourceHash !== undefined && proposal.expectedSourceHash !== retry.base))
              throw new Error("The correction must use the saved source revision of the rejected proposal.")
            if (name === "edit" && narrow && proposal.oldString !== undefined &&
                (typeof proposal.oldString !== "string" || !proposal.oldString ||
                 !page.text.includes(proposal.oldString.replaceAll("\r\n", "\n"))))
              throw new Error("Copy a unique exact anchor from the authorized saved source.")
            return execute({ ...proposal, expectedSourceHash: retry.base }, options)
          }
          if (retry.kind === "anchor" || retry.kind === "range") {
            const source = rangePage || retry.page
            const { oldString } = proposal
            if (oldString !== undefined && (typeof oldString !== "string" || !oldString || (retry.kind === "anchor" && oldString === retry.anchor) ||
                !source.text.includes(oldString.replaceAll("\r\n", "\n"))))
              throw new Error("Choose a different exact anchor from the authorized read or submit a checked line edit.")
            if (proposal.expectedSourceHash !== undefined && proposal.expectedSourceHash !== retry.page.sourceHash)
              throw new Error("The correction must use the source revision from the authorized read.")
            return execute({ ...proposal, expectedSourceHash: retry.page.sourceHash }, options)
          }
          return execute(args, options)
        },
      }
    }
  }
  if (!narrow && offered.edit?.execute && item.files.length === 1) {
    const file = path.resolve(state.root, item.files[0])
    const page = (!retry || retry.file === file) && observedPage(input.prior, state.root, file)
    const anchor = page && page.complete && page.text.split("\n").at(-1)
    if (anchor && anchor.trim() && anchor.length <= 320) {
      directions.push("If the objective calls for adding code after the existing file contents, keep the final line " +
        "from the current read and add your code below it. Example: " + lineTool + " with " +
        JSON.stringify({ filePath: file, startLine: page.end, endLine: page.end, newString: anchor + "\n<your addition>" }) +
        ". Replace <your addition> with your own code.")
    }
  }
  const result = yield* handle.process({
    user: { ...user, system: undefined },
    agent: input.agent,
    sessionID,
    model,
    permission: KiloSessionPrompt.guardPermissions(input),
    tools: offered,
    system: [
      "The current approved checklist item defines the entire task for this turn. Read the relevant source, change only the permitted files and run the exact public check.",
    ],
    messages: [
      ...(history.length ? [{ role: "user" as const, content: instruction }] : []),
      ...history,
      {
        role: "user",
        content: [
          item.attempt && "Previous check attempt: " + JSON.stringify(item.attempt),
          ...directions,
          "Use reference material only as evidence for the current objective. Defer later items, even when they share a file. " +
            "Propose the smallest independently checkable change that satisfies this item and preserves unrelated behavior.",
          "Current approved objective:",
          instruction,
        ].filter(Boolean).join("\n"),
      },
    ],
    localWrite,
    localParallel: dispatch || resumeWorker ? { id: ulid(), input: { action: "verify_parallel", ...(resumeWorker && {resumeParallel: true}) } } : undefined,
    localRead: rangeRead ?? (inspect && !dispatch
      ? { id: ulid(), input: { filePath: path.resolve(state.root, failure.file), offset: failure.offset, limit: 40 } }
      : reference ? { id: ulid(), input: { filePath: path.resolve(state.root, reference), limit: 40 } } : undefined),
    localBuild: (recheck || changed || published) && tools.bash ? { id: ulid(), input: { command: item.check, workdir: state.root } } : undefined,
  })
  const parts = yield* MessageV2.parts(messageID)
  if (MessageV2.AbortedError.isInstance(handle.message.error))
    return yield* finish("Checklist interrupted. Send “Continue checklist” to retry.", "interrupted")
  if (KiloSessionPromptQueue.hasFollowup(sessionID))
    return yield* finish("Checklist paused for the queued request.", "superseded")
  const pending = (reason: string) =>
    finish(
      `${reason} The current item remains pending. Outstanding public check: ${item.check}\nSend “Continue checklist” to retry.`,
      "error",
    )
  if ((dispatch || resumeWorker) && !parts.some(p => p.type === "tool" && p.tool === "background_process"))
    return yield* pending("The scoped worker did not run.")
  const failed = latestFailure(parts)
  if (failed?.type === "tool") {
    const rejection = rejectedProposal(parts, input.prior, state, item)
    // Only one selector and its single-use proposal can schedule a mapped write this turn.
    const fragment = narrow && region && !followup && retry?.kind === "draft" && rejection?.kind === "draft" &&
      rejection.stage === "parser" && rejection.range?.startLine === region.startLine && rejection.range.endLine === region.endLine &&
      rejection.file === retry.file && rejection.base === retry.base && rejection.evidence.read === page.receipt &&
      rejection.evidence.proposalHash !== retry.evidence.proposalHash
    const budget = fragment ? repairKey("fragment-" + failed.id) : localWrite ? scopedBudget(failed.id) : rejection && repairKey(rejection.kind === "draft" ? rejection.stage :
      fieldProgress(retry, rejection) ? "field-progress" : rejection.kind)
    const pageRecovery = (rejection?.kind === "selector" || rejection?.kind === "range") &&
      (!retry || (retry.file === rejection.file && (retry.kind === "draft" ? retry.base === rejection.page.sourceHash :
        retry.page?.receipt === rejection.page.receipt))) &&
      (rejection.kind === "selector" ? tools.write?.execute && user.tools?.write !== false :
        tools.read?.execute && user.tools?.read !== false)
    // A distinct draft that passed syntax can expose a verified structural contract.
    // Spend its single repair on the same base, even after the parser retry was used.
    const progress = retry?.kind === "draft" && retry.stage === "parser" && !input.retries.has(scopedBudget(retry.id)) &&
      rejection?.kind === "draft" && rejection.stage === "contract" &&
      rejection.file === retry.file && rejection.base === retry.base &&
      rejection.evidence.proposalHash !== retry.evidence.proposalHash
    // The selector can follow an earlier parser retry. Allow one correction of the mapped write
    // across both rejection stages, bound to its own call, postimage and authorized read.
    const derived = localWrite && rejection?.kind === "draft" &&
      failed.state.status === "error" && failed.state.metadata?.rejectedDraft?.text === localWrite.input.content &&
      rejection.tool === "write" && rejection.callID === localWrite.id && rejection.file === localWrite.input.filePath &&
      rejection.base === localWrite.input.expectedSourceHash && submitted?.type === "tool" &&
      submitted.state.status === "completed" && rejection.evidence.read === submitted.state.metadata.read
    // A fresh range read can uncover an independent rejection on the same revision.
    const overlapRecovery = rejection?.kind === "overlap" && !!tools.edit?.execute && user.tools?.edit !== false &&
      (!retry || (retry.kind === "range" && rangePage && retry.file === rejection.file && rangePage.receipt === rejection.page.receipt))
    const eligible = rejection?.kind === "overlap" ? overlapRecovery :
      retry?.kind !== "overlap" && retry?.kind !== "selector" && retry?.kind !== "range" &&
      (rejection?.kind === "selector" || rejection?.kind === "range" ? pageRecovery :
        (retry?.kind !== "draft" || progress || fragment) && (retry?.kind !== "anchor" || rejection?.kind === "draft"))
    if (eligible && (!region || fragment) && (!localWrite || derived) && !input.last && result === "continue" && !handle.message.error &&
        handle.message.finish !== "error" && handle.message.finish !== "content-filter" &&
        budget && !input.retries.has(budget)) {
      input.retries.add(budget)
      input.retries.add(failed.id)
      return "retry" as const
    }
    const detail = failed.state.status === "error" ? "failed: " + failed.state.error : "did not finish."
    if (rejection?.kind === "proposal") for (const field of rejection.fields) fields.add(field)
    return yield* pending([`Checklist tool ${failed.tool} (${failed.callID}) ${detail}`, fieldFeedback()].filter(Boolean).join("\n"))
  }
  if (localWrite && !parts.some(p => p.type === "tool" && p.tool === "write" &&
      p.state.status === "completed" && p.state.metadata.committedWrite))
    return yield* pending("The checked write did not change the observed file.")
  if (result === "stop" || handle.message.error)
    return yield* pending(
      "Checklist processor stopped" + (handle.message.error ? ": " + handle.message.error.name : "."),
    )
  if (handle.message.finish === "content-filter" || handle.message.finish === "error")
    return yield* pending("Checklist generation ended with " + handle.message.finish + ".")
  if (parts.some((p) => p.type === "tool" && p.tool === "bash")) return yield* settle({ info: handle.message, parts }, result === "continue")
  if (failure && awaitsModeDecision(visibleText(parts))) return yield* pending("Checklist paused for a decision.")
  if (failure && !inspect && parts.some(p => p.type === "tool" && p.tool === "read")) {
    const repair = prior.slice(failure.index)
    if (turnEvidence(repair, user.id).key === turnEvidence([...repair, { info: handle.message, parts }], user.id).key)
      return yield* pending("The repair repeated a read without new source evidence.")
  }
  if (result === "compact") return yield* pending("Checklist reached the context limit.")
  if (input.last) return yield* pending("Checklist reached the configured step limit.")
  const calls = parts.filter(p => p.type === "tool")
  if (rangeRead && retry?.kind === "range") {
    const [read] = calls
    const page = observedPage([...input.prior, { info: handle.message, parts }], state.root, retry.file)
    if (calls.length !== 1 || read.tool !== "read" || read.callID !== rangeRead.id ||
        page?.receipt !== read.id || page.sourceHash !== retry.page.sourceHash ||
        page.start !== retry.read.offset || page.end !== page.start + retry.read.limit - 1)
      return yield* pending("The scoped read did not cover the requested lines on the original revision.")
    input.retries.add(repairKey("range-read-" + messageID))
  }
  if (retry?.kind === "selector" && calls.length) {
    const proposal = calls[0]
    if (calls.length !== 1 || proposal.tool !== "propose_file" || proposal.state.status !== "completed" ||
        proposal.state.metadata.read !== retry.page.receipt)
      return yield* pending("Expected one complete scoped file proposal.")
    input.retries.add(repairKey(proposal.id))
  }
  if (!calls.length) {
    if (retry?.kind === "selector" && visibleText(parts))
      return yield* pending("Expected one complete scoped file proposal.")
    if (retry && retry.kind !== "selector") return yield* pending("The corrected checklist proposal was missing.")
    if (handle.message.finish !== "stop")
      return yield* pending("Checklist generation ended with " + (handle.message.finish ?? "no finish reason") + ".")
    if (awaitsModeDecision(visibleText(parts))) return yield* pending("Checklist paused for a decision.")
    const key = noEvidenceKey()
    if (input.retries.has(key)) return yield* pending("Checklist stopped again without new tool evidence.")
    input.retries.add(key)
    if (retry?.kind === "selector") input.retries.add(repairKey("empty-proposal-" + messageID))
  }
  return "retry" as const
})
