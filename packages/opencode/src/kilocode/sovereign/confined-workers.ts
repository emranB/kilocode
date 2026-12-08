import { createHash } from "node:crypto"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { Cause, Effect, Schema } from "effect"
import { assertNetwork, assertWrite, current } from "@kilocode/sandbox"
import { handoffOrder } from "@opencode-ai/core/util/sovereign-routing"
import { InstanceState } from "@/effect/instance-state"
import { scopedEditAllowed } from "@/kilocode/session/mode-continuity"
import { ConfigProtection } from "@/kilocode/permission/config-paths"
import { blockedInput } from "./immutable-inputs"
import { browserParserFailure } from "./check-contract"
import { applyPrivateStatement, contextRepair, privateStatement, type RejectedStatement } from "./private-statement"
import { ownedIntegrationFailure } from "./integration-observation"
import { equivalentOperationGroup, operationSelection } from "./operation-selection"
import { publicRecordReviews, applyRecordReviews } from "./public-record"
import { applicationWriteExceptions, privateWriterAlternative, type WriteObservation } from "./application-observations"
import type { Tool } from "@/tool/tool"
import { directory, type Authority } from "./filesystem"
import { createOutput, outputPath } from "./output"
import { run, type CheckObserver } from "./process"
import { applyCheckpoint, candidate, captureFile, type Checkpoint } from "./worker-checkpoint"
import { readModelRouting, thinkModeEnabled } from "./routing"
import { type Worker, WorkerPlan, validateWorkerPlan, workerModel } from "./worker-scope"

type Extra = {
  parentSessionID?: string
  model?: { id: string; providerID: string; api?: { url?: string }; limit?: { context: number } }
  sovereignOllama?: { baseURL?: string; apiKey?: string }
  workerCatalog?: Record<string, { id: string; context: number }>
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
type Receipt = { branch: string; model: string; files: Output; source: string }
type FailedCheck = {
  snapshot: string
  command: string
  diagnostic: string
  outputPath?: string
  contract?: Awaited<ReturnType<typeof checkCandidate>>["contract"]
}
type ActionPreview = {
  candidate: string
  command: string
  exit: number | null
  outputPath?: string
  diagnostic: string
}
type CheckObservation = {
  candidate: string
  command: string
  failure: string
  sites?: { file: string; line: number; text: string }[]
  passedRequirements: string[]
  regression?: string
  historicalCheck?: FailedCheck
  clearedRuntime?: string[]
}
type Draft = Receipt & {
  latestCheck: FailedCheck
  diagnostic: string
  rejectedEdit?: unknown
  rejectedStatement?: RejectedStatement
  preview?: ActionPreview
  observations?: CheckObservation[]
  diagnoses?: Record<string, unknown>
  triedIndependent?: boolean
  triedStatement?: boolean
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
type OwnerFailure = NonNullable<ReturnType<typeof ownedIntegrationFailure>> & {
  verifiedOperation?: NonNullable<ReturnType<typeof operationSelection>> & {
    file: string
    checks: number
    candidate: string
  }
}
export type WorkerPublication = {
  user: string
  call: string
  checkpoint: string
  report: string
  current: (signal: AbortSignal) => Promise<void>
}
const retained = new Map<
  string,
  {
    time: number
    receipts: Receipt[]
    drafts?: Draft[]
    integrationFailed?: boolean
    integrationOwners?: Record<string, OwnerFailure>
    integrationOutcomes?: string[]
    failure?: BatchFailure
    checkpoint?: string
    round?: number
    milestones?: string[]
  }
>()
const activeSessions = new Map<string, PromiseWithResolvers<void>>()
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex")
class WorkerAuthorityFailure extends Error {}

function testNames(diagnostic: string, passing: boolean) {
  const prefix = passing ? "ok " : "not ok "
  return diagnostic
    .split(/\r?\n/)
    .filter((line) => line.startsWith(prefix))
    .map((line) => /^(?:not )?ok \d+ - (.{1,140})$/.exec(line)?.[1])
    .filter((name): name is string => name !== undefined && !/\s#\s*(?:skip|todo)\b/i.test(name))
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

function lostCheckProgress(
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
  if (commands[after].includes("--test")) {
    const passed = testNames(previous.diagnostic, true)
    const failed = testNames(next.diagnostic, false)
    const ambiguous = new Set([...testNames(previous.diagnostic, false), ...testNames(next.diagnostic, true)])
    const lost = failed.find(
      (name) =>
        !ambiguous.has(name) &&
        passed.indexOf(name) >= 0 &&
        passed.indexOf(name) === passed.lastIndexOf(name) &&
        failed.indexOf(name) === failed.lastIndexOf(name),
    )
    if (lost) return "a previously passing public subtest now fails: " + lost
  }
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
  const parserFailure = (check: FailedCheck) => Boolean(check.contract?.parser || check.contract?.endOfInput)
  if (
    parserFailure(next) &&
    !parserFailure(previous) &&
    next.contract.sites.some((site) => writable.includes(site.file))
  )
    return "a runnable candidate was replaced by a source parser failure"
}

function advancedCheck(
  previous: FailedCheck,
  next: FailedCheck,
  commands: readonly (readonly string[])[],
  writable: readonly string[],
) {
  const order = commands.map((args) => args.join(" "))
  if (previous.command !== next.command) return order.indexOf(next.command) > order.indexOf(previous.command)
  if (publicAdvance(previous, next, writable) > 0) return true
  if (clearedRuntime(previous, next, writable).length) return true
  const before = new Set(testNames(previous.diagnostic, true))
  const after = new Set(testNames(next.diagnostic, true))
  return after.size > before.size && [...before].every((name) => after.has(name))
}

function independentEvidence(check: FailedCheck, editable: readonly string[], observations: CheckObservation[]) {
  if (!check.contract) return
  const publicSite = (site: { file: string }) => !editable.includes(site.file)
  return {
    checkedCandidate: check.snapshot,
    contradiction: {
      ...check.contract,
      producer: undefined,
      runtime: check.contract.runtime?.map((row) => ({ failure: row.failure })),
      sites: check.contract.sites.filter(publicSite),
      setup: check.contract.setup?.filter(publicSite),
    },
    passedRequirements: testNames(check.diagnostic, true),
    observedChecks: observations.slice(-4).map(({ command, failure, sites, passedRequirements }) => ({
      command,
      failure,
      sites: sites?.filter(publicSite),
      passedRequirements,
    })),
  }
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
  if (!allowed(path.join(root, "sovereign.verify.json"))) return
  const config = await captureFile(root, "sovereign.verify.json", true)
  if (config.content === null) return
  const plan = Schema.decodeUnknownSync(WorkerPlan)(JSON.parse(config.content).parallel)
  validateWorkerPlan(plan)
  return plan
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
  return {
    passed: result.exit === 0,
    command: command.join(" "),
    exit: result.exit,
    outputPath: result.outputPath,
    outputBytes: result.byteLength,
    diagnostic: result.output.slice(0, 2400),
    applicationExceptions: applicationWriteExceptions(result.output, files, writable),
    contract: result.contract,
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
      const source = proposal ?? (yield* Effect.promise(() => declaredWorkers(root, auth.read)))
      yield* Effect.promise(() => verifyAuthority("dispatch"))
      if (!source) throw new Error("Supply a worker plan or a readable sovereign.verify.json")
      const overrides = new Map(preferences?.map((pref) => [pref.name, pref]))
      if (
        overrides.size !== (preferences?.length ?? 0) ||
        [...overrides.keys()].some((name) => !source.branches.some((b) => b.name === name))
      )
        throw new Error("Unknown or repeated worker model preference")
      const plan = { ...source, branches: source.branches.map((b) => ({ ...b, ...overrides.get(b.name) })) }
      validateWorkerPlan(plan)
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
      if (!proposal) {
        const declaration = yield* Effect.promise(() => captureFile(root, "sovereign.verify.json", false))
        const declared = Schema.decodeUnknownSync(WorkerPlan)(JSON.parse(declaration.content!).parallel)
        if (hash(declared) !== hash(source)) throw new Error("Worker plan changed during capture")
        inputs["sovereign.verify.json"] = declaration
      }
      const binding = yield* Effect.acquireRelease(
        Effect.promise(() => directory(root)),
        (d) => Effect.promise(() => d.handle.close()),
      )
      const checkpoint = hash(
        Object.fromEntries(Object.entries(inputs).map(([name, { file, parent }]) => [name, { file, parent }])),
      )
      const rootIdentity = yield* Effect.promise(() => binding.handle.stat({ bigint: true }))
      const key = hash([
        ctx.sessionID,
        root,
        rootIdentity.dev.toString(),
        rootIdentity.ino.toString(),
        plan,
        policy,
        inputs["sovereign.verify.json"]?.file,
      ])
      for (const [id, saved] of retained) if (Date.now() - saved.time > 1800000) retained.delete(id)
      const turn = ctx.messages.findLast((message) => message.info.role === "user")?.info.id
      const priorFailure = retained.get(key)?.failure
      if (
        turn &&
        priorFailure?.turn === turn &&
        priorFailure.checkpoint === checkpoint &&
        (!resume || !priorFailure.resumable)
      ) {
        yield* Effect.promise(() => event("unchanged-batch", { checkpoint, priorReceipt: priorFailure.receipt }))
        return {
          title: "Previous worker result at the current checkpoint",
          output: priorFailure.output,
          metadata: {
            parallel: {
              status: priorFailure.status,
              receipt: priorFailure.receipt,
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
      yield* Effect.promise(() => event("plan", { checkpoint, scopes, policy, concurrency: 2, recursion: false }))
      yield* ctx.ask({
        permission: "background_process",
        patterns: ["verify_parallel"],
        always: [],
        metadata: {
          action: "verify_parallel",
          resume,
          workdir: root,
          scopes,
          checks: plan.checks,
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
      const prior = resume ? retained.get(key) : undefined
      if (resume && !prior) throw new Error("No retained worker evidence matches this session, root and policy")
      const failures: { branch: string; model: string; diagnostic: string; draftPath?: string }[] = []
      const drafts: Draft[] = []
      const results = yield* Effect.forEach(
        branches,
        ({ branch, model, reason }) =>
          runWorker(async (signal) => {
            const abort = AbortSignal.any([signal, ctx.abort])
            const original = Object.fromEntries(
              [...branch.files, ...branch.context].map((name) => [name, inputs[name].content]),
            )
            const source = hash(Object.keys(original).map((name) => [name, inputs[name].file, inputs[name].parent]))
            const previous = prior?.receipts.find(
              (receipt) => receipt.branch === branch.name && receipt.source === source,
            )
            const integrationIssue = prior?.integrationOwners?.[branch.name]
            const draft = prior?.drafts?.find((saved) => saved.branch === branch.name && saved.source === source)
            const commands = [plan.contracts?.[branch.name], plan.plans[branch.name]].filter((c) => c !== undefined)
            if (previous && (!prior?.integrationFailed || (prior.integrationOwners && !integrationIssue))) {
              let valid = true
              for (const command of commands) {
                const check = await checkCandidate(
                  { ...original, ...previous.files },
                  command,
                  ctx,
                  abort,
                  inputs,
                  engine.observeFailedTest,
                  branch.files,
                )
                await event("retained-check", { branch: branch.name, checkpoint, ...check })
                if (!check.passed) {
                  valid = false
                  break
                }
              }
              if (valid) {
                await event("reused", { branch: branch.name, model: previous.model, checkpoint, source })
                return previous
              }
            }
            const permitted = policy.retry ? policy.allowed.slice(policy.allowed.indexOf(model)) : [model]
            const lastModel = draft?.model ?? (integrationIssue ? previous?.model : undefined)
            const route =
              lastModel && permitted.includes(lastModel) ? permitted.slice(permitted.indexOf(lastModel)) : permitted
            const attempts = [...route, route.at(-1)!].slice(0, 4)
            const findings = new Set<string>()
            let diagnostic = prior?.integrationFailed
              ? "The combined changes failed integration. Review your scoped implementation against its public contract."
              : (draft?.diagnostic ?? "")
            let edits: Output = previous?.files ?? draft?.files ?? Object.create(null)
            let latestCheck = draft?.latestCheck
            let rejectedEdit = draft?.rejectedEdit
            let rejectedStatement = draft?.rejectedStatement
            let preview = draft?.preview
            const observations = [...(draft?.observations ?? [])]
            const cleared = new Set(draft?.cleared ?? [])
            const diagnoses = { ...draft?.diagnoses }
            const acceptance = { ...draft?.acceptance }
            let triedIndependent = draft?.triedIndependent ?? false
            let triedStatement = draft?.triedStatement ?? false
            if (draft)
              await event("resumed-draft", {
                branch: branch.name,
                model: route[0],
                checkpoint,
                source,
                candidate: latestCheck?.snapshot,
              })
            for (const [index, selected] of attempts.entries()) {
              abort.throwIfAborted()
              if (hash(policy) !== hash(routing(extra))) throw new Error("Worker model policy changed")
              const think = workerThink(extra, selected, policy.think)
              await event("worker-request", {
                branch: branch.name,
                model: selected,
                reason: index ? "previous attempt failed" : draft ? "resume private checked candidate" : reason,
                attempt: index + 1,
                think,
                checkpoint,
              })
              try {
                await Effect.runPromiseWith(runtime)(network)
                const independent =
                  draft &&
                  !triedIndependent &&
                  index === attempts.length - 1 &&
                  latestCheck?.contract &&
                  !advancedCheck(draft.latestCheck, latestCheck, commands, branch.files) &&
                  (triedStatement || Object.values(diagnoses).some(Boolean)) &&
                  !latestCheck.contract.parser &&
                  !latestCheck.contract.endOfInput &&
                  !browserParserFailure(latestCheck.contract.page)
                    ? independentEvidence(latestCheck, branch.files, observations)
                    : undefined
                if (independent) triedIndependent = true
                const files = independent ? original : { ...original, ...edits }
                const currentCandidate = hash(files)
                const repair = !independent && latestCheck?.snapshot === currentCandidate
                const recovery = repair
                  ? {
                      currentCandidate,
                      latestCheck,
                      rejectedEdit,
                      focusPublicCheck: true,
                      passedRequirements: observations.findLast((item) => item.candidate === currentCandidate)
                        ?.passedRequirements,
                      previousChecks: observations
                        .filter((item) => item.candidate !== currentCandidate)
                        .map(({ historicalCheck, ...observation }) => observation),
                    }
                  : undefined
                const parserLine = engine.checkedRepairTarget(recovery, files, branch.files)
                const statement =
                  repair && latestCheck?.contract
                    ? privateStatement(files, branch.files, latestCheck.contract)
                    : undefined
                const previousStatement =
                  statement &&
                  rejectedStatement?.snapshot === currentCandidate &&
                  rejectedStatement.file === statement.file &&
                  rejectedStatement.start === statement.start &&
                  rejectedStatement.end === statement.end
                    ? rejectedStatement
                    : undefined
                const contextual =
                  statement && previousStatement && !previousStatement.triedContext
                    ? contextRepair(statement, files, previousStatement, currentCandidate)
                    : undefined
                if (statement && previousStatement && contextual) {
                  abort.throwIfAborted()
                  try {
                    await verifyAuthority("dispatch")
                  } catch (cause) {
                    throw new WorkerAuthorityFailure(String(cause), { cause })
                  }
                  previousStatement.triedContext = true
                  statement.refactor = contextual
                  await event("private-context-candidate", {
                    branch: branch.name,
                    source: currentCandidate,
                    file: statement.file,
                    from: statement.from,
                    to: statement.to,
                    modelProposal: hash(previousStatement.body),
                    replacement: hash(contextual.after),
                  })
                }
                if (statement) triedStatement = true
                let actionCheck: ActionPreview | undefined
                if (statement?.refactor?.callback) {
                  const approved = commands.find((args) => args.join(" ") === latestCheck?.command)
                  if (!approved) throw new Error("The code action has no approved private check.")
                  const alternative = applyPrivateStatement(statement, files, { codeAction: statement.refactor.id })
                  const alternateFiles = {
                    ...files,
                    ...Object.fromEntries(alternative.map((r) => [r.path, r.content])),
                  }
                  const id = hash(alternateFiles)
                  if (preview?.candidate !== id || preview.command !== approved.join(" ")) {
                    abort.throwIfAborted()
                    try {
                      await verifyAuthority("dispatch")
                    } catch (cause) {
                      throw new WorkerAuthorityFailure(String(cause), { cause })
                    }
                    const verdict = await checkCandidate(
                      alternateFiles,
                      approved,
                      ctx,
                      abort,
                      inputs,
                      engine.observeFailedTest,
                      branch.files,
                    )
                    preview = {
                      candidate: id,
                      command: verdict.command,
                      exit: verdict.exit,
                      outputPath: verdict.outputPath,
                      diagnostic: verdict.contract?.failure ?? verdict.diagnostic.slice(-650),
                    }
                    await event("private-action-preview", {
                      branch: branch.name,
                      action: statement.refactor.id,
                      ...preview,
                    })
                  }
                  actionCheck = preview
                }
                const modelRequest = {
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
                  acceptance,
                  independent,
                  statement,
                  previousStatement,
                  actionCheck,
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
                    } catch (cause) {
                      throw new WorkerAuthorityFailure(String(cause), { cause })
                    }
                    const request = await createOutput(session)
                    await using handle = request.handle
                    await handle.writeFile(body)
                    await event("provider-request", {
                      branch: branch.name,
                      model: wireModel,
                      attempt: index + 1,
                      purpose,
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
                let reviewedOperation
                const option = modelRequest.integrationIssue?.verifiedOperation
                if (option && index === 0 && files[option.file]?.split(option.before).length === 2) {
                  const choice = await engine.reviewVerifiedAlternative(
                    modelRequest,
                    {
                      request: branch.request,
                      nativeFailure: integrationIssue?.sites.map(({ file, line, code, meaning }) => ({
                        file,
                        line,
                        code,
                        meaning,
                      })),
                      checkedScope: {
                        file: option.file,
                        receiverMethod: option.method,
                        original: option.before,
                        proposed: option.after,
                      },
                      possibleExecutionPaths: option.paths,
                      original: "Combined project verification failed.",
                      preview: { passedRegisteredChecks: option.checks, applicationWriteExceptions: 0 },
                    },
                    "integration-operation-review",
                  )
                  await event("integration-operation-decision", {
                    branch: branch.name,
                    model: selected,
                    candidate: option.candidate,
                    selected: choice?.keepCandidate === true,
                    reason: choice?.reason,
                  })
                  if (choice?.keepCandidate === true)
                    reviewedOperation = {
                      files: [{ path: option.file, edits: [{ oldString: option.before, newString: option.after }] }],
                    }
                }
                const value =
                  reviewedOperation ??
                  (contextual ? { codeAction: contextual.id } : await engine.ollamaProposal(modelRequest))
                const proposal: { path: string; content: string }[] = statement
                  ? applyPrivateStatement(statement, files, value)
                  : engine.validateProposal(value, branch.files, files, repair, rejectedEdit, parserLine, true)
                if ((repair || integrationIssue) && proposal.every((row) => files[row.path] === row.content))
                  throw new Error(
                    "The proposal repeated the checked failing code. Change the candidate before verifying again.",
                  )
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
                  ...(independent ? {} : edits),
                  ...Object.fromEntries(proposal.map((row) => [row.path, row.content])),
                }
                const updated = { ...original, ...proposedEdits }
                const proposedHash = hash(updated)
                if (
                  independent &&
                  (proposedHash === latestCheck?.snapshot ||
                    observations.some((item) => item.candidate === proposedHash))
                )
                  throw new Error("The independent proposal repeated an already checked implementation.")
                if (observations.some((item) => item.candidate === proposedHash && "regression" in item))
                  throw new Error(
                    "That proposal already lost checked progress at this checkpoint. Edit the retained candidate differently.",
                  )
                const writeIssues: WriteObservation[] = []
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
                  if (check.passed) writeIssues.push(...check.applicationExceptions)
                  await event("branch-check", { branch: branch.name, model: selected, ...check })
                  if (!check.passed) {
                    const proposedCheck = {
                      snapshot: proposedHash,
                      command: check.command,
                      diagnostic: check.diagnostic,
                      contract: check.contract,
                      outputPath: check.outputPath,
                    }
                    const reappeared = proposedCheck.contract?.runtime?.find((r) =>
                      cleared.has(JSON.stringify([check.command, r.failure])),
                    )
                    const regression =
                      latestCheck &&
                      (lostCheckProgress(latestCheck, proposedCheck, commands, branch.files) ||
                        (reappeared &&
                          "a previously cleared application error was observed again: " + reappeared.failure) ||
                        (independent && !advancedCheck(latestCheck, proposedCheck, commands, branch.files)
                          ? "the independent proposal earned no additional passing checks"
                          : undefined))
                    const observation = {
                      candidate: proposedHash,
                      command: check.command,
                      failure: check.contract?.failure ?? check.diagnostic.slice(0, 220),
                      sites: check.contract?.sites.slice(0, 3),
                      passedRequirements: testNames(check.diagnostic, true).slice(0, 6),
                      ...(!regression &&
                        latestCheck && { clearedRuntime: clearedRuntime(latestCheck, proposedCheck, branch.files) }),
                      ...(regression && {
                        regression,
                        historicalCheck: proposedCheck,
                        rejectedChanges: proposal
                          .flatMap((row) => {
                            const before = (files[row.path] ?? "").split("\n"),
                              after = row.content.split("\n")
                            const first = after.findIndex((line, i) => line !== before[i])
                            if (first < 0) return []
                            return [
                              {
                                path: row.path,
                                line: first + 1,
                                retained: before
                                  .slice(first, first + 4)
                                  .join("\n")
                                  .slice(0, 450),
                                rejected: after
                                  .slice(first, first + 4)
                                  .join("\n")
                                  .slice(0, 450),
                              },
                            ]
                          })
                          .slice(0, 3),
                      }),
                    }
                    // One copy per distinct observed failure preserves earlier
                    // behavior evidence when a later edit introduces a syntax error.
                    const same = observations.findIndex(
                      (item) => item.command === observation.command && item.failure === observation.failure,
                    )
                    if (same >= 0) observations.splice(same, 1)
                    observations.push(observation)
                    if (observations.length > 4) observations.shift()
                    for (const issue of observation.clearedRuntime ?? [])
                      cleared.add(JSON.stringify([check.command, issue]))
                    if (regression && latestCheck) {
                      if (statement && typeof value?.body === "string" && Array.isArray(value.imports)) {
                        const pageFailure = browserParserFailure(proposedCheck.contract?.page)?.detail
                        rejectedStatement = {
                          snapshot: currentCandidate,
                          file: statement.file,
                          start: statement.start,
                          end: statement.end,
                          failure: [pageFailure, observation.failure].filter(Boolean).join("\n").slice(0, 1600),
                          body: value.body,
                          imports: value.imports,
                        }
                      }
                      await event("retained-progress", {
                        branch: branch.name,
                        retained: latestCheck.snapshot,
                        rejected: proposedHash,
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
                    latestCheck = proposedCheck
                    rejectedEdit = undefined
                    rejectedStatement = undefined
                    const finding = check.contract && JSON.stringify([check.command, check.contract.failure])
                    if (finding) {
                      // Preserve a final repair opportunity when a candidate has
                      // advanced to a different concrete public-check failure.
                      if (
                        policy.retry &&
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
                const writer = writeIssues
                  .map((issue) => ({ issue, alternative: privateWriterAlternative(updated, branch.files, issue) }))
                  .find((row) => row.alternative)
                if (writer?.alternative) {
                  const change = writer.alternative,
                    previewFiles = { ...updated, [change.file]: change.content }
                  const verdicts = []
                  for (const command of [...commands, ...commands]) {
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
                      command: checked.command,
                      exit: checked.exit,
                      applicationExceptions: checked.applicationExceptions,
                      outputPath: checked.outputPath,
                    })
                    if (!checked.passed || checked.applicationExceptions.length) break
                  }
                  await event("private-write-review", {
                    branch: branch.name,
                    observed: writer.issue,
                    preview: hash(previewFiles),
                    verdicts,
                  })
                  if (
                    verdicts.length === commands.length * 2 &&
                    verdicts.every((v) => v.exit === 0 && !v.applicationExceptions.length)
                  ) {
                    const chosen = await engine.reviewVerifiedAlternative(
                      modelRequest,
                      {
                        request: branch.request,
                        requirements: branch.context
                          .filter((f) => /\.(md|txt|rst)$/i.test(f))
                          .slice(0, 2)
                          .map((f) => ({
                            path: f,
                            lines: original[f]
                              ?.split(/\r?\n/)
                              .filter((s) =>
                                /concurr|serializ|data loss|durab|persist|atomic|simultaneous|overlap/i.test(s),
                              )
                              .slice(0, 6),
                          })),
                        previousCheckpoint: {
                          publicAssertions: "passed",
                          nativeWriteFailures: writer.issue.occurrences,
                          observation: writer.issue,
                        },
                        proposedCheckpoint: {
                          publicAssertions: "passed twice",
                          nativeWriteFailures: 0,
                          mutation: writer.issue.operation,
                          behavior:
                            "Each original mutation and its error reporting are preserved. Calls to this local writer execute in invocation order.",
                          before: change.original,
                          after: change.replacement,
                          awaitedCallSites: change.callSites,
                        },
                      },
                      "write-reliability-review",
                    )
                    await event("private-write-decision", {
                      branch: branch.name,
                      selected: chosen?.keepCandidate === true,
                      reason: chosen?.reason,
                    })
                    if (chosen?.keepCandidate === true) {
                      proposedEdits[change.file] = change.content
                      updated[change.file] = change.content
                    }
                  }
                }
                const recordReviews = publicRecordReviews(updated, branch.files, branch.context, branch.request)
                if (recordReviews.length) {
                  const decisions: boolean[] = []
                  // The authorized starting tier reviews the resource contract independently of repair-tier drafts.
                  const reviewer = model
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
                    reason: "authorized starting tier reviews the public contract",
                  })
                  for (const review of recordReviews) {
                    abort.throwIfAborted()
                    const verdict = await engine.reviewPublicRecord({ ...reviewOptions, review })
                    decisions.push(verdict.selected === true)
                    await event("public-record-decision", {
                      branch: branch.name,
                      model: reviewer,
                      source: review.snapshot,
                      file: review.file,
                      kind: review.kind,
                      before: review.before,
                      after: review.after,
                      ...verdict,
                    })
                  }
                  const changes = applyRecordReviews(updated, recordReviews, decisions)
                  if (Object.keys(changes).length) {
                    const previewFiles = { ...updated, ...changes }
                    const verdicts = []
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
                  candidate: hash(edits),
                })
                return { branch: branch.name, model: selected, files: edits, source }
              } catch (error) {
                abort.throwIfAborted()
                if (error instanceof WorkerAuthorityFailure) throw error
                diagnostic = String(error).slice(-2400)
                if (error instanceof engine.RejectedAnchor && error instanceof Error && "rejectedEdit" in error)
                  rejectedEdit = error.rejectedEdit
                await event("attempt-failed", {
                  branch: branch.name,
                  model: selected,
                  attempt: index + 1,
                  diagnostic,
                  rejectedEdit,
                })
              }
            }
            let draftPath: string | undefined
            if (latestCheck && Object.keys(edits).length) {
              const draft = {
                branch: branch.name,
                model: attempts.at(-1)!,
                files: edits,
                source,
                latestCheck,
                diagnostic,
                rejectedEdit,
                rejectedStatement,
                preview,
                observations,
                diagnoses,
                triedIndependent,
                triedStatement,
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
                describePrivateCheck("retained", latestCheck, canRead),
                ...(rejected && rejected.snapshot !== latestCheck.snapshot
                  ? [describePrivateCheck("rejected", rejected, canRead)]
                  : []),
                "Neither candidate was published. Read the current project file before editing it.",
              ].join("\n")
            }
            failures.push({ branch: branch.name, model: attempts.at(-1)!, diagnostic, draftPath })
            return undefined
          }),
        { concurrency: 2 },
      )
      const verified = results.filter((r): r is Receipt => r !== undefined)
      const previousMarks = prior?.checkpoint === checkpoint ? (prior.milestones ?? []) : []
      const marks = new Set(previousMarks)
      for (const done of verified) marks.add(JSON.stringify([done.branch, "verified"]))
      for (const saved of drafts) {
        const name = saved.branch
        const check = saved.latestCheck.command
        const passed =
          saved.observations?.findLast((row) => row.candidate === saved.latestCheck.snapshot)?.passedRequirements ?? []
        for (const issue of saved.cleared ?? [])
          marks.add(JSON.stringify([name, "previous error no longer observed", issue]))
        for (const requirement of passed) marks.add(JSON.stringify([name, check, requirement]))
        const progress = saved.latestCheck.contract?.progress
        if (progress && !writes.has(progress.file))
          for (const step of progress.steps)
            marks.add(JSON.stringify([name, check, progress.file, progress.scope, step.id]))
        const contract = plan.contracts?.[name]?.join(" ")
        if (contract && check !== contract) marks.add(JSON.stringify([name, "passed command", contract]))
        const last = prior?.drafts?.find((d) => d.branch === name && d.source === saved.source)?.latestCheck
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
      const round = prior?.checkpoint === checkpoint ? (prior.round ?? 0) + 1 : 0
      const newlyPassed = [...marks].filter((mark) => !previousMarks.includes(mark))
      const continuation = { checkpoint, round, milestones: [...marks] }
      const mayResume = !resume || (round < 3 && newlyPassed.length > 0)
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
        const output = [
          "Worker verification failed before publication.",
          "Declared editable project files: " + [...writes].join(", ") + ". The unverified worker changes are private.",
          ...failures.map(
            (failure) =>
              `${failure.branch} (${failure.model}): ${failure.diagnostic}` +
              (failure.draftPath ? "\nUnmerged candidate and failed check: " + failure.draftPath : ""),
          ),
          resumable
            ? "Use verify_parallel with resumeParallel=true to revalidate passing branches and continue private failed candidates at this checkpoint."
            : "Worker attempts at this checkout are exhausted. Inspect the saved candidate and failure, then take a distinct permitted action on the project.",
          `Full worker evidence: ${file.file}`,
        ].join("\n")
        const status = "branch-failed" as const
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
      for (const [name, command] of Object.entries(plan.checks)) {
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
            const owner: OwnerFailure = issue
            owners[branch.name] = owner
            for (const site of issue.sites) {
              const option = site.adjacentCalls && operationSelection(site.adjacentCalls, site.code, site.line)
              const current = combined[site.file]
              if (!option || typeof current !== "string" || current.split(option.before).length !== 2) continue
              const preview = { ...combined, [site.file]: current.replace(option.before, () => option.after) }
              const verdicts: {
                label: string
                passed: boolean
                applicationExceptions: WriteObservation[]
                outputPath?: string
              }[] = []
              for (const [label, args] of Object.entries(plan.checks)) {
                ctx.abort.throwIfAborted()
                yield* Effect.promise(() => verifyAuthority("dispatch"))
                const verdict = yield* runWorker((signal) =>
                  checkCandidate(
                    preview,
                    args,
                    ctx,
                    AbortSignal.any([signal, ctx.abort]),
                    inputs,
                    engine.observeFailedTest,
                    [...writes],
                  ),
                )
                verdicts.push({
                  label,
                  passed: verdict.passed,
                  applicationExceptions: verdict.applicationExceptions,
                  outputPath: verdict.outputPath,
                })
                if (!verdict.passed || verdict.applicationExceptions.length) break
              }
              const candidate = hash(preview),
                passed =
                  verdicts.length === Object.keys(plan.checks).length &&
                  verdicts.every((v) => v.passed && !v.applicationExceptions.length)
              yield* Effect.promise(() =>
                event("integration-operation-preview", {
                  branch: branch.name,
                  candidate,
                  file: site.file,
                  method: option.method,
                  frame: site.line,
                  paths: option.paths,
                  passed,
                  verdicts,
                }),
              )
              if (passed) owner.verifiedOperation = { ...option, file: site.file, checks: verdicts.length, candidate }
              break
            }
          }
          const targeted = Object.keys(owners).length > 0
          const signature = JSON.stringify([
            name,
            Object.entries(owners).map(([branch, facts]) => [
              branch,
              facts.sites.map((s) => [s.file, s.kind, s.code, s.operation]),
              facts.responses?.map((r) => r.status),
            ]),
          ])
          const outcomes = prior?.integrationOutcomes ?? []
          const resumable = mayResume || (targeted && round < 5 && !outcomes.includes(signature))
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
      retained.delete(key)
      yield* Effect.promise(() =>
        event("merged", { session, checkpoint, files: Object.keys(outputs), candidate: hash(outputs) }),
      )
      const published = yield* Effect.tryPromise(async () => {
        ctx.abort.throwIfAborted()
        await verifyAuthority("report")
        const live = await authorizeReads(root, worktree, auth, names, writes, extra.immutableInputs ?? {})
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
        for (const [name, command] of Object.entries(plan.checks)) {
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
            publishedCheckpoint: published.success.fingerprint,
            applicationExceptions: published.success.observations,
          },
        },
      }
    }),
  )
}
