import { nativeExceptionLines, publicEqualAssertion, publicUnitEvidence, tracedPublicLines, unmetPublicExceptions } from "./edit-build"
import { candidateDiagnostic, claimCandidateCheck, evaluateCandidateCheck, improvedPublicCandidate, type PublicReturnObservation } from "./candidate-check"
import { documentedUnsupportedCli, sqliteRequirements, sqliteModule, type SqliteSchemaPlan } from "./sqlite-contract"
import { checkedUnitLocations } from "./unit-progress"
import { createOutput } from "./output"
import { MAX_BYTES, MAX_LINES } from "@/tool/truncate"
import { createHash } from "node:crypto"
import { spawn } from "node:child_process"
import { cp, open, realpath, writeFile } from "node:fs/promises"
import path from "node:path"
import { Cause, Effect } from "effect"
import * as Permission from "@/permission"
import { workspaceCommand } from "@kilocode/sandbox"
import { directory, projection, relative } from "./filesystem"
import type { Tool } from "@/tool/tool"
import { CommandTimeout } from "@/kilocode/command-timeout"
import {
  authorizeRegistry,
  cacheDirectory,
  initializerRetry,
  packageCommand,
  packageOutput,
  validatePackageOutput,
  dependencyStore,
  type PackageRequest,
} from "./packages"
import { InstanceState } from "@/effect/instance-state"
import { changedInput, type ImmutableInputs } from "./immutable-inputs"
import { captureFile } from "./worker-checkpoint"
import { checkOutputSeal, confirmedRunnerTests, runnerProbe, sealCheckOutput, type WorkerCheckReceipt } from "./worker-check-evidence"
import { workerCheck } from "./worker-scope"
import { checkContract, projectedSource } from "./check-contract"
import { sourceCheckpoint } from "./checked-source"
import { cAssertionTrace, type CComparisonTrace } from "./c-assertion"

type Directory = Awaited<ReturnType<typeof directory>>
type Allowed = (file: string) => boolean
type Stage = Awaited<ReturnType<typeof projection>>
type Grant = { stage: Stage; fd: number; checkOnly?: boolean; validate: (output: string) => Promise<void> }
export type CheckObserver = (
  command: readonly string[],
  cwd: string,
  fd: number,
  stop: (diagnostic: string) => void,
) => (() => void) | undefined

type Request =
  | PackageRequest
  | { op: "verify"; args: string[]; traceMissingException?: string; traceReturn?: {file: string; line: number; callerHash: string; sourceHash: string}; sqliteSchema?: SqliteSchemaPlan; instrumentation?: "undefined-behavior" }
  | { op: "bash"; command: string }
  | {
      op: "glob" | "grep"
      base: string
      pattern: string
      include: string
      context: number
      literal: boolean
      ignoreCase: boolean
    }

async function checkPackage(
  phase: "capture" | "check",
  dir: Directory,
  stage: Stage,
  grant: number,
  request: PackageRequest,
  signal: AbortSignal,
) {
  const launch = workspaceCommand(request)
  const child = spawn(
    launch.executable,
    ["-I", path.join(path.dirname(launch.args[1]), "package_publish.py"), phase, request.action, dir.target],
    {
      env: {},
      cwd: "/",
      stdio: ["ignore", "ignore", "pipe", "ignore", dir.handle.fd, stage.handle.fd, grant],
      signal,
    },
  )
  let error = ""
  child.stderr?.on("data", (data) => {
    error = (error + data).slice(-2048)
  })
  await new Promise<void>((resolve, reject) => {
    child.once("error", reject)
    child.once("close", (code) =>
      code === 0 ? resolve() : reject(new Error("Package inputs or outputs changed. " + error)),
    )
  })
}

export async function run(
  dir: Directory,
  request: Request,
  signal: AbortSignal,
  session: string,
  allowed?: Allowed,
  limit = MAX_LINES,
  grant?: Grant,
  observe?: CheckObserver,
  checkpoint?: ReturnType<typeof sourceCheckpoint>,
  privateStage?: Stage,
  publicInputs?: ImmutableInputs,
  deadline?: { milliseconds: number; expired: () => boolean; cancelled: AbortSignal },
) {
  const launch = workspaceCommand(
    request.op === "bash" || request.op === "package" || request.op === "verify"
      ? { ...request, projectedCwd: dir.target }
      : request,
  )
  signal.throwIfAborted()
  await using owned = grant || privateStage ? undefined : await projection(dir, signal, allowed)
  const stage = privateStage ?? grant?.stage ?? owned!
  const unitModule = request.op === "bash" && sqliteModule(request.command)
  const driver = request.op === "verify" ? request.args[["--check", "--test"].includes(request.args[0]) ? 1 : 0] :
    unitModule && unitModule.replaceAll(".", "/") + ".py"
  if (owned && publicInputs?.["sovereign.verify.json"] && driver && Object.hasOwn(publicInputs, driver)) {
    // Approval can outlive the files used to select the command. Check the
    // private projection that the worker will actually receive.
    const changed = await changedInput("/proc/self/fd/" + stage.handle.fd, publicInputs)
    if (changed) throw new Error("Public verification input changed or is unavailable: " + changed)
  }
  await using outputDir = request.op === "package" ? await packageOutput() : undefined
  if (request.op === "package") {
    if (!grant) throw new Error("No development command authority")
    if (grant.checkOnly && request.action !== "build") throw new Error("Only a build can run without publication")
    if (!grant.checkOnly) await checkPackage("check", dir, stage, grant.fd, request, signal)
  }
  const artifact = await createOutput(session)
  await using handle = artifact.handle
  const proc = spawn(launch.executable, launch.args, {
    cwd: "/",
    env: {},
    stdio: ["ignore", handle.fd, handle.fd, stage.handle.fd, ...(outputDir ? [outputDir.handle.fd] : [])],
    signal,
    killSignal: "SIGKILL",
  })
  const closed = new Promise<number | null>((resolve, reject) => {
    proc.once("error", error => {
      // A deadline kills the child. Wait for close so its output is complete.
      if (error.name !== "AbortError" || !deadline?.expired()) reject(error)
    })
    proc.once("close", resolve)
  })
  let stalled: string | undefined
  const endObservation =
    request.op === "verify" && observe
      ? observe(["node", ...request.args], dir.target, handle.fd, (reason) => {
          if (proc.kill("SIGKILL")) stalled = reason
        })
      : undefined
  let exit = await closed.finally(() => endObservation?.())
  // The command deadline ends execution. Caller cancellation also interrupts receipt collection.
  const receiptSignal = deadline?.cancelled ?? signal
  receiptSignal.throwIfAborted()
  const timeoutMs = deadline?.expired() ? deadline.milliseconds : undefined
  if (timeoutMs !== undefined) exit = 124
  if (stalled && timeoutMs === undefined) {
    await handle.write("\n" + stalled + "\n")
    exit = 124
  }
  if (exit === 0 && request.op === "package" && outputDir && grant && !grant.checkOnly) {
    signal.throwIfAborted()
    await grant.validate(outputDir.root)
    await using cache =
      request.action === "ci" || request.action === "install"
        ? await open(await cacheDirectory(session, dir.target))
        : undefined
    signal.throwIfAborted()
    // Publication is a short descriptor-bound transaction and must finish or
    // roll back even if the turn is cancelled while it is committing.
    const publisher = spawn(
      launch.executable,
      ["-I", path.join(path.dirname(launch.args[1]), "package_publish.py"), "publish", request.action, dir.target],
      {
        cwd: "/",
        env: {},
        stdio: [
          "ignore",
          handle.fd,
          handle.fd,
          outputDir.handle.fd,
          dir.handle.fd,
          stage.handle.fd,
          grant.fd,
          ...(cache ? [cache.fd] : []),
        ],
      },
    )
    exit = await new Promise<number | null>((resolve, reject) => {
      publisher.once("error", reject)
      publisher.once("close", resolve)
    })
  }
  const outputStat = await handle.stat({ bigint: true })
  const byteLength = Number(outputStat.size)
  const buffer = Buffer.alloc(Math.min(byteLength, MAX_BYTES))
  const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0)
  const text = buffer.toString("utf8", 0, bytesRead)
  const rows = text.trimEnd().split("\n")
  const count = Math.min(rows.length, limit, MAX_LINES)
  const truncated = bytesRead < byteLength || count < rows.length
  const preview = truncated ? rows.slice(0, count).join("\n") : text
  const contract =
    request.op === "verify" && exit !== 0
      ? await checkContract(["node", ...request.args].join(" "), text, dir.target, projectedSource(stage.handle.fd))
      : undefined
  const diagnostic = contract
    ? "\nChecked source evidence:\n" +
      [
        ...[...contract.sites, ...(contract.setup ?? [])].map((s) => s.file + ":" + s.line + " " + s.text),
        ...(contract.runtime ?? []).map(
          ({ failure, site }) =>
            "Logged during this check: " + failure + " at " + site.file + ":" + site.line + " " + site.text,
        ),
      ].join("\n")
    : ""
  const output =
    (timeoutMs !== undefined ? "The command reached its " + timeoutMs + " ms time limit. Output captured before it stopped:\n" : "") +
    preview +
    diagnostic +
    (truncated || timeoutMs !== undefined ? `\nFull output saved to: ${artifact.file} (read by lines or byteOffset/byteLimit)` : "")
  const seal: WorkerCheckReceipt[typeof checkOutputSeal] | undefined =
    observe ? await sealCheckOutput(handle, outputStat, receiptSignal) : undefined
  if (owned && seal && exit === 1 && request.op === "verify" && request.args.length === 2 && request.args[0] === "--test" &&
      seal.subtests.size >= 2 && seal.subtests.size <= 128 && ![...seal.subtests.values()].includes(null)) {
    // TAP omits the registration location on passes. Corroborate both sides
    // on the identical projection. Only the original command decides its exit.
    const probe = ".sovereign-runner.cjs"
    try {
      await writeFile(path.join("/proc/self/fd/" + stage.handle.fd, probe), runnerProbe, {flag: "wx", mode: 0o600})
      const probeSignal = AbortSignal.any([signal, AbortSignal.timeout(2500)])
      const observed: { exit: number | null; output: string; truncated: boolean } = await run(dir,
        { op: "verify", args: [probe, request.args[1]] }, probeSignal, session, allowed, limit,
        undefined, undefined, undefined, stage)
      if (observed.exit === 0 && !observed.truncated)
        seal.runnerTests = confirmedRunnerTests(observed.output, seal.subtests)
    } catch {
      receiptSignal.throwIfAborted()
    }
  }
  const result = {
    exit,
    ...(timeoutMs !== undefined && {timedOut: true, timeoutMs}),
    output,
    truncated,
    outputPath: artifact.file,
    byteLength,
    ...(seal && { [checkOutputSeal]: seal }),
    returnedLines: text ? count : 0,
    contract,
  }
  // A deadline can interrupt a passing or failing check before its final result.
  let cComparisons: CComparisonTrace | undefined
  let replayText: string | undefined
  const saved = timeoutMs !== undefined ? undefined : await checkpoint?.(stage.handle.fd, result).catch(() => undefined)
  if (timeoutMs === undefined && exit && owned && publicInputs && request.op === "verify" && !request.instrumentation && !request.sqliteSchema) {
    const trace = await cAssertionTrace("/proc/self/fd/" + stage.handle.fd, dir.target,
      ["node", ...request.args].join(" "), result, publicInputs, async (): Promise<{ exit: number | null; output: string; outputPath?: string }> => {
        const timeout = AbortSignal.any([signal, AbortSignal.timeout(5000)])
        return run(dir, request, timeout, session, allowed, limit, undefined, undefined, undefined, stage)
      }).catch(() => undefined)
    if (trace) {
      replayText = trace.observation
      result.output += "\n" + trace.text
      cComparisons = trace.comparisons
    }
    receiptSignal.throwIfAborted()
  }
  if (saved?.restoreChecked)
    result.output +=
      "\nThis change regressed a previously checked source file. The earlier exact source is available for a separately approved restoration: " +
      saved.restoreChecked.filePath
  let observation: string | undefined
  if (request.op === "verify" || request.op === "bash") {
    // The diagnosis follows the complete receipt bytes, independent of its path and display limits.
    const outputHash = createHash("sha256").update(buffer.subarray(0, bytesRead))
    let offset = bytesRead
    while (offset < byteLength) {
      receiptSignal.throwIfAborted()
      const chunk = await handle.read(buffer, 0, Math.min(buffer.length, byteLength - offset), offset)
      if (!chunk.bytesRead) throw new Error("Incomplete command output")
      outputHash.update(buffer.subarray(0, chunk.bytesRead))
      offset += chunk.bytesRead
    }
    observation = createHash("sha256").update(JSON.stringify([
      request, Object.entries(publicInputs ?? {}).sort(), exit, timeoutMs, byteLength, outputHash.digest("hex"),
      diagnostic, replayText, saved?.restoreChecked?.filePath,
    ])).digest("hex")
  }
  const unitLocations = timeoutMs === undefined && exit && publicInputs && unitModule && request.op === "bash"
    ? await checkedUnitLocations(await realpath("/proc/self/fd/" + stage.handle.fd), dir.target, request.command, result.output, publicInputs) : undefined
  receiptSignal.throwIfAborted()
  return { ...result, ...saved, ...(observation && { publicObservation: observation }), ...(unitLocations && { unitLocations }), ...(cComparisons && { cComparisons }) }
}

type BashParams = { command: string; candidateCheck?:string; workdir?: string; timeout?: number; checkOnly?: boolean; sqliteSchema?: SqliteSchemaPlan; instrumentation?: "undefined-behavior" }

async function registeredSequence(root: string, params: BashParams, ctx: Tool.Context) {
  const maySeparate = ctx.extra?.canSeparateVerification
  const misplaced = /^node +[\w./-]+\.[cm]?js +(--(?:test|check)) +([\w./-]+\.[cm]?js)$/.exec(params.command.trim())
  if (
    (!params.command.includes("&&") && !misplaced) ||
    path.resolve(root, params.workdir ?? ".") !== root ||
    !ctx.filesystem?.read(path.join(root, "sovereign.verify.json")) ||
    typeof maySeparate !== "function" ||
    !maySeparate(params.command)
  )
    return
  const commands = params.command.split("&&").map((command) => command.trim())
  if (commands.length > 8 || new Set(commands).size !== commands.length) return
  try {
    const declaration = await captureFile(root, "sovereign.verify.json", false)
    const manifest = JSON.parse(declaration.content!)
    const success = manifest.success?.success ?? manifest.success ?? {}
    const registered = new Set([
      ...Object.values(success),
      ...Object.values(manifest.parallel?.checks ?? {})
        .filter(Array.isArray)
        .map((args) => args.join(" ")),
    ])
    if (misplaced) {
      const task = ctx.messages.findLast((message) => message.info.role === "user")
      if (!task || task.parts.some((p) => p.type === "text" && p.text.includes(params.command.trim()))) return
      const canonical = ["node", misplaced[1], misplaced[2]]
      if (registered.has(canonical.join(" "))) {
        workerCheck(canonical)
        return { commands: [canonical.join(" ")], mixed: true, misplaced: true }
      }
      return
    }
    const selected = commands.filter((command) => {
      if (!registered.has(command)) return false
      try {
        workerCheck(command.split(" "))
        return true
      } catch {
        return false
      }
    })
    if (selected.length === commands.length) return { commands: selected, mixed: false }
    if (selected.length) return { commands: selected, mixed: true }
  } catch {
    /* An incomplete or unreadable declaration cannot authorize this path. */
  }
}

function nativeInspection(root: string, params: BashParams) {
  const command = params.command.trim()
  const search = /^(?:grep|rg)\s+(?:-n\s+)?(['"]?)([A-Za-z_]\w*)\1\s+(['"]?)([A-Za-z0-9_./-]+)\3$/.exec(command)
  const read = /^(?:cat|head\s+-n\s+([1-9]\d{0,3}))\s+(['"]?)([A-Za-z0-9_./-]+)\2$/.exec(command)
  const file = search?.[4] ?? read?.[3]
  if (!file || file.startsWith("-") || file.split("/").includes("..") || params.checkOnly) return
  let target: string
  try {
    const cwd = relative(root, params.workdir ?? root)
    target = relative(root, path.resolve(root, cwd, file))
  } catch {
    return
  }
  if (search) return { name: "grep", pattern: search[2], args: { pattern: search[2], path: target, literal: true } }
  return { name: "read", pattern: target, args: { filePath: target, ...(read?.[1] && { limit: Number(read[1]) }) } }
}

export function bash(root: string, params: BashParams, ctx: Tool.Context): Effect.Effect<Tool.ExecuteResult> {
  return Effect.gen(function* () {
    const inspection = nativeInspection(root, params)
    if (
      inspection &&
      typeof ctx.extra?.canSuggestInspection === "function" &&
      ctx.extra.canSuggestInspection(params.command, inspection.name, inspection.pattern)
    ) {
      const request = ctx.messages.findLast((message) => message.info.role === "user")
      const explicit = request?.parts.some(
        (part) =>
          part.type === "text" &&
          (part.text.includes(params.command.trim()) ||
            /\b(?:use|run|execute)\s+(?:the\s+)?(?:shell|bash)\b/i.test(part.text)),
      )
      if (!explicit)
        throw new Error(
          "No shell command ran. Request the native " +
            inspection.name +
            " tool for this file inspection: " +
            JSON.stringify(inspection.args) +
            ". Its normal permissions apply.",
        )
    }
    if (
      params.checkOnly &&
      packageCommand(params.command, path.resolve(root, params.workdir ?? "."))?.request.action !== "build"
    )
      throw new Error("checkOnly requires one npm run build command")
    const sequence = yield* Effect.promise(() => registeredSequence(root, params, ctx))
    if (!sequence) return yield* singleCommand(root, params, ctx)
    if (sequence.misplaced)
      throw new Error(
        "Node treats arguments after a program as its arguments. No command ran. " +
          "Request the registered verifier by its exact command: " +
          sequence.commands[0],
      )
    if (sequence.mixed)
      throw new Error(
        "This request mixes a registered verifier with an unregistered shell expression. No command ran. " +
          "Send progress text in the chat, then request a registered check by its exact command: " +
          sequence.commands.join(", "),
      )
    const { commands } = sequence
    const checks: { command: string; exit: number | null; outputPath: string; diagnostic?: string }[] = []
    const output: string[] = []
    for (const command of commands) {
      ctx.abort.throwIfAborted()
      const result = yield* singleCommand(root, { ...params, command }, ctx)
      const { exit, outputPath } = result.metadata
      const diagnostic = exit ? candidateDiagnostic(root, { exit, output: result.output }) : undefined
      checks.push({ command, exit, outputPath, diagnostic })
      output.push(command + "\n" + result.output)
      if (result.metadata.exit !== 0) break
    }
    return { title: params.command, output: output.join("\n"), metadata: { ...checks.at(-1)!, checks } }
  })
}

function singleCommand(root: string, params: BashParams, ctx: Tool.Context) {
  return Effect.scoped(
    Effect.gen(function* () {
      const initial = path.resolve(root, params.workdir ?? ".")
      if (params.candidateCheck) {
        const user = ctx.messages.findLast(message=>message.info.role==="user")
        if (!user || initial!==root || params.instrumentation || params.sqliteSchema || params.checkOnly)
          throw new Error("Invalid private candidate check scope")
        const plan = claimCandidateCheck(params.candidateCheck,{session:ctx.sessionID,user:user.info.id,root,command:params.command})
        const allowed = ctx.filesystem?.read
        if (!allowed || ctx.filesystem?.root!==root || !allowed(path.join(root,plan.file)))
          throw new Error("The current read policy excludes this candidate")
        const immutable = ctx.extra?.immutableInputs as ImmutableInputs | undefined
        if (!immutable || Object.entries(plan.immutable).some(([file,sha])=>immutable[file]!==sha) ||
            Object.keys(immutable).length!==Object.keys(plan.immutable).length || immutable[plan.file])
          throw new Error("The current pinned public inputs differ from the registered comparison")
        const module = sqliteModule(params.command)
        const node = /^node +([A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*\.[cm]?js)$/.exec(params.command)
        const nativeOriginal = node && !plan.sqliteSchema && !plan.instrumentation && !plan.traceMissingException &&
          !!immutable[node[1]] && /\.(?:cc|cpp|cxx|mm)$/i.test(plan.file)
        if (!(module && !plan.instrumentation || node && plan.instrumentation==="undefined-behavior" && !plan.sqliteSchema || nativeOriginal))
          throw new Error("Candidate checks require the preceding scoped public verifier")
        if (nativeOriginal) {
          const prior = ctx.messages.filter(m => m.info.role === "assistant" && m.info.parentID === user.info.id).flatMap(m => m.parts)
            .findLast(p => p.type === "tool" && p.tool === "bash" && p.state.status === "completed" &&
              p.state.input.command === params.command && !p.state.input.candidateCheck && !p.state.input.instrumentation)
          const current = yield* Effect.promise(() => captureFile(root,plan.file,false))
          if (prior?.type !== "tool" || prior.state.status !== "completed" || prior.state.metadata?.exit === 0 ||
              !current.content || current.file?.sha !== plan.baseHash ||
              !nativeExceptionLines(root,path.resolve(root,plan.file),prior.state.output,immutable,current.content))
            throw new Error("A scoped native comparison requires the matching public runtime failure")
        }
        if (plan.traceMissingException) {
          const prior = ctx.messages.filter(m=>m.info.role==="assistant" && m.info.parentID===user.info.id).flatMap(m=>m.parts)
            .findLast(p=>p.type==="tool" && p.tool==="bash" && p.state.status==="completed" &&
              p.state.input.command===params.command && !p.state.input.candidateCheck && !p.state.input.sqliteSchema)
          if (!module || !immutable[module.replaceAll(".","/")+".py"] || prior?.type!=="tool" ||
              prior.state.status!=="completed" || !unmetPublicExceptions(root,prior.state.output,immutable))
            throw new Error("Tracing requires a missing exception in the preceding pinned public unittest")
        }
        const assertion = plan.returnAssertion
        let originalUnit: ReturnType<typeof publicUnitEvidence>
        if (assertion) {
          const prior = ctx.messages.filter(m => m.info.role === "assistant" && m.info.parentID === user.info.id)
            .flatMap(m => m.parts).findLast(p => p.type === "tool" && p.tool === "bash" && p.state.status === "completed" &&
              p.state.input.command === params.command && !p.state.input.candidateCheck && !p.state.input.sqliteSchema)
          const checked = prior?.type === "tool" && prior.state.status === "completed" && prior.state.metadata.exit !== 0 &&
            prior.state.metadata.outputPath === assertion.receipt && publicEqualAssertion(root, prior.state.output, immutable)
          if (!module || assertion.file !== module.replaceAll(".", "/") + ".py" ||
              !checked || checked.file !== assertion.file || checked.line !== assertion.line)
            throw new Error("The return observation requires the original failed public assertion")
          if (prior?.type === "tool" && prior.state.status === "completed") originalUnit = publicUnitEvidence(root, prior.state.output, immutable)
        }
        const dir = yield* Effect.acquireRelease(Effect.promise(()=>directory(root,initial)),d=>Effect.promise(()=>d.handle.close()))
        yield* ctx.ask({permission:"bash",patterns:[params.command],always:[],metadata:{command:params.command,workdir:dir.target,
          confinement:"private source copies and registered public checks",candidateCheck:params.candidateCheck,
          alternatives:{file:plan.file,baseHash:plan.baseHash,count:plan.contents.length},sqliteSchema:plan.sqliteSchema,
          instrumentation:plan.instrumentation,traceMissingException:plan.traceMissingException,originalOnly:!plan.sqliteSchema && !plan.instrumentation,disableAlways:true}})
        const results = yield* Effect.promise(async signal => {
          const active=AbortSignal.any([signal,ctx.abort,AbortSignal.timeout(CommandTimeout.clamp(params.timeout ?? 120000).timeout)])
          await using stage=await projection(dir,active,allowed)
          let outputPath=""
          const rows=await evaluateCandidateCheck(plan,stage.handle.fd,async({supplemental})=>{
            const req:Request = module ? supplemental ? {op:"verify",args:[module],sqliteSchema:plan.sqliteSchema} :
              {op:"bash",command:params.command} : {op:"verify",args:[node![1]],...(supplemental && {instrumentation:"undefined-behavior" as const})}
            const result=await run(dir,req,active,ctx.sessionID,allowed,MAX_LINES,undefined,undefined,undefined,stage)
            outputPath=result.outputPath
            return {exit:result.exit,output:result.output,outputPath:result.outputPath}
          },active)
          let executed:number[]|undefined
          if (plan.traceMissingException && module && rows.length && rows.every(row=>row.original.exit!==0)) {
            const trace=await run(dir,{op:"verify",args:[module],traceMissingException:plan.file},active,
              ctx.sessionID,allowed,MAX_LINES,undefined,undefined,undefined,stage).catch(() => {active.throwIfAborted();return undefined})
            if (trace?.exit===0) executed=tracedPublicLines(trace.output,plan.file)
          }
          return {rows,outputPath,executed}
        })
        let returnObservation: PublicReturnObservation | undefined
        if (assertion && module && originalUnit && results.rows.length && results.rows.every(row => row.original.exit !== 0) &&
            !improvedPublicCandidate(root, immutable, results.rows, originalUnit.failures, originalUnit.locations)) {
          const traceReturn = {file: plan.file, line: assertion.line, callerHash: immutable[assertion.file], sourceHash: plan.baseHash}
          const description = "Replay " + assertion.file + ":" + assertion.line + " on the original source. Report only " +
            "the return line in " + plan.file + " that supplied the failed comparison. No values are recorded."
          const approved = yield* ctx.ask({permission: "bash", patterns: [params.command], always: [],
            metadata: {command: params.command, workdir: dir.target, description, confinement: "read-only public unittest return site",
              traceReturn, caller: assertion.file, originalReceipt: assertion.receipt, disableAlways: true}}).pipe(Effect.as(true),
            Effect.catchCause(cause => {
              const error = Cause.squash(cause)
              return error instanceof Permission.RejectedError || error instanceof Permission.DeniedError ||
                error instanceof Permission.CorrectedError ? Effect.succeed(false) : Effect.failCause(cause)
            }))
          if (approved) returnObservation = yield* Effect.promise(async signal => {
            const active = AbortSignal.any([signal, ctx.abort, AbortSignal.timeout(CommandTimeout.clamp(params.timeout ?? 120000).timeout)])
            // The replay can read its pinned caller and implementation. Other project files stay outside its projection.
            const inputs = [path.join(root, assertion.file), path.join(root, plan.file)]
            const traceScope = (file: string) => allowed(file) && inputs.some(input => input === file || input.startsWith(file + path.sep))
            const trace = await run(dir, {op: "verify", args: [module], traceReturn}, active, ctx.sessionID, traceScope, MAX_LINES)
              .catch(() => { signal.throwIfAborted(); ctx.abort.throwIfAborted(); return undefined })
            const sites = trace?.exit === 0 && tracedPublicLines(trace.output, plan.file)
            if (trace && sites && sites.length === 1) return {...traceReturn, caller: assertion.file, returnLine: sites[0],
              originalOutputPath: assertion.receipt, outputPath: trace.outputPath}
          })
        }
        return {title:"Compare proposed source using "+params.command,metadata:{exit:null,outputPath:results.outputPath,
          candidateCheck:params.candidateCheck,candidateResults:results.rows,executedSourceLines:results.executed,returnObservation},output:results.rows.map(row => {
            const outcome = row.original.exit === 0 && row.supplemental ? row.supplemental : row.original
            return "Candidate " + (row.index + 1) + ": original exit " + row.original.exit +
              (row.supplemental ? ", supplemental exit " + row.supplemental.exit : "") +
              (outcome.exit === 0 ? "" : "\n" + candidateDiagnostic(root, outcome)) +
              (outcome.outputPath ? "\nFull output: " + outcome.outputPath : "")
          }).join("\n") + (returnObservation ? "\nPublic assertion " + returnObservation.caller + ":" + returnObservation.line +
            " replayed on source revision " + returnObservation.sourceHash + " returned at " + plan.file + ":" + returnObservation.returnLine +
            ".\nFull observation: " + returnObservation.outputPath : "")}
      }
      const development = packageCommand(params.command, initial)
      const module = params.sqliteSchema && sqliteModule(params.command.trim())
      if (params.sqliteSchema && (!module || params.instrumentation || params.checkOnly)) throw new Error("SQLite schema verification requires one registered Python unittest command")
      if (params.sqliteSchema?.unsupportedCli) {
        const task = ctx.messages.findLast(message => message.info.role === "user")
        const tools = ctx.messages.filter(message => message.info.role === "assistant" && message.info.parentID === task?.info.id)
          .flatMap(message => message.parts.filter(part => part.type === "tool"))
        const immutable = ctx.extra?.immutableInputs as ImmutableInputs | undefined
        const evidence = immutable && sqliteRequirements(initial,params.command,tools,immutable)
        const cli = evidence && documentedUnsupportedCli(evidence.docs,evidence.caller,params.sqliteSchema.version)
        if (!cli || cli.file !== params.sqliteSchema.unsupportedCli.file || cli.version !== params.sqliteSchema.unsupportedCli.version || cli.repeatNoop !== params.sqliteSchema.unsupportedCli.repeatNoop)
          throw new Error("The current public documentation and unittest must name the CLI and its unsupported-version error contract.")
      }
      const verification = module && params.sqliteSchema ? {op:"verify" as const,args:[module],sqliteSchema:params.sqliteSchema} :
        /^node +(?:(?:--test|--check) +)?(?![-/])(?:[\w.-]+\/)*[\w.-]+\.(?:cjs|mjs|js)(?: +[\w@./=+-]+)*$/.test(
          params.command.trim(),
        )
          ? { op: "verify" as const, args: params.command.trim().split(/ +/).slice(1), ...(params.instrumentation && { instrumentation: params.instrumentation }) }
          : undefined
      if (params.instrumentation && !verification) throw new Error("Compiler instrumentation requires a confined Node project test")
      const cwd = development?.cwd ?? initial
      const dir = yield* Effect.acquireRelease(
        Effect.promise(() => directory(root, cwd)),
        (value) => Effect.promise(() => value.handle.close()),
      )
      const allowed = ctx.filesystem?.read
      if (!allowed || ctx.filesystem?.root !== root) throw new Error("No current session filesystem authority")
      for (let current = dir.target; current !== path.resolve(root); current = path.dirname(current))
        if (!allowed(current)) throw new Error("The workspace read policy excludes this working directory")
      const auth = ctx.filesystem
      const stage =
        development &&
        (yield* Effect.acquireRelease(
          Effect.promise((signal) => projection(dir, AbortSignal.any([signal, ctx.abort]), allowed)),
          (value) => Effect.promise(() => value[Symbol.asyncDispose]()),
        ))
      const binding =
        development &&
        (yield* Effect.acquireRelease(Effect.promise(packageOutput), (value) =>
          Effect.promise(() => value[Symbol.asyncDispose]()),
        ))
      const runtime = yield* Effect.context<never>()
      const instance = yield* InstanceState.context
      const grant =
        development && stage && binding
          ? {
              stage,
              fd: binding.handle.fd,
              checkOnly: params.checkOnly,
              validate: (output: string) =>
                Effect.runPromiseWith(runtime)(
                  validatePackageOutput(
                    dir.target,
                    output,
                    development.request.action,
                    auth,
                    instance.worktree === "/" ? root : instance.worktree,
                    ctx.extra?.immutableInputs as ImmutableInputs | undefined,
                  ),
                ),
            }
          : undefined
      if (development && grant) {
        if (!auth.packageWrite || auth.intent) throw new Error("No development command authority")
        if (development.request.action !== "build") yield* authorizeRegistry
        yield* Effect.promise(async (signal) => {
          const active = AbortSignal.any([signal, ctx.abort])
          if (!grant.checkOnly) {
            try {
              await checkPackage("capture", dir, grant.stage, grant.fd, development.request, active)
            } catch (error) {
              if (development.request.action !== "create" || !(error instanceof Error) ||
                  !error.message.trimEnd().endsWith("ValueError: Initializer requires an empty directory")) throw error
              const user = ctx.messages.findLast(message => message.info.role === "user")
              const task = user?.parts.flatMap(part => part.type === "text" && !part.synthetic && !part.ignored ? [part.text] : []).join("\n") ?? ""
              const retry = initializerRetry(task, root, development)
              const detail = retry && allowed(path.resolve(root, retry.workdir))
                ? "The user requested these bash arguments: " + JSON.stringify(retry) + ". Submit that call separately."
                : "Use the bash workdir field for the requested empty directory and preserve its existing contents."
              throw new Error("The initializer target '.' resolves to " + JSON.stringify(dir.target) +
                ", which is not empty. No files changed. " + detail, { cause: error })
            }
          }
          if (development.request.action === "build") {
            const projected = `/proc/self/fd/${grant.stage.handle.fd}`
            const store = await dependencyStore(ctx.sessionID, dir.target, path.join(projected, "package-lock.json"))
            await cp(path.join(store, "node_modules"), path.join(projected, "node_modules"), { recursive: true })
          }
        })
      }
      yield* ctx.ask({
        permission: "bash",
        patterns: [development?.command ?? params.command],
        always: [],
        metadata: {
          command: development?.command ?? params.command,
          workdir: dir.target,
          ...(params.instrumentation && { instrumentation: params.instrumentation }),
          ...(params.sqliteSchema && { sqliteSchema:params.sqliteSchema }),
          confinement: params.sqliteSchema ? "read-only source and disposable SQLite snapshots" : grant?.checkOnly
            ? "isolated npm build with disposable output"
            : development
              ? "isolated npm " + development.request.action + " in the approved project"
              : verification
                ? "private loopback and disposable verification workspace"
                : "read-only workspace",
          disableAlways: true,
        },
      })
      const timeout = CommandTimeout.clamp(params.timeout ?? 120000).timeout
      const result = yield* Effect.promise(async (signal) => {
        const cancelled = AbortSignal.any([signal, ctx.abort])
        const timer = AbortSignal.timeout(timeout)
        const active = AbortSignal.any([cancelled, timer])
        const deadline = !development || grant?.checkOnly
          ? {milliseconds: timeout, expired: () => timer.aborted && !cancelled.aborted, cancelled}
          : undefined
        try {
          const completed = await run(
            dir,
            development?.request ?? verification ?? { op: "bash", command: params.command },
            active,
            ctx.sessionID,
            allowed,
            MAX_LINES,
            grant,
            undefined,
            verification && dir.target === root ? sourceCheckpoint(ctx, root, params.command.trim()) : undefined,
            undefined,
            (verification || sqliteModule(params.command)) && dir.target === root ? ctx.extra?.immutableInputs as ImmutableInputs | undefined : undefined,
            deadline,
          )
          cancelled.throwIfAborted()
          return completed
        } catch (error) {
          if (!deadline?.expired() || !(error instanceof Error) || !["AbortError", "TimeoutError"].includes(error.name)) throw error
          // Workspace projection can reach the deadline before a process exists.
          const artifact = await createOutput(ctx.sessionID)
          await using handle = artifact.handle
          const notice = "The command reached its " + timeout + " ms time limit before a result was available."
          await handle.writeFile(notice + "\n")
          cancelled.throwIfAborted()
          return {exit: 124, timedOut: true, timeoutMs: timeout, outputPath: artifact.file, truncated: false,
            publicObservation: notice, byteLength: Buffer.byteLength(notice) + 1, returnedLines: 1, output: notice + "\nFull output saved to: " + artifact.file}
        }
      })
      return {
        title: params.sqliteSchema ? params.command + (params.sqliteSchema.unsupportedCli ? " (schema and documented CLI rejection: " + params.sqliteSchema.unsupportedCli.file + ", database version " + params.sqliteSchema.unsupportedCli.version + ")" : " (SQLite schema requirements)") : params.instrumentation ? params.command + " (UndefinedBehaviorSanitizer)" : params.command,
        metadata: { ...result, ...(params.instrumentation && { instrumentation: params.instrumentation }), ...(params.sqliteSchema && {sqliteSchema:params.sqliteSchema}) },
        output: result.output + (result.exit === 0 ? "" : `\nCommand exited with ${result.exit}`),
      }
    }),
  )
}

type Search = {
  path?: string
  pattern: string
  include?: string
  context?: number
  literal?: boolean
  ignoreCase?: boolean
  limit?: number
}

export function search(id: "glob" | "grep", root: string, params: Search, ctx: Tool.Context) {
  return Effect.scoped(
    Effect.gen(function* () {
      const base = relative(root, params.path ?? root)
      const dir = yield* Effect.acquireRelease(
        Effect.promise(() => directory(root)),
        (value) => Effect.promise(() => value.handle.close()),
      )
      const allowed = ctx.filesystem?.read
      if (!allowed || ctx.filesystem?.root !== root) throw new Error("No current session filesystem authority")
      const pattern =
        id === "glob" && params.pattern.startsWith("/") ? path.relative(root, params.pattern) : params.pattern
      if (id === "glob" && (pattern.startsWith("/") || pattern.split("/").includes("..")))
        throw new Error("Glob pattern is outside the workspace")
      yield* ctx.ask({
        permission: id,
        patterns: [params.pattern],
        always: [],
        metadata: { path: base, pattern: params.pattern },
      })
      const result = yield* Effect.promise((signal) =>
        run(
          dir,
          {
            op: id,
            pattern,
            base,
            include: params.include ?? "",
            context: params.context ?? 0,
            literal: params.literal ?? false,
            ignoreCase: params.ignoreCase ?? false,
          },
          AbortSignal.any([signal, ctx.abort, AbortSignal.timeout(120000)]),
          ctx.sessionID,
          allowed,
          params.limit ?? 100,
        ),
      )
      if (result.exit !== 0)
        throw new Error(`Workspace ${id} failed (exit ${result.exit}). Results are unknown. ${result.output}`)
      const { output, ...metadata } = result
      return { title: params.pattern, metadata, output: output || "No matches" }
    }),
  )
}
