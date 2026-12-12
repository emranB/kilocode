import { createHash } from "node:crypto"
import path from "node:path"
import { Effect, Schema } from "effect"
import { InstanceState } from "@/effect/instance-state"
import type { MessageV2 } from "@/session/message-v2"
import * as Tool from "@/tool/tool"
import { openReadable, protectedName, relative } from "./filesystem"

function planParts(messages: MessageV2.WithParts[], user: MessageV2.User) {
  return messages
    .filter(
      ({ info }) =>
        info.role === "assistant" &&
        info.parentID === user.id &&
        info.agent === "plan" &&
        info.sessionID === user.sessionID,
    )
    .flatMap((message) => message.parts)
}

export function submittedPlan(messages: MessageV2.WithParts[], user: MessageV2.User, root: string) {
  if (user.agent !== "plan") return
  const exit = planParts(messages, user).findLast(
    (part) => part.type === "tool" && part.tool === "plan_exit" && part.state.status === "completed",
  )
  if (exit?.type !== "tool" || exit.state.status !== "completed") return
  const { plan, sha256, root: directory } = exit.state.metadata
  if (directory === root && typeof plan === "string" && typeof sha256 === "string") return { plan, sha256 }
}

export async function verifyPlan(root: string, plan: string, sha256: string) {
  const name = relative(root, plan)
  if (!name.endsWith(".md") || name.split(path.sep).some(protectedName))
    throw new Error("A workspace Markdown plan is required")
  await using handle = await openReadable(root, path.join(root, name))
  const hash = createHash("sha256")
  const chunk = Buffer.alloc(65536)
  let nonempty = false
  for (;;) {
    const { bytesRead } = await handle.read(chunk, 0, chunk.length, null)
    if (!bytesRead) break
    hash.update(chunk.subarray(0, bytesRead))
    nonempty ||= !!chunk.toString("utf8", 0, bytesRead).trim()
  }
  if (!nonempty || hash.digest("hex") !== sha256) throw new Error("The saved plan differs from the approved write")
}

export const ConfinedPlanExit = Tool.define(
  "plan_exit",
  Effect.succeed({
    description: "Submit the exact Markdown file saved in this planning turn for user review.",
    parameters: Schema.Struct({ path: Schema.String }),
    execute: (params: { path: string }, ctx: Tool.Context) =>
      Effect.gen(function* () {
        const instance = yield* InstanceState.context
        const root = instance.directory
        if (ctx.agent !== "plan" || ctx.filesystem?.root !== root) throw new Error("No planning workspace grant")
        const plan = relative(root, params.path)
        const file = path.join(root, plan)
        if (!ctx.filesystem.read(file)) throw new Error("No read grant for the submitted plan")
        const user = ctx.messages.findLast((message) => message.info.role === "user")?.info
        if (user?.role !== "user" || user.sessionID !== ctx.sessionID || user.agent !== "plan")
          throw new Error("No current Plan turn")
        const write = planParts(ctx.messages, user).findLast(
          (part) =>
            part.type === "tool" &&
            ["write", "edit"].includes(part.tool) &&
            part.state.status === "completed" &&
            part.state.metadata.filepath === file &&
            part.state.metadata.committedWrite,
        )
        const sha256 =
          write?.type === "tool" && write.state.status === "completed" && write.state.metadata.committedWrite.after
        if (typeof sha256 !== "string") throw new Error("Save the submitted plan with an authorized Plan write first")
        yield* ctx.ask({
          permission: "plan_exit",
          patterns: [plan],
          always: [],
          metadata: { filepath: file, disableAlways: true },
        })
        yield* Effect.promise(() => verifyPlan(root, plan, sha256))
        return {
          title: "Planning complete",
          output: `Plan is ready at ${plan}. Ending planning turn.`,
          // Ordinary clients resolve relative display paths from the worktree.
          metadata: { plan: instance.worktree === root || instance.worktree === "/" ? plan : file, sha256, root },
        }
      }),
  }),
)
