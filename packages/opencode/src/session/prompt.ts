import * as ChecklistTurn from "@/kilocode/session/checklist-turn" // kilocode_change
import { nativePublicApi, nativeFunctionScope, nativeBodyAlternatives, type NativeFunctionScope } from "@/kilocode/sovereign/module-fragment"
import { candidateChange, candidateDiagnostic, checkedSourceKey, checkedProposalMessage, validationFeedback, type EditValidation, type CheckedComparison, type CheckedTrace, improvedPublicCandidate, registerCandidateCheck, type CandidateCheckResult } from "@/kilocode/sovereign/candidate-check" // kilocode_change
import { receipt } from "@/kilocode/session/local-read" // kilocode_change
import { intent, readable, removal } from "@/kilocode/sovereign/filesystem" // kilocode_change
import { sovereign } from "@opencode-ai/core/kilocode/sovereign" // kilocode_change
import { affectedBuild, changedHunk, mutationFiles, readBoundaryHint } from "@/kilocode/sovereign/verification-progress"
import { repairDrafts, rejectedFragments, syntaxRepairContent, syntaxRepairSchema, type RejectedFragment, type DraftScope } from "@/kilocode/sovereign/repair-drafts"
import { parentAssertion } from "@/kilocode/sovereign/parent-assertion"
import { checkFault } from "@/kilocode/sovereign/check-context"
import { Hash } from "@opencode-ai/core/util/hash" // kilocode_change
import { draftWrite, emptyPlanTools, isEmptyPlanFile, needsFirstPlanWrite, observedDraftProposal, pendingPlan, planReadTrace, unsavedDraftRevision } from "@/kilocode/sovereign/plan" // kilocode_change
import { PlanFile } from "@/kilocode/plan-file"
import { completesParallelRequest, parallelPlan, parallelScope, requestedParallelPlan } from "@/kilocode/sovereign/parallel" // kilocode_change
import { preferredDraftRead, readWorkerDeclaration, settleWorkers } from "@/kilocode/sovereign/confined-workers" // kilocode_change
import { sqliteEvidence, publicVersionCases, completedSqliteChecks, publicCliFunctions, documentedUnsupportedCli, sqlitePlanSchema, sqliteRequirements, validatedSqlitePlan, type SqliteSchemaPlan } from "@/kilocode/sovereign/sqlite-contract"
import { pythonBodyAlternatives, pythonBodyScope } from "@/kilocode/sovereign/python-body"
import { alternativePatchSchema, changedPublicStatements, rejectedRepairs, unmetPublicExceptions, conditionalPythonExits, distinctPatches, universalValidation, checkedSourceWindow, checkedEnvironment, publicCheckText, publicTraceLines, exactSourceAnchors, nativeExceptionLines, nativePublicPhase, lostPublicAssertions, publicAssertionProgress, advancedPublicUnit, rejectedSyntaxLine, parserRejections, repairLocations, publicAssertionHistory, publicEqualAssertion, publicUnitLocations, type PublicUnitLocations, publicRegression, publicUnitFailures, checkedDiagnosis, checkedDiagnosisSchema, checkedRegionContent, unchangedRegionsAdvice, checkedRegionsSchema, checkedRuntimeLine, draftRepairScope, publicCheckRecovery, checkedProposalContent, checkedProposalSchema, checkedRepairContext, publicSourcePaths, requiresUndefinedBehaviorCheck, supplementalRuntimeError, registeredBuild, pendingBuild, registeredPublicTest, registeredParentChecks, directBranchChecks, parentBaseline, pendingParentChecks, permitsPublicTest, requestsPublicTest } from "@/kilocode/sovereign/edit-build" // kilocode_change
import { editSelectorGuidance, observedPage, projectEditReplays, rangeDeletionAdvice, rejectedEditRevision, revisionGuidance } from "@/kilocode/sovereign/observed-lines" // kilocode_change
import { hasCheckedComparisons, regressedComparison, type CComparisonTrace } from "@/kilocode/sovereign/c-assertion"
import { pendingRestore, revertedGuidance, revertedPatches } from "@/kilocode/sovereign/checked-source" // kilocode_change
import { standaloneCheck } from "@/kilocode/sovereign/standalone-check" // kilocode_change
import { captureFile } from "@/kilocode/sovereign/worker-checkpoint" // kilocode_change
import { projectVerification, verifyProject } from "@/kilocode/tool/background-process" // kilocode_change
import * as Focused from "@/kilocode/sovereign/focused" // kilocode_change
import { browserFailure, type Check, experiment } from "@/kilocode/sovereign/evidence" // kilocode_change
import { workerVerification } from "@/kilocode/sovereign/worker-verification"
import { thinkModeEnabled } from "@/kilocode/sovereign/routing"
import { workerRequest, workerTurn } from "@/kilocode/sovereign/worker-turn"
import { editReceipts } from "@/kilocode/sovereign/edit-receipts"
import { codingPolicyRefusal, APPLY_DIAGNOSIS, DECLINE_DIAGNOSIS, decisionQuestion, awaitsModeDecision, debugApproval, narratedInspections, pendingDiagnosis, lastParentFailure, parentCheckResult, parentCheckPassed, parentRepairTarget, privateDraftContinuation, pendingCheckRecovery, pendingWorkerExit, pendingWorkerChecks, requestsWorkspaceWork, simulatedTool, turnEvidence, visibleText } from "@/kilocode/session/mode-continuity" // kilocode_change
import { debugShellDenial, nextDebugInspection, openingDebugLookup, unansweredDebugReceipt } from "@/kilocode/session/debug-investigation"
import * as Sovereign from "@/kilocode/sovereign/recovery" // kilocode_change
import { Snapshot } from "@/snapshot" // kilocode_change
import { existsSync } from "node:fs" // kilocode_change
import { join as joinPath } from "node:path" // kilocode_change
import { LayerNode } from "@opencode-ai/core/effect/layer-node"
import { AppNodeBuilder } from "@opencode-ai/core/effect/app-node-builder" // kilocode_change
import { PermissionV1 } from "@opencode-ai/core/v1/permission"
import path from "path"
import fs from "node:fs" // kilocode_change
import { SessionV1 } from "@opencode-ai/core/v1/session"
import os from "os"
import { packageCheckReceipts, packagePermissionBlocked, pendingPackageChecks } from "@/kilocode/session/package-check"
import { unchangedMutations, unchangedPath } from "@/kilocode/session/unchanged-mutations"
import { pendingServiceChanges, trackedStop } from "@/kilocode/session/tracked-stop"
import { pendingEdits, editGuidance, editStatus, laterEdit, replacementEvidence, observedWorkspacePath } from "@/kilocode/session/edit-recovery" // kilocode_change
import { delegatesRepair, latestCheckedRepair, repairDirection, requestsRepair } from "@/kilocode/session/checked-repair"
import { directoryName, directoryPath } from "@/kilocode/session/directory-lookup" // kilocode_change
import { KiloSessionPrompt } from "@/kilocode/session/prompt" // kilocode_change
import { KiloAttachment } from "@/kilocode/session/attachment" // kilocode_change
import { unavailable } from "@/kilocode/provider/catalog-recovery" // kilocode_change
import { BoardContext } from "@/kilocode/board/context" // kilocode_change
import { SKILL_SHELL_DISABLED, SKILL_SHELL_UNTRUSTED } from "@/kilocode/skills/display" // kilocode_change
import { KiloSessionMessageOrder } from "@/kilocode/session/message-order" // kilocode_change
import { KiloSessionPromptQueue } from "@/kilocode/session/prompt-queue" // kilocode_change
import { KiloSession } from "@/kilocode/session" // kilocode_change
import { KiloSessionTitle } from "@/kilocode/session/title" // kilocode_change
import { SessionTranscript } from "@/kilocode/session/transcript" // kilocode_change
import { KiloCostPropagation } from "@/kilocode/session/cost-propagation" // kilocode_change
import { KiloSessionProcessor } from "@/kilocode/session/processor" // kilocode_change
import * as KiloWorkflowVariant from "@/kilocode/session/workflow-variant" // kilocode_change
import { KiloSessionOverflow } from "@/kilocode/session/overflow" // kilocode_change
import { KiloReference } from "@/kilocode/reference/contains" // kilocode_change
import { KiloReadObject } from "@/kilocode/tool/read-object" // kilocode_change
import { isInterrupted } from "@/kilocode/effect/cause" // kilocode_change
import * as SandboxPolicy from "@/kilocode/sandbox/policy" // kilocode_change
import { CommandTimeout } from "@/kilocode/command-timeout" // kilocode_change
import { Suggestion } from "@/kilocode/suggestion" // kilocode_change
import { Question } from "@/question" // kilocode_change
import { BUILTIN_COMMANDS } from "@/kilocode/session/builtin-commands" // kilocode_change
import { zod } from "@opencode-ai/core/effect-zod" // kilocode_change
import { withStatics } from "@opencode-ai/core/schema" // kilocode_change
import { SessionID, MessageID, PartID } from "./schema"
import type { NotFoundError } from "@/storage/storage"
import { MessageV2 } from "./message-v2"
import { SessionRevert } from "./revert"
import { Session } from "./session"
import { Agent } from "../agent/agent"
import { Provider } from "@/provider/provider"

import { type Tool as AITool, tool, jsonSchema } from "ai"
import type { JSONSchema7 } from "@ai-sdk/provider"
import { SessionCompaction } from "./compaction"
import { SystemPrompt } from "./system"
import { Instruction } from "./instruction"
import { Plugin } from "../plugin"
import { MAX_STEPS_PROMPT } from "@opencode-ai/core/session/runner/max-steps"
import { ToolRegistry } from "@/tool/registry"
import { MCP } from "../mcp"
import { LSP } from "@/lsp/lsp"
import { ulid } from "ulid"
import { ChildProcess, ChildProcessSpawner } from "effect/unstable/process"
import { CrossSpawnSpawner } from "@opencode-ai/core/cross-spawn-spawner"
import * as Stream from "effect/Stream"
import { Command } from "../command"
import { pathToFileURL, fileURLToPath } from "url"
import { Config } from "@/config/config"
import { ConfigMarkdown } from "@/config/markdown"
import { SessionSummary } from "./summary"
import { NamedError } from "@opencode-ai/core/util/error"
import { SessionProcessor } from "./processor"
import { Tool } from "@/tool/tool"
import { Permission } from "@/permission"
import { SessionStatus } from "./status"
import { LLM, type StreamInput } from "./llm"
import { fitRepairPage } from "@/kilocode/session/ollama-budget"
import { Shell } from "@opencode-ai/core/shell"
import { ShellID } from "@/tool/shell/id"
import { FSUtil } from "@opencode-ai/core/fs-util"
import { requestedOutcomes, outcomeFindings, outcomeGuidance, outcomeSearch, outcomeReadback, outcomeProbeKey, tacticForOutcome } from "@/kilocode/session/requested-outcomes"
import { artifactReview, requestsCommandsOnly } from "@/kilocode/session/artifact-review"
import { Truncate } from "@/tool/truncate"
import { Image } from "@/image/image"
import { decodeDataUrl } from "@/util/data-url"
import { Cause, Effect, Exit, Latch, Layer, Option, Scope, Context, Schema, Types } from "effect"
import * as DateTime from "effect/DateTime" // kilocode_change
import { SessionEvent } from "@opencode-ai/core/session/event" // kilocode_change
import { SessionMessage } from "@opencode-ai/core/session/message" // kilocode_change
import { InstanceState } from "@/effect/instance-state"
import { InstanceRef } from "@/effect/instance-ref"
import { Instance } from "@/kilocode/instance"
import { EffectBridge } from "@/effect/bridge"
import { TaskTool, type TaskPromptOps } from "@/tool/task"
import { assertExternalDirectoryEffect } from "@/tool/external-directory" // kilocode_change
import { SessionRunState } from "./run-state"
import { SessionDrain } from "@/kilocode/session/drain" // kilocode_change
import { RuntimeFlags } from "@/effect/runtime-flags"
import { EventV2Bridge } from "@/event-v2-bridge"
import { Database } from "@opencode-ai/core/database/database"
import { ModelV2 } from "@opencode-ai/core/model"
import { ProviderV2 } from "@opencode-ai/core/provider"
import * as KiloConfiguredReference from "@/kilocode/reference" // kilocode_change
import { eq } from "drizzle-orm"
import { SessionTable } from "@opencode-ai/core/session/sql"
import { SessionReminders } from "./reminders"
import { SessionTools } from "./tools"
import { LLMEvent } from "@opencode-ai/llm"
import { RepositoryCache } from "@opencode-ai/core/repository-cache" // kilocode_change
import { SessionResume } from "@/kilocode/session-resume" // kilocode_change
import { SessionResumeImport } from "@/kilocode/session-resume/import" // kilocode_change
import { KiloSessionContinuation } from "@/kilocode/session/continuation" // kilocode_change
import { KiloSessionControl } from "@/kilocode/session/control" // kilocode_change
import { KiloSessionSteering } from "@/kilocode/session/steering" // kilocode_change
import { Goal } from "@/kilocode/session/goal/runner" // kilocode_change
import { GoalPolicy } from "@/kilocode/session/goal/policy" // kilocode_change
import { GoalState } from "@/kilocode/session/goal/state" // kilocode_change

// @ts-ignore
globalThis.AI_SDK_LOG_WARNINGS = false

const decodeMessageInfo = Schema.decodeUnknownExit(SessionV1.Info)
const decodeMessagePart = Schema.decodeUnknownExit(SessionV1.Part)
const MAX_MCP_RESOURCE_BLOB_BYTES = 10 * 1024 * 1024
const SUPPORTED_MCP_RESOURCE_ATTACHMENT_MIMES = new Set([
  "application/pdf",
  "image/gif",
  "image/jpeg",
  "image/png",
  "image/webp",
])

const STRUCTURED_OUTPUT_DESCRIPTION = `Use this tool to return your final response in the requested structured format.

IMPORTANT:
- You MUST call this tool exactly once at the end of your response
- The input must be valid JSON matching the required schema
- Complete all necessary research and tool calls BEFORE calling this tool
- This tool provides your final answer - no further actions are taken after calling it`

const STRUCTURED_OUTPUT_SYSTEM_PROMPT = `IMPORTANT: The user has requested structured output. You MUST use the StructuredOutput tool to provide your final response. Do NOT respond with plain text - you MUST call the StructuredOutput tool with your answer formatted according to the schema.`

export const shouldAskPlanFollowup = KiloSessionPrompt.shouldAskPlanFollowup // kilocode_change - retain Kilo plan handoff policy

// kilocode_change start - persistent tool-output pruning when payload is already large
const REQUEST_PRUNE_BYTES = 1_250_000
// kilocode_change end
function mcpResourceBase64Size(value: string) {
  const trimmed = value.replace(/\s/g, "")
  const padding = trimmed.endsWith("==") ? 2 : trimmed.endsWith("=") ? 1 : 0
  return Math.max(0, Math.floor((trimmed.length * 3) / 4) - padding)
}

function formatMcpResourceBytes(value: number) {
  if (value < 1024) return `${value} B`
  if (value < 1024 * 1024) return `${Math.ceil(value / 1024)} KB`
  return `${Math.ceil(value / (1024 * 1024))} MB`
}
function isOrphanedInterruptedTool(part: SessionV1.ToolPart) {
  // cleanup() marks abandoned tool_use blocks this way after retries/aborts.
  // They are not pending work and must not trigger an assistant-prefill request.
  return part.state.status === "error" && part.state.metadata?.interrupted === true
}

export interface Interface {
  readonly cancel: (sessionID: SessionID, scope?: KiloSessionControl.AbortScope) => Effect.Effect<void> // kilocode_change
  readonly paused: (sessionID: SessionID) => Effect.Effect<boolean> // kilocode_change - wakeup resume refuses a paused session instead of dropping its turn
  readonly prompt: (input: PromptInput) => Effect.Effect<SessionV1.WithParts, Image.Error>
  readonly loop: (input: LoopInput) => Effect.Effect<SessionV1.WithParts>
  readonly shell: (input: ShellInput) => Effect.Effect<SessionV1.WithParts, Session.BusyError>
  readonly command: (input: CommandInput) => Effect.Effect<SessionV1.WithParts, Image.Error | Error>
  readonly resolvePromptParts: (template: string) => Effect.Effect<PromptInput["parts"]>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/SessionPrompt") {}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const status = yield* SessionStatus.Service
    const sessions = yield* Session.Service
    const agents = yield* Agent.Service
    const provider = yield* Provider.Service
    const processor = yield* SessionProcessor.Service
    const snapshots = yield* Snapshot.Service // kilocode_change
    const compaction = yield* SessionCompaction.Service
    const plugin = yield* Plugin.Service
    const commands = yield* Command.Service
    const config = yield* Config.Service
    const permission = yield* Permission.Service
    const question = yield* Question.Service // kilocode_change - dismiss superseded pending questions through the shared service
    const fsys = yield* FSUtil.Service
    const mcp = yield* MCP.Service
    const lsp = yield* LSP.Service
    const registry = yield* ToolRegistry.Service
    const truncate = yield* Truncate.Service
    const image = yield* Image.Service
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
    const scope = yield* Scope.Scope
    const instruction = yield* Instruction.Service
    const state = yield* SessionRunState.Service
    const drain = yield* SessionDrain.Service // kilocode_change
    const revert = yield* SessionRevert.Service
    const summary = yield* SessionSummary.Service
    const sys = yield* SystemPrompt.Service
    const llm = yield* LLM.Service
    const events = yield* EventV2Bridge.Service
    const flags = yield* RuntimeFlags.Service
    const database = yield* Database.Service
    const cache = Option.getOrUndefined(yield* Effect.serviceOption(RepositoryCache.Service)) // kilocode_change
    const { db } = database
    // kilocode_change start
    const ops = Effect.fn("SessionPrompt.ops")(function* (sessionID: SessionID) {
      return {
        cancel: (sessionID: SessionID) => cancel(sessionID),
        resolvePromptParts: (template: string) => resolvePromptParts(template),
        prompt: GoalPolicy.bind(sessionID, (input) => prompt(input).pipe(Effect.catch(Effect.die))),
      } satisfies TaskPromptOps
    })
    // kilocode_change end

    // kilocode_change start
    const control = yield* KiloSessionControl.make
    const cancel: (
      sessionID: SessionID,
      scope?: KiloSessionControl.AbortScope,
      preserve?: boolean,
    ) => Effect.Effect<void> = Effect.fn("SessionPrompt.cancel")(function* (
      sessionID: SessionID,
      scope: KiloSessionControl.AbortScope = "tree",
      preserve = false,
    ) {
      yield* Effect.logInfo("cancel", { "session.id": sessionID })
      yield* KiloSessionPrompt.cancelTree({
        sessionID,
        sessions,
        scope,
        drain,
        events,
        cancel: (id, options) => state.cancel(id, options).pipe(Effect.andThen(settleWorkers(id))),
        stop: (id, work) => control.stop(id, goals.pause(id, preserve && id === sessionID).pipe(Effect.andThen(work))),
      })
    })
    const goals = yield* Goal.make({
      control,
      cancel: (id, preserve) => cancel(id, "tree", preserve),
      create: (input) => prepare(input, true).pipe(Effect.scoped),
      prompt: (input, ticket) => prompt(input, ticket),
    })
    // kilocode_change end

    // kilocode_change start - preserve configured reference mentions on the Core reference architecture
    const resolveReferenceParts = Effect.fnUntraced(function* (template: string, skip = new Set<string>()) {
      const ctx = yield* InstanceState.context
      const cfg = yield* config.get()
      const refs = KiloConfiguredReference.resolveAll({
        references: cfg.references ?? cfg.reference ?? {},
        directory: ctx.directory,
        worktree: ctx.worktree,
      }).filter((item) => item.kind !== "invalid")
      const parts: Types.DeepMutable<PromptInput["parts"]> = []
      const seen = new Set<string>()
      for (const match of ConfigMarkdown.files(template)) {
        const name = match[1]
        if (!name) continue
        const alias = name.split("/")[0]
        if (!alias || seen.has(alias)) continue
        const reference = refs.find((item) => item.name === alias)
        if (!reference) continue
        seen.add(alias)
        const url = pathToFileURL(reference.path).href
        if (skip.has(url)) continue
        if (sovereign) yield* Effect.promise(() => readable(ctx.directory, reference.path))
        if (!sovereign && reference.kind === "git" && cache) yield* KiloConfiguredReference.ensure(cache, reference) // kilocode_change
        const start = match.index ?? 0
        parts.push({
          type: "file",
          url,
          filename: alias,
          mime: "application/x-directory",
          source: { type: "file", text: { value: match[0], start, end: start + match[0].length }, path: alias },
        })
      }
      return parts
    })
    // kilocode_change end

    const resolvePromptParts = Effect.fn("SessionPrompt.resolvePromptParts")(function* (template: string) {
      const ctx = yield* InstanceState.context
      const roots = yield* resolveReferenceParts(template) // kilocode_change
      const parts: Types.DeepMutable<PromptInput["parts"]> = [{ type: "text", text: template }, ...roots]
      const files = ConfigMarkdown.files(template)
      const seen = new Set<string>()
      const configured = new Set(
        roots.flatMap((part) => (part.type === "file" && part.filename ? [part.filename] : [])),
      ) // kilocode_change
      yield* Effect.forEach(
        files,
        Effect.fnUntraced(function* (match) {
          const name = match[1]
          if (!name) return
          // kilocode_change start - configured references were already added above
          const alias = name.split("/")[0]
          if (alias && configured.has(alias)) return
          // kilocode_change end
          if (seen.has(name)) return
          seen.add(name)

          const filepath = name.startsWith("~/")
            ? path.join(os.homedir(), name.slice(2))
            : path.resolve(sovereign ? ctx.directory : ctx.worktree, name) // kilocode_change

          if (sovereign) yield* Effect.promise(() => readable(ctx.directory, filepath)) // kilocode_change
          const info = yield* fsys.stat(filepath).pipe(Effect.option)
          if (Option.isNone(info)) {
            const found = yield* agents.get(name)
            if (found) parts.push({ type: "agent", name: found.name })
            return
          }
          const stat = info.value
          parts.push({
            type: "file",
            url: pathToFileURL(filepath).href,
            filename: name,
            mime: stat.type === "Directory" ? "application/x-directory" : "text/plain",
          })
        }),
        { concurrency: "unbounded", discard: true },
      )
      return parts
    })

    const title = Effect.fn("SessionPrompt.ensureTitle")(function* (input: {
      session: Session.Info
      history: SessionV1.WithParts[]
      providerID: ProviderV2.ID
      modelID: ModelV2.ID
    }) {
      if (input.session.parentID) return
      if (!Session.isDefaultTitle(input.session.title)) return

      // kilocode_change start - Kilo defers titles and owns the context policy
      const built = KiloSessionTitle.build(input.history)
      if (!built) return
      // kilocode_change end

      const ag = yield* agents.get("title")
      if (!ag) return
      const mdl = ag.model
        ? yield* provider.getModel(ag.model.providerID, ag.model.modelID)
        : ((yield* provider.getSmallModel(input.providerID)) ??
          (yield* provider.getModel(input.providerID, input.modelID)))
      const text = yield* llm
        .stream({
          agent: ag,
          user: built.user,
          system: [],
          small: true,
          tools: {},
          model: mdl,
          sessionID: KiloSessionPrompt.titleID(input.session.id), // kilocode_change - isolate title requests from the agent task
          retries: 2,
          messages: built.messages,
        })
        .pipe(
          Stream.filter(LLMEvent.is.textDelta),
          Stream.map((e) => e.text),
          Stream.mkString,
          Effect.orDie,
        )
      const cleaned = text
        .replace(/<think>[\s\S]*?<\/think>\s*/g, "")
        .split("\n")
        .map((line) => line.trim())
        .find((line) => line.length > 0)
      if (!cleaned) return
      const t = cleaned.length > 100 ? cleaned.substring(0, 97) + "..." : cleaned
      // kilocode_change start - auto-title mark/re-check owned by KiloSessionPrompt
      const fresh = yield* sessions.get(input.session.id).pipe(Effect.orElseSucceed(() => null))
      if (
        !KiloSessionPrompt.prepareAutoTitle({
          sessionID: input.session.id,
          title: t,
          fresh,
          isDefaultTitle: Session.isDefaultTitle,
        })
      )
        return
      yield* sessions.setTitle({ sessionID: input.session.id, title: t }).pipe(
        Effect.catchCause((cause) => {
          KiloSessionPrompt.clearAutoTitleMark(input.session.id, t)
          return Effect.logError("failed to generate title", { error: Cause.squash(cause) })
        }),
      )
      // kilocode_change end
    })

    const handleSubtask = Effect.fn("SessionPrompt.handleSubtask")(function* (input: {
      task: SessionV1.SubtaskPart
      model: Provider.Model
      lastUser: SessionV1.User
      sessionID: SessionID
      session: Session.Info
      msgs: SessionV1.WithParts[]
    }) {
      if (sovereign) throw new Error("Delegated tasks lack a session filesystem grant") // kilocode_change
      const { task, model, lastUser, sessionID, session, msgs } = input
      const ctx = yield* InstanceState.context
      const promptOps = yield* ops(sessionID) // kilocode_change
      const { task: taskTool } = yield* registry.named()
      const taskModel = task.model ? yield* getModel(task.model.providerID, task.model.modelID, sessionID) : model
      const taskVariant = task.variant ?? lastUser.model.variant // kilocode_change
      const assistantMessage: SessionV1.Assistant = yield* sessions.updateMessage({
        id: MessageID.ascending(),
        role: "assistant",
        parentID: lastUser.id,
        sessionID,
        mode: task.agent,
        agent: task.agent,
        variant: taskVariant, // kilocode_change
        path: { cwd: ctx.directory, root: ctx.worktree },
        cost: 0,
        tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
        modelID: taskModel.id,
        providerID: taskModel.providerID,
        time: { created: Date.now() },
      })
      let part: SessionV1.ToolPart = yield* sessions.updatePart({
        id: PartID.ascending(),
        messageID: assistantMessage.id,
        sessionID: assistantMessage.sessionID,
        type: "tool",
        callID: ulid(),
        tool: TaskTool.id,
        state: {
          status: "running",
          input: {
            prompt: task.prompt,
            description: task.description,
            subagent_type: task.agent,
            command: task.command,
          },
          time: { start: Date.now() },
        },
      })
      const taskArgs = {
        prompt: task.prompt,
        description: task.description,
        subagent_type: task.agent,
        command: task.command,
      }
      yield* plugin.trigger(
        "tool.execute.before",
        { tool: TaskTool.id, sessionID, callID: part.id },
        { args: taskArgs },
      )

      const taskAgent = yield* agents.get(task.agent)
      if (!taskAgent) {
        const available = (yield* agents.list()).filter((a) => !a.hidden).map((a) => a.name)
        const hint = available.length ? ` Available agents: ${available.join(", ")}` : ""
        const error = new NamedError.Unknown({ message: `Agent not found: "${task.agent}".${hint}` })
        yield* events.publish(Session.Event.Error, { sessionID, error: error.toObject() })
        throw error
      }

      // kilocode_change start - distinguish explicit workflow model selection from the effective subtask model
      const workflow = yield* Effect.gen(function* () {
        if (!task.command) return undefined
        const command = yield* commands.get(task.command)
        if (!command) return undefined
        if (!command.model && !command.variant && !(command.agent && taskAgent.model)) return undefined
        return {
          model: task.model ?? { providerID: taskModel.providerID, modelID: taskModel.id },
          variant: task.variant,
        }
      })
      // kilocode_change end

      let error: Error | undefined
      const taskAbort = new AbortController()
      // kilocode_change start - shared reader for the child session id written by task.ts ctx.metadata (#6321)
      const childID = () => {
        const meta = part.state.status !== "pending" ? part.state.metadata : undefined
        return (meta as { sessionId?: string } | undefined)?.sessionId
      }
      // kilocode_change end
      const result = yield* taskTool
        .execute(taskArgs, {
          agent: task.agent,
          messageID: assistantMessage.id,
          sessionID,
          abort: taskAbort.signal,
          callID: part.callID,
          // kilocode_change start
          extra: {
            namedAgentTypes: [task.agent],
            promptOps,
            workflow, // kilocode_change
          },
          // kilocode_change end
          messages: msgs,
          metadata: (val: { title?: string; metadata?: Record<string, any> }) =>
            Effect.gen(function* () {
              part = yield* sessions.updatePart({
                ...part,
                type: "tool",
                state: { ...part.state, ...val },
              } satisfies SessionV1.ToolPart)
            }),
          // kilocode_change start - resolve permissions at ask time so active tools see config edits
          ask: (req: any) =>
            KiloSessionPrompt.askPermission({
              permission,
              agents,
              sessions,
              agent: taskAgent,
              session,
              request: {
                ...req,
                sessionID,
              },
            }).pipe(Effect.orDie),
          // kilocode_change end
        })
        .pipe(
          Effect.catchCause((cause) => {
            const defect = Cause.squash(cause)
            error = defect instanceof Error ? defect : new Error(String(defect))
            return Effect.logError("subtask execution failed", {
              error,
              agent: task.agent,
              description: task.description,
            })
          }),
          Effect.onInterrupt(() =>
            Effect.gen(function* () {
              taskAbort.abort()
              assistantMessage.finish = "tool-calls"
              assistantMessage.time.completed = Date.now()
              // kilocode_change start - propagate partial subagent cost on cancel (#6321)
              const cid = childID()
              if (cid) {
                assistantMessage.cost = yield* KiloCostPropagation.childCost(sessions, SessionID.make(cid))
              }
              // kilocode_change end
              yield* sessions.updateMessage(assistantMessage)
              if (part.state.status === "running") {
                yield* sessions.updatePart({
                  ...part,
                  state: {
                    status: "error",
                    error: "Cancelled",
                    time: { start: part.state.time.start, end: Date.now() },
                    metadata: part.state.metadata,
                    input: part.state.input,
                  },
                } satisfies SessionV1.ToolPart)
              }
            }),
          ),
        )

      const attachments = result?.attachments?.map((attachment) => ({
        ...attachment,
        id: PartID.ascending(),
        sessionID,
        messageID: assistantMessage.id,
      }))

      yield* plugin.trigger(
        "tool.execute.after",
        { tool: TaskTool.id, sessionID, callID: part.id, args: taskArgs },
        result,
      )

      assistantMessage.finish = "tool-calls"
      assistantMessage.time.completed = Date.now()
      // kilocode_change start - include subagent total cost on the wrapper message (#6321)
      const cid = result?.metadata?.sessionId ?? childID()
      if (cid) {
        assistantMessage.cost = yield* KiloCostPropagation.childCost(sessions, SessionID.make(cid))
      }
      // kilocode_change end
      yield* sessions.updateMessage(assistantMessage)

      if (result && part.state.status === "running") {
        yield* sessions.updatePart({
          ...part,
          state: {
            status: "completed",
            input: part.state.input,
            title: result.title,
            metadata: result.metadata,
            output: result.output,
            attachments,
            time: { ...part.state.time, end: Date.now() },
          },
        } satisfies SessionV1.ToolPart)
      }

      if (!result) {
        yield* sessions.updatePart({
          ...part,
          state: {
            status: "error",
            error: error ? `Tool execution failed: ${error.message}` : "Tool execution failed",
            time: {
              start: part.state.status === "running" ? part.state.time.start : Date.now(),
              end: Date.now(),
            },
            metadata: part.state.status === "pending" ? undefined : part.state.metadata,
            input: part.state.input,
          },
        } satisfies SessionV1.ToolPart)
      }

      if (!task.command) return

      const summaryUserMsg: SessionV1.User = {
        id: MessageID.ascending(),
        sessionID,
        role: "user",
        time: { created: Date.now() },
        agent: lastUser.agent,
        model: lastUser.model,
        editorContext: lastUser.editorContext, // kilocode_change — preserve editor context
      }
      yield* sessions.updateMessage(summaryUserMsg)
      yield* sessions.updatePart({
        id: PartID.ascending(),
        messageID: summaryUserMsg.id,
        sessionID,
        type: "text",
        text: "Summarize the task tool output above and continue with your task.",
        synthetic: true,
      } satisfies SessionV1.TextPart)
    })

    const shellImpl = Effect.fn("SessionPrompt.shellImpl")(function* (input: ShellInput, ready?: Latch.Latch) {
      return yield* Effect.uninterruptibleMask((restore) =>
        Effect.gen(function* () {
          const markReady = ready ? ready.open.pipe(Effect.asVoid) : Effect.void
          const { msg, part, cwd } = yield* Effect.gen(function* () {
            yield* goals.pause(input.sessionID) // kilocode_change
            const ctx = yield* InstanceState.context
            const session = yield* sessions.get(input.sessionID).pipe(Effect.orDie)
            if (session.revert) {
              yield* revert.cleanup(session)
            }
            const agent = yield* agents.get(input.agent)
            if (!agent) {
              const available = (yield* agents.list()).filter((a) => !a.hidden).map((a) => a.name)
              const hint = available.length ? ` Available agents: ${available.join(", ")}` : ""
              const error = new NamedError.Unknown({ message: `Agent not found: "${input.agent}".${hint}` })
              yield* events.publish(Session.Event.Error, { sessionID: input.sessionID, error: error.toObject() })
              throw error
            }
            const model = input.model ?? agent.model ?? (yield* currentModel(input.sessionID))
            const userMsg: SessionV1.User = {
              id: input.messageID ?? MessageID.ascending(),
              sessionID: input.sessionID,
              time: { created: Date.now() },
              role: "user",
              agent: input.agent,
              model: { providerID: model.providerID, modelID: model.modelID },
            }
            yield* sessions.updateMessage(userMsg)
            const userPart: SessionV1.Part = {
              type: "text",
              id: PartID.ascending(),
              messageID: userMsg.id,
              sessionID: input.sessionID,
              text: "The following tool was executed by the user",
              synthetic: true,
            }
            yield* sessions.updatePart(userPart)

            const msg: SessionV1.Assistant = {
              id: MessageID.ascending(),
              sessionID: input.sessionID,
              parentID: userMsg.id,
              mode: input.agent,
              agent: input.agent,
              cost: 0,
              path: { cwd: ctx.directory, root: ctx.worktree },
              time: { created: Date.now() },
              role: "assistant",
              tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
              modelID: model.modelID,
              providerID: model.providerID,
            }
            yield* sessions.updateMessage(msg)
            const callID = ulid() // kilocode_change - correlate v2 shell events with the persisted tool part
            const started = Date.now()
            const part: SessionV1.ToolPart = {
              type: "tool",
              id: PartID.ascending(),
              messageID: msg.id,
              sessionID: input.sessionID,
              tool: ShellID.ToolID,
              callID, // kilocode_change
              state: {
                status: "running",
                time: { start: started },
                input: { command: input.command },
              },
            }
            yield* sessions.updatePart(part)
            // kilocode_change start - dual-write the v2 shell record so the durable timeline correlates with the tool part
            if (flags.experimentalEventSystem) {
              yield* events.publish(SessionEvent.Shell.Started, {
                sessionID: input.sessionID,
                messageID: SessionMessage.ID.create(),
                timestamp: DateTime.makeUnsafe(started),
                callID: part.callID,
                command: input.command,
              })
            }
            // kilocode_change end
            return { msg, part, cwd: ctx.directory }
          }).pipe(Effect.ensuring(markReady))

          const cfg = yield* config.get()
          const sh = Shell.preferred(cfg.shell)
          const args = Shell.args(sh, input.command, cwd)
          let output = ""
          let aborted = false
          let timeout: string | undefined // kilocode_change

          const finish = Effect.uninterruptible(
            Effect.gen(function* () {
              if (aborted) {
                output += "\n\n" + ["<metadata>", "User aborted the command", "</metadata>"].join("\n")
              }
              if (timeout) output += "\n\n" + ["<metadata>", timeout, "</metadata>"].join("\n") // kilocode_change
              const completed = Date.now()
              // kilocode_change start
              if (flags.experimentalEventSystem) {
                yield* events.publish(SessionEvent.Shell.Ended, {
                  sessionID: input.sessionID,
                  timestamp: DateTime.makeUnsafe(completed),
                  callID: part.callID,
                  output,
                })
              }
              // kilocode_change end
              if (!msg.time.completed) {
                msg.time.completed = completed
                yield* sessions.updateMessage(msg)
              }
              if (part.state.status === "running") {
                part.state = {
                  status: "completed",
                  time: { ...part.state.time, end: completed },
                  input: part.state.input,
                  title: "",
                  metadata: { output },
                  output,
                }
                yield* sessions.updatePart(part)
              }
            }),
          )

          const exit = yield* restore(
            Effect.gen(function* () {
              const shellEnv = yield* plugin.trigger(
                "shell.env",
                { cwd, sessionID: input.sessionID, callID: part.callID },
                { env: {} },
              )
              const cmd = ChildProcess.make(sh, args, {
                cwd,
                extendEnv: true,
                env: { ...shellEnv.env, TERM: "dumb" },
                stdin: "ignore",
                forceKillAfter: "3 seconds",
              })
              const handle = yield* spawner.spawn(cmd)
              // kilocode_change start
              timeout = yield* CommandTimeout.drain(
                handle,
                Stream.runForEach(Stream.decodeText(handle.all), (chunk) =>
                  Effect.gen(function* () {
                    output += chunk
                    if (part.state.status === "running") {
                      part.state.metadata = { output }
                      yield* sessions.updatePart(part)
                    }
                  }),
                ),
                "shell command terminated",
              )
              // kilocode_change end
            }).pipe(Effect.scoped, Effect.orDie),
          ).pipe(Effect.exit)

          if (Exit.isFailure(exit) && Cause.hasInterrupts(exit.cause) && !Cause.hasDies(exit.cause)) {
            aborted = true
          }
          yield* finish

          if (Exit.isFailure(exit) && !aborted && !Cause.hasInterruptsOnly(exit.cause)) {
            return yield* Effect.failCause(exit.cause)
          }

          return { info: msg, parts: [part] }
        }),
      )
    })

    const getModel = Effect.fn("SessionPrompt.getModel")(function* (
      providerID: ProviderV2.ID,
      modelID: ModelV2.ID,
      sessionID: SessionID,
    ) {
      const exit = yield* provider.getModel(providerID, modelID).pipe(Effect.exit)
      if (Exit.isSuccess(exit)) return exit.value
      if (isInterrupted(exit.cause)) return yield* Effect.interrupt // kilocode_change
      const err = Cause.squash(exit.cause)
      if (Provider.ModelNotFoundError.isInstance(err)) {
        const hint = err.suggestions?.length ? ` Did you mean: ${err.suggestions.join(", ")}?` : ""
        const empty = unavailable(err) ? ` ${unavailable(err)}` : "" // kilocode_change
        yield* events.publish(Session.Event.Error, {
          sessionID,
          error: new NamedError.Unknown({
            message: `Model not found: ${err.providerID}/${err.modelID}.${hint}${empty}`, // kilocode_change
          }).toObject(),
        })
      }
      return yield* Effect.die(err)
    })

    const currentModel = Effect.fnUntraced(function* (sessionID: SessionID) {
      const current = yield* db
        .select({ model: SessionTable.model })
        .from(SessionTable)
        .where(eq(SessionTable.id, sessionID))
        .get()
        .pipe(Effect.orDie)
      if (current?.model) {
        return {
          providerID: ProviderV2.ID.make(current.model.providerID),
          modelID: ModelV2.ID.make(current.model.id),
          ...(current.model.variant && current.model.variant !== "default" ? { variant: current.model.variant } : {}),
        }
      }
      const match = yield* sessions
        .findMessage(sessionID, (m) => m.info.role === "user" && !!m.info.model)
        .pipe(Effect.orDie)
      if (Option.isSome(match) && match.value.info.role === "user") return match.value.info.model
      return yield* provider.defaultModel().pipe(Effect.orDie)
    })

    // kilocode_change start - prepare Goal admission without persisting or cancelling prior work
    const prepare = Effect.fn("SessionPrompt.prepare")(function* (input: PromptInput, defer = false) {
      // kilocode_change end
      const agentName = input.agent ?? (yield* sessions.get(input.sessionID).pipe(Effect.orDie)).agent // kilocode_change
      const ag = agentName ? yield* agents.get(agentName) : yield* agents.defaultInfo()
      if (!ag) {
        const available = (yield* agents.list()).filter((a) => !a.hidden).map((a) => a.name)
        const hint = available.length ? ` Available agents: ${available.join(", ")}` : ""
        const error = new NamedError.Unknown({ message: `Agent not found: "${agentName}".${hint}` })
        if (!defer) yield* events.publish(Session.Event.Error, { sessionID: input.sessionID, error: error.toObject() }) // kilocode_change - admission failure must not fail the running Goal
        throw error
      }
      const model = input.model ?? ag.model ?? (yield* currentModel(input.sessionID))
      // kilocode_change start - retain the source session variant across Agent Manager's model-less fork handoff
      const stored = !input.model && !ag.model ? model : undefined
      const same = ag.model && model.providerID === ag.model.providerID && model.modelID === ag.model.modelID
      const full =
        !input.variant && ag.variant && same
          ? yield* provider
              .getModel(model.providerID, model.modelID)
              .pipe(Effect.catchIf(Provider.ModelNotFoundError.isInstance, () => Effect.succeed(undefined)))
          : undefined
      const variant =
        input.variant ??
        (stored && "variant" in stored && typeof stored.variant === "string" ? stored.variant : undefined) ??
        (ag.variant && full?.variants?.[ag.variant] ? ag.variant : undefined)
      // kilocode_change end

      const info: SessionV1.User = {
        id: input.messageID ?? MessageID.ascending(),
        role: "user",
        sessionID: input.sessionID,
        time: { created: Date.now() },
        tools: input.tools,
        agent: ag.name,
        model: {
          providerID: model.providerID,
          modelID: model.modelID,
          variant,
        },
        system: input.system,
        format: input.format,
        editorContext: input.editorContext, // kilocode_change
      }

      // kilocode_change start - defer Goal model changes until admission succeeds
      const select = Effect.gen(function* () {
        const current = yield* sessions.get(input.sessionID).pipe(Effect.orDie)
        if (
          current.agent !== info.agent ||
          current.model?.providerID !== info.model.providerID ||
          current.model?.id !== info.model.modelID ||
          (current.model?.variant === "default" ? undefined : current.model?.variant) !== info.model.variant
        ) {
          yield* sessions.setAgentModel({
            sessionID: input.sessionID,
            agent: info.agent,
            model: {
              id: info.model.modelID,
              providerID: info.model.providerID,
              variant: info.model.variant ?? "default",
            },
            time: info.time.created,
          })
        }
      })
      if (!defer) yield* select
      // kilocode_change end
      yield* Effect.addFinalizer(() => instruction.clear(info.id))

      type Draft<T> = T extends SessionV1.Part ? Omit<T, "id"> & { id?: string } : never
      const assign = (part: Draft<SessionV1.Part>): SessionV1.Part => ({
        ...part,
        id: part.id ? PartID.make(part.id) : PartID.ascending(),
      })

      const ctx = yield* InstanceState.context // kilocode_change - resolve V1 reference roots for attachment authorization
      if (sovereign && (yield* sessions.get(input.sessionID).pipe(Effect.orDie)).directory !== ctx.directory) throw new Error("Session workspace mismatch") // kilocode_change
      const references = KiloConfiguredReference.resolveAll({
        references: (yield* config.get()).reference ?? {},
        directory: ctx.directory,
        worktree: ctx.worktree,
      }).filter((item) => item.kind !== "invalid")

      const referenceContextFromFilePart = Effect.fnUntraced(function* (
        part: Extract<PromptInput["parts"][number], { type: "file" }>,
        filepath: string,
      ) {
        const name = part.filename?.replace(/#\d+(?:-\d*)?$/, "")
        if (!name) return
        const slash = name.indexOf("/")
        if (slash === -1) return

        const reference = references.find((item) => item.name === name.slice(0, slash))
        if (!reference) return
        if (!FSUtil.contains(reference.path, filepath)) return

        return { root: reference.path } // kilocode_change - carry the Core reference root for authorization
      })

      // kilocode_change start
      const networkRestricted = yield* SandboxPolicy.networkRestricted(input.sessionID).pipe(
        Effect.provideService(Config.Service, config),
        Effect.provideService(Database.Service, database),
        Effect.provideService(InstanceRef, Instance.current),
      )
      // kilocode_change end
      const resolvePart: (part: PromptInput["parts"][number]) => Effect.Effect<Draft<SessionV1.Part>[]> = Effect.fn(
        "SessionPrompt.resolveUserPart",
      )(function* (part) {
        if (part.type === "file") {
          if (part.source?.type === "resource") {
            const { clientName, uri } = part.source
            yield* Effect.logInfo("mcp resource", { clientName, uri, mime: part.mime })
            const pieces: Draft<SessionV1.Part>[] = [
              {
                messageID: info.id,
                sessionID: input.sessionID,
                type: "text",
                synthetic: true,
                text: `Reading MCP resource: ${part.filename} (${uri})`,
              },
            ]
            // kilocode_change start
            const exit = yield* (
              sovereign || networkRestricted
                ? Effect.fail(new Error("Sandbox denied MCP resource access"))
                : mcp.readResource(clientName, uri)
            ).pipe(Effect.exit)
            // kilocode_change end
            if (Exit.isSuccess(exit)) {
              const content = exit.value
              if (!content) throw new Error(`Resource not found: ${clientName}/${uri}`)
              const items = Array.isArray(content.contents) ? content.contents : [content.contents]
              for (const c of items) {
                if (!c || typeof c !== "object") continue
                if ("text" in c && typeof c.text === "string" && c.text) {
                  pieces.push({
                    messageID: info.id,
                    sessionID: input.sessionID,
                    type: "text",
                    synthetic: true,
                    text: c.text,
                  })
                } else if ("blob" in c && typeof c.blob === "string" && c.blob) {
                  const mime = "mimeType" in c && typeof c.mimeType === "string" ? c.mimeType : part.mime
                  const filename = "uri" in c && typeof c.uri === "string" ? c.uri : part.filename
                  const size = mcpResourceBase64Size(c.blob)
                  if (!SUPPORTED_MCP_RESOURCE_ATTACHMENT_MIMES.has(mime)) {
                    pieces.push({
                      messageID: info.id,
                      sessionID: input.sessionID,
                      type: "text",
                      synthetic: true,
                      text: `[Binary MCP resource omitted: ${filename ?? uri} (${mime}, ${formatMcpResourceBytes(size)}) is not a supported attachment type]`,
                    })
                    continue
                  }
                  if (size > MAX_MCP_RESOURCE_BLOB_BYTES) {
                    pieces.push({
                      messageID: info.id,
                      sessionID: input.sessionID,
                      type: "text",
                      synthetic: true,
                      text: `[Binary MCP resource omitted: ${filename ?? uri} (${mime}, ${formatMcpResourceBytes(size)}) exceeds ${formatMcpResourceBytes(MAX_MCP_RESOURCE_BLOB_BYTES)}]`,
                    })
                    continue
                  }
                  pieces.push({
                    messageID: info.id,
                    sessionID: input.sessionID,
                    type: "text",
                    synthetic: true,
                    text: `[Binary MCP resource attached: ${filename ?? uri} (${mime})]`,
                  })
                  pieces.push({
                    messageID: info.id,
                    sessionID: input.sessionID,
                    type: "file",
                    mime,
                    filename,
                    url: `data:${mime};base64,${c.blob}`,
                  })
                }
              }
            } else {
              if (defer && isInterrupted(exit.cause)) return yield* Effect.interrupt // kilocode_change - preserve Goal admission cancellation
              const error = Cause.squash(exit.cause)
              if (defer) return yield* Effect.die(error) // kilocode_change - reject invalid Goal attachments during admission
              yield* Effect.logError("failed to read MCP resource", { error, clientName, uri })
              const message = error instanceof Error ? error.message : String(error)
              pieces.push({
                messageID: info.id,
                sessionID: input.sessionID,
                type: "text",
                synthetic: true,
                text: `Failed to read MCP resource ${part.filename}: ${message}`,
              })
            }
            return pieces
          }
          const url = new URL(part.url)
          switch (url.protocol) {
            case "data:":
              if (part.mime === "text/plain") {
                return [
                  {
                    messageID: info.id,
                    sessionID: input.sessionID,
                    type: "text",
                    synthetic: true,
                    text: `Called the Read tool with the following input: ${JSON.stringify({ filePath: part.filename })}`,
                  },
                  {
                    messageID: info.id,
                    sessionID: input.sessionID,
                    type: "text",
                    synthetic: true,
                    text: decodeDataUrl(part.url),
                  },
                  { ...part, messageID: info.id, sessionID: input.sessionID },
                ]
              }
              // kilocode_change start - normalize user image data before persistence
              if (KiloAttachment.classify(part.mime) === "raster") {
                const file: MessageV2.FilePart = {
                  ...part,
                  id: part.id ? PartID.make(part.id) : PartID.ascending(),
                  messageID: info.id,
                  sessionID: input.sessionID,
                }
                return [yield* image.normalize(file).pipe(Effect.orDie)]
              }
              // kilocode_change end
              break
            // kilocode_change start - resolve @-mentioned past chats into transcript context
            case "session:":
              return yield* SessionTranscript.resolve(part, {
                messageID: info.id,
                sessionID: input.sessionID,
                sessions,
              })
            // kilocode_change end
            case "file:": {
              yield* Effect.logInfo("file", { mime: part.mime })
              const filepath = fileURLToPath(part.url)
              const current = yield* InstanceState.context // kilocode_change
              if (sovereign) yield* Effect.promise(() => readable(current.directory, filepath)) // kilocode_change
              // kilocode_change start
              const reference = yield* referenceContextFromFilePart(part, filepath)
              // kilocode_change end
              const mime = (yield* fsys.isDir(filepath)) ? "application/x-directory" : part.mime

              const { read } = yield* registry.named()
              // kilocode_change start - authorize prompt attachments like model-issued read calls
              const controller = new AbortController()
              const ask: Tool.Context["ask"] = (request) =>
                Effect.gen(function* () {
                  const session = yield* sessions.get(input.sessionID)
                  yield* KiloSessionPrompt.askPermission({
                    permission,
                    agents,
                    sessions,
                    agent: ag,
                    session,
                    request: {
                      ...request,
                      sessionID: input.sessionID,
                    },
                  })
                }).pipe(Effect.orDie)
              const ctx = (extra?: Tool.Context["extra"]): Tool.Context => ({
                sessionID: input.sessionID,
                abort: controller.signal,
                agent: ag.name,
                messageID: info.id,
                extra: { ...extra, referenceRoot: reference?.root, includeInstructions: false, denyDirectory: true },
                messages: [],
                metadata: () => Effect.void,
                ask,
              })
              // kilocode_change end
              const execRead = (args: Parameters<typeof read.execute>[0], extra?: Tool.Context["extra"]) => {
                return read
                  .execute(args, ctx(extra)) // kilocode_change - enforce read and external_directory permissions
                  .pipe(Effect.onInterrupt(() => Effect.sync(() => controller.abort())))
              }

              if (mime === "text/plain") {
                let offset: number | undefined
                let limit: number | undefined
                const range = { start: url.searchParams.get("start"), end: url.searchParams.get("end") }
                if (range.start != null) {
                  const filePathURI = part.url.split("?")[0]
                  let start = parseInt(range.start)
                  let end = range.end ? parseInt(range.end) : undefined
                  if (!sovereign && start === end) { // kilocode_change
                    const symbols = yield* lsp.documentSymbol(filePathURI).pipe(Effect.catch(() => Effect.succeed([])))
                    for (const symbol of symbols) {
                      let r: LSP.Range | undefined
                      if ("range" in symbol) r = symbol.range
                      else if ("location" in symbol) r = symbol.location.range
                      if (r?.start?.line && r?.start?.line === start) {
                        start = r.start.line
                        end = r?.end?.line ?? start
                        break
                      }
                    }
                  }
                  offset = Math.max(start, 1)
                  if (end) limit = end - (offset - 1)
                }
                const args = { filePath: filepath, offset, limit }
                const pieces: Draft<SessionV1.Part>[] = [
                  {
                    messageID: info.id,
                    sessionID: input.sessionID,
                    type: "text",
                    synthetic: true,
                    text: `Called the Read tool with the following input: ${JSON.stringify(args)}`,
                  },
                ]
                const exit = yield* provider.getModel(info.model.providerID, info.model.modelID).pipe(
                  Effect.flatMap((mdl) => execRead(args, { model: mdl })),
                  Effect.exit,
                )
                if (Exit.isSuccess(exit)) {
                  const result = exit.value
                  pieces.push({
                    messageID: info.id,
                    sessionID: input.sessionID,
                    type: "text",
                    synthetic: true,
                    text: result.output,
                  })
                  if (result.attachments?.length) {
                    pieces.push(
                      ...result.attachments.map((a) => ({
                        ...a,
                        synthetic: true,
                        filename: a.filename ?? part.filename,
                        messageID: info.id,
                        sessionID: input.sessionID,
                      })),
                    )
                  } else {
                    pieces.push({ ...part, mime, messageID: info.id, sessionID: input.sessionID })
                  }
                } else {
                  if (defer && isInterrupted(exit.cause)) return yield* Effect.interrupt // kilocode_change - preserve Goal admission cancellation
                  const error = Cause.squash(exit.cause)
                  if (defer) return yield* Effect.die(error) // kilocode_change - reject invalid Goal attachments during admission
                  yield* Effect.logError("failed to read file", { error, filepath })
                  const message = error instanceof Error ? error.message : String(error)
                  yield* events.publish(Session.Event.Error, {
                    sessionID: input.sessionID,
                    error: new NamedError.Unknown({ message }).toObject(),
                  })
                  pieces.push({
                    messageID: info.id,
                    sessionID: input.sessionID,
                    type: "text",
                    synthetic: true,
                    text: `Read tool failed to read ${filepath} with the following error: ${message}`,
                  })
                }
                return pieces
              }

              if (mime === "application/x-directory") {
                const args = { filePath: filepath }
                const exit = yield* execRead(args).pipe(Effect.exit)
                if (Exit.isFailure(exit)) {
                  if (defer && isInterrupted(exit.cause)) return yield* Effect.interrupt // kilocode_change - preserve Goal admission cancellation
                  const error = Cause.squash(exit.cause)
                  if (defer) return yield* Effect.die(error) // kilocode_change - reject invalid Goal attachments during admission
                  yield* Effect.logError("failed to read directory", { error, filepath })
                  const message = error instanceof Error ? error.message : String(error)
                  yield* events.publish(Session.Event.Error, {
                    sessionID: input.sessionID,
                    error: new NamedError.Unknown({ message }).toObject(),
                  })
                  return [
                    {
                      messageID: info.id,
                      sessionID: input.sessionID,
                      type: "text",
                      synthetic: true,
                      text: `Read tool failed to read ${filepath} with the following error: ${message}`,
                    },
                  ]
                }
                return [
                  {
                    messageID: info.id,
                    sessionID: input.sessionID,
                    type: "text",
                    synthetic: true,
                    text: `Called the Read tool with the following input: ${JSON.stringify(args)}`,
                  },
                  {
                    messageID: info.id,
                    sessionID: input.sessionID,
                    type: "text",
                    synthetic: true,
                    text: exit.value.output,
                  },
                  { ...part, mime, messageID: info.id, sessionID: input.sessionID },
                ]
              }

              // kilocode_change start - authorize metadata, then reopen and verify before consuming bytes
              const access = yield* Effect.gen(function* () {
                const file = yield* KiloReadObject.file(filepath)
                const instance = yield* InstanceState.context
                const context = ctx()
                const explicit = reference ? yield* KiloReference.path(fsys, reference.root, file.target) : false
                const referenced =
                  explicit || (yield* KiloReference.contains({ fs: fsys, references, target: file.target }))
                yield* assertExternalDirectoryEffect(context, file.target, { bypass: referenced, kind: "file" })
                yield* context.ask({
                  permission: "read",
                  patterns: [...new Set([filepath, file.target].map((item) => path.relative(instance.worktree, item)))],
                  always: ["*"],
                  metadata: {},
                })

                // kilocode_change start - every image/* attachment keeps the base64 cap it had before, so a
                // huge .svg or .ico cannot be read unbounded into memory; only Photon normalization below is
                // restricted to rasters, since that is the part that cannot decode markup/icon formats.
                return yield* KiloReadObject.use(file, (bound) =>
                  Effect.gen(function* () {
                    const limit = mime.startsWith("image/")
                      ? ((yield* config.get()).attachment?.image?.max_base64_bytes ?? Image.MAX_BASE64_BYTES)
                      : undefined
                    const raw = limit === undefined ? undefined : Math.floor(limit / 4) * 3 + 1
                    const bytes = yield* Effect.tryPromise({
                      try: (signal) => bound.read(raw, AbortSignal.any([context.abort, signal])),
                      catch: (err) => (err instanceof Error ? err : new Error(String(err))),
                    })
                    if (limit !== undefined) {
                      const encoded = Math.ceil(bytes.byteLength / 3) * 4
                      if (encoded > limit) {
                        return yield* Effect.fail(
                          new Image.SizeError({
                            bytes: encoded,
                            max: limit,
                            width: 0,
                            height: 0,
                            max_width: 0,
                            max_height: 0,
                          }),
                        )
                      }
                    }
                    const file: MessageV2.FilePart = {
                      id: part.id ? PartID.make(part.id) : PartID.ascending(),
                      messageID: info.id,
                      sessionID: input.sessionID,
                      type: "file",
                      url: `data:${mime};base64,${bytes.toString("base64")}`,
                      mime,
                      filename: part.filename!,
                      source: part.source,
                    }
                    return KiloAttachment.classify(mime) === "raster" ? yield* image.normalize(file) : file
                  }),
                  sovereign ? instance.directory : undefined,
                )
                // kilocode_change end
              }).pipe(Effect.exit)
              if (Exit.isFailure(access)) {
                if (defer && isInterrupted(access.cause)) return yield* Effect.interrupt
                const error = Cause.squash(access.cause)
                if (defer) return yield* Effect.die(error)
                if (
                  error instanceof Image.InvalidDataUrlError ||
                  error instanceof Image.DecodeError ||
                  error instanceof Image.SizeError
                )
                  return yield* Effect.die(error)
                yield* Effect.logError("failed to read file", { error, filepath })
                const message = error instanceof Error ? error.message : String(error)
                yield* events.publish(Session.Event.Error, {
                  sessionID: input.sessionID,
                  error: new NamedError.Unknown({ message }).toObject(),
                })
                return [
                  {
                    messageID: info.id,
                    sessionID: input.sessionID,
                    type: "text",
                    synthetic: true,
                    text: `Read tool failed to read ${filepath} with the following error: ${message}`,
                  },
                ]
              }
              // kilocode_change end
              return [
                {
                  messageID: info.id,
                  sessionID: input.sessionID,
                  type: "text",
                  synthetic: true,
                  text: `Called the Read tool with the following input: {"filePath":"${filepath}"}`,
                },
                access.value, // kilocode_change - retain the attachment read through the authorized object
              ]
            }
          }
        }

        if (part.type === "agent") {
          const perm = Permission.evaluate("task", part.name, ag.permission)
          const hint = perm.action === "deny" ? " . Invoked by user; guaranteed to exist." : ""
          return [
            { ...part, messageID: info.id, sessionID: input.sessionID },
            {
              messageID: info.id,
              sessionID: input.sessionID,
              type: "text",
              synthetic: true,
              text:
                " Use the above message and context to generate a prompt and call the task tool with subagent: " +
                part.name +
                hint,
            },
          ]
        }

        return [{ ...part, messageID: info.id, sessionID: input.sessionID }]
      })

      // kilocode_change start - expand references from direct prompt text, not only command templates
      const submittedParts: Types.DeepMutable<PromptInput["parts"]> = [...input.parts]
      const attached = new Set(
        input.parts.flatMap((part) =>
          part.type === "file" && part.mime === "application/x-directory" ? [part.url] : [],
        ),
      )
      for (const part of input.parts) {
        if (part.type !== "text" || part.synthetic) continue
        for (const reference of yield* resolveReferenceParts(part.text, attached)) {
          if (reference.type === "file" && attached.has(reference.url)) continue
          if (reference.type === "file") {
            attached.add(reference.url)
          }
          submittedParts.push(reference)
        }
      }
      // kilocode_change end

      // kilocode_change start - asText relabels SVG as source text; it is not an image mime any provider accepts
      const resolvedParts = yield* Effect.forEach(submittedParts.map(KiloAttachment.asText), resolvePart, {
        concurrency: "unbounded",
      }).pipe(Effect.map((x) => x.flat().map(assign)))
      // kilocode_change end

      yield* plugin.trigger(
        "chat.message",
        {
          sessionID: input.sessionID,
          agent: input.agent,
          model: input.model,
          messageID: input.messageID,
          variant: input.variant,
        },
        { message: info, parts: resolvedParts },
      )

      // kilocode_change - kilo normalizes images inside resolvePart, so there is no separate normalization pass here (unlike upstream)
      const parts = resolvedParts

      const parsed = decodeMessageInfo(info, { errors: "all", propertyOrder: "original" })
      if (Exit.isFailure(parsed)) {
        yield* Effect.logError("invalid user message before save", {
          sessionID: input.sessionID,
          messageID: info.id,
          agent: info.agent,
          model: info.model,
          cause: Cause.pretty(parsed.cause),
        })
      }
      for (const [index, part] of parts.entries()) {
        const p = decodeMessagePart(part, { errors: "all", propertyOrder: "original" })
        if (Exit.isSuccess(p)) continue
        yield* Effect.logError("invalid user part before save", {
          sessionID: input.sessionID,
          messageID: info.id,
          partID: part.id,
          partType: part.type,
          index,
          cause: Cause.pretty(p.cause),
          part,
        })
      }

      // kilocode_change start - commit the prepared Goal message only after cancellation fences
      return Effect.gen(function* () {
        if (defer) yield* select
        yield* sessions.updateMessage(info)
        for (const part of parts) yield* sessions.updatePart(part)

        return { info, parts }
      })
      // kilocode_change end
    }) // kilocode_change - scope preparation and persistence together for normal prompts

    const createUserMessage = (input: PromptInput) => prepare(input).pipe(Effect.flatten, Effect.scoped) // kilocode_change

    // kilocode_change start
    const prompt: (
      input: PromptInput,
      prior?: KiloSessionControl.Ticket,
    ) => Effect.Effect<SessionV1.WithParts, Image.Error> = Effect.fn("SessionPrompt.prompt")(
      function* (input: PromptInput, prior?: KiloSessionControl.Ticket) {
        const background = KiloSessionControl.background(input.parts)
        // kilocode_change - a real user message takes priority over an active goal
        // for its turn but must not pause the goal; the goal loop resumes after it.
        const human = input.parts.some((part) => part.type !== "text" || !part.synthetic)
        const ticket = prior ?? (yield* control.begin(input.sessionID, input.noReply !== true && human))
        // kilocode_change end
        const session = yield* sessions.get(input.sessionID).pipe(Effect.orDie)
        yield* revert.cleanup(session)
        // kilocode_change start - recover interrupted Kilo turns before accepting a follow-up
        yield* KiloSessionPrompt.recoverDanglingAssistant({ sessionID: input.sessionID, status, sessions })
        yield* KiloSessionPrompt.recoverProviderFinishError({ sessionID: input.sessionID, status, sessions })
        yield* KiloSessionPrompt.recoverFailedAssistant({ sessionID: input.sessionID, status, sessions })
        // kilocode_change end
        // kilocode_change start
        const message = yield* background
          ? createUserMessage(input)
          : KiloSessionPrompt.intake(
              input.sessionID,
              Effect.suspend(() => (ticket.current() ? createUserMessage(input) : Effect.interrupt)),
            )
        // kilocode_change end
        yield* sessions.touch(input.sessionID)

        const permissions: PermissionV1.Rule[] = []
        for (const [t, enabled] of Object.entries(input.tools ?? {})) {
          permissions.push({ permission: t, action: enabled ? "allow" : "deny", pattern: "*" })
        }
        if (permissions.length > 0) {
          // kilocode_change start - preserve inherited task restrictions while refreshing prompt tool toggles
          const merged = KiloSessionPrompt.mergeToolPermissions({
            existing: session.permission ?? [],
            toggles: permissions,
          })
          session.permission = merged
          yield* sessions.setPermission({ sessionID: session.id, permission: merged })
          // kilocode_change end
        }

        // kilocode_change start — register the queued follow-up before dismissing blockers.
        // Otherwise the old turn can resume from a dismissed question and start another
        // LLM step before hasFollowup observes the replacement prompt.
        if (!ticket.running()) return message
        const dismiss = Effect.gen(function* () {
          yield* Effect.promise(() => Suggestion.dismissAll(input.sessionID)).pipe(Effect.orDie)
          // Background results must wait for the user's answer, not dismiss it.
          if (background) return
          yield* question.dismissAll(input.sessionID)
        })
        if (input.noReply === true) {
          yield* dismiss
          return message
        }
        // Tell the parent when a human steers this subagent; only a turn that will run counts.
        const steer = { session, parts: input.parts, messageID: message.info.id }
        yield* KiloSessionSteering.notify({ ...steer, config, flags, database })
        // Queue tails and runner fibers can resume outside the HTTP request's
        // ambient instance context; bridge both Effect refs and legacy ALS.
        const bridge = yield* EffectBridge.make()
        return yield* KiloSessionPromptQueue.enqueue(
          input.sessionID,
          message.info.id,
          bridge.run(
            loop({ sessionID: input.sessionID, snapshotInitialization: input.snapshotInitialization }, ticket).pipe(
              Effect.orDie,
            ),
          ), // kilocode_change
          bridge.run(lastAssistant(input.sessionID)),
          dismiss,
          !background,
        )
        // kilocode_change end
      },
      Effect.catchTag("NotFoundError", Effect.die),
      (work, input) => drain.track(input.sessionID, work), // kilocode_change
    )

    const lastAssistant = Effect.fnUntraced(function* (sessionID: SessionID) {
      // kilocode_change start - retry when cancel races before shellImpl writes messages
      for (let attempt = 0; attempt < 10; attempt++) {
        const match = yield* sessions.findMessage(sessionID, (m) => m.info.role !== "user")
        if (Option.isSome(match)) return match.value
        const msgs = yield* sessions.messages({ sessionID, limit: 1 })
        if (msgs.length > 0) return msgs[0]
        yield* Effect.sleep("50 millis")
      }
      // kilocode_change end
      throw new Error("Impossible")
    })

    // kilocode_change — mutable close-reason per session, set by runLoop and read by loop
    const closeReasons = new Map<string, KiloSession.CloseReason>()

    // kilocode_change start - retain request-scoped snapshot initialization policy
    const runLoop: (input: LoopInput) => Effect.Effect<MessageV2.WithParts, NotFoundError> = Effect.fn(
      "SessionPrompt.run",
    )(function* (input: LoopInput) {
      const sessionID = input.sessionID
      // kilocode_change end
      // kilocode_change — cache environment details per turn (prompt caching)
      const envCache: KiloSessionPrompt.EnvCache = {}
      const memoryCache = KiloSessionPrompt.memoryCache() // kilocode_change
      const board = BoardContext.cache() // kilocode_change
      closeReasons.delete(sessionID) // kilocode_change
      let compactionAttempts = 0 // kilocode_change - cap compaction attempts per turn to avoid infinite loops
      const ctx = yield* InstanceState.context
      let structured: unknown
      let step = 0
      const session = yield* sessions.get(sessionID).pipe(Effect.orDie)

      if (sovereign && session.directory !== ctx.directory) throw new Error("Session workspace mismatch") // kilocode_change

      // kilocode_change start - recover normal desktop coding turns with the native tools and permissions
      const configured = !sovereign && existsSync(joinPath(ctx.directory, "sovereign.verify.json"))
      const workerCheck = configured && session.parentID ? workerVerification() : undefined
      let recovery: ReturnType<typeof Sovereign.recovery> | undefined
      const failedTierTurns = new Set<string>()
      const continuedThinking = new Map<string, MessageID>()
      const exhaustedThinking = new Set<string>()
      const spentReasoning = new Set<MessageID>()
      let changedThinkingCheckpoint: string | undefined
      let actionRetry: string | undefined
      // Native edit and write share the filesystem edit permission. Count decisions
      // on its target across assistant messages, including a change of model tier.
      let editDenials: { user: string; snapshot: string; targets: Map<string, number> } | undefined
      let debugLookup: string | undefined
      let debugRead: string | undefined
      const debugRetries = new Set<string>()
      let planRead: { user: MessageID; after: MessageID; file: string; cue: (received: boolean) => string } | undefined // kilocode_change
      let draftTurn: MessageID | undefined // kilocode_change
      let initialDraft: { user: MessageID; file: string; empty: boolean } | undefined
      const planRetries = new Map<string, Set<string>>()
      let revisionRead: { input: { filePath: string; offset: number; limit: number }; accepted?: string } | undefined
      const editReplays = new Map<string, string>()
      const revisionAttempts = new Map<string, number>()
      const modeFailures = new Map<string, number>()
      let approvedDebugUser: string | undefined
      let approvedDebugFiles: string[] = []
      let pendingDebugQuestion: { id: string; userID: string; files: string[] } | undefined
      const pendingInspections: string[] = []
      const readRepairSites = new Set<string>()
      const retriedRepairReplies = new Set<string>()
      let projectedTurn: string | undefined
      let retriedNarratedPlan = false
      let editRouting: ReturnType<typeof Sovereign.recovery> | undefined
      let stoppedEdit = false
      const invalidToolRetry = Sovereign.invalidToolRetries()
      const parentRepairRoute = Effect.fnUntraced(function* (requested: MessageV2.User["model"]) {
        return recovery ?? (editRouting ??= Sovereign.recovery(yield* Sovereign.installed(provider, requested)))
      })
      const nextInvalidToolAction = Effect.fnUntraced(function* (requested: MessageV2.User["model"]) {
        const route = yield* parentRepairRoute(requested)
        if (KiloSessionPromptQueue.hasFollowup(sessionID)) return "stalled" as const
        const action = invalidToolRetry(route)
        if (action === "handoff") yield* Effect.logInfo("sovereign repair", {
          "session.id": sessionID, action, model: route.model?.modelID, reason: "invalid tool arguments",
        })
        return action
      })
      let invalidFinish: string | undefined
      let unresolvedInvalidTool: string | undefined
      let stoppedInvalidTool = false
      const locationLookups = new Set<string>()
      let stoppedNoChange = false
      let inspectedNoChange: string | undefined
      let packageRepairSteps = 0
      const editAttempts = new Map<string, number>() // kilocode_change
      let guidance: string | undefined
      let checkpoint: string | undefined
      let candidate: string | undefined
      let failure: string | undefined
      const cachedChecks = new Map<string, {snapshot: string; check: Check}>()
      let checked: MessageID | undefined
      let consumedParallelFailure: PartID | undefined
      let parallelPlanConsumed = false
      let dispatchedParallelPlan = false
      let selectedDraft: ReturnType<typeof preferredDraftRead>
      const resumedParallelReceipts = new Set<string>() // kilocode_change
      const offeredRestores = new Set<string>() // kilocode_change
      const offeredEditRetries = new Set<string>() // kilocode_change
      let checkedInitialState = false
      let inspectionsAfterEdit: number | undefined
      let pendingProjectCheck: string | undefined
      let workflowStalled = false
      let brief = false
      let strategy: Focused.Strategy | undefined
      let reason: string | undefined
      let unchanged: string | undefined
      let trial: Focused.RejectedTrial | undefined
      let latestChecks: Check[] = []
      let buildable: string | undefined
      let previousFailure: string | undefined
      let terminal: string | undefined
      let verifiedWorkerReport:string|undefined
      const seen = new Set<string>()
      const observations = new Set<string>()
      let initialized = false
      let original: MessageV2.WithParts | undefined
      let reset: MessageV2.Assistant | undefined
      let resetTree: string | undefined
      let budgetStage = 0
      const verification = configured ? yield* projectVerification : undefined
      const spec = !sovereign && experiment() === "focused" ? Focused.scope(ctx.directory, verification?.repair) : undefined
      const immutableInputs = (yield* config.get()).immutable_inputs
      const checks = verification?.checks
      const declared = new Set(checks?.map((check) => check.command))
      const workerPlan = configured ? yield* parallelPlan : undefined
      const hasParallelPlan = !!workerPlan
      const evidence = Sovereign.retryEvidence()
      const hydratedTasks = new Set<string>()
      const observe = Effect.fnUntraced(function* (message: MessageV2.WithParts) {
        evidence.observe(message, ctx.directory, immutableInputs)
        // Older foreground task records have the child session ID but no structured
        // handoff. Recover only the invocation inside this recorded call interval.
        for (const part of message.parts) {
          if (part.type !== "tool" || part.tool !== "task" || hydratedTasks.has(part.id) ||
              (part.state.status !== "completed" && part.state.status !== "error")) continue
          hydratedTasks.add(part.id)
          const meta = part.state.metadata
          if (!meta || Array.isArray(meta.workerEdits) || meta.background || meta.parentSessionId !== sessionID ||
              typeof meta.sessionId !== "string" || !meta.sessionId.startsWith("ses_")) continue
          const child = yield* sessions.get(SessionID.make(meta.sessionId)).pipe(Effect.catchTag("NotFoundError", () => Effect.succeed(undefined)))
          if (child?.parentID !== sessionID) continue
          const history = yield* sessions.messages({sessionID: child.id})
          const interval = part.state.time
          const window = history.filter(row => row.info.time.created >= interval.start && row.info.time.created <= interval.end)
          const requests = window.filter(workerRequest)
          if (requests.length !== 1) continue
          const ledger = editReceipts()
          for (const row of workerTurn(window, requests[0].info.id)) {
            if (row.info.role === "assistant")
              ledger.observe(row, row.info.path.cwd)
          }
          evidence.importWorkerEdits(ledger.results(16))
        }
      })
      let recoveryPlan = ""
      let planRevision = ""
      let changedFiles: string[] = []
      // A failed tactic is still recorded, even when it no longer owns the next edit.
      const deniedTargets = new Set<string>()
      const retiredReplacements = new Set<string>()
      let redirectEdit: string | undefined
      const replacementKey = (item: ReturnType<typeof pendingEdits>["pending"][number]) =>
        JSON.stringify([item.path, item.change.before, item.change.after, item.all])
      let criteria: ReturnType<typeof requestedOutcomes> = []
      let editReview: { edit: string; tree: string; commands: string[]; evidence: string[]; rejections: Set<string> } | undefined
      let requiredStandalone: { user: string; command: string } | undefined
      let requestedTest = false
      let projectChecks: ReadonlySet<string> | null | undefined
      let publicTest: string | null | undefined
      let lastCheckEdit: string | undefined
      let checkedTree: string | undefined
      let schemaPlan: SqliteSchemaPlan | null | undefined
      let cliFunctions: string[] = []
      let schemaPlanAttempts = 0
      let lastSchemaEdit: string | undefined
      let lastInstrumentedEdit: string | undefined
      const failedProposals = new Map<string,string>()
      let invalidSources = parserRejections()
      let supplementalProof: {tree:string;sqliteSchema?:SqliteSchemaPlan;instrumentation?:"undefined-behavior";passed:string[];failures?:string[];locations?:PublicUnitLocations;returnAssertion?:{file:string;line:number;receipt:string}} | undefined
      const returnProbes = new Set<string>()
      let observedReturn: {tree: string; file: string; sha: string; caller: string; assertion: number; line: number} | undefined
      const tracedBranches = new Map<string, CheckedTrace>()
      const nativeApis = new Map<string,Awaited<ReturnType<typeof nativePublicApi>>>()
      let nativeFailure: {tree:string;file:string;source:string;sites:ReadonlySet<number>;scope?:NativeFunctionScope} | undefined
      let privateCheck: {token:string;tree:string;file:string;sha:string;source:string;contents:string[];proof:NonNullable<typeof supplementalProof>} | undefined
      const privateChecks = new Map<string,number>()
      const comparisonsBySource = new Map<string, CheckedComparison>() // kilocode_change
      const privateSources = new Map<string,Set<string>>()
      let comparisons = 0
      let proposedFrom: {tree:string;file:string;source:string} | undefined
      let checkedExit: number | undefined
      let checkDiagnostic: string | undefined
      let checkObservation: string | undefined // kilocode_change
      let testAttempts = 0
      let finalRestore = false
      let parentOffers: { user: string; checks: Set<string>; lastCheck: string; tree: string; editID?: string } | undefined
      let parentRepair: { user: string; callID: string; tree: string; file: string; sha: string; receipt: string; context: readonly string[]; replacement?: {startLine: number; endLine: number; newString: string} } | undefined
      let checkedWrite: StreamInput["localWrite"]
      const publicReads = new Set<string>()
      const drafts = repairDrafts()
      let rejectedDraft: { id: string; scope: string; text: string; line: number; error: string } | undefined
      const bestPublic = new Map<string, {cases?:string[]; locations?:PublicUnitLocations; cComparisons?:CComparisonTrace; runtime:boolean; baselinePassed:boolean; supplemental?:string[]; source:string; sha:string; tree:string}>()
      let initialUnit: { tree: string; locations: PublicUnitLocations } | undefined
      const previousContractFailure = new Map<string,{tree:string; key:string}>()
      const checkedSourceLineage = new Map<string,string>()
      let rejectedSources = rejectedRepairs() // kilocode_change
      let editValidation: EditValidation | undefined
      const sourceDiagnoses = new Map<string, ReturnType<typeof checkedDiagnosis>>()
      let repairScope = repairLocations()
      let retryWorkflow: string | undefined
      let observeAssertions = publicAssertionHistory()
      let earlierAssertions: ReturnType<typeof observeAssertions>
      const checkedProposals = new Map<string, number>()
      const completeRecovery = publicCheckRecovery()
      let rewriteFile: string | undefined
      let rewriteTries = 0
      let confinedBuild: ReturnType<typeof registeredBuild> | null
      const requestedReads = new Set<string>()
      let reviewFiles = false
      let searchRoot = ctx.directory
      const probed = new Set<string>()
      const challengedOutcomes = new Set<string>()
      const findingsFor = (messages: MessageV2.WithParts[], user: string) => !reviewFiles || !criteria.length ? [] :
        outcomeFindings(criteria, messages.filter(message => message.info.role === "assistant" && message.info.parentID === user)
          .flatMap(message => message.parts.filter((part): part is MessageV2.ToolPart => part.type === "tool")), ctx.directory, immutableInputs)
      const activeEdits = (messages: MessageV2.WithParts[], user: string) => {
        const result = pendingEdits(messages, user, ctx.directory)
        const findings = result.pending.length ? findingsFor(messages, user) : []
        return { ...result, pending: result.pending.filter(item =>
          !tacticForOutcome(item.path, item.replacement, findings, ctx.directory) &&
          !(item.ambiguous && recovery && declared.size) && !deniedTargets.has(item.path) && !retiredReplacements.has(replacementKey(item))) }
      }
      let firstCheckpoint: string | undefined
      let browserReviewOffered = false
      let outcomeReviewOffered = false
      let reviewedChecks: string[] = []
      let artifact: { probe: NonNullable<ReturnType<typeof artifactReview>>; challenged: boolean } | undefined

      const retry = Effect.fnUntraced(function* (diagnostic: string, tree: string | undefined) {
        if (!recovery) return false
        if (spec && latestChecks.length && recovery.model?.providerID === "ollama") {
          const key = latestChecks.find(check => !check.passed)?.evidence?.identity ?? diagnostic
          if (previousFailure === key || seen.has(JSON.stringify([tree, key]))) strategy = "edit"
          previousFailure = key
          seen.add(JSON.stringify([tree, key]))
          guidance = "Inspect the verified failure and make a correction.\n" + diagnostic.slice(-3600)
          return true
        }
        const failedCheck = latestChecks.find(check => !check.passed)
        const identity = failedCheck && diagnostic === failure ? Sovereign.checkIdentity(failedCheck, ctx.directory) : diagnostic
        const action = recovery.fail(JSON.stringify([tree ?? "", identity]))
        observations.clear()
        if (recovery.repeated) {
          const failed = latestChecks.find(check => !check.passed)
          evidence.notice("check", failed?.name ?? "project verification", failed?.evidence?.detail ?? diagnostic,
            "Inspect the first failing check" + (failed ? " " + JSON.stringify(failed.name) : "") +
            (failed?.evidence?.location ? " at " + failed.evidence.location : " using its latest diagnostic") +
            ". Change the responsible implementation before rerunning it.")
        }
        const browser = latestChecks.find(check => !check.passed && browserFailure(check.output))
        if (action === "stalled" && browser && !browserReviewOffered) {
          // Give the last approved tier one direct correction opportunity with
          // the exact locator and observed state before stopping repeated checks.
          browserReviewOffered = true
          guidance = "Repair the application directly. Compare the original check's locator with the observed accessible state and the current rendering code. Preserve verification inputs and re-run the check after editing.\n" + diagnostic
          return true
        }
        if (action === "stalled") {
          workflowStalled = true
          yield* Effect.logInfo("sovereign recovery stalled", { "session.id": sessionID, model: recovery.model?.modelID })
          return false
        }
        if (action === "handoff") compactionAttempts = 0
        const direction = action === "requirements"
          ? "Re-read the task and the failing contract. Change your approach and preserve compatible behavior."
          : "Inspect the failing behavior and make a focused correction. Keep unrelated changes intact."
        guidance = (recovery.repeated ? "Repeated attempt at the same checkpoint. Do not repeat that strategy. " : "") + direction + (browser ? " Compare the original browser contract with the current application rendering. Preserve the verification inputs. Use the parent tools directly if delegation exceeds context." : "") + "\n\nLatest verification failure:\n" + diagnostic.slice(-3600)
        yield* Effect.logInfo("sovereign repair", { "session.id": sessionID, action, model: recovery.model?.modelID })
        return true
      })

      const recoverContext = Effect.fnUntraced(function* (message: MessageV2.Assistant) {
        if (
          !recovery || !original || message.error?.name !== "ContextOverflowError" ||
          KiloSessionPromptQueue.hasFollowup(sessionID)
        ) return false
        const tree = (yield* snapshots.track({ sessionID, messageID: message.id, snapshotInitialization: "wait" })) ?? candidate
        if (spec && failure && latestChecks.length && tree && tree === candidate && recovery.model?.providerID === "ollama") {
          strategy = "edit"
          reset = message
          closeReasons.delete(sessionID)
          return true
        }
        const next = recovery.advance()
        // A fresh context cannot remove fixed schema overhead. On a second
        // overflow at this snapshot try a smaller projection before stopping.
        if (!next && reset && tree === resetTree && budgetStage >= 2) return false
        budgetStage = !next && reset && tree === resetTree ? 2 : 1
        resetTree = tree
        reset = message
        compactionAttempts = 0
        closeReasons.delete(sessionID)
        guidance = "The previous context exceeded the model limit. Resume the original request from the current files and preserve existing edits." +
          (failure ? "\n\nLatest verification failure:\n" + failure.slice(-2400) : "")
        yield* Effect.logInfo("sovereign context recovery", {
          "session.id": sessionID, action: next ? "handoff" : "fresh-context", model: recovery.model?.modelID, checkpoint: tree,
        })
        return true
      })

      const verifiedCheck = (messageID: MessageID) => (name: string, command: string) => Effect.gen(function* () {
        const prior = cachedChecks.get(JSON.stringify([name, command]))
        if (!prior?.check.passed) return
        const current = yield* snapshots.track({ sessionID, messageID, snapshotInitialization: "wait" })
        return current === prior.snapshot ? prior.check : undefined
      })

      const verifyTurn = Effect.fnUntraced(function* (lastUser: MessageV2.User, assistantID: MessageID,
        trigger?: "stalled-write" | "after-edit-build" | "after-edit-test" | "after-edit-browser" | "delegated-edits") {
        const partialName = trigger === "after-edit-build" ? "build" : trigger === "after-edit-test" ? "test" : trigger === "after-edit-browser" ? "browser" : undefined
        const partial = partialName && checks?.find(check => check.name === partialName)
        if (lastUser.agent === "plan" || !configured || (!partial && checked === assistantID) || KiloSessionPromptQueue.hasFollowup(sessionID)) return false
        const msgs = yield* MessageV2.filterCompactedEffect(sessionID).pipe(Effect.provideService(Database.Service, database))
        const parts = msgs.filter(({ info }) => info.role === "assistant" && info.parentID === lastUser.id)
          .flatMap((message) => message.parts)
          .filter((part) => part.type === "tool")
        const isVerification = (part: SessionV1.ToolPart) =>
          part.tool === "background_process" && part.state.input.action === "verify_project" &&
          (!part.state.input.phase || (part.state.status === "completed" && part.state.metadata?.checks?.some((check: Check) => !check.passed)))
        const latestVerification = parts.findLastIndex(isVerification)
        const changed = parts.slice(latestVerification + 1).some((part) =>
          (Sovereign.mutationTools.has(part.tool) ||
            (part.tool === "background_process" && part.state.input.action === "verify_parallel" &&
              part.state.status === "completed" && part.state.metadata?.parallel?.status === "passed" &&
              part.state.metadata.parallel.publishedFiles?.length > 0)) &&
          part.state.status === "completed" &&
          !unchangedPath(part),
        )
        for (const message of msgs) {
          if (message.info.id === lastUser.id || (message.info.role === "assistant" && message.info.parentID === lastUser.id))
            yield* observe(message)
        }
        const automaticChecks = parts.filter((part) => isVerification(part) && part.state.input.automatic === true)
        const confirmedDebug = lastUser.agent === "debug" && approvedDebugUser === lastUser.id
        let tree = (recovery || confirmedDebug) ? yield* snapshots.track({ sessionID, messageID: assistantID, snapshotInitialization: "wait" }) : undefined
        const changedTree = !!recovery && !!tree && tree !== candidate
        if (changedTree && candidate) changedThinkingCheckpoint = tree
        const fromWorker = trigger === "delegated-edits"
        // A delegated receipt can trigger a parent check only when the parent
        // observes a changed workspace. It cannot grant a verification pass.
        if (fromWorker && !changedTree) return false
        const followBuild = partialName !== "build" && !!tree && pendingProjectCheck === tree
        if (!partial && !followBuild && !fromWorker && lastUser.agent === "code" && lastUser.model.providerID === "ollama" &&
            activeEdits(msgs, lastUser.id).pending.some(item => !item.alternative)) return false
        if (recovery && !changedTree && !changed && !failure) {
          const rejected = parts.slice(latestVerification + 1).findLast((part) =>
            part.tool === "background_process" && part.state.input.action === "verify_parallel" &&
            part.state.status === "completed" && part.state.title === "Isolated parallel changes were not applied",
          )
          if (rejected && rejected.id !== consumedParallelFailure && rejected.state.status === "completed") {
            consumedParallelFailure = rejected.id
            failure = "The isolated worker plan failed. Continue with a focused edit in this workspace and run the project checks. Do not rerun the same plan at this checkpoint. After an edit changes the checkpoint, the isolated plan can check the edited branch and work on its independent siblings.\n" +
              rejected.state.output.slice(0, 2600)
          }
        }
        if (recovery && failure && !followBuild && !changedTree && !changed) {
          checked = assistantID
          return yield* retry(failure, tree)
        }
        const verifyInitialState = recovery && verification?.verifyUnchanged && !checkedInitialState && declared.size > 0
        if ((changed || changedTree || followBuild || verifyInitialState || (trigger === "stalled-write" && declared.size > 0)) && (recovery || confirmedDebug || automaticChecks.length < 2)) {
          checkedInitialState = true
          if (!partial) checked = assistantID
          if (partialName !== "build") pendingProjectCheck = undefined
          candidate = tree ?? candidate
          const agent = yield* agents.get(lastUser.agent)
          if (agent) {
            const runVerification = Effect.fnUntraced(function* (initialSnapshot: string | undefined, fresh: boolean) {
              let beforeCheck = initialSnapshot
              let beforeIntegration: string | undefined
              const started = Date.now()
              const part = {
                id: PartID.ascending(), sessionID, messageID: assistantID,
                type: "tool" as const, tool: "background_process", callID: ulid(),
              }
              const args = { action: "verify_project", automatic: true, ...(partial ? {phase: partial.name === "build" ? "after-edit" : "after-edit-" + partial.name} : {}) }
              yield* sessions.updatePart({ ...part, state: { status: "running", input: args, time: { start: started } } })
              // Tool history is chronological; the stored session stream returns newest first.
              const history = hasParallelPlan
                ? (yield* MessageV2.stream(sessionID).pipe(Effect.provideService(Database.Service, database))).reverse()
                : msgs
              const result = yield* verifyProject({
                sessionID, messageID: assistantID, agent: agent.name, callID: part.callID,
                abort: AbortSignal.any([]), messages: history, extra: { shell: (yield* config.get()).shell, immutableInputs, verifiedCheck: fresh ? undefined : verifiedCheck(assistantID) },
                metadata: (value) => sessions.updatePart({
                  ...part, state: { status: "running", input: args, ...value, time: { start: started } },
                }).pipe(Effect.asVoid),
                ask: (request) => KiloSessionPrompt.askPermission({
                  permission, agents, sessions, agent, session,
                  request: { ...request, sessionID, tool: { messageID: assistantID, callID: part.callID } },
                }).pipe(Effect.asVoid, Effect.orDie),
              }, partial ? [partial] : checks ?? [], undefined, !!partial, recovery || confirmedDebug ? () => Effect.gen(function* () {
                beforeIntegration = initialSnapshot
                beforeCheck = yield* snapshots.track({ sessionID, messageID: assistantID, snapshotInitialization: "wait" })
              }) : undefined).pipe(Effect.onInterrupt(() => sessions.updatePart({ ...part, state: { status: "error",
                input: args, error: "Verification cancelled", time: { start: started, end: Date.now() } } }).pipe(Effect.provideService(InstanceRef, ctx))),
                Effect.catchCause((cause) => isInterrupted(cause) ? Effect.interrupt : Effect.succeed({
                title: "Project verification failed", output: String(Cause.squash(cause)), metadata: {},
              })))
              const afterCheck = (recovery || confirmedDebug) ? yield* snapshots.track({ sessionID, messageID: assistantID, snapshotInitialization: "wait" }) : undefined
              const completed = "checks" in result.metadata ? result.metadata.checks : undefined
              const changed = beforeCheck !== afterCheck && (result.title === "Project verification passed" ||
                !!completed?.length && completed.every(check => typeof check.command === "string"))
              if (changed) {
                yield* sessions.updatePart({ ...part, state: { status: "completed", input: args,
                  title: "Workspace changed during verification",
                  output: "The workspace changed while these checks ran. Their results do not verify the current revision.\\n" + result.output,
                  metadata: { beforeIntegration, beforeCheck, afterCheck, supersededResult: result.metadata },
                  time: { start: started, end: Date.now() },
                } })
              }
              return { part, started, args, result, beforeIntegration, beforeCheck, afterCheck, changed }
            })
            let run = yield* runVerification(tree, false)
            if (run.changed) {
              if (KiloSessionPromptQueue.hasFollowup(sessionID)) return false
              const nextSnapshot = run.afterCheck
              if (nextSnapshot) {
                tree = nextSnapshot
                run = yield* runVerification(tree, true)
              }
              if (run.changed) {
                terminal = "check-blocked"
                reason = nextSnapshot ? "The workspace changed during both verification attempts. Run the project checks again on a stable revision." :
                  "The workspace changed during verification and the new revision was unavailable. Run the project checks again on a stable revision."
                return false
              }
            }
            tree = run.beforeCheck
            const { part, started, args, result, beforeIntegration, afterCheck } = run
            // A command may change files while running. Keep both boundaries and
            // do not attribute its outcome to an unverified final snapshot.
            const testedSnapshot = tree === afterCheck ? tree : undefined
            const checkedResults = "checks" in result.metadata ? result.metadata.checks : undefined
            const partialResult = partial && checkedResults?.find(check => check.name === partial.name)
            if (partial && partialResult && testedSnapshot) {
              cachedChecks.set(JSON.stringify([partial.name, partial.command]), {snapshot: testedSnapshot, check: partialResult})
            }
            const failedCheck = checkedResults?.find(check => !check.passed)
            const origin = failedCheck && checkFault(failedCheck.name, failedCheck.raw ?? failedCheck.output, ctx.directory)
            const boundaryHint = readBoundaryHint(origin, parts, ctx.directory)
            const edits = parts.slice(latestVerification + 1).flatMap(item => {
              if (item.state.status !== "completed" || !Sovereign.mutationTools.has(item.tool) || unchangedPath(item)) return []
              const input = item.state.input
              const file = typeof input.filePath === "string" ? path.relative(ctx.directory, path.resolve(ctx.directory, input.filePath)) : ""
              const change = typeof input.oldString === "string" && typeof input.newString === "string"
                ? input.oldString.slice(0, 60) + " → " + input.newString.slice(0, 60) : ""
              const hunk = changedHunk(item.state.metadata.filediff?.patch ?? item.state.metadata.diff,
                origin?.file === file ? origin.line : undefined)
              return [item.tool + " " + file.slice(0, 150) + " [" + item.id + "] " + (hunk || change)]
            }).slice(-4)
            const receipt = {
              ...part,
              state: { ...result, ...(partial && partialResult?.passed ? { title: "Declared " + partial.name + " passed" } : {}),
                metadata: { ...result.metadata, testedSnapshot, beforeIntegration, beforeCheck: tree, afterCheck, edits, ...(boundaryHint && { readBoundaryHint: boundaryHint }), planRevision, model: recovery?.model?.modelID },
                input: args, status: "completed" as const, time: { start: started, end: Date.now() } },
            }
            const historyWithCheck = msgs.map(message => message.info.id === assistantID
              ? { ...message, parts: [...message.parts, receipt] } : message)
            const editRecord = pendingEdits(historyWithCheck, lastUser.id, ctx.directory)
            const supersededEdits = editRecord.superseded.filter(item => item.verificationReceipt === part.id)
            yield* sessions.updatePart({ ...receipt, state: { ...receipt.state, metadata: { ...receipt.state.metadata, supersededEdits } } })
            if (recovery) {
              if ("checks" in result.metadata) evidence.checks(testedSnapshot, recovery.model?.modelID, result.metadata.checks ?? [], edits, ctx.directory)
              if (firstCheckpoint && tree !== firstCheckpoint) {
                const patch = yield* snapshots.patch(firstCheckpoint)
                changedFiles = patch.files.map(file => path.relative(ctx.directory, file))
              } else changedFiles = []
              const failed = "checks" in result.metadata && result.metadata.checks?.find((check) => !check.passed)
              if (failed) {
                if (testedSnapshot && testedSnapshot === changedThinkingCheckpoint) {
                  // A different failing checkpoint can benefit from a fresh reasoning attempt.
                  continuedThinking.clear()
                  exhaustedThinking.clear()
                  changedThinkingCheckpoint = undefined
                }
                latestChecks = "checks" in result.metadata ? result.metadata.checks ?? [] : []
                if (spec && latestChecks.some(check => check.evidence?.buildable)) buildable = tree
                if (spec && failed.evidence?.kind === "backend") {
                  reason = Sovereign.diagnostic(failed)
                  terminal = "check-blocked"
                  return false
                }
                failure = [Sovereign.diagnostic(failed), boundaryHint].filter(Boolean).join("\n")
                return yield* retry(failure, tree)
              }
              if (supersededEdits.length) evidence.supersedeEdits(supersededEdits.map(item => item.failureReceipt))
              const shellChanges = !partial && parts.some(item => item.tool === "bash" && item.state.status === "completed") &&
                !parts.some(item => Sovereign.mutationTools.has(item.tool) && item.state.status === "completed")
              // A build-only project has no behavioral verifier. Review a direct change on the
              // next ordinary model request, while the exact diff and passing receipt are current.
              const buildOnlyProject = partialName === "build" && checks?.length === 1 && (!editRecord.pending.length || criteria.length > 0)
              const review = !spec && !session.parentID && lastUser.model.providerID === "ollama" &&
                !outcomeReviewOffered && testedSnapshot && firstCheckpoint && testedSnapshot !== firstCheckpoint &&
                checkedResults?.length && checkedResults.every(check => check.passed) && (supersededEdits.length > 0 || shellChanges || buildOnlyProject)
              if (review) {
                outcomeReviewOffered = true
                reviewFiles = criteria.length > 0
                const lastWorkdir = parts.findLast(part => part.tool === "bash" && part.state.status === "completed" && typeof part.state.input.workdir === "string")?.state.input.workdir
                if (typeof lastWorkdir === "string") {
                  const directory = path.resolve(ctx.directory, lastWorkdir)
                  const relative = path.relative(ctx.directory, directory)
                  if (relative && !relative.startsWith(".." + path.sep) && relative !== ".." && !path.isAbsolute(relative)) searchRoot = directory
                }
                reviewedChecks = checkedResults.map(check => check.name)
                const originalRequest = original?.parts.flatMap(part => part.type === "text" && !part.synthetic ? [part.text] : []).join("\n") ?? ""
                const shellCommands = parts.flatMap(part => part.tool === "bash" && part.state.status === "completed" &&
                  typeof part.state.input.command === "string" ? [part.state.input.command] : [])
                if (shellChanges && !requestsCommandsOnly(originalRequest, shellCommands)) {
                  const probe = artifactReview(changedFiles, ctx.directory)
                  const shell = parts.findLastIndex(part => part.tool === "bash" && part.state.status === "completed")
                  if (probe && !probe.observed(parts.slice(shell + 1))) artifact = { probe, challenged: false }
                }
                actionRetry = "Review the original request against the current project. The passing checks cover only " +
                  reviewedChecks.join(", ") + ". " +
                  "Compare each requested outcome, including exact names and displayed text, with the current files or observable behavior. " +
                  "Use the existing receipts when they show the result. For anything unconfirmed, inspect the relevant artifact and correct discrepancies before finishing. " +
                  "Distinguish sentence punctuation from literal content, and report any outcome you could not verify."
                if (artifact) actionRetry += "\nNo resulting artifact has been inspected. Choose the file that controls the requested customization and use a native tool to inspect its contents now. Changed paths include " + artifact.probe.preview
              }
              if (partial) {
                failure = undefined
                if (testedSnapshot && checks?.some(check => check.name !== partial.name)) {
                  // A passing scoped check does not settle the full project or a retained worker plan.
                  pendingProjectCheck = testedSnapshot
                  inspectionsAfterEdit = 0
                  observations.clear()
                }
                return false
              }
              if (result.title === "Project verification passed") {
                failure = undefined
                const checkedTree = testedSnapshot
                if (checkedTree) {
                  checkpoint = checkedTree
                  candidate = checkedTree
                }
                yield* Effect.logInfo("sovereign verified", { "session.id": sessionID, model: recovery.model?.modelID, checkpoint: testedSnapshot })
              }
              if (spec) {
                terminal = result.title === "Project verification passed" ? "verified" : "check-blocked"
                reason = result.output
              }
              return !!review
            }
            if (confirmedDebug && failedCheck) {
              actionRetry = "The registered check still fails after your confirmed repair. Use the native check receipt to correct the cause and verify the changed workspace again.\n" +
                Sovereign.diagnostic(failedCheck)
              return true
            }
            return result.title !== "Project verification passed" && automaticChecks.length === 0
          }
        }
        return false
      })
      // kilocode_change end

      while (true) {
        yield* status.set(sessionID, { type: "busy" })
        yield* Effect.logInfo("loop", { "session.id": sessionID, step })

        // kilocode_change start - provide the upstream Effect database to Kilo's retained prompt loop
        let msgs = yield* MessageV2.filterCompactedEffect(sessionID).pipe(
          Effect.provideService(Database.Service, database),
        )
        // kilocode_change end
        msgs = KiloSessionPromptQueue.scope(sessionID, msgs) // kilocode_change - hide later queued prompts
        msgs = KiloSessionPrompt.trimBeforeLastSummary(msgs) // kilocode_change - trim on any completed summary (e.g. manual /compact against a text user)
        // kilocode_change start - restart model context without rewriting persisted history
        if (reset && original) {
          const pivot = reset
          msgs = [
            original,
            ...msgs.filter(({ info }) => info.time.created > pivot.time.created ||
              (info.time.created === pivot.time.created && info.id > pivot.id)),
          ]
        }
        // kilocode_change end

        // kilocode_change start - select loop state by chronology after retained-tail projection
        const latest = KiloSessionMessageOrder.latest(msgs)
        const { user: lastUser, assistant: lastAssistant, finished: lastFinished, tasks } = latest
        // kilocode_change end

        if (input.resume && step === 0 && KiloSessionContinuation.target(msgs) !== input.resume) break // kilocode_change
        if (!lastUser) throw new Error("No user message found in stream. This should never happen.")

        // kilocode_change start - restore the approved scope independently of model history
        const checklist = sovereign && lastUser.agent === "code" && latest.userMessage
          ? yield* ChecklistTurn.restore(latest.userMessage, ctx.directory, snapshots) : undefined
        if (checklist?.turn === lastUser.id && checklist.status !== "running") break
        const item = checklist?.items.find(i => i.status === "current")
        if (checklist) {
          msgs = msgs.filter(row => row.info.id === lastUser.id || row.info.role === "assistant" && row.info.parentID === lastUser.id)
        }
        // kilocode_change end

        // kilocode_change start - resolve a standalone workspace question from the executing session
        const localQuestion =
          !checklist && step === 0 && !input.resume && !session.parentID && !GoalState.active(sessionID) &&
          lastUser.model.providerID === "ollama" && ["code", "ask", "plan"].includes(lastUser.agent) &&
          !lastUser.system && lastUser.format?.type !== "json_schema" && lastAssistant?.parentID !== lastUser.id && latest.userMessage
        const cwdQuestion = localQuestion && KiloSessionPrompt.asksWorkingDirectory(localQuestion.parts)
        const folder = localQuestion && directoryName(localQuestion.parts)
        const ownedStop = localQuestion && lastUser.agent === "code" && trackedStop(localQuestion.parts, msgs, sessionID)
        const authored = latest.userMessage?.parts.filter(part => part.type === "text" && !part.synthetic && !part.ignored)
        const request = !checklist && !session.parentID && authored?.length === 1 && authored[0].type === "text" ? intent(authored[0].text) : undefined
        const local = sovereign && request && (request.operation === "mkdir" || removal(request.operation)) && step === 0 && !input.resume && lastAssistant?.parentID !== lastUser.id &&
          !GoalState.active(sessionID) && !lastUser.system && lastUser.format?.type !== "json_schema" &&
          lastUser.agent === "code"
          ? { id: ulid(), tool: request.operation, input: { filePath: request.leaf } } : undefined
        const directoryCall = folder ? ulid() : undefined
        // kilocode_change end
        const lastAssistantMsg = msgs.findLast(
          (msg) => msg.info.role === "assistant" && msg.info.id === lastAssistant?.id,
        )
        // kilocode_change start - limit automated repairs to normal root coding prompts
        if (!initialized) {
          initialized = true
          if (sovereign && !session.parentID && !input.resume && !GoalState.active(sessionID) && lastUser.agent === "code" &&
              !lastUser.system && lastUser.format?.type !== "json_schema" && latest.userMessage) {
            const requestText = latest.userMessage.parts.flatMap(part => part.type === "text" && !part.synthetic ? [part.text] : []).join("\n")
            requestedTest = requestsWorkspaceWork(requestText) && requestsPublicTest(requestText)
            criteria = requestedOutcomes(requestText)
            if (/\b(?:do not|don’t|don't|never|skip|avoid)\s+(?:(?:run(?:ning)?|execut(?:e|ing))\s+)?(?:the\s+|a\s+|npm run\s+)?(?:production\s+)?build(?:ing)?\b/i.test(requestText)) confinedBuild = null
            reviewFiles = criteria.length > 0
          }
          if (
            !cwdQuestion && !folder && !session.parentID && !input.resume && !GoalState.active(sessionID) && configured &&
            lastUser.agent === "code" && lastUser.format?.type !== "json_schema" &&
            latest.userMessage?.parts.some((part) => part.type !== "text" || !part.synthetic)
          ) {
            const route = yield* Sovereign.installed(provider, lastUser.model)
            recovery = Sovereign.recovery(route)
            original = latest.userMessage
            checkpoint = yield* snapshots.track({ sessionID, messageID: lastUser.id, snapshotInitialization: "wait" })
            candidate = checkpoint
            firstCheckpoint = checkpoint
            criteria = requestedOutcomes(original.parts.flatMap(part => part.type === "text" && !part.synthetic ? [part.text] : []).join("\n"))
            reviewFiles = criteria.length > 0
            const planFile = PlanFile.latest(msgs)
            const task = original.parts.flatMap(part => part.type === "text" && !part.synthetic ? [part.text] : []).join("\n")
            // Use only plan content already visible to this session. Larger plans
            // remain available through their original path and normal read tool.
            const planPath = planFile && path.resolve(ctx.directory, planFile)
            // Recover the exact last recorded plan write, only if no later edit
            // invalidated its content. An authorized read remains available by path.
            const planMutation = planPath && msgs.flatMap(message => message.parts).findLast(part =>
              part.type === "tool" && part.state.status === "completed" && ["edit", "write"].includes(part.tool) &&
              typeof part.state.input.filePath === "string" && path.resolve(ctx.directory, part.state.input.filePath) === planPath)
            const planText = planMutation && planMutation.type === "tool" && planMutation.tool === "write"
              ? planMutation.state.input.content : undefined
            const plan = JSON.stringify({task, planFile, planText, checks, parallel: workerPlan, immutableInputs: Object.keys(immutableInputs ?? {})})
            planRevision = Hash.fast(plan)
            recoveryPlan = plan
            if (workerPlan || plan.length > 5000) {
              const fullPlanPath = yield* truncate.write(plan)
              recoveryPlan = JSON.stringify({
                taskPreview: task.slice(0, 1600), planFile, projectPlan: "sovereign.verify.json",
                fullPlanPath, bytes: Buffer.byteLength(plan), instruction: "Read the original plan by byteOffset/byteLimit for exact content.",
              })
            }
            yield* Effect.logInfo("sovereign workflow started", {
              "session.id": sessionID, model: recovery.model?.modelID, checkpoint,
            })
          }
        }
        // kilocode_change end
        // kilocode_change start - compare chronology, not generated IDs
        const userBeforeAssistant =
          latest.userMessage &&
          latest.assistantMessage &&
          KiloSessionMessageOrder.compare(latest.userMessage, latest.assistantMessage) < 0
        // kilocode_change end
        // kilocode_change start - carry local review command marker into LLM telemetry
        const telemetry =
          KiloSessionProcessor.extractReviewTelemetry(
            msgs.findLast((m) => m.info.role === "user" && m.info.id === lastUser.id)?.parts ?? [],
          ) ?? KiloSessionProcessor.extractSuggestionReviewTelemetry(lastAssistantMsg?.parts ?? [])
        // kilocode_change end

        // Some providers return "stop" even when the assistant message contains
        // tool calls. Keep the loop running so tool results can be sent back to
        // the model, but ignore cleanup-marked interrupted orphans.
        const hasToolCalls =
          lastAssistantMsg?.parts.some(
            (part) => part.type === "tool" && !part.metadata?.providerExecuted && !isOrphanedInterruptedTool(part),
          ) ?? false

        // kilocode_change start - plan_exit is a hard stop before another model call
        if (
          lastAssistant?.finish &&
          hasToolCalls &&
          lastAssistant.parentID === lastUser.id &&
          userBeforeAssistant &&
          KiloSessionPrompt.shouldAskPlanFollowup({ messages: msgs, abort: AbortSignal.any([]) })
        ) {
          const action = yield* Effect.promise((signal) =>
            KiloSessionPrompt.askPlanFollowup({ sessionID, messages: msgs, abort: signal, question }),
          )
          if (action === "continue") continue
          yield* Effect.logInfo("exiting loop", { "session.id": sessionID })
          break
        }
        // kilocode_change end

        if (
          !checklist && !strategy && !guidance && !actionRetry && !planRead && !parentRepair && !checkedWrite && !completeRecovery.pending && !privateCheck && // kilocode_change - the verifier can continue a completed turn
          lastAssistant?.finish &&
          !["tool-calls"].includes(lastAssistant.finish) &&
          lastAssistant.id !== input.resume && // kilocode_change
          !hasToolCalls &&
          lastAssistant.parentID === lastUser.id && // kilocode_change - unrelated later assistants do not answer this turn
          userBeforeAssistant // kilocode_change - compare chronology, not generated IDs
        ) {
          if (yield* verifyTurn(lastUser, lastAssistant.id)) continue // kilocode_change
          const orphan = lastAssistantMsg?.parts.find(
            (part): part is MessageV2.ToolPart => part.type === "tool" && isOrphanedInterruptedTool(part),
          )
          if (orphan) {
            yield* Effect.logWarning("loop exit with orphaned interrupted tool", {
              "session.id": sessionID,
              messageID: lastAssistant.id,
              tool: orphan.tool,
              callID: orphan.callID,
            })
          }
          yield* Effect.logInfo("exiting loop", { "session.id": sessionID })
          break
        }

        step++

        // kilocode_change start - keep checked item repair on the worker's authorized tier
        const repairTier = item && checklist?.turn === lastUser.id && ChecklistTurn.workerHandoff(msgs, lastUser.id)
        const itemModel = repairTier && repairTier !== lastUser.model.modelID
          ? (yield* Sovereign.installed(provider, lastUser.model)).find(entry => entry.modelID === repairTier) : undefined
        const selection: MessageV2.User["model"] = itemModel ?? recovery?.model ?? editRouting?.model ?? lastUser.model
        // kilocode_change end
        const tierTurn = [lastUser.id, selection.providerID, selection.modelID].join("/")
        if (lastAssistant?.parentID === lastUser.id && lastAssistant.modelID === selection.modelID &&
            msgs.find(message => message.info.id === lastAssistant.id)?.parts.some(part => part.type === "tool" &&
              (part.state.status === "error" || unchangedPath(part) || (part.state.status === "completed" &&
                (part.state.metadata.workerVerificationFailed === true || (Array.isArray(part.state.metadata.checks) && part.state.metadata.checks.some(check => check?.passed === false))))))) {
          failedTierTurns.add(tierTurn)
        }
        const recoveryThinking = thinkModeEnabled() && !exhaustedThinking.has(tierTurn) && (!!recovery?.recovering || failedTierTurns.has(tierTurn))
        const model = yield* getModel(selection.providerID, selection.modelID, sessionID)
        // kilocode_change - only the native runner can reject the actual next tool request.
        const protectedOllamaTurn = model.providerID === "ollama" && model.api.npm === "@ai-sdk/openai-compatible" &&
          KiloSessionMessageOrder.latestInstructionIndex(msgs) === 0
        const task = checklist ? undefined : tasks.pop() // kilocode_change

        if (task?.type === "subtask") {
          yield* handleSubtask({ task, model, lastUser, sessionID, session, msgs })
          continue
        }

        if (task?.type === "compaction") {
          // kilocode_change start - an interrupted compaction must not stay pending
          const result = yield* compaction
            .process({
              messages: msgs,
              parentID: task.messageID,
              sessionID,
              auto: task.auto,
              overflow: task.overflow,
            })
            .pipe(
              Effect.onInterrupt(() =>
                KiloSessionPrompt.settleCompaction({ sessions, sessionID, parentID: task.messageID }),
              ),
            )
          // kilocode_change end
          // kilocode_change start - compaction.process returns "stop" after
          // setting a terminal error on the summary message: either a
          // ContextOverflowError or the empty-summary APIError; surface as turn error
          if (result === "stop") {
            const failed = yield* sessions.findMessage(sessionID, (message) =>
              message.info.role === "assistant" && message.info.error?.name === "ContextOverflowError")
            if (Option.isSome(failed) && failed.value.info.role === "assistant" &&
                (yield* recoverContext(failed.value.info))) continue
            closeReasons.set(sessionID, "error")
            break
          }
          // kilocode_change end
          continue
        }

        if (
          !checklist && lastFinished && // kilocode_change
          !strategy && lastFinished.summary !== true && // kilocode_change
          !(protectedOllamaTurn && lastFinished.id === lastAssistant?.id && hasToolCalls && lastFinished.finish === "tool-calls") && // kilocode_change
          (yield* compaction.isOverflow({ tokens: lastFinished.tokens, model }))
        ) {
          // kilocode_change start
          if (spec && failure && latestChecks.length && recovery?.model?.providerID === "ollama" && !KiloSessionPromptQueue.hasFollowup(sessionID) &&
              candidate && candidate === (yield* snapshots.track({ sessionID, messageID: lastFinished.id, snapshotInitialization: "wait" }))) {
            strategy = "edit"
            continue
          }
          const guard = KiloSessionPrompt.guardCompactionAttempt({
            sessionID,
            attempts: compactionAttempts,
            closeReasons,
            message: lastFinished,
          })
          if (guard.exhausted) {
            // lastFinished is a prior turn's assistant — record exhaustion on the
            // message whose size tipped us past the compaction cap.
            yield* sessions.updateMessage(lastFinished)
            yield* events.publish(Session.Event.Error, { sessionID, error: guard.error })
            if (yield* recoverContext(lastFinished)) continue
            break
          }
          compactionAttempts++
          // kilocode_change end
          yield* compaction.create({
            sessionID,
            agent: lastUser.agent,
            model: selection,
            auto: true,
            overflow: false,
          }) // kilocode_change
          continue
        }

        const agent = yield* agents.get(lastUser.agent)
        if (!agent) {
          const available = (yield* agents.list()).filter((a) => !a.hidden).map((a) => a.name)
          const hint = available.length ? ` Available agents: ${available.join(", ")}` : ""
          const error = new NamedError.Unknown({ message: `Agent not found: "${lastUser.agent}".${hint}` })
          yield* events.publish(Session.Event.Error, { sessionID, error: error.toObject() })
          throw error
        }
        const maxSteps = agent.steps ?? Infinity
        const isLastStep = step >= maxSteps
        // kilocode_change start - factual replies do not enter the plan workflow
        if (!cwdQuestion && !checklist) {
          msgs = yield* SessionReminders.apply({ messages: msgs, agent, session }).pipe(
            Effect.provideService(RuntimeFlags.Service, flags),
            Effect.provideService(FSUtil.Service, fsys),
            Effect.provideService(Session.Service, sessions),
          )
        }
        // kilocode_change end

        const msg: MessageV2.Assistant = {
          id: MessageID.ascending(),
          parentID: lastUser.id,
          role: "assistant",
          mode: agent.name,
          agent: agent.name,
          variant: selection.variant, // kilocode_change
          path: { cwd: ctx.directory, root: ctx.worktree },
          cost: 0,
          tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
          modelID: model.id,
          providerID: model.providerID,
          time: { created: Date.now() },
          sessionID,
        }
        yield* sessions.updateMessage(msg)
        const finalize = Effect.gen(function* () {
          if (msg.time.completed) return
          msg.error ??= MessageV2.fromError(new DOMException("Aborted", "AbortError"), {
            providerID: msg.providerID,
            aborted: true,
          })
          msg.time.completed = Date.now()
          yield* sessions.updateMessage(msg)
        })
        // kilocode_change start - no model or tool is needed to report the known directory
        if (cwdQuestion) {
          yield* Effect.uninterruptible(Effect.gen(function* () {
            const end = Date.now()
            yield* sessions.updatePart({
              type: "text", id: PartID.ascending(), sessionID, messageID: msg.id,
              text: msg.path.cwd, time: { start: msg.time.created, end },
            })
            msg.time.completed = end
            msg.finish = "stop"
            yield* sessions.updateMessage(msg)
          }))
          break
        }
        // kilocode_change end
        const handle = yield* processor
          .create({
            assistantMessage: msg,
            sessionID,
            model,
            telemetry, // kilocode_change
            protectedOllamaTurn, // kilocode_change
            snapshotInitialization: input.snapshotInitialization, // kilocode_change
          })
          .pipe(Effect.onInterrupt(() => finalize))

        // kilocode_change start - fresh scoped model input, with the normal processor and verification permissions
        if (strategy && spec && recovery && original && checks?.length) {
          const diagnose = candidate !== undefined && candidate === unchanged
          const started = Date.now()
          const part = { id: PartID.ascending(), sessionID, messageID: msg.id, type: "tool" as const,
            tool: "background_process", callID: ulid() }
          const args = { action: "verify_project", automatic: true, strategy, candidate }
          const snapshot = () => snapshots.track({ sessionID, messageID: msg.id, snapshotInitialization: "wait" })
          const tool: Tool.Context = {
            sessionID, messageID: msg.id, agent: agent.name, callID: part.callID, messages: [], abort: AbortSignal.any([]),
            metadata: value => sessions.updatePart({ ...part, state: { status: "running", input: args, ...value, time: { start: started } } }).pipe(Effect.asVoid),
            ask: request => KiloSessionPrompt.askPermission({ permission, agents, sessions, agent, session,
              request: { ...request, sessionID, tool: { messageID: msg.id, callID: part.callID } } }).pipe(Effect.asVoid, Effect.orDie),
          }
          yield* tool.metadata({ title: "Preparing focused repair" })
          const result = yield* Focused.attempt({
            spec, worktree: ctx.worktree, strategy, ctx: tool, checks, previous: latestChecks, reason, trial, brief, diagnose, snapshot, fingerprint: candidate,
            requirement: original.parts.flatMap(part => part.type === "text" && !part.synthetic ? [part.text] : []).join("\n"),
            superseded: () => KiloSessionPromptQueue.hasFollowup(sessionID),
            diff: () => checkpoint && candidate ? snapshots.diffFile(checkpoint, candidate, path.relative(ctx.worktree, path.join(ctx.directory, spec.file)))
              .pipe(Effect.map(file => file?.patch ?? "")) : Effect.succeed(""),
            generate: Effect.fnUntraced(function* (content: string) {
              const outcome = yield* handle.process({ recoveryThinking, user: { ...lastUser, model: selection }, agent, sessionID, model,
                permission: KiloSessionPrompt.guardPermissions({ agent, session }), system: [], tools: {},
                messages: [{ role: "user", content }], scopedEditSchema: Focused.responseSchema(spec.file, diagnose) })
              if (handle.message.error) return yield* Effect.fail(new Error(handle.message.error.name))
              if (outcome === "compact" && !handle.message.finish) return yield* Effect.fail(new Error("Focused input exceeds model context."))
              if (handle.message.finish !== "stop") return ""
              const parts = yield* MessageV2.parts(msg.id).pipe(Effect.provideService(Database.Service, database))
              return parts.flatMap(part => part.type === "text" && !part.ignored ? [part.text] : []).join("")
            }),
          }).pipe(Effect.catchCause(cause => isInterrupted(cause) ? Effect.interrupt :
            Effect.succeed({ status: "blocked" as const, reason: String(Cause.squash(cause)) })),
            Effect.onInterrupt(() => sessions.updatePart({ ...part, state: { status: "error", input: args,
              error: "Repair cancelled", time: { start: started, end: Date.now() } } }).pipe(Effect.andThen(finalize))))
          handle.message.time.completed ??= Date.now()
          handle.message.finish ??= "stop"
          yield* sessions.updateMessage(handle.message)
          yield* sessions.updatePart({ ...part, state: { status: "completed", input: args, title: "Focused repair " + result.status,
            output: result.reason, metadata: result, time: { start: started, end: Date.now() } } })
          yield* Effect.logInfo("sovereign focused repair", { "session.id": sessionID, model: model.id, strategy, candidate,
            failure: previousFailure, result: result.status, buildable })
          if (result.status === "context") {
            brief = true
            reason = result.reason
            closeReasons.delete(sessionID)
            continue
          }
          brief = false
          trial = "trial" in result ? result.trial : undefined
          if ("tree" in result && result.tree) candidate = result.tree
          unchanged = "unchanged" in result && result.unchanged ? candidate : undefined
          guidance = undefined
          reason = result.reason.slice(-2400)
          if (result.status === "verified" || result.status === "progress") buildable = candidate
          if (result.status === "verified") {
            yield* Effect.logInfo("sovereign verified", { "session.id": sessionID, model: model.id, checkpoint: candidate })
            terminal = "verified"
          } else if (result.status === "blocked") terminal = "repair-blocked"
          else if (result.status === "progress" && result.checks) {
            latestChecks = result.checks
            failure = reason
            previousFailure = latestChecks.find(check => !check.passed)?.evidence?.identity
            strategy = "edit"
          } else if (strategy === "edit") strategy = "contract"
          else if (recovery.advance()) {
            strategy = "edit"
            yield* Effect.logInfo("sovereign repair", { "session.id": sessionID, action: "handoff", model: recovery.model?.modelID })
          } else terminal = "repeated-failure"
          if (terminal) break
          continue
        }
        // kilocode_change end
        const outcome = yield* Effect.gen(function* () { // kilocode_change
          const lastUserMsg = msgs.findLast((m) => m.info.role === "user")
          const namedAgentTypes = lastUserMsg?.parts.flatMap((p) => (p.type === "agent" ? [p.name] : [])) ?? [] // kilocode_change
          const promptOps = yield* ops(sessionID) // kilocode_change

          // kilocode_change start
          const notify = !checklist && BoardContext.allowed({ session, agent, user: lastUser })
            ? yield* BoardContext.notifier({ cache: board, session, agent, user: lastUser }).pipe(
                Effect.provideService(Config.Service, config),
                Effect.provideService(Database.Service, database),
                Effect.provideService(Agent.Service, agents),
                Effect.provideService(Session.Service, sessions),
                Effect.provideService(RuntimeFlags.Service, flags),
              )
            : undefined
          // kilocode_change end
          const workerCatalog = model.providerID === "ollama" && process.env.SOVEREIGN_PARALLEL_MODULE
            ? (yield* provider.list())[model.providerID]?.models : undefined
          const controlledMode = agent.native && (agent.name === "code" || agent.name === "debug" || agent.name === "plan") &&
            selection.providerID === "ollama" && !session.parentID && !input.resume && !lastUser.system &&
            lastUser.format?.type !== "json_schema" ? agent.name : undefined
          const assigned = controlledMode === "plan" ? KiloSessionPrompt.assignedPlan(agent, session, ctx) : undefined // kilocode_change
          // Schema recovery also applies to ordinary Code tasks without project checks.
          const standaloneToolRecovery = controlledMode === "code" && !configured && !GoalState.active(sessionID)
          if (controlledMode === "debug" && approvedDebugUser !== lastUser.id) {
            const approval = debugApproval(msgs, lastUser.id, sessionID)
            if (approval) {
              approvedDebugUser = lastUser.id
              approvedDebugFiles = approval.files
            }
          }
          const guidedMode = controlledMode === "plan" || controlledMode === "debug"
          const diagnosing = controlledMode === "debug" && approvedDebugUser !== lastUser.id
          const taskText = latest.userMessage?.parts.flatMap(part => part.type === "text" && !part.synthetic ? [part.text] : []).join("\n") ?? ""
          const repairState = controlledMode === "code" && requestsWorkspaceWork(taskText) && requestsRepair(taskText)
            ? latestCheckedRepair(msgs, lastUser.id, ctx.directory, declared.size ? declared :
              new Set(pendingWorkerChecks(msgs, lastUser.id, ctx.directory)?.commands)) : undefined
          const repairSite = repairState?.site
          let publication:import("@/kilocode/sovereign/confined-workers").WorkerPublication|undefined
          // kilocode_change start
          const validate = () => ChecklistTurn.validate(checklist!, ctx.worktree, agent, session, immutableInputs)
          // kilocode_change end
          let tools = yield* SessionTools.resolve({ // kilocode_change
            checklist: item ? { item, validate } : undefined, // kilocode_change
            onWorkerPublication:r=>{publication=r},
            checkedRepair: repairSite,
            // kilocode_change start - bind native replay suppression to the current work turn
            editCheckpoint: sovereign && process.platform === "linux" && controlledMode === "code" && requestsWorkspaceWork(taskText) &&
              !request && !GoalState.active(sessionID)
              ? snapshots.track({ sessionID, messageID: handle.message.id, snapshotInitialization: "wait" }) : undefined,
            // kilocode_change end
            filesystem: sovereign ? { intent: request, question } : undefined, // kilocode_change
            diagnosticChecks: diagnosing || (controlledMode === "debug" && approvedDebugUser === lastUser.id && approvedDebugFiles.length) ? declared : undefined,
            approvedScope: item ? { directory: ctx.directory, files: item.files } : controlledMode === "debug" && approvedDebugUser === lastUser.id && approvedDebugFiles.length ? { directory: ctx.directory, files: approvedDebugFiles } : undefined,
            retainedWorkerGuidance: evidence.workerGuidance(),
            parallelModelContexts: Object.fromEntries(Object.values(workerCatalog ?? {}).map(entry => [entry.id, entry.limit.context])),
            workerCatalog: Object.fromEntries(Object.values(workerCatalog ?? {}).map(entry => [entry.id, { id: entry.api.id, context: entry.limit.context }])), // kilocode_change
            verifiedCheck: verifiedCheck(handle.message.id),
            preserveCheckBoundary: !!recovery && !!failure && latestChecks.some(check => check.passed),
            workerCheck: workerCheck && checks ? { guard: workerCheck, checks, directory: ctx.directory, checkpoint: snapshots.track({ sessionID, messageID: handle.message.id, snapshotInitialization: "wait" }) } : undefined,
            agent,
            session,
            model,
            processor: handle,
            namedAgentTypes, // kilocode_change
            messages: checklist && item ? ChecklistTurn.context(msgs, lastUser.id, item) : msgs, // kilocode_change
            promptOps,
            goalOps: goals, // kilocode_change
            memoryCache, // kilocode_change
            notify, // kilocode_change
          }).pipe(
            Effect.provideService(Plugin.Service, plugin),
            Effect.provideService(Permission.Service, permission),
            Effect.provideService(Agent.Service, agents), // kilocode_change
            Effect.provideService(Session.Service, sessions), // kilocode_change
            Effect.provideService(ToolRegistry.Service, registry),
            Effect.provideService(MCP.Service, mcp),
            Effect.provideService(Truncate.Service, truncate),
            // kilocode_change start - provide services used by session tool resolution
            Effect.provideService(Config.Service, config),
            Effect.provideService(Provider.Service, provider),
            Effect.provideService(Database.Service, database),
            Effect.provideService(RuntimeFlags.Service, flags),
            // kilocode_change end
          )

          // kilocode_change start
          if (checklist) {
            const result = yield* ChecklistTurn.run({
              state: checklist, user: lastUser, prior: msgs, handle, sessions, tools, agent, model, session, validate,
              paused: checklist.turn !== lastUser.id, last: isLastStep, covers: snapshots.covers, retries: debugRetries,
              checkpoint: snapshots.track({ sessionID, messageID: msg.id, snapshotInitialization: "wait" }),
            }).pipe(Effect.provideService(Database.Service, database), Effect.onInterrupt(() => ChecklistTurn.interrupt(checklist, lastUser.id)))
            if (result !== "done" && result !== "retry") closeReasons.set(sessionID, result)
            return result === "retry" ? result : "checklist" as const
          }
          // kilocode_change end
          const stopRevision = (text: string) => Effect.gen(function* () {
            const end = Date.now()
            yield* sessions.updatePart({ type: "text", id: PartID.ascending(), sessionID, messageID: msg.id,
              text, time: { start: end, end } })
            handle.message.finish = "stop"
            handle.message.time.completed = end
            yield* sessions.updateMessage(handle.message)
            stoppedEdit = true
            return "break" as const
          })
          if (revisionRead && controlledMode === "code" && sovereign) {
            const { input: pageInput, accepted } = revisionRead
            revisionRead = undefined
            if (KiloSessionPromptQueue.hasFollowup(sessionID)) return "break" as const
            if (isLastStep) return yield* stopRevision("The step limit was reached before a fresh read of " + pageInput.filePath + ". No replacement was applied.")
            const id = ulid()
            if (tools.read) {
              yield* handle.process({
                user: { ...lastUser, model: selection }, agent, model, sessionID,
                permission: KiloSessionPrompt.guardPermissions({ agent, session }),
                system: [], messages: [], tools: { read: tools.read }, localRead: { id, input: pageInput },
              })
            }
            if (handle.message.error || KiloSessionPromptQueue.hasFollowup(sessionID)) return "break" as const
            const parts = yield* MessageV2.parts(handle.message.id).pipe(Effect.provideService(Database.Service, database))
            const receipt = parts.find(p => p.type === "tool" && p.tool === "read" && p.callID === id)
            const page = observedPage([...msgs, { info: handle.message, parts }], ctx.directory, pageInput.filePath)
            if (receipt && page?.receipt === receipt.id) {
              actionRetry = revisionGuidance(pageInput.filePath, page, accepted)
              return "continue" as const
            }
            const detail = receipt?.type === "tool" && receipt.state.status === "error" ? receipt.state.error : "no current authorized file page"
            return yield* stopRevision("Revision recovery stopped for " + pageInput.filePath + ". The rejected edit did not run. " + detail)
          }

          if (lastUser.format?.type === "json_schema") {
            tools["StructuredOutput"] = createStructuredOutputTool({
              schema: lastUser.format.schema,
              onSuccess(output) {
                structured = output
              },
            })
          }

          if (step === 1)
            yield* summary.summarize({ sessionID, messageID: lastUser.id }).pipe(Effect.ignore, Effect.forkIn(scope))

          yield* plugin.trigger("experimental.chat.messages.transform", {}, { messages: msgs })

          // kilocode_change start — ephemeral context injection + post-summary
          // media strip (keeps outgoing body under the gateway body-size limit
          // even when filterCompacted couldn't trim the pre-summary history).
          KiloSessionPrompt.injectEditorContext({ msgs, session, sessionID, cache: envCache })
          msgs = KiloSessionPrompt.maybeStripHistoricalMedia(msgs)
          // kilocode_change end

          // kilocode_change start - persistently prune stale tool outputs when payload is already large
          const [skills, env, mem, instructions, mcpInstructions] = yield* Effect.all([
            sys.skills(agent),
            sys.environment(model, lastUser.editorContext), // kilocode_change
            KiloSessionPrompt.memoryInject({ ctx, sessionID, record: step === 1, cache: memoryCache }), // kilocode_change
            instruction.system().pipe(Effect.orDie),
            sys.mcp(agent, session.permission),
          ])
          const modelInput = () => {
            const history = projectEditReplays(msgs, editReplays)
            if (!recovery) return history
            const projected = spentReasoning.size ? history.map(message => spentReasoning.has(message.info.id)
              ? { ...message, parts: message.parts.filter(part => part.type !== "reasoning") } : message) : history
            return Sovereign.dedupeObservations(projected)
          }
          let modelMsgs = yield* MessageV2.toModelMessagesEffect(modelInput(), model).pipe(
            Effect.provideService(Database.Service, database),
          )
          const size = Buffer.byteLength(JSON.stringify(modelMsgs))
          if (size > REQUEST_PRUNE_BYTES) {
            // prune marks cleared outputs on msgs, so re-convert only when it cleared something
            const cleared = yield* compaction.prune({ sessionID, reason: "payload-limit", messages: msgs })
            if (cleared > 0)
              modelMsgs = yield* MessageV2.toModelMessagesEffect(modelInput(), model).pipe(
                Effect.provideService(Database.Service, database),
              )
            const nextSize = cleared > 0 ? Buffer.byteLength(JSON.stringify(modelMsgs)) : size
            if (nextSize > REQUEST_PRUNE_BYTES)
              yield* Effect.logWarning("payload still large after pruning", { "session.id": sessionID, size: nextSize })
          }
          // kilocode_change end
          const system = [
            ...env,
            ...mem, // kilocode_change
            ...(tools.board_read && notify ? [BoardContext.instructions] : []), // kilocode_change
            ...instructions,
            ...(mcpInstructions ? [mcpInstructions] : []),
            ...(skills ? [skills] : []),
          ]
          const format = lastUser.format ?? { type: "text" as const }
          if (format.type === "json_schema") system.push(STRUCTURED_OUTPUT_SYSTEM_PROMPT)
          // kilocode_change start - use native tasks and deliver verified failure context
          const canReadDeclaration = (file: string) => {
            const relative = path.relative(ctx.worktree === "/" ? ctx.directory : ctx.worktree, file)
            return Permission.resolve("read", relative, agent.permission).action === "allow" &&
              Permission.resolve("read", relative, [...agent.permission, ...(session.permission ?? [])]).action === "allow"
          }
          // kilocode_change start - keep an assigned empty draft on native write until its first commit
          let emptyDraft = false
          if (sovereign && assigned && tools.read && lastUser.tools?.read !== false && canReadDeclaration(assigned)) {
            if (initialDraft?.user !== lastUser.id || initialDraft.file !== assigned) {
              initialDraft = { user: lastUser.id, file: assigned, empty: yield* Effect.promise(() => isEmptyPlanFile(ctx.directory, assigned)) }
            }
            emptyDraft = initialDraft.empty && needsFirstPlanWrite(msgs, lastUser, assigned)
            if (emptyDraft) tools = emptyPlanTools(tools, ctx.directory, assigned)
          }
          // kilocode_change end
          const declaration = sovereign && process.platform === "linux" && !session.parentID && agent.name === "code" && process.env.SOVEREIGN_PARALLEL_MODULE
            ? yield* Effect.promise(() => readWorkerDeclaration(ctx.directory, canReadDeclaration).catch(() => undefined)) : undefined
          const availablePlan = declaration?.plan ?? workerPlan
          const offerParallelPlan = availablePlan && !parallelPlanConsumed && !session.parentID &&
            selection.providerID === "ollama" && agent.name === "code" && format.type === "text" && tools.background_process &&
            !msgs.some(message => message.info.role === "assistant" && message.info.parentID === lastUser.id &&
              message.parts.some(part => part.type === "tool" && part.state.status === "completed" &&
                (Sovereign.mutationTools.has(part.tool) || part.tool === "task" ||
                  (part.tool === "background_process" && part.state.input.action === "verify_parallel"))))
          if (offerParallelPlan) {
            system.push("This project declares an isolated worker plan. Compare its scopes with the user's request. When the scopes implement the requested work, call background_process with action verify_parallel before editing or delegating. It runs the scoped workers and checks their combined changes. For other requests, continue with the applicable tools.")
          } else if (recovery && tools.task) system.push(Sovereign.parallel)
          const tracked = lastUser.model.providerID === "ollama" && agent.name === "code" && format.type === "text"
            ? activeEdits(msgs, lastUser.id) : undefined
          const pending = tracked?.pending.at(-1)
          const repairKey = pending && JSON.stringify([lastUser.id, selection.providerID, selection.modelID, replacementKey(pending)])
          const lookupKey = pending && lastUser.id + ":" + pending.path
          const search = pending?.missing && pending.search && !pending.searched && !pending.blocked &&
            lookupKey && !locationLookups.has(lookupKey) && tools.glob ? pending.search : undefined
          if (search && lookupKey) locationLookups.add(lookupKey)
          const candidatePath = pending?.missing && pending.candidates.length === 1 ? pending.candidates[0] : undefined
          const readKey = candidatePath && JSON.stringify([lastUser.id, pending?.path, candidatePath])
          const candidateRead = candidatePath && readKey && !locationLookups.has(readKey) && !pending?.inspected.has(candidatePath) && !pending?.blocked && tools.read
            ? { id: ulid(), input: { filePath: candidatePath, limit: 120 } } : undefined
          if (candidateRead && readKey) locationLookups.add(readKey)
          const attempts = repairKey ? (editAttempts.get(repairKey) ?? 0) + (search || candidateRead ? 0 : 1) : 0
          if (repairKey) editAttempts.set(repairKey, attempts)
          const failedBuild = failure && latestChecks.find(check => check.name === "build" && !check.passed)
          const compilerFault = failedBuild ? checkFault(failedBuild.name, failedBuild.raw ?? failedBuild.output,
            ctx.directory, candidate, failedBuild.command) : undefined
          const compilerGuidance = compilerFault?.parser && "Current compiler failure in " + compilerFault.file + ":" +
            compilerFault.line + ". " + compilerFault.detail + "\n" + compilerFault.parser.source + "\n" + compilerFault.parser.caret +
            "\nInspect the accepted edit around this line, correct the syntax, and rerun the build on the saved file."
          const checkedSiteRead = repairState?.needsInspection && pending?.path === path.resolve(ctx.directory, repairState.site.file)
          const reread = compilerGuidance ? undefined : candidateRead ?? (pending && !checkedSiteRead && !pending.missing && !pending.read && attempts === 1
            ? { id: ulid(), input: { filePath: pending.path, offset: pending.change.offset, limit: 60 } } : undefined)
          const packageFailures = tracked || confinedBuild ? pendingPackageChecks(msgs, lastUser.id, ctx.directory) : []
          const serviceFailures = sovereign ? pendingServiceChanges(msgs, lastUser.id, ctx.directory) : []
          packageRepairSteps = packageFailures.length ? packageRepairSteps + 1 : 0
          const packageGuidance = packageFailures.length
            ? "Package verification is incomplete. Inspect its diagnostics. Use a distinct permitted action to address the cause or report the blocker. Preserve every denial. A dev server cannot confirm a production build.\n" + packageFailures.join("\n")
            : undefined
          const noChange = agent.name === "code" && format.type === "text" ? unchangedMutations(msgs, lastUser.id) : undefined
          const inspectNoChange = noChange && noChange.first !== inspectedNoChange
          if (inspectNoChange) inspectedNoChange = noChange.first
          const noChangeGuidance = noChange && `Repeated writes changed nothing in ${JSON.stringify(noChange.file)}. Use the project check or directory listing to identify the next unfinished requirement. Choose a different action and verify its result.`
          const governed = configured && selection.providerID === "ollama" && format.type === "text" && !spec
          if (governed) for (const message of msgs) {
            if (message.info.id === lastUser.id || (message.info.role === "assistant" && message.info.parentID === lastUser.id))
              yield* observe(message)
          }
          if (tracked?.replays.length) evidence.supersedeEdits(tracked.replays.map(row => row.failureReceipt))
          const replay = tracked?.replays.at(-1)
          const replayAction = replay && !pending && !evidence.hasEditFailure && failure
            ? "The repeated edit was already installed at " + replay.snapshot + " (accepted " + replay.replacementReceipt +
              ", rejected replay " + replay.failureReceipt + "). Address the current failed check using a different change."
            : undefined
          const parserEdit = governed && tools.edit && candidate && evidence.parserEdit(candidate)
          const currentParserEdit = parserEdit && candidate === (yield* snapshots.track({
            sessionID, messageID: msg.id, snapshotInitialization: "wait",
          })) ? parserEdit : undefined
          const parserAction = currentParserEdit && "The current compiler points to this occurrence. The following exact native edit preserves its observed neighbors. Inspect the change and submit it if it addresses the failure: " + JSON.stringify(currentParserEdit)
          const correction = parserAction ?? compilerGuidance ?? replayAction ?? redirectEdit ?? (pending && editGuidance(pending)) ?? guidance ?? noChangeGuidance ??
            (evidence.hasEditFailure ? evidence.nextEditAction : undefined)
          const current = governed && correction && evidence.hasEditFailure
            ? yield* snapshots.track({ sessionID, messageID: msg.id, snapshotInitialization: "wait" }) : candidate
          const alternate = redirectEdit || (pending && editGuidance(pending)) || (evidence.hasEditFailure && evidence.nextEditAction)
          const nextAction = [correction, !parserAction && !compilerGuidance && alternate && !correction?.includes(alternate) ? alternate : undefined].filter(Boolean).join("\n")
          const continuity = governed && correction ? evidence.render(recoveryPlan || taskText.slice(0, 2400), planRevision || Hash.fast(taskText),
            ctx.directory, firstCheckpoint, current, changedFiles, nextAction, Object.keys(tools), Math.min(11000, Math.floor(model.limit.context * (budgetStage > 1 ? 0.12 : budgetStage ? 0.2 : 0.4)))) : undefined
          const findings = findingsFor(msgs, lastUser.id)
          const unresolved = findings.filter(item => !item.passed)
          const turnParts = msgs.filter(message => message.info.role === "assistant" && message.info.parentID === lastUser.id)
            .flatMap(message => message.parts)
          const turnTools = turnParts.filter((part): part is MessageV2.ToolPart => part.type === "tool")
          const outcomeSnapshot = criteria.length ? turnParts.findLast(part => part.type === "step-finish")?.snapshot ?? firstCheckpoint : undefined
          if (sovereign && process.platform === "linux" && tools.bash && criteria.length && !session.parentID &&
              confinedBuild === undefined && mutationFiles(turnTools).length && canReadDeclaration(path.join(ctx.directory, "sovereign.verify.json"))) {
            confinedBuild = yield* Effect.promise(() => captureFile(ctx.directory, "sovereign.verify.json", true)
              .then(file => file.content ? registeredBuild(file.content) ?? null : null).catch(() => null))
          }
          const manifestPath = path.join(ctx.directory, "sovereign.verify.json")
          const testAllowed = requestedTest && controlledMode === "code" && selection.providerID === "ollama" &&
            !!tools.bash && !isLastStep && !KiloSessionPromptQueue.hasFollowup(sessionID) &&
            !!immutableInputs?.["sovereign.verify.json"] && canReadDeclaration(manifestPath)
          if (testAllowed && publicTest === undefined) {
            publicTest = yield* Effect.promise(() => captureFile(ctx.directory, "sovereign.verify.json", false)
              .then(file => file.content && file.file?.sha === immutableInputs?.["sovereign.verify.json"]
                ? registeredPublicTest(file.content) ?? null : null).catch(() => null))
          }
          const inspectParentChecks = sovereign && controlledMode === "code" && requestsWorkspaceWork(taskText) &&
            !!immutableInputs?.["sovereign.verify.json"] && canReadDeclaration(manifestPath)
          if (inspectParentChecks && projectChecks === undefined && ((testAllowed && (pending || turnTools.some(part =>
              part.state.status === "completed" && part.state.metadata?.committedWrite))) || turnTools.some(part => part.state.status === "completed" && (
              (part.tool === "bash" && typeof part.state.metadata?.exit === "number" && part.state.metadata.exit !== 0) ||
              (part.tool === "background_process" && part.state.input.action === "verify_parallel"))))) {
            projectChecks = yield* Effect.promise(() => captureFile(ctx.directory, "sovereign.verify.json", false)
              .then(file => file.content && file.file?.sha === immutableInputs!["sovereign.verify.json"]
                ? registeredParentChecks(file.content) ?? null : null).catch(() => null))
          }
          const branchChecks = testAllowed && projectChecks ? directBranchChecks(declaration, immutableInputs,
            command => Permission.resolve("bash", command, agent.permission, session.permission ?? [])) : undefined
          const directFailure = inspectParentChecks && projectChecks && lastParentFailure(msgs, lastUser, ctx.directory, projectChecks, branchChecks)
          const directFeedback = directFailure && Permission.evaluate("bash", directFailure.command, agent.permission, session.permission ?? []).action !== "deny" &&
            "The parent ran this check from the project root. Use the public task and evidence below to identify the required behavior, what happened instead, and the smallest permitted correction. Preserve behavior covered by passing checks and request the same check after the correction. " +
            "Each other check has its own result. Branch-only checks stay with their worker.\n" +
            JSON.stringify({command: directFailure.command, workspaceSnapshot: directFailure.snapshot, callID: directFailure.callID,
              exit: directFailure.exit, diagnostic: candidateDiagnostic(ctx.directory, directFailure), fullOutput: directFailure.outputPath})
          const allowedTest = testAllowed && publicTest &&
            Permission.evaluate("bash", publicTest, agent.permission, session.permission ?? []).action === "allow" ? publicTest : undefined
          if (allowedTest) {
            const workflow = JSON.stringify([lastUser.id, allowedTest])
            if (workflow !== retryWorkflow) {
              retryWorkflow = workflow
              tracedBranches.clear()
              comparisonsBySource.clear()
              rejectedSources = rejectedRepairs() // kilocode_change
              editValidation = undefined
              repairScope = repairLocations()
              invalidSources = parserRejections()
              observeAssertions = publicAssertionHistory()
              earlierAssertions = undefined
            }
          }
          const latestMutation = allowedTest ? turnTools.findLast(part => mutationFiles([part]).length > 0) : undefined
          const lastEdit = latestMutation?.id
          const testKey = lastEdit || "initial"
          const failedAssertion = checkedExit !== undefined && checkedExit !== 0 && checkDiagnostic && rewriteFile?.endsWith(".c") &&
            nativePublicPhase(ctx.directory, rewriteFile, checkDiagnostic, immutableInputs ?? {}) === "runtime" &&
            !turnTools.some(part => part.tool === "bash" && part.state.status === "error" && part.state.input.instrumentation === "undefined-behavior")
            ? { file: rewriteFile, diagnostic: checkDiagnostic } : undefined
          const instrument = !!allowedTest && !!lastEdit && (checkedExit === 0 || !!failedAssertion) && lastCheckEdit === testKey &&
            lastInstrumentedEdit !== testKey && !!immutableInputs && requiresUndefinedBehaviorCheck(ctx.directory, allowedTest, taskText, turnTools, immutableInputs)
          const sqlEvidence = allowedTest && lastEdit && checkedExit === 0 && lastCheckEdit === testKey && immutableInputs
            ? sqliteRequirements(ctx.directory, allowedTest, turnTools, immutableInputs) : undefined
          const sqlCheck = sqlEvidence && schemaPlan && lastSchemaEdit !== testKey ? schemaPlan : undefined
          const checkBudget = completeRecovery.canCheck(testAttempts, ownedStop ? undefined : latestMutation?.callID)
          const shouldTest = allowedTest && (instrument || sqlCheck || (testKey !== lastCheckEdit && (checkBudget || finalRestore)))
          const testTree = shouldTest ? yield* snapshots.track({ sessionID, messageID: msg.id, snapshotInitialization: "wait" }) : undefined
          const localTest = shouldTest && testTree ? { id: ulid(), input: { command: allowedTest!, workdir: ".", ...(instrument && {instrumentation: "undefined-behavior" as const}), ...(sqlCheck && {sqliteSchema:sqlCheck}) } } : undefined
          const localComparison = privateCheck && allowedTest && {id:ulid(),input:{command:allowedTest,workdir:".",candidateCheck:privateCheck.token}}
          const allowedParentChecks = testAllowed && sovereign && !session.parentID &&
            !pendingWorkerChecks(msgs, lastUser.id, ctx.directory)?.blocked && projectChecks
          const parentChecks = allowedParentChecks
            ? [parentBaseline(turnTools, ctx.directory, availablePlan, allowedParentChecks, branchChecks),
                ...pendingParentChecks(turnTools, ctx.directory, availablePlan, allowedParentChecks)] : []
          const standalone = inspectParentChecks && process.platform === "linux" && !availablePlan && !allowedTest && !ownedStop &&
            !GoalState.active(sessionID) && !KiloSessionPromptQueue.hasFollowup(sessionID) &&
            permitsPublicTest(taskText) && immutableInputs
            ? yield* Effect.promise(() => standaloneCheck(ctx.directory, turnTools, immutableInputs, canReadDeclaration, requestedTest)) : undefined
          if (standalone) requiredStandalone = { user: lastUser.id, command: standalone.command }
          const reviewCommand = testAllowed && (editReview?.commands[0] || parentChecks.find(command =>
            command && Permission.evaluate("bash", command, agent.permission, session.permission ?? []).action !== "deny"))
          const command = reviewCommand || (standalone?.pending && tools.bash && !isLastStep &&
            Permission.evaluate("bash", standalone.command, agent.permission, session.permission ?? []).action !== "deny" && standalone.command)
          const reviewCheck = command ? { id: ulid(), input: { command, workdir: "." } } : undefined
          const localBuild = reviewCheck || localComparison || localTest || (confinedBuild && tools.bash && canReadDeclaration(path.join(ctx.directory, "sovereign.verify.json")) &&
            pendingBuild(confinedBuild, ctx.directory, turnTools) ? {id: ulid(), input: confinedBuild} : undefined)
          const readback = tools.read && !localBuild && !reread && outcomeReadback(findings, turnTools, ctx.directory, requestedReads, immutableInputs)
          if (readback) requestedReads.add(readback.key)
          const toProbe = tools.grep && !localBuild && !readback && !reread && !search && unresolved.find(item => !item.observed &&
            !probed.has(outcomeProbeKey(outcomeSearch(item), turnTools, outcomeSnapshot)) && Permission.evaluate("grep", outcomeSearch(item), agent.permission, session.permission ?? []).action === "allow")
          const fieldSearch = toProbe ? { id: ulid(), input: { path: searchRoot, pattern: outcomeSearch(toProbe), limit: 24 } } : undefined
          if (fieldSearch) probed.add(outcomeProbeKey(fieldSearch.input.pattern, turnTools, outcomeSnapshot))
          const outcomeStatus = unresolved.length ? "Requested outcomes at this checkpoint:\n" + outcomeGuidance(findings) +
            "\nUse the source location or locate the responsible artifact, compare the whole requested value, and correct each pending outcome before finishing." : undefined
          let publicRead: { id: string; input: { filePath: string } } | undefined
          if (planRead) {
            if (controlledMode === "plan" && planRead.user === lastUser.id && !KiloSessionPromptQueue.hasFollowup(sessionID)) {
              const name = path.relative(ctx.directory, planRead.file)
              if (lastAssistant?.id === planRead.after && !isLastStep && tools.read && canReadDeclaration(planRead.file)) {
                const pinned = yield* Effect.promise(() => captureFile(ctx.directory, name, false).catch(() => undefined))
                if (pinned?.file && pinned.file.sha === immutableInputs?.[name]) publicRead = { id: ulid(), input: { filePath: planRead.file } }
              }
              if (!publicRead) {
                // Charge the retry against the evidence that will actually reach the provider.
                const pending = pendingPlan(msgs, lastUser, "", assigned)
                if (pending?.phase === "inspect") {
                  planRetries.get(lastUser.id + ":inspect")?.add(pending.key)
                  const read = turnTools.at(-1)
                  actionRetry = planRead.cue(read?.tool === "read" && read.state.status === "completed" &&
                    read.state.input.filePath === planRead.file)
                }
              }
            }
            if (!publicRead) planRead = undefined
          }
          // A worker report can describe an unpublished revision of the same path.
          // Resolve a parent edit against the workspace through the ordinary read tool.
          const lastTool = turnTools.at(-1)
          if (sovereign && controlledMode === "code" && tools.read && !localBuild && !KiloSessionPromptQueue.hasFollowup(sessionID) &&
              lastTool?.tool === "edit" && lastTool.state.status === "error" && !lastTool.state.metadata?.permissionDecision &&
              /^(No changes to apply: oldString and newString are identical|Read the intended lines in one current page|Could not find oldString)/.test(lastTool.state.error) &&
              typeof lastTool.state.input.filePath === "string") {
            const file = path.resolve(ctx.directory, lastTool.state.input.filePath)
            const relative = path.relative(ctx.directory, file)
            const report = pendingWorkerChecks(msgs, lastUser.id, ctx.directory)
            if (report && !report.blocked && report.editableFiles.includes(relative) && !publicReads.has(relative) &&
                canReadDeclaration(file) && !observedPage(msgs, ctx.directory, file)) {
              publicReads.add(relative)
              publicRead = { id: ulid(), input: { filePath: file } }
            }
          }
          if (!publicRead && allowedTest && checkedTree && checkedExit !== 0 && !lastEdit && !localBuild && tools.read && immutableInputs && !rewriteFile) {
            const paths = publicSourcePaths(ctx.directory, [taskText, allowedTest, checkDiagnostic].join("\n"), turnTools, immutableInputs)
            const editable: string[] = []
            for (const file of paths) {
              const absolute = path.join(ctx.directory, file)
              if (!canReadDeclaration(absolute)) continue
              const known = turnTools.some(part => part.tool === "read" && part.state.status === "completed" &&
                typeof part.state.input.filePath === "string" && path.resolve(ctx.directory, part.state.input.filePath) === absolute)
              if (!known) {
                if (publicReads.has(file) || publicReads.size >= 12) continue
                publicReads.add(file)
                const existing = yield* Effect.promise(() => captureFile(ctx.directory, file, false).catch(() => undefined))
                if (!existing?.file || existing.content === null || existing.content.length > 16000 ||
                    (immutableInputs[file] && immutableInputs[file] !== existing.file.sha)) continue
                publicRead = { id: ulid(), input: { filePath: absolute } }
                break
              }
              if (!immutableInputs[file] && Permission.evaluate("edit", file, agent.permission, session.permission ?? []).action === "allow") editable.push(absolute)
            }
            if (!publicRead && editable.length === 1) rewriteFile = editable[0]
          }
          const retryTarget = rewriteFile && path.relative(ctx.worktree === "/" ? ctx.directory : ctx.worktree, rewriteFile)
          const retryWrite = allowedTest && rewriteFile && retryTarget && !immutableInputs?.[retryTarget] && tools.read && canReadDeclaration(rewriteFile) &&
            Permission.evaluate("edit", retryTarget, agent.permission, session.permission ?? []).action === "allow" &&
            !deniedTargets.has(rewriteFile) && !ownedStop && !publicRead && checkedExit !== 0 && tools.write && !localBuild &&
            !KiloSessionPromptQueue.hasFollowup(sessionID) ? rewriteFile : undefined
          const repairContext = retryWrite ? checkedRepairContext(ctx.directory, retryWrite, turnTools,
            Math.min(16000, Math.floor(model.limit.context / 2)),immutableInputs) : undefined
          const requiresSource = retryWrite && !repairContext?.observed && !turnTools.some(part =>
            part.tool === "read" && part.state.status === "completed" && typeof part.state.input.filePath === "string" &&
            path.resolve(ctx.directory, part.state.input.filePath) === retryWrite && part === turnTools.at(-1))
          const rewrite = retryWrite && !requiresSource ? retryWrite : undefined
          const rewriteGuidance = rewrite && "Use the native write tool to replace the ENTIRE file " + rewrite +
            ". Provide complete source including imports, entry points and unchanged definitions. Implement all requested behavior and preserve the public interface. Review your solution against each requirement and test before submitting."
          const attempt = rewrite ? checkedProposals.get(rewrite) ?? 0 : 0
          const proposalTree = rewrite && checkedTree
            ? yield* snapshots.track({sessionID, messageID: msg.id, snapshotInitialization: "wait"}) : undefined
          const proposalKey = rewrite && proposalTree && proposalTree === checkedTree && repairContext?.sourceHash
            ? checkedSourceKey(proposalTree, rewrite, repairContext.sourceHash) : undefined
          const rejectedSource = proposalKey ? rejectedSources.get(proposalKey) ??
            (comparisonsBySource.has(proposalKey) ? "The checked alternatives did not improve the public result." : undefined) : undefined
          const patchCurrent = !!rejectedSource || attempt % 3 === 1
          const retainedUnit = rewrite && bestPublic.get(rewrite)
          const checkedCurrent = rewrite && !patchCurrent && ((retainedUnit && retainedUnit.tree === checkedTree &&
            Object.values(retainedUnit.locations ?? {}).some(site => site.progress?.completed.length)) || hasCheckedComparisons(
            bestPublic.get(rewrite), checkedTree, allowedTest, immutableInputs, repairContext?.sourceHash,
          ))
          const original = checkedCurrent ? undefined : repairContext?.original
          const focusedInput = rewrite && repairContext?.content && [
            "Original user request:\n" + taskText,
            repairContext.context,
            patchCurrent ? "Current source " + rewrite + "\n" + repairContext.source :
              (original !== undefined ? "Originally observed source and public interface for " : "Current source for ") + rewrite + "\n" + (original ?? repairContext.source),
            rejectedSource && "An earlier change on this source was rejected. Use exact, unique before/after strings to fix the cause directly on the current source. Use the saved source as the edit base.\n" + rejectedSource,
            earlierAssertions && JSON.stringify({earlierAssertions}),
            "Latest public test of the current failed implementation:\n" + checkDiagnostic,
            patchCurrent ? "Correct the reported behavior with one to four small exact edits of the current source. Copy each before string literally and supply its replacement after string." :
              (checkedCurrent ? "Keep the behavior that passed the public comparisons in this implementation. " : "") +
              "Implement the documented contract from the original interface and public examples. Write concise executable code. Omit commentary. Check that all statements, functions and delimiters are complete before ending the file. Preserve every original public entry point and explicitly handle documented edge cases and failure behavior. Return the entire source file in the sourceCode field. Use the actual public API calls and inputs shown in the reference files.",
          ].filter(Boolean).join("\n\n")
          const denialTree = editDenials && turnParts.findLast(part => part.type === "step-finish")?.snapshot
          if (editDenials && (editDenials.user !== lastUser.id || editDenials.snapshot !== denialTree)) editDenials = undefined
          const denialGuidance = editDenials && [
            [...editDenials.targets.values()].some(count => count > 1) ? "Repeated attempt detected." : "Edit permission denied.",
            ...Array.from(editDenials.targets, ([file, count]) =>
              "The edit rule denied changes to " + JSON.stringify(file) + " (" + count + (count === 1 ? " attempt)." : " attempts).")),
            "Current checkpoint " + editDenials.snapshot + ".",
            "Leave these targets unchanged. Use the task requirements and permitted inspection to locate the responsible implementation. Make a distinct permitted change there, or report the blocker.",
          ].filter(Boolean).join("\n")
          const reverted = sovereign && controlledMode === "code" && !ownedStop && tools.read && tools.edit
            ? revertedPatches(msgs, ctx.directory, sessionID).findLast(p => !editDenials?.targets.has(p.file) && canReadDeclaration(path.join(ctx.directory, p.file)) &&
                Permission.evaluate("edit", path.relative(ctx.worktree === "/" ? ctx.directory : ctx.worktree, path.join(ctx.directory, p.file)),
                  agent.permission, session.permission ?? []).action !== "deny")
            : undefined
          const priorRepair = reverted ? revertedGuidance(reverted) : undefined
          const publicReceipt = directFailure && directFailure.outputPath && turnTools.findLast(part =>
            part.callID === directFailure.callID && part.state.status === "completed" && part.state.metadata.outputPath === directFailure.outputPath)
          const assertion = directFailure && directFeedback && publicReceipt && declaration?.sha &&
            declaration.sha === immutableInputs?.["sovereign.verify.json"] && tools.read && tools.edit &&
            (yield* SandboxPolicy.executeTool(sessionID, { id: "read" }, parentAssertion(ctx.directory, directFailure.command,
              publicReceipt, declaration.plan, immutableInputs, (name, edit) => {
                const full = path.join(ctx.directory, name)
                if (!canReadDeclaration(full)) return false
                const relative = path.relative(ctx.worktree === "/" ? ctx.directory : ctx.worktree, full)
                return !edit || (!editDenials?.targets.has(name) &&
                  Permission.resolve("edit", relative, agent.permission, session.permission ?? []).action !== "deny")
              })).pipe(Effect.provideService(Config.Service, config), Effect.provideService(Database.Service, database),
                Effect.provideService(InstanceRef, ctx), Effect.catch(() => Effect.succeed(undefined))))
          const checkedFailureContext = (tree?: string) => directFailure && directFeedback && directFailure.snapshot === tree
            ? [directFeedback, assertion, pending && editGuidance(pending)].filter(Boolean).join("\n") : undefined
          const draftContinuation = allowedParentChecks && (directFailure || lastTool?.state.input.privateDraft?.edits) && !request && !ownedStop && !localBuild && !rewrite
            ? privateDraftContinuation(lastTool, ctx.directory, selectedDraft?.privateRepair, tools.background_process, turnTools.at(-2)) : undefined
          const staleAnchor = pending && turnTools.some(p => p.id === pending.failureReceipt && p.state.status === "error" && p.state.metadata?.rejectedAnchor)
          // kilocode_change start - bind one native Plan write to the assigned revision
          const malformed = lastTool?.tool === "plan_exit" && lastTool.state.status === "error" && lastTool.state.metadata?.checklistFormat
          if (sovereign && assigned && tools.write?.execute && tools.plan_exit) {
            const unsaved = unsavedDraftRevision(msgs, lastUser, ctx.directory, assigned, emptyDraft)
            if (unsaved && !unsaved.base) {
              if (KiloSessionPromptQueue.hasFollowup(sessionID)) return "break" as const
              if (isLastStep || !tools.read || !canReadDeclaration(assigned))
                return yield* stopRevision("Unable to read the assigned draft for a fresh write.")
              yield* handle.process({
                user: { ...lastUser, model: selection }, agent, model, sessionID,
                permission: KiloSessionPrompt.guardPermissions({ agent, session }),
                system: [], messages: [], tools: { read: tools.read }, localRead: { id: ulid(), input: { filePath: assigned } },
              })
              if (handle.message.error || KiloSessionPromptQueue.hasFollowup(sessionID)) return "break" as const
              const parts = yield* MessageV2.parts(handle.message.id).pipe(Effect.provideService(Database.Service, database))
              if (!unsavedDraftRevision([...msgs, { info: handle.message, parts }], lastUser, ctx.directory, assigned, emptyDraft)?.base)
                return yield* stopRevision("Unable to read the assigned draft for a fresh write.")
              return "continue" as const
            }
            const proposal = unsaved?.base ? observedDraftProposal(tools.write, assigned, unsaved.base) : undefined
            const format = malformed?.file === assigned ? pendingPlan(msgs, lastUser, "", assigned) : undefined
            const draft = proposal ?? (format?.base === malformed?.sha256 ? format : undefined)
            const base = draft?.base
            if (base) {
              if (KiloSessionPromptQueue.hasFollowup(sessionID)) return "break" as const
              const phase = lastUser.id + (proposal ? ":draft-revision" : ":format")
              const retries = planRetries.get(phase) ?? new Set<string>()
              if (isLastStep || retries.size >= 3 || retries.has(draft.key) || !canReadDeclaration(assigned))
                return yield* stopRevision("Planning stopped before the plan was submitted for review.")
              const write = proposal?.tool ?? (yield* Effect.promise(() => draftWrite(tools.write, ctx.directory, assigned, base)))
              if (!write)
                return yield* stopRevision("The assigned draft differs from the rejected revision. Planning stopped.")
              retries.add(draft.key)
              planRetries.set(phase, retries)
              const direction = proposal ? proposal.direction : draft.direction + "\n" + KiloSessionPrompt.assignedWriteExample(assigned)
              const result = yield* handle.process({
                user: { ...lastUser, model: selection }, agent, model, sessionID,
                permission: KiloSessionPrompt.guardPermissions({ agent, session }),
                system, messages: [...modelMsgs, { role: "user", content: direction }],
                tools: { write }, toolChoice: "required",
              })
              if (handle.message.error || KiloSessionPromptQueue.hasFollowup(sessionID)) return "break" as const
              const parts = yield* MessageV2.parts(handle.message.id).pipe(Effect.provideService(Database.Service, database))
              const calls = parts.filter(part => part.type === "tool")
              const call = calls[0]
              if (result !== "continue" || calls.length !== 1 || call?.tool !== "write" || call.state.status !== "completed" ||
                  call.state.metadata.filepath !== assigned || call.state.metadata.committedWrite?.before !== base)
                return yield* stopRevision("Planning stopped before the plan was submitted for review.")
              actionRetry = "Submit the saved plan with plan_exit for user review: " + JSON.stringify({ path: assigned })
              return "continue" as const
            }
          }
          // kilocode_change end
          const requestDraft = controlledMode === "plan" && draftTurn === lastUser.id && !!tools.write // kilocode_change
          draftTurn = undefined // kilocode_change
          const feedback = draftContinuation?.instruction ?? [assertion, denialGuidance, priorRepair, compilerGuidance, continuity ?? guidance, governed && !continuity && evidence.workerGuidance(),
            staleAnchor && "The last anchor did not match. Use a different exact anchor from the current source.",
            noChangeGuidance !== correction && noChangeGuidance, packageGuidance, ...serviceFailures,
            pending && !editReview?.rejections.has(pending.failureReceipt) && !continuity && !compilerGuidance && editGuidance(pending), actionRetry, directFeedback, rewriteGuidance, outcomeStatus,
            repairState?.needsInspection && repairDirection(repairState.site)].filter(Boolean).join("\n")
          guidance = undefined
          if (!fieldSearch) actionRetry = undefined
          // kilocode_change end
          let handledGuard = false
          let rejectedThisStep = false
          let exhaustedInvalidGuard = false
          const previousInvalidTool = unresolvedInvalidTool
          const priorStep = msgs.findLast(row => row.info.role === "assistant" && row.info.parentID === lastUser.id)
          const previousBatch = priorStep?.parts.findLast(part => part.type === "tool" && part.tool === "background_process" &&
            part.state.status === "completed" && part.state.input.action === "verify_parallel") // kilocode_change
          const resumableReceipt = previousBatch?.type === "tool" && previousBatch.state.status === "completed" &&
            previousBatch.state.metadata?.parallel?.resumable === true && !previousBatch.state.metadata.parallel.reused && previousBatch.state.metadata.parallel.receipt // kilocode_change
          const resumePlan = dispatchedParallelPlan && typeof resumableReceipt === "string" &&
            !ownedStop && !resumedParallelReceipts.has(resumableReceipt) && tools.background_process &&
            !KiloSessionPromptQueue.hasFollowup(sessionID) && availablePlan && requestedParallelPlan(taskText, availablePlan) &&
            !!resumableReceipt
          const draftRead = allowedParentChecks && directFailure && declaration && immutableInputs && !ownedStop && !request && !localBuild &&
            tools.background_process && declaration.sha === immutableInputs["sovereign.verify.json"] &&
            preferredDraftRead(turnTools, lastUser.id, ctx.directory, declaration.plan, immutableInputs, directFailure, (tool, name) => {
              const file = path.join(ctx.directory, name)
              if (tool === "read") return canReadDeclaration(file)
              const pattern = tool === "edit" ? path.relative(ctx.worktree === "/" ? ctx.directory : ctx.worktree, file) : name
              return Permission.resolve(tool, pattern, agent.permission).action !== "deny" &&
                Permission.resolve(tool, pattern, [...agent.permission, ...(session.permission ?? [])]).action !== "deny"
            })
          const localParallel: StreamInput["localParallel"] = draftRead ? {id: ulid(), input: draftRead.input} :
            resumePlan ? {id: ulid(), input: {action: "verify_parallel", resumeParallel: true}} :
            offerParallelPlan && !dispatchedParallelPlan && requestedParallelPlan(taskText, availablePlan)
              ? {id: ulid(), input: {action: "verify_parallel"}} : undefined
          if (!draftContinuation) selectedDraft = draftRead || undefined
          if (localParallel) dispatchedParallelPlan = true
          if (resumePlan) resumedParallelReceipts.add(resumableReceipt) // kilocode_change
          const lookup = debugLookup && { id: ulid(), input: { path: ctx.directory, pattern: debugLookup } }
          debugLookup = undefined
          const nativeDecision = pendingDebugQuestion?.userID === lastUser.id ? pendingDebugQuestion : undefined
          const restore = controlledMode === "code" && tools.write && requestsWorkspaceWork(taskText) ? pendingRestore(msgs) : undefined // kilocode_change
          const restoreKey = restore && JSON.stringify([lastUser.id,restore.filePath,restore.source,restore.current.files[restore.filePath]]) // kilocode_change
          const localRestore = restore && restoreKey && !offeredRestores.has(restoreKey)
            ? {id:ulid(),input:{filePath:restore.filePath,restoreChecked:restore.source}} : undefined // kilocode_change
          if (localRestore && restoreKey) offeredRestores.add(restoreKey) // kilocode_change
          // kilocode_change start - independently approve one exact, source-bound retry after an identical rejection
          const retryInput = sovereign && !request && !session.parentID && !KiloSessionPromptQueue.hasFollowup(sessionID) &&
            controlledMode === "code" && requestsWorkspaceWork(taskText) && tools.edit && pending?.retry && pending.expectedSourceHash &&
            turnTools.at(-1)?.id === pending.failureReceipt
            ? { filePath: pending.path, ...pending.retry, expectedSourceHash: pending.expectedSourceHash } : undefined
          const retryKey = retryInput && JSON.stringify([lastUser.id, retryInput])
          const localEditRetry = retryInput && retryKey && !offeredEditRetries.has(retryKey)
            ? { id: ulid(), input: retryInput } : undefined
          if (localEditRetry && retryKey) offeredEditRetries.add(retryKey)
          // kilocode_change end
          pendingDebugQuestion = undefined
          const promisedRead = pendingInspections.shift() ?? debugRead
          debugRead = undefined
          const repairReadKey = repairSite && JSON.stringify([lastUser.id, repairSite.file, repairSite.hash, repairSite.line])
          const repairRead = repairSite && repairReadKey && repairState?.needsInspection && tools.read && !isLastStep &&
            !KiloSessionPromptQueue.hasFollowup(sessionID) && !localBuild && !readback && !promisedRead && !reread && !localParallel &&
            !localRestore && !localEditRetry && !fieldSearch && !lookup && !search && !ownedStop && !directoryCall &&
            !readRepairSites.has(repairReadKey)
            ? {id: ulid(), input: {filePath: repairSite.file, offset: Math.max(1, repairSite.line - 6), limit: 48}} : undefined
          if (repairRead && repairReadKey) readRepairSites.add(repairReadKey)
          const repairSystem = [...checkedEnvironment(env),...system.slice(env.length)]
          let proposedEdit: StreamInput["localEditRetry"]
          if (parentRepair && parentRepair.user !== lastUser.id) parentRepair = undefined
          if (parentRepair) {
            const offer = parentRepair
            parentRepair = undefined
            const target = path.resolve(ctx.directory, offer.file)
            const page = observedPage(msgs, ctx.directory, target)
            const tree = yield* snapshots.track({ sessionID, messageID: msg.id, snapshotInitialization: "wait" })
            if (!directFailure || !directFeedback || offer.callID !== directFailure.callID || tree !== offer.tree ||
                !testAllowed || !tools.edit || !page || page.sourceHash !== offer.sha || page.receipt !== offer.receipt ||
                !canReadDeclaration(target) || Permission.evaluate("edit", offer.file, agent.permission, session.permission ?? []).action === "deny") {
              terminal = "repeated-failure"
              reason = "The failed check or authorized source page changed. Read the current lines of " + offer.file +
                " and run the published check again before applying a correction."
              return "break" as const
            }
            if (!offer.replacement) {
              const documents = offer.context.flatMap(file => {
                const name = path.resolve(ctx.directory, file)
                const read = canReadDeclaration(name) && observedPage(msgs, ctx.directory, name)
                return read && read.sourceHash === immutableInputs?.[file] ? [{file, read}] : []
              })
              const references = documents.map(({file, read}) => ({file, sourceHash: read.sourceHash, receipt: read.receipt,
                lines: [read.start, read.end]}))
              const requirements = Object.fromEntries(documents.map(({file, read}) => [file, read.text]))
              const previous = turnTools.findLast(part => ["edit", "edit_lines"].includes(part.tool) && part.state.status === "error" &&
                typeof part.state.input.filePath === "string" && path.resolve(ctx.directory, part.state.input.filePath) === target)?.state.input
              let focus = typeof previous?.startLine === "number" ? previous.startLine : page.start
              if (typeof previous?.oldString === "string" && previous.oldString) {
                const offset = page.text.indexOf(previous.oldString)
                if (offset >= 0 && offset === page.text.lastIndexOf(previous.oldString))
                  focus = page.start + page.text.slice(0, offset).split("\n").length - 1
              }
              const schema = checkedProposalSchema(true)
              const system = [...repairSystem, "Propose exact edits only within the displayed source lines. The native editor applies its normal approval rules to that range. All project checks remain outstanding."]
              const evidence = {request: taskText, requestID: lastUser.id, file: offer.file, sourceRevision: page.sourceHash,
                readReceipt: page.receipt, observedLines: [page.start, page.end], check: directFailure.command, callID: offer.callID,
                snapshot: offer.tree, diagnostic: candidateDiagnostic(ctx.directory, directFailure), publicDocuments: references, priorRepair}
              const fit = (includeDocuments: boolean) => fitRepairPage(page, focus, system, schema, model.limit.context, model.limit.output,
                (source, start, end) => JSON.stringify({...evidence, requirements: includeDocuments ? requirements : undefined,
                  sourceLines: [start, end], source}))
              let window = yield* Effect.promise(() => fit(true))
              if (!window && Object.keys(requirements).length) window = yield* Effect.promise(() => fit(false))
              if (!window) {
                terminal = "repeated-failure"
                reason = "The original request " + lastUser.id + ", failed check " + offer.callID + " and one observed line of " +
                  offer.file + " do not fit in the selected model's context. Continue from source read " + page.receipt +
                  " with a shorter task or a larger model context. The workspace remains unverified."
                return "break" as const
              }
              const answer = yield* handle.process({ recoveryThinking, recoveryBudgetStage: 0, checkedSourceResponse: true, agent, sessionID, model,
                user: {...lastUser, model: selection}, permission: KiloSessionPrompt.guardPermissions({agent, session}),
                system, tools: {}, scopedEditSchema: schema, messages: [{role: "user", content: window.content}],
              })
              if (KiloSessionPromptQueue.hasFollowup(sessionID) || handle.message.error) return "break" as const
              const reply = yield* MessageV2.parts(handle.message.id).pipe(Effect.provideService(Database.Service, database))
              const issues: string[] = []
              const content = answer !== "compact" && handle.message.finish === "stop" &&
                checkedProposalContent(visibleText(reply), window.source, true, reason => issues.push(reason))
              if (!content || content === window.source) {
                terminal = "repeated-failure"
                reason = ["The final source proposal produced no applicable change in " + offer.file + " lines " + window.start + "-" +
                  window.end + ".", issues[0], "Read a different page if the correction needs other lines. Project checks remain outstanding."].filter(Boolean).join(" ")
                return "break" as const
              }
              parentRepair = {...offer, replacement: {startLine: window.start, endLine: window.end, newString: content}}
              return "continue" as const
            }
            proposedEdit = {id: ulid(), input: {filePath: target, expectedSourceHash: offer.sha, ...offer.replacement}}
            if (parentOffers?.user === lastUser.id) parentOffers.editID = proposedEdit.id
          }
          if (sqlEvidence && schemaPlan === undefined && !localBuild) {
            const references = sqliteEvidence(sqlEvidence.docs)
            const answer = yield* handle.process({recoveryThinking, checkedSourceResponse:true, agent:{...agent,temperature:agent.temperature ?? 0},
              sessionID,model,user:{...lastUser,model:selection},permission:KiloSessionPrompt.guardPermissions({agent,session}),
              system:[...repairSystem, "Extract the documented properties of the final SQLite schema from the read-only public requirements, independently of the implementation. For each table and column include every expressly required non-null, unique, nonnegative, or foreign-key constraint. Select the sourceRef ID of the published statement that supports that column and kind for each row. Foreign keys require refTable and refColumn. Give the documented final version. Return only the bounded data plan."],
              tools:{},messages:[{role:"user",content:JSON.stringify({request:taskText,requirements:references,publicCaller:sqlEvidence.caller})}],
              scopedEditSchema:sqlitePlanSchema(references),
            })
            if (KiloSessionPromptQueue.hasFollowup(sessionID) || handle.message.error) return "break" as const
            const parts = yield* MessageV2.parts(handle.message.id).pipe(Effect.provideService(Database.Service,database))
            schemaPlan = answer !== "compact" && handle.message.finish === "stop" ? validatedSqlitePlan(visibleText(parts),sqlEvidence.docs) : undefined
            if (schemaPlan) {
              const unsupportedCli = documentedUnsupportedCli(sqlEvidence.docs,sqlEvidence.caller,schemaPlan.version)
              if (unsupportedCli) {
                schemaPlan = {...schemaPlan,unsupportedCli}
                cliFunctions = publicCliFunctions(sqlEvidence.caller,unsupportedCli.file)
              }
            }
            if (!schemaPlan && ++schemaPlanAttempts >= 2) schemaPlan = null
            actionRetry = schemaPlan ? "Run the data-only public schema assertions on disposable snapshots." : "Review the documented schema properties against the available public source."
            return "continue" as const
          }
          if (rewrite && checkedTree && (proposalTree !== checkedTree ||
              checkedTree !== (yield* snapshots.track({sessionID, messageID: msg.id, snapshotInitialization: "wait"})))) {
            terminal = "checkpoint-changed"
            reason = "The workspace changed since the registered public check."
            return "break" as const
          }
          const draftScope = (file: string, baseHash: string, checkpoint = checkedTree!): DraftScope => ({
            workspace: ctx.directory, user: lastUser.id, command: allowedTest!, checkpoint, file: path.relative(ctx.directory, file), baseHash,
          })
          const localWrite = rewrite && checkedWrite?.input.filePath === rewrite ? checkedWrite : undefined
          if (rewrite) checkedWrite = undefined
          if (!localComparison && !localWrite && rewrite && focusedInput && repairContext?.source !== undefined && tools.write) {
            const current = yield* Effect.promise(() => captureFile(ctx.directory, path.relative(ctx.directory, rewrite), false).catch(() => undefined))
            if (current?.file && (!repairContext.sourceHash || current.file.sha === repairContext.sourceHash) && current.content?.replaceAll("\r\n", "\n").replace(/\n$/, "") === repairContext.source) {
              if (/\.(?:cc|cpp|cxx)$/i.test(rewrite) && immutableInputs && !nativeApis.has(rewrite)) {
                const relative = path.relative(ctx.directory,rewrite)
                const api = yield* Effect.promise(() => nativePublicApi(relative,repairContext.original ?? current.content!,immutableInputs,async name => {
                  if (!canReadDeclaration(path.resolve(ctx.directory,name))) return
                  const file = await captureFile(ctx.directory,name,false)
                  return file.file?.sha === immutableInputs[name] ? file.content ?? undefined : undefined
                }).catch(() => undefined))
                nativeApis.set(rewrite,api)
              }
              const nativeApi = nativeApis.get(rewrite)
              const freshNative = !attempt && nativeApi?.incomplete && repairContext.original === repairContext.source
              const completeCandidate = completeRecovery.pending || freshNative
              const scope = draftScope(rewrite, current.file.sha)
              if (initialUnit && initialUnit.tree === checkedTree && !bestPublic.has(rewrite)) {
                bestPublic.set(rewrite, {cases: Object.keys(initialUnit.locations), locations: initialUnit.locations,
                  tree: initialUnit.tree, sha: current.file.sha, source: current.content!, runtime: false, baselinePassed: false})
                checkedSourceLineage.set(rewrite, current.file.sha)
              }
              const evidence = drafts.view(scope, model.limit.context)
              const rejected = !completeCandidate && rejectedDraft?.scope === JSON.stringify(scope) ? rejectedDraft : undefined
              const draft = rejected && { ...rejected, repair: draftRepairScope(current.content!, rejected.text, rejected.line) }
              const draftLines = draft?.text.split(/\r?\n/) ?? []
              const draftInput = draft && "Return sourceCode for a fresh complete repair of the saved file, or continue the rejected draft by returning its continueDraft ID and numbered replacements. " +
                "In the diff, '-' is the saved file and '+' is the rejected draft. Use the numbered draft lines for replacements. " +
                "Each replacement may include new lines to restore a missing block. Other draft lines stay in place.\n" +
                JSON.stringify({
                  continueDraft: draft.id, parserError: draft.error,
                  publicCheckOnSavedFile: checkDiagnostic || undefined,
                  savedSource: current.content,
                  changes: draft.repair.changes?.slice(0, Math.floor(model.limit.context / 32)),
                  draftLines: draft.repair.lines.map(line => ({ line, source: draftLines[line - 1].slice(0, Math.max(16, Math.floor(model.limit.context / (16 * draft.repair.lines.length)))) })),
                })
              const lines = current.content!.split(/\r?\n/)
              const diagnosisKey = JSON.stringify([retryWorkflow, rewrite, current.file.sha, checkObservation ?? checkDiagnostic]) // kilocode_change
              const hasCandidate = !!lastEdit && attempt > 0
              const fault = checkedRuntimeLine(ctx.directory, rewrite, checkDiagnostic ?? "")
              const numbered = lines.map((source, index) => [index + 1, source])
              const normalizedCheck = checkDiagnostic && publicCheckText(ctx.directory,checkDiagnostic)
              const nativeSites = nativeFailure && nativeFailure.tree === checkedTree && nativeFailure.file === rewrite && nativeFailure.source === current.content
                ? nativeFailure.sites : undefined
              const nativeScope = nativeSites ? nativeFailure?.scope : undefined
              const trace = publicTraceLines(rewrite,checkDiagnostic ?? "",cliFunctions) ?? nativeScope?.lines ?? nativeSites
              const cases = trace && !nativeSites ? publicVersionCases(schemaPlan) : undefined
              const missingException = hasCandidate && checkDiagnostic?.includes("not raised") && rewrite.endsWith(".py")
                ? unmetPublicExceptions(ctx.directory,checkDiagnostic,immutableInputs ?? {}) : undefined
              const expectedFailure = missingException && {cases:missingException,
                instruction:"These exact assertions in the original public caller expected an exception. The observed call completed normally. Identify the distinct branches taken by each failing input. Preserve the previously passing inputs. Include a candidate that fixes every implicated branch together; a normal return, skipping an item, or swallowing an exception leaves this assertion failing."}
              const validation = universalValidation(repairContext.context)
              const focus = trace ?? fault
              const observedSource = checkedSourceWindow(lines,focus)
              if (!completeCandidate && !draft && !evidence && !sourceDiagnoses.has(diagnosisKey) && sourceDiagnoses.size < 10) {
                const result = yield* handle.process({ recoveryThinking, checkedSourceResponse:true,
                  agent:{...agent,temperature:agent.temperature ?? 0},sessionID,model,user:{...lastUser,model:selection},
                  permission: KiloSessionPrompt.guardPermissions({agent,session}),system:[...repairSystem,
                    "Diagnose the reported public check against the source. Identify the specific failing invocation, the intended public behavior, and the source statements that must change. Preserve successful calls. Constrain the diagnosis to available requirements and evidence."],
                  tools:{},messages:[{role:"user",content:JSON.stringify({request:taskText,project:repairContext.context,
                    priorRepair,sourceFile:path.relative(ctx.directory,rewrite),currentSource:hasCandidate && focus && !repairScope.needsFullSource(rewrite) ? observedSource : numbered,earlierAssertions,requiredFailure:expectedFailure,universalValidation:validation,publicFailure:normalizedCheck,reportedSourceLine:fault,documentedCases:cases})}],
                  scopedEditSchema:checkedDiagnosisSchema(lines.length),
                })
                if (KiloSessionPromptQueue.hasFollowup(sessionID) || handle.message.error) return "break" as const
                const parts = yield* MessageV2.parts(handle.message.id).pipe(Effect.provideService(Database.Service,database))
                sourceDiagnoses.set(diagnosisKey, result !== "compact" && handle.message.finish === "stop" ? checkedDiagnosis(visibleText(parts),lines.length) : undefined)
                actionRetry = "Use the public diagnosis to repair the current source and rerun its public check."
                return "continue" as const
              }
              const diagnosis = sourceDiagnoses.get(diagnosisKey)
              const proof = proposalTree === checkedTree && supplementalProof?.tree === proposalTree ? supplementalProof : undefined
              const currentKey = proposalTree ? checkedSourceKey(proposalTree, rewrite, current.file.sha) : undefined
              const traced = currentKey && proposalTree === checkedTree
                ? tracedBranches.get(currentKey) : undefined
              const branchExits = missingException && diagnosis?.lines.length ? conditionalPythonExits(current.content!,diagnosis.lines,traced?.lines) : undefined
              const repeat = !!trace || !!rejectedSource || attempt>=3 || !!branchExits
              const diagnosisFocus = proof?.failures && diagnosis?.lines.length ? new Set(diagnosis.lines.flatMap(line=>[line-1,line,line+1])) : undefined
              const canCompare = !!(!completeCandidate && !draft && !evidence && proof && immutableInputs && allowedTest && comparisons < 4 && (privateChecks.get(proof.tree) ?? 0)<2)
              // An observed call to a unique placeholder identifies the body even when the traceback ends in the caller.
              const pythonScope = canCompare && !nativeScope
                ? yield* Effect.promise(() => pythonBodyScope(path.relative(ctx.directory,rewrite), repairContext.original,
                    current.content!, repairContext.callers, proof?.locations)) : undefined
              const restricted = !completeCandidate && !evidence && !draft && hasCandidate && (rejectedSource || fault || trace || (repeat && diagnosisFocus))
              const proposedAnchors = restricted ? exactSourceAnchors(current.content!,trace ?? fault ?? (traced && branchExits ? branchExits : branchExits ? new Set([...branchExits,...(diagnosisFocus ?? [])]) : diagnosisFocus)) : undefined
              const validationMessage = validationFeedback(editValidation, proposalTree, rewrite, current.file.sha)
              // Keep the wider edit queued while the model pages through rejected alternatives.
              const pendingRegions = !!(evidence && !draft && !completeCandidate && editValidation?.rejectedAlternatives &&
                validationMessage && repairScope.needsFullSource(rewrite))
              const {anchors, suggested, chooseRegions} = completeCandidate || evidence || draft || pythonScope ? {anchors: undefined, suggested: undefined, chooseRegions: pendingRegions} :
                repairScope.next(rewrite, proposedAnchors, !!(canCompare && repeat && nativeScope), diagnosisKey)
              const exactEdit = !!evidence || !!anchors || !!suggested || patchCurrent
              const comparison = !!pythonScope || (canCompare && repeat && !!(anchors?.length || suggested?.length))
              const bodyComparison = comparison ? nativeScope : undefined
              const pythonInput = pythonScope && JSON.stringify({request:taskText, file:path.relative(ctx.directory,rewrite),
                signature:pythonScope.signature, currentModule:current.content!, publicReferences:repairContext.context,
                publicFailure:normalizedCheck, instruction:"A failing public assertion calls this unimplemented function. Provide up to three complete Python bodies for its existing signature. Start outer statements at column one. Include any imports or helper functions you need inside the body. Use the public requirements and observed calls. Each proposal is checked independently on a disposable copy."})
              const bodyInput = bodyComparison && JSON.stringify({request:taskText,
                sourceFile:path.relative(ctx.directory,rewrite),earlierAssertions,requiredSignature:bodyComparison.signature,publicRequirements:repairContext.documents,publicApi:nativeApi,
                publicFailure:normalizedCheck?.split("\n").slice(0,4).join("\n"),
                instruction:"Independently implement this function from the immutable requirements, declarations and helper definitions. Give up to three distinct complete function bodies enclosed in braces, with no surrounding explanation. Preserve the declared signature."})
              const anchorInput = (anchors || suggested) && {request:taskText,publicReferences:repairContext.context,
                file:path.relative(ctx.directory,rewrite),earlierAssertions,suggestedStatements:suggested,currentSource:suggested ? numbered : traced && branchExits ? checkedSourceWindow(lines,branchExits) : observedSource,latestPublicCheck:normalizedCheck,diagnosis,requiredFailure:expectedFailure,reportedSourceLine:fault,documentedCases:cases,
                lastRejected:rejectedSource || undefined,comparison:comparison ? "Supply two or three distinct candidate repairs for this same observed source. Each alternative is a complete independent set of exact before/after edits. Each must satisfy every documented example. The host tests each on a disposable copy. Include a genuinely different strategy if the preceding edit failed. Retain any guard lines copied into the before text to distinguish repeated statements. Read input data from the caller; never insert literal test fixtures into the implementation." : undefined,instruction:suggested ? "The earlier proposal restricted edits to the suggested statements. The public check remains unresolved. Copy exact, unique before strings from anywhere in the current file and correct cooperating locations together if needed." : "Select the exact existing statement that causes this observed failure. Its before text must be one of the supplied source anchors. Replace it with the smallest working change. Keep indentation and retain any needed neighboring context."}
              const localRegions = chooseRegions || (!evidence && !completeCandidate && !draft && !anchors && !suggested && !rejectedSource && (diagnosis || fault) && (hasCandidate || !attempt))
              const regionInput = localRegions ? {request:taskText,publicReferences:repairContext.context,
                file:path.relative(ctx.directory,rewrite),source:numbered,earlierAssertions,lastRejected:rejectedSource || undefined,locationChoice:chooseRegions ? "The previous restricted proposal did not complete the repair. Reconsider its diagnosis against the entire numbered file. You may select any permitted source region, including multiple cooperating locations." : undefined,requiredFailure:expectedFailure,universalValidation:validation,latestPublicCheck:normalizedCheck,diagnosis,reportedSourceLine:fault,
                instruction:(!hasCandidate ? "Implement the incomplete source at its current location. Preserve the working functions and public entry points around it. " : "") + "Address the current failures and account for last-observed assertions whose current outcomes are unknown. Do not copy adjacent statements outside your chosen region. Inspect the surrounding code for repeated side effects or missing control flow. Return one to four disjoint regions of the numbered editable source, with inclusive startLine, endLine and exact replacement sourceCode. Empty replacement deletes those lines. Preserve behavior already exercised successfully. Also satisfy the relevant original documented requirements."} : undefined
              const strongest = completeCandidate ? bestPublic.get(rewrite) : undefined
              const completeInput = completeCandidate && (nativeApi?.incomplete ? JSON.stringify({request:taskText,
                publicRequirements:repairContext.documents,publicApi:nativeApi,earlierAssertions,originalInterface:repairContext.original,
                publicFailure:freshNative ? undefined : normalizedCheck?.split("\n").slice(0,5).join("\n"),
                instruction:"Implement the originally declared C++ functions from their requirements and the supplied API definitions. Produce a complete source file containing the original includes and every original function. Keep the implementation concise."}) : JSON.stringify({request:taskText,publicReferences:repairContext.context,
                file:path.relative(ctx.directory,rewrite),originalInterface:repairContext.original,earlierAssertions,requiredFailure:expectedFailure,universalValidation:validation,currentImplementation:current.content,latestPublicCheck:normalizedCheck,
                preserve:strongest && {originalPublicCommandPassed:strongest.baselinePassed,compiledToPublicAssertion:strongest.runtime,
                  verifiedSupplemental:strongest.supplemental,remainingUnitCases:strongest.cases},
                previousProposal:rejectedSource || undefined,instruction:"The local patch attempts did not yield a working change. Return the complete corrected implementation as sourceCode. Use the original public declarations and the actual public calls. Preserve behavior that passed. Keep the implementation concise and complete; omit explanatory comments."}))
              const existingDiagnosis = rejectedSource && diagnosis ? "\nExisting diagnosis: " + JSON.stringify(diagnosis) : ""
              const freshInput = evidence && !draft && !chooseRegions && {request: taskText, file: scope.file,
                savedSource: current.content, publicReferences: repairContext.context, publicFailure: normalizedCheck, lastRejected: rejectedSource,
                instruction: completeCandidate ? "Return a fresh complete replacement of the saved source." :
                  "Return a fresh atomic set of exact edits against savedSource. Use the read-only drafts as evidence for a distinct correction."}
              const proposalInput = freshInput || (pythonInput ?? bodyInput ?? (completeInput || (draftInput ?? anchorInput ?? regionInput ?? focusedInput + existingDiagnosis)))
              const rangeGuidance = rejectedSource === rangeDeletionAdvice && typeof proposalInput === "string" && !proposalInput.includes(rangeDeletionAdvice)
                ? "\n" + rangeDeletionAdvice
                : ""
              const latestRejection = !completeCandidate && !comparison && !draft && invalidSources.latest(rewrite, current.file.sha, checkedTree)
              const feedback = latestRejection
                ? "\nA native write rejected an earlier proposal on this exact base file. Correct the reported source error.\n" + JSON.stringify(latestRejection)
                : ""
              const editSchema: JSONSchema7 = bodyComparison || pythonScope
                ? {type: "object", additionalProperties: false, required: ["bodies"], properties: {
                    bodies: {type: "array", minItems: 1, maxItems: 3, uniqueItems: true, items: {type: "string", minLength: 2, maxLength: 16000}},
                  }}
                : comparison ? alternativePatchSchema(anchors)
                : completeCandidate ? checkedProposalSchema(false)
                : draft ? syntaxRepairSchema(draft.repair.lines, draft.id)
                : localRegions ? checkedRegionsSchema(lines.length) : checkedProposalSchema(exactEdit, anchors)
              const answer = yield* handle.process({ recoveryThinking, checkedSourceResponse: true, agent: { ...agent, temperature: agent.temperature ?? 0 }, sessionID, model, user: { ...lastUser, model: selection },
                permission: KiloSessionPrompt.guardPermissions({ agent, session }), system: [...repairSystem, "You write source code for a single file. Produce only literal source lines or the requested exact source edits within the JSON schema. Preserve indentation. Every source line will be copied directly into the program. Use concise executable statements and declarations. Omit explanatory comments and copied requirements. Complete every opened scope."], tools: {},
                messages: [checkedProposalMessage(ctx.directory, proposalInput,
                  (priorRepair ? "\n" + priorRepair : "") + rangeGuidance + feedback + validationMessage +
                  (observedReturn?.tree === proposalTree && observedReturn?.file === rewrite && observedReturn.sha === current.file.sha
                    ? "\nA confined replay of the original failed assertion at " + observedReturn.caller + ":" + observedReturn.assertion +
                      " observed its compared call returning at " + path.relative(ctx.directory, rewrite) + ":" + observedReturn.line + " on source revision " + observedReturn.sha + "." : ""),
                  {tree: proposalTree, file: rewrite, sha: current.file.sha, comparison: currentKey ? comparisonsBySource.get(currentKey) : undefined, trace: traced, exits: branchExits, drafts: evidence?.message}, rejectedSources)],
                scopedEditSchema: evidence?.schema(editSchema) ?? editSchema,
              })
              if (KiloSessionPromptQueue.hasFollowup(sessionID) || handle.message.error) return "break" as const
              const parts = yield* MessageV2.parts(handle.message.id).pipe(Effect.provideService(Database.Service, database))
              const response = visibleText(parts)
              const finished = answer !== "compact" && handle.message.finish === "stop"
              const page = finished && evidence?.read(response)
              if (page === "page") {
                actionRetry = "Inspect the requested read-only draft page on the saved checkpoint."
                return "continue" as const
              }
              if (page === "invalid") {
                terminal = "repeated-failure"
                reason = "The draft page request was invalid or repeated. The saved source is unchanged."
                return "break" as const
              }
              if (pendingRegions) repairScope.next(rewrite, undefined, false, diagnosisKey)
              if (validationMessage) editValidation = undefined
              rejectedDraft = undefined
              checkedProposals.set(rewrite, attempt + 1)
              if (comparison && proof && immutableInputs && allowedTest) {
                comparisons++
                privateChecks.set(proof.tree,(privateChecks.get(proof.tree) ?? 0)+1)
                const seen = privateSources.get(proof.tree) ?? new Set<string>()
                privateSources.set(proof.tree,seen)
                const issues: string[] = []
                const previouslyRejected = (content: string) =>
                  drafts.rejects(scope, content) ? "These bytes belong to a rejected proposal on this checkpoint." :
                  invalidSources.get(rewrite, current.file!.sha, content, checkedTree) ? "The native parser already rejected these bytes on the current file." :
                  failedProposals.has(JSON.stringify([checkedTree,rewrite,content])) ? "These exact bytes previously failed the public workflow on this snapshot." : undefined
                const fragments: RejectedFragment[] = []
                const proposals = answer !== "compact" && handle.message.finish === "stop" ?
                  (pythonScope ? (yield* Effect.promise(() => pythonBodyAlternatives(current.content!,pythonScope,visibleText(parts),seen))).filter(content => !previouslyRejected(content)) :
                   bodyComparison ? (yield* Effect.promise(() => nativeBodyAlternatives(rewrite,current.content!,bodyComparison,visibleText(parts),seen))).filter(content => !previouslyRejected(content)) :
                    distinctPatches(visibleText(parts),current.content!,anchors,seen,reason => issues.push(reason),previouslyRejected,
                      (invalid, reason, index) => {
                        fragments.push(...rejectedFragments(current.content!, invalid, rewrite, "alternative " + index + " ").map(fragment => ({ ...fragment, reason })))
                      })) : []
                drafts.remember(scope, handle.message.id, "Atomic validation failed.", fragments)
                const contents = proposals.filter(source => !drafts.rejects(scope, source))
                if (issues.length) editValidation = { file: rewrite, tree: proof.tree, sha: current.file.sha, reasons: issues, rejectedAlternatives: !contents.length }
                for (const source of contents) seen.add(source)
                const relative = path.relative(ctx.directory,rewrite)
                if (contents.length && !immutableInputs[relative] && Permission.evaluate("edit",relative,agent.permission,session.permission ?? []).action==="allow") {
                  const probeKey = JSON.stringify([proof.tree, rewrite, current.file.sha])
                  const returnAssertion = !missingException && !returnProbes.has(probeKey) && /^[A-Za-z_]\w{0,63}\.py$/.test(relative)
                    ? proof.returnAssertion : undefined
                  if (returnAssertion) returnProbes.add(probeKey)
                  const token=registerCandidateCheck({session:sessionID,user:lastUser.id,root:ctx.directory,file:relative,baseHash:current.file.sha,
                    command:allowedTest,immutable:immutableInputs,contents,returnAssertion,traceMissingException:missingException && !traced && /^[A-Za-z_]\w{0,63}\.py$/.test(relative) ? true : undefined,sqliteSchema:proof.sqliteSchema,instrumentation:proof.instrumentation})
                  privateCheck={token,tree:proof.tree,file:rewrite,sha:current.file.sha,source:current.content!,contents,proof}
                  actionRetry="Evaluate the scoped source alternatives on copies before publishing a change."
                } else {
                  rejectedSources.set(checkedSourceKey(proof.tree, rewrite, current.file.sha),"The last proposed alternatives included no new applicable change. Select different source replacements.")
                  const route=yield* parentRepairRoute(lastUser.model)
                  route.fail("duplicate private candidate set at "+proof.tree)
                  actionRetry="Generate a different repair for the observed failure."
                }
                return "continue" as const
              }
              const editIssues: string[] = []
              let rangeIssue: string | undefined
              const content = completeCandidate ? checkedProposalContent(visibleText(parts),current.content!,false) : draft ? syntaxRepairContent(current.content!, draft, response, draft.repair.lines) : localRegions ? checkedRegionContent(current.content!,visibleText(parts),rewrite, reason => { rangeIssue = reason }) : checkedProposalContent(visibleText(parts), current.content!, exactEdit, reason => editIssues.push(reason))
              if (proposalTree && editIssues.length) editValidation = { file: rewrite, tree: proposalTree, sha: current.file.sha, reasons: editIssues }
              if (finished && !content && rangeIssue !== unchangedRegionsAdvice && (rangeIssue || editIssues.length))
                drafts.remember(scope, handle.message.id, rangeIssue ?? editIssues.join("\n"), rejectedFragments(current.content!, response, rewrite))
              const replayedDraft = content && drafts.rejects(scope, content)
              const previousSyntaxError = content && invalidSources.get(rewrite, current.file.sha, content, checkedTree)
              const previousFailure = (replayedDraft && "These bytes belong to a rejected proposal on this checkpoint.") || previousSyntaxError || (content && failedProposals.get(JSON.stringify([checkedTree,rewrite,content])))
              if (finished && content && !previousFailure && (!completeRecovery.pending || content !== current.content)) {
                proposedFrom = checkedTree ? {tree:checkedTree,file:rewrite,source:content} : undefined
                checkedWrite = { id: ulid(), input: { filePath: rewrite, content, expectedSourceHash: current.file.sha } }
                if (completeRecovery.pending) finalRestore = false
                completeRecovery.finish(checkedWrite.id)
                return "continue" as const
              }
              const exhaustedRecovery = completeRecovery.pending && (testAttempts >= 16 || finalRestore)
              completeRecovery.finish()
              if (currentKey && rangeIssue) {
                rejectedSources.set(currentKey, rangeIssue)
              } else if (currentKey && editIssues.length) {
                rejectedSources.set(currentKey, "The previous exact edits failed validation on this source.")
              } else if (currentKey && (!draft || previousSyntaxError)) {
                const preview = evidence ? "" : " Previous response: " + response.slice(0, 1200)
                rejectedSources.set(currentKey, (previousSyntaxError ? "The native parser already rejected exactly this source on the current file. Write a different proposal. " + previousSyntaxError + " " : previousFailure ? "The proposed source already failed this public workflow. Its actual check result was: " + previousFailure + ". Choose a different repair. " :
                  "The last response produced no applicable source change. ") +
                  "Choose a distinct applicable change to the current source." + preview)
              }
              const route = yield* parentRepairRoute(lastUser.model)
              if (exhaustedRecovery || route.fail("incomplete checked source proposal at " + checkedTree) === "stalled") {
                if (completeRecovery.request()) return "continue" as const
                terminal = "repeated-failure"
                reason = "The available models did not return a complete source proposal for the failing public check."
                return "break" as const
              }
              actionRetry = rangeIssue ?? "The proposed response was incomplete. Supply one JSON object containing the complete corrected source."
              return "continue" as const
            }
          }
          const result = yield* handle.process({
            recoveryThinking,
            recoverInvalidTool: (recovery || standaloneToolRecovery) && !spec && agent.name === "code" && selection.providerID === "ollama" && format.type === "text"
              ? ({tool, fields, input, error, guardReached}) => Effect.gen(function* () {
                if (KiloSessionPromptQueue.hasFollowup(sessionID)) return false
                rejectedThisStep = true
                unresolvedInvalidTool = error.slice(0, 1600)
                const occurrences = evidence.invalidTool(tool, fields, error, selection.modelID)
                if (guardReached && !handledGuard) {
                  if ((yield* nextInvalidToolAction(lastUser.model)) === "stalled") {
                    if (!standaloneToolRecovery && !declared.size) return false
                    exhaustedInvalidGuard = true
                  }
                  handledGuard = true
                }
                if (sovereign && (tool === "edit" || tool === "edit_lines") && tools.edit && tools.read &&
                    input && typeof input === "object" && "filePath" in input && typeof input.filePath === "string") {
                  const target = path.resolve(ctx.directory, input.filePath)
                  const relative = path.relative(ctx.directory, target)
                  if (relative && relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative) &&
                      canReadDeclaration(target) && Permission.evaluate("edit", relative, agent.permission, session.permission ?? []).action !== "deny") {
                    const direction = editSelectorGuidance(tool, input as Record<string, unknown>, observedPage(msgs, ctx.directory, target))
                    if (direction) {
                      guidance = direction
                      return true
                    }
                  }
                }
                const alternate = tool === "task" && offerParallelPlan
                  ? "If the declared isolated plan matches this task, use background_process with action verify_parallel."
                  : "Continue the unresolved task directly using an applicable tool from the available definitions."
                guidance = tool === "question" && repairSite && delegatesRepair(input, repairSite)
                  ? "The question did not execute. " + repairDirection(repairSite)
                  : (occurrences > 1 ? "Repeated invalid tool attempt. Choose a different permitted strategy. " : "") +
                  "The tool call failed input validation and did not execute. " + error.slice(0, 1600) +
                  "\nCorrect the rejected fields using the tool definition, or take a different permitted action. " + alternate
                return true
              }) : undefined,
            // kilocode_change start - keep Ask/Plan tool filtering hardened against session allows
            user: { ...lastUser, model: selection },
            agent,
            permission: KiloSessionPrompt.guardPermissions({ agent, session }),
            // kilocode_change end
            sessionID,
            parentSessionID: session.parentID,
            localQuestion: nativeDecision ? { id: nativeDecision.id, input: { questions: [{ header: "Diagnosis approval",
              question: decisionQuestion(nativeDecision.files), custom: false, options: [
                { label: APPLY_DIAGNOSIS, description: "Authorize the displayed repair and its permitted verification." },
                { label: DECLINE_DIAGNOSIS, description: "End this investigation without applying the proposed repair." },
              ] }] } } : undefined,
            localWrite,
            localMutation: local, // kilocode_change
            localParallel,
            localBuild,
            localRestore, // kilocode_change
            localEditRetry: proposedEdit ?? localEditRetry, // kilocode_change
            localGrep: fieldSearch,
            localGlob: lookup || (search ? { id: ulid(), input: search } : undefined),
            localStop: ownedStop ? { callID: ulid(), processID: ownedStop } : undefined,
            localRead: localBuild || proposedEdit ? undefined : publicRead ?? (requiresSource ? { id: ulid(), input: { filePath: retryWrite! } } : readback ? {id: ulid(), input: {filePath: readback.file}} : promisedRead ? { id: ulid(), input: { filePath: promisedRead } } : directoryCall ? { id: directoryCall, input: { filePath: ctx.directory } } : repairRead ?? reread ??
              (inspectNoChange && !declared.size ? { id: ulid(), input: { filePath: path.dirname(noChange.file) } } : undefined)), // kilocode_change
            holdEditReport: !!previousInvalidTool || (!!noChange && !noChange.verified) || !!ownedStop || !!pending || packageFailures.length > 0 || serviceFailures.length > 0 || unresolved.some(row => row.artifact === "webpage"), // kilocode_change
            system,
            messages: focusedInput ? [{ role: "user", content: [focusedInput, denialGuidance, priorRepair].filter(Boolean).join("\n") }] : [
              ...(offerParallelPlan ? [{ role: "user" as const, content: "Project context from sovereign.verify.json. These branches describe work available for a matching request:\n" + parallelScope(availablePlan) }] : []),
              ...modelMsgs,
              ...KiloSessionContinuation.context(!!input.resume && step === 1), // kilocode_change
              ...(feedback ? [{ role: "user" as const, content: feedback }] : []), // kilocode_change
              ...(isLastStep ? [{ role: "user" as const, content: MAX_STEPS_PROMPT }] : []), // kilocode_change - avoid provider-incompatible assistant prefill
            ],
            tools: requestDraft ? { write: tools.write } : draftContinuation?.tools ?? (rewrite ? { write: tools.write } : tools), // kilocode_change
            model,
            toolChoice: requestDraft || rewrite || format.type === "json_schema" ? "required" : undefined, // kilocode_change
            // kilocode_change start - provider-reported context size feeds the output-token cap
            // (see KiloLLM.capOutputTokens); summaries and trailing unfinished assistants invalidate it.
            recoveryBudgetStage: governed ? budgetStage : undefined,
            reportedContextTokens: KiloSessionOverflow.baseline({
              assistant: lastAssistant,
              finished: lastFinished,
            }),
            // kilocode_change end
          })

          // kilocode_change start - use only the host mutation receipt
          if(localParallel && availablePlan && publication?.call===localParallel.id && publication.user===lastUser.id &&
              !handle.message.error && !KiloSessionPromptQueue.hasFollowup(sessionID) && completesParallelRequest(taskText,availablePlan)){
            const checked=publication
            const parts=yield* MessageV2.parts(handle.message.id).pipe(Effect.provideService(Database.Service,database))
            const tools=parts.filter(p=>p.type==="tool")
            const p=tools[0]
            if(tools.length===1 && p.tool==="background_process" && p.callID===checked.call && p.state.status==="completed" &&
                p.state.metadata?.parallel?.publishedCheckpoint===checked.checkpoint){
              const fresh=yield* Effect.tryPromise(signal=>checked.current(signal)).pipe(Effect.result)
              if(fresh._tag==="Success" && !KiloSessionPromptQueue.hasFollowup(sessionID)){
                terminal="verified"
                candidate=checked.checkpoint
                verifiedWorkerReport=checked.report
                yield* Effect.logInfo("sovereign verified",{"session.id":sessionID,checkpoint:checked.checkpoint,source:"completed declared worker request"})
                handle.message.finish="stop"
                handle.message.time.completed=Date.now()
                yield* sessions.updateMessage(handle.message)
                return "break" as const
              }
              if(fresh._tag==="Failure"){
                terminal="checkpoint-changed"
                reason="The prior worker verification no longer describes the current authorized workspace. Fresh verification is required."
                return "break" as const
              }
            }
          }
          if (localComparison && privateCheck) {
            const offer=privateCheck
            privateCheck=undefined
            const parts=yield* MessageV2.parts(handle.message.id).pipe(Effect.provideService(Database.Service,database))
            const receipt=parts.find(p=>p.type==="tool" && p.tool==="bash" && p.callID===localComparison.id)
            if (handle.message.error || KiloSessionPromptQueue.hasFollowup(sessionID) || receipt?.type!=="tool" ||
                receipt.state.status!=="completed" || receipt.state.metadata?.candidateCheck!==offer.token ||
                !Array.isArray(receipt.state.metadata.candidateResults)) {
              terminal="check-blocked"
              reason="The scoped private verification did not complete."
              return "break" as const
            }
            const current=yield* snapshots.track({sessionID,messageID:msg.id,snapshotInitialization:"wait"})
            if (current!==offer.tree) {
              terminal="checkpoint-changed"
              reason="The workspace changed while candidate sources were being compared."
              return "break" as const
            }
            const rows=(receipt.state.metadata.candidateResults as CandidateCheckResult[]).filter(row=>
              Number.isInteger(row.index) && row.index>=0 && row.index<offer.contents.length)
            const traceLines=receipt.state.metadata.executedSourceLines
            if (rows.length && rows.every(row => row.original.exit !== 0) &&
                Array.isArray(traceLines) && traceLines.length && traceLines.length <= 256) {
              const limit = Math.min(16384, offer.source.replace(/\n$/, "").split("\n").length)
              if (traceLines.every(line => Number.isInteger(line) && line > 0 && line <= limit))
                tracedBranches.set(checkedSourceKey(offer.tree, offer.file, offer.sha), {
                  tree: offer.tree, file: offer.file, sha: offer.sha, lines: new Set(traceLines), receipt: receipt.callID,
                })
            }
            const observation = receipt.state.metadata.returnObservation
            const caller = offer.proof.returnAssertion
            if (caller && observation?.caller === caller.file && observation.line === caller.line &&
                observation.callerHash === immutableInputs?.[caller.file] && observation.originalOutputPath === caller.receipt &&
                observation.sourceHash === offer.sha && observation.file === path.relative(ctx.directory, offer.file) &&
                Number.isInteger(observation.returnLine) && observation.returnLine > 0 && observation.returnLine <= offer.source.split("\n").length)
              observedReturn = {tree: offer.tree, file: offer.file, sha: offer.sha, caller: caller.file,
                assertion: caller.line, line: observation.returnLine}
            const needsSupplement=!!(offer.proof.sqliteSchema || offer.proof.instrumentation)
            let best=rows.find(row=>row.original.exit===0 && (!needsSupplement || row.supplemental?.exit===0))
            if (!best && offer.proof.failures) best = improvedPublicCandidate(ctx.directory, immutableInputs ?? {}, rows,
              offer.proof.failures, offer.proof.locations)
            let bestSteps=offer.proof.passed
            if (!best && offer.proof.sqliteSchema) for (const row of rows) {
              if (row.original.exit!==0 || !row.supplemental) continue
              const passed=completedSqliteChecks(row.supplemental.output,offer.proof.sqliteSchema)
              if (publicRegression(bestSteps,passed)) {best=row;bestSteps=passed}
            }
            if (best?.original.exit === 0 && (!needsSupplement || best.supplemental?.exit === 0)) {
              const content=offer.contents[best.index]
              proposedFrom={tree:offer.tree,file:offer.file,source:content}
              checkedWrite = { id: ulid(), input: { filePath: offer.file, expectedSourceHash: offer.sha, content } }
              actionRetry="Request the normal write approval for a privately checked improvement, then rerun the public checks on the workspace."
              return "continue" as const
            }
            const key = checkedSourceKey(offer.tree, offer.file, offer.sha)
            if (rows.length) {
              const evidence=rows.map(row=>{
                const entry = candidateChange(ctx.directory, offer, row, receipt.callID)
                failedProposals.set(JSON.stringify([offer.tree,offer.file,offer.contents[row.index]]),entry.diagnostic)
                return JSON.stringify(entry)
              }).join("\n")
              const previous = comparisonsBySource.get(key)
              comparisonsBySource.set(key, {tree: offer.tree, file: offer.file, sha: offer.sha,
                evidence: previous ? previous.evidence + "\n" + evidence : evidence})
            }
            if (best) {
              const content = offer.contents[best.index]
              const progress = publicAssertionProgress(offer.proof.locations, best.original.unit?.locations, "candidate")
              const result = best.original.exit === 0 && best.supplemental ? best.supplemental : best.original
              const diagnostic = (progress ?? "This disposable candidate improved the checked outcomes") +
                ". Its verification still failed: " + candidateDiagnostic(ctx.directory, result)
              drafts.remember(draftScope(offer.file, offer.sha, offer.tree), receipt.id, diagnostic,
                [{label: "checked candidate " + (best.index + 1), text: content, postimage: content}])
              rejectedSources.set(key, diagnostic)
              actionRetry = "Use the checked candidate as read-only evidence for a fresh repair of the saved file."
            } else {
              const route=yield* parentRepairRoute(lastUser.model)
              route.fail("private alternatives did not improve "+offer.tree)
              actionRetry="The scoped alternatives did not improve verified public behavior. Use the recorded failures for a different repair."
            }
            return "continue" as const
          }
          if (reviewCheck && editReview && editReview.commands[0] === reviewCheck.input.command) {
            if (handle.message.error || KiloSessionPromptQueue.hasFollowup(sessionID)) return "break" as const
            const parts = yield* MessageV2.parts(handle.message.id).pipe(Effect.provideService(Database.Service, database))
            const receipt = parts.find(part => part.type === "tool" && part.tool === "bash" && part.callID === reviewCheck.id)
            const after = yield* snapshots.track({ sessionID, messageID: msg.id, snapshotInitialization: "wait" })
            const state = receipt?.type === "tool" ? receipt.state : undefined
            const command = reviewCheck.input.command
            editReview.commands.shift()
            let incomplete = false
            if (after !== editReview.tree) {
              editReview.evidence.push("The workspace changed during " + command + ". Verification of this revision is incomplete.")
              incomplete = true
            } else if (state?.status === "completed" && typeof state.metadata.exit === "number") {
              const exit = state.metadata.exit
              editReview.evidence.push(command + " exited " + exit + (exit ? ": " + candidateDiagnostic(ctx.directory, { exit, output: state.output }) : "."))
            } else {
              editReview.evidence.push(command + " did not complete: " + (state?.status === "error" ? state.error : "no completed check receipt"))
              incomplete = true
            }
            if (incomplete || !editReview.commands.length) {
              if (incomplete && editReview.commands.length) editReview.evidence.push("Checks not run: " + editReview.commands.join(", ") + ".")
              const end = Date.now()
              yield* sessions.updatePart({ type: "text", id: PartID.ascending(), sessionID, messageID: msg.id,
                text: editReview.evidence.join("\n"), time: { start: end, end } })
              if (incomplete) {
                stoppedEdit = true
                return "break" as const
              }
              // A new check result gives the model fresh evidence for a read and a distinct repair.
              if (repairKey) editAttempts.delete(repairKey)
              actionRetry = "Compare the recorded check results with the request. Correct remaining issues using a distinct permitted action or report the specific blocker."
            } else actionRetry = "Continue the requested verification."
            return "continue" as const
          }
          if (localTest && testTree && !handle.message.error && !KiloSessionPromptQueue.hasFollowup(sessionID)) {
            lastCheckEdit = testKey
            if (instrument) lastInstrumentedEdit = testKey
            if (sqlCheck) lastSchemaEdit = testKey
            const parts = yield* MessageV2.parts(handle.message.id).pipe(Effect.provideService(Database.Service, database))
            const testPart = parts.find(p => p.type === "tool" && p.tool === "bash" && p.callID === localTest.id)
            if (testPart?.type === "tool" && testPart.state.status === "completed" && typeof testPart.state.metadata.exit === "number") {
              const after = yield* snapshots.track({ sessionID, messageID: msg.id, snapshotInitialization: "wait" })
              if (!after || after !== testTree || (instrument && failedAssertion && after !== checkedTree)) {
                terminal = "checkpoint-changed"
                reason = "The workspace changed while the public check ran."
                return "break" as const
              }
              if (instrument && failedAssertion) {
                // This extra run can explain the assertion. The ordinary check owns the verdict and retry budget.
                if (testPart.state.metadata.instrumentation === "undefined-behavior" && testPart.state.metadata.exit !== 0) {
                  if (checkObservation) checkObservation = supplementalRuntimeError(ctx.directory, failedAssertion.file, checkObservation, testPart.state.output) // kilocode_change
                  checkDiagnostic = supplementalRuntimeError(ctx.directory, failedAssertion.file, failedAssertion.diagnostic, testPart.state.output)
                }
                return "continue" as const
              }
              testAttempts++
              checkedTree = after
              checkedExit = testPart.state.metadata.exit
              checkObservation = testPart.state.metadata.publicObservation // kilocode_change
              if (!instrument && !sqlCheck) {
                if (checkedExit === 0) observeAssertions = publicAssertionHistory()
                earlierAssertions = checkedExit === 0 ? undefined :
                  observeAssertions(ctx.directory, testPart.state.output, immutableInputs ?? {}, after, testPart.callID, testPart.state.metadata.unitLocations)
              }
              if (checkedExit!==0 && (instrument || sqlCheck)) supplementalProof={tree:after,sqliteSchema:sqlCheck || undefined,
                instrumentation:instrument ? "undefined-behavior" : undefined,passed:sqlCheck ? completedSqliteChecks(testPart.state.output,sqlCheck) : []}
              if (checkedExit === 0 && lastEdit) {
                checkDiagnostic = undefined
                actionRetry = "The supplied public check passed on the current files. Review the original requirements and report the result, or finish any remaining implementation requirement."
              } else {
                checkDiagnostic = (instrument ? "The unchanged public command failed under UndefinedBehaviorSanitizer. " + "\n" : sqlCheck ? "The unchanged registered unittest passed on this source. Preserve its successful cases. The documented target database version is " + sqlCheck.version + (sqlCheck.unsupportedCli ? ". The CLI takes a database file path as its argument. The version is stored inside the file in PRAGMA user_version. Preserve successful calls for the supported version while rejecting unsupported versions, including " + sqlCheck.unsupportedCli.version : "") + ". Supplemental public verification failed.\n" : "") + testPart.state.output.slice(-3600)
                const failedCases = !instrument && !sqlCheck ? publicUnitFailures(testPart.state.output) : undefined
                const locations: PublicUnitLocations | undefined = failedCases ? testPart.state.metadata.unitLocations ?? publicUnitLocations(ctx.directory,testPart.state.output,immutableInputs ?? {}) : undefined
                if (!lastEdit && testPart.state.metadata.unitLocations)
                  initialUnit = {tree: after, locations: testPart.state.metadata.unitLocations}
                if (failedCases && lastEdit) {
                  const assertion = publicEqualAssertion(ctx.directory, testPart.state.output, immutableInputs ?? {})
                  const receipt = testPart.state.metadata.outputPath
                  supplementalProof = {tree: after, passed: [], failures: failedCases, locations,
                    returnAssertion: assertion && typeof receipt === "string" ? {...assertion, receipt} : undefined}
                }
                if (failedCases) checkDiagnostic = "Failing public cases (all other executed cases passed): " + failedCases.join(", ") + "\\n" + checkDiagnostic
                actionRetry = (checkedExit === 0 ? "The starter already passed its public check. Complete the requested implementation." :
                  "The supplied public check failed. Keep its original tests intact. Use the current implementation and the public task description to repair the cause, then verify again.") +
                  "\nCommand: " + allowedTest + "\n" + checkDiagnostic
                if (lastEdit && testAttempts >= 2) {
                  const paths = latestMutation ? mutationFiles([latestMutation]) : []
                  if (paths.length === 1) {
                    const file = path.resolve(ctx.directory, paths[0])
                    const relative = path.relative(ctx.directory, file)
                    if (relative && relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative) &&
                        !immutableInputs?.[relative] && canReadDeclaration(file) &&
                        Permission.evaluate("edit", relative, agent.permission, session.permission ?? []).action === "allow") {
                      rewriteFile = file
                      const written = latestMutation?.tool === "write" && latestMutation.state.status === "completed" ? latestMutation.state.input.content : undefined
                      const sites = typeof written === "string" && immutableInputs
                        ? nativeExceptionLines(ctx.directory,file,testPart.state.output,immutableInputs,written) : undefined
                      const phase = nativePublicPhase(ctx.directory,file,testPart.state.output,immutableInputs ?? {},sites)
                      const baselinePassed = !!instrument || !!sqlCheck
                      const supplemental = sqlCheck ? completedSqliteChecks(testPart.state.output,sqlCheck) : undefined
                      if ((failedCases || phase || baselinePassed || bestPublic.get(file)?.baselinePassed) && latestMutation?.tool === "write" && latestMutation.state.status === "completed") {
                        const {content,expectedSourceHash} = latestMutation.state.input
                        const candidate = yield* Effect.promise(() => captureFile(ctx.directory, relative, false).catch(() => undefined))
                        if (candidate?.file && candidate.content && candidate.content === content && candidate.content.length <= 64000 &&
                            typeof expectedSourceHash === "string") {
                          if (sites && phase === "runtime") {
                            const scope = yield* Effect.promise(() => nativeFunctionScope(file,candidate.content!,sites).catch(() => undefined))
                            nativeFailure = {tree:after,file,source:candidate.content,sites,scope}
                            supplementalProof = {tree:after,passed:[]}
                          }
                          const last = checkedSourceLineage.get(file)
                          if (last && last !== expectedSourceHash) bestPublic.delete(file)
                          checkedSourceLineage.set(file,candidate.file.sha)
                          const prior = bestPublic.get(file)
                          if (proposedFrom?.file === file && proposedFrom.source === candidate.content && failedProposals.size < 20) {
                            const changed = yield* snapshots.diffFull(proposedFrom.tree,after)
                            if (changed.length === 1 && changed[0].file && path.resolve(ctx.worktree,changed[0].file) === file)
                              failedProposals.set(JSON.stringify([proposedFrom.tree,file,candidate.content]),checkDiagnostic.slice(-1300))
                          }
                          if (baselinePassed) {
                            const key = testPart.state.output.split("\n").findLast(line => /contract check failed|runtime error:/.test(line))?.split(". Diagnostic replay of ")[0].trim()
                            const earlier = previousContractFailure.get(file)
                            if (key && earlier && earlier.tree !== after && earlier.key === key) {
                              const change = latestMutation.state.metadata?.filediff?.patch
                              rejectedSources.set(checkedSourceKey(after, file, candidate.file.sha), "The previous source edit did not alter this public failure. Check whether the changed statement ran. " +
                                key + (typeof change === "string" ? "\nPrevious change:\n" + change.slice(-1600) : ""))
                            }
                            if (key) previousContractFailure.set(file,{tree:after,key})
                          }
                          if (prior?.cases && failedCases && prior.source !== candidate.content) {
                            const acceptedHere=prior.cases.filter(name=>!failedCases.includes(name))
                            const acceptedBefore=failedCases.filter(name=>!prior.cases!.includes(name))
                            if (acceptedHere.length && acceptedBefore.length) {
                              rejectedSources.set(checkedSourceKey(after, file, candidate.file.sha),JSON.stringify({
                                currentPassed:acceptedHere,alternatePassed:acceptedBefore,
                                changeFromCurrent:changedPublicStatements(candidate.content!,prior.source),
                                instruction:"Two real source versions passed different original cases. Compare only the changed code and use the documented input conditions to preserve both sets. Repeating either version loses an observed case."}))
                            }
                          }
                          const lostSupplement = prior?.supplemental && supplemental && publicRegression(supplemental,prior.supplemental)
                          const lostSteps = lostPublicAssertions(prior?.locations, locations)
                          const lostAssertion = advancedPublicUnit(locations,prior?.locations)
                          const cComparisons: CComparisonTrace | undefined = testPart.state.metadata.cComparisons
                          const lostComparison = regressedComparison(prior?.cComparisons, cComparisons)
                          const lost = prior && (lostSteps.length || lostComparison || lostAssertion || lostSupplement || (prior.baselinePassed && !baselinePassed) || (prior.cases && failedCases?.some(name => !prior.cases!.includes(name))) || (prior.runtime && phase === "compiler"))
                          const difference = prior && lost ? yield* snapshots.diffFull(prior.tree,after) : []
                          const isolated = difference.length === 1 && typeof difference[0].file === "string" && path.resolve(ctx.worktree,difference[0].file) === file
                          if (prior && lost && isolated && candidate.content !== prior.source) {
                            const regression = lostComparison ?? (lostSteps.length ? "Public assertions that no longer complete: " + lostSteps.join(", ") : lostAssertion ? "An original public test that previously reached an assertion now exits earlier with an error." : lostSupplement ? "Previously verified published outcomes: " + prior.supplemental?.join(", ") + ". Currently verified: " + supplemental?.join(", ") + "." : prior.baselinePassed ? "The previous source passed the full registered check and reached supplemental verification. The new implementation fails the original command." :
                              failedCases ? "Previously failing: " + prior.cases?.join(", ") + ". Currently failing: " + failedCases.join(", ") :
                              "The previous implementation reached a public runtime assertion. This change failed to compile.")
                            rejectedSources.restored(checkedSourceKey(prior.tree, file, prior.sha), prior.source, candidate.content, regression, checkDiagnostic) // kilocode_change
                            const gainedSteps = lostPublicAssertions(locations, prior.locations)
                            if (gainedSteps.length) {
                              const scope = draftScope(file, prior.sha, prior.tree)
                              drafts.remember(scope, testPart.callID, "Completed " + gainedSteps.join(", ") + ". " + regression + "\n" + checkDiagnostic.slice(-500),
                                [{label: "checked implementation", text: candidate.content, postimage: candidate.content}])
                            }
                            checkedWrite = { id: ulid(), input: { filePath: file, content: prior.source, expectedSourceHash: candidate.file.sha } }
                            actionRetry = "Restore the checked source before applying another repair. " + regression
                          } else if (!lost && (baselinePassed || phase === "runtime" || failedCases)) {
                            const progress = publicAssertionProgress(prior?.locations, locations)
                            if (progress) checkDiagnostic += "\n" + progress
                            bestPublic.set(file,{cases:failedCases,locations,cComparisons,runtime:phase === "runtime",baselinePassed,supplemental,source:candidate.content,sha:candidate.file.sha,tree:after})
                          }
                        } else bestPublic.delete(file)
                      }
                    }
                  }
                  const files = [...new Set(mutationFiles(turnTools))].slice(-3).join(", ")
                  actionRetry += "\nRecent edited implementation: " + files +
                    ". Read the current source and compare its complete public interface and behavior with the task. For a small module with broken structure or repeated failed replacements, a complete native write can preserve the interface and replace the faulty implementation in one change."
                }
                if (checkedWrite && !finalRestore) {
                  finalRestore = testAttempts >= 15
                  return "continue" as const
                }
                if (lastEdit) {
                  const route = yield* parentRepairRoute(lastUser.model)
                  const next = route.fail("public test: " + checkDiagnostic)
                  if (next === "stalled" || testAttempts >= 16 || finalRestore) {
                    if (rewriteFile && completeRecovery.request()) return "continue" as const
                    terminal = "repeated-failure"
                    reason = "The supplied public check is still failing. " + checkDiagnostic
                    return "break" as const
                  }
                }
              }
              return "continue" as const
            }
            if (instrument && failedAssertion) return "continue" as const
            terminal = "check-blocked"
            reason = "The requested check did not produce a completed native command receipt."
            return "break" as const
          }
          if (local && tools[local.tool] && !handle.message.error) {
            const parts = yield* MessageV2.parts(handle.message.id).pipe(Effect.provideService(Database.Service, database))
            const now = Date.now()
            yield* sessions.updatePart({ type: "text", id: PartID.ascending(), sessionID, messageID: handle.message.id,
              text: receipt(local, parts), time: { start: now, end: now } })
            handle.message.finish = "stop"
            handle.message.time.completed = now
            yield* sessions.updateMessage(handle.message)
            return "break" as const
          }
          // kilocode_change end
          // kilocode_change start - require a current receipt before accepting a text-only completion
          if (requiredStandalone?.user === lastUser.id && handle.message.finish === "stop" && result === "continue" &&
              !handle.message.error && !KiloSessionPromptQueue.hasFollowup(sessionID)) {
            const parts = yield* MessageV2.parts(handle.message.id).pipe(Effect.provideService(Database.Service, database))
            if (!parts.some(part => part.type === "tool")) {
              const tree = parts.findLast(part => part.type === "step-finish")?.snapshot
              const check = requiredStandalone.command
              const receipt = tree && parentCheckResult([...msgs, { info: handle.message, parts }], lastUser, ctx.directory, check, tree)
              if (!receipt || receipt.exit !== 0) {
                if (receipt && receipt.exit !== 0) {
                  const repair = pendingCheckRecovery([check], receipt)
                  const route = yield* parentRepairRoute(lastUser.model)
                  if (route.fail(repair.signature) !== "stalled") {
                    actionRetry = repair.instruction + "\n" + candidateDiagnostic(ctx.directory, receipt)
                    return "continue" as const
                  }
                  terminal = "repeated-failure"
                  reason = check + " still failed on the same revision after the available repairs."
                } else {
                  terminal = "check-blocked"
                  reason = "There is no completed public check on the current revision for " + check + "."
                }
                return "break" as const
              }
            }
          }
          // kilocode_change end
          // Debug investigates with the original tool permissions and returns to the user for diagnosis approval.
          // kilocode_change start - keep outstanding native checks attached to the turn that ends
          const workspaceTask = controlledMode === "code" && requestsWorkspaceWork(taskText)
          const review = (guidedMode || (workspaceTask && !terminal && !outcomeReviewOffered)) && !isLastStep && result === "continue"
          const nativeStop = workspaceTask && result === "stop"
          const planStop = sovereign && controlledMode === "plan" && tools.plan_exit && result === "continue" && handle.message.finish === "stop" // kilocode_change
          const reviewParts = (review || nativeStop || planStop || (workspaceTask && isLastStep && !terminal && result === "continue")) && !handle.message.error && !KiloSessionPromptQueue.hasFollowup(sessionID)
            ? yield* MessageV2.parts(handle.message.id).pipe(Effect.provideService(Database.Service, database)) : undefined
          if (planStop && reviewParts && !reviewParts.some(part => part.type === "tool")) {
            const reply = visibleText(reviewParts)
            if (awaitsModeDecision(reply)) return "break" as const
            const pending = pendingPlan(msgs, lastUser, reply, assigned)
            if (!pending) return "break" as const
            const phase = lastUser.id + ":" + pending.phase
            const retries = planRetries.get(phase) ?? new Set<string>()
            const task = authored?.length === 1 && authored[0].type === "text" ? authored[0].text : ""
            const trace = pending.phase === "inspect" && assigned && tools.write && tools.read
              ? planReadTrace(reply, task, ctx.directory, immutableInputs, canReadDeclaration, turnTools)
              : undefined
            if (!isLastStep && retries.size < 3 && !retries.has(pending.key)) {
              if (!trace?.file) retries.add(pending.key)
              planRetries.set(phase, retries)
              if (pending.phase === "draft" && tools.write) draftTurn = lastUser.id
              const cue = (received: boolean) => trace && assigned
                ? trace.cue(received) + "\n" + KiloSessionPrompt.assignedWriteExample(assigned) +
                  "\nAfter write succeeds, call native plan_exit with " + JSON.stringify({ path: assigned })
                : pending.direction
              if (trace?.file) planRead = { user: lastUser.id, after: msg.id, file: trace.file, cue }
              else actionRetry = cue(false)
              return "continue" as const
            }
            const end = Date.now()
            yield* sessions.updatePart({ type: "text", id: PartID.ascending(), sessionID, messageID: msg.id,
              text: "Planning stopped before the plan was submitted for review.", time: { start: end, end } })
            return "break" as const
          }
          const workerVerdict = reviewParts && workspaceTask
            ? pendingWorkerChecks([...msgs, {info:handle.message, parts:reviewParts}], lastUser.id, ctx.directory) : undefined
          const pendingWorker = reviewParts && pendingWorkerExit(workerVerdict, result, handle.message.finish, reviewParts)
          const failedCall = nativeStop && reviewParts?.findLast(p => p.type === "tool" && p.state.status === "error")
          if (pendingWorker?.blocked || failedCall || (pendingWorker && isLastStep)) {
            terminal = "check-blocked"
            candidate = reviewParts?.findLast(p => p.type === "step-finish")?.snapshot
            reason = failedCall && failedCall.type === "tool" && failedCall.state.status === "error"
              ? "The processor stopped. Last failed tool call: " + failedCall.tool + " (" + failedCall.callID + "). " + failedCall.state.error
              : pendingWorker?.blocked ? "A tool request was denied or cancelled." : "The configured step limit was reached."
            if (workerVerdict) reason += " Outstanding checks: " + workerVerdict.commands.join(", ")
            return "break" as const
          }
          // kilocode_change end
          if (review && reviewParts) { // kilocode_change
            const parts = reviewParts // kilocode_change
            const lastTool = parts.findLast(p => p.type === "tool")
            // kilocode_change start - retain the rejected action and its alternative across model handoffs
            if (workspaceTask && lastTool?.type === "tool" && lastTool.tool === "edit" && lastTool.state.status === "error" && lastTool.state.metadata?.staleEditReplay &&
                !parts.some(p => p.type === "tool" && p.state.status === "completed")) {
              const tree = parts.findLast(p => p.type === "step-finish")?.snapshot
              const route = yield* parentRepairRoute(lastUser.model)
              const action = route.fail(JSON.stringify(["stale edit replay", tree, lastTool.state.metadata.staleEditReplay]))
              if (action !== "stalled") {
                actionRetry = lastTool.state.error
                return "continue" as const
              }
              terminal = tree ? "repeated-failure" : "check-blocked"
              candidate = tree
              reason = ["The available model route kept submitting the rejected edit after correction guidance.",
                lastTool.state.error, checkedFailureContext(tree)].filter(Boolean).join("\n")
              return "break" as const
            }
            // kilocode_change end
            const revision = sovereign && controlledMode === "code" && !GoalState.active(sessionID) && lastTool?.type === "tool" &&
              rejectedEditRevision([...msgs, { info: handle.message, parts }], ctx.directory, lastTool)
            if (revision) {
              if (revision.accepted && lastTool?.type === "tool") editReplays.set(lastTool.id, revision.accepted)
              const attempts = (revisionAttempts.get(revision.key) ?? 0) + 1
              revisionAttempts.set(revision.key, attempts)
              if (attempts >= 3) {
                return yield* stopRevision("The same edit and revision precondition were rejected three times for " + revision.filePath +
                  " at observed revision " + revision.page.sourceHash + ". The requested change remains unverified.")
              }
              if (revision.read) revisionRead = { input: revision.read, accepted: revision.accepted }
              actionRetry = revision.read ? "Read the affected source page before preparing a distinct edit." :
                revisionGuidance(revision.filePath, revision.page, revision.accepted)
              return "continue" as const
            }
            if (allowedTest && checkedTree && checkedExit !== 0 && !workerVerdict?.blocked) {
              const changed = mutationFiles(parts)
              if (changed.length) {
                rewriteTries = 0
                rewriteFile = undefined
                unresolvedInvalidTool = undefined
                return "continue" as const
              }
              const rejected = parts.findLast(p => p.type === "tool" && ["edit", "edit_lines", "write"].includes(p.tool) &&
                p.state.status === "error" && !p.state.metadata?.permissionDecision &&
                /(?:invalid arguments|Read the intended lines|Could not find oldString|Found multiple matches|Proposed change introduces a Python syntax error|Proposed change would break (?:JavaScript|JSX|C) in|Proposed complete Python source contains only|Proposed C source ends before|Proposed write contains only)/i.test(p.state.error))
              if (rejected?.type === "tool" && rejected.state.status === "error" && typeof rejected.state.input.filePath === "string") {
                const target = path.resolve(ctx.directory, rejected.state.input.filePath)
                const relative = path.relative(ctx.directory, target)
                if (relative && !relative.startsWith(".." + path.sep) && relative !== ".." && !path.isAbsolute(relative) &&
                    !immutableInputs?.[relative] && canReadDeclaration(target) &&
                    Permission.evaluate("edit", relative, agent.permission, session.permission ?? []).action === "allow") {
                  const route = yield* parentRepairRoute(lastUser.model)
                  const local = localWrite && rejected.callID === localWrite.id && localWrite.input.filePath === target ? localWrite.input : undefined
                  const record = rejected.state.metadata?.rejectedDraft ?? (local && {
                    file: relative, baseHash: local.expectedSourceHash, text: local.content,
                  })
                  const syntax = rejectedSyntaxLine(target, rejected.state.error)
                  if (record?.file === relative && typeof record.text === "string" && /^[a-f0-9]{64}$/.test(record.baseHash)) {
                    const scope = draftScope(target, record.baseHash)
                    rejectedSources.set(checkedSourceKey(checkedTree, target, scope.baseHash), rejected.state.error.slice(0,800))
                    invalidSources.remember(target, scope.baseHash, record.text, rejected.state.error, checkedTree)
                    if (invalidSources.get(target, scope.baseHash, record.text, checkedTree)) {
                      const id = drafts.remember(scope, rejected.id, rejected.state.error, [{label: "complete source", text: record.text, postimage: record.text}])
                      const lines = record.text.split("\n").length
                      const line = syntax ?? (rejected.state.error.startsWith("Proposed C source ends before an opened block is closed.") ? lines : undefined)
                      if (id && line && line <= lines)
                        rejectedDraft = { id, scope: JSON.stringify(scope), text: record.text, line, error: rejected.state.error.slice(0, 800) }
                    }
                  }
                  const step = route.fail("rejected source edit at " + checkedTree + (syntax ? ": " + rejected.state.error.slice(0, 250) : ""))
                  rewriteTries++
                  if (step !== "stalled" && rewriteTries <= 8 && testAttempts < 16) {
                    rewriteFile = target
                    unresolvedInvalidTool = undefined
                    actionRetry = "The last source change did not execute. Use the recorded source and the public test failure for a complete correction. " +
                      rejected.state.error.slice(0, 900) + "\n" + checkDiagnostic
                    return "continue" as const
                  }
                  if (completeRecovery.request()) {
                    rewriteFile = target
                    return "continue" as const
                  }
                  terminal = "repeated-failure"
                  reason = "The source proposals for the failing public check were repeatedly rejected. " + rejected.state.error.slice(0, 900)
                  return "break" as const
                }
              }
            }
            if (allowedTest && checkedTree && !workerVerdict?.blocked && handle.message.finish === "stop" &&
                !parts.some(p => p.type === "tool") && !awaitsModeDecision(visibleText(parts))) {
              const current = yield* snapshots.track({ sessionID, messageID: msg.id, snapshotInitialization: "wait" })
              if (checkedExit === 0 && lastEdit && current === checkedTree && lastCheckEdit === testKey) {
                terminal = "verified"
                candidate = current
                verifiedWorkerReport = "The registered public check passed: " + allowedTest
                yield* Effect.logInfo("sovereign verified", { "session.id": sessionID, checkpoint: current, source: "registered public check", command: allowedTest })
                return "break" as const
              }
              if (checkedExit !== 0 && current === checkedTree && lastCheckEdit === testKey) {
                const route = yield* parentRepairRoute(lastUser.model)
                if (route.fail("unresolved public check: " + checkedTree) === "stalled") {
                  terminal = "repeated-failure"
                  reason = "The available model route left the public check unresolved. " + checkDiagnostic
                  return "break" as const
                }
                actionRetry = "The requested implementation remains incomplete at this checkpoint. The last public check failed. Inspect the public requirements and the responsible source file, then use a distinct permitted edit or write.\n" + checkDiagnostic
                return "continue" as const
              }
            }
            if (repairSite && repairReadKey && repairState?.needsInspection && !workerVerdict?.blocked &&
                !parts.some(p => p.type === "tool") && !visibleText(parts) && !retriedRepairReplies.has(repairReadKey)) {
              retriedRepairReplies.add(repairReadKey)
              actionRetry = "No source action occurred in the previous response. " + repairDirection(repairSite)
              return "continue" as const
            }
            // kilocode_change start - a trusted policy refusal redirects work without approving the declined operation
            const policyRefusal = controlledMode === "code" && codingPolicyRefusal(parts, sovereign)
            if (policyRefusal && !workerVerdict?.blocked) {
              const route = yield* parentRepairRoute(lastUser.model)
              const snapshot = sovereign && parts.findLast(part => part.type === "step-finish")?.snapshot
              const targets = new Set<string>()
              if (snapshot) {
                for (const part of parts) {
                  if (part.type !== "tool" || !["edit", "write"].includes(part.tool) || part.state.status !== "error" ||
                      part.state.metadata?.permissionDecision !== "rule-denied" || typeof part.state.input.filePath !== "string") continue
                  const file = path.relative(ctx.directory, path.resolve(ctx.directory, part.state.input.filePath.replaceAll("\\", "/")))
                  if (file && file !== ".." && !file.startsWith(".." + path.sep) && !path.isAbsolute(file)) targets.add(file)
                }
                for (const file of targets) {
                  if (!editDenials || editDenials.user !== lastUser.id || editDenials.snapshot !== snapshot)
                    editDenials = { user: lastUser.id, snapshot, targets: new Map() }
                  const count = (editDenials.targets.get(file) ?? 0) + 1
                  editDenials.targets.set(file, count)
                  if (count >= 3) {
                    terminal = "repeated-failure"
                    candidate = snapshot
                    reason = "The edit rule denied changes to " + JSON.stringify(file) + " three times at checkpoint " + snapshot + "."
                    return "break" as const
                  }
                }
              }
              const action = route.fail(targets.size ? JSON.stringify(["edit rule", snapshot, [...targets].sort()]) :
                "operator policy refused an action without verified progress")
              if (action !== "stalled") {
                if (targets.size) return "continue" as const // The checkpoint-bound notice also follows inspection and promotion.
                const inspect = ["read","glob","grep"].filter(name => tools[name])
                actionRetry = "The operator policy declined the previous request. It did not run. Leave that action denied and continue with a distinct permitted action."
                if (sovereign) actionRetry += " Consult the task and permitted project instructions for the editable implementation and exact public check."
                if (inspect.length) actionRetry += " Native inspection tools available here: " + inspect.join(", ") + "."
                if (workerVerdict?.editableFiles.length) actionRetry += " Declared editable project files: " + workerVerdict.editableFiles.join(", ") + "."
                if (workerVerdict) actionRetry += " Registered checks: " + workerVerdict.commands.join(", ") + "."
                return "continue" as const
              }
              const now = Date.now()
              yield* sessions.updatePart({type:"text",id:PartID.ascending(),sessionID,messageID:msg.id,
                text:"The available model route repeatedly proposed actions outside the operator policy. The task remains unverified.",time:{start:now,end:now}})
              handle.message.finish = "stop"
              handle.message.time.completed = now
              yield* sessions.updateMessage(handle.message)
              return "break" as const
            }
            // kilocode_change end
            const cached = workerVerdict?.cached
            if (cached && !workerVerdict.blocked && parts.some(part => part.type === "tool" && part.tool === "background_process" &&
                part.state.status === "completed" && part.state.metadata?.parallel?.reused === true)) {
              const check = tools.bash && cached.untriedCommands.find(command => projectChecks?.has(command) &&
                Permission.evaluate("bash", command, agent.permission, session.permission ?? []).action !== "deny")
              const file = tools.read && cached.unreadFiles.find(name => canReadDeclaration(path.resolve(ctx.directory, name)))
              const next = check ? "The bash tool can run this untried published check from the project root: " + JSON.stringify(check) + "." :
                file ? "Read the declared implementation file " + JSON.stringify(file) + ", which the parent has not inspected at this checkpoint." :
                "Use the available parent tools and the recorded direct diagnostics for a distinct permitted correction, or report the concrete blocker."
              if (cached.attempts >= 2) {
                const route = yield* parentRepairRoute(lastUser.model)
                if (!route.advance()) {
                  terminal = "repeated-failure"
                  reason = "The same saved worker receipt was requested again without new parent evidence. The project remains unverified. " + next
                  return "break" as const
                }
              }
              actionRetry = "The last worker call returned its saved receipt without running new checks. " + next
              return "continue" as const
            }
            if ((workerVerdict?.repeated || workerVerdict?.failedRepair) && !workerVerdict.blocked &&
                parts.some(p => p.type === "tool") && !handle.message.error) {
              const route = yield* parentRepairRoute(lastUser.model)
              const action = route.fail(workerVerdict.failedRepair ? "failed workspace repairs without a changed candidate" : "repeated worker recovery action: " + workerVerdict.repeated)
              if (action !== "stalled") {
                actionRetry = workerVerdict.failedRepair
                  ? "Recent repair attempts failed without changing the workspace. Use the existing project implementation and its public requirements for a different permitted edit. Keep every denial in force."
                  : "The same native " + workerVerdict.repeated + " action produced the same evidence repeatedly. Choose a different permitted action to address the failed checks."
                if (workerVerdict.editableFiles.length) actionRetry += " Declared editable files: " + workerVerdict.editableFiles.join(", ") + "."
                actionRetry += " Required checks: " + workerVerdict.commands.join(", ") + "."
                return "continue" as const
              }
              if (workerVerdict.failedRepair && testAllowed && !session.parentID &&
                  tools.edit && directFailure && directFeedback && availablePlan && projectChecks && projectChecks.size > 1) {
                const prior = parentOffers?.user === lastUser.id ? parentOffers : undefined
                // A different check may need its own proposal after a real repair has passed.
                // Rereads, arbitrary edits and repeated failures cannot renew an offer.
                const progressed = !prior || (!prior.checks.has(directFailure.command) && prior.tree !== directFailure.snapshot &&
                  turnTools.some(part => part.callID === prior.editID && mutationFiles([part]).length > 0) &&
                  parentCheckPassed(msgs, lastUser, ctx.directory, prior.lastCheck, directFailure.snapshot))
                const currentTools = parts.filter((p): p is MessageV2.ToolPart => p.type === "tool")
                const scope = progressed && parentRepairTarget(ctx.directory, directFailure, availablePlan, [...turnTools, ...currentTools])
                const file = scope && scope.file
                const page = file && observedPage(msgs, ctx.directory, path.resolve(ctx.directory, file))
                if (scope && file && !immutableInputs?.[file] && workerVerdict.editableFiles.includes(file) && page &&
                    canReadDeclaration(path.resolve(ctx.directory, file)) &&
                    Permission.evaluate("edit", file, agent.permission, session.permission ?? []).action !== "deny") {
                  parentOffers = {user: lastUser.id, checks: new Set([...(prior?.checks ?? []), directFailure.command]),
                    lastCheck: directFailure.command, tree: directFailure.snapshot}
                  parentRepair = { user: lastUser.id, callID: directFailure.callID, tree: directFailure.snapshot, file, sha: page.sourceHash, receipt: page.receipt, context: scope.context }
                  return "continue" as const
                }
              }
              terminal = "repeated-failure"
              reason = "Further tool attempts made no verified progress across the available model route. Outstanding checks: " +
                workerVerdict.commands.join(", ")
              handle.message.finish = "stop"
              handle.message.time.completed = Date.now()
              yield* sessions.updateMessage(handle.message)
              return "break" as const
            }
            if (nativeDecision) {
              const response = parts.find(part => part.type === "tool" && part.tool === "question" && part.callID === nativeDecision.id)
              if (response?.type === "tool" && response.state.status === "completed" && !response.state.metadata.dismissed &&
                  response.state.metadata.answers?.length === 1 && response.state.metadata.answers[0]?.length === 1 &&
                  response.state.metadata.answers[0][0] === APPLY_DIAGNOSIS) {
                approvedDebugUser = lastUser.id
                approvedDebugFiles = nativeDecision.files
                actionRetry = "The user approved the displayed repair. Apply it with the permitted editing tool, then run the registered verification."
                return "continue" as const
              }
              const end = Date.now()
              yield* sessions.updatePart({ type: "text", id: PartID.ascending(), sessionID, messageID: msg.id,
                text: "The proposed repair was not approved.", time: { start: end, end } })
              handle.message.finish = "stop"
              handle.message.time.completed = end
              yield* sessions.updateMessage(handle.message)
              return "break" as const
            }
            const failed = parts.findLast(part => part.type === "tool" && part.state.status === "error")
            if (guidedMode && failed?.type === "tool" && failed.state.status === "error") {
              // kilocode_change start - offer one correction for markup appended to the assigned Plan path
              const target = failed.state.input.filePath
              const pathError = assigned && tools.write && failed.tool === "write" &&
                failed.state.error === "Invalid workspace path" && !failed.state.metadata?.permissionDecision &&
                typeof target === "string" && target.startsWith(assigned) && /^[`{}<>]+$/.test(target.slice(assigned.length)) &&
                parts.filter(part => part.type === "tool").length === 1
              const key = pathError ? JSON.stringify([lastUser.id, "assigned-path", assigned]) :
                JSON.stringify([controlledMode, turnEvidence(msgs, lastUser.id).key, failed.tool, failed.state.input, failed.state.error])
              const attempts = (modeFailures.get(key) ?? 0) + 1
              modeFailures.set(key, attempts)
              if (attempts >= (pathError ? 2 : 3)) {
                const now = Date.now()
                handle.message.finish = "stop"
                handle.message.time.completed = now
                yield* sessions.updateMessage(handle.message)
                yield* Effect.logInfo("sovereign terminal", { "session.id": sessionID, reason: "repeated-failure", mode: controlledMode })
                yield* sessions.updatePart({ type: "text", id: PartID.ascending(), sessionID, messageID: msg.id,
                  text: pathError ? "Stopped after a repeated invalid assigned Plan path." :
                    "Stopped after the same tool action failed three times without new evidence. " + failed.state.error,
                  time: { start: now, end: now } })
                return "break" as const
              }
              if (pathError) actionRetry = "The write failed because filePath contained trailing markup. " +
                KiloSessionPrompt.assignedWriteExample(assigned)
              else if (attempts === 2)
                actionRetry = "The same action failed twice. Choose a different permitted diagnostic using the recorded evidence, or report the precise blocker."
              // kilocode_change end
            }
            if (guidedMode && debugShellDenial(parts)) {
              const allowed = [...declared].filter(command =>
                Permission.evaluate("bash", command, agent.permission, session.permission ?? []).action === "allow")
              actionRetry = (actionRetry ? actionRetry + "\n" : "") + "Project rules denied that exact shell command. Use permitted native search and read tools for inspection. " +
                "Put progress updates in assistant text." + (allowed.length ? "\nAllowed registered checks:\n" + allowed.join("\n") : "")
            } else if (handle.message.finish === "stop" || pendingWorker) { // kilocode_change
              const answer = visibleText(parts)
              const simulated = controlledMode === "code" && requestsWorkspaceWork(taskText) && simulatedTool(parts, new Set(Object.keys(tools)))
              if (simulated || pendingWorker) {
                const route = yield* parentRepairRoute(lastUser.model)
                // kilocode_change start - bind the retry and its terminal report to the current step
                const observed = directFailure && directFeedback && directFailure.snapshot === pendingWorker?.snapshot ? directFailure : undefined
                const workerRetry = pendingCheckRecovery(pendingWorker?.commands ?? [], observed, pendingWorker?.snapshot)
                const action = route.fail(pendingWorker ? workerRetry.signature : "text-only tool invocation")
                yield* Effect.logInfo("sovereign tool call recovery", { "session.id": sessionID, tool:simulated, action, model:route.model?.modelID })
                if (action !== "stalled") {
                  actionRetry = simulated ? "Your previous response described a tool call in text. It did not execute. Continue the user's task by issuing a native tool call with the required arguments, or explain a concrete blocker." :
                    workerRetry.instruction
                  if (pendingWorker) actionRetry += " Outstanding project verification: " + pendingWorker.commands.join(", ") + "."
                  return "continue" as const
                }
                terminal = pendingWorker && !pendingWorker.snapshot ? "check-blocked" : "repeated-failure"
                if (pendingWorker) candidate = pendingWorker.snapshot
                if (pendingWorker && !pendingWorker.snapshot) {
                  reason = "Recovery exhausted without a recorded workspace checkpoint. Outstanding checks: " + pendingWorker.commands.join(", ")
                } else if (pendingWorker?.cached) {
                  reason = "The available model route stopped with a saved worker receipt and outstanding project checks: " + pendingWorker.commands.join(", ")
                } else if (pendingWorker) {
                  reason = "The available model route repeatedly returned without a native action. Outstanding checks: " + pendingWorker.commands.join(", ")
                } else {
                  reason = "The model repeatedly described a tool call in text. The requested change remains unverified."
                }
                if (observed) reason += "\n" + checkedFailureContext(observed.snapshot)
                // kilocode_change end
                return "break" as const
              }
              const decision = diagnosing && !parts.some(part => part.type === "tool") &&
                pendingDiagnosis(answer, taskText, sessionID, lastUser.id, handle.message.id, msgs, ctx.directory)
              if (decision) {
                const textPart = parts.findLast(part => part.type === "text" && !part.synthetic && part.text.trim())
                if (textPart?.type === "text") {
                  const native = decision.evidenceReady && tools.question &&
                    Permission.evaluate("question", "*", agent.permission, session.permission ?? []).action === "allow"
                  if (native) {
                    const callID = ulid()
                    yield* sessions.updatePart({...textPart, metadata: {...textPart.metadata, diagnosisDecision: {...decision, transport: "native", callID}}})
                    pendingDebugQuestion = { id: callID, userID: lastUser.id, files: decision.files }
                    actionRetry = "Request the user's decision before applying the proposed repair."
                    return "continue" as const
                  }
                  const prompt = decision.evidenceReady ? "\n\n" + decisionQuestion(decision.files) : ""
                  yield* sessions.updatePart({...textPart, text: textPart.text + prompt, metadata: {...textPart.metadata, diagnosisDecision: {
                    ...decision, transport: "chat", questionHash: Hash.fast(answer + prompt) }}})
                  return "break" as const
                }
              }
              // A bracketed action trace is prose, not an executed tool. Project only
              // concrete reads named in both the user's task and that trace.
              const inspections = narratedInspections(parts, taskText)
              const unread = tools.read ? inspections.filter(file => {
                const full = path.resolve(ctx.directory, file)
                return !debugRetries.has("projected-read:" + full) &&
                  Permission.evaluate("read", path.relative(ctx.worktree, full), agent.permission, session.permission ?? []).action === "allow" &&
                  !msgs.some(message => message.info.role === "assistant" && message.info.parentID === lastUser.id &&
                    message.parts.some(part => part.type === "tool" && part.tool === "read" && part.state.status === "completed" &&
                      typeof part.state.input.filePath === "string" && path.resolve(ctx.directory, part.state.input.filePath) === full))
              }) : []
              if (unread.length) {
                projectedTurn = lastUser.id
                for (const file of unread) {
                  const full = path.resolve(ctx.directory, file)
                  debugRetries.add("projected-read:" + full)
                  pendingInspections.push(full)
                }
                actionRetry = "The described tool actions were text. Use the actual native read receipts before continuing."
                return "continue" as const
              }
              const receipt = unansweredDebugReceipt(parts, msgs, lastUser.id)
              if (receipt && !debugRetries.has(receipt.key)) {
                debugRetries.add(receipt.key)
                const allowed = !receipt.checked && tools.bash && checks?.filter(check =>
                  Permission.evaluate("bash", check.command, agent.permission, session.permission ?? []).action === "allow")
                const check = allowed && (allowed.find(check => check.name === "test") ?? allowed[0])
                actionRetry = "Your last response contained no answer or tool call after the completed native receipt: " + receipt.label +
                  ". Use its recorded result to answer the user's request. If evidence is still missing, perform a relevant diagnostic now." +
                  (check ? "\nFor requested verification, a permitted registered check is: bash " + JSON.stringify({command: check.command}) : "") +
                  (controlledMode === "plan" ? "\nContinue planning. Save the implementation-ready plan and submit it for native review, or ask one necessary planning question." :
                   diagnosing ? "\nWhen the evidence supports a diagnosis, state it and explicitly ask the user to confirm before applying a fix." :
                     "\nContinue the requested work and verify the change before reporting completion.")
                return "continue" as const
              }
              const file = guidedMode && openingDebugLookup(parts, taskText)
              if (file && !debugRetries.has("opening") && tools.glob &&
                  Permission.evaluate("glob", file, agent.permission, session.permission ?? []).action === "allow" &&
                  !msgs.some(message => message.info.role === "assistant" && message.info.parentID === lastUser.id &&
                    message.parts.some(part => part.type === "tool"))) {
                debugRetries.add("opening")
                debugLookup = file
                actionRetry = "Use the native workspace discovery receipt to carry out the requested investigation."
                return "continue" as const
              }
              const next = guidedMode && nextDebugInspection(parts, msgs, lastUser.id, ctx.directory)
              if (next && !debugRetries.has(next.key)) {
                debugRetries.add(next.key)
                if (next.file && tools.read &&
                    Permission.evaluate("read", path.relative(ctx.worktree, next.file), agent.permission, session.permission ?? []).action === "allow") {
                  debugRead = next.file
                }
                actionRetry = controlledMode === "plan" ? "Complete the announced inspection with permitted tools and continue planning." : next.direction
                return "continue" as const
              }
              const reply = visibleText(parts)
              const hasTool = parts.some(part => part.type === "tool")
              const awaitingAnswer = awaitsModeDecision(reply)
              const action = requestsWorkspaceWork(taskText)
              const state = !hasTool && !awaitingAnswer && (action || (!diagnosing && controlledMode === "debug")) &&
                turnEvidence(msgs, lastUser.id)
              const needsPlan = controlledMode === "plan" && !!state && !PlanFile.latest(msgs.filter(m =>
                m.info.role === "assistant" && m.info.parentID === lastUser.id))
              const needsDebug = controlledMode === "debug" && !!state && (diagnosing || !state.modified || state.verified === false)
              const needsCode = controlledMode === "code" && projectedTurn === lastUser.id && !!state && !state.modified &&
                !state.verified && /^\s*(?:please\s+)?(?:repair|fix|implement|create|update|modify|add|build|write)\b/i.test(taskText) &&
                !msgs.some(m => m.info.role === "assistant" && m.info.parentID === lastUser.id && m.parts.some(part =>
                  part.type === "tool" && part.tool === "bash" && part.state.status === "completed"))
              const stage = state && (needsPlan || needsDebug || needsCode || inspections.length) && !receipt && !next && !file
                ? [controlledMode, state.key, approvedDebugUser === lastUser.id].join(":") : undefined
              if (stage && !debugRetries.has(stage)) {
                debugRetries.add(stage)
                actionRetry = needsPlan
                  ? "The current planning request still needs a reviewable plan or a user decision. Inspect the relevant evidence, then save the complete plan at " +
                    (assigned ? JSON.stringify(assigned) : "the location in the Plan File reminder") + ", and call plan_exit if available. If a material decision is unresolved, ask the user directly." // kilocode_change
                  : diagnosing
                    ? "The requested investigation is still open. Use a permitted diagnostic to establish the cause, then present the evidence and ask the user to confirm before making a fix."
                    : "Carry out the requested repair with native tools, then run the permitted project checks and report the result."
                return "continue" as const
              }
              if (stage && inspections.length && !debugRetries.has("tool-choice:" + stage) &&
                  (tools.read || tools.edit || tools.write || tools.plan_exit)) {
                debugRetries.add("tool-choice:" + stage)
                actionRetry = "No new native action was recorded. Use a real available tool with all of its required arguments. " +
                  (needsPlan ? "Write the full plan to the permitted plan path and submit it for review." :
                    diagnosing ? "Inspect new diagnostic evidence, or present the diagnosis for confirmation." :
                      "Make the requested change using an exact native edit and run the registered verification.")
                return "continue" as const
              }
              if (receipt || next || stage || (file && debugRetries.has("opening"))) {
                if (sovereign && needsCode && !reply && !workerVerdict?.blocked) {
                  const route = yield* parentRepairRoute(lastUser.model)
                  if (route.advance()) {
                    actionRetry = "The previous model exhausted its follow-up attempts. Continue the requested implementation using the recorded native observations and permitted project checks."
                    return "continue" as const
                  }
                }
                const end = Date.now()
                yield* Effect.logInfo("sovereign terminal", { "session.id": sessionID, reason: "repeated-failure", mode: controlledMode })
                yield* sessions.updatePart({ type: "text", id: PartID.ascending(), sessionID, messageID: msg.id,
                  text: controlledMode === "code" ? "The model returned no visible follow-up. The requested work remains unverified." :
                    controlledMode === "plan" ? "Planning stopped before the plan was submitted for review." :
                    !diagnosing ? "The confirmed repair stopped before verified completion." :
                    receipt ? "The model returned no visible follow-up after " + receipt.label + ". A diagnosis is still pending." :
                    "The investigation stopped before a diagnosis was confirmed.", time: { start: end, end } })
              }
            }
          }

          // Permission rejection, cancellation, provider errors and compaction keep their native exits.
          // Recoverable tool failures in a governed turn share the same checkpoint-aware stop policy.
          const canRecoverTactic = governed && recovery && declared.size > 0 && result === "continue" &&
            !handle.message.error && !["content-filter", "error"].includes(handle.message.finish ?? "") &&
            !KiloSessionPromptQueue.hasFollowup(sessionID)
          const canRecoverStandaloneTool = standaloneToolRecovery && result === "continue" && !handle.message.error &&
            !["content-filter", "error"].includes(handle.message.finish ?? "") && !KiloSessionPromptQueue.hasFollowup(sessionID)
          const recoverTactic = Effect.fnUntraced(function* (detail: string, direction: string, identity = detail) {
            if (!recovery) return "break" as const
            const tree = yield* snapshots.track({ sessionID, messageID: msg.id, snapshotInitialization: "wait" })
            const count = evidence.interruption(tree, selection.modelID, detail)
            const action = recovery.fail(JSON.stringify([tree, identity]))
            if (count > 1) evidence.notice("retry", "current action", detail, direction)
            reason = detail
            if (action === "stalled") {
              terminal = "repeated-failure"
              return "break" as const
            }
            if (action === "handoff") compactionAttempts = 0
            guidance = (count > 1 ? "Repeated attempt at the same checkpoint. Do not repeat that strategy. " : "") +
              detail + "\n" + direction
            return "continue" as const
          })
          const continued = continuedThinking.get(tierTurn)
          if (continued) spentReasoning.add(continued)
          if (canRecoverTactic && recoveryThinking && agent.options.adaptiveThinking === true &&
              handle.message.finish === "length" && !handledGuard) {
            const parts = yield* MessageV2.parts(handle.message.id).pipe(Effect.provideService(Database.Service, database))
            if (Sovereign.exhaustedReasoning(parts, rejectedThisStep)) {
              // Give this tier one continuation with its reasoning and normal output
              // allowance. A second cutoff reserves the next allowance for action.
              if (continued) {
                exhaustedThinking.add(tierTurn)
                spentReasoning.add(handle.message.id)
              } else continuedThinking.set(tierTurn, handle.message.id)
              const plan = offerParallelPlan ? 'If the declared worker scopes match the task, call background_process with {"action":"verify_parallel"}. ' : ""
              const edit = tools.edit ? "For edit, supply filePath, a short exact oldString, and a small complete newString." :
                "Use the available tool definition and provide every required field."
              const next = continued ? "Return one complete native tool call now." :
                "Continue from the previous reasoning. Conclude it briefly and reserve the remaining output for one complete native tool call."
              actionRetry = "The previous reasoning reached the output limit before a tool action completed. " + next + " " + plan + edit
              if (rejectedThisStep && unresolvedInvalidTool) actionRetry += "\nRejected input: " + unresolvedInvalidTool.slice(0, 400)
              else if (failure) guidance = "Continue from the latest public check.\n" + failure.slice(-1200)
              return "continue" as const
            }
          }
          if (exhaustedInvalidGuard && (canRecoverTactic || canRecoverStandaloneTool)) {
            terminal = "repeated-failure"
            reason = "Invalid tool calls continued after the repeated-attempt warning and the offered permitted alternative. " + unresolvedInvalidTool
            return "break" as const
          }
          if (rejectedThisStep) {
            invalidFinish = handle.message.finish
            if (canRecoverTactic || canRecoverStandaloneTool) {
              if (invalidFinish === "length") guidance = [guidance, "The provider reached its output limit. Use one small, complete tool call."].filter(Boolean).join(" ")
              return "continue" as const
            }
          }
          if (canRecoverTactic && failure && !previousInvalidTool && !rejectedThisStep) {
            const parts = yield* MessageV2.parts(handle.message.id).pipe(Effect.provideService(Database.Service, database))
            const executed = parts.filter(part => part.type === "tool")
            if (executed.length && executed.every(part => part.tool === "read" && part.state.status === "completed")) {
              yield* observe({ info: handle.message, parts })
              const snapshot = parts.findLast(part => part.type === "step-finish")?.snapshot
              const paths = executed.map(part => typeof part.state.input.filePath === "string"
                ? path.relative(ctx.directory, path.resolve(ctx.directory, part.state.input.filePath)).replaceAll("\\", "/") : "")
              if (evidence.testedFailure(snapshot) && paths.every(file => file && evidence.fullyRepeatedRead(file, snapshot))) {
                const target = [...new Set(paths)].sort().join(", ")
                const detail = "The read of " + target + " added no new source lines at this checkpoint."
                const direction = "Use the source already observed for one small permitted correction, or inspect a different implementation path implicated by the public caller."
                evidence.notice("observation", target, detail, direction, snapshot)
                const next = yield* recoverTactic(detail, direction)
                // This read added no evidence. Another automatic check would count a
                // second retry for the same model action and hide its repeated signature.
                return next === "break" ? next : "retry" as const
              }
            }
          }
          if (canRecoverTactic && !previousInvalidTool && !rejectedThisStep && handle.message.finish === "length" && failure) {
            const parts = yield* MessageV2.parts(handle.message.id).pipe(Effect.provideService(Database.Service, database))
            if (!parts.some(part => part.type === "tool" && part.state.status === "completed")) {
              return yield* recoverTactic("The provider reached its output limit while a public check remained unresolved.",
                "Use one small, complete permitted tool action grounded in the current public failure.")
            }
          }
          if (previousInvalidTool && !rejectedThisStep && !handle.message.error && result !== "compact") {
            const parts = yield* MessageV2.parts(handle.message.id).pipe(Effect.provideService(Database.Service, database))
            if (parts.some(part => part.type === "tool" && part.state.status === "completed" && !unchangedPath(part))) unresolvedInvalidTool = undefined
            else if (canRecoverTactic) {
              const latestError = parts.findLast(part => part.type === "tool" && part.state.status === "error")
              const latest = latestError?.type === "tool" && latestError.state.status === "error" ? latestError.state.error : undefined
              const detail = "The rejected tool call did not execute. " + previousInvalidTool +
                (invalidFinish === "length" ? " The provider reached its output limit during that attempt." : "") +
                " No subsequent tool action made progress." + (latest ? " Latest tool error: " + latest : "")
              if (pending) retiredReplacements.add(replacementKey(pending))
              return yield* recoverTactic(detail, redirectEdit ??
                "Take a different permitted action. Search for the failing behavior, read a bounded section of its implementation" +
                (pending ? " in " + pending.path : "") + ", then use one small complete edit with a unique exact anchor or a permitted patch. Verify the change.")
            }
            else if (canRecoverStandaloneTool && (yield* nextInvalidToolAction(lastUser.model)) !== "stalled") {
              guidance = "The rejected tool call did not execute. " + previousInvalidTool +
                "\nComplete the requested action with a valid native tool call, or choose a different permitted action that makes observable progress."
              return "continue" as const
            }
            else {
              stoppedInvalidTool = true
              yield* sessions.updatePart({ type: "text", id: PartID.ascending(), sessionID, messageID: msg.id,
                text: "The rejected tool call did not execute, and no subsequent tool action completed. Task completion remains unverified.\n" + previousInvalidTool })
              return "break" as const
            }
          }
          if (canRecoverTactic && recovery) {
            const parts = yield* MessageV2.parts(handle.message.id).pipe(Effect.provideService(Database.Service, database))
            const ambiguous = parts.findLast(part => part.type === "tool" && part.tool === "edit" &&
              part.state.status === "error" && !part.state.metadata?.observedSelector && /Found multiple matches for oldString/i.test(part.state.error)) // kilocode_change
            if (ambiguous?.type === "tool" && ambiguous.state.status === "error" &&
                typeof ambiguous.state.input.filePath === "string" && typeof ambiguous.state.input.oldString === "string" &&
                !parts.some(part => part.type === "tool" && part.state.status === "completed" &&
                  Sovereign.mutationTools.has(part.tool) && !unchangedPath(part))) {
              const target = path.relative(ctx.directory, path.resolve(ctx.directory, ambiguous.state.input.filePath))
              const anchor = Hash.fast(ambiguous.state.input.oldString.replaceAll("\r\n", "\n"))
              const detail = "The edit in " + target + " was rejected because oldString matches multiple locations."
              const direction = "Use observed source lines for a different, unique anchor with surrounding context. " +
                "If necessary read a bounded section near the compiler location, or use an available permitted patch."
              yield* observe({info: handle.message, parts})
              evidence.notice("ambiguous", target, detail, direction)
              return yield* recoverTactic(detail, direction, JSON.stringify(["ambiguous-anchor", target, anchor]))
            }
            const denied = parts.filter(part => part.type === "tool" && Sovereign.mutationTools.has(part.tool) &&
              part.state.status === "error" && (part.state.metadata?.permissionDecision === "rule-denied" ||
                part.state.error.startsWith("The user has specified a rule which prevents you from using this specific tool call.")))
            const targets: string[] = []
            for (const part of denied) {
              if (part.type !== "tool" || part.state.status !== "error") continue
              if (typeof part.state.input.filePath === "string") {
                const file = path.resolve(ctx.directory, part.state.input.filePath)
                deniedTargets.add(file)
                targets.push(path.relative(ctx.directory, file))
              } else targets.push(part.state.error.slice(0, 420))
            }
            if (targets.length) {
              const detail = "The edit rule denied " + targets.toSorted().join(", ") + "."
              redirectEdit = "Leave the denied target unchanged. Consult the original requirements and latest failed check. Locate and read the responsible, permitted implementation file, make a distinct correction there, and rerun the declared checks."
              return yield* recoverTactic(detail, redirectEdit)
            }
            // A mismatch happens before edit asks permission. A declared immutable
            // target already has an authoritative decision, even at this stage.
            const pinned = parts.find(part => part.type === "tool" && part.tool === "edit" &&
              part.state.status === "error" && typeof part.state.input.filePath === "string" &&
              Object.hasOwn(immutableInputs ?? {}, path.relative(ctx.directory, path.resolve(ctx.directory,
                part.state.input.filePath)).replaceAll("\\", "/")))
            if (pinned?.type === "tool" && typeof pinned.state.input.filePath === "string") {
              const full = path.resolve(ctx.directory, pinned.state.input.filePath)
              if (!deniedTargets.has(full)) {
                deniedTargets.add(full)
                redirectEdit = "The attempted edit targeted declared immutable input " + path.relative(ctx.directory, full) +
                  ". Leave it unchanged. Read the contract and the responsible permitted implementation file, then correct the implementation and rerun the declared checks."
                guidance = redirectEdit
                return "continue" as const
              }
            }
            if (retiredReplacements.size || deniedTargets.size) {
              const failed = parts.filter(part => part.type === "tool" && part.tool === "edit" && part.state.status === "error")
              const retried = pendingEdits([{info: handle.message, parts: failed}], lastUser.id, ctx.directory).pending
                .filter(item => retiredReplacements.has(replacementKey(item)) || deniedTargets.has(item.path))
              if (retried.length) {
                return yield* recoverTactic("An unconfirmed replacement was repeated in " + retried.map(item => item.path).toSorted().join(", ") + ".",
                  redirectEdit ?? "Read a different relevant implementation section and use an independently verified anchor.")
              }
            }
            if (parts.some(part => part.type === "tool" && part.state.status === "completed" &&
                Sovereign.mutationTools.has(part.tool) && !unchangedPath(part))) redirectEdit = undefined
          }
          if (noChange && !handle.message.error && result !== "compact") {
            const parts = yield* MessageV2.parts(handle.message.id).pipe(Effect.provideService(Database.Service, database))
            const repeated = unchangedMutations([...msgs, { info: handle.message, parts }], lastUser.id)
            if (repeated && (repeated.count >= 4 || (!repeated.verified && !parts.some(part => part.type === "tool")))) {
              if (canRecoverTactic) return yield* recoverTactic("Repeated writes left " + repeated.file + " unchanged.",
                "Inspect the latest failing requirement and take a different permitted action before running the declared checks.")
              stoppedNoChange = true
              const end = Date.now()
              yield* sessions.updatePart({ type: "text", id: PartID.ascending(), sessionID, messageID: msg.id,
                text: `Repeated writes left ${repeated.file} unchanged. Further task progress was not verified.` +
                  (failure ? "\nLatest project check:\n" + failure.slice(-2000) : ""), time: { start: end, end } })
              handle.message.finish = "stop"
              handle.message.time.completed = end
              yield* sessions.updateMessage(handle.message)
              return "break" as const
            }
          }
          if (ownedStop && !handle.message.error && result !== "compact") {
            const parts = yield* MessageV2.parts(handle.message.id).pipe(Effect.provideService(Database.Service, database))
            const receipt = parts.find(part => part.type === "tool" && part.tool === "background_process"
              && part.state.input.action === "stop" && part.state.input.id === ownedStop)
            if (receipt?.type !== "tool" || receipt.state.status !== "completed" || receipt.state.metadata.portReleased !== true) {
              const detail = receipt?.type !== "tool" ? "No tracked stop receipt was recorded."
                : receipt.state.status === "error" ? receipt.state.error
                : receipt.state.status === "completed" ? receipt.state.output : "Stop did not complete."
              const end = Date.now()
              yield* sessions.updatePart({ type: "text", id: PartID.ascending(), sessionID, messageID: msg.id,
                text: "Service shutdown or port release could not be confirmed.\n" + detail, time: { start: end, end } })
              handle.message.finish = "stop"
              handle.message.time.completed = end
              yield* sessions.updateMessage(handle.message)
              return "break" as const
            }
          }
          if (serviceFailures.length && !handle.message.error && result !== "compact") {
            const parts = yield* MessageV2.parts(handle.message.id).pipe(Effect.provideService(Database.Service, database))
            const remaining = pendingServiceChanges([...msgs, { info: handle.message, parts }], lastUser.id, ctx.directory)
            if (remaining.length && (result === "stop" || !parts.some(part => part.type === "tool"))) {
              const end = Date.now()
              yield* sessions.updatePart({ type: "text", id: PartID.ascending(), sessionID, messageID: msg.id,
                text: remaining.join("\n"), time: { start: end, end } })
              handle.message.finish = "stop"
              handle.message.time.completed = end
              yield* sessions.updateMessage(handle.message)
              return "break" as const
            }
          }
          if (packageFailures.length && !handle.message.error && result !== "compact") {
            const parts = yield* MessageV2.parts(handle.message.id).pipe(Effect.provideService(Database.Service, database))
            const failures = packageCheckReceipts([...msgs, { info: handle.message, parts }], lastUser.id, ctx.directory)
            const remaining = failures.map(check => check.detail)
            if (remaining.length && (result === "stop" || packageRepairSteps >= 8 || !parts.some(part => part.type === "tool"))) {
              const eligible = failures.filter(check => check.eligible)
              if (sovereign && controlledMode === "code" && !GoalState.active(sessionID) && !isLastStep && !terminal &&
                  !KiloSessionPromptQueue.hasFollowup(sessionID) && !["content-filter", "error"].includes(handle.message.finish ?? "") &&
                  !parts.some(packagePermissionBlocked) && eligible.length) {
                const route = yield* parentRepairRoute(lastUser.model)
                if (!KiloSessionPromptQueue.hasFollowup(sessionID) && route.advance()) {
                  packageRepairSteps = 0
                  actionRetry = "These package operations ran and failed. Inspect the cause in the recorded working directory. " +
                    "Choose a distinct permitted action or report the blocker. Preserve all denied operations.\n" +
                    eligible.map(check => check.detail).join("\n")
                  return "continue" as const
                }
              }
              if (canRecoverTactic) return yield* recoverTactic("Package verification is incomplete. " + remaining.join("\n"),
                "Read the diagnostic and use a different permitted implementation change before rerunning the failed package command.")
              const end = Date.now()
              yield* sessions.updatePart({ type: "text", id: PartID.ascending(), sessionID, messageID: msg.id,
                text: "Package verification is incomplete.\n" + remaining.join("\n"), time: { start: end, end } })
              handle.message.finish = "stop"
              handle.message.time.completed = end
              yield* sessions.updateMessage(handle.message)
              return "break" as const
            }
          }

          // kilocode_change start - a successful unrelated edit cannot substantiate a rejected change
          if (pending && !handle.message.error && result !== "compact") {
            const parts = yield* MessageV2.parts(handle.message.id).pipe(Effect.provideService(Database.Service, database))
            const remaining = activeEdits([...msgs, { info: handle.message, parts }], lastUser.id)
            const outstanding = remaining.pending.find(item => item.path === pending.path && item.all === pending.all &&
              item.change.before === pending.change.before && item.change.after === pending.change.after)
            const promoted = selection.modelID !== lastUser.model.modelID || selection.providerID !== lastUser.model.providerID
            const budget = promoted ? 5 : pending.missing ? 2 : 4
            const blocked = remaining.pending.some(item => item.blocked)
            const build = checks?.find(check => check.name === "build")
            const awaitingCheck = build && remaining.pending.some(item => item.alternative &&
              parts.some(part => part.id === item.alternative!.replacementReceipt)) &&
              affectedBuild(build.command, mutationFiles(parts.filter((part): part is SessionV1.ToolPart => part.type === "tool")), ctx.directory)
            const lastTool = parts.findLast(part => part.type === "tool")
            if (remaining.pending.length && !blocked && tools.read && !KiloSessionPromptQueue.hasFollowup(sessionID) &&
                lastTool?.type === "tool" && lastTool.tool === "read" && lastTool.state.status === "error" &&
                lastTool.state.error.startsWith("File not found:") && typeof lastTool.state.input.filePath === "string") {
              const priorParts = msgs.filter(message => message.info.role === "assistant" &&
                message.info.parentID === lastUser.id).flatMap(message => message.parts)
              const observed = observedWorkspacePath([...priorParts, ...parts], lastTool.state.input.filePath, ctx.directory)
              const lookup = JSON.stringify([lastUser.id, "recover-read", observed])
              if (observed && !locationLookups.has(lookup)) {
                locationLookups.add(lookup)
                if (repairKey) editAttempts.delete(repairKey)
                pendingInspections.push(path.resolve(ctx.directory, observed))
                redirectEdit = "The last read used the wrong path. The tool history identified the workspace-relative path " +
                  JSON.stringify(observed) + ". Inspect the read receipt before deciding which change belongs there. Preserve completed edits."
                guidance = redirectEdit
                return "continue" as const
              }
            }
            if (remaining.pending.length && !awaitingCheck && (result === "stop" || blocked ||
                (outstanding && (attempts >= budget || !parts.some(part => part.type === "tool"))))) {
              const currentTools = [...turnTools, ...parts.filter((part): part is MessageV2.ToolPart => part.type === "tool")]
              const interrupted = result === "stop" && parts.some(part => part.type === "tool" && part.state.status === "error")
              const edit = testAllowed && !blocked && !interrupted ? laterEdit(currentTools, remaining.pending) : undefined
              if (edit && edit !== editReview?.edit) {
                const commands = projectChecks ?? (publicTest ? new Set([publicTest]) : undefined)
                const tree = commands?.size && (yield* snapshots.track({ sessionID, messageID: msg.id, snapshotInitialization: "wait" }))
                if (commands && tree) {
                  const observations = yield* Effect.promise(() => replacementEvidence(ctx.directory, remaining.pending, canReadDeclaration))
                  editReview = {
                    edit, tree, commands: [],
                    rejections: new Set(remaining.pending.map(item => item.failureReceipt)),
                    evidence: ["Verification of workspace " + tree + " after edit " + edit + ".", ...observations],
                  }
                  for (const command of commands) {
                    const denied = Permission.evaluate("bash", command, agent.permission, session.permission ?? []).action === "deny" ||
                      currentTools.some(part => part.tool === "bash" && part.state.input.command === command &&
                        part.state.status === "error" && (part.state.metadata?.permissionDecision || /user rejected|user dismissed|cancelled|aborted/i.test(part.state.error)))
                    if (denied) editReview.evidence.push(command + " was denied and remains unverified.")
                    else {
                      const prior = parentCheckResult([...msgs, {info: handle.message, parts}], lastUser, ctx.directory, command, tree)
                      if (prior) editReview.evidence.push(command + " exited " + prior.exit + " (receipt " + prior.callID + ").")
                      else editReview.commands.push(command)
                    }
                  }
                  if (editReview.commands.length) {
                    actionRetry = "Verify the later edit against the registered project checks."
                    return "continue" as const
                  }
                }
              }
              const mayRetry = outstanding && result !== "stop" && !blocked &&
                !session.parentID && !input.resume && !GoalState.active(sessionID) && !KiloSessionPromptQueue.hasFollowup(sessionID)
              if (mayRetry && attempts < budget && !search && !candidateRead) {
                guidance = editGuidance(remaining.pending.at(-1)!)
                return "continue" as const
              }
              if (mayRetry && attempts >= budget) {
                const route = yield* parentRepairRoute(lastUser.model)
                if (route.advance()) {
                  guidance = editGuidance(remaining.pending.at(-1)!)
                  yield* Effect.logInfo("edit recovery advanced model", { "session.id": sessionID, model: route.model?.modelID })
                  return "continue" as const
                }
              }
              if (mayRetry && governed && recovery && declared.size && outstanding) {
                const key = replacementKey(outstanding)
                retiredReplacements.add(key)
                redirectEdit = "The replacement did not match " + outstanding.path +
                  ". Preserve the rejected edit as unconfirmed. Read the relevant implementation and use a distinct exact change or permitted patch. Rerun the declared checks."
                guidance = redirectEdit
                return "continue" as const
              }
              if (canRecoverTactic && !blocked) return yield* recoverTactic(editStatus(remaining),
                "Inspect the implementation and the current check. Choose a distinct permitted action.")
              stoppedEdit = true
              const end = Date.now()
              yield* sessions.updatePart({ type: "text", id: PartID.ascending(), sessionID, messageID: msg.id,
                text: [editStatus(remaining), ...(edit === editReview?.edit ? editReview?.evidence ?? [] : [])].join("\n"), time: { start: end, end } })
              handle.message.finish = "stop"
              handle.message.time.completed = end
              yield* sessions.updateMessage(handle.message)
              return "break" as const
            }
          }
          // kilocode_change end

          // kilocode_change start - finish a verified root directory lookup or let normal search continue
          if (folder && directoryCall && !handle.message.error) {
            const parts = yield* MessageV2.parts(handle.message.id).pipe(Effect.provideService(Database.Service, database))
            const answer = directoryPath(folder, ctx.directory, parts.find(p => p.type === "tool" && p.callID === directoryCall))
            if (answer) {
              yield* Effect.uninterruptible(Effect.gen(function* () {
                const end = Date.now()
                yield* sessions.updatePart({ type: "text", id: PartID.ascending(), sessionID, messageID: msg.id,
                  text: answer, time: { start: end, end } })
                handle.message.finish = "stop"
                handle.message.time.completed = end
                yield* sessions.updateMessage(handle.message)
              }))
              return "break" as const
            }
          }
          // kilocode_change end

          if (offerParallelPlan) {
            const parts = yield* MessageV2.parts(handle.message.id).pipe(Effect.provideService(Database.Service, database))
            if (governed && recovery && !retriedNarratedPlan && handle.message.finish === "stop" &&
                !handle.message.error && !KiloSessionPromptQueue.hasFollowup(sessionID) && Sovereign.narratedParallelTool(parts)) {
              retriedNarratedPlan = true
              actionRetry = 'Your text described running the worker plan, but no tool executed. If those branches match the request, make the native background_process call with {"action":"verify_parallel"} now. Otherwise continue the user request directly.'
              return "continue" as const
            }
            parallelPlanConsumed = parts.some((part) =>
              part.type === "tool" && part.tool === "background_process" && part.state.status === "completed" &&
              part.state.input.action === "verify_parallel",
            )
          }

          // kilocode_change start - persist a lightweight marker when this assistant step had memory context
          const marker = KiloSessionPrompt.memoryPart({ sessionID, message: handle.message, cache: memoryCache })
          if (marker) yield* sessions.updatePart(marker)
          // kilocode_change end

          if (structured !== undefined) {
            handle.message.structured = structured
            handle.message.finish = handle.message.finish ?? "stop"
            yield* sessions.updateMessage(handle.message)
            return "break" as const
          }

          const finished = handle.message.finish && !["tool-calls", "unknown"].includes(handle.message.finish)
          if (finished && !handle.message.error) {
            if (handle.message.finish === "content-filter") {
              handle.message.error = new SessionV1.ContentFilterError({
                message: "The response was blocked by the provider's content filter",
              }).toObject()
              yield* sessions.updateMessage(handle.message)
              yield* events.publish(Session.Event.Error, { sessionID, error: handle.message.error })
              closeReasons.set(sessionID, "error") // kilocode_change - retain Kilo close-reason propagation
              return "break" as const
            }
            if (format.type === "json_schema") {
              handle.message.error = new MessageV2.StructuredOutputError({
                message: "Model did not produce structured output",
                retries: 0,
              }).toObject()
              yield* sessions.updateMessage(handle.message)
              return "break" as const
            }
            // kilocode_change start
            if (handle.message.finish === "error") {
              KiloSessionProcessor.providerFinishError(handle.message)
              yield* sessions.updateMessage(handle.message)
              closeReasons.set(sessionID, "error")
              return "break" as const
            }
            // kilocode_change end
          }

          // kilocode_change start
          // A generated project's build receipt cannot support a claim about its contents.
          // Keep a copy of an unsupported assessment and allow one concrete recovery action.
          if ((artifact || findings.length) && !handle.message.error && result !== "compact" && !KiloSessionPromptQueue.hasFollowup(sessionID)) {
            const parts = yield* MessageV2.parts(handle.message.id).pipe(Effect.provideService(Database.Service, database))
            const tools = parts.filter((part): part is MessageV2.ToolPart => part.type === "tool")
            if (artifact?.probe.observed(tools) || (findings.length && !unresolved.length)) artifact = undefined
            const assessment = handle.message.finish === "stop" && !tools.length
            if (canRecoverTactic && unresolved.length && handle.message.finish === "stop" && tools.length) {
              yield* observe({ info: handle.message, parts })
              const currentFindings = findingsFor([...msgs, { info: handle.message, parts }], lastUser.id)
              const remaining = currentFindings.filter(item => !item.passed)
              if (remaining.length) {
                const identity = JSON.stringify(remaining.map(item => [item.kind, item.field, item.value,
                  item.observed?.file, item.observed?.value, item.conflict?.file, item.conflict?.value]))
                return yield* recoverTactic(
                  "The requested artifact outcomes are still unverified.\n" + outcomeGuidance(currentFindings),
                  "Inspect the responsible artifact or use the known source location for one permitted correction. Recheck the requested outcome before finishing.",
                  identity,
                )
              }
            } else if ((artifact || unresolved.length) && assessment) {
              const signature = JSON.stringify([outcomeSnapshot, selection.modelID, unresolved.map(item => [
                item.kind, item.field, item.value, item.observed?.file, item.observed?.value, item.conflict?.file, item.conflict?.value,
              ])])
              const challenged = unresolved.length ? challengedOutcomes.has(signature) : artifact?.challenged
              const report = unresolved.length
                ? "These requested artifact outcomes remain unverified.\n" + outcomeGuidance(findings)
                : challenged ? "The generated project passed its declared checks. Its requested artifact properties remain unverified because no resulting file was inspected."
                : "The model's assessment did not include a receipt for the generated content."
              const drafts = parts.filter(part => part.type === "text" && !part.synthetic && part.text.trim())
              for (const draft of drafts) {
                if (draft.type !== "text") continue
                const outputPath = yield* truncate.write(draft.text)
                yield* sessions.updatePart({ ...draft, metadata: { ...draft.metadata, sovereign: { unverifiedOutcome: true, outputPath } },
                  text: report + " Full unverified assessment: " + outputPath })
              }
              if (!drafts.length) yield* sessions.updatePart({ id: PartID.ascending(), type: "text", sessionID, messageID: msg.id, text: report })
              // A shell can change generated files without a native edit receipt. Check
              // that revision before using the retry budget for its artifact assessment.
              if (!spec && recovery && !outcomeReviewOffered && unresolved.length && outcomeSnapshot && outcomeSnapshot !== candidate &&
                  turnTools.some(part => part.tool === "bash" && part.state.status === "completed")) {
                if (yield* verifyTurn(lastUser, handle.message.id)) return "continue" as const
                if (terminal) return "break" as const
              }
              if (challenged) {
                if (!unresolved.length || !canRecoverTactic) return "break" as const
                if (!recovery?.advance()) {
                  terminal = "repeated-failure"
                  reason = report
                  return "break" as const
                }
                compactionAttempts = 0
              }
              if (unresolved.length) challengedOutcomes.add(signature)
              if (artifact) artifact.challenged = true
              actionRetry = unresolved.length
                ? "A completion claim cannot settle the pending requested outcomes. Use a native tool on the responsible implementation and correct the observed mismatch."
                : "There is no recorded inspection of the generated files. Choose the file that implements the unconfirmed requirement from these changed paths: " +
                  artifact!.probe.preview + ". Call read or grep on that artifact now. If the observed value differs, make the permitted correction before reporting."
              return "continue" as const
            }
          }
          if (result === "stop") {
            if (handle.message.error) closeReasons.set(sessionID, "error")
            return "break" as const
          }
          // kilocode_change end
          if (result === "compact") {
            // kilocode_change start
            const rejection = handle.compactError?.()
            if (model.providerID === "ollama" && !handle.message.finish && rejection &&
                KiloSessionMessageOrder.latestInstructionIndex(msgs) <= 0) {
              handle.message.error = rejection
              handle.message.finish = "error"
              yield* sessions.updateMessage(handle.message)
              if (yield* recoverContext(handle.message)) return "continue" as const
              yield* events.publish(Session.Event.Error, { sessionID, error: rejection })
              closeReasons.set(sessionID, "error")
              return "break" as const
            }
            const parts = yield* MessageV2.parts(handle.message.id).pipe(
              Effect.provideService(Database.Service, database),
            )
            const tools = parts.some(
              (part) => part.type === "tool" && !part.metadata?.providerExecuted && !isOrphanedInterruptedTool(part),
            )
            if (!handle.message.finish || ["tool-calls", "unknown"].includes(handle.message.finish) || tools) {
              if (spec && failure && latestChecks.length && recovery?.model?.providerID === "ollama" && !KiloSessionPromptQueue.hasFollowup(sessionID) &&
                  candidate && candidate === (yield* snapshots.track({ sessionID, messageID: handle.message.id, snapshotInitialization: "wait" }))) {
                strategy = "edit"
                return "continue" as const
              }
              const guard = KiloSessionPrompt.guardCompactionAttempt({
                sessionID,
                attempts: compactionAttempts,
                closeReasons,
                message: handle.message,
              })
              if (guard.exhausted) {
                yield* sessions.updateMessage(handle.message)
                yield* events.publish(Session.Event.Error, { sessionID, error: guard.error })
                return "break" as const
              }
              compactionAttempts++
              yield* compaction.create({
                sessionID,
                agent: lastUser.agent,
                model: selection,
                auto: true,
                overflow: handle.message.finish ? undefined : handle.compactError?.() !== undefined,
              })
            }
            // kilocode_change end
          }
          // kilocode_change start — break out so a newer queued prompt can take over
          // instead of starting another LLM step for the now-superseded turn. The
          // current handle.process has fully drained (tokens + inline tool calls) by
          // the time we get here, so nothing is cut off. The close reason is
          // "superseded", not "interrupted": this is a deliberate queue handoff,
          // not a premature stop, so clients must not flash an interruption warning.
          if (KiloSessionPromptQueue.hasFollowup(sessionID)) {
            closeReasons.set(sessionID, "superseded")
            // kilocode_change - record which turn handed off so a goal loop that
            // owns it can continue after the queued prompt instead of pausing.
            // Only record while a goal is active, so plain sessions never
            // accumulate markers.
            const handoff = KiloSessionPromptQueue.active(sessionID)
            if (handoff && GoalState.active(sessionID)) KiloSessionPromptQueue.markSuperseded(sessionID, handoff)
            return "break" as const
          }
          // kilocode_change end
          // kilocode_change start - guard against providers that end the stream
          // without a terminal stop_reason (e.g. an Anthropic-style message_delta
          // with stop_reason: null followed immediately by message_stop). Without
          // a finishReason, the loop-exit check at the top of the next iteration
          // sees a falsy `finish` (loaded from storage via filterCompactedEffect)
          // and keeps stepping forever. Default to "unknown" and persist so the
          // regular break condition fires when there are no tool calls. Skipped
          // for the compact path so guardCompactionAttempt can still fill in
          // "error" on exhaustion. Tool-call turns already get "tool-calls" from
          // the AI SDK; even without it, !hasToolCalls keeps the break gated.
          if (result !== "compact" && !handle.message.finish) {
            handle.message.finish = "unknown"
            yield* sessions.updateMessage(handle.message)
          }
          // kilocode_change end
          return "continue" as const
        }).pipe(
          Effect.ensuring(instruction.clear(handle.message.id)),
          Effect.onInterrupt(() => finalize),
        )
        if (outcome === "checklist") break // kilocode_change
        if (outcome === "retry") continue
        if (outcome === "break") {
          if (terminal || stoppedNoChange || stoppedEdit || stoppedInvalidTool) break
          if (handle.message.error || closeReasons.get(sessionID) === "superseded") {
            if (yield* recoverContext(handle.message)) continue // kilocode_change
            break
          }
          if (yield* verifyTurn(lastUser, handle.message.id)) continue // kilocode_change
          break
        }
        // kilocode_change start - act on declared checks and isolated worker outcomes before the next model call
        if (declared.size && !handle.message.error && !KiloSessionPromptQueue.hasFollowup(sessionID)) {
          const parts = yield* MessageV2.parts(handle.message.id).pipe(Effect.provideService(Database.Service, database))
          const completed = parts.filter((part): part is SessionV1.ToolPart =>
            part.type === "tool" && part.state.status === "completed",
          )
          const workerStop = workerCheck && completed.find(part => (part.tool === "background_process" || part.tool === "bash") &&
            part.state.status === "completed" && part.state.metadata.workerVerificationStopped === true)
          if (workerStop && workerStop.state.status === "completed") {
            yield* sessions.updatePart({
              id: PartID.ascending(), sessionID, messageID: handle.message.id, type: "text", text: workerStop.state.output,
            })
            break
          }
          if (completed.some(unchangedPath)) {
            const repeated = unchangedMutations([...msgs, { info: handle.message, parts }], lastUser.id)
            if (repeated && repeated.first !== inspectedNoChange) {
              yield* verifyTurn(lastUser, handle.message.id, "stalled-write")
              if (terminal) break
            }
          }
          const delegated = recovery && completed.some(part => {
            if (part.tool !== "task" || part.state.status !== "completed") return false
            const meta = part.state.metadata
            return !meta.background && meta.parentSessionId === sessionID && Array.isArray(meta.workerEdits) &&
              meta.workerEdits.some(row => row?.outcome === "applied")
          })
          if (delegated) {
            cachedChecks.clear()
            yield* verifyTurn(lastUser, handle.message.id, "delegated-edits")
            if (terminal || workflowStalled) break
            continue
          }
          const build = checks?.find(check => check.name === "build")
          const edited = mutationFiles(completed)
          const buildAffected = !!build && affectedBuild(build.command, edited, ctx.directory)
          if (recovery && edited.length) {
            const targets = new Set(edited.map(file => path.resolve(ctx.directory, file)))
            const scopes = workerPlan?.branches.filter(branch => branch.files.some(file => targets.has(path.resolve(ctx.directory, file)))) ?? []
            const retained = evidence.workerGuidance()
            const commands = new Set(scopes.flatMap(branch => [
              workerPlan?.plans[branch.name]?.join(" "),
              !retained && branch.name === workerPlan?.integrationBranch ? workerPlan?.checks.behavior.join(" ") : undefined,
            ]))
            // Only run a command already approved for parent project verification. Branch-only
            // arguments stay with the worker. Syntax and full integration keep their own receipts.
            const behavior = checks?.find(check => check.name !== "build" && commands.has(check.command)) ??
              (!retained && (!build || buildAffected) ? checks?.find(check => check.name !== "build") : undefined)
            if (build && buildAffected) {
              yield* verifyTurn(lastUser, handle.message.id, "after-edit-build")
              if (terminal || workflowStalled) break
            }
            if (behavior && (!buildAffected || (!failure && pendingProjectCheck)) && affectedBuild(behavior.command, edited, ctx.directory)) {
              yield* verifyTurn(lastUser, handle.message.id, behavior.name === "browser" ? "after-edit-browser" : "after-edit-test")
              if (terminal || workflowStalled) break
            }
            if (buildAffected || behavior) continue
          }
          if (completed.some(part => !Sovereign.observationTools.has(part.tool))) cachedChecks.clear()
          const explicit = completed.some((part) =>
            (part.tool === "bash" && typeof part.state.input.command === "string" && declared.has(part.state.input.command.trim())) ||
            (part.tool === "background_process" &&
              (part.state.input.action === "verify_project" || part.state.input.action === "verify_parallel")),
          )
          let repeatedObservation = false
          if (recovery && completed.some((part) => Sovereign.mutationTools.has(part.tool) && !unchangedPath(part))) {
            observations.clear()
            inspectionsAfterEdit = 0
          } else if (recovery && completed.length && completed.every((part) => Sovereign.observationTools.has(part.tool))) {
            if (inspectionsAfterEdit !== undefined) inspectionsAfterEdit++
            for (const part of completed) {
              if (part.state.status !== "completed") continue
              const signature = part.tool + ":" + Hash.fast(part.state.output)
              if (observations.has(signature)) repeatedObservation = true
              if (observations.size >= 24) {
                const oldest = observations.values().next().value
                if (oldest !== undefined) observations.delete(oldest)
              }
              observations.add(signature)
            }
          }
          if (explicit || (inspectionsAfterEdit ?? 0) >= 2 ||
            (repeatedObservation && (failure || verification?.verifyUnchanged))) {
            inspectionsAfterEdit = undefined
            yield* verifyTurn(lastUser, handle.message.id)
            if (terminal) break
            if (workflowStalled) {
              yield* sessions.updatePart({
                id: PartID.ascending(), sessionID, messageID: handle.message.id, type: "text",
                text: "The project checks still fail. This turn stopped after repeated attempts left the same workspace candidate.",
              })
              break
            }
          }
        }
        // kilocode_change end
        continue
      }

      // kilocode_change start
      if ((terminal ? terminal !== "verified" : stoppedEdit || stoppedNoChange || stoppedInvalidTool || workflowStalled) &&
          !closeReasons.has(sessionID)) closeReasons.set(sessionID, "error")
      if (terminal) {
        const last = yield* lastAssistant(sessionID)
        yield* Effect.logInfo("sovereign terminal", { "session.id": sessionID, reason: terminal, checkpoint: candidate, buildable })
        yield* sessions.updatePart({ id: PartID.ascending(), sessionID, messageID: last.info.id, type: "text",
          text: terminal === "verified" ? verifiedWorkerReport ?? "All required project checks passed." :
            "Repair stopped (" + terminal + "). " + (candidate ? "Workspace checkpoint " + candidate + ". " : "") + (reason ?? failure ?? "") })
      }
      if (!terminal && outcomeReviewOffered && !failure && !KiloSessionPromptQueue.hasFollowup(sessionID)) {
        const last = yield* lastAssistant(sessionID)
        if (last.info.role === "assistant" && !last.info.error && last.info.finish === "stop" &&
            last.info.parentID === original?.info.id && !last.parts.some(part => part.type === "text" && !part.ignored && part.text.trim())) {
          yield* sessions.updatePart({ id: PartID.ascending(), sessionID, messageID: last.info.id, type: "text",
            text: "The recorded outcome review had passing checks (" + reviewedChecks.join(", ") + "). The model returned no final assessment of the requested outcomes." })
        }
      }
      // kilocode_change end
      yield* compaction.prune({ sessionID, reason: "normal" }).pipe(Effect.ignore, Effect.forkIn(scope))
      // kilocode_change - Kilo defers session titles; see kilocode/session/title.ts
      yield* KiloSessionTitle.deferred({ sessionID, scope, sessions, database, generate: title }).pipe(Effect.ignore)
      return yield* lastAssistant(sessionID)
    })

    // kilocode_change start
    const loop: (
      input: LoopInput,
      prior?: KiloSessionControl.Ticket,
    ) => Effect.Effect<MessageV2.WithParts, NotFoundError> = Effect.fn("SessionPrompt.loop")(function* (
      input: LoopInput,
      prior?: KiloSessionControl.Ticket,
    ) {
      const ticket = prior ?? (yield* control.begin(input.sessionID, true))
      if (!ticket.running()) return yield* lastAssistant(input.sessionID)
      const session = yield* sessions.get(input.sessionID)
      if (!input.resume) {
        yield* KiloSessionPrompt.recoverDanglingAssistant({ sessionID: input.sessionID, status, sessions })
        yield* KiloSessionPrompt.recoverProviderFinishError({ sessionID: input.sessionID, status, sessions })
        yield* KiloSessionPrompt.recoverFailedAssistant({ sessionID: input.sessionID, status, sessions })
      }
      if (!ticket.running()) return yield* lastAssistant(input.sessionID)
      yield* KiloSession.publishTurnOpen({ sessionID: input.sessionID })
      return yield* Effect.onExit(
        state.ensureRunning(
          input.sessionID,
          lastAssistant(input.sessionID).pipe(
            Effect.tap(() =>
              Effect.sync(() => {
                if (!closeReasons.has(input.sessionID)) closeReasons.set(input.sessionID, "interrupted")
              }),
            ),
            Effect.orDie,
          ),
          runLoop(input).pipe(Effect.orDie),
          ticket.running,
        ),
        Effect.fnUntraced(function* (exit) {
          yield* KiloSession.publishTurnClose({
            sessionID: input.sessionID,
            parentID: session.parentID,
            reason: KiloSessionPrompt.resolveCloseReason({
              sessionID: input.sessionID,
              closeReasons,
              exit,
            }),
          })
        }),
      )
    })
    // kilocode_change end

    const shell: (input: ShellInput) => Effect.Effect<SessionV1.WithParts, Session.BusyError> = Effect.fn(
      "SessionPrompt.shell",
    )(function* (input: ShellInput) {
      if (sovereign) throw new Error("Use the permission-checked workspace bash tool") // kilocode_change
      const ready = yield* Latch.make()
      return yield* state.startShell(
        input.sessionID,
        lastAssistant(input.sessionID).pipe(Effect.orDie),
        shellImpl(input, ready),
        ready,
      )
    })

    // kilocode_change start - resume command handler
    const isResumeCommand = (name: string): SessionResume.Format | undefined => {
      if (name === "resume-claude") return "claude"
      if (name === "resume-codex") return "codex"
      return undefined
    }

    const handleResume = Effect.fn("SessionPrompt.handleResume")(function* (input: {
      cmdInput: CommandInput
      format: SessionResume.Format
    }) {
      const ctx = yield* InstanceState.context
      const session = yield* sessions.get(input.cmdInput.sessionID).pipe(Effect.orDie)
      // kilocode_change start - test-only resume roots via Context.Service
      const opt = yield* Effect.serviceOption(SessionResume.ResumeRoots)
      const roots = Option.getOrUndefined(opt) ?? {}
      // kilocode_change end

      // Reject nonempty sessions
      const msgs = yield* sessions.messages({ sessionID: input.cmdInput.sessionID }).pipe(Effect.orDie)
      if (msgs.length > 0) {
        const error = new NamedError.Unknown({
          message: "Start a new Kilo session, then run the resume command again.",
        })
        yield* events.publish(Session.Event.Error, { sessionID: input.cmdInput.sessionID, error: error.toObject() })
        return yield* Effect.fail(error)
      }

      // Resolve agent
      const agentName = input.cmdInput.agent
      const agent = agentName ? yield* agents.get(agentName) : yield* agents.defaultInfo()
      if (!agent) {
        const available = (yield* agents.list()).filter((a) => !a.hidden).map((a) => a.name)
        const hint = available.length ? ` Available agents: ${available.join(", ")}` : ""
        const error = new NamedError.Unknown({ message: `Agent not found: "${agentName}".${hint}` })
        yield* events.publish(Session.Event.Error, { sessionID: input.cmdInput.sessionID, error: error.toObject() })
        return yield* Effect.fail(error)
      }
      // Resolve model
      const model = yield* Effect.gen(function* () {
        if (input.cmdInput.model) return Provider.parseModel(input.cmdInput.model)
        if (agent.model) return agent.model
        return yield* currentModel(input.cmdInput.sessionID)
      })
      yield* getModel(model.providerID, model.modelID, input.cmdInput.sessionID)

      const trimmed = input.cmdInput.arguments.trim()
      let uuid: string

      if (trimmed.length === 0) {
        // Show question picker: discover sessions of the requested format only
        const cwd = ctx.directory
        let claudeFiles: string[] = []
        if (input.format === "claude") {
          try {
            claudeFiles = SessionResume.discoverClaude({ cwd, ...roots })
          } catch (cause) {
            const code = typeof cause === "object" && cause !== null && "code" in cause ? cause.code : undefined
            if (code !== "ENOENT") {
              const error = new NamedError.Unknown({ message: "Unreadable Claude transcript directory" })
              yield* events.publish(Session.Event.Error, {
                sessionID: input.cmdInput.sessionID,
                error: error.toObject(),
              })
              return yield* Effect.fail(error)
            }
          }
        }
        const codexExit =
          input.format === "codex"
            ? yield* Effect.exit(Effect.promise(() => SessionResume.discoverCodex({ cwd, ...roots })))
            : undefined
        const codexFiles = codexExit && Exit.isSuccess(codexExit) ? codexExit.value : []

        type Entry = { id: string; format: SessionResume.Format; mtime?: number }
        const entries: Entry[] = []
        for (const f of claudeFiles) {
          const id = path.basename(f, ".jsonl")
          let mtime: number | undefined
          try {
            mtime = fs.statSync(f).mtimeMs
          } catch {
            mtime = undefined
          }
          entries.push({ id, format: "claude", mtime })
        }
        for (const f of codexFiles) {
          const base = path.basename(f, ".jsonl")
          // Derive UUID from final -<uuid> segment: rollout-YYYY-MM-DDTHH-MM-SS-<uuid>
          const raw = base.slice("rollout-".length)
          const id = raw.split("-").slice(-5).join("-")
          let mtime: number | undefined
          try {
            mtime = fs.statSync(f).mtimeMs
          } catch {
            mtime = undefined
          }
          entries.push({ id, format: "codex", mtime })
        }

        if (entries.length === 0) {
          const error = new NamedError.Unknown({
            message:
              "No session transcripts found in the current directory. Use /resume-claude <uuid> or /resume-codex <uuid> with an explicit UUID.",
          })
          yield* events.publish(Session.Event.Error, { sessionID: input.cmdInput.sessionID, error: error.toObject() })
          return yield* Effect.fail(error)
        }

        // Limit and format labels: UUID only, ISO mtime as description
        const display = entries.slice(0, 10)
        const options = display.map((e) => {
          const timeLabel = e.mtime ? new Date(e.mtime).toISOString() : "unknown time"
          return {
            label: e.id,
            description: timeLabel,
          }
        })

        const answers = yield* question.ask({
          sessionID: input.cmdInput.sessionID,
          questions: [
            {
              question: `Which recent ${input.format === "claude" ? "Claude Code" : "Codex"} session do you want to resume?`,
              header: "Resume session",
              options,
              multiple: false,
              custom: false,
            },
          ],
          blocking: true,
        })
        const pickerAnswer = answers[0]?.[0]
        if (pickerAnswer === undefined || pickerAnswer === "") {
          return yield* Effect.fail(new NamedError.Unknown({ message: "No session selected." }))
        }
        const pickerIdx = options.findIndex((o) => o.label === pickerAnswer)
        if (pickerIdx < 0 || pickerIdx >= display.length) {
          const error = new NamedError.Unknown({
            message: `Invalid selection: "${pickerAnswer}"`,
          })
          yield* events.publish(Session.Event.Error, { sessionID: input.cmdInput.sessionID, error: error.toObject() })
          return yield* Effect.fail(error)
        }
        uuid = display[pickerIdx].id
      } else {
        uuid = trimmed
      }

      // Validate UUID
      if (!SessionResume.isUUID(uuid)) {
        const error = new NamedError.Unknown({
          message: `Invalid UUID: ${uuid}`,
        })
        yield* events.publish(Session.Event.Error, { sessionID: input.cmdInput.sessionID, error: error.toObject() })
        return yield* Effect.fail(error)
      }

      // Discover and parse
      const cwd = ctx.directory
      const codexExit =
        input.format === "codex"
          ? yield* Effect.exit(Effect.promise(() => SessionResume.discoverCodex({ cwd, id: uuid, ...roots })))
          : undefined
      let file: string | undefined
      if (input.format === "claude") {
        try {
          file = SessionResume.discoverClaude({ cwd, id: uuid, ...roots })[0]
        } catch (cause) {
          if (cause instanceof SessionResume.ParseError) {
            const error = new NamedError.Unknown({ message: cause.message })
            yield* events.publish(Session.Event.Error, { sessionID: input.cmdInput.sessionID, error: error.toObject() })
            return yield* Effect.fail(error)
          }
          const code = typeof cause === "object" && cause !== null && "code" in cause ? cause.code : undefined
          if (code !== "ENOENT") {
            const error = new NamedError.Unknown({ message: `Unreadable Claude transcript: ${uuid}` })
            yield* events.publish(Session.Event.Error, { sessionID: input.cmdInput.sessionID, error: error.toObject() })
            return yield* Effect.fail(error)
          }
        }
      } else {
        file = codexExit && Exit.isSuccess(codexExit) ? codexExit.value[0] : undefined
      }

      if (!file) {
        const error = new NamedError.Unknown({
          message: `No ${input.format === "claude" ? "Claude Code" : "OpenAI Codex"} session found with UUID: ${uuid}`,
        })
        yield* events.publish(Session.Event.Error, { sessionID: input.cmdInput.sessionID, error: error.toObject() })
        return yield* Effect.fail(error)
      }

      const parseExit = yield* Effect.exit(
        Effect.tryPromise({
          try: () => SessionResume.parse(file),
          catch: (err) => {
            const msg = err instanceof Error ? err.message : String(err)
            return new NamedError.Unknown({ message: `Failed to parse session transcript: ${msg}` })
          },
        }),
      )

      if (Exit.isFailure(parseExit)) {
        const err = Cause.squash(parseExit.cause)
        if (err instanceof NamedError.Unknown) {
          yield* events.publish(Session.Event.Error, { sessionID: input.cmdInput.sessionID, error: err.toObject() })
        }
        return yield* Effect.failCause(parseExit.cause)
      }

      const transcript = parseExit.value

      // Reject transcripts without a real user
      const hasRealUser = transcript.steps.some(
        (s) => s.role === "user" && s.parts.some((p) => p.type === "text" && p.text.trim().length > 0),
      )
      if (!hasRealUser) {
        const error = new NamedError.Unknown({
          message: "The transcript contains no user messages. Nothing was imported.",
        })
        yield* events.publish(Session.Event.Error, { sessionID: input.cmdInput.sessionID, error: error.toObject() })
        return yield* Effect.fail(error)
      }

      // kilocode_change start - delegate map + write to the shared import path
      // Map + write the transcript through the shared import path so the slash
      // command and the HTTP endpoint stay in lockstep. Surface structural
      // failures (assistant-first, empty result) as session error events.
      const writeExit = yield* Effect.exit(
        SessionResumeImport.write({
          sessionID: input.cmdInput.sessionID,
          transcript,
          agent: agent.name,
          providerID: model.providerID,
          modelID: model.modelID,
          directory: ctx.directory,
          worktree: ctx.worktree,
        }).pipe(Effect.provideService(Session.Service, sessions)),
      )
      if (Exit.isFailure(writeExit)) {
        const err = Cause.squash(writeExit.cause)
        if (err instanceof NamedError.Unknown) {
          yield* events.publish(Session.Event.Error, { sessionID: input.cmdInput.sessionID, error: err.toObject() })
        }
        return yield* Effect.failCause(writeExit.cause)
      }
      const last = writeExit.value.last
      // kilocode_change end

      yield* events.publish(Command.Event.Executed, {
        name: input.cmdInput.command,
        sessionID: input.cmdInput.sessionID,
        arguments: input.cmdInput.arguments,
        messageID: last.info.id,
      })

      return last
    })
    // kilocode_change end

    const command = Effect.fn("SessionPrompt.command")(function* (input: CommandInput) {
      if (input.command === "goal") return yield* goals.command(input) // kilocode_change
      const ticket = yield* control.begin(input.sessionID, false) // kilocode_change
      yield* Effect.logInfo("command", {
        "session.id": input.sessionID,
        command: input.command,
        agent: input.agent,
      })
      const cmd = yield* commands.get(input.command)
      if (!cmd) {
        const available = (yield* commands.list()).map((c) => c.name)
        available.push(...BUILTIN_COMMANDS) // kilocode_change - surface built-in session commands in error hint
        available.sort() // kilocode_change - alphabetical for stable, easy-to-scan output
        const hint = available.length ? ` Available commands: ${available.join(", ")}` : ""
        const error = new NamedError.Unknown({ message: `Command not found: "${input.command}".${hint}` })
        // kilocode_change start
        yield* events.publish(
          Session.Event.Error,
          { sessionID: input.sessionID, error: error.toObject() },
          { metadata: { phase: "admission" } },
        )
        // kilocode_change end
        throw error
      }
      // kilocode_change start
      if (!ticket.current()) return yield* Effect.interrupt
      yield* goals.pause(input.sessionID)
      // kilocode_change end
      const agentName = cmd.agent ?? input.agent
      // kilocode_change start - resume commands import external transcripts
      const fmt = isResumeCommand(input.command)
      if (fmt) {
        return yield* handleResume({ cmdInput: input, format: fmt })
      }
      // kilocode_change end
      const raw = input.arguments.match(argsRegex) ?? []
      const args = raw.map((arg) => arg.replace(quoteTrimRegex, ""))
      const templateCommand = yield* Effect.promise(async () => cmd.template)

      const placeholders = templateCommand.match(placeholderRegex) ?? []
      let last = 0
      for (const item of placeholders) {
        const value = Number(item.slice(1))
        if (value > last) last = value
      }

      const withArgs = templateCommand.replaceAll(placeholderRegex, (_, index) => {
        const position = Number(index)
        const argIndex = position - 1
        if (argIndex >= args.length) return ""
        if (position === last) return args.slice(argIndex).join(" ")
        return args[argIndex]
      })
      const usesArgumentsPlaceholder = templateCommand.includes("$ARGUMENTS")
      let template = withArgs.replaceAll("$ARGUMENTS", input.arguments)

      if (placeholders.length === 0 && !usesArgumentsPlaceholder && input.arguments.trim()) {
        template = template + "\n\n" + input.arguments
      }

      const shellMatches = cmd.source === "mcp" ? [] : ConfigMarkdown.shell(template) // kilocode_change - MCP prompt text is not a local shell template
      // kilocode_change start - skill templates run !`cmd`` only when trusted and the kill-switch is off,
      // mirroring the skill tool's gate (the slash-command path is user-initiated, so it is not prompted).
      if (sovereign && shellMatches.length) throw new Error("Shell templates lack a session filesystem grant")
      const skillTemplate = cmd.source === "skill"
      const skillShellBlocked = skillTemplate && (cmd.trusted !== true || flags.disableSkillShell)
      if (shellMatches.length > 0 && skillShellBlocked) {
        const note = cmd.trusted !== true ? SKILL_SHELL_UNTRUSTED : SKILL_SHELL_DISABLED
        template = template.replace(bashRegex, () => note)
      } else if (shellMatches.length > 0) {
        // kilocode_change end
        const cfg = yield* config.get()
        const sh = Shell.preferred(cfg.shell)
        // kilocode_change start
        const results = yield* CommandTimeout.texts(
          shellMatches.map(([, cmd]) => cmd),
          sh,
        ).pipe(Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner))
        // kilocode_change end
        let index = 0
        template = template.replace(bashRegex, () => results[index++])
      }
      template = template.trim()

      const taskModel = yield* Effect.gen(function* () {
        if (cmd.model) return Provider.parseModel(cmd.model)
        if (cmd.agent) {
          const cmdAgent = yield* agents.get(cmd.agent)
          if (cmdAgent?.model) return cmdAgent.model
        }
        if (input.model) return Provider.parseModel(input.model)
        return yield* currentModel(input.sessionID)
      })

      const task = yield* getModel(taskModel.providerID, taskModel.modelID, input.sessionID) // kilocode_change

      const agent = agentName ? yield* agents.get(agentName) : yield* agents.defaultInfo()
      if (!agent) {
        const available = (yield* agents.list()).filter((a) => !a.hidden).map((a) => a.name)
        const hint = available.length ? ` Available agents: ${available.join(", ")}` : ""
        const error = new NamedError.Unknown({ message: `Agent not found: "${agentName}".${hint}` })
        yield* events.publish(Session.Event.Error, { sessionID: input.sessionID, error: error.toObject() })
        throw error
      }
      // kilocode_change start
      const variant = KiloWorkflowVariant.resolve({
        command: cmd,
        agent,
        model: taskModel,
        selected: task,
        input: input.variant,
      })
      // kilocode_change end

      const templateParts = yield* resolvePromptParts(template)
      // kilocode_change start - mark review commands for completion telemetry and label the expanded template for clients
      KiloSessionProcessor.markReviewTelemetry(templateParts, input.command)
      KiloSessionProcessor.markCommand(templateParts, input.command, input.arguments)
      // kilocode_change end
      const inputFiles = new Set(
        input.parts?.filter((part) => new URL(part.url).protocol === "file:").map((part) => fileURLToPath(part.url)),
      )
      const uniqueTemplateParts = templateParts.filter(
        (part) => part.type !== "file" || !inputFiles.has(fileURLToPath(part.url)),
      )
      const isSubtask = (agent.mode === "subagent" && cmd.subtask !== false) || cmd.subtask === true
      const parts = isSubtask
        ? [
            {
              type: "subtask" as const,
              agent: agent.name,
              description: cmd.description ?? "",
              command: input.command,
              model: { providerID: taskModel.providerID, modelID: taskModel.modelID },
              variant, // kilocode_change
              prompt: templateParts.find((y) => y.type === "text")?.text ?? "",
            },
          ]
        : [...uniqueTemplateParts, ...(input.parts ?? [])]

      const userAgent = isSubtask ? (input.agent ?? (yield* agents.defaultInfo()).name) : agent.name
      const userModel = isSubtask
        ? input.model
          ? Provider.parseModel(input.model)
          : yield* currentModel(input.sessionID)
        : taskModel

      yield* plugin.trigger(
        "command.execute.before",
        { command: input.command, sessionID: input.sessionID, arguments: input.arguments },
        { parts },
      )

      const result = yield* prompt(
        {
          sessionID: input.sessionID,
          messageID: input.messageID,
          model: userModel,
          agent: userAgent,
          parts,
          variant: isSubtask ? input.variant : variant, // kilocode_change
          snapshotInitialization: input.snapshotInitialization, // kilocode_change
        },
        yield* control.begin(input.sessionID, true, ticket),
      ) // kilocode_change
      yield* events.publish(Command.Event.Executed, {
        name: input.command,
        sessionID: input.sessionID,
        arguments: input.arguments,
        messageID: result.info.id,
      })
      return result
    })

    return Service.of({
      cancel,
      paused: (id) => control.paused(id), // kilocode_change - wakeup resume reads it before forking a turn
      prompt,
      loop: (input) => loop(input).pipe(Effect.orDie),
      shell,
      command,
      resolvePromptParts,
    })
  }),
)

export const defaultLayer: Layer.Layer<Service> = Layer.suspend(() => AppNodeBuilder.build(node)) // kilocode_change - build from the LayerNode graph

const ModelRef = Schema.Struct({
  providerID: ProviderV2.ID,
  modelID: ModelV2.ID,
})

export const PromptInput = Schema.Struct({
  sessionID: SessionID,
  messageID: Schema.optional(MessageID),
  model: Schema.optional(ModelRef),
  agent: Schema.optional(Schema.String),
  noReply: Schema.optional(Schema.Boolean),
  tools: Schema.optional(Schema.Record(Schema.String, Schema.Boolean)).annotate({
    description:
      "@deprecated tools and permissions have been merged, you can set permissions on the session itself now",
  }),
  format: Schema.optional(SessionV1.Format),
  system: Schema.optional(Schema.String),
  variant: Schema.optional(Schema.String),
  // kilocode_change start - managed product slow-snapshot policy
  snapshotInitialization: Schema.optional(Schema.Literal("wait")).annotate({
    description: "Wait silently if snapshot initialization is slow instead of asking the user.",
  }),
  // kilocode_change end
  // kilocode_change start - reuse shared editor context schema
  editorContext: Schema.optional(MessageV2.EditorContext),
  // kilocode_change end
  parts: Schema.Array(
    Schema.Union([
      SessionV1.TextPartInput,
      SessionV1.FilePartInput,
      SessionV1.AgentPartInput,
      SessionV1.SubtaskPartInput,
    ]).annotate({ discriminator: "type" }),
  ),
}).pipe(withStatics((s) => ({ zod: zod(s) })))
// kilocode_change start - retain precise prompt input types for Kilo callers
// `z.discriminatedUnion` erases the discriminated members' shapes back to
// `{}` when walked from the generic `z.ZodType` input. Restore the precise
// `parts` type from the exported Schema input types so callers see a proper
// tagged union.
type PartInputUnion =
  | MessageV2.TextPartInput
  | MessageV2.FilePartInput
  | MessageV2.AgentPartInput
  | MessageV2.SubtaskPartInput
export type PromptInput = Omit<Schema.Schema.Type<typeof PromptInput>, "parts" | "editorContext"> & {
  parts: PartInputUnion[]
  editorContext?: MessageV2.EditorContext
}
// kilocode_change end

export class LoopInput extends Schema.Class<LoopInput>("SessionPrompt.LoopInput")({
  sessionID: SessionID,
  resume: Schema.optional(MessageID), // kilocode_change
  snapshotInitialization: Schema.optional(Schema.Literal("wait")), // kilocode_change
}) {
  static readonly zod = zod(this)
}

export const ShellInput = Schema.Struct({
  sessionID: SessionID,
  messageID: Schema.optional(MessageID),
  agent: Schema.String,
  model: Schema.optional(ModelRef),
  command: Schema.String,
})
export type ShellInput = Schema.Schema.Type<typeof ShellInput>

export const CommandInput = Schema.Struct({
  messageID: Schema.optional(MessageID),
  sessionID: SessionID,
  agent: Schema.optional(Schema.String),
  model: Schema.optional(Schema.String),
  arguments: Schema.String,
  command: Schema.String,
  variant: Schema.optional(Schema.String),
  // kilocode_change start - managed product slow-snapshot policy
  snapshotInitialization: Schema.optional(Schema.Literal("wait")).annotate({
    description: "Wait silently if snapshot initialization is slow instead of asking the user.",
  }),
  // kilocode_change end
  // Inlined (no identifier annotation) to keep the original SDK output — the
  // PromptInput call site below references FilePartInput by ref via the
  // Schema export in message-v2.ts.
  parts: Schema.optional(
    Schema.Array(
      Schema.Union([
        Schema.Struct({
          id: Schema.optional(PartID),
          type: Schema.Literal("file"),
          mime: Schema.String,
          filename: Schema.optional(Schema.String),
          url: Schema.String,
          source: Schema.optional(SessionV1.FilePartSource),
        }),
      ]).annotate({ discriminator: "type" }),
    ),
  ),
})
export type CommandInput = Schema.Schema.Type<typeof CommandInput>

/** @internal Exported for testing */
export function createStructuredOutputTool(input: {
  schema: Record<string, any>
  onSuccess: (output: unknown) => void
}): AITool {
  // Remove $schema property if present (not needed for tool input)
  const { $schema: _, ...toolSchema } = input.schema

  return tool({
    description: STRUCTURED_OUTPUT_DESCRIPTION,
    inputSchema: jsonSchema(toolSchema as JSONSchema7),
    async execute(args) {
      // AI SDK validates args against inputSchema before calling execute()
      input.onSuccess(args)
      return {
        output: "Structured output captured successfully.",
        title: "Structured Output",
        metadata: { valid: true },
      }
    },
    toModelOutput({ output }) {
      return {
        type: "text",
        value: output.output,
      }
    },
  })
}
const bashRegex = /!`([^`]+)`/g
// Match [Image N] as single token, quoted strings, or non-space sequences
const argsRegex = /(?:\[Image\s+\d+\]|"[^"]*"|'[^']*'|[^\s"']+)/gi
const placeholderRegex = /\$(\d+)/g
const quoteTrimRegex = /^["']|["']$/g

const repositoryCacheNode = RepositoryCache.node // kilocode_change

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [
    SessionStatus.node,
    Session.node,
    Agent.node,
    Provider.node,
    SessionProcessor.node,
    Snapshot.node, // kilocode_change
    SessionCompaction.node,
    Plugin.node,
    Command.node,
    Config.node,
    Permission.node,
    FSUtil.node,
    MCP.node,
    LSP.node,
    ToolRegistry.node,
    Truncate.node,
    Image.node,
    CrossSpawnSpawner.node,
    Instruction.node,
    SessionRunState.node,
    SessionDrain.node, // kilocode_change
    SessionRevert.node,
    SessionSummary.node,
    SystemPrompt.node,
    LLM.node,
    EventV2Bridge.node,
    RuntimeFlags.node,
    Database.node,
    Question.node, // kilocode_change
    repositoryCacheNode, // kilocode_change
  ],
})

export * as SessionPrompt from "./prompt"
