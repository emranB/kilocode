import { Hash } from "@opencode-ai/core/util/hash"
import { Log } from "@opencode-ai/core/util/log"
import { enabled as sandboxed } from "@kilocode/sandbox"
import { readFile, realpath } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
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

const Retained = Schema.Array(Schema.Struct({
  branch: Schema.String,
  model: Schema.String,
  files: Schema.Array(Schema.Struct({
    path: Schema.String,
    before: Schema.NullOr(Schema.String),
    content: Schema.String,
  })),
}))
const Saved = Schema.Struct({ plan: Schema.String, retained: Schema.optional(Retained) })
type Retained = Schema.Schema.Type<typeof Retained>

function lastParallelReceipt(ctx: Tool.Context) {
  for (const message of ctx.messages.slice().reverse()) {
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

type Event = { phase: string; branch?: string; model?: string; attempt?: number; passed?: boolean; reason?: string }
type Receipt = { status: string; diagnostic?: string; branches?: { branch: string; model?: string; error?: string; diagnostic?: string }[] }
type Engine = {
  runParallelRepair(options: Plan & {
    directory: string
    scratchHome: string
    providerID: string
    model?: string
    url?: string
    apiKey?: string
    escalation: boolean
    signal: AbortSignal
    report: (event: Event) => void
    retained?: Retained
    retain: (branches: Retained) => void
  }): Promise<Receipt>
}
type OllamaContext = {
  model?: { id?: string; providerID?: string; api?: { url?: string } }
  sovereignOllama?: { baseURL?: unknown; apiKey?: unknown }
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
    const { model, sovereignOllama } = (ctx.extra ?? {}) as OllamaContext
    if (!resume && (model?.providerID !== "ollama" || !model.id)) {
      return unavailable("Select an Ollama model for the isolated workers.")
    }
    const key = Hash.fast(JSON.stringify(plan))
    const prior = resume ? lastParallelReceipt(ctx) : undefined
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
      yield* ctx.ask({ permission: "edit", patterns: [file], always: [file], metadata: { filepath } })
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
        providerID: "ollama",
        model: model?.id,
        url: typeof sovereignOllama?.baseURL === "string" ? sovereignOllama.baseURL : model?.api?.url,
        apiKey: typeof sovereignOllama?.apiKey === "string" ? sovereignOllama.apiKey : undefined,
        escalation: true,
        signal: ctx.abort ? AbortSignal.any([signal, ctx.abort]) : signal,
        retained: prior?.retained,
        retain: branches => {
          if (branches.length && Buffer.byteLength(JSON.stringify(branches)) <= 192_000) retained = branches
        },
        report: (event) => {
          const { phase, branch, model, attempt, passed, reason } = event
          const row = { phase, branch, model, attempt, passed, reason }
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
    const passed = result.status === "passed"
    const ready = passed ? undefined : retained
    const next = ready?.length
      ? "\nVerified work remains isolated for " + ready.map(branch => branch.branch).join(", ") +
        ". Repair the failing files in the workspace. The project verifier will check and combine the retained changes."
      : "\nContinue in this workspace using a different approach."
    return {
      title: passed ? "Verified parallel changes applied" : "Isolated parallel changes were not applied",
      output: JSON.stringify(result) + (passed ? "" : next),
      metadata: { parallel: { ...result, events, plan: key, retained: ready } },
    }
  })
}
