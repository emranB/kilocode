import { failedTestWatchdog } from "@/kilocode/sovereign/failed-test-watchdog"
import { changedInput, type ImmutableInputs } from "@/kilocode/sovereign/immutable-inputs"
import { BackgroundProcess } from "@/kilocode/background-process"
import { Tool } from "@/tool/tool"
import { FSUtil } from "@opencode-ai/core/fs-util"
import { containsPath } from "@/project/instance-context"
import { InstanceState } from "@/effect/instance-state"
import { Instance } from "@/kilocode/instance"
import { KiloSession } from "@/kilocode/session"
import { SessionID } from "@/session/schema"
import { PositiveInt } from "@opencode-ai/core/schema"
import { Effect, Schema } from "effect"
import { enabled as sandboxed } from "@kilocode/sandbox"
import { hasRetainedParallel, verifyParallel } from "@/kilocode/sovereign/parallel"
import { type Check, evidence, experiment } from "@/kilocode/sovereign/evidence"
import DESCRIPTION from "./background-process.txt"
import path from "path"
import { readFile, realpath } from "node:fs/promises"

const Action = Schema.Literals(["start", "monitor", "verify", "verify_project", "verify_parallel", "list", "status", "logs", "stop", "stop_all", "restart"])
type Action = Schema.Schema.Type<typeof Action>

const MONITOR_LINES = 200
const MONITOR_LINES_MIN = 1
const MONITOR_LINES_MAX = 1_000
const MONITOR_TIMEOUT_MS = 120_000
const MONITOR_TIMEOUT_MIN_MS = 5_000
const MONITOR_TIMEOUT_MAX_MS = 600_000
const MONITOR_POLL_MS = 200

const STOPPED: readonly BackgroundProcess.Status[] = ["exited", "failed", "stopped", "stopping"]

export const Params = Schema.Struct({
  action: Action.annotate({ description: "Operation to perform" }),
  command: Schema.optional(Schema.String).annotate({
    description: "Required for start, monitor, and verify. Command to run as a tracked background process.",
  }),
  id: Schema.optional(BackgroundProcess.ID.annotate({ description: "Required for status, logs, stop, and restart" })),
  workdir: Schema.optional(Schema.String).annotate({
    description: "Working directory for start, monitor, and verify. Defaults to the project directory.",
  }),
  description: Schema.optional(Schema.String).annotate({ description: "Short label shown in the sidebar" }),
  ready: Schema.optional(BackgroundProcess.Ready).annotate({
    description: "Optional readiness probe for start, monitor, and verify",
  }),
  lines: Schema.optional(PositiveInt).annotate({
    description: `For monitor: maximum output lines to capture (default ${MONITOR_LINES}, clamped to ${MONITOR_LINES_MIN}..${MONITOR_LINES_MAX})`,
  }),
  timeout: Schema.optional(PositiveInt).annotate({
    description: `For monitor: wall-time cap in milliseconds (default ${MONITOR_TIMEOUT_MS}, clamped to ${MONITOR_TIMEOUT_MIN_MS}..${MONITOR_TIMEOUT_MAX_MS})`,
  }),
  inherit: Schema.optional(Schema.Boolean).annotate({
    description: "For subagents only: transfer the process to the parent session when this session ends",
  }),
  resumeParallel: Schema.optional(Schema.Boolean).annotate({
    description: "For verify_parallel, reuse verified worker changes with the current workspace candidate.",
  }),
  persistent: Schema.optional(Schema.Boolean).annotate({
    description: "Keep the process running and manageable after the session or Kilo exits",
  }),
}).check(
  Schema.makeFilter(
    (params: {
      action: Action
      command?: string
      id?: BackgroundProcess.ID
      inherit?: boolean
      persistent?: boolean
      resumeParallel?: boolean
    }) => {
      if (params.resumeParallel && params.action !== "verify_parallel") {
        return "resumeParallel is only valid for verify_parallel"
      }
      if (params.action === "start") {
        if (params.inherit && params.persistent) return "inherit and persistent cannot be combined"
        if (params.command?.trim()) return undefined
        return "command is required when action is start"
      }
      if (params.inherit || params.persistent) return "inherit and persistent are only valid when action is start"
      if (params.action === "monitor" || params.action === "verify") {
        if (params.command?.trim()) return undefined
        return "command is required for monitor or verify"
      }
      if (params.action === "list" || params.action === "stop_all" || params.action === "verify_project" || params.action === "verify_parallel") return undefined
      if (params.id) return undefined
      return "id is required when action is status, logs, stop, or restart"
    },
  ),
)
export type Params = Schema.Schema.Type<typeof Params>

type Reason = "exit" | "lines" | "time"

type Meta = {
  parallel?: object
  processID?: BackgroundProcess.ID
  status?: BackgroundProcess.Status
  count?: number
  output?: string
  reason?: Reason
  lines?: number
  portReleased?: boolean
  outputPath?: string
  checks?: Check[]
}

function title(info: BackgroundProcess.Info) {
  return info.description ?? info.command
}

function last(text: string) {
  const lines = text.trim().split(/\r?\n/).filter(Boolean)
  return lines.at(-1) ?? ""
}

function format(info: BackgroundProcess.Info) {
  return [
    `id: ${info.id}`,
    `status: ${info.status}`,
    info.pid ? `pid: ${info.pid}` : undefined,
    `cwd: ${info.cwd}`,
    `command: ${info.command}`,
    info.shell ? `shell: ${info.shell}` : undefined,
    `lifetime: ${info.lifetime}`,
    last(info.output) ? `last_output: ${last(info.output)}` : undefined,
  ]
    .filter(Boolean)
    .join("\n")
}

function invalid(action: Action, message: string) {
  return {
    title: "Invalid background process input",
    output: `${message} for action: ${action}`,
    metadata: {},
  }
}

function missing(id: BackgroundProcess.ID) {
  return {
    title: "Background process not found",
    output: `Background process not found: ${id}`,
    metadata: { processID: id },
  }
}

function pattern(ready?: BackgroundProcess.Ready) {
  if (!ready?.pattern) return
  try {
    new RegExp(ready.pattern)
  } catch (err) {
    return `Invalid ready pattern: ${err instanceof Error ? err.message : String(err)}`
  }
}

function clamp(value: number | undefined, min: number, max: number, fallback: number) {
  if (value == null) return fallback
  if (value < min) return min
  if (value > max) return max
  return value
}

/** Keep at most the last `limit` lines of the process output. */
function capture(text: string, limit: number) {
  const rows = text.replace(/\r\n/g, "\n").split("\n")
  if (rows.at(-1) === "") rows.pop()
  const total = rows.length
  return {
    output: total > limit ? rows.slice(total - limit).join("\n") : rows.join("\n"),
    lines: total < limit ? total : limit,
    reached: total >= limit,
  }
}

function trailer(
  reason: Reason,
  status: BackgroundProcess.Status,
  id: BackgroundProcess.ID,
  cap: number,
  timeout: number,
) {
  const detail =
    reason === "exit"
      ? `process ${status}`
      : reason === "lines"
        ? `reached the ${cap}-line cap; the process is still running`
        : `reached the ${timeout} ms wall-time cap; the process is still running`
  return [
    `[monitor stopped: ${detail}]`,
    `process id: ${id}`,
    `Use this tool with action "logs", "status", or "stop" to follow up.`,
  ].join("\n")
}

function monitor(params: Params, ctx: Tool.Context<Meta>, info: BackgroundProcess.Info) {
  const cap = clamp(params.lines, MONITOR_LINES_MIN, MONITOR_LINES_MAX, MONITOR_LINES)
  const timeout = clamp(params.timeout, MONITOR_TIMEOUT_MIN_MS, MONITOR_TIMEOUT_MAX_MS, MONITOR_TIMEOUT_MS)
  const deadline = Date.now() + timeout
  return Effect.gen(function* () {
    let pushed = ""
    const outcome = yield* Effect.raceFirst(
      Effect.gen(function* () {
        while (true) {
          const current = yield* Effect.promise(() => BackgroundProcess.get(info.id))
          const status = current?.status ?? "stopped"
          const captured = capture(current?.output ?? "", cap)
          if (captured.output !== pushed) {
            pushed = captured.output
            yield* ctx.metadata({ metadata: { output: pushed } })
          }
          const reason: Reason | undefined = !current
            ? "exit"
            : STOPPED.includes(status)
              ? "exit"
              : captured.reached
                ? "lines"
                : Date.now() >= deadline
                  ? "time"
                  : undefined
          if (reason) return { reason, status, lines: captured.lines, output: captured.output }
          yield* Effect.sleep(`${MONITOR_POLL_MS} millis`)
        }
      }).pipe(Effect.map((result) => ({ kind: "stopped" as const, result }))),
      Effect.callback<{ kind: "abort" }>((resume) => {
        const abort = () => resume(Effect.succeed({ kind: "abort" as const }))
        if (ctx.abort.aborted) return abort()
        ctx.abort.addEventListener("abort", abort, { once: true })
        return Effect.sync(() => ctx.abort.removeEventListener("abort", abort))
      }),
    )
    if (outcome.kind === "abort") return yield* Effect.interrupt
    const { reason, status, lines, output } = outcome.result
    const note = trailer(reason, status, info.id, cap, timeout)
    return {
      title: `Monitor: ${title(info)}`,
      output: output ? `${output}\n\n${note}` : note,
      metadata: { processID: info.id, status, reason, lines },
    }
  })
}

function verify(params: Params, info: BackgroundProcess.Info, configured = false) {
  const timeout = configured && params.timeout === undefined ? undefined :
    clamp(params.timeout, MONITOR_TIMEOUT_MIN_MS, MONITOR_TIMEOUT_MAX_MS, MONITOR_TIMEOUT_MS)
  const deadline = timeout === undefined ? undefined : Date.now() + timeout
  const watchdog = configured ? failedTestWatchdog(info.command, undefined, info.cwd) : undefined
  return Effect.scoped(Effect.gen(function* () {
    const instance = yield* InstanceState.context
    // Cancellation can run after the caller leaves the workspace context.
    yield* Effect.addFinalizer(() => Effect.promise(() => Instance.restore(instance, async () => {
      const current = await BackgroundProcess.get(info.id)
      if (current && !STOPPED.includes(current.status)) await BackgroundProcess.stop(info.id)
    })))
    while (true) {
      const current = yield* Effect.promise(() => BackgroundProcess.get(info.id))
      const stalled = current && !STOPPED.includes(current.status) && current.outputBytes !== undefined
        ? watchdog?.inspect(current.outputBytes, () => current.output, performance.now()) : undefined
      if (!current || STOPPED.includes(current.status) || stalled || (deadline !== undefined && Date.now() >= deadline)) {
        const timedOut = !!current && !STOPPED.includes(current.status) && !stalled
        if (timedOut || stalled) yield* Effect.promise(() => BackgroundProcess.stop(info.id))
        const final = timedOut || stalled ? yield* Effect.promise(() => BackgroundProcess.get(info.id)) : current
        const passed = !stalled && !timedOut && final?.status === "exited" && final.exitCode === 0
        const failure = stalled ?? (current?.exitCode != null ? "exit code " + current.exitCode
          : current && !STOPPED.includes(current.status) ? "timed out after " + timeout + " ms"
          : current?.status ?? "process missing")
        return {
          title: passed ? "Verification passed" : "Verification failed",
          output: (passed ? "PASS (exit code 0)" : "FAIL (" + failure + ")") + "\n" +
            (final ? format(final) + "\n" + final.output : "") +
            (final?.outputPath ? "\nFull output saved to: " + final.outputPath + " (read by lines or byteOffset/byteLimit)" : ""),
          metadata: { processID: info.id, status: final?.status, exitCode: final?.exitCode ?? null, timedOut, ...(stalled && { stalled: true }),
            outputPath: final?.outputPath, outputBytes: final?.outputBytes },
          raw: final?.output ?? current?.output ?? "",
        }
      }
      yield* Effect.sleep("200 millis")
    }
  }))
}

const Checks = Schema.Struct({
  build: Schema.optional(Schema.String),
  test: Schema.optional(Schema.String),
  browser: Schema.optional(Schema.String),
})
const ProjectChecks = Schema.Union([
  Schema.Struct({ success: Checks, verifyUnchanged: Schema.optional(Schema.Boolean), repair: Schema.optional(Schema.Unknown) }),
  Checks,
])

export const projectVerification = Effect.gen(function* () {
  const inst = yield* InstanceState.context
  const file = path.join(inst.directory, "sovereign.verify.json")
  const config = yield* Effect.tryPromise(async () => {
    const resolved = await realpath(file)
    if (!containsPath(resolved, inst)) throw new Error("Project verification file resolves outside the workspace")
    return JSON.parse(await readFile(resolved, "utf8")) as unknown
  }).pipe(Effect.flatMap(Schema.decodeUnknownEffect(ProjectChecks)), Effect.result)
  if (config._tag === "Failure") return
  const nested = "success" in config.success ? config.success : undefined
  const commands: Schema.Schema.Type<typeof Checks> = "success" in config.success ? config.success.success : config.success
  const checks = (["build", "test", "browser"] as const).flatMap((name) => {
    const command = commands[name]?.trim()
    return command ? [{ name, command }] : []
  })
  return { checks, verifyUnchanged: nested?.verifyUnchanged === true, repair: nested?.repair }
})

export const projectChecks = projectVerification.pipe(Effect.map(config => config?.checks))

export function verifyProject(
  ctx: Tool.Context<Meta>,
  approved?: NonNullable<Effect.Success<typeof projectChecks>>,
  isolated?: string,
  partial = false,
  afterIntegration?: () => Effect.Effect<void>,
): Effect.Effect<{title: string; output: string; metadata: Meta}> {
  return Effect.gen(function* () {
    if (yield* sandboxed) return invalid("verify_project", "Project verification is unavailable while the sandbox is enabled")
    const inst = yield* InstanceState.context
    const configured = approved ?? (yield* projectChecks)
    if (!configured) {
      return { title: "Project verification unavailable", output: "Provide a valid sovereign.verify.json in the workspace root.", metadata: {} }
    }
    const inputs = ctx.extra?.immutableInputs as ImmutableInputs | undefined
    const checkInputs = () => inputs && Object.keys(inputs).length
      ? Effect.promise(() => changedInput(isolated ?? (inst.worktree === "/" ? inst.directory : inst.worktree), inputs))
      : Effect.succeed(undefined)
    const checks: NonNullable<Meta["checks"]> = []
    const inputFailure = (file: string) => {
      const output = "Verification input differs from the approved SHA-256 or is unavailable: " + file
      return { title: "Project verification incomplete", output, metadata: { checks: [...checks, {name: "immutable inputs", passed: false, output}] } }
    }
    const before = yield* checkInputs()
    if (before !== undefined) return inputFailure(before)
    const resumed = !partial && !isolated && ctx.agent === "code" && hasRetainedParallel(ctx) ? yield* verifyParallel(ctx, true) : undefined
    if (resumed && "parallel" in resumed.metadata && resumed.title !== "Verified parallel changes applied") {
      const diagnostic = "branchDiagnostic" in resumed && resumed.branchDiagnostic
      checks.push({ name: "parallel integration", passed: false, output: resumed.output,
        ...(typeof diagnostic === "string" && diagnostic && { raw: diagnostic }) })
      return {
        title: "Project verification incomplete",
        output: resumed.output,
        metadata: { checks, ...resumed.metadata },
      }
    }
    // A retained branch can update the workspace before the actual project checks start.
    if (resumed?.title === "Verified parallel changes applied" && afterIntegration) yield* afterIntegration()
    for (const { name, command } of configured) {
      const lookup = ctx.extra?.verifiedCheck as ((name: string, command: string) => Effect.Effect<Check | undefined>) | undefined
      if (lookup && !partial && !isolated && !resumed) {
        const verified = yield* lookup(name, command)
        if (verified?.passed) {
          checks.push({ ...verified, reused: true })
          continue
        }
      }
      yield* ctx.ask({
        permission: "bash",
        patterns: [command],
        always: [command],
        metadata: { command, description: "Verify project " + name },
      })
      const started = Date.now()
      const process = yield* Effect.promise(() => BackgroundProcess.start({
        sessionID: ctx.sessionID,
        command,
        cwd: isolated ?? inst.directory,
        shell: typeof ctx.extra?.shell === "string" ? ctx.extra.shell : undefined,
        description: "Verify project " + name,
      }, true))
      const result = yield* verify({ action: "verify" }, process, true)
      const changed = yield* checkInputs()
      if (changed !== undefined) return inputFailure(changed)
      const passed = result.output.startsWith("PASS (exit code 0)")
      const output = result.output.length <= 6000 ? result.output : result.output.slice(0, 2850) + "\n[Output preview. Read the full receipt below.]\n" + result.output.slice(-3000)
      checks.push({ name, passed, command, elapsedMs: Date.now() - started, processID: process.id, output, outputPath: result.metadata.outputPath,
        outputBytes: result.metadata.outputBytes, ...(result.metadata.stalled && {stalled: true}), ...(experiment() ? {
        raw: result.raw, evidence: evidence(name, result.metadata.exitCode, result.raw, isolated ?? inst.directory, result.metadata.stalled === true),
      } : {}) })
      yield* ctx.metadata({ metadata: { checks: [...checks] } })
      if (!passed) break
    }
    const passed = checks.length > 0 && checks.every((check) => check.passed)
    return {
      title: passed ? "Project verification passed" : "Project verification incomplete",
      output: checks.map((check) => check.name + "\n" + check.output).join("\n\n") || "No project checks are configured.",
      metadata: { checks, ...resumed?.metadata },
    }
  })
}

export const BackgroundProcessTool = Tool.define<typeof Params, Meta, never, "background_process">(
  "background_process",
  Effect.succeed({
    description: DESCRIPTION,
    parameters: Params,
    execute: (params, ctx) =>
      Effect.gen(function* () {
        if (params.action === "verify_project") {
          return yield* verifyProject(ctx)
        }
        if (params.action === "verify_parallel") return yield* verifyParallel(ctx, params.resumeParallel)
        if (params.action === "stop_all") {
          yield* ctx.ask({ permission: "background_process", patterns: ["stop_all"], always: ["stop_all"], metadata: { action: "stop_all" } })
          const results = yield* Effect.promise(() => BackgroundProcess.stopOwned(ctx.sessionID))
          if (!results.length) return { title: "No tracked services", output: "No session-owned managed process was available to stop. No port was verified.", metadata: { count: 0 } }
          const passed = results.every((result) => result.ok)
          return {
            title: passed ? "Session cleanup passed" : "Session cleanup failed",
            output: [
              passed ? "PASS: managed session processes stopped" : "FAIL: session cleanup incomplete",
              ...results.map((result) => result.id + " " + result.detail),
            ].join("\n"),
            metadata: { count: results.length },
          }
        }

        if (params.action === "list") {
          const list = yield* Effect.promise(() => BackgroundProcess.list({ sessionID: ctx.sessionID }))
          return {
            title: "Background processes",
            output: list.length
              ? list.map(format).join("\n\n")
              : "No background processes are available for this session.",
            metadata: { count: list.length },
          }
        }

        if (
          (params.action === "start" || params.action === "monitor" || params.action === "verify" || params.action === "restart") &&
          (yield* sandboxed)
        ) {
          return invalid(params.action, "Background processes are unavailable while the sandbox is enabled")
        }

        if (params.action !== "start" && params.action !== "monitor" && params.action !== "verify") {
          const id = params.id
          if (!id) return invalid(params.action, "Missing id")
          const found = yield* Effect.promise(() => BackgroundProcess.get(id))
          if (!found || (found.sessionID !== ctx.sessionID && found.lifetime !== "persistent")) return missing(id)
          if (params.action === "logs") {
            const logs = yield* Effect.promise(() => BackgroundProcess.logs(id))
            if (!logs) return missing(id)
            return {
              title: `Logs: ${title(found)}`,
              output: logs.output || "(no output)",
              metadata: { processID: found.id, status: found.status },
            }
          }
          if (params.action === "stop") {
            yield* ctx.ask({ permission: "background_process", patterns: ["stop " + id], always: ["stop " + id],
              metadata: { action: "stop", processID: id } })
          }
          const info =
            params.action === "stop"
              ? yield* Effect.promise(() => BackgroundProcess.stop(id))
              : params.action === "restart"
                ? yield* Effect.promise(() => BackgroundProcess.restart(id))
                : found
          if (!info) return missing(id)
          const released = params.action === "stop"
            ? yield* Effect.promise(() => BackgroundProcess.portReleased(id))
            : undefined
          return {
            title: `${params.action}: ${title(info)}`,
            output: format(info) + (released === undefined ? "" : "\nListener released: " + (released ? "yes" : "no")),
            metadata: { processID: info.id, status: info.status, ...(released === undefined ? {} : { portReleased: released }) },
          }
        }

        const command = params.command?.trim()
        if (!command) return invalid(params.action, "Missing command")
        const parent = params.inherit ? KiloSession.resolveParent(ctx.sessionID) : undefined
        const parentID = parent ? SessionID.make(parent) : undefined
        if (params.inherit && !parentID) return invalid(params.action, "inherit requires a subagent session")
        const err = pattern(params.ready)
        if (err) return invalid(params.action, err)
        const inst = yield* InstanceState.context
        const cwd = path.resolve(inst.directory, params.workdir ?? inst.directory)
        if (!containsPath(cwd, inst)) {
          const pattern =
            process.platform === "win32" ? FSUtil.normalizePathPattern(path.join(cwd, "*")) : path.join(cwd, "*")
          yield* ctx.ask({
            permission: "external_directory",
            patterns: [pattern],
            always: [pattern],
            metadata: { command, access: "unknown" },
          })
        }
        yield* ctx.ask({
          permission: "bash",
          patterns: [command],
          always: [command.split(/\s+/, 1)[0] + " *"],
          metadata: { command, description: params.description, action: "start", backgroundProcess: true },
        })

        if (params.action === "verify" && params.ready) return invalid(params.action, "Readiness is only for services")
        const info = yield* Effect.promise(() =>
          BackgroundProcess.start({
            sessionID: ctx.sessionID,
            command,
            cwd,
            description: params.description,
            ready: params.ready,
            shell: typeof ctx.extra?.shell === "string" ? ctx.extra.shell : undefined,
            keepStdin: params.action === "start",
            lifetime: params.persistent ? "persistent" : params.inherit ? "parent" : "session",
            parentID,
          }, params.action === "verify"),
        )
        if (params.action === "verify") return yield* verify(params, info)
        if (params.action === "monitor") return yield* monitor(params, ctx, info)
        const failed = !!(params.ready?.port || params.ready?.pattern) && !info.ready
        const output = failed
          ? "Readiness check failed. Inspect the retained output and repair the launch before retrying.\n\n" + format(info)
          : format(info)
        return {
          title: (failed ? "Readiness failed: " : "Started: ") + title(info),
          output,
          metadata: { processID: info.id, status: info.status },
        }
      }),
  }),
)
