import { createHash } from "node:crypto"
import { Parameters as write } from "@/tool/write"
import { Parameters as glob } from "@/tool/glob"
import { Parameters as grep } from "@/tool/grep"
import { Parameters as shell } from "@/tool/shell/prompt"
import { bash, search } from "./process"
import { service } from "./services"
import { assertWrite } from "@kilocode/sandbox"
import path from "node:path"
import { Effect, Schema } from "effect"
import { createTwoFilesPatch } from "diff"
import { sovereign } from "@opencode-ai/core/kilocode/sovereign"
import { InstanceState } from "@/effect/instance-state"
import type { Question } from "@/question"
import { InvalidArgumentsError, Tool } from "@/tool/tool"
import { scopedEditAllowed } from "@/kilocode/session/mode-continuity"
import { assertMutablePath } from "@/kilocode/agent-manager/protection"
import { Parameters as edit, buildFileDiff, trimDiff } from "@/tool/edit"
import { ObservedSelectorError, replaceSource, sourceDigest, uniformCRLF } from "./source-edit"
import { observedDraftRead } from "./confined-workers"
import { checkedEditRevision, editRevisionKey, observedPage, ObservedRangeError, RangeDeletionError, replaceObservedLines } from "./observed-lines"
import { inspectCModule } from "./module-fragment"
import { requestsPublicTest } from "./edit-build"
import { checkPythonRepair } from "./python-edit"
import { missingPublicImport } from "./public-import"
import { checkSyntax } from "./source-syntax"
import { compareFirstEdit } from "./scoped-edit-check"
import { editSchema, editSelectorError, writeContentError } from "./edit-contract"
import { formatIssues } from "@/kilocode/tool/tool"
import { ToolJsonSchema } from "@/tool/json-schema"
import { blockedInput, type ImmutableInputs } from "./immutable-inputs"
import { repeatedPatch, restoration, revertedGuidance } from "./checked-source"
import { DeniedError } from "@/permission"
import * as Encoding from "@/kilocode/encoding"
import * as FS from "./filesystem"

export { sovereign }
const shellParams = Schema.Struct({
  ...shell.fields,
  candidateCheck: Schema.optional(Schema.String).annotate({description:"Use a current controller-issued token for a bounded private comparison of proposed source edits."}),
  sqliteSchema: Schema.optional(Schema.Struct({version:Schema.Int, unsupportedCli:Schema.optional(Schema.Struct({file:Schema.String,version:Schema.Int,repeatNoop:Schema.optional(Schema.Literal(true))})), constraints:Schema.Array(Schema.Struct({
    table:Schema.String,column:Schema.String,kind:Schema.Literals(["not_null","unique","nonnegative","foreign_key"]),
    refTable:Schema.optional(Schema.String),refColumn:Schema.optional(Schema.String),
  }))})).annotate({description:"Check cited SQLite schema requirements in disposable databases produced by the registered Python unittest."}),
  instrumentation: Schema.optional(Schema.Literal("undefined-behavior")).annotate({ description: "Run the same confined Node test with the system C compiler’s undefined-behavior checks enabled." }),
  checkOnly: Schema.optional(Schema.Boolean).annotate({
    description: "For npm run build, verify in a disposable project copy and discard generated outputs.",
  }),
})
const checkedWrite = Schema.Struct({
  ...write.fields,
  expectedSourceHash: Schema.optional(Schema.String).annotate({ description: "Optional SHA-256 precondition from an observed source." }),
  content: Schema.optional(Schema.String),
  restoreChecked: Schema.optional(Schema.String),
})
const checkedEdit = Schema.Struct({
  ...edit.fields,
  oldString: Schema.optional(edit.fields.oldString),
  startLine: Schema.optional(Schema.Int.check(Schema.isGreaterThan(0))).annotate({
    description: "First source line of an inclusive range in the latest read of this file.",
  }),
  endLine: Schema.optional(Schema.Int.check(Schema.isGreaterThan(0))).annotate({
    description:
      "Last source line of the same observed range. Use newString for the replacement lines, without a final newline. Empty newString deletes the range.",
  }),
  expectedSourceHash: Schema.optional(Schema.String).annotate({
    description: "Optional exact SHA-256 from the authorized read. Omit it to use the observed revision automatically.",
  }),
})
type Proposal = {
  filePath: string
  content?: string
  oldString?: string
  newString?: string
  replaceAll?: boolean
  restoreChecked?: string
  expectedSourceHash?: string
  startLine?: number
  endLine?: number
}

function writeInputError(params: Partial<Proposal>) {
  if ((typeof params.content === "string") === (typeof params.restoreChecked === "string"))
    return writeContentError
  if (params.restoreChecked !== undefined && !/^[a-f0-9]{64}$/.test(params.restoreChecked))
    return "Invalid checked source hash"
}

// Validate the proposal before treating its target as an authorization decision.
export const checkScopedMutation = Effect.fnUntraced(function* (
  tool: Tool.Def,
  args: Record<string, unknown>,
  scope: { directory: string; files: string[] },
  checklist: boolean,
  ctx: Tool.Context,
) {
  const invalid = (detail: string) => new InvalidArgumentsError({ tool: tool.id, detail })
  const schemaIssues = yield* Schema.decodeUnknownEffect(tool.parameters)(args, {
    errors: "all",
    onExcessProperty: sovereign && tool.id === "edit" ? "error" : "ignore",
  }).pipe(Effect.match({ onFailure: formatIssues, onSuccess: () => [] as string[] }))
  const fields = [...schemaIssues]
  if (args.filePath === "") fields.push("filePath must be a nonempty string")
  if (sovereign) {
    const detail = tool.id === "edit" ? editSelectorError(args) : writeInputError(args)
    if (detail) fields.push(detail)
  }
  if (fields.length) {
    if (checklist) yield* ctx.metadata({ metadata: { checklistRejection: "arguments", checklistFields: fields } })
    const detail = checklist ? fields.join("\n") : schemaIssues.join("\n") || fields[0]
    throw invalid(detail)
  }
  if (!scopedEditAllowed(args.filePath, scope)) {
    if (checklist) yield* ctx.metadata({ metadata: { checklistRejection: "scope" } })
    throw new Error(checklist
      ? "The requested filePath is outside the current approved checklist item."
      : "The requested edit is outside the files approved in this diagnosis decision.")
  }
})

export function choose(question: Question.Interface, ctx: Pick<Tool.Context, "sessionID" | "messageID" | "callID">) {
  return (prompt: string, choices: readonly string[], custom = false) =>
    Effect.gen(function* () {
      const answers = yield* question.ask({
        sessionID: ctx.sessionID,
        blocking: true,
        tool: ctx.callID ? { messageID: ctx.messageID, callID: ctx.callID } : undefined,
        questions: [
          {
            header: "Filesystem target",
            question: prompt,
            custom,
            options: choices.map((label) => ({ label, description: label })),
          },
        ],
      })
      const answer = answers.at(0)?.at(0)
      if (!answer || (!custom && !choices.includes(answer))) throw new Error("No filesystem target was authorized")
      return answer
    }).pipe(Effect.orDie)
}

export function mutation(id: "mkdir" | "write" | "edit" | FS.Removal, params: Proposal, ctx: Tool.Context) {
  return Effect.scoped(
    Effect.gen(function* () {
      const instance = yield* InstanceState.context
      const root = instance.directory
      const spec = ctx.filesystem?.intent
      const select = ctx.filesystem?.choose
      if (!select || ctx.filesystem?.root !== root) throw new Error("No current session filesystem authority")
      if (spec && spec.operation !== id && !(id === "write" && spec.operation === "create"))
        throw new Error("The proposed operation differs from the user's request")
      const operation = spec?.operation ?? id
      const proposed = FS.relative(root, params.filePath)
      const range = params.startLine !== undefined || params.endLine !== undefined
      if (id === "edit") {
        const detail = editSelectorError(params)
        if (detail) throw new InvalidArgumentsError({ tool: id, detail })
      }
      if (id === "write") {
        const detail = writeInputError(params)
        if (detail) throw new Error(detail)
      }
      const paths = spec ? yield* Effect.promise(() => FS.candidates(root, spec)) : [proposed]
      const name = yield* Effect.gen(function* () {
        if (paths.length === 1) return paths[0]
        if (paths.length) {
          const selected = yield* select(`Which workspace target should Sovereign use for ${operation}?`, paths)
          if (!paths.includes(selected)) throw new Error("No listed filesystem target was authorized")
          return selected
        }
        if (FS.removal(operation))
          throw new Error("No matching target was resolved. Specify its workspace-relative path.")
        if (!spec) throw new Error("A filesystem target is required")
        const parent = yield* select(`Enter the workspace-relative parent directory for ${spec.leaf}.`, [], true)
        return path.join(FS.relative(root, parent), FS.relative(root, spec.leaf))
      })
      const reference = spec?.parent
        ? path.join(FS.relative(root, spec.parent), FS.relative(root, spec.leaf))
        : undefined
      if (spec && proposed !== FS.relative(root, spec.leaf) && proposed !== reference && proposed !== name)
        throw new Error(
          `The proposed target ${proposed} differs from the requested target ${name}. Request the named file.`,
        )
      const binding = yield* Effect.acquireRelease(
        Effect.promise(() => FS.bind(root, operation, name)),
        (value) => Effect.promise(() => value[Symbol.asyncDispose]()),
      )
      const scope = ctx.filesystem?.scope
      if (scope && !scopedEditAllowed(binding.target, scope))
        throw new Error("The resolved target is outside the approved repair")
      assertMutablePath(binding.target)
      yield* assertWrite(binding.target).pipe(Effect.orDie)
      const worktree = instance.worktree === "/" ? root : instance.worktree
      const patterns = [path.relative(worktree, binding.target)]
      const inputs = ctx.extra?.immutableInputs as ImmutableInputs | undefined
      if (inputs && Object.keys(inputs).length) {
        const pinned = yield* Effect.promise(() => blockedInput(worktree, inputs, patterns))
        if (pinned) throw new DeniedError({ ruleset: { permission: "edit", pattern: pinned, action: "deny" } })
      }
      if (!spec || spec.confirm) {
        const answer = yield* select(`Authorize ${operation} on ${binding.target} for this call?`, [
          "Authorize this target",
          "Deny",
        ])
        if (answer !== "Authorize this target") throw new Error("Filesystem operation denied")
      }
      ctx.abort.throwIfAborted()
      if (id === "mkdir" || FS.removal(id)) {
        const command =
          (id === "unlink" ? "rm" : id) + " -- " + JSON.stringify(binding.target.split(path.sep).join("/"))
        if (FS.removal(id))
          yield* ctx.ask({ permission: id, patterns, always: [], metadata: { filepath: binding.target, operation } })
        yield* ctx.ask({ permission: "edit", patterns, always: [], metadata: { filepath: binding.target, operation } })
        yield* ctx.ask({
          permission: "bash",
          patterns: [command],
          always: [],
          metadata: { command, filepath: binding.target, operation, disableAlways: true },
        })
        ctx.abort.throwIfAborted()
        yield* Effect.promise(async () => { await binding.commit() }).pipe(Effect.uninterruptible)
        const title = id === "mkdir" ? "Created directory" : id === "rmdir" ? "Removed empty directory" : "Deleted file"
        return {
          title,
          output: `${title}: ${binding.target}`,
          metadata: { filepath: binding.target, operation },
        }
      }
      if (binding.exists && !ctx.filesystem.read(binding.target))
        throw new Error("The current read policy does not authorize displaying the existing file in an edit")
      const bytes = yield* Effect.promise(() => binding.read())
      const page = id === "edit" ? observedPage(ctx.messages, root, binding.target) : undefined
      const revision = checkedEditRevision(page, bytes, params.expectedSourceHash)
      const restored =
        params.restoreChecked && id === "write"
          ? yield* Effect.promise(() => restoration(ctx, root, name, params.restoreChecked!))
          : undefined
      const encoding = Encoding.detect(bytes)
      const before = Encoding.decode(bytes, encoding)
      let selected: ReturnType<typeof replaceObservedLines> | undefined
      let after: string
      try {
        if (range && id === "edit")
          selected = replaceObservedLines(page, bytes, before, params.startLine!, params.endLine!, params.newString!)
        after = id === "write"
          ? (restored?.text ?? params.content!)
          : (selected?.after ?? replaceSource(before, params.oldString!, params.newString!, params.replaceAll,
              page && { filePath: binding.target, page }))
      } catch (error) {
        if (error instanceof RangeDeletionError && !spec && scope && ctx.extra?.checklist === true && page) {
          yield* ctx.metadata({ metadata: { edgeOverlapRead: page.receipt } })
          throw error
        }
        if (error instanceof ObservedRangeError && !spec && scope && ctx.extra?.checklist === true && page) {
          yield* ctx.metadata({ metadata: { outOfRangeRead: page.receipt } })
          throw error
        }
        if (!spec && id === "edit" && !params.replaceAll && params.oldString && params.oldString !== params.newString &&
            !before.includes(params.oldString) && error instanceof Error && error.message.startsWith("Could not find oldString")) {
          const read = observedDraftRead(ctx, root, name, params.oldString)
          if (read) throw new Error("The submitted text was observed in a checked private draft. To inspect it, call background_process with " +
            JSON.stringify(read) + ". Review the returned page before submitting a separate private correction.")
        }
        const selector = error instanceof ObservedSelectorError ? error.selector : undefined
        const missing = !spec && id === "edit" && params.oldString && error instanceof Error && error.message.startsWith("Could not find oldString")
        const stale = missing && ctx.filesystem.editCheckpoint && typeof ctx.extra?.workerAuthority === "string"
        // The checked revision matched the bound bytes before replacement was attempted.
        const ambiguous = ctx.extra?.checklist === true && !spec && id === "edit" && error instanceof Error &&
          error.message.startsWith("Found multiple matches for oldString.")
        // A failed global match can identify a checked page for checklist recovery.
        // The correction still goes through the single-edit and approval gates.
        const read = (missing || ambiguous) && scope && (ctx.extra?.checklist === true || !params.replaceAll) && page?.receipt
        if (stale || selector || read) {
          const hash = stale && (revision ?? sourceDigest(bytes))
          const crlf = !!hash && uniformCRLF(before)
          yield* ctx.metadata({ metadata: {
            ...(read && (missing ? { missingAnchorRead: read } : { ambiguousAnchorRead: read })),
            ...(selector && { observedSelector: selector }),
            ...(hash && { rejectedAnchor: { file: name, hash, crlf, key: editRevisionKey(name, hash, params, crlf), authority: ctx.extra?.workerAuthority } }),
          } })
        }
        throw error
      }
      // Compare the materialized file so changing selector, range or tool cannot replay a rejected patch.
      if (ctx.extra?.checklist && binding.exists) {
        const base = revision ?? sourceDigest(bytes)
        const turn = ctx.messages.findLast(row => row.info.role === "user")?.info.id
        const repeated = ctx.messages.some(row => row.info.role === "assistant" && row.info.parentID === turn &&
          row.info.sessionID === ctx.sessionID && row.parts.some(part => {
            if (part.type !== "tool" || (part.tool !== "edit" && part.tool !== "write") ||
                part.state.status !== "error" || part.state.metadata?.permissionDecision) return false
            const draft = part.state.metadata?.rejectedDraft
            return draft?.file === name && draft.baseHash === base && draft.text === after
          }))
        if (repeated) throw new Error("This proposal produces the same rejected file on the same source revision.")
      }
      yield* Effect.tryPromise(async () => {
        if (!restored && binding.exists && inputs?.["sovereign.verify.json"] &&
            binding.target.endsWith(".c") && ctx.messages.findLast(m => m.info.role === "user")?.parts.some(p =>
              p.type === "text" && !p.synthetic && requestsPublicTest(p.text) &&
              !/\b(?:remove|delete|extract|discard)\b/i.test(p.text))) {
          const fragment = await inspectCModule(binding.target, before, after).catch(() => undefined)
          if (fragment?.kind === "extraClose" && !(id === "edit" && params.oldString === before)) {
            throw new Error(`Proposed change would break C in ${binding.target}: unmatched top-level closing brace (${fragment.line}:${fragment.column}) The file was not changed. Check the surrounding function boundaries. If a macro supplies the opening brace, use the entire observed source as oldString in a text edit.`)
          }
          if (id === "write" && fragment?.kind === "incomplete") throw new Error("Proposed C source ends before an opened block is closed. Preserve the current file and return complete function bodies.")
          if (id === "write" && fragment?.kind === "fragment") throw new Error("Proposed write contains only the existing function " + fragment.name +
            " and would discard the module's includes and other definitions. Read the current file and replace its function at lines " +
            fragment.start + " through " + fragment.end + ", or write the complete module including those definitions.")
        }
        if (!restored && binding.exists && inputs?.["sovereign.verify.json"])
          await checkPythonRepair(binding.target, before, after, ctx.messages)
        if (!restored) checkSyntax(binding.target, before, after)
      }).pipe(Effect.catch(error => Effect.gen(function* () {
        // Save the actual postimage assembled under the target and read grants.
        // The failed tool receipt is evidence only and never commits the binding.
        if (inputs?.["sovereign.verify.json"] && binding.exists)
          yield* ctx.metadata({metadata: { rejectedDraft: { file: name, baseHash: createHash("sha256").update(bytes).digest("hex"), text: after } }})
        throw error.cause
      })))
      if (!restored && binding.exists && inputs && worktree === root &&
          (encoding === Encoding.DEFAULT || encoding === Encoding.UTF8_BOM)) {
        const read = ctx.filesystem.read
        const loss = yield* Effect.promise(() => missingPublicImport(root, binding.target, before, after, inputs, read))
        if (loss) {
          if (ctx.extra?.checklist === true)
            yield* ctx.metadata({ metadata: { rejectedDraft: {
              file: name, baseHash: sourceDigest(bytes), text: after,
              contract: { ...loss, proposalHash: sourceDigest(Encoding.encode(after, encoding)) },
            } } })
          throw new Error(loss.diagnostic)
        }
      }
      const diff = trimDiff(createTwoFilesPatch(binding.target, binding.target, before, after))
      const filediff = buildFileDiff(binding.target, before, after)
      const metadata = {
        filepath: binding.target,
        operation,
        diff,
        filediff,
        diagnostics: {},
        ...(selected && {
          observedRange: {
            receipt: selected.receipt,
            startLine: params.startLine,
            endLine: params.endLine,
            oldString: selected.oldString,
          },
          disableAlways: true,
        }),
        ...(revision && { expectedSourceHash: revision }),
        ...(page && { observedRead: page.receipt }),
        ...(params.expectedSourceHash && { disableAlways: true }),
        ...(restored && {
          restoredCheckedSource: restored.offer.source,
          priorVerification: restored.offer.previous.receipt,
          disableAlways: true,
        }),
      }
      yield* ctx.ask({
        permission: "edit",
        patterns,
        always: [],
        metadata,
      })
      ctx.abort.throwIfAborted()
      const encoded = restored ? Buffer.from(after, "utf8") : Encoding.encode(after, encoding)
      if (restored) yield* Effect.promise(() => restoration(ctx, root, name, params.restoreChecked!))
      if (id === "write" && binding.exists && bytes.equals(encoded)) {
        // Revalidate the bound file after approval. Identical content must not
        // replace the inode or count as a changed verification checkpoint.
        const current = yield* Effect.promise(() => binding.read())
        if (!current.equals(encoded)) throw new Error("The approved write target changed")
        return {
          title: name,
          metadata: { ...metadata, unchanged: true, confirmedExistingContent: true },
          output:
            "No change. This file already contains the requested content. Use the latest check to choose a different correction.",
        }
      }
      const committedWrite = {
        before: binding.exists ? createHash("sha256").update(bytes).digest("hex") : null,
        after: createHash("sha256").update(encoded).digest("hex"),
      }
      if (!restored && committedWrite.before) {
        const replay = yield* Effect.promise(() => repeatedPatch(ctx, root, name, committedWrite.before!, committedWrite.after))
        if (replay) throw new Error("These exact bytes already failed on the same inputs. " + revertedGuidance(replay))
      }
      const publicComparison = !restored && binding.exists
        ? yield* compareFirstEdit(ctx, root, path.relative(root, binding.target).split(path.sep).join("/"), bytes, encoded)
        : undefined
      ctx.abort.throwIfAborted()
      const versions = yield* Effect.promise(async () => await binding.commit(encoded))
      return {
        title: name,
        metadata: { ...metadata, committedWrite: { ...committedWrite, ...(versions && { versions }) }, ...(restored?.reverted && { revertedPatch: restored.reverted }), ...(publicComparison && { publicComparison }) },
        output: `Saved ${binding.target}`,
      }
    }),
  )
}

function entry(id: "mkdir" | FS.Removal, description: string) {
  return Tool.define(
    id,
    Effect.succeed({
      description,
      parameters: Schema.Struct({ filePath: Schema.String }),
      execute: (params: { filePath: string }, ctx: Tool.Context) => mutation(id, params, ctx),
    }),
  )
}

export const workspace = Effect.all({
  service,
  mkdir: entry("mkdir", "Create one directory at a host-authorized workspace target."),
  rmdir: entry("rmdir", "Remove one empty workspace directory at the authorized path."),
  unlink: entry("unlink", "Delete one regular workspace file at the authorized path."),
  shell: Tool.define(
    "bash",
    Effect.succeed({
      parameters: shellParams,
      description:
        "Run shell commands in the confined working directory. For npm create, install, ci, or run build, set workdir to the project and use one npm command per call. These operations request approval for their project outputs. Other shell commands receive a read-only projection.",
      execute: (params: Schema.Schema.Type<typeof shellParams>, ctx: Tool.Context) =>
        Effect.flatMap(InstanceState.directory, (root) => bash(root, params, ctx)),
    }),
  ),
  write: Tool.define(
    "write",
    Effect.succeed({
      parameters: checkedWrite,
      description:
        "Write content at an authorized project path. An offered restoreChecked hash requests a separate approved restoration of the earlier verified source.",
      execute: (params: Schema.Schema.Type<typeof checkedWrite>, ctx: Tool.Context) => mutation("write", params, ctx),
    }),
  ),
  edit: Tool.define(
    "edit",
    Effect.succeed({
      parameters: checkedEdit,
      jsonSchema: editSchema(ToolJsonSchema.fromSchema(checkedEdit)),
      description:
        "Edit a host-authorized file. Provide a unique exact oldString, or select inclusive startLine and endLine within the latest read of that file. Supply newString yourself. Each range uses the observed file checkpoint and receives a normal diff approval.",
      execute: (params: Schema.Schema.Type<typeof checkedEdit>, ctx: Tool.Context) => mutation("edit", params, ctx),
    }),
  ),
  glob: Tool.define(
    "glob",
    Effect.succeed({
      parameters: glob,
      description: "Find workspace files by glob pattern.",
      execute: (params: Schema.Schema.Type<typeof glob>, ctx: Tool.Context) =>
        Effect.flatMap(InstanceState.directory, (root) => search("glob", root, params, ctx)),
    }),
  ),
  grep: Tool.define(
    "grep",
    Effect.succeed({
      parameters: grep,
      description: "Search workspace files for a text pattern.",
      execute: (params: Schema.Schema.Type<typeof grep>, ctx: Tool.Context) =>
        Effect.flatMap(InstanceState.directory, (root) => search("grep", root, params, ctx)),
    }),
  ),
}).pipe(Effect.flatMap((infos) => Effect.forEach(Object.values(infos) as Tool.Info[], (info) => Tool.init(info))))
