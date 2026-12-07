import { checkFault } from "./check-context"
import path from "node:path"
import { Effect, Semaphore } from "effect"
import type { Tool } from "@/tool/tool"
import type { Check } from "./evidence"
import { diagnostic } from "./recovery"

type Declared = {name: string; command: string}
export function workerCheckScope(tool: string, args: Record<string, unknown>, checks: readonly Declared[], directory: string) {
  if (tool === "background_process" && args.action === "verify_project") return { checks, kind: "suite" as const }
  const kind = tool === "bash" ? "shell" : tool === "background_process" && args.action === "verify" ? "process" : undefined
  if (!kind || typeof args.command !== "string") return
  if (args.workdir !== undefined && (typeof args.workdir !== "string" || path.resolve(directory, args.workdir) !== directory)) return
  const command = args.command.trim()
  const selected = checks.filter(check => check.command === command)
  if (selected.length) return { checks: selected, kind }
}

export function workerVerification() {
  const lock = Semaphore.makeUnsafe(1)
  const failures = new Map<string, { checkpoint?: string; diagnostic: string }>()
  return (checkpoint: Effect.Effect<string | undefined>, execute: Effect.Effect<Tool.ExecuteResult>,
    scope: NonNullable<ReturnType<typeof workerCheckScope>>, directory?: string) =>
    lock.withPermits(1)(Effect.gen(function* () {
      const before = yield* checkpoint
      const commands = scope.checks.map(check => check.command)
      if (scope.kind === "suite") commands.push("") // Suite-level failures include immutable inputs and parallel integration.
      for (const command of commands) {
        const prior = failures.get(command)
        if (!prior || before !== prior.checkpoint) continue
        const reason = before ? "unchanged checkpoint " + before : "unavailable checkpoint"
        const output = "Repeated project verification request (" + reason + "). Returning the failure to the parent.\n" + prior.diagnostic
        return { title: "Worker verification returned to parent", output, metadata: { workerVerificationStopped: true } }
      }
      const result = yield* execute
      const code = scope.kind === "shell" ? result.metadata.exit : result.metadata.exitCode
      let checks = result.metadata.checks as Check[] | undefined
      if (scope.kind !== "suite" && (typeof code === "number" || result.metadata.timedOut === true)) {
        const status = result.metadata.timedOut === true ? "Check timed out" : "Exit code " + code
        checks = [{ name: scope.checks[0].name, passed: code === 0 && !result.metadata.timedOut, output: status + "\n" + result.output }]
      }
      const failed = checks?.find(check => !check.passed)
      if (!failed) return result
      const command = scope.checks.find(check => check.name === failed.name)?.command ?? ""
      const message = (command || failed.name) + "\n" + failed.output.split("\n", 1)[0] + "\n" + diagnostic(failed).slice(-2600) +
        "\nInspect the failing command and relevant source, then make a distinct correction before verifying again, or report the blockage to the parent."
      const after = yield* checkpoint
      if (before === after) failures.set(command, { checkpoint: before, diagnostic: message })
      const fault = directory && checkFault(failed.name, failed.raw ?? failed.output, directory, before)
      return { ...result, metadata: { ...result.metadata, workerVerificationFailed: true, ...(fault ? { workerCheckFault: fault } : {}) }, output: result.output + "\n" + message }
    }))
}
