import { createHash } from "node:crypto"
import path from "node:path"
import { jsonSchema, type Tool as AITool } from "ai"
import z from "zod"
import { Context, Effect, Schema, Semaphore } from "effect"
import { InstanceState } from "@/effect/instance-state"
import type { MessageV2 } from "@/session/message-v2"
import * as Tool from "@/tool/tool"
import { declinesWorkspaceTools, namedWorkspaceFiles, turnEvidence } from "../session/mode-continuity"
import { openReadable, protectedName, relative } from "./filesystem"

import { ChecklistFormatError, heading, parseChecklist, type Item } from "./checklist"
import { writeContentError } from "./edit-contract"
import { staleSuppliedRevision } from "./observed-lines"
import { registeredParentChecks } from "./edit-build"

const missingWrite = "Save the submitted plan with an authorized Plan write first"

function revision(metadata: Tool.ExecuteResult["metadata"]) {
  const file = metadata.filepath
  const sha256 = metadata.committedWrite?.after
  if (typeof file === "string" && typeof sha256 === "string") return { file, sha256 }
}

// A catalog belongs to one assistant response. Sibling calls can start before
// the SDK has delivered their tool results to the session processor.
const Batch = Context.Reference<
  | {
      owner: MessageV2.Assistant
      writes: ReadonlyMap<string, string | undefined>
    }
  | undefined
>("kilo/plan/Batch", { defaultValue: () => undefined })

export function planSequence(owner: MessageV2.Assistant) {
  const lock = Semaphore.makeUnsafe(1)
  const writes = new Map<string, string | undefined>()
  return <A extends Tool.ExecuteResult, E, R>(tool: string, target: unknown, execute: Effect.Effect<A, E, R>) => {
    if (tool === "plan_exit") return execute.pipe(Effect.provideService(Batch, { owner, writes }), lock.withPermits(1))
    if (tool !== "write" && tool !== "edit") return execute
    return lock.withPermits(1)(
      Effect.gen(function* () {
        // A failed replacement must not fall back to an older revision in this batch.
        if (typeof target === "string") writes.set(path.resolve(owner.path.cwd, target), undefined)
        const result = yield* execute
        const saved = revision(result.metadata)
        if (saved) writes.set(saved.file, saved.sha256)
        return result
      }),
    )
  }
}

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

// Only the native parser records this marker, after verifying the authorized save.
function formatFailure(parts: MessageV2.Part[], file: string, sha256: string) {
  for (const part of parts) {
    if (part.type !== "tool" || part.tool !== "plan_exit" || part.state.status !== "error") continue
    const rejected = part.state.metadata?.checklistFormat
    if (rejected?.file === file && rejected.sha256 === sha256) return part.state.error
  }
}

// The opening read directive supplies the paths. The model's trace can only
// select from pinned public inputs that the caller can already read.
export function planReadTrace(
  reply: string,
  task: string,
  root: string,
  pins: Record<string, string> | undefined,
  allowed: (file: string) => boolean,
  history: MessageV2.ToolPart[],
) {
  if (reply.length > 16384) return
  const lines = reply.split("\n").map(line => line.trim())
  if (!lines.every(line => /^\[runs read on [\w./ -]+\]$/.test(line))) return
  const directive = /^\s*(?:please\s+)?read (?:the public (?:requirements|checks|files|documents)(?: and checks)? in )?(`[^`\n]+`(?:,\s*`[^`\n]+`)*)\.(?=\s|$)/i.exec(task)
  const restricted = declinesWorkspaceTools(task) || /\b(?:skip|avoid)\s+(?:read|inspect|access)/i.test(task)
  const attempted = new Set(history.flatMap(p => p.tool === "read" && typeof p.state.input.filePath === "string"
    ? [path.resolve(root, p.state.input.filePath)] : []))
  const requested = restricted ? "" : directive?.[1] ?? ""
  const files = namedWorkspaceFiles(requested)
    .filter(name => pins && Object.hasOwn(pins, name) && !name.split("/").some(protectedName) &&
      requested.includes("`" + name + "`") && lines.includes("[runs read on " + name + "]"))
    .map(name => path.resolve(root, name))
    .filter(file => allowed(file) && !attempted.has(file))
  return {
    file: files[0],
    cue(received: boolean) {
      const filePath = files[received ? 1 : 0]
      return "The bracketed reads were assistant text. Send the next native call in tool_calls." +
        (filePath ? "\nCall read with " + JSON.stringify({ filePath }) + ". Inspect the remaining requested context before writing." : "")
    },
  }
}

export function pendingPlan(messages: MessageV2.WithParts[], user: MessageV2.User, reply = "", assigned?: string) {
  let saved: ReturnType<typeof revision>
  let submissionError: string | undefined
  const parts = planParts(messages, user).reverse()
  for (const part of parts) {
    if (part.type !== "tool") continue
    const { tool, state } = part
    // Only a normal model stop can reopen planning. Preserve interrupted tools,
    // denied file operations, dismissed questions and completed submissions.
    if (state.status === "pending" || state.status === "running") return
    if (state.status === "error" && state.metadata?.permissionDecision) return
    if (tool === "question" && (state.status === "error" || state.metadata.dismissed)) return
    if (tool === "write" || tool === "edit") {
      if (state.status !== "completed") return
      const write = revision(state.metadata)
      if (assigned && write?.file !== assigned) continue
      saved = write
      break
    }
    if (tool === "plan_exit") {
      if (state.status !== "error" || (state.error !== missingWrite && !state.metadata?.approval)) return
      submissionError ??= state.error
    }
  }
  // A drafted document in chat is a different recovery stage, never write authority.
  // Ask the provider for one actual call through the already-filtered native catalog.
  const draft = !saved && /^(?:```(?:markdown|md)\s*\n|#{1,6} [^\n]+\n|[ \t]*[-*+] \[ \] \S)/im.test(reply)
  const location = assigned ? JSON.stringify(assigned) : "the path in the Plan File reminder"
  if (draft) return {
    key: "draft-in-chat",
    phase: "draft",
    direction: "Your Markdown is still in chat. Issue a native write now with the complete document in content " +
      `and ${location} in filePath. In verified checklists Files and Read contain only workspace paths. ` +
      "Wait for the native write receipt before submitting for review.",
  }
  const format = saved && formatFailure(parts, saved.file, saved.sha256)
  if (saved && format) return {
    phase: "format",
    base: saved.sha256,
    key: JSON.stringify([saved.file, saved.sha256]),
    direction: format,
  }
  const key = JSON.stringify([saved, submissionError, turnEvidence(messages, user.id).key])
  const direction = saved
    ? "The plan was saved at " + JSON.stringify(saved.file) + ". " +
      (submissionError && submissionError !== missingWrite ? "Address the recorded submission error using permitted tools. " : "") +
      "Submit the saved plan with plan_exit for user review."
    : "No authorized draft write was recorded in this planning turn. A tool call written in chat does not execute. " +
      "Use permitted reads for any missing evidence. When ready, issue a native write with the complete Markdown in content " +
      `and ${location} in filePath. ` +
      "After the write succeeds, call plan_exit with that same path."
  return { key, phase: saved ? "submit" : "inspect", direction: direction + " If a material decision is missing, ask the user directly." }
}

const emptyRevision = createHash("sha256").digest("hex")

export async function isEmptyPlanFile(root: string, file: string) {
  try {
    await using handle = await openReadable(root, file)
    return (await handle.stat()).size === 0
  } catch {
    return false
  }
}

export function needsFirstPlanWrite(messages: MessageV2.WithParts[], user: MessageV2.User, file: string) {
  return !planParts(messages, user).some(part =>
    part.type === "tool" && part.tool === "write" && part.state.status === "completed" &&
    revision(part.state.metadata)?.file === file)
}

export function emptyPlanTools(tools: Record<string, AITool>, root: string, file: string) {
  const catalog = Object.fromEntries(Object.entries(tools).filter(([name]) =>
    ["read", "glob", "grep", "question", "plan_exit"].includes(name)))
  const write = tools.write
  if (!write?.execute) return catalog
  catalog.write = {
    description: "Save the complete Markdown to the empty assigned plan file.",
    inputSchema: jsonSchema<{ filePath: string; content: string; expectedSourceHash?: string }>({
      type: "object", properties: { filePath: { type: "string", enum: [file] }, content: { type: "string" } },
      required: ["filePath", "content"], additionalProperties: false,
    }),
    execute(args, options) {
      const input = args as { filePath: string; content: string; expectedSourceHash?: string }
      if (typeof input.filePath === "string" && path.join(root, relative(root, input.filePath)) !== file)
        throw new Error("Write the plan at the exact assigned filePath.")
      if (typeof input.expectedSourceHash === "string" && input.expectedSourceHash !== emptyRevision)
        throw new Error(staleSuppliedRevision)
      if (Object.hasOwn(input, "restoreChecked")) throw new Error(writeContentError)
      // The native writer checks the empty revision again against the authorized target.
      return write.execute!({
        filePath: input.filePath, content: input.content,
        expectedSourceHash: input.expectedSourceHash === undefined ? emptyRevision : input.expectedSourceHash,
      }, options)
    },
  }
  return catalog
}

// Only native receipts from this Plan turn can supply the draft precondition.
export function unsavedDraftRevision(messages: MessageV2.WithParts[], user: MessageV2.User, root: string, file: string, empty = false) {
  const parts = planParts(messages, user).filter(p => p.type === "tool")
  let base: string | undefined
  let missing = false
  let rejectedWrite = false
  for (const { tool, state } of parts.reverse()) {
    if ((state.status !== "completed" && state.status !== "error") || state.metadata?.permissionDecision) return
    const target = tool === "plan_exit" ? state.input.path : state.input.filePath
    const assigned = typeof target === "string" && path.resolve(root, target) === file
    if (tool === "read" && state.status === "completed") {
      if (assigned && !rejectedWrite && !base) {
        const display = state.metadata.display
        if (display?.type !== "file" || display.path !== file ||
            typeof display.sourceHash !== "string" || !/^[a-f0-9]{64}$/.test(display.sourceHash)) return
        base = display.sourceHash
      }
    } else if (empty && state.status === "completed" && (tool === "glob" || tool === "grep" ||
        (tool === "write" && assigned && state.metadata.filepath === file && state.metadata.unchanged === true))) {
      continue // Inspection and a no-op write leave the empty draft awaiting its first save.
    } else if (assigned && tool === "plan_exit" && state.status === "error" && state.error === missingWrite) {
      missing = true
    } else if (empty && assigned && (tool === "edit" || tool === "edit_lines") && state.status === "error" &&
        (state.error.startsWith(`Model tried to call unavailable tool '${tool}'.`) ||
         state.error.startsWith("Could not find oldString in the file."))) {
      rejectedWrite = true
    } else if (assigned && tool === "write" && state.status === "error" && (
      state.error === staleSuppliedRevision || state.error === writeContentError ||
      state.error.startsWith("The write tool was called with invalid arguments: ")
    )) {
      rejectedWrite = true
    } else return // Preserve saves, denials, dismissed decisions and unrelated failures.
  }
  if (rejectedWrite || (missing && (base || empty))) return { base }
}

export function observedDraftProposal(write: AITool, filePath: string, base: string) {
  const schema = z.strictObject({ filePath: z.literal(filePath), expectedSourceHash: z.literal(base), content: z.string() })
  let used = false
  const tool: AITool = {
    description: "Save the complete Markdown plan against the assigned draft's observed SHA-256.",
    inputSchema: schema,
    execute(args, options) {
      if (used) throw new Error("Only one draft write can be proposed.")
      used = true
      return write.execute!(schema.parse(args), options)
    },
  }
  const direction = "No native save succeeded. The authorized read of the assigned draft supplied the expectedSourceHash below. " +
    "Other hashes identify reference files such as README.md. Call native write now with these exact arguments, " +
    "replacing content with your complete Markdown plan.\n" +
    JSON.stringify({ filePath, expectedSourceHash: base, content: "Complete Markdown plan" })
  return { base, direction, key: filePath, tool }
}

// Confirm the parser still rejects the authorized bytes before offering a rewrite.
// Its native write rechecks the same hash after the target decision.
export async function draftWrite(write: AITool, root: string, file: string, base: string): Promise<AITool | undefined> {
  const malformed = await verifyPlan(root, file, base).then(() => false, error => error instanceof ChecklistFormatError)
  if (!malformed) return
  const schema = z.strictObject({ filePath: z.literal(file), content: z.string() })
  let used = false
  return {
    description: "Propose one complete corrected checklist for the assigned file.",
    inputSchema: schema,
    execute(args, options) {
      if (used) throw new Error("Only one checklist rewrite can be proposed.")
      used = true
      const proposal = schema.parse(args)
      if (Buffer.byteLength(proposal.content) > 65536) throw new Error("A verified checklist must fit in 64 KiB")
      if (!hasHeading(proposal.content)) throw new Error("Start the replacement with " + heading)
      parseChecklist(proposal.content, root, file)
      return write.execute!({ ...proposal, expectedSourceHash: base }, options)
    },
  }
}

export function submittedPlan(messages: MessageV2.WithParts[], user: MessageV2.User, root: string) {
  if (user.agent !== "plan") return
  const exit = planParts(messages, user).findLast(
    (part) => part.type === "tool" && part.tool === "plan_exit" && part.state.status === "completed",
  )
  if (exit?.type !== "tool" || exit.state.status !== "completed") return
  const { plan, sha256, root: directory } = exit.state.metadata
  if (directory === root && typeof plan === "string" && typeof sha256 === "string")
    return { plan, sha256, submission: exit.id }
}

function hasHeading(text: string) {
  return text.split(/\r?\n/, 1)[0].trimEnd() === heading
}

export async function verifyPlan(root: string, plan: string, sha256: string) {
  const name = relative(root, plan)
  if (!name.endsWith(".md") || name.split(path.sep).some(protectedName))
    throw new Error("A workspace Markdown plan is required")
  await using handle = await openReadable(root, path.join(root, name))
  const hash = createHash("sha256")
  const chunk = Buffer.alloc(65536)
  let nonempty = false
  let prefix = Buffer.alloc(0)
  let size = 0
  for (;;) {
    const { bytesRead } = await handle.read(chunk, 0, chunk.length, null)
    if (!bytesRead) break
    size += bytesRead
    if (prefix.length < 65536)
      prefix = Buffer.concat([prefix, chunk.subarray(0, Math.min(bytesRead, 65536 - prefix.length))])
    hash.update(chunk.subarray(0, bytesRead))
    nonempty ||= !!chunk.toString("utf8", 0, bytesRead).trim()
  }
  if (!nonempty || hash.digest("hex") !== sha256) throw new Error("The saved plan differs from the approved write")
  if (!hasHeading(prefix.toString("utf8"))) return
  if (size > 65536) throw new Error("A verified checklist must fit in 64 KiB")
  return parseChecklist(prefix.toString("utf8"), root, plan)
}

export async function publicChecks(
  root: string,
  items: Item[],
  pins: Record<string, string> | undefined,
  readable: boolean,
) {
  const name = "sovereign.verify.json"
  if (!readable || !pins?.[name]) throw new Error("A readable pinned public check declaration is required")
  await using handle = await openReadable(root, path.join(root, name))
  const bytes = await handle.readFile()
  if (createHash("sha256").update(bytes).digest("hex") !== pins[name])
    throw new Error("The public check declaration changed")
  const text = bytes.toString("utf8")
  const checks = registeredParentChecks(text, true)
  if (items.some((item) => !checks?.has(item.check) || item.files.some((file) => Object.hasOwn(pins, file))))
    throw new Error("Use a published project check and mutable source files for each checklist item")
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
        const batch = yield* Batch
        const current =
          batch?.owner.id === ctx.messageID &&
          batch.owner.sessionID === ctx.sessionID &&
          batch.owner.parentID === user.id &&
          batch.owner.agent === "plan"
            ? batch.writes
            : undefined
        const sha256 = current?.has(file)
          ? current.get(file)
          : write?.type === "tool" && write.state.status === "completed" && revision(write.state.metadata)?.sha256
        if (typeof sha256 !== "string") throw new Error(missingWrite)
        yield* ctx.ask({
          permission: "plan_exit",
          patterns: [plan],
          always: [],
          metadata: { filepath: file, disableAlways: true },
        })
        const items = yield* Effect.tryPromise({
          try: () => verifyPlan(root, plan, sha256),
          catch: (error) => error,
        }).pipe(Effect.catch((error) => Effect.gen(function* () {
          if (!(error instanceof ChecklistFormatError)) return yield* Effect.die(error)
          const repeated = formatFailure(planParts(ctx.messages, user), file, sha256)
          yield* ctx.metadata({ metadata: { checklistFormat: { file, sha256 } } })
          const status = repeated ? "These exact bytes already failed the format check." : "The saved checklist has a format error."
          return yield* Effect.die(new Error(
            `${status} ${JSON.stringify(file)} (sha256 ${sha256})\n${error.message}\n` +
            "Use native write with the complete corrected checklist at that exact path. " +
            "Keep the review corrections, with one heading and each complete item once. " +
            "After the changed bytes are saved, call plan_exit.",
          ))
        })))
        if (
          !items &&
          ctx.messages
            .find((row) => row.info.id === user.id)
            ?.parts.some((p) => p.type === "text" && !p.synthetic && /\bverified checklist\b/i.test(p.text))
        )
          throw new Error("The requested verified checklist must start with " + heading)
        if (items)
          yield* Effect.promise(() =>
            publicChecks(
              root,
              items,
              ctx.extra?.immutableInputs as Record<string, string> | undefined,
              !!ctx.filesystem?.read(path.join(root, "sovereign.verify.json")),
            ),
          )
        return {
          title: "Planning complete",
          output: `Plan is ready at ${plan}. Ending planning turn.`,
          // Ordinary clients resolve relative display paths from the worktree.
          metadata: { plan: instance.worktree === root || instance.worktree === "/" ? plan : file, sha256, root },
        }
      }),
  }),
)
