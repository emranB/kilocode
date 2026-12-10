import { createHash } from "node:crypto"
import path from "node:path"
import { Effect, Schema } from "effect"
import type { Tool } from "@/tool/tool"
import { evaluateCandidateCheck } from "./candidate-check"
import { registeredParentChecks, requestsPublicTest } from "./edit-build"
import { directory, projection } from "./filesystem"
import type { ImmutableInputs } from "./immutable-inputs"
import { run } from "./process"
import { lostPublicCall } from "./public-call"
import { captureFile } from "./worker-checkpoint"
import { validateWorkerPlan, workerCheck, WorkerPlan } from "./worker-scope"

const hash = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex")

function scopedTest(text: string, file: string, immutable: ImmutableInputs) {
  try {
    const plan = Schema.decodeUnknownSync(WorkerPlan)(JSON.parse(text).parallel)
    validateWorkerPlan(plan)
    const branch = plan.branches.find((b) => b.files.length === 1 && b.files[0] === file)
    if (!branch) return
    const args = plan.plans[branch.name]
    if (args.length !== 3 || args[1] !== "--test") return
    const caller = workerCheck(args),
      command = args.join(" ")
    if (immutable[caller] && registeredParentChecks(text)?.has(command)) return { args, caller, command }
  } catch {
    /* Only a valid and explicitly registered parent command applies. */
  }
}

// The first parent change to a single-file worker scope can discard behavior
// the workspace still has, even when the independent worker never published.
export function compareFirstEdit(ctx: Tool.Context, root: string, file: string, before: Buffer, after: Buffer) {
  return Effect.gen(function* () {
    const immutable = ctx.extra?.immutableInputs as ImmutableInputs | undefined
    const allowed = ctx.filesystem?.read
    if (
      process.platform !== "linux" ||
      !allowed ||
      ctx.filesystem?.root !== root ||
      !immutable?.["sovereign.verify.json"] ||
      immutable[file] ||
      before.equals(after) ||
      before.length > 65536 ||
      after.length > 65536 ||
      after.includes(0) ||
      !Buffer.from(after.toString("utf8")).equals(after)
    )
      return
    const user = ctx.messages.findLast((m) => m.info.role === "user")
    if (!user?.parts.some((p) => p.type === "text" && !p.synthetic && requestsPublicTest(p.text))) return
    const tools = ctx.messages
      .filter((m) => m.info.role === "assistant" && m.info.parentID === user.info.id)
      .flatMap((m) => m.parts.filter((p) => p.type === "tool"))
    const workers = tools.findLast(
      (p) =>
        p.tool === "background_process" &&
        p.state.status === "completed" &&
        p.state.input.action === "verify_parallel" &&
        p.state.metadata?.parallel?.directory === root,
    )
    const verdict = workers?.state.status === "completed" ? workers.state.metadata.parallel : undefined
    if (
      verdict &&
      (verdict.status !== "branch-failed" || verdict.resumable !== false || !verdict.editableFiles?.includes(file))
    )
      return
    if (
      tools.some(
        (p) =>
          ["edit", "write"].includes(p.tool) &&
          p.state.status === "completed" &&
          p.state.metadata?.filepath === path.resolve(root, file),
      )
    )
      return
    if (!Object.keys(immutable).every((f) => allowed(path.join(root, f)))) return
    const manifest = yield* Effect.promise(() => captureFile(root, "sovereign.verify.json", false))
    if (!manifest.content || manifest.file?.sha !== immutable["sovereign.verify.json"]) return
    const selected = scopedTest(manifest.content, file, immutable)
    if (!selected || (verdict && !verdict.commands.includes(selected.command))) return
    const { command, caller, args } = selected
    const baseHash = hash(before)
    if (
      tools.some(
        (p) =>
          p.tool === "bash" &&
          p.state.status === "completed" &&
          p.state.metadata.checkedSource?.root === root &&
          p.state.metadata.checkedSource.command === command &&
          p.state.metadata.checkedSource.files[file] === baseHash,
      )
    )
      return
    const source = yield* Effect.promise(() => captureFile(root, caller, false))
    if (source.file?.sha !== immutable[caller] || !source.content) return
    const publicSource = source.content
    yield* ctx.ask({
      permission: "bash",
      patterns: [command],
      always: [],
      metadata: {
        command,
        workdir: root,
        confinement: "Compare the original and proposed file in disposable workspaces using the same public test.",
        file,
        baseHash,
        proposalHash: hash(after),
        disableAlways: true,
      },
    })
    ctx.abort.throwIfAborted()
    const comparison = yield* Effect.promise(async (signal) => {
      const timeout = AbortSignal.timeout(15000)
      const active = AbortSignal.any([ctx.abort, signal, timeout])
      try {
        await using dir = await directory(root)
        await using stage = await projection(dir, active, allowed)
        const verify = () =>
          run(
            dir,
            { op: "verify", args: args.slice(1) },
            active,
            ctx.sessionID,
            allowed,
            undefined,
            undefined,
            undefined,
            undefined,
            stage,
          )
        type Checked = Awaited<ReturnType<typeof verify>>
        const reports: { baseline?: Checked; proposal?: Checked } = {}
        const plan = {
          session: ctx.sessionID,
          user: user.info.id,
          root,
          command,
          file,
          baseHash,
          immutable,
          contents: [after.toString("utf8")],
        }
        await evaluateCandidateCheck(
          plan,
          stage.handle.fd,
          async () => {
            reports.proposal = await verify()
            return reports.proposal
          },
          active,
          async () => {
            reports.baseline = await verify()
            return reports.baseline.exit === 1 && reports.baseline.output.includes("  code: 'ERR_ASSERTION'")
          },
        )
        const { baseline, proposal } = reports
        if (!baseline || !proposal) return
        const loss = lostPublicCall(root, caller, publicSource, baseline, proposal)
        return {
          file,
          command,
          caller,
          callerHash: immutable[caller],
          baseHash,
          proposalHash: hash(after),
          baseline: { receipt: baseline.outputPath, exit: baseline.exit, failure: baseline.contract?.failure },
          proposal: { receipt: proposal.outputPath, exit: proposal.exit, failure: proposal.contract?.failure },
          loss,
        }
      } catch (e) {
        ctx.abort.throwIfAborted()
        signal.throwIfAborted()
        if (!timeout.aborted) throw e
      }
    })
    ctx.abort.throwIfAborted()
    if (comparison) {
      for (const input of [caller, "sovereign.verify.json"]) {
        const current = yield* Effect.promise(() => captureFile(root, input, false))
        if (current.file?.sha !== immutable[input]) throw new Error("Public verification input changed: " + input)
      }
    }
    if (comparison?.loss) {
      const { test, line, assertionLine } = comparison.loss
      yield* ctx.metadata({ metadata: { publicComparison: comparison } })
      const reason = comparison.proposal.failure ? " " + comparison.proposal.failure : ""
      throw new Error(
        `Public test ${JSON.stringify(test)} with ${command} reached ${caller}:${assertionLine} on the original file. ` +
          `The proposed file stopped at a previously completed call at ${caller}:${line}.${reason} ` +
          "Both checks failed. The proposed change was not saved.",
      )
    }
    return comparison
  })
}
