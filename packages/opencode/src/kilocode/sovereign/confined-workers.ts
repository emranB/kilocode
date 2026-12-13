import { draftPage, privateBatchStatus, type PrivateDraftRequest } from "./worker-scope"
import { checkDescription, checkOutputSeal, RepeatedCheckPage, failureExcerpt, reportedSubtests, workerCheckPages, type WorkerCheckReceipt } from "./worker-check-evidence"
import { createHash, randomUUID } from "node:crypto"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { Cause, Effect, Schema } from "effect"
import { assertNetwork, assertWrite, current } from "@kilocode/sandbox"
import { PermissionV1 } from "@opencode-ai/core/v1/permission"
import { handoffOrder } from "@opencode-ai/core/util/sovereign-routing"
import { InstanceState } from "@/effect/instance-state"
import { scopedEditAllowed } from "@/kilocode/session/mode-continuity"
import { ConfigProtection } from "@/kilocode/permission/config-paths"
import { blockedInput } from "./immutable-inputs"
import { restoredInputs, type InputIdentities } from "./restored-inputs"
import { browserParserFailure } from "./check-contract"
import { draftRepairScope } from "./edit-build"
import { applyPrivateStatement, canWidenStatement, checkedRegression, lostObservedRole, recoveredLocator, newUnresolvedLine, privateStatement, samePublicFailure, privatePageTextRepair, statementScope, statementRejection, type RejectedStatement } from "./private-statement"
import { ownedIntegrationFailure } from "./integration-observation"
import { equivalentOperationGroup, onlyJavaScriptIndentation } from "./operation-selection"
import { publicRecordReviews, applyRecordReviews, reviewedRecordChoice } from "./public-record"
import { localCallReferences } from "./local-call-references"
import { checkedAsyncRepair } from "./async-repair"
import { applicationWriteExceptions, type WriteObservation } from "./application-observations"
import type { MessageV2 } from "@/session/message-v2"
import type { Tool } from "@/tool/tool"
import { directory, type Authority } from "./filesystem"
import { createOutput, outputPath } from "./output"
import { run, type CheckObserver } from "./process"
import { applyCheckpoint, candidate, captureFile, type Checkpoint } from "./worker-checkpoint"
import { readModelRouting, thinkModeEnabled } from "./routing"
import { applyStandaloneInsertion, standaloneInsertion } from "./standalone-insertion"
import type { Item } from "./checklist"
import { itemWorkerPlan, type Worker, WorkerPlan, validateWorkerPlan, workerCheck, workerModel } from "./worker-scope"

type Extra = {
  checklistItem?: Item
  parentSessionID?: string
  model?: { id: string; providerID: string; api?: { url?: string }; limit?: { context: number } }
  sovereignOllama?: { baseURL?: string; apiKey?: string }
  workerCatalog?: Record<string, { id: string; context: number }>
  workerAuthority?: string
  verifyWorkerAuthority?: (stage: "dispatch" | "provider" | "report" | "publish") => Promise<void>
  onWorkerPublication?: (receipt: WorkerPublication) => void
  parallelModels?: Record<
    string,
    { reasoning?: boolean; options?: Record<string, unknown>; variants?: Record<string, Record<string, unknown>> }
  >
  parallelAgentOptions?: Record<string, unknown>
  parallelVariant?: string
  immutableInputs?: Record<string, string>
}
type Output = Record<string, string>
type Acceptance = {
  criteria?: { source: string; line: number; observable: string; design: string; target: string; evidence: string }[]
}
type Receipt = { branch: string; model: string; files: Output; source: string; checkReceipts?: WorkerCheckReceipt[] }
type ApplicationCheck = {
  candidate: string
  command: string
  failure: string
  runtime: { failure: string; site: WriteObservation["site"] }[]
  writeErrors: Pick<WriteObservation, "site" | "code" | "operation">[]
}
type FailedCheck = {
  applicationExceptions?: WriteObservation[]
  snapshot: string
  command: string
  [checkOutputSeal]?: WorkerCheckReceipt[typeof checkOutputSeal]
  diagnostic: string
  excerpt?: string
  receipt?: string
  previousApplicationCheck?: ApplicationCheck
  outputPath?: string
  contract?: Awaited<ReturnType<typeof checkCandidate>>["contract"]
}
type CheckObservation = {
  receipt?: string
  candidate: string
  command: string
  failure: string
  sites?: { file: string; line: number; text: string }[]
  passedRequirements: string[]
  regression?: string
  historicalCheck?: FailedCheck
  baseCandidate?: string
  retainedCandidate?: string
  rejectedExpression?: { file: string; body: string }
  rejectionFact?: string
  clearedRuntime?: string[]
  remainingRuntime?: number
}
type Draft = Receipt & {
  checkedBy: string
  latestCheck: FailedCheck
  diagnostic: string
  diagnosticCandidate?: string
  diagnosticReceipt?: string
  rejectedEdit?: unknown
  rejectedStatement?: RejectedStatement
  observations?: CheckObservation[]
  diagnoses?: Record<string, unknown>
  shownRejections?: string[]
  triedWholeFile?: boolean
  triedStatement?: boolean
  lastStatementScope?: string
  widenedSnapshots?: string[]
  triedTextValues?: string[]
  acceptance?: Acceptance
  cleared?: string[]
}
type BatchFailure = {
  turn: string
  checkpoint: string
  receipt: string
  resumable: boolean
  output: string
  status: "branch-failed" | "integration-failed"
}
type OwnerFailure = NonNullable<ReturnType<typeof ownedIntegrationFailure>>
export type WorkerPublication = {
  user: string
  call: string
  checkpoint: string
  report: string
  current: (signal: AbortSignal) => Promise<void>
}
function branchSource(branch: Worker, inputs: InputIdentities) {
  const names = [...new Set([...branch.files, ...branch.context])]
  return hash(names.map(name => [name, inputs[name].file, inputs[name].parent]))
}

// A different model can resume after parent edits only when completed tool
// receipts account for every changed input. An external write needs a fresh batch.
function parentEditsMatch(ctx: Tool.Context, turn: string, root: string, since: number, before: InputIdentities, after: InputIdentities) {
  const names = Object.keys(after)
  if (Object.keys(before).length !== names.length) return false
  return names.every(name => {
    const previous = before[name]
    const current = after[name]
    if (!previous || hash(previous.parent) !== hash(current.parent)) return false
    if (hash(previous.file) === hash(current.file)) return true
    if (!current.file || (previous.file && current.file.mode !== previous.file.mode)) return false
    let revision = previous.file?.sha ?? null
    let edited = false
    for (const message of ctx.messages) {
      if (message.info.role !== "assistant" || message.info.parentID !== turn) continue
      for (const part of message.parts) {
        if (part.type !== "tool" || (part.tool !== "edit" && part.tool !== "write") || part.state.status !== "completed") continue
        const meta = part.state.metadata
        if (part.state.time.end < since || meta?.filepath !== path.join(root, name) || !meta.committedWrite) continue
        if (meta.committedWrite.before !== revision) return false
        revision = meta.committedWrite.after
        edited = true
      }
    }
    return edited && revision === current.file.sha
  })
}

const retained = new Map<
  string,
  {
    time: number
    receipts: Receipt[]
    inputs?: InputIdentities
    drafts?: Draft[]
    integrationFailed?: boolean
    integrationOwners?: Record<string, OwnerFailure>
    integrationOutcomes?: string[]
    failure?: BatchFailure
    checkpoint?: string
    round?: number
    milestones?: string[]
    accessKey?: string
    parentEdits?: { candidate: string; patch: string }[]
  }
>()
const readDraftFiles = new WeakMap<Draft, Set<string>>()

function draftPages(ctx: Tool.Context, root: string, turn: string, name: string) {
  return ctx.messages.filter(m => m.info.role === "assistant" && m.info.parentID === turn && !m.info.error)
    .flatMap(m => m.parts.filter(p => p.type === "tool")).flatMap(p => {
      if (p.sessionID !== ctx.sessionID || p.tool !== "background_process" || p.state.status !== "completed" ||
          p.state.time.compacted) return []
      const report = p.state.metadata.parallel
      return report?.directory === root && report.status === "draft-page" && report.page?.file === name
        ? [{ input: p.state.input, checkpoint: report.checkpoint, page: report.page }] : []
    })
}

export function observedDraftRead(ctx: Tool.Context, root: string, name: string, anchor: string) {
  const turn = ctx.messages.findLast(m => m.info.role === "user")?.info.id
  if (!turn || !ctx.filesystem?.packageWrite?.(path.join(root, name))) return
  const matches = new Map<string, Record<string, unknown>>()
  for (const { input, checkpoint, page } of draftPages(ctx, root, turn, name)) {
    const batch = [...retained.values()].find(s => s.failure?.turn === turn && s.failure.receipt === page.batch &&
      Date.now() - s.time <= 1800000)
    const draft = batch?.drafts?.find(d => d.branch === page.branch && d.latestCheck.snapshot === page.candidate)
    const text = draft?.files[name]
    if (!text) continue
    const at = text.indexOf(anchor)
    if (at < page.offset || at !== text.lastIndexOf(anchor) || at + anchor.length > page.end) continue
    matches.set(page.batch, { action: "verify_parallel", ...(input.plan && { plan: input.plan }),
      ...(input.workers && { workers: input.workers }), privateDraft: { branch: page.branch, file: name, candidate: page.candidate,
      checkpoint, offset: page.offset } })
  }
  if (matches.size === 1) return [...matches.values()][0]
}

const activeSessions = new Map<string, PromiseWithResolvers<void>>()
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex")
class WorkerAuthorityFailure extends Error {}

function isPermissionRefusal(error: unknown) {
  return error instanceof PermissionV1.RejectedError ||
    error instanceof PermissionV1.CorrectedError ||
    error instanceof PermissionV1.DeniedError
}

function testNames(diagnostic: string, passing: boolean) {
  const prefix = passing ? "ok " : "not ok "
  return diagnostic
    .split(/\r?\n/)
    .filter((line) => line.startsWith(prefix))
    .map((line) => /^(?:not )?ok \d+ - (.{1,140})$/.exec(line)?.[1])
    .filter((name): name is string => name !== undefined && !/\s#\s*(?:skip|todo)\b/i.test(name))
}

function subtests(check: FailedCheck) {
  return check[checkOutputSeal]?.subtests ?? reportedSubtests(check.diagnostic)
}

// A recovered named failure can guide bounded repair of a checked draft.
// Require a failure located in the registered test itself before using its label.
function recoveredSubtest(before: FailedCheck, after: FailedCheck, args: readonly string[] | undefined) {
  const name = before.contract?.requirement
  return before.command === after.command && args?.[1] === "--test" && !!name &&
    before.contract?.sites.some(site => site.file === args[2]) &&
    subtests(before).get(name) === false && subtests(after).get(name) === true
}

function publicAdvance(previous: FailedCheck, next: FailedCheck, writable: readonly string[]) {
  const old = previous.contract?.progress,
    now = next.contract?.progress
  if (!old || !now || old.file !== now.file || old.scope !== now.scope || writable.includes(old.file)) return 0
  const before = new Set(old.steps.map((s) => s.id)),
    after = new Set(now.steps.map((s) => s.id))
  if (before.size > after.size && [...after].every((id) => before.has(id))) return -1
  if (after.size > before.size && [...before].every((id) => after.has(id))) return 1
  return 0
}

function clearedRuntime(previous: FailedCheck, next: FailedCheck, writable: readonly string[]) {
  const a = previous.contract,
    b = next.contract
  if (
    !a?.runtime?.length ||
    !b ||
    previous.command !== next.command ||
    a.failure !== b.failure ||
    !a.sites.some((s) => !writable.includes(s.file) && b.sites.some((t) => t.file === s.file && t.text === s.text))
  )
    return []
  const current = new Set(b.runtime?.map((r) => r.failure) ?? [])
  return a.runtime.filter((r) => writable.includes(r.site.file) && !current.has(r.failure)).map((r) => r.failure)
}

// An unchanged public assertion can mask a different application failure. Keep
// the preceding source-bound evidence for the model, outside retry accounting.
function previousApplicationCheck(
  previous: FailedCheck | undefined,
  next: FailedCheck,
  writable: readonly string[],
): ApplicationCheck | undefined {
  const before = previous?.contract
  const after = next.contract
  if (!previous || !before || !after || previous.snapshot === next.snapshot || previous.command !== next.command ||
      !samePublicFailure(before, after, writable)) return

  const runtime = (before.runtime ?? [])
    .filter(row => writable.includes(row.site.file) &&
      !after.runtime?.some(now => now.failure === row.failure && now.site.file === row.site.file))
    .map(({ failure, site }) => ({ failure, site }))
  const currentWrites = "writeErrors" in after ? after.writeErrors : []
  const writeErrors = ("writeErrors" in before ? before.writeErrors : [])
    .filter(row => !currentWrites.some(now =>
      now.site.file === row.site.file && now.code === row.code && now.operation === row.operation))
    .map(({ site, code, operation }) => ({ site, code, operation }))
  if (runtime.length || writeErrors.length)
    return { candidate: previous.snapshot, command: previous.command, failure: before.failure, runtime, writeErrors }
}

function lostSourceProgress(
  previous: FailedCheck,
  next: FailedCheck,
  commands: readonly (readonly string[])[],
  writable: readonly string[],
) {
  const order = commands.map((args) => args.join(" "))
  const before = order.indexOf(previous.command)
  const after = order.indexOf(next.command)
  if (before < 0 || after < 0) return
  if (after < before) return "a previously passing registered command failed"
  if (before !== after) return
  if (publicAdvance(previous, next, writable) < 0)
    return "the same public check failed before a previously completed awaited operation or assertion"
  if (!previous.contract || !next.contract) return
  const browserFault = browserParserFailure(next.contract.page)
  if (previous.contract.page && !browserParserFailure(previous.contract.page) && browserFault)
    return (
      "the browser previously ran the page and now reports " +
      browserFault.detail +
      " at " +
      browserFault.path +
      ":" +
      browserFault.line
    )
  const lostControl = lostObservedRole(previous.contract, next.contract)
  if (lostControl) return lostControl
  const parserFailure = (check: FailedCheck) => Boolean(check.contract?.parser || check.contract?.endOfInput)
  if (
    parserFailure(next) &&
    !parserFailure(previous) &&
    next.contract.sites.some((site) => writable.includes(site.file))
  )
    return "a runnable candidate was replaced by a source parser failure"
}

function lostCheckProgress(previous: FailedCheck, next: FailedCheck, commands: readonly (readonly string[])[], writable: readonly string[]) {
  if (previous.command === next.command) {
    const after = subtests(next)
    for (const [name, passed] of subtests(previous))
      if (passed === true && after.get(name) === false) return "a previously passing public subtest now fails: " + name
  }
  return lostSourceProgress(previous, next, commands, writable)
}

// Compare a fixed roster from the registered read-only file. A missing pass,
// renamed registration or ambiguous observation cannot earn another attempt.
function recoveredRunnerTests(previous: FailedCheck, next: FailedCheck) {
  const before = previous[checkOutputSeal]?.runnerTests
  const after = next[checkOutputSeal]?.runnerTests
  if (previous.command !== next.command || !before || !after || before.length !== after.length) return []
  const recovered = []
  for (const test of before) {
    const now = after.find(row => row.line === test.line && row.column === test.column && row.name === test.name)
    if (!now || (test.passed && !now.passed)) return []
    if (!test.passed && now.passed) recovered.push(now)
  }
  return recovered
}

function advancedCheck(
  previous: FailedCheck,
  next: FailedCheck,
  commands: readonly (readonly string[])[],
  writable: readonly string[],
) {
  const order = commands.map((args) => args.join(" "))
  if (previous.command !== next.command) return order.indexOf(next.command) > order.indexOf(previous.command)
  // A failing process controls its TAP output. Only source-bound check evidence
  // or completing a registered command can advance a whole-file proposal.
  return publicAdvance(previous, next, writable) > 0 || clearedRuntime(previous, next, writable).length > 0 ||
    recoveredRunnerTests(previous, next).length > 0
}

function strongerCheck(before: FailedCheck, after: FailedCheck, commands: readonly (readonly string[])[], writable: readonly string[]) {
  return !lostCheckProgress(before, after, commands, writable) &&
    (advancedCheck(before, after, commands, writable) || !!lostSourceProgress(after, before, commands, writable) ||
      recoveredSubtest(before, after, commands.find(args => args.join(" ") === before.command)))
}

function previousCheck(item: CheckObservation, writable: readonly string[]) {
  const { historicalCheck, rejectionFact, rejectedExpression, ...observation } = item
  if (!historicalCheck || historicalCheck.snapshot !== item.candidate || historicalCheck.receipt !== item.receipt)
    return observation
  const historicalRuntime = historicalCheck.contract?.runtime
    ?.filter(row => writable.includes(row.site.file))
    .map(({ failure, site }) => ({ failure, site }))
  return historicalRuntime?.length ? { ...observation, historicalRuntime } : observation
}

function rejectedParserSite(contract: FailedCheck["contract"], files: Record<string, string | null>, file: string) {
  if (!contract) return
  const parseError = /^(?:SyntaxError|ParseError)(?:\s+\[[\w.-]+\])?:/
  const primary = contract.endOfInput ?? ((contract.parser || parseError.test(contract.failure)) && contract.sites[0])
  if (primary && primary.file === file)
    return { rejectedLine: primary.line, failure: contract.failure.slice(0, 320) }

  // Resolve the observed URL against checked names only. A root file and a
  // public asset can have the same URL, so neither is evidence in that case.
  const browser = browserParserFailure(contract.page, pathname => {
    if (!pathname.startsWith("/")) return false
    const asset = pathname.slice(1)
    const matches = [asset, "public/" + asset].filter(name => Object.hasOwn(files, name))
    return matches.length === 1 && matches[0] === file
  })
  if (browser) return {
    rejectedLine: browser.line,
    failure: browser.detail,
    ...(typeof browser.column === "number" && browser.column > 0 && { column: browser.column }),
  }
  const runtime = contract.runtime?.find(row => row.site.file === file && parseError.test(row.failure))
  if (runtime) return { rejectedLine: runtime.site.line, failure: runtime.failure }
}

function rejectedChanges(files: Record<string, string | null>, proposal: { path: string; content: string }[], check: FailedCheck) {
  return proposal.flatMap(row => {
    const before = (files[row.path] ?? "").split("\n")
    const after = row.content.split("\n")
    let first = 0
    while (first < before.length && first < after.length && before[first] === after[first]) first++
    if (first === before.length && first === after.length) return []
    // The parser can stop at a later edit or at the unchanged line following it.
    const parser = rejectedParserSite(check.contract, files, row.path)
    const diff = parser && draftRepairScope(files[row.path] ?? "", row.content, parser.rejectedLine).changes
    return [{
      path: row.path,
      line: first + 1,
      retained: before.slice(first, first + 4).join("\n").slice(0, 450),
      rejected: after.slice(first, first + 4).join("\n").slice(0, 450),
      ...(diff && { parserContext: { ...parser, diff } }),
    }]
  })
}

export function wholeFileProposal(previous: FailedCheck, check: FailedCheck, editable: readonly string[],
  observations: CheckObservation[], edits: Output, commands: readonly (readonly string[])[],
  diagnosed: boolean, rejectionRepair: boolean) {
  if (!check.contract || advancedCheck(previous, check, commands, editable)) return
  if (check.contract.endOfInput) {
    // A tail-only repair has returned to the same EOF fault on a distinct checked revision.
    const file = check.contract.endOfInput.file
    if (rejectionRepair || !editable.includes(file) || previous.contract?.endOfInput?.file !== file ||
      previous.command !== check.command || previous.snapshot === check.snapshot || !previous.receipt ||
      !check.receipt || previous.receipt === check.receipt) return
  } else if (!diagnosed || check.contract.parser || browserParserFailure(check.contract.page)) return
  const publicSite = (site: { file: string }) => !editable.includes(site.file)
  const priorAttempt = {
    checkedCandidate: check.snapshot,
    contradiction: {
      ...check.contract,
      producer: undefined,
      runtime: check.contract.runtime?.map((row) => ({ failure: row.failure })),
      sites: check.contract.sites.filter(publicSite),
      setup: check.contract.setup?.filter(publicSite),
    },
    passedRequirements: testNames(check.diagnostic, true),
    observedChecks: observations.slice(-4).map(({ candidate, receipt, command, failure, sites, passedRequirements }) => ({
      candidate, receipt, command,
      failure,
      sites: sites?.filter(publicSite),
      passedRequirements,
    })),
  }
  // A checked expression loss can widen to a whole-file repair on the same source.
  // The independent route uses the workspace files and carries that draft as history.
  const loss = observations.findLast(row => row.baseCandidate === check.snapshot && row.rejectedExpression)
  if (loss?.rejectedExpression) return {
    purpose: "retained-file-repair" as const,
    priorAttempt,
    rejectedProposal: { ...loss.rejectedExpression, failure: loss.failure, candidate: loss.candidate, receipt: loss.receipt },
  }
  return { purpose: "independent-proposal" as const, priorAttempt, priorDraft: { candidate: check.snapshot, files: edits } }
}

function describePrivateCheck(state: "retained" | "rejected", check: FailedCheck, canRead: (file: string) => boolean) {
  const evidence = check.contract
  const lines = [`Historical ${state} private candidate ${check.snapshot}. Check: ${check.command}.`]
  lines.push(...new Set([evidence?.failure ?? check.diagnostic.slice(0, 280), ...(evidence?.errors ?? [])]))
  for (const issue of evidence?.runtime ?? [])
    if (canRead(issue.site.file))
      lines.push(
        `Logged during this check: ${issue.failure} at ${issue.site.file}:${issue.site.line} ${issue.site.text}`,
      )
  const locations = new Set<string>()
  for (const site of [...(evidence?.sites ?? []), ...(evidence?.producer ?? [])]) {
    if (canRead(site.file)) locations.add(`${site.file}:${site.line} ${site.text}`)
  }
  if (locations.size) lines.push("Source from that private candidate:", ...[...locations].slice(0, 9))
  if (check.outputPath) lines.push("Complete check output: " + check.outputPath)
  return lines.join("\n")
}

export const settleWorkers = (sessionID: string) =>
  Effect.promise(() => activeSessions.get(sessionID)?.promise ?? Promise.resolve())

// Keep the batch receipt open until an interrupted provider stream or verifier
// has closed its process, released its private files, and written its evidence.
function runWorker<A>(work: (signal: AbortSignal) => Promise<A>) {
  return Effect.callback<A>((resume) => {
    const controller = new AbortController()
    const pending = work(controller.signal)
    void pending.then(
      (value) => resume(Effect.succeed(value)),
      (error) => resume(Effect.die(error)),
    )
    return Effect.promise(() => {
      controller.abort()
      return pending.then(
        () => undefined,
        () => undefined,
      )
    })
  })
}

export async function declaredWorkers(root: string, allowed: (file: string) => boolean) {
  return (await readWorkerDeclaration(root, allowed))?.plan
}

export async function readWorkerDeclaration(root: string, allowed: (file: string) => boolean) {
  if (!allowed(path.join(root, "sovereign.verify.json"))) return
  const config = await captureFile(root, "sovereign.verify.json", true)
  if (config.content === null) return
  const plan = Schema.decodeUnknownSync(WorkerPlan)(JSON.parse(config.content).parallel)
  validateWorkerPlan(plan)
  return { plan, sha: config.file?.sha }
}

function workerThink(extra: Extra, id: string, allowThinking: boolean) {
  const definition = extra.parallelModels?.[id]
  const options: Record<string, unknown> = {
    ...extra.sovereignOllama,
    ...definition?.options,
    ...extra.parallelAgentOptions,
    ...definition?.variants?.[extra.parallelVariant ?? ""],
  }
  return !allowThinking
    ? false
    : typeof options.reasoningEffort === "string"
      ? options.reasoningEffort === "none"
        ? false
        : options.reasoningEffort
      : typeof options.think === "boolean"
        ? options.think
        : definition?.reasoning
          ? true
          : null
}

function routing(extra: Extra) {
  const parent = extra.model
  if (parent?.providerID !== "ollama" || !parent.id) throw new Error("Workers require the selected Ollama provider")
  const suite = readModelRouting()
  const choices = Object.keys(extra.workerCatalog ?? {})
  if (!choices.includes(parent.id)) throw new Error("Parent model is unavailable in the effective provider catalog")
  const configured =
    typeof suite === "object"
      ? handoffOrder(
          suite,
          choices.map((modelID) => ({ providerID: "ollama", modelID })),
        )
          .reverse()
          .map((row) => row.modelID)
      : [parent.id]
  const limit = typeof suite === "object" ? suite.strongest.replace(/^ollama\//, "") : parent.id
  const allowed = limit && configured.includes(limit) ? configured.slice(0, configured.indexOf(limit) + 1) : configured
  const ceiling = allowed.at(-1) ?? parent.id
  if (!allowed.includes(parent.id)) throw new Error("Selected parent model is outside the configured worker route")
  return {
    parent: parent.id,
    allowed,
    ceiling,
    retry: typeof suite === "object" && suite.autoEscalation,
    think: thinkModeEnabled(),
  }
}

async function checkCandidate(
  files: Record<string, string | null>,
  command: readonly string[],
  ctx: Tool.Context,
  signal: AbortSignal,
  inputs: Checkpoint,
  observe: CheckObserver,
  writable: readonly string[] = [],
) {
  await using staged = await candidate(files, inputs)
  await using dir = await directory(staged.root)
  const result = await run(
    dir,
    { op: "verify", args: command.slice(1) },
    signal,
    ctx.sessionID,
    () => true,
    undefined,
    undefined,
    observe,
  )
  const output = result.output.replace("\nFull output saved to: " + result.outputPath + " (read by lines or byteOffset/byteLimit)", "")
  const exceptions = applicationWriteExceptions(output, files, writable)
  return {
    passed: result.exit === 0 && !exceptions.length,
    command: command.join(" "),
    exit: result.exit,
    outputPath: result.outputPath,
    outputBytes: result.byteLength,
    [checkOutputSeal]: result[checkOutputSeal],
    excerpt: result.exit || exceptions.length ? failureExcerpt(output, result.contract?.failure, result[checkOutputSeal]?.excerpt) : undefined,
    diagnostic: exceptions.length ? "Observed application write errors: " + JSON.stringify(exceptions).slice(0, 1100) +
      "\n" + output.slice(0, 1200) : output.slice(0, 2400),
    applicationExceptions: exceptions,
    contract: result.contract && exceptions.length ? { ...result.contract, writeErrors: exceptions } : result.contract,
  }
}

// Only select a read. The ordinary privateDraft transaction recaptures every
// input and rechecks the live authority before releasing source or publishing.
export function preferredDraftRead(
  parts: MessageV2.ToolPart[], turn: string, root: string, plan: WorkerPlan, pins: Record<string, string>,
  failure: { command: string; snapshot: string; callID: string },
  permitted: (tool: "background_process" | "bash" | "read" | "edit", pattern: string) => boolean,
) {
  const baseline = parts.at(-1)
  if (baseline?.tool !== "bash" || baseline.callID !== failure.callID || baseline.state.status !== "completed") return
  const { input, metadata, output } = baseline.state
  const checked = metadata.checkedSource
  if (!checked || checked.root !== root || checked.command !== failure.command || input.command !== checked.command ||
      input.instrumentation || input.candidateCheck || input.sqliteSchema || input.checkOnly || Array.isArray(metadata.checks) ||
      !Number.isSafeInteger(checked.exit) || checked.exit === 0 || checked.exit !== metadata.exit) return

  const batch = parts.findLast(p => p.tool === "background_process" && p.state.input.action === "verify_parallel")
  if (batch?.state.status !== "completed") return
  const report = batch.state.metadata.parallel
  if (report?.directory !== root || report.status !== "branch-failed") return
  const saved = [...retained.values()].find(s => s.failure?.turn === turn && s.failure.receipt === report.receipt &&
    s.checkpoint === report.checkpoint && Date.now() - s.time <= 1800000)
  const inputs = saved?.inputs
  if (!inputs || !pins["sovereign.verify.json"] || inputs["sovereign.verify.json"]?.file?.sha !== pins["sovereign.verify.json"] ||
      !plan.branches.every(b => b.files.every(name => checked.files?.[name] && checked.files[name] === inputs[name]?.file?.sha))) return

  if (!permitted("background_process", "verify_parallel") ||
      !plan.branches.every(b => b.files.every(name => permitted("edit", name)) &&
        [...b.context, ...b.files].every(name => permitted("read", name))) ||
      ![...Object.values(plan.plans), ...Object.values(plan.contracts ?? {}), ...Object.values(plan.checks)]
        .every(args => permitted("bash", args.join(" ")))) return

  const parent = { snapshot: failure.snapshot, command: failure.command, diagnostic: output, contract: metadata.contract }
  for (const draft of saved.drafts ?? []) {
    const branch = plan.branches.find(b => b.name === draft.branch)
    if (!branch) continue
    const commands = [plan.contracts?.[branch.name], plan.plans[branch.name]].filter(args => args !== undefined)
    const args = commands.find(args => args.join(" ") === parent.command)
    if (!args) continue
    const script = workerCheck(args)
    if (!pins[script] || inputs[script]?.file?.sha !== pins[script]) continue
    const next = draft.latestCheck
    let locatorRecovered = false
    if (next.command === parent.command) {
      if (lostCheckProgress(parent, next, commands, branch.files)) continue
      const passes = testNames(next.diagnostic, true)
      if (!testNames(output, true).every(name => passes.includes(name))) continue
      const progress = next.contract?.progress
      const advanced = progress && pins[progress.file] && inputs[progress.file]?.file?.sha === pins[progress.file] &&
        publicAdvance(parent, next, branch.files) > 0
      if (!advanced && !recoveredSubtest(parent, next, args)) {
        if (!recoveredLocator(parent.contract, next.contract, script)) continue
        locatorRecovered = true
      }
    } else if (!advancedCheck(parent, next, commands, branch.files)) {
      // The verifier stops at the first failed command on each exact candidate.
      continue
    }
    const changed = branch.files.filter(name => Object.hasOwn(draft.files, name) &&
      createHash("sha256").update(draft.files[name]).digest("hex") !== checked.files[name])
    const file = next.contract?.sites.find(site => changed.includes(site.file))?.file ?? changed[0]
    if (!file) continue
    const offered = parts.some(p => p.tool === "background_process" && p.state.input.privateDraft?.candidate === next.snapshot &&
      p.state.input.privateDraft?.file === file && p.state.input.privateDraft?.checkpoint === saved.checkpoint)
    if (offered) continue
    const input = {
      action: "verify_parallel" as const,
      privateDraft: { branch: branch.name, file, candidate: next.snapshot, checkpoint: saved.checkpoint, offset: 0 },
      ...(batch.state.input.workers && { workers: batch.state.input.workers }),
    }
    // Ordinary check progress offers a page while leaving the workspace repair available.
    return { input, privateRepair: locatorRecovered ? input.privateDraft : undefined }
  }
}

async function authorizeReads(
  root: string,
  worktree: string,
  auth: Authority,
  names: string[],
  writes: Set<string>,
  immutable: Record<string, string>,
) {
  const entries: Checkpoint = Object.create(null)
  for (const name of names) {
    const full = path.join(root, name)
    const protectedKey = path.relative(worktree, full)
    for (let target = full; target !== root; target = path.dirname(target))
      if (!auth.read(target)) throw new Error("Worker read outside the parent grant: " + name)
    if (
      writes.has(name) &&
      (Object.hasOwn(immutable, protectedKey) || (auth.scope && !scopedEditAllowed(full, auth.scope)))
    )
      throw new Error("Worker write outside the parent grant: " + name)
    const entry = await captureFile(root, name, writes.has(name))
    if (Object.hasOwn(immutable, protectedKey) && immutable[protectedKey] !== entry.file?.sha)
      throw new Error("Worker immutable input changed: " + name)
    entries[name] = entry
  }
  return entries
}

export function confinedWorkers(
  ctx: Tool.Context,
  proposal?: WorkerPlan,
  preferences?: readonly Pick<Worker, "name" | "model" | "tier" | "reason">[],
  resume = false,
  privateDraft?: PrivateDraftRequest,
) {
  return Effect.scoped(
    Effect.gen(function* () {
      const instance = yield* InstanceState.context
      const root = instance.directory
      const worktree = instance.worktree === "/" ? root : instance.worktree
      const auth = ctx.filesystem
      const module = process.env.SOVEREIGN_PARALLEL_MODULE
      const extra = ctx.extra as Extra
      const verifyAuthority = extra.verifyWorkerAuthority
      if (
        process.platform !== "linux" ||
        !auth?.packageWrite ||
        !verifyAuthority ||
        auth.root !== root ||
        auth.intent ||
        !module ||
        ctx.agent !== "code" ||
        extra.parentSessionID
      )
        throw new Error("No parent authority for parallel workers")
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          if (activeSessions.has(ctx.sessionID)) throw new Error("A worker batch is already active for this session")
          const batch = Promise.withResolvers<void>()
          activeSessions.set(ctx.sessionID, batch)
          return batch
        }),
        (batch) =>
          Effect.sync(() => {
            activeSessions.delete(ctx.sessionID)
            batch.resolve()
          }),
      )
      const file = yield* Effect.promise(() => createOutput(ctx.sessionID))
      const log = yield* Effect.acquireRelease(Effect.succeed(file.handle), (handle) =>
        Effect.promise(() => handle.close()),
      )
      let queued = Promise.resolve()
      const event = (phase: string, data: Record<string, unknown>) => {
        queued = queued.then(async () => {
          await log.write(JSON.stringify({ phase, time: new Date().toISOString(), ...data }) + "\n")
        })
        return queued
      }
      yield* Effect.addFinalizer((exit) =>
        Effect.promise(() =>
          event("complete", {
            outcome: exit._tag,
            ...(exit._tag === "Failure" && { diagnostic: Cause.pretty(exit.cause).slice(-4000) }),
          }),
        ),
      )
      yield* ctx.metadata({ metadata: { parallel: { status: "authorizing", receipt: file.file } } })
      const item = extra.checklistItem
      if (item && (proposal || preferences || privateDraft)) throw new Error("The reviewed item owns the worker scope")
      const source = item ? itemWorkerPlan(item) : proposal ?? (yield* Effect.promise(() => declaredWorkers(root, auth.read)))
      yield* Effect.promise(() => verifyAuthority("dispatch"))
      if (!source) throw new Error("Supply a worker plan or a readable sovereign.verify.json")
      const overrides = new Map(preferences?.map((pref) => [pref.name, pref]))
      if (
        overrides.size !== (preferences?.length ?? 0) ||
        [...overrides.keys()].some((name) => !source.branches.some((b) => b.name === name))
      )
        throw new Error("Unknown or repeated worker model preference")
      const plan = { ...source, branches: source.branches.map((b) => ({ ...b, ...overrides.get(b.name) })) }
      validateWorkerPlan(plan, !!item)
      const integration = item ? { gate: plan.checks.gate } : plan.checks
      const policy = routing(extra)
      const provider = new URL(extra.sovereignOllama?.baseURL ?? extra.model?.api?.url ?? "http://ollama:11434")
      const network = assertNetwork(provider.origin, "confinedParallelProvider").pipe(Effect.orDie)
      const profile = yield* current
      if (profile && profile.network.allowedHosts.length)
        throw new Error("Worker provider requires an authorized direct connection")
      yield* network
      const runtime = yield* Effect.context<never>()
      const branches = plan.branches.map((branch) => ({
        branch,
        ...workerModel(branch, policy.parent, policy.allowed, policy.ceiling),
      }))
      const writes = new Set(plan.branches.flatMap((b) => [...b.files]))
      const names = [...new Set(plan.branches.flatMap((b) => [...b.files, ...b.context]))]
      for (const name of writes) {
        const full = path.join(root, name)
        if (
          !auth.packageWrite(full) ||
          ConfigProtection.isAbsolute(full) ||
          ConfigProtection.isRelative(path.relative(worktree, full))
        )
          throw new Error("Worker write outside the parent grant: " + name)
        yield* assertWrite(full).pipe(Effect.orDie)
      }
      if (
        yield* Effect.promise(() =>
          blockedInput(
            worktree,
            extra.immutableInputs ?? {},
            [...writes].map((name) => path.join(root, name)),
          ),
        )
      )
        throw new Error("Worker write targets a protected parent input")
      const inputs = yield* Effect.promise(() =>
        authorizeReads(root, worktree, auth, names, writes, extra.immutableInputs ?? {}),
      )
      // Bind the declaration too. Project-authored bytes can propose a scope;
      // while an approval is pending they cannot silently replace the plan.
      if (!proposal && !item) {
        const declaration = yield* Effect.promise(() => captureFile(root, "sovereign.verify.json", false))
        const declared = Schema.decodeUnknownSync(WorkerPlan)(JSON.parse(declaration.content!).parallel)
        if (hash(declared) !== hash(source)) throw new Error("Worker plan changed during capture")
        inputs["sovereign.verify.json"] = declaration
      }
      // Also bind readable pins outside the worker projection. An unverifiable
      // extra pin disables restoration without broadening the worker's read scope.
      const immutable = extra.immutableInputs ?? {}
      const extraPins = Object.keys(immutable).map(name => path.relative(root, path.resolve(worktree, name)))
        .filter(name => !Object.hasOwn(inputs, name))
      // The merge helper accepts up to 110 entries with workspace-relative worker names.
      const canBindPins = Object.keys(inputs).length + extraPins.length <= 110 &&
        extraPins.every(name => name.split(path.sep).every(part => /^[\w-][\w.-]*$/.test(part)))
      const pinInputs = canBindPins
        ? yield* Effect.promise(() => authorizeReads(root, worktree, auth, extraPins, writes, immutable).catch(() => undefined))
        : undefined
      Object.assign(inputs, pinInputs)
      const pinsMatch = pinInputs !== undefined && Object.entries(immutable).every(([name, sha]) =>
        inputs[path.relative(root, path.resolve(worktree, name))]?.file?.sha === sha)
      const binding = yield* Effect.acquireRelease(
        Effect.promise(() => directory(root)),
        (d) => Effect.promise(() => d.handle.close()),
      )
      const identities: InputIdentities = Object.fromEntries(Object.entries(inputs).map(([name, { file, parent }]) => [name, { file, parent }]))
      const checkpoint = hash(identities)
      const rootIdentity = yield* Effect.promise(() => binding.handle.stat({ bigint: true }))
      const accessKey = hash([
        ctx.sessionID,
        ...(item ? [ctx.messages.findLast(row => row.info.role === "user")?.info.id] : []),
        worktree, auth.scope, extra.workerAuthority, immutable,
        root,
        rootIdentity.dev.toString(),
        rootIdentity.ino.toString(),
        plan,
        provider.href,
        policy.allowed.map(id => [id, extra.workerCatalog?.[id]?.id]),
        { allowed: policy.allowed, ceiling: policy.ceiling, retry: policy.retry, think: policy.think },
        inputs["sovereign.verify.json"]?.file,
      ])
      const key = hash([accessKey, policy.parent])
      for (const [id, saved] of retained) if (Date.now() - saved.time > 1800000) retained.delete(id)
      const turn = ctx.messages.findLast((message) => message.info.role === "user")?.info.id
      let originalCheckpoint: string | undefined
      function retireOtherDrafts() {
        for (const [entryKey, state] of retained) {
          if (entryKey !== key && state.accessKey === accessKey && (state.checkpoint === checkpoint || state.checkpoint === originalCheckpoint) && state.failure?.turn === turn)
            retained.delete(entryKey)
        }
      }
      const recorded = retained.get(key)
      const local = !turn || recorded?.failure?.turn === turn ? recorded : undefined
      // An escalated parent can recheck successful work from this turn before asking its model to repeat it.
      const handoff = !privateDraft && turn && policy.retry && (resume || local?.checkpoint !== checkpoint)
        ? policy.allowed.slice(0, policy.allowed.indexOf(policy.parent))
            .flatMap(id => {
              const saved = retained.get(hash([accessKey, id]))
              return saved?.checkpoint === checkpoint && saved.failure?.turn === turn ? [saved] : []
            })
            .sort((a, b) => b.time - a.time)[0]
        : undefined
      // A parent edit invalidates the batch. Bring forward only previously passing
      // branches from this turn and policy. Each branch must still match its input
      // identities and pass its checks again before the combined changes can publish.
      const eligibleParents = policy.retry ? policy.allowed.slice(0, policy.allowed.indexOf(policy.parent) + 1) : [policy.parent]
      const priorTier = resume && !privateDraft && turn && !handoff && local?.checkpoint !== checkpoint
        ? eligibleParents.map(id => retained.get(hash([accessKey, id])))
            .filter((saved): saved is NonNullable<typeof saved> => !!saved && saved.failure?.turn === turn && saved.checkpoint !== checkpoint &&
              !!saved.inputs && parentEditsMatch(ctx, turn, root, saved.time, saved.inputs, identities))
            .sort((a, b) => b.time - a.time)[0]
        : undefined
      const recheckOnly = priorTier && { time: priorTier.time, receipts: priorTier.receipts }
      const continuationState: typeof recorded = local?.checkpoint === checkpoint ? local : handoff ?? recheckOnly ?? local
      const branch = privateDraft && branches.find(row => row.branch.name === privateDraft.branch)?.branch
      const matching = privateDraft && turn ? [...retained.values()].filter(saved =>
        saved.accessKey === accessKey && saved.failure?.turn === turn).sort((a, b) => b.time - a.time) : []
      let prior = privateDraft ? matching.find(saved => saved.checkpoint === checkpoint) : resume ? continuationState : undefined
      const editsRequested = privateDraft?.edits !== undefined
      const batch = matching[0]
      if (!prior && privateDraft?.candidate && privateDraft.checkpoint && branch && turn && pinsMatch && batch?.inputs && batch.failure) {
        const saved = batch.drafts?.find(d => d.branch === branch.name && d.latestCheck.snapshot === privateDraft.candidate)
        const oldRead = !editsRequested && privateDraft.checkpoint === batch.checkpoint
        const freshPage = privateDraft.checkpoint === checkpoint && draftPages(ctx, root, turn, privateDraft.file)
          .some(read => read.checkpoint === checkpoint && read.page.batch === batch.failure?.receipt &&
            read.page.branch === branch.name && read.page.candidate === privateDraft.candidate)
        if (saved && (oldRead || freshPage) && saved.source === branchSource(branch, batch.inputs) &&
            restoredInputs(ctx, root, turn, batch.failure.receipt, batch.inputs, identities, writes)) {
          originalCheckpoint = batch.checkpoint
          prior = batch
          // Only this explicit correction gets a view bound to the restored
          // source. A page read never makes the batch eligible for auto-resume.
          if (editsRequested) {
            const previous = batch.inputs
            function rebind<T extends Receipt>(row: T) {
              const owner = plan.branches.find(b => b.name === row.branch)
              if (!owner || branchSource(owner, previous) !== row.source) throw new Error("Private branch source changed")
              return { ...row, source: branchSource(owner, identities) }
            }
            prior = { ...batch, checkpoint, receipts: batch.receipts.map(rebind), drafts: batch.drafts?.map(rebind) }
          }
        }
      }
      const checked = branch && prior?.drafts?.find(draft => draft.branch === branch.name)
      const parentEdits = [...(prior?.parentEdits ?? [])]
      if (privateDraft) {
        if ((!originalCheckpoint && privateDraft.checkpoint !== undefined && privateDraft.checkpoint !== checkpoint) ||
            !branch || !checked || !branch.files.includes(privateDraft.file) || !Object.hasOwn(checked.files, privateDraft.file))
          throw new Error("No checked private draft for this file at the current project checkpoint.")
        const candidate = checked.latestCheck.snapshot
        const original = Object.fromEntries([...branch.files, ...branch.context].map(name => [name, inputs[name].content]))
        if (hash({ ...original, ...checked.files }) !== candidate || (privateDraft.candidate && privateDraft.candidate !== candidate))
          throw new Error("The private source revision changed. Read the current checked private draft.")
        if (!editsRequested) {
          yield* ctx.ask({ permission: "read", patterns: [path.relative(worktree, path.join(root, privateDraft.file))],
            always: [], metadata: { operation: "read checked private draft", branch: branch.name, candidate, checkpoint } })
          yield* Effect.promise(() => verifyAuthority("report"))
          if (hash(policy) !== hash(routing(extra))) throw new Error("Worker model policy changed during the private read")
          yield* Effect.promise(() => applyCheckpoint(root, binding.handle.fd, inputs, {}, true, ctx.abort))
          const page = draftPage(checked.files[privateDraft.file], privateDraft.offset ?? 0)
          const textRepair = privatePageTextRepair({ ...original, ...checked.files }, branch.files,
            checked.latestCheck.contract, privateDraft.file, page)
          yield* Effect.promise(() => event("parent-draft-read", { file: privateDraft.file, candidate, checkpoint, offset: page.offset }))
          ctx.abort.throwIfAborted()
          const seen = readDraftFiles.get(checked) ?? new Set<string>()
          seen.add(privateDraft.file)
          readDraftFiles.set(checked, seen)
          return { title: "Checked private draft", output: JSON.stringify({ branch: branch.name, file: privateDraft.file, candidate, checkpoint,
            check: checked.latestCheck.command, failure: checked.latestCheck.contract?.failure ?? checked.diagnostic,
            ...(checked.latestCheck.contract?.locator && {
              branchRequest: branch.request, referenceFiles: branch.context,
              locator: checked.latestCheck.contract.locator, nameSources: checked.latestCheck.contract.nameSources,
            }),
            passedSubtests: testNames(checked.latestCheck.diagnostic, true), ...page,
            repair: { action: "verify_parallel", privateDraft: { branch: branch.name, file: privateDraft.file, candidate, checkpoint },
              ...(preferences && { workers: preferences }), ...(proposal && { plan: proposal }) },
            instruction: "To correct this checked source, call background_process with repair and add privateDraft.edits containing exact oldString/newString pairs from this revision. For another page, add privateDraft.offset. The controller rechecks the branches and the combined changes before publishing." }),
            metadata: { parallel: { status: "draft-page" as const,
              page: { batch: prior?.failure?.receipt, branch: branch.name, file: privateDraft.file, candidate,
                offset: page.offset, end: page.offset + page.text.length, ...(textRepair && { textRepair }) },
              receipt: file.file, directory: root, checkpoint, editableFiles: [...writes],
              commands: Object.values(plan.checks).map(args => args.join(" ")), workers: [], resumable: false } } }
        }
        if (!privateDraft.edits?.length || privateDraft.edits.length > 8 || privateDraft.edits.some(edit => !edit.oldString))
          throw new Error("Supply one to eight exact replacements against the checked private file.")
        if (!privateDraft.candidate && !readDraftFiles.get(checked)?.has(privateDraft.file))
          throw new Error("Read this private file first or supply its checked candidate revision.")
        const patch = hash([privateDraft.file, privateDraft.edits])
        if (parentEdits.some(edit => edit.candidate === candidate && edit.patch === patch) ||
          parentEdits.filter(edit => edit.candidate === candidate).length >= 3)
          throw new Error("Private corrections for this checked revision have repeated or exhausted their attempts. Inspect the failed check or continue in the project workspace.")
        parentEdits.push({ candidate, patch })
      }
      const priorFailure = (resume ? continuationState : local)?.failure
      if (
        !privateDraft && turn &&
        priorFailure?.turn === turn &&
        priorFailure.checkpoint === checkpoint &&
        (!resume || !priorFailure.resumable)
      ) {
        // Reference a report only while its complete body is in this turn's history.
        // Compacted, interrupted or shortened results still need the saved body.
        let reportCall: string | undefined
        for (const message of ctx.messages) {
          if (message.info.role !== "assistant" || message.info.parentID !== turn || message.info.error) continue
          const report = message.parts.find(part =>
            part.type === "tool" && part.tool === "background_process" && part.state.status === "completed" &&
            !part.state.time.compacted && part.state.output === priorFailure.output)
          if (report?.type === "tool") {
            reportCall = report.callID
            break
          }
        }
        yield* Effect.promise(() => event("unchanged-batch", { checkpoint, priorReceipt: priorFailure.receipt, reportCall }))
        return {
          title: "Previous worker result at the current checkpoint",
          output: reportCall
            ? [
                `Unchanged checkpoint ${checkpoint}: ${priorFailure.status}. No new checks ran.`,
                `The complete result is in background_process call ${reportCall}. Evidence: ${priorFailure.receipt}`,
                priorFailure.resumable ? "The saved batch can resume with resumeParallel=true." :
                  "Automatic worker retries ended for this batch. See the original result for any checked private file actions.",
              ].join("\n")
            : "Saved worker report for the unchanged checkpoint. No new checks ran.\n" + priorFailure.output,
          metadata: {
            parallel: {
              status: priorFailure.status,
              reused: true,
              receipt: priorFailure.receipt,
              editableFiles: [...writes],
              checkpoint,
              directory: root,
              commands: [...new Set(Object.values(plan.checks).map((args) => args.join(" ")))],
              workers: [],
              resumable: priorFailure.resumable,
            },
          },
        }
      }
      const scopes = branches.map(({ branch, model, reason }) => ({
        name: branch.name,
        task: branch.request,
        read: [...branch.files, ...branch.context],
        write: branch.files,
        model,
        reason,
        retryModels: policy.retry ? policy.allowed.slice(policy.allowed.indexOf(model) + 1) : [],
      }))
      yield* Effect.promise(() => event("plan", { checkpoint, scopes, policy, concurrency: Math.min(2, branches.length), recursion: false }))
      yield* ctx.ask({
        permission: "background_process",
        patterns: ["verify_parallel"],
        always: [],
        metadata: {
          action: "verify_parallel",
          resume,
          ...(privateDraft && { privateDraft: { branch: privateDraft.branch, file: privateDraft.file, candidate: checked?.latestCheck.snapshot } }),
          workdir: root,
          scopes,
          checks: integration,
          checkpoint,
          disableAlways: true,
        },
      })
      for (const name of writes) {
        const target = path.join(root, name)
        yield* assertWrite(target).pipe(Effect.orDie)
        yield* ctx.ask({
          permission: "edit",
          patterns: [path.relative(worktree, target)],
          always: [],
          metadata: { filepath: target, operation: "worker merge", checkpoint, disableAlways: true },
        })
      }
      for (const command of new Set(
        [
          ...Object.values(plan.plans),
          ...Object.values(plan.contracts ?? {}),
          plan.checks.gate,
          plan.checks.behavior,
        ].map((a) => a.join(" ")),
      ))
        yield* ctx.ask({
          permission: "bash",
          patterns: [command],
          always: [],
          metadata: { command, workdir: root, confinement: "disposable worker verification", disableAlways: true },
        })
      yield* Effect.promise(() => applyCheckpoint(root, binding.handle.fd, inputs, {}, true, ctx.abort))
      yield* Effect.promise(() => event("approved", { checkpoint }))
      if (hash(policy) !== hash(routing(extra))) throw new Error("Worker model policy changed while approving")
      const engine = yield* Effect.promise(() => import(pathToFileURL(module).href))
      const receiptHome = () => outputPath(ctx.sessionID)
      const session = ctx.sessionID
      if (resume && !prior) throw new Error("No retained worker evidence matches this session, root and policy")
      const failures: {
        branch: string; model: string; diagnostic: string; command?: string; draftPath?: string; rejectedDraftAnchor?: boolean
        checkedFailure?: { candidate: string; receipt: string; excerpt: string }
      }[] = []
      const drafts: Draft[] = []
      const results = yield* Effect.forEach(
        branches,
        ({ branch, model, reason }) =>
          runWorker(async (signal) => {
            const abort = AbortSignal.any([signal, ctx.abort])
            const original = Object.fromEntries(
              [...branch.files, ...branch.context].map((name) => [name, inputs[name].content]),
            )
            const source = branchSource(branch, identities)
            const permitted = policy.retry ? policy.allowed.slice(policy.allowed.indexOf(model)) : [model]
            const owner = prior ?? handoff
            const fromOtherTier = !!owner && (owner === handoff || owner === recheckOnly)
            const previous = owner?.receipts.find(receipt => receipt.branch === branch.name && receipt.source === source &&
              (!fromOtherTier || permitted.includes(receipt.model)))
            const integrationIssue = owner?.integrationOwners?.[branch.name]
            let draft = prior?.drafts?.find(saved => saved.branch === branch.name && saved.source === source &&
              (!fromOtherTier || (permitted.includes(saved.model) && permitted.includes(saved.checkedBy))))
            const commands = [plan.contracts?.[branch.name], plan.plans[branch.name]].filter((c) => c !== undefined)
            const evidenceScope = hash([accessKey, turn, checkpoint, branch.name])
            const checkReceipts = (draft?.checkReceipts ?? previous?.checkReceipts ?? [])
              .filter(row => row.scope === evidenceScope).map(row => ({ ...row }))
            function recordCheck(check: Awaited<ReturnType<typeof checkCandidate>>, snapshot: string) {
              if (!check[checkOutputSeal]) return
              const row: WorkerCheckReceipt = {
                scope: evidenceScope, branch: branch.name, checkpoint, candidate: snapshot, command: check.command,
                passed: check.passed, receipt: randomUUID(), outputPath: check.outputPath,
                outputBytes: check.outputBytes, [checkOutputSeal]: check[checkOutputSeal],
              }
              checkReceipts.push(row)
              return row.receipt
            }
            async function privateChecks(
              files: Record<string, string | null>, phase: "retained-check" | "handoff-draft-check" | "private-repair-check", kind?: string,
            ) {
              const candidate = hash(files)
              const checks = []
              for (const command of commands) {
                abort.throwIfAborted()
                try {
                  await verifyAuthority!("dispatch")
                } catch (cause) {
                  throw new WorkerAuthorityFailure(String(cause), { cause })
                }
                const check = await checkCandidate(files, command, ctx, abort, inputs, engine.observeFailedTest, branch.files)
                const receipt = recordCheck(check, candidate)
                await event(phase, { branch: branch.name, checkpoint, candidate, kind, receipt, ...check })
                checks.push({ ...check, candidate, kind, receipt })
                if (!check.passed) break
              }
              return checks
            }
            async function recheck(saved: Receipt, phase: "retained-check" | "handoff-draft-check") {
              return (await privateChecks({ ...original, ...saved.files }, phase)).find(check => !check.passed)
            }
            if (previous && (!owner?.integrationFailed || (owner.integrationOwners && !integrationIssue))) {
              if (!await recheck(previous, "retained-check")) {
                await event("reused", { branch: branch.name, model: previous.model, checkpoint, source })
                return { ...previous, checkReceipts }
              }
            }
            // A fresh dispatch by the new parent has already run. On an explicit continuation,
            // compare its failed draft with earlier eligible progress at the identical checkpoint.
            const alternate = resume && !privateDraft && prior === local && draft && handoff?.drafts?.find(saved =>
              saved.branch === branch.name && saved.source === source && permitted.includes(saved.checkedBy) && permitted.includes(saved.model))
            if (alternate && draft && strongerCheck(draft.latestCheck, alternate.latestCheck, commands, branch.files) &&
                hash({ ...original, ...alternate.files }) === alternate.latestCheck.snapshot) {
              const check = await recheck(alternate, "handoff-draft-check")
              if (!check) return { branch: branch.name, model: alternate.checkedBy, files: alternate.files, source, checkReceipts }
              const latestCheck = { ...check, snapshot: alternate.latestCheck.snapshot }
              if (strongerCheck(draft.latestCheck, latestCheck, commands, branch.files)) {
                draft = { ...alternate, latestCheck, diagnostic: check.diagnostic, diagnosticCandidate: latestCheck.snapshot, diagnosticReceipt: check.receipt }
                for (const row of alternate.checkReceipts ?? [])
                  if (row.scope === evidenceScope && !checkReceipts.some(saved => saved.receipt === row.receipt))
                    checkReceipts.push({ ...row })
              }
            }
            const lastModel = draft?.model ?? (integrationIssue ? previous?.model : undefined)
            const route =
              lastModel && permitted.includes(lastModel) ? permitted.slice(permitted.indexOf(lastModel)) : permitted
            const manual = privateDraft?.branch === branch.name ? privateDraft : undefined
            const attempts = privateDraft ? (manual ? [policy.parent] : []) : [...route, route.at(-1)!].slice(0, 4)
            const finalModel = attempts.at(-1) ?? draft?.model ?? model
            const findings = new Set<string>()
            let diagnostic = prior?.integrationFailed
              ? "The combined changes failed integration. Review your scoped implementation against its public contract."
              : (draft?.diagnostic ?? "")
            let edits: Output = previous?.files ?? draft?.files ?? Object.create(null)
            let diagnosticReceipt = draft?.diagnosticReceipt
            let diagnosticCandidate = draft?.diagnosticCandidate
            let checkedBy = draft?.checkedBy
            let latestCheck = draft?.latestCheck
            let rejectedDraftAnchor = false
            let ambiguous: { candidate: string; edit: unknown } | undefined
            let rejectedEdit = draft?.rejectedEdit
            let rejectedStatement = draft?.rejectedStatement
            const observations = [...(draft?.observations ?? [])]
            const cleared = new Set(draft?.cleared ?? [])
            const diagnoses = { ...draft?.diagnoses }
            const acceptance = { ...draft?.acceptance }
            const shownRejections = new Set(prior?.checkpoint === checkpoint ? draft?.shownRejections : [])
            const previewed = new Set<string>()
            const attemptedRepairs = new Set<string>()
            // Only progress present when this dispatch began can fund extra attempts.
            // A sequence of fresh model-authored exceptions must still terminate.
            const priorProgress = draft?.latestCheck.contract?.progress
            let evidenceRepairsLeft = draft ? commands.length +
              (priorProgress && !branch.files.includes(priorProgress.file) ? priorProgress.steps.length : 0) : 0
            const starterHash = hash(original)
            const starterInsertion = item ? standaloneInsertion(branch, original, starterHash) : undefined
            const command = plan.plans[branch.name]
            const insertionCheck = starterInsertion ? { command, path: workerCheck(command) } : undefined
            // An absent result is unchecked. A null result means the starter passed every branch check.
            let starterCheck: FailedCheck | null | undefined
            let triedWholeFile = draft?.triedWholeFile ?? false
            let triedStatement = draft?.triedStatement ?? false
            let lastStatementScope = draft?.lastStatementScope
            const triedTextValues = new Set(draft?.triedTextValues ?? [])
            const widenedSnapshots = new Set(draft?.widenedSnapshots ?? [])
            if (draft)
              await event("resumed-draft", {
                branch: branch.name,
                model: route[0],
                checkpoint,
                source,
                candidate: latestCheck?.snapshot,
              })
            function rejectionFacts(snapshot: string) {
              return observations.flatMap(row =>
                row.retainedCandidate === snapshot && row.rejectionFact ? [row.rejectionFact] : [],
              )
            }
            for (let index = 0; ; index++) {
              const scheduled = index < attempts.length
              const selected = attempts[index] ?? finalModel
              const lastResumedTier = resume && !privateDraft && policy.retry && selected === route.at(-1)
              const pending = lastResumedTier && evidenceRepairsLeft > 0 && latestCheck && latestCheck.snapshot !== starterHash
                ? rejectionFacts(latestCheck.snapshot).filter(fact => !shownRejections.has(fact) && !attemptedRepairs.has(fact))
                : []
              if (!scheduled && !pending.length) break
              abort.throwIfAborted()
              if (hash(policy) !== hash(routing(extra))) throw new Error("Worker model policy changed")
              if (pending.length && starterCheck === undefined) {
                // Compare the same registered checks before spending a request on this private revision.
                starterCheck = null
                for (const command of commands) {
                  abort.throwIfAborted()
                  await verifyAuthority("dispatch")
                  const check = await checkCandidate(original, command, ctx, abort, inputs, engine.observeFailedTest, branch.files)
                  await event("starter-check", { branch: branch.name, checkpoint, candidate: starterHash, receipt: recordCheck(check, starterHash), ...check })
                  if (!check.passed) {
                    starterCheck = { ...check, snapshot: starterHash }
                    break
                  }
                }
              }
              const repairRejection = pending.length > 0 && !!starterCheck && !!latestCheck &&
                strongerCheck(starterCheck, latestCheck, commands, branch.files)
              if (!scheduled && !repairRejection) break
              // Failed construction and empty replies use up this opportunity too.
              if (repairRejection) {
                evidenceRepairsLeft--
                for (const fact of pending) attemptedRepairs.add(fact)
              }
              const think = workerThink(extra, selected, policy.think)
              await event("worker-request", {
                branch: branch.name,
                model: selected,
                reason: repairRejection ? "repair retained source with new checked rejection"
                  : index ? "previous attempt failed" : draft ? "resume private checked candidate" : reason,
                attempt: index + 1,
                think,
                checkpoint,
              })
              let attemptReceipt: string | undefined
              const retainedFiles = { ...original, ...edits }
              const retainedHash = hash(retainedFiles)
              let attemptCandidate = retainedHash
              try {
                await Effect.runPromiseWith(runtime)(network)
                const retainedRecovery = latestCheck?.snapshot === retainedHash
                  ? {
                      currentCandidate: retainedHash,
                      latestCheck: { snapshot: latestCheck.snapshot, receipt: latestCheck.receipt, command: latestCheck.command, contract: latestCheck.contract,
                        diagnostic: latestCheck.diagnostic, excerpt: latestCheck.excerpt, previousApplicationCheck: latestCheck.previousApplicationCheck },
                      rejectedEdit: repairRejection ? undefined : rejectedEdit,
                      focusPublicCheck: true,
                      passedRequirements: testNames(latestCheck.diagnostic, true).slice(0, 6),
                      previousChecks: observations
                        .filter((item) => item.candidate !== retainedHash)
                        .map(item => previousCheck(item, branch.files)),
                    }
                  : undefined
                const target = engine.checkedRepairTarget(retainedRecovery, retainedFiles, branch.files)
                const narrow = retainedRecovery && latestCheck?.contract
                  ? privateStatement(retainedFiles, branch.files, latestCheck.contract, latestCheck.command)
                  : undefined
                const previousStatement =
                  narrow &&
                  rejectedStatement?.snapshot === retainedHash &&
                  rejectedStatement.file === narrow.file &&
                  rejectedStatement.start === narrow.start &&
                  rejectedStatement.end === narrow.end
                    ? rejectedStatement
                    : undefined
                // Use the first evidence-funded repair to correct a statement the worker just copied.
                // Widening here would discard its exact rejection on the retained revision.
                const retryStatement = repairRejection && index === 0 && diagnosticCandidate === retainedHash &&
                  narrow && previousStatement?.body === narrow.previousStatement && !previousStatement.imports.length
                    ? { ...narrow, textValue: undefined } : undefined
                const scope = narrow && latestCheck ? statementScope(latestCheck.command, narrow) : undefined
                const textKey = narrow?.textValue && hash([retainedHash, selected, narrow.file, narrow.textValue.start])
                const textOpportunity = !!textKey && !triedTextValues.has(textKey)
                const widen = !textOpportunity && canWidenStatement(target?.kind, scope, lastStatementScope, widenedSnapshots.has(retainedHash))
                const fallback =
                  !manual && draft && retainedRecovery &&
                  !textOpportunity && !triedWholeFile &&
                  !widen &&
                  index === attempts.length - 1 &&
                  latestCheck
                    ? wholeFileProposal(draft.latestCheck, latestCheck, branch.files, observations, edits, commands,
                        triedStatement || Object.values(diagnoses).some(Boolean), !!repairRejection)
                    : undefined
                // Keep a different eligible approach available after the scoped response is checked.
                const localizedTarget = target && target.kind !== "public source selection"
                if (repairRejection && index === attempts.length - 1 && (fallback || narrow || localizedTarget))
                  attempts.push(selected)
                const wholeFileRetry = repairRejection ? undefined : fallback
                if (wholeFileRetry) triedWholeFile = true
                const independent = wholeFileRetry?.purpose === "independent-proposal"
                const baseEdits = independent ? {} : edits
                const files = independent ? original : retainedFiles
                const currentCandidate = independent ? starterHash : retainedHash
                attemptCandidate = currentCandidate
                // Line- and tail-only prompts omit part of the checked source. For the evidence
                // retry, carry their check separately so the provider uses its ordinary edit schema.
                const fullSource = repairRejection && !retryStatement && localizedTarget
                const recovery = wholeFileRetry ? undefined : fullSource && retainedRecovery ? {
                  ...retainedRecovery,
                  latestCheck: { ...retainedRecovery.latestCheck, contract: undefined },
                  checkedContract: retainedRecovery.latestCheck.contract,
                } : retainedRecovery
                const repair = !!recovery
                const parserLine = wholeFileRetry || fullSource ? undefined : target
                const statement = retryStatement ?? (manual || wholeFileRetry || widen || repairRejection ? undefined :
                  narrow?.textValue && !textOpportunity ? { ...narrow, textValue: undefined } : narrow)
                if (statement?.textValue && textKey) triedTextValues.add(textKey)
                if (widen && !repairRejection) widenedSnapshots.add(currentCandidate)
                if (statement) {
                  triedStatement = true
                  // An expression-only request leaves the enclosing statement available for repair.
                  lastStatementScope = statement.textValue ? undefined : scope
                }
                const pages = workerCheckPages(session, evidenceScope, checkReceipts, currentCandidate)
                const ambiguity = !repairRejection && !manual && !wholeFileRetry && !statement && !parserLine && !integrationIssue &&
                  ambiguous?.candidate === currentCandidate
                  ? engine.observedAnchor(ambiguous.edit, branch.files, files) : undefined
                ambiguous = undefined
                const insertion = item && index === 0 && !resume && !previous && !draft && !latestCheck &&
                  !manual && !integrationIssue && currentCandidate === starterHash
                  ? starterInsertion : undefined
                const modelRequest = {
                  insertion,
                  insertionCheck,
                  ambiguity,
                  currentCandidate,
                  previousFailureCandidate: diagnosticCandidate,
                  previousFailureReceipt: diagnosticReceipt,
                  currentCheckReceipt: independent ? undefined : retainedRecovery?.latestCheck.receipt,
                  currentCheckFailure: independent ? undefined : retainedRecovery?.latestCheck.excerpt,
                  checkResults: pages.checks,
                  readCheckPage: async (request: unknown) => {
                    try {
                      const page = await pages.read(request, abort, async (row, byteOffset) => {
                        await Effect.runPromiseWith(runtime)(ctx.ask({
                          permission: "read", always: [],
                          patterns: [...new Set([worktree, instance.worktree].map(base => path.relative(base, row.outputPath)))],
                          metadata: { operation: "read worker check output", ...checkDescription(row), byteOffset, disableAlways: true },
                        }), { signal: abort })
                        await verifyAuthority("provider")
                        await applyCheckpoint(root, binding.handle.fd, inputs, {}, true, abort)
                      })
                      const positions = { receipt: page.receipt, branch: page.branch, checkpoint, candidate: page.candidate,
                        command: page.command, byteOffset: page.byteOffset, endByteOffset: page.endByteOffset,
                        totalBytes: page.totalBytes, nextByteOffset: page.nextByteOffset }
                      await event("worker-check-page", positions)
                      abort.throwIfAborted()
                      return page
                    } catch (cause) {
                      abort.throwIfAborted()
                      if (isPermissionRefusal(cause)) throw cause
                      if (cause instanceof RepeatedCheckPage) return { cursorError: cause.message }
                      throw new WorkerAuthorityFailure("Worker check page unavailable.", { cause })
                    }
                  },
                  model: extra.workerCatalog![selected].id,
                  think,
                  thinkModeEnabled: () => policy.think,
                  url: provider.href,
                  apiKey: extra.sovereignOllama?.apiKey,
                  contextWindow: extra.workerCatalog![selected].context,
                  receiptHome,
                  task: branch,
                  files,
                  diagnostic,
                  recovery,
                  initialEdits: true,
                  diagnoses,
                  checkedLocalCalls: (sites: { path: string; line: number }[]) => localCallReferences(files, branch.files, sites),
                  acceptance,
                  wholeFileRetry,
                  statement,
                  previousStatement: statement && previousStatement,
                  integrationIssue: previous && !draft && !latestCheck ? integrationIssue : undefined,
                  signal: abort,
                  beforeRequest: async (body: string, purpose = "proposal", wireModel = selected) => {
                    abort.throwIfAborted()
                    try {
                      if (
                        !permitted.includes(wireModel) ||
                        JSON.parse(body).model !== extra.workerCatalog![wireModel]?.id
                      )
                        throw new Error("Worker provider request does not match its authorized model")
                      if (hash(policy) !== hash(routing(extra))) throw new Error("Worker model policy changed")
                      await Effect.runPromiseWith(runtime)(network)
                      await verifyAuthority("provider")
                      abort.throwIfAborted()
                    } catch (cause) {
                      throw new WorkerAuthorityFailure(String(cause), { cause })
                    }
                    const request = await createOutput(session)
                    await using handle = request.handle
                    await handle.writeFile(body)
                    if (purpose === "proposal" && repair && !statement && (!parserLine || parserLine.kind === "public source selection"))
                      for (const fact of rejectionFacts(currentCandidate)) shownRejections.add(fact)
                    await event("provider-request", {
                      branch: branch.name,
                      model: wireModel,
                      attempt: index + 1,
                      purpose,
                      checkpoint, candidate: currentCandidate,
                      requestPath: request.file,
                      bytes: Buffer.byteLength(body),
                    })
                  },
                  onReceipt: (receipt: Record<string, unknown>) => {
                    void event("model-receipt", { branch: branch.name, model: selected, ...receipt })
                  },
                  onTiming: (timing: unknown) => {
                    void event("timing", { branch: branch.name, model: selected, timing })
                  },
                }
                let accepted: Output | undefined
                if (!manual && !wholeFileRetry && !statement && latestCheck?.snapshot === currentCandidate &&
                    !previewed.has(currentCandidate)) {
                  previewed.add(currentCandidate)
                  const option = await checkedAsyncRepair(files, branch.files, latestCheck.contract,
                    latestCheck.applicationExceptions ?? [], async (preview, kind) => {
                      const checks = await privateChecks(preview, "private-repair-check", kind)
                      return checks.map(({ candidate, command, passed, applicationExceptions, receipt }) =>
                        ({ candidate, kind, command, passed, applicationExceptions, receipt }))
                    })
                  if (option) {
                    const candidate = hash({ ...files, ...option.edits })
                    const keep = await engine.reviewCheckedRepair(modelRequest, {
                      request: branch.request, source: currentCandidate, candidate,
                      failure: latestCheck.contract?.failure ?? latestCheck.excerpt,
                      ignoredCalls: latestCheck.contract?.ignoredLocalPromises,
                      overlappingCalls: latestCheck.contract?.loopback?.filter(call => call.otherPending > 0).length,
                      observedWrites: latestCheck.applicationExceptions,
                      changes: option.changes, checks: option.checks,
                    })
                    await event("private-repair-decision", { branch: branch.name, model: selected, candidate, keep })
                    if (keep) accepted = option.edits
                  }
                }
                const value = accepted ? { files: Object.entries(accepted).map(([path, content]) => ({ path, content })) } : manual
                  ? { files: [{ path: manual.file, edits: manual.edits }] }
                  : await engine.ollamaProposal(modelRequest)
                if (manual) await event("parent-draft-edit", { branch: branch.name, file: manual.file, candidate: currentCandidate })
                const proposal: { path: string; content: string }[] = insertion
                  ? applyStandaloneInsertion(insertion, branch, files, currentCandidate, value, abort)
                  : statement
                  ? applyPrivateStatement(statement, files, value)
                  : engine.validateProposal(value, branch.files, files, repair, manual || accepted ? undefined : recovery?.rejectedEdit, manual || accepted ? undefined : parserLine, true, accepted || manual ? undefined : ambiguity)
                if ((repair || integrationIssue || ambiguity) && proposal.every((row) => files[row.path] === row.content)) {
                  const reason = "The proposal repeated the checked failing code. Change the candidate before verifying again."
                  if (statement) rejectedStatement = statementRejection(statement, currentCandidate, value, reason)
                  throw new Error(reason)
                }
                if (modelRequest.integrationIssue && proposal.length === 1 && value?.files?.[0]?.edits?.length === 1) {
                  const edit = value.files[0].edits[0]
                  if (
                    modelRequest.integrationIssue.sites.some(
                      (s) => s.file === proposal[0].path && s.adjacentCalls?.text === edit.oldString,
                    ) &&
                    equivalentOperationGroup(edit.oldString, edit.newString)
                  )
                    throw new Error("The proposal leaves the checked call arguments, conditions and order unchanged.")
                }
                const proposedEdits = {
                  ...baseEdits,
                  ...Object.fromEntries(proposal.map((row) => [row.path, row.content])),
                }
                const updated = { ...original, ...proposedEdits }
                const proposedHash = hash(updated)
                attemptCandidate = proposedHash
                const previousRegression = checkedRegression(proposedHash, observations)
                const checkedProposal = wholeFileRetry
                  ? (proposedHash === latestCheck?.snapshot ? latestCheck : observations.findLast(item => item.candidate === proposedHash))
                  : undefined
                const duplicate = checkedProposal ?? previousRegression
                if (duplicate)
                  attemptReceipt = checkReceipts.find(row => row.receipt === duplicate.receipt && row.candidate === proposedHash)?.receipt
                if (checkedProposal)
                  throw new Error("The whole-file proposal repeated an already checked implementation.")
                if (previousRegression) {
                  // A resumed statement request reads its saved rejection from the retained draft.
                  if (statement) rejectedStatement = statementRejection(statement, currentCandidate, value, previousRegression.reason)
                  throw new Error(
                    "That proposal already lost checked progress at this checkpoint. Edit the retained candidate differently.",
                  )
                }
                const firstCheck = checkReceipts.length
                for (const command of commands) {
                  const check = await checkCandidate(
                    updated,
                    command,
                    ctx,
                    abort,
                    inputs,
                    engine.observeFailedTest,
                    branch.files,
                  )
                  const receipt = recordCheck(check, proposedHash)
                  await event("branch-check", { branch: branch.name, model: selected, checkpoint, candidate: proposedHash, receipt, ...check })
                  if (!check.passed) {
                    attemptReceipt = receipt
                    const proposedCheck = {
                      snapshot: proposedHash, receipt, applicationExceptions: check.applicationExceptions,
                      command: check.command,
                      [checkOutputSeal]: check[checkOutputSeal],
                      diagnostic: check.diagnostic,
                      excerpt: check.excerpt,
                      contract: check.contract,
                      outputPath: check.outputPath,
                    }
                    const reappeared = proposedCheck.contract?.runtime?.find((r) =>
                      cleared.has(JSON.stringify([check.command, r.failure])),
                    )
                    const indentationOnly = parserLine?.kind === "public source selection" &&
                      latestCheck?.command === proposedCheck.command && latestCheck.contract && proposedCheck.contract &&
                      samePublicFailure(latestCheck.contract, proposedCheck.contract, branch.files) &&
                      !advancedCheck(latestCheck, proposedCheck, commands, branch.files) && onlyJavaScriptIndentation(files, proposal)
                    const regression =
                      latestCheck &&
                      (lostCheckProgress(latestCheck, proposedCheck, commands, branch.files) ||
                        (latestCheck.contract && proposedCheck.contract &&
                          !advancedCheck(latestCheck, proposedCheck, commands, branch.files) &&
                          newUnresolvedLine(latestCheck.contract, proposedCheck.contract, retainedFiles, updated, branch.files)) ||
                        (reappeared &&
                          "a previously cleared application error was observed again: " + reappeared.failure) ||
                        (indentationOnly ? "only indentation changed and the same public assertion still fails" : undefined) ||
                        (statement?.textValue && !advancedCheck(latestCheck, proposedCheck, commands, branch.files)
                          ? "the expression change did not advance the failed public check" : undefined) ||
                        (manual && !advancedCheck(latestCheck, proposedCheck, commands, branch.files)
                          ? "the parent proposal earned no additional passing checks or observed public progress" : undefined) ||
                        (wholeFileRetry && !advancedCheck(latestCheck, proposedCheck, commands, branch.files)
                          ? (independent ? "the independent proposal" : "the whole-file repair") + " earned no additional passing checks"
                          : undefined))
                    const changes = regression ? rejectedChanges(files, proposal, proposedCheck) : []
                    const progress = check.contract?.progress
                    const passed = testNames(check.diagnostic, true)
                    const removed = !regression && latestCheck && clearedRuntime(latestCheck, proposedCheck, branch.files)
                    const observation = {
                      receipt,
                      candidate: proposedHash,
                      command: check.command,
                      failure: check.contract?.failure ?? check.diagnostic.slice(0, 220),
                      sites: check.contract?.sites.slice(0, 3),
                      passedRequirements: passed.slice(0, 6),
                      ...(removed && removed.length > 0 && {
                        clearedRuntime: removed,
                        remainingRuntime: new Set(check.contract?.runtime?.filter(r => branch.files.includes(r.site.file)).map(r => r.failure)).size,
                      }),
                      ...(regression && latestCheck && {
                        regression,
                        ...(statement?.textValue && typeof value.replacement === "string" && { rejectedExpression: { file: statement.file, body: value.replacement } }),
                        historicalCheck: proposedCheck,
                        baseCandidate: currentCandidate,
                        retainedCandidate: latestCheck.snapshot,
                        // Distinct rejected implementations still get checked. Another spelling of an
                        // edit with the same public outcome does not buy unbounded extra requests.
                        rejectionFact: hash([
                          checkpoint, latestCheck.snapshot, currentCandidate,
                          check.command, regression, check.contract?.failure,
                          check.contract?.sites.filter(site => !branch.files.includes(site.file)),
                          progress && !branch.files.includes(progress.file) &&
                            [progress.file, progress.scope, progress.steps.map(step => step.id)],
                          changes.slice(0, 3).map(row => [row.path, row.line]).sort(),
                        ]),
                        // Give the faulting file room in the preview without changing retry accounting.
                        rejectedChanges: changes
                          .toSorted((a, b) => Number(!!b.parserContext) - Number(!!a.parserContext))
                          .slice(0, 3),
                      }),
                    }
                    // Repeated outcomes share a history slot. Different losses can have identical assertion text.
                    const same = observations.findIndex(item =>
                      item.command === observation.command && item.failure === observation.failure &&
                      item.rejectionFact === observation.rejectionFact && hash(item.sites ?? []) === hash(observation.sites ?? []),
                    )
                    if (same >= 0) observations.splice(same, 1)
                    observations.push(observation)
                    if (observations.length > 4) observations.shift()
                    for (const issue of observation.clearedRuntime ?? [])
                      cleared.add(JSON.stringify([check.command, issue]))
                    if (regression && latestCheck) {
                      for (const row of checkReceipts.slice(firstCheck)) row.rejected = true
                      if (statement) {
                        const pageFailure = browserParserFailure(proposedCheck.contract?.page)?.detail
                        rejectedStatement = statementRejection(statement, currentCandidate, value, [pageFailure, observation.failure].filter(Boolean).join("\n"))
                      }
                      await event("retained-progress", {
                        branch: branch.name,
                        retained: latestCheck.snapshot,
                        rejected: proposedHash, checkpoint, receipt, command: check.command,
                        reason: regression,
                        outputPath: check.outputPath,
                      })
                      throw new Error(
                        "The proposed edit lost checked progress: " +
                          regression +
                          ". The previous candidate is retained. Correct its failing check with a different edit. Rejected proposal: " +
                          observation.failure,
                      )
                    }
                    edits = proposedEdits
                    checkedBy = selected
                    latestCheck = {
                      ...proposedCheck,
                      previousApplicationCheck: previousApplicationCheck(latestCheck, proposedCheck, branch.files),
                    }
                    rejectedEdit = undefined
                    rejectedStatement = undefined
                    const finding = check.contract && JSON.stringify([check.command, check.contract.failure])
                    if (finding) {
                      // Let the author see a concrete failure from its first draft before escalating.
                      if (!manual && policy.retry && index === 0 && !draft && attempts[1] !== selected && attempts.length < 4)
                        attempts.splice(1, 0, selected)
                      // Preserve a final repair opportunity when a candidate has
                      // advanced to a different concrete public-check failure.
                      if (
                        !manual && policy.retry &&
                        index === attempts.length - 1 &&
                        attempts.length < 4 &&
                        findings.size > 0 &&
                        !findings.has(finding)
                      )
                        attempts.push(selected)
                      findings.add(finding)
                    }
                    throw new Error(check.diagnostic || "Branch verification failed")
                  }
                }
                const recordReviews = publicRecordReviews(updated, branch.files, branch.context, branch.request)
                if (recordReviews.length) {
                  const decisions: (string | undefined)[] = []
                  // An ordered item stays on its repair tier through review.
                  const reviewer = item ? selected : model
                  const reviewerEntry = extra.workerCatalog![reviewer]
                  if (!permitted.includes(reviewer) || !reviewerEntry)
                    throw new WorkerAuthorityFailure("Contract reviewer outside branch model policy.")
                  const reviewOptions = {
                    ...modelRequest,
                    model: reviewerEntry.id,
                    contextWindow: reviewerEntry.context,
                    think: workerThink(extra, reviewer, policy.think),
                    beforeRequest: (body: string, purpose: string) =>
                      modelRequest.beforeRequest(body, purpose, reviewer),
                    onReceipt: (row: Record<string, unknown>) => {
                      void event("model-receipt", { branch: branch.name, model: reviewer, ...row })
                    },
                  }
                  await event("public-record-reviewer", {
                    branch: branch.name,
                    model: reviewer,
                    implementationModel: selected,
                    reason: item ? "current item tier reviews the public contract" : "authorized starting tier reviews the public contract",
                  })
                  for (const review of recordReviews) {
                    const choice = await reviewedRecordChoice(review, policy.retry && !manual, async (previous) => {
                      abort.throwIfAborted()
                      const verdict = await engine.reviewPublicRecord({ ...reviewOptions, review, previous })
                      await event("public-record-decision", {
                        branch: branch.name,
                        model: reviewer,
                        source: review.snapshot,
                        file: review.file,
                        kind: review.kind,
                        before: review.before,
                        ...(previous && { previous }),
                        ...verdict,
                      })
                      return verdict.replacement
                    })
                    decisions.push(choice)
                  }
                  const changes = applyRecordReviews(updated, recordReviews, decisions)
                  if (Object.keys(changes).length) {
                    const previewFiles = { ...updated, ...changes }
                    const verdicts = []
                    const firstReviewCheck = checkReceipts.length
                    for (const command of commands) {
                      abort.throwIfAborted()
                      try {
                        await verifyAuthority("dispatch")
                      } catch (cause) {
                        throw new WorkerAuthorityFailure(String(cause), { cause })
                      }
                      const checked = await checkCandidate(
                        previewFiles,
                        command,
                        ctx,
                        abort,
                        inputs,
                        engine.observeFailedTest,
                        branch.files,
                      )
                      verdicts.push({
                        receipt: recordCheck(checked, hash(previewFiles)),
                        command: checked.command,
                        passed: checked.passed,
                        applicationExceptions: checked.applicationExceptions,
                        outputPath: checked.outputPath,
                      })
                      if (!checked.passed || checked.applicationExceptions.length) break
                    }
                    const verified =
                      verdicts.length === commands.length &&
                      verdicts.every((v) => v.passed && !v.applicationExceptions.length)
                    await event("public-record-check", {
                      branch: branch.name,
                      candidate: hash(previewFiles),
                      verified,
                      verdicts,
                    })
                    if (!verified) for (const row of checkReceipts.slice(firstReviewCheck)) row.rejected = true
                    if (verified) {
                      Object.assign(updated, changes)
                      Object.assign(proposedEdits, changes)
                    }
                  }
                }
                edits = proposedEdits
                await event("branch-verified", {
                  branch: branch.name,
                  model: selected,
                  files: Object.keys(edits),
                  candidate: hash(updated),
                  editSet: hash(edits),
                })
                return { branch: branch.name, model: selected, files: edits, source, checkReceipts }
              } catch (error) {
                abort.throwIfAborted()
                if (error instanceof WorkerAuthorityFailure || isPermissionRefusal(error)) throw error
                diagnosticReceipt = attemptReceipt
                diagnosticCandidate = attemptCandidate
                diagnostic = String(error).slice(-2400)
                if (error instanceof engine.RejectedAnchor && error instanceof Error && "rejectedEdit" in error) {
                  ambiguous = { candidate: attemptCandidate, edit: error.rejectedEdit }
                  rejectedEdit = error.rejectedEdit
                  rejectedDraftAnchor = !!manual
                }
                await event("attempt-failed", {
                  checkpoint, candidate: attemptCandidate, receipt: attemptReceipt,
                  branch: branch.name,
                  model: selected,
                  attempt: index + 1,
                  diagnostic,
                  rejectedEdit,
                })
              }
            }
            let draftPath: string | undefined
            if (latestCheck && checkedBy && Object.keys(edits).length) {
              const draft = {
                branch: branch.name,
                model: finalModel,
                checkedBy,
                files: edits,
                source,
                latestCheck,
                diagnostic,
                diagnosticCandidate,
                diagnosticReceipt,
                checkReceipts,
                rejectedEdit,
                rejectedStatement,
                observations,
                diagnoses,
                shownRejections: [...shownRejections],
                triedWholeFile,
                triedStatement,
                lastStatementScope,
                widenedSnapshots: [...widenedSnapshots],
                triedTextValues: [...triedTextValues],
                acceptance,
                cleared: [...cleared],
              }
              drafts.push(draft)
              const artifact = await createOutput(session)
              await using handle = artifact.handle
              await handle.writeFile(JSON.stringify({ status: "unverified", checkpoint, ...draft }, null, 2))
              draftPath = artifact.file
              await event("retained-draft", {
                branch: branch.name,
                checkpoint,
                candidate: latestCheck.snapshot,
                draftPath,
              })
            }
            if (latestCheck) {
              await verifyAuthority("report")
              abort.throwIfAborted()
              const canRead = (name: string) => {
                if (!Object.hasOwn(original, name)) return false
                for (let target = path.join(root, name); target !== root; target = path.dirname(target))
                  if (!auth.read(target)) return false
                return true
              }
              if (!Object.keys(original).every(canRead))
                throw new Error("Worker read authority changed before reporting private verification")
              const rejected = observations.findLast((row) => row.historicalCheck)?.historicalCheck
              diagnostic = [
                ...(rejectedDraftAnchor && manual ? [
                  `The parent edit to ${JSON.stringify(manual.file)} failed before verification. Its oldString must match one unique span of the checked private source.`,
                ] : []),
                describePrivateCheck("retained", latestCheck, canRead),
                ...(rejected && rejected.snapshot !== latestCheck.snapshot
                  ? [describePrivateCheck("rejected", rejected, canRead)]
                  : []),
                "The checked source is private. Its revision and page action appear above.",
              ].join("\n")
            }
            const retainedCheck = latestCheck && checkReceipts.find(row => row.receipt === latestCheck.receipt &&
              row.candidate === latestCheck.snapshot && !row.passed && !row.rejected)
            failures.push({ branch: branch.name, model: finalModel, diagnostic, command: latestCheck?.command, draftPath,
              ...(draftPath && retainedCheck && latestCheck?.excerpt && {
                checkedFailure: { candidate: retainedCheck.candidate, receipt: retainedCheck.receipt, excerpt: latestCheck.excerpt },
              }),
              ...(rejectedDraftAnchor && { rejectedDraftAnchor }) })
            return undefined
          }),
        { concurrency: 2 },
      )
      const verified = results.filter(r => r !== undefined)
      const history = prior?.checkpoint === checkpoint ? prior : undefined
      const previousMarks = new Set(history?.milestones)
      const outcomes = history?.integrationOutcomes ?? []
      const marks = new Set(previousMarks)
      for (const done of verified) marks.add(JSON.stringify([done.branch, "verified"]))
      for (const saved of drafts) {
        const name = saved.branch
        const check = saved.latestCheck.command
        // Runtime clearances are comparable at the same fixed public check site.
        for (const observation of saved.observations ?? []) {
          if (observation.remainingRuntime === undefined) continue
          for (const site of observation.sites ?? [])
            if (Object.hasOwn(inputs, site.file) && !writes.has(site.file))
              marks.add(JSON.stringify([name, observation.command, "cleared runtime error", site.file, site.line, observation.remainingRuntime]))
        }
        const progress = saved.latestCheck.contract?.progress
        if (progress && Object.hasOwn(inputs, progress.file) && !writes.has(progress.file))
          for (const step of progress.steps)
            marks.add(JSON.stringify([name, check, progress.file, progress.scope, step.id]))
        const contract = plan.contracts?.[name]?.join(" ")
        if (contract && check !== contract) marks.add(JSON.stringify([name, "passed command", contract]))
        const last = prior?.drafts?.find((d) => d.branch === name && d.source === saved.source)?.latestCheck
        if (last && history)
          for (const test of recoveredRunnerTests(last, saved.latestCheck))
            marks.add(JSON.stringify([name, check, "public test", test.line, test.column]))
        if (
          last?.command === check &&
          (last.contract?.parser || last.contract?.endOfInput || browserParserFailure(last.contract?.page)) &&
          saved.latestCheck.contract &&
          !(
            saved.latestCheck.contract.parser ||
            saved.latestCheck.contract.endOfInput ||
            browserParserFailure(saved.latestCheck.contract.page)
          )
        )
          marks.add(JSON.stringify([name, check, "reached runtime"]))
      }
      const round = history ? (history.round ?? 0) + 1 : 0
      const newlyPassed = [...marks].filter((mark) => !previousMarks.has(mark))
      const continuation = { checkpoint, inputs: identities, round, milestones: [...marks], integrationOutcomes: outcomes, accessKey, parentEdits }
      const mayResume = (!resume && !privateDraft) || newlyPassed.length > 0
      yield* Effect.promise(() => event("continuation-evidence", { checkpoint, round, newlyPassed, mayResume }))
      const metadata = {
        receipt: file.file,
        checkpoint,
        directory: root,
        editableFiles: [...writes],
        commands: [...new Set(Object.values(plan.checks).map((command) => command.join(" ")))],
        workers: verified.map(({ branch, model, files }) => ({ branch, model, files: Object.keys(files) })),
        resumable: mayResume && drafts.length > 0,
      }
      if (verified.length !== branches.length) {
        const resumable = mayResume && !!(verified.length || drafts.length)
        // Share the checked source inline when it fits a portion of the parent context.
        // Any remaining code units are available through the same revision-bound page action.
        const parentContext = extra.model?.limit?.context ?? extra.workerCatalog?.[policy.parent]?.context ?? 0
        const fileCount = drafts.reduce((count, draft) => count + Object.keys(draft.files).length, 0)
        const previewUnits = Math.max(1, Math.floor(parentContext / Math.max(1, fileCount)))
        const output = [
          privateBatchStatus(metadata),
          ...drafts.flatMap(draft => Object.keys(draft.files).map(name => {
            const read = { action: "verify_parallel", privateDraft: {
              branch: draft.branch, file: name, checkpoint, candidate: draft.latestCheck.snapshot, offset: 0 } }
            const page = draftPage(draft.files[name], 0, previewUnits)
            return "Checked private file: " + JSON.stringify({ read, ...page, command: draft.latestCheck.command,
              passedSubtests: testNames(draft.latestCheck.diagnostic, true),
              completedPublicSteps: draft.latestCheck.contract?.progress?.steps.length })
          })),
          ...(drafts.length ? ["Read a checked private source page with the indicated background_process call. To test a parent-authored correction privately, replace offset with edits containing exact oldString/newString pairs. Each branch and the combined project must pass before publication."] : []),
          ...failures.map(
            (failure) =>
              `${failure.branch} (${failure.model}): ${failure.diagnostic}` +
              (failure.draftPath ? "\nUnmerged candidate and failed check: " + failure.draftPath : ""),
          ),
          resumable
            ? "Use verify_parallel with resumeParallel=true to revalidate passing branches and continue private failed candidates at this checkpoint."
            : drafts.length ? "Automatic worker retries ended. Compare the parent public baseline with the checked private source to choose the repair target."
              : "Inspect the declared project files with a paged read and use a permitted scoped edit where needed. Then run the project checks.",
          `Full worker evidence: ${file.file}`,
        ].join("\n")
        const status = "branch-failed" as const
        if (privateDraft) retireOtherDrafts()
        retained.set(key, {
          time: Date.now(),
          receipts: verified,
          drafts,
          ...continuation,
          failure: turn ? { turn, checkpoint, receipt: file.file, resumable, output, status } : undefined,
        })
        return {
          title: "Worker verification failed",
          output,
          metadata: { parallel: { ...metadata, status, failures, resumable } },
        }
      }
      const outputs = Object.assign(Object.create(null), ...verified.map((r) => r.files)) as Output
      for (const name of Object.keys(outputs)) if (outputs[name] === inputs[name].content) delete outputs[name]
      const combined = { ...Object.fromEntries(names.map((name) => [name, inputs[name].content])), ...outputs }
      for (const [name, command] of Object.entries(integration)) {
        const check = yield* runWorker((signal) =>
          checkCandidate(
            combined,
            command,
            ctx,
            AbortSignal.any([signal, ctx.abort]),
            inputs,
            engine.observeFailedTest,
            [...writes],
          ),
        )
        yield* Effect.promise(() => event("integration-check", { name, ...check }))
        if (!check.passed) {
          const status = "integration-failed" as const
          const output = `${check.diagnostic}\nComplete evidence: ${file.file}`
          const owners: Record<string, OwnerFailure> = Object.create(null)
          for (const { branch } of branches) {
            const issue = ownedIntegrationFailure(check.contract, branch.files, combined)
            if (!issue) continue
            owners[branch.name] = issue
          }
          const targeted = Object.keys(owners).length > 0
          const signature = JSON.stringify([
            name,
            Object.entries(owners).map(([branch, facts]) => [
              branch,
              [...new Set(facts.sites.map((s) => JSON.stringify([s.file, s.kind, s.code, s.operation])))].sort(),
              [...new Set(facts.responses?.map((r) => r.status).filter(status => status >= 100 && status <= 599))].sort(),
            ]),
          ])
          const resumable = mayResume || (targeted && !outcomes.includes(signature))
          if (privateDraft) retireOtherDrafts()
          retained.set(key, {
            time: Date.now(),
            receipts: verified,
            integrationFailed: true,
            ...continuation,
            ...(targeted && { integrationOwners: owners }),
            integrationOutcomes: [...new Set([...outcomes, signature])],
            failure: turn ? { turn, checkpoint, receipt: file.file, resumable, output, status } : undefined,
          })
          return {
            title: "Worker integration failed",
            output,
            metadata: { parallel: { ...metadata, status, resumable } },
          }
        }
      }
      ctx.abort.throwIfAborted()
      yield* Effect.promise(() => verifyAuthority("publish"))
      if (hash(policy) !== hash(routing(extra))) throw new Error("Worker model policy changed before merge")
      ctx.abort.throwIfAborted()
      yield* Effect.promise(() => applyCheckpoint(root, binding.handle.fd, inputs, outputs, false, ctx.abort)).pipe(
        Effect.uninterruptible,
      )
      retireOtherDrafts()
      retained.delete(key)
      yield* Effect.promise(() =>
        event("merged", { session, checkpoint, files: Object.keys(outputs), candidate: hash(outputs) }),
      )
      const published = yield* Effect.tryPromise(async () => {
        ctx.abort.throwIfAborted()
        await verifyAuthority("report")
        const live = await authorizeReads(root, worktree, auth, [...names, ...Object.keys(pinInputs ?? {})], writes, immutable)
        if (inputs["sovereign.verify.json"])
          live["sovereign.verify.json"] = await captureFile(root, "sovereign.verify.json", false)
        for (const name of Object.keys(inputs)) {
          const expected = Object.hasOwn(outputs, name) ? outputs[name] : inputs[name].content
          if (live[name].content !== expected)
            throw new Error("Published source changed before final verification: " + name)
        }
        const fingerprint = hash(
          Object.fromEntries(Object.entries(live).map(([name, { file, parent }]) => [name, { file, parent }])),
        )
        const liveFiles = Object.fromEntries(names.map((name) => [name, live[name].content]))
        const observations: { command: string; issue: WriteObservation }[] = []
        for (const [name, command] of Object.entries(integration)) {
          ctx.abort.throwIfAborted()
          await verifyAuthority("report")
          await applyCheckpoint(root, binding.handle.fd, live, {}, true, ctx.abort)
          const checked = await checkCandidate(liveFiles, command, ctx, ctx.abort, live, engine.observeFailedTest, [
            ...writes,
          ])
          await event("published-check", { name, checkpoint: fingerprint, ...checked })
          for (const issue of checked.applicationExceptions) observations.push({ command: checked.command, issue })
          if (!checked.passed) throw new Error("Published " + name + " check failed. " + checked.diagnostic)
        }
        await verifyAuthority("report")
        await applyCheckpoint(root, binding.handle.fd, live, {}, true, ctx.abort)
        await event("published-verified", {
          checkpoint: fingerprint,
          files: Object.keys(outputs),
          applicationExceptions: observations,
        })
        return { fingerprint, observations, live }
      }).pipe(Effect.result)
      if (published._tag === "Failure")
        return {
          title: "Worker changes merged; final verification incomplete",
          output:
            "Merged " + Object.keys(outputs).join(", ") + ". " + String(published.failure) + ". Evidence: " + file.file,
          metadata: { parallel: { ...metadata, status: "merged-unverified", resumable: false } },
        }
      yield* Effect.logInfo("sovereign worker checkpoint verified", {
        "session.id": session,
        checkpoint: published.success.fingerprint,
        source: "published worker verification",
        applicationExceptions: published.success.observations.length,
      })
      if (!proposal && turn && ctx.callID && !published.success.observations.length) {
        const verified = published.success
        extra.onWorkerPublication?.({
          user: turn,
          call: ctx.callID,
          checkpoint: verified.fingerprint,
          report:
            "Verified the published worker changes in " +
            (Object.keys(outputs).join(", ") || "the declared workspace") +
            ". Passing checks: " +
            Object.values(plan.checks)
              .map((args) => args.join(" "))
              .join(", ") +
            ". Evidence: " +
            file.file,
          current: async (signal) => {
            await verifyAuthority("report")
            await using d = await directory(root)
            await applyCheckpoint(root, d.handle.fd, verified.live, {}, true, signal)
          },
        })
      }
      return {
        title: "Worker changes verified and merged",
        output: [
          `Merged ${Object.keys(outputs).join(", ")}. Evidence: ${file.file}`,
          ...published.success.observations.map(
            ({ command, issue }) =>
              `${command} passed and logged ${issue.occurrences} ${issue.code} ${issue.operation} error(s) at ${issue.site.file}:${issue.site.line}.`,
          ),
        ].join("\n"),
        metadata: {
          parallel: {
            ...metadata,
            status: "passed",
            publishedFiles: Object.keys(outputs),
            publishedCheckpoint: published.success.fingerprint,
            applicationExceptions: published.success.observations,
          },
        },
      }
    }),
  )
}
