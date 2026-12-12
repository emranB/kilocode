import path from "node:path"
import { Effect } from "effect"
import type { Tool } from "@/tool/tool"
import { mutationTools } from "@/kilocode/session/unchanged-mutations"
import { editRevisionKey } from "./observed-lines"
import { relative } from "./filesystem"
import { captureFile } from "./worker-checkpoint"

// Only a native missing-anchor error can issue this receipt. A denial, provider
// retry or changed selector goes through the normal tool and permission path.
const rejectStaleEdit = Effect.fnUntraced(function* (args: Record<string, unknown>, ctx: Tool.Context) {
  const fs = ctx.filesystem
  if (!fs?.editCheckpoint || fs.intent || fs.scope || !ctx.extra?.workerAuthority ||
      typeof args.filePath !== "string" || typeof args.oldString !== "string" || typeof args.newString !== "string" ||
      (args.replaceAll !== undefined && typeof args.replaceAll !== "boolean") ||
      (args.expectedSourceHash !== undefined && typeof args.expectedSourceHash !== "string") ||
      Object.keys(args).some(key => !["filePath", "oldString", "newString", "replaceAll", "expectedSourceHash"].includes(key))) return
  const owner = ctx.messages.findLast(row => row.info.role === "user")?.info
  if (!owner || owner.sessionID !== ctx.sessionID) return
  const file = relative(fs.root, args.filePath)
  for (let n = ctx.messages.length - 1; n >= 0; n--) {
    const { info, parts } = ctx.messages[n]
    if (info.role !== "assistant" || info.parentID !== owner.id || info.sessionID !== ctx.sessionID) continue
    for (let i = parts.length - 1; i >= 0; i--) {
      const part = parts[i]
      if (part.type !== "tool" || !mutationTools.has(part.tool)) continue
      const state = part.state
      if (part.tool !== "edit" || state.status !== "error" || state.metadata?.permissionDecision) return
      if (state.metadata?.staleEditReplay) continue
      const prior = state.metadata?.rejectedAnchor
      if (prior?.file !== file || prior.authority !== ctx.extra.workerAuthority ||
          editRevisionKey(file, prior.hash, args, prior.crlf) !== prior.key) return
      const start = parts.slice(0, i).findLast(p => p.type === "step-start" || p.type === "step-finish")
      const end = parts.slice(i + 1).find(p => p.type === "step-start" || p.type === "step-finish")
      if (start?.type !== "step-start" || !start.snapshot || end?.type !== "step-finish" || end.snapshot !== start.snapshot) return
      const full = path.join(fs.root, file)
      if (!fs.read(full) || !fs.packageWrite?.(full) || (yield* fs.editCheckpoint) !== end.snapshot) return
      // Snapshots may omit ignored files. Check the bound target as well before suppressing the call.
      const current = yield* Effect.promise(() => captureFile(fs.root, file, false).catch(() => undefined))
      ctx.abort.throwIfAborted()
      if (current?.file?.sha !== prior.hash) return
      yield* ctx.metadata({ metadata: { staleEditReplay: part.id } })
      throw new Error("Repeated stale edit skipped before dispatch for " + file + " at " + end.snapshot +
        " (original receipt " + part.id + "). Use a different exact anchor from the current source.\n" + state.error)
    }
  }
})

// Resolve the final plugin-adjusted arguments inside the regular tool sandbox.
export function dispatchEdit<A, E, R>(args: Record<string, unknown>, ctx: Tool.Context, execute: () => Effect.Effect<A, E, R>) {
  return Effect.andThen(rejectStaleEdit(args, ctx), execute)
}
