import { TRUNCATION_DIR } from "@/tool/truncation-dir"
import { writeHandoffReceipt } from "./handoff-receipt"
import { handoffOrder } from "@opencode-ai/core/util/sovereign-routing"
import { readModelRouting, thinkModeEnabled } from "./routing"
import { changedInput, type ImmutableInputs } from "./immutable-inputs"
import { Hash } from "@opencode-ai/core/util/hash"
import { Log } from "@opencode-ai/core/util/log"
import { enabled as sandboxed } from "@kilocode/sandbox"
import { readFile, realpath } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, relative } from "node:path"
import { pathToFileURL } from "node:url"
import { Effect, Schema } from "effect"
import { InstanceState } from "@/effect/instance-state"
import { containsPath } from "@/project/instance-context"
import type { Tool } from "@/tool/tool"

const log = Log.create({ service: "sovereign-parallel" })
const Arguments = Schema.Array(Schema.String)
const Checks = Schema.Record(Schema.String, Arguments)
const Plan = Schema.Struct({
  branches: Schema.Array(Schema.Struct({
    name: Schema.String,
    files: Schema.Array(Schema.String),
    context: Schema.Array(Schema.String),
    request: Schema.String,
  })),
  plans: Checks,
  contracts: Schema.optional(Checks),
  checks: Schema.Struct({ gate: Arguments, behavior: Arguments }),
  integrationBranch: Schema.optional(Schema.String),
})
type Plan = Schema.Schema.Type<typeof Plan>

// Only dispatch a whole plan automatically when the user named a specification
// shared by every branch and requested its full implementation, or explicitly
// requested the configured parallel action. Other turns keep normal tool choice.
export function requestedParallelPlan(request: string, plan: Pick<Plan, "branches">) {
  if (plan.branches.length < 2 || plan.branches.length > 3 ||
      /\b(?:only (?:change|edit|implement|fix)|(?:avoid|skip|without|no) (?:workers|parallel|delegation)|(?:don't|do not) (?:delegate|parallelize|(?:use|run) (?:workers|parallel|the (?:configured|declared) plan)))\b/i.test(request)) return false
  if (/^\s*(?:please\s+)?(?:run|execute|apply|use)\s+(?:the\s+)?(?:configured|declared|approved)\s+(?:isolated |parallel |worker )+plan\b/i.test(request)) return true
  const first = request.split(/[.!?](?:\s|$)|\n/, 1)[0]
  if (!/^\s*(?:please\s+)?(?:implement|complete|build|deliver|finish)\b/i.test(first) ||
      !/\b(?:all|entire|complete|full|whole)\b/i.test(first) || /\b(?:section|subset|except|only)\b/i.test(first)) return false
  const named = first.toLowerCase().split(/[\s"'()<>]+/).map(token => token.replace(/^\.\//, "").replace(/^[*\x60]+|[,*\x60]+$/g, ""))
  return plan.branches[0].context.some(file => named.includes(file.toLowerCase()) &&
    plan.branches.every(branch => branch.context.includes(file)))
}

// Dispatch can implement part of a compound request. Finish the turn directly
// only for a whole-plan instruction followed by execution constraints or a report.
export function completesParallelRequest(request: string, plan: Pick<Plan, "branches">) {
  if (!requestedParallelPlan(request, plan)) return false
  const clauses=request.trim().split(/(?:[.!?;](?=\s|$)|,|\b(?:and|then)\b|\n)/i).map(s=>s.trim()).filter(Boolean)
  const [task,...rest]=clauses
  if (!task) return false
  const explicit=/^(?:please\s+)?(?:run|execute|apply|use)\s+(?:the\s+)?(?:configured|declared|approved)\s+(?:isolated |parallel |worker )+plan$/i.test(task)
  const implementation=/^(?:please\s+)?(?:implement|complete|build|deliver|finish)\s+(?:the\s+)?(?:all|entire|complete|full|whole)\s+(?:project|task|specification|requirements|implementation|work)\s+(?:in|from|described in|defined in)\s+(.+)$/i.exec(task)
  const doc=implementation?.[1].replace(/^[`'"]|[`'"]$/g,"").replace(/^\.\//,"")
  if (!explicit && !(doc && plan.branches.every(b=>b.context.includes(doc)))) return false
  return rest.every(s=>/^(?:work only (?:in|within) (?:this|the current) workspace|preserve (?:the )?(?:starter|existing|supplied) tests|run (?:the )?(?:supplied |declared |registered |configured |public )*(?:checks?|tests?)|(?:report|summarize) (?:the )?(?:outcome|results?)|(?:do not|don't) install (?:any )?dependencies)$/i.test(s))
}

// Project-authored descriptions belong in the model's project context.
export function parallelScope(plan: Pick<Plan, "branches">) {
  return JSON.stringify(plan.branches.slice(0, 3).map(branch => ({
    name: branch.name.slice(0, 100),
    files: branch.files.slice(0, 12).map(file => file.slice(0, 160)),
    request: branch.request.slice(0, 480),
    ...(plan.branches.length > 3 || branch.name.length > 100 || branch.files.length > 12 ||
      branch.files.some(file => file.length > 160) || branch.request.length > 480
      ? { preview: "Read sovereign.verify.json for the complete declared plan." } : {}),
  })))
}

const Retained = Schema.Array(Schema.Struct({
  branch: Schema.String,
  model: Schema.String,
  files: Schema.Array(Schema.Struct({
    path: Schema.String,
    before: Schema.NullOr(Schema.String),
    content: Schema.String,
  })),
}))
const Saved = Schema.Struct({ plan: Schema.String, status: Schema.optional(Schema.String), retained: Schema.optional(Retained) })
type Retained = Schema.Schema.Type<typeof Retained>

function lastParallelReceipt(ctx: Tool.Context, currentRequest = false) {
  for (const message of ctx.messages.slice().reverse()) {
    if (currentRequest && message.info.role === "user") break
    for (const part of message.parts.slice().reverse()) {
      if (part.type !== "tool" || part.tool !== "background_process" || part.state.status !== "completed") continue
      const decoded = Schema.decodeUnknownOption(Saved)(part.state.metadata?.parallel)
      if (decoded._tag === "Some") return decoded.value
    }
  }
}

export function hasRetainedParallel(ctx: Tool.Context) {
  return !!lastParallelReceipt(ctx)?.retained?.length
}

export const parallelPlan = Effect.gen(function* () {
  if (!process.env.SOVEREIGN_PARALLEL_MODULE) return
  const inst = yield* InstanceState.context
  return yield* Effect.tryPromise(async () => {
    const config = await realpath(join(inst.directory, "sovereign.verify.json"))
    if (!containsPath(config, inst)) throw new Error("Project verification file resolves outside the workspace")
    const content = JSON.parse(await readFile(config, "utf8"))
    return content.parallel as unknown
  }).pipe(Effect.flatMap(Schema.decodeUnknownEffect(Plan)), Effect.orElseSucceed(() => undefined))
})

type Event = { phase: string; branch?: string; model?: string; attempt?: number; passed?: boolean; stalled?: boolean; reason?: string; snapshot?: string; checks?: unknown; diagnostic?: string; outputPath?: string; outputBytes?: number; transportComplete?: boolean; streamComplete?: boolean; jsonComplete?: boolean; finish?: string; elapsedMs?: number; timing?: Record<string, number | string | undefined> }
type SourceLine = {line: number; text: string; excerpt?: boolean}
type WorkerCheck = {
  snapshot: string
  check: string
  outputPath: string
  stalled: boolean
  causes: string[]
  sites: (SourceLine & {role: string; file: string; nearby?: SourceLine[]})[]
}
type FailedBranch = { branch: string; model?: string; error?: string; diagnostic?: string; latestCheck?: WorkerCheck; previousCompletedCheck?: WorkerCheck }
type Receipt = { status: string; diagnostic?: string; branches?: FailedBranch[] }

function citedSource(check: WorkerCheck) {
  return check.sites.flatMap(site => {
    const render = (line: SourceLine) => line.line + " " + line.text + (line.excerpt ? " […]" : "")
    const surrounding = site.nearby?.map(line => "  " + render(line)) ?? []
    return [site.role + " " + site.file + ":" + render(site), ...surrounding]
  })
}

function handoff(branches: FailedBranch[]) {
  return branches.flatMap(branch => {
    if (!branch.diagnostic && !branch.error) return []
    const latest = branch.latestCheck
    const headline = (branch.diagnostic || branch.error || "").split("\n").slice(0, 2).join("\n").slice(0, 260)
    const rows = [branch.branch + (latest ? " at " + latest.snapshot : "") + ": " + headline]
    if (latest) {
      rows.push(...latest.causes, ...citedSource(latest), "Latest check receipt: " + latest.outputPath)
    }
    const prior = branch.previousCompletedCheck
    if (latest?.stalled && prior) {
      rows.push("Earlier completed check on worker candidate " + prior.snapshot + ". Recheck these observations against the current files.")
      rows.push(...prior.causes, ...citedSource(prior))
      rows.push("Earlier check receipt: " + prior.outputPath)
    }
    return [rows.join("\n")]
  }).join("\n\n")
}

type Engine = {
  runParallelRepair(options: Plan & {
    directory: string
    scratchHome: string
    receiptHome: string
    providerID: string
    model?: string
    url?: string
    apiKey?: string
    route: string[]
    modelContexts: Record<string, number>
    thinkModeEnabled: () => boolean
    thinkingOptions: Record<string, boolean | string | null>
    escalation: boolean
    verifyInputs?: (root: string) => Promise<void>
    signal: AbortSignal
    report: (event: Event) => void
    retained?: Retained
    protectChangedScopes?: boolean
    retain: (branches: Retained) => void
  }): Promise<Receipt>
}
type OllamaContext = {
  model?: { id?: string; providerID?: string; api?: { url?: string }; limit?: { context: number } }
  sovereignOllama?: { baseURL?: unknown; apiKey?: unknown; think?: boolean; reasoningEffort?: string }
  parallelModels?: Record<string, { reasoning?: boolean; options?: Record<string, unknown>; variants?: Record<string, Record<string, unknown>> }>
  parallelModelContexts?: Record<string, number>
  parallelAgentOptions?: Record<string, unknown>
  parallelVariant?: string
}

const Path = /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*(?:\/[a-zA-Z0-9_-][a-zA-Z0-9_.-]*)*$/
const ShellWord = /^[a-zA-Z0-9_./:@=+-]+$/

export function verifyParallel(ctx: Tool.Context, resume = false) {
  const unavailable = (output: string) => ({ title: "Isolated parallel verification unavailable", output, metadata: {} })
  return Effect.gen(function* () {
    if (ctx.agent !== "code") return unavailable("This action is for the Code agent.")
    if (ctx.extra?.sandboxed || (yield* sandboxed)) {
      return unavailable("Isolated host commands are unavailable while the sandbox is enabled.")
    }
    const module = process.env.SOVEREIGN_PARALLEL_MODULE
    const plan = yield* parallelPlan
    if (!module || !plan) return unavailable("This project has no valid isolated parallel plan.")
    const { model, sovereignOllama, parallelModels = {}, parallelModelContexts = {}, parallelAgentOptions = {}, parallelVariant } = (ctx.extra ?? {}) as OllamaContext
    if (!resume && (model?.providerID !== "ollama" || !model.id)) {
      return unavailable("Select an Ollama model for the isolated workers.")
    }
    const suite = readModelRouting()
    const choices = Object.keys(parallelModels).map(modelID => ({ providerID: "ollama", modelID }))
    const route = suite && suite !== true && suite.autoEscalation ? handoffOrder(suite, choices).reverse().map(row => row.modelID) : []
    const modelContexts = { ...parallelModelContexts }
    if (model?.id && model.limit) modelContexts[model.id] = model.limit.context
    const thinkingOptions: Record<string, string | boolean | null> = {}
    for (const [id, definition] of Object.entries(parallelModels)) {
      const options: Record<string, unknown> = { ...sovereignOllama, ...definition.options, ...parallelAgentOptions, ...definition.variants?.[parallelVariant ?? ""] }
      const effort = options.reasoningEffort
      if (typeof effort === "string") thinkingOptions[id] = effort === "none" ? false : effort
      else if (typeof options.think === "boolean") thinkingOptions[id] = options.think
      else if (!definition.reasoning || !options.adaptiveThinking) thinkingOptions[id] = null
    }
    const key = Hash.fast(JSON.stringify(plan))
    const latest = lastParallelReceipt(ctx, !resume)
    const prior = resume ? latest : undefined
    const protectChangedScopes = !resume && latest?.plan === key && latest.status === "branch-failed" && !latest.retained?.length
    if (resume && (prior?.plan !== key || !prior.retained?.length)) {
      return unavailable("No verified worker changes are available for the current plan.")
    }
    let retained = prior?.retained
    const inst = yield* InstanceState.context
    const writePaths = prior?.retained
      ? prior.retained.flatMap(branch => branch.files.map(file => file.path))
      : plan.branches.flatMap(branch => branch.files)
    const readPaths = plan.branches.flatMap(branch => [...branch.files, ...branch.context])
    if (!readPaths.every(path => Path.test(path)) || !writePaths.every(path => readPaths.includes(path))) {
      return unavailable("Use workspace-relative paths with no glob characters.")
    }
    if (new Set(writePaths.map(path => path.toLowerCase())).size !== writePaths.length) {
      return unavailable("Worker write scopes must be distinct.")
    }
    const commands = [...Object.values(plan.plans), ...Object.values(plan.contracts ?? {}), plan.checks.gate, plan.checks.behavior]
    if (!commands.every(parts => parts.length && parts.every(arg => ShellWord.test(arg)))) {
      return unavailable("Use literal executable and argument arrays for parallel checks.")
    }
    for (const file of new Set(readPaths)) {
      const filepath = join(inst.directory, file)
      yield* ctx.ask({ permission: "read", patterns: [file], always: [file], metadata: { filepath } })
    }
    for (const file of new Set(writePaths)) {
      const filepath = join(inst.directory, file)
      const pattern = relative(inst.worktree === "/" ? inst.directory : inst.worktree, filepath).replaceAll("\\", "/")
      yield* ctx.ask({ permission: "edit", patterns: [pattern], always: [pattern], metadata: { filepath } })
    }
    for (const command of new Set(commands.map(parts => parts.join(" ")))) {
      yield* ctx.ask({ permission: "bash", patterns: [command], always: [command], metadata: { command } })
    }
    const events: Event[] = []
    const executed = yield* Effect.tryPromise(async signal => {
      const engine = await import(pathToFileURL(module).href) as Engine
      let publish = Promise.resolve()
      const result = await engine.runParallelRepair({
        ...plan,
        directory: inst.directory,
        scratchHome: tmpdir(),
        receiptHome: TRUNCATION_DIR,
        verifyInputs: ctx.extra?.immutableInputs ? async root => {
          const file = await changedInput(root, ctx.extra!.immutableInputs as ImmutableInputs)
          if (file !== undefined) throw new Error("Immutable verification input differs from its approved SHA-256: " + file)
        } : undefined,
        providerID: "ollama",
        model: model?.id,
        url: typeof sovereignOllama?.baseURL === "string" ? sovereignOllama.baseURL : model?.api?.url,
        apiKey: typeof sovereignOllama?.apiKey === "string" ? sovereignOllama.apiKey : undefined,
        route,
        modelContexts,
        thinkingOptions,
        thinkModeEnabled,
        escalation: route.includes(model?.id ?? ""),
        signal: ctx.abort ? AbortSignal.any([signal, ctx.abort]) : signal,
        retained: prior?.retained,
        protectChangedScopes,
        retain: branches => {
          if (branches.length) retained = branches
        },
        report: (event) => {
          const { phase, branch, model, attempt, passed, stalled, reason, snapshot, checks, diagnostic, outputPath, outputBytes, transportComplete, streamComplete, jsonComplete, finish, elapsedMs, timing } = event
          const row = { phase, branch, model, attempt, passed, stalled, reason, snapshot, checks, diagnostic, outputPath, outputBytes, transportComplete, streamComplete, jsonComplete, finish, elapsedMs, timing }
          events.push(row)
          log.info("isolated parallel verification", { sessionID: ctx.sessionID, ...row })
          const metadata = { parallel: { status: "running", events: [...events] } }
          publish = publish.then(() => Effect.runPromise(ctx.metadata({ metadata }))).catch(error => {
            log.warn("unable to publish isolated worker progress", { error: String(error) })
          })
        },
      }).finally(() => publish)
      return result
    }).pipe(Effect.result)
    const result: Receipt = executed._tag === "Success" ? executed.success : {
      status: "unable-to-run",
      diagnostic: executed.failure.cause instanceof Error
        ? executed.failure.cause.message
        : String(executed.failure.cause),
    }
    const receipts = events.filter(event => (event.phase === "check-output" || event.phase === "proposal-output") && event.outputPath)
      .map(event => (event.phase === "proposal-output" ? "Worker proposal (" + event.branch + ", " + event.model + ", " + event.finish + "). " : (event.reason ?? "Verification check") + ". ") +
        "Full output saved to: " + event.outputPath + " (" + event.outputBytes + " bytes)")
    const passed = result.status === "passed"
    const ready = passed ? undefined : retained
    const next = ready?.length
      ? "\nVerified work remains isolated for " + ready.map(branch => branch.branch).join(", ") +
        ". Repair the failing files in the workspace. The project verifier will check and combine the retained changes."
      : "\nContinue in this workspace using a different approach."
    const failureSummary = !passed && result.branches?.some(branch => branch.latestCheck?.sites.length || branch.latestCheck?.causes.length || branch.previousCompletedCheck) ? handoff(result.branches) : undefined
    const handoffReceipt = failureSummary ? { failureSummary, ...result } : result
    let workerHandoff: { scope: string; receipt?: string } | undefined
    if (ready?.length) {
      const held = new Set(ready.map(branch => branch.branch))
      const scope = plan.branches.map(({name, files}) => ({
        branch: name, files, status: held.has(name) ? "verified in isolation" : "requires workspace verification",
      }))
      const text = JSON.stringify(scope)
      const saved = yield* Effect.tryPromise(() => writeHandoffReceipt({scope, result: handoffReceipt, retained: ready, receipts}))
        .pipe(Effect.orElseSucceed(() => undefined))
      workerHandoff = { scope: text.length <= 800 ? text : text.slice(0, 800) + " … (scope preview)", receipt: saved }
    }
    return {
      branchDiagnostic: result.branches?.flatMap(branch => branch.diagnostic ?? branch.error ?? []).join("\n\n"),
      title: passed ? "Verified parallel changes applied" : "Isolated parallel changes were not applied",
      output: [JSON.stringify(handoffReceipt) + (passed ? "" : next),
        ...(workerHandoff ? [workerHandoff.receipt ? "Full worker handoff saved to: " + workerHandoff.receipt
          : "The full worker handoff could not be saved separately. See this tool's recorded result."] : []), ...receipts].join("\n"),
      metadata: { parallel: { ...result, events, plan: key, retained: ready, failureSummary, workerHandoff } },
    }
  })
}
