import path from "node:path"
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
import * as Checklist from "../sovereign/checklist"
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

export const run = Effect.fnUntraced(function* (input: {
  state: Checklist.Checklist
  user: MessageV2.User
  prior: MessageV2.WithParts[]
  handle: SessionProcessor.Handle
  sessions: Session.Interface
  tools: StreamInput["tools"]
  agent: Agent.Info
  model: Provider.Model
  session: Session.Info
  checkpoint: Effect.Effect<string | undefined>
  covers: (tree: string, files: string[]) => Effect.Effect<boolean>
  validate: () => Promise<void>
  paused: boolean
  last: boolean
}) {
  const { state, handle, sessions, user, model, tools } = input
  const { sessionID } = user
  const messageID = handle.message.id
  const finish = (text: string, blocked = false) =>
    Effect.gen(function* () {
      if (blocked) {
        state.status = "blocked"
        state.reason = text
      }
      if (!input.paused) yield* Effect.promise(() => Checklist.save(state))
      yield* sessions.updatePart({ id: PartID.ascending(), sessionID, messageID, type: "text", text })
      handle.message.finish = "stop"
      handle.message.time.completed ??= Date.now()
      yield* sessions.updateMessage(handle.message)
      return blocked ? ("blocked" as const) : ("done" as const)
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
  if (problem) return yield* finish("Checklist blocked. " + problem, true)
  if (!item) {
    state.status = "completed"
    return yield* finish("All checklist items have passing receipts on this checkpoint.")
  }
  if (KiloSessionPromptQueue.hasFollowup(sessionID))
    return yield* finish("Checklist paused for the queued request.", true)
  const prior = input.prior.filter((row) => row.info.role === "assistant" && row.info.parentID === user.id)
  const previous = prior.at(-1)
  const settle = (row: MessageV2.WithParts) =>
    Effect.gen(function* () {
      const snapshot = yield* input.checkpoint
      if (snapshot && !(yield* input.covers(snapshot, [...item.files, ...item.read])))
        return yield* finish("Checklist blocked. The workspace checkpoint does not cover the current item files.", true)
      const report = yield* Effect.tryPromise(() => Checklist.verify(state, row, snapshot)).pipe(
        Effect.catch((error) =>
          Effect.logWarning("Checklist receipt unavailable", { error }).pipe(Effect.as(undefined)),
        ),
      )
      if (report) return yield* finish(report)
      return yield* finish(
        "Checklist blocked. The public check has no matching passing receipt on the current checkpoint.",
        true,
      )
    })
  if (
    previous?.info.role === "assistant" &&
    (previous.info.error || previous.parts.some((p) => p.type === "tool" && p.state.status !== "completed"))
  )
    return yield* finish("The previous checklist attempt stopped. Send “Continue checklist” to retry.", true)
  if (previous?.parts.some((p) => p.type === "tool" && p.tool === "bash")) return yield* settle(previous)
  const changed =
    item.files.length === 1 &&
    previous?.parts.some((p) => p.type === "tool" && p.state.status === "completed" && p.state.metadata.committedWrite)
  const history = yield* MessageV2.toModelMessagesEffect(prior, model)
  const result = yield* handle.process({
    user: { ...user, system: undefined },
    agent: input.agent,
    sessionID,
    model,
    permission: KiloSessionPrompt.guardPermissions(input),
    tools,
    system: [
      "Implement only this approved checklist item. Read its relevant source, make the permitted change and run its exact public check.",
    ],
    messages: [
      {
        role: "user",
        content:
          Checklist.instruction(item) +
          (item.attempt ? "\nPrevious check attempt: " + JSON.stringify(item.attempt) : ""),
      },
      ...history,
    ],
    localBuild: changed && tools.bash ? { id: ulid(), input: { command: item.check, workdir: state.root } } : undefined,
  })
  const parts = yield* MessageV2.parts(messageID)
  if (
    result === "stop" ||
    handle.message.error ||
    KiloSessionPromptQueue.hasFollowup(sessionID) ||
    parts.some((p) => p.type === "tool" && p.state.status === "error")
  )
    return yield* finish(
      "Checklist blocked. The item stopped or a tool failed. Inspect the receipt before retrying.",
      true,
    )
  if (parts.some((p) => p.type === "tool" && p.tool === "bash")) return yield* settle({ info: handle.message, parts })
  if (result === "compact" || input.last || !parts.some((p) => p.type === "tool"))
    return yield* finish(
      "Checklist item remains pending without a passing public check. Send “Continue checklist” to retry.",
      true,
    )
  return "retry" as const
})
