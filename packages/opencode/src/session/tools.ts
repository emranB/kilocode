import { InstanceState } from "@/effect/instance-state" // kilocode_change
import { createHash } from "node:crypto" // kilocode_change
import path from "node:path" // kilocode_change
import type { Question } from "@/question" // kilocode_change
import type { Intent } from "@/kilocode/sovereign/filesystem" // kilocode_change
import { sovereign, choose, checkScopedMutation } from "@/kilocode/sovereign/authorization" // kilocode_change
import type { Check } from "@/kilocode/sovereign/evidence"
import * as Checklist from "@/kilocode/sovereign/checklist" // kilocode_change
import { planSequence } from "@/kilocode/sovereign/plan" // kilocode_change
import { dispatchEdit } from "@/kilocode/sovereign/stale-edit" // kilocode_change
import { workerCheckScope, type workerVerification } from "@/kilocode/sovereign/worker-verification"
import { Agent } from "@/agent/agent"
import { isBuiltin } from "@/kilocode/sandbox/network" // kilocode_change
import { RunShell } from "@/kilocode/session/shell-receipts" // kilocode_change
import { KiloSessionPrompt } from "@/kilocode/session/prompt" // kilocode_change
import { GoalPolicy } from "@/kilocode/session/goal/policy" // kilocode_change
import type { Goal } from "@/kilocode/session/goal/runner" // kilocode_change
import { MemoryMarker } from "@/kilocode/memory/marker" // kilocode_change
import { BoardNotice } from "@/kilocode/board/notice" // kilocode_change
import { SessionV1 } from "@opencode-ai/core/v1/session"
import { Provider } from "@/provider/provider"
import { ProviderTransform } from "@/provider/transform"
import { MCP } from "@/mcp"
import { McpCatalog } from "@/mcp/catalog"
import { availableDuringDiagnosis, diagnosticCommandAllowed } from "@/kilocode/session/mode-continuity"
import { delegatesRepair, repairDirection, type CheckedRepair } from "@/kilocode/session/checked-repair"
import { Permission } from "@/permission"
import { Tool } from "@/tool/tool"
import { ToolJsonSchema } from "@/tool/json-schema"
import { ToolRegistry } from "@/tool/registry"
import { Truncate } from "@/tool/truncate"

import { Plugin } from "@/plugin"
import type { TaskPromptOps } from "@/tool/task"
import { type Tool as AITool, tool, jsonSchema, type ToolExecutionOptions, asSchema } from "ai"
import { Effect } from "effect"
import { MessageV2 } from "./message-v2"
import { Session } from "./session"
import { SessionProcessor } from "./processor"
import { PartID } from "./schema"
import { EffectBridge } from "@/effect/bridge"
import * as SandboxPolicy from "@/kilocode/sandbox/policy" // kilocode_change
import { ProviderV2 } from "@opencode-ai/core/provider"
import { ModelV2 } from "@opencode-ai/core/model"
// kilocode_change start
import { Config } from "@/config/config"
import { PermissionProvenance } from "@/kilocode/permission/provenance"
import { McpApps } from "@/kilocode/mcp/apps"
import { BoardEnabled } from "@/kilocode/board/enabled"
import { KiloCodeMode } from "@/kilocode/tool/code-mode" // kilocode_change
// kilocode_change end
import { isRecord } from "@/util/record"
import { RuntimeFlags } from "@/effect/runtime-flags"

const MCP_RESOURCE_TOOLS = {
  list: "list_mcp_resources",
  listTemplates: "list_mcp_resource_templates",
  read: "read_mcp_resource",
} as const
const MAX_MCP_RESOURCE_BLOB_BYTES = 10 * 1024 * 1024
const SUPPORTED_MCP_RESOURCE_ATTACHMENT_MIMES = new Set([
  "application/pdf",
  "image/gif",
  "image/jpeg",
  "image/png",
  "image/webp",
])

export const resolve = Effect.fn("SessionTools.resolve")(function* (input: {
  filesystem?: { intent?: Intent; question: Question.Interface } // kilocode_change
  editCheckpoint?: Effect.Effect<string | undefined> // kilocode_change
  verifiedCheck?: (name: string, command: string) => Effect.Effect<Check | undefined>
  parallelModelContexts?: Record<string, number>
  workerCatalog?: Record<string, { id: string; context: number }> // kilocode_change
  onWorkerPublication?: (receipt:import("@/kilocode/sovereign/confined-workers").WorkerPublication)=>void // kilocode_change
  checklist?: { item: Checklist.Item; validate: () => Promise<void> } // kilocode_change
  diagnosticChecks?: Set<string>
  checkedRepair?: CheckedRepair
  approvedScope?: { directory: string; files: string[] }
  retainedWorkerGuidance?: string
  preserveCheckBoundary?: boolean
  workerCheck?: { guard: ReturnType<typeof workerVerification>; checkpoint: Effect.Effect<string | undefined>; checks: {name: string; command: string}[]; directory: string }
  agent: Agent.Info
  model: Provider.Model
  session: Session.Info
  processor: Pick<SessionProcessor.Handle, "message" | "metadata" | "completeToolCall" | "shellReceipts"> // kilocode_change
  namedAgentTypes: string[] // kilocode_change
  messages: SessionV1.WithParts[]
  promptOps: TaskPromptOps
  goalOps?: Goal.Ops // kilocode_change
  memoryCache: MemoryMarker.Cache // kilocode_change
  // kilocode_change start
  notify?: <T extends Tool.ExecuteResult>(tool: string, output: T, signal?: AbortSignal) => Effect.Effect<T>
  // kilocode_change end
}) {
  const location = sovereign ? yield* InstanceState.context : undefined // kilocode_change
  if (location && location.directory !== input.session.directory) throw new Error("Session workspace mismatch") // kilocode_change
  const sequence = sovereign && input.agent.name === "plan" ? planSequence(input.processor.message) : undefined // kilocode_change
  const tools: Record<string, AITool> = {}
  const run = yield* EffectBridge.make()
  const plugin = yield* Plugin.Service
  const permission = yield* Permission.Service
  // kilocode_change start
  const agents = yield* Agent.Service
  const sessions = yield* Session.Service
  // kilocode_change end
  const registry = yield* ToolRegistry.Service
  const mcp = yield* MCP.Service
  const truncate = yield* Truncate.Service
  // kilocode_change start - permission provenance
  const config = yield* Config.Service
  const flags = yield* RuntimeFlags.Service
  const cfg = yield* config.get()
  const permissionOrigins = cfg.permission_origins
  const notify = BoardEnabled.on(cfg, flags) ? input.notify : undefined
  type Output = Parameters<SessionProcessor.Handle["completeToolCall"]>[1]
  const finish = <T extends Output>(name: string, output: T, opts: ToolExecutionOptions) =>
    Effect.gen(function* () {
      const clean = BoardNotice.clean(output)
      if (notify && !opts.abortSignal?.aborted) {
        yield* input.processor.metadata(opts.toolCallId, { metadata: { output: clean.output } })
      }
      const result = yield* (notify?.(name, clean, opts.abortSignal) ?? Effect.succeed(clean)).pipe(
        Effect.onInterrupt(() => input.processor.completeToolCall(opts.toolCallId, clean)),
      )
      if (opts.abortSignal?.aborted) yield* input.processor.completeToolCall(opts.toolCallId, result)
      return result
    })
  // kilocode_change end
  const restricted = yield* SandboxPolicy.networkRestricted(input.session.id) // kilocode_change
  const sandboxStatus = yield* SandboxPolicy.status(input.session.id) // kilocode_change
  const sandboxed = sandboxStatus.enabled // kilocode_change
  // kilocode_change start - bind long-running worker calls to the effective parent grants.
  const authority = (agent: Agent.Info, session: Session.Info, cfg: Config.Info, version: number) =>
    JSON.stringify([agent.name, agent.permission, agent.options, session.parentID, session.directory, session.permission,
      cfg.immutable_inputs, cfg.provider?.ollama, cfg.enabled_providers, cfg.disabled_providers, version])
  const initialAuthority = authority(input.agent, input.session, cfg, sandboxStatus.version)
  const workerAuthority = createHash("sha256").update(initialAuthority).digest("hex")
  const verifyWorkerAuthority = () => run.promise(Effect.gen(function* () {
    const agent = yield* agents.get(input.agent.name)
    const session = yield* sessions.get(input.session.id)
    const live = yield* config.get()
    const status = yield* SandboxPolicy.status(input.session.id)
    if (input.checklist) yield* Effect.promise(input.checklist.validate)
    if (!agent || initialAuthority !== authority(agent, session, live, status.version))
      throw new Error("Worker authority changed during the request")
  }))
  // kilocode_change end
  const projected = input.checklist && Checklist.projection(input.session.directory, input.checklist.item, cfg.immutable_inputs) // kilocode_change
  const context = (args: Record<string, unknown>, options: ToolExecutionOptions, itemWorker = false): Tool.Context => {
    const extra = {
      model: input.model,
      parentSessionID: input.session.parentID, // kilocode_change - confined workers cannot recursively delegate
      retainedWorkerGuidance: input.retainedWorkerGuidance,
      preserveCheckBoundary: input.preserveCheckBoundary,
      verifiedCheck: input.verifiedCheck,
      shell: cfg.shell,
      immutableInputs: cfg.immutable_inputs,
      checklistItem: itemWorker ? input.checklist?.item : undefined,
      checklist: !!input.checklist, // kilocode_change - bind rejected postimages to this item turn
      sovereignOllama: cfg.provider?.ollama?.options,
      parallelModels: cfg.provider?.ollama?.models,
      parallelModelContexts: input.parallelModelContexts,
      workerCatalog: input.workerCatalog, // kilocode_change
      workerAuthority, // kilocode_change
      verifyWorkerAuthority, // kilocode_change
      onWorkerPublication:input.onWorkerPublication, // kilocode_change
      canSeparateVerification: (command: string) => // kilocode_change
        Permission.resolve("bash", command, input.agent.permission).action !== "deny" && // kilocode_change
        Permission.resolve("bash", command, [...input.agent.permission, ...(input.session.permission ?? [])]).action !== "deny", // kilocode_change
      // kilocode_change start - offer a native source search before an undecided shell request
      canSuggestInspection: (command: string, name: "read" | "grep", pattern: string) => {
        const rules = [...input.agent.permission, ...(input.session.permission ?? [])]
        return Permission.resolve("bash", command, input.agent.permission).action !== "deny" &&
          Permission.resolve("bash", command, rules).action === "ask" &&
          Permission.resolve(name, pattern, input.agent.permission).action !== "deny" &&
          Permission.resolve(name, pattern, rules).action !== "deny"
      },
      // kilocode_change end
      parallelAgentOptions: input.agent.options,
      parallelVariant: input.messages.map(message => message.info).findLast(info => info.role === "user")?.model.variant, // kilocode_change
      namedAgentTypes: input.namedAgentTypes, // kilocode_change
      promptOps: input.promptOps,
      goalOps: input.goalOps, // kilocode_change
      sandboxed, // kilocode_change
      sandboxEscalation: false,
    }
    return {
      sessionID: input.session.id,
      abort: options.abortSignal!,
      messageID: input.processor.message.id,
      callID: options.toolCallId,
      extra,
      // kilocode_change start
      filesystem: input.filesystem && {
        root: input.session.directory,
        editCheckpoint: input.editCheckpoint,
        scope: input.approvedScope,
        read: (file: string) => {
          if (projected && !projected.has(file)) return false
          const relative = path.relative(location?.worktree && location.worktree !== "/" ? location.worktree : input.session.directory, file)
          return Permission.resolve("read", relative, input.agent.permission).action === "allow" &&
            Permission.resolve("read", relative, [...input.agent.permission, ...(input.session.permission ?? [])]).action === "allow"
        },
        packageWrite: (file: string) => {
          if (input.checklist && (!itemWorker || !input.checklist.item.files.includes(path.relative(input.session.directory, file)))) return false
          const relative = path.relative(location?.worktree && location.worktree !== "/" ? location.worktree : input.session.directory, file)
          return Permission.resolve("edit", relative, input.agent.permission).action !== "deny" &&
            Permission.resolve("edit", relative, [...input.agent.permission, ...(input.session.permission ?? [])]).action !== "deny"
        },
        intent: input.filesystem.intent,
        choose: choose(input.filesystem.question, {
          sessionID: input.session.id, messageID: input.processor.message.id, callID: options.toolCallId,
        }),
      },
      // kilocode_change end
      agent: input.agent.name,
      messages: input.messages,
      // kilocode_change start
      metadata: (val) => input.processor.metadata(options.toolCallId, val),
      ask: (req) =>
        KiloSessionPrompt.askPermission({
          permission,
          agents,
          sessions,
          origins: permissionOrigins,
          agent: input.agent,
          session: input.session,
          request: {
            ...req,
            sessionID: input.session.id,
            tool: { messageID: input.processor.message.id, callID: options.toolCallId },
          },
        }).pipe(
          // record why the call was allowed onto the tool part, then discard the outcome for the tool-facing ask
          Effect.tap((approval) =>
            Effect.gen(function* () {
              if (req.metadata?.["sandboxEscalation"] === true && approval.source === "manual") {
                extra.sandboxEscalation = true
              }
              yield* input.processor.metadata(options.toolCallId, {
                metadata: {
                  approval: PermissionProvenance.tagOutsideWorkspace(
                    approval,
                    req.permission,
                    PermissionProvenance.filepathOf(req.metadata),
                  ),
                },
              })
            }),
          ),
          // record why the call was denied too, so JSON exports and clients can explain the denial
          Effect.tapErrorTag("PermissionDeniedError", (err) =>
            input.processor.metadata(options.toolCallId, {
              metadata: {
                approval: PermissionProvenance.tagOutsideWorkspace(
                  PermissionProvenance.classifyDenial({
                    ruleset: err.ruleset,
                    permission: req.permission,
                    patterns: req.patterns,
                    agent: input.agent.name,
                    origins: permissionOrigins,
                  }),
                  req.permission,
                  PermissionProvenance.filepathOf(req.metadata),
                ),
              },
            }),
          ),
          Effect.tap(() => input.checklist ? Effect.promise(input.checklist.validate) : Effect.void), // kilocode_change - recheck after waiting for a grant
          Effect.asVoid,
          Effect.orDie,
        ),
    }
  }
  // kilocode_change end

  for (const item of yield* registry.tools({
    modelID: ModelV2.ID.make(input.model.api.id),
    providerID: input.model.providerID,
    family: input.model.family, // kilocode_change
    agent: input.agent,
    permission: input.session.permission,
    networkRestricted: restricted, // kilocode_change - let the registry suppress code-mode in restricted sessions
  })) {
    const itemWorker = !!input.checklist && item.id === "background_process" && !!process.env.SOVEREIGN_PARALLEL_MODULE &&
      input.model.providerID === "ollama" && process.platform === "linux" && !input.session.parentID &&
      input.checklist.item.check.startsWith("node ") &&
      Permission.resolve("background_process", "verify_parallel", input.agent.permission, input.session.permission ?? []).action !== "deny"
    if (input.checklist && !itemWorker && !["read", "edit", "write", "bash"].includes(item.id)) continue // kilocode_change
    const scopedEdit = input.approvedScope && (item.id === "edit" || item.id === "write")
    if (input.diagnosticChecks && !availableDuringDiagnosis(item.id) && !scopedEdit) continue
    const base = ToolJsonSchema.fromTool(item)
    const schema = ProviderTransform.schema(input.model, base)
    tools[item.id] = tool({
      description: item.description,
      inputSchema: jsonSchema(schema),
      execute(args, options) {
        return run.promise(
          Effect.gen(function* () {
            const ctx = context(args, options, itemWorker)
            if (item.id === "question" && input.checkedRepair && delegatesRepair(args, input.checkedRepair))
              throw new Error("No user decision was requested by this technical action selector. " + repairDirection(input.checkedRepair))
            if (scopedEdit && input.approvedScope) // kilocode_change
              yield* checkScopedMutation(item, toRecord(args), input.approvedScope, !!input.checklist, ctx) // kilocode_change
            if (input.diagnosticChecks && item.id === "bash" && typeof toRecord(args).command === "string" &&
                Permission.evaluate("bash", String(toRecord(args).command), input.agent.permission, input.session.permission ?? []).action !== "deny" &&
                !diagnosticCommandAllowed(toRecord(args).command, input.diagnosticChecks))
              throw new Error("Debug permits read-only diagnostics and registered project checks until the user confirms the diagnosis.")
            // kilocode_change start - stable schemas preserve the cache; goal restrictions apply at execution
            if (!GoalPolicy.available(ctx.sessionID, item.id))
              throw new Error(`Tool '${item.id}' is unavailable in the current Goal state.`)
            // kilocode_change end
            yield* plugin.trigger(
              "tool.execute.before",
              { tool: item.id, sessionID: ctx.sessionID, callID: ctx.callID },
              { args },
            )
            // kilocode_change start - bind even mixed model tool calls to the current approved item
            if (input.checklist) {
              if (!(itemWorker ? Checklist.workerCall(toRecord(args)) :
                  Checklist.allowed(input.checklist.item, item.id, toRecord(args), input.session.directory)))
                throw new Error("The tool request is outside the current approved checklist item.")
              yield* Effect.promise(input.checklist.validate)
            }
            // kilocode_change end
            // kilocode_change start
            const execute = item.id === "edit" && input.editCheckpoint
              ? dispatchEdit(toRecord(args), ctx, () => item.execute(args, ctx)) : item.execute(args, ctx)
            const worker = input.workerCheck
            const scope = worker && workerCheckScope(item.id, args, worker.checks, worker.directory)
            const guarded = worker && scope ? worker.guard(worker.checkpoint, execute, scope, worker.directory) : execute
            const runShell = !sovereign && item.id === "bash" && isBuiltin(item) && options.abortSignal
              ? input.processor.shellReceipts?.run(options.abortSignal, (result) =>
                  input.processor.completeToolCall(options.toolCallId, result))
              : undefined
            const result = yield* SandboxPolicy.executeTool(
              ctx.sessionID, item, runShell ? guarded.pipe(Effect.provideService(RunShell, runShell)) : guarded,
              toRecord(args).action,
            )
            // kilocode_change end
            const output = {
              ...result,
              attachments: result.attachments?.map((attachment) => ({
                ...attachment,
                id: PartID.ascending(),
                sessionID: ctx.sessionID,
                messageID: input.processor.message.id,
              })),
            }
            // kilocode_change - mark successful targeted memory recalls for the assistant badge
            if (item.id === "kilo_memory_recall") MemoryMarker.recall({ result: output, cache: input.memoryCache }) // kilocode_change
            yield* plugin.trigger(
              "tool.execute.after",
              { tool: item.id, sessionID: ctx.sessionID, callID: ctx.callID, args },
              output,
            )
            return yield* finish(item.id, output, options) // kilocode_change
          }).pipe(effect => sequence ? sequence(item.id, toRecord(args).filePath, effect) : effect), // kilocode_change
          options.abortSignal, // kilocode_change - interrupt the permission waiter with its owning SDK call
        )
      },
    })
  }

  if (sovereign || input.diagnosticChecks) return tools // kilocode_change

  const hasMcpResourceServer = Object.values(yield* mcp.clients()).some(
    (client) => !!client.getServerCapabilities()?.resources,
  )
  if (!restricted && hasMcpResourceServer) {
    tools[MCP_RESOURCE_TOOLS.list] = tool({
      description:
        "Lists resources provided by connected MCP servers. Resources provide context such as files, database schemas, or application-specific information.",
      inputSchema: jsonSchema(
        ProviderTransform.schema(input.model, {
          type: "object",
          properties: {
            server: {
              type: "string",
              description: "Optional MCP server name. When omitted, lists resources from every connected server.",
            },
          },
          additionalProperties: false,
        }),
      ),
      execute(args, opts) {
        return run.promise(
          Effect.gen(function* () {
            const parsed = parseListMcpResourcesArgs(args)
            const ctx = context(toRecord(args), opts)
            const clients = yield* mcp.clients()
            const resourceServers = Object.entries(clients)
              .filter((entry) => !!entry[1].getServerCapabilities()?.resources)
              .map((entry) => entry[0])
              .sort((a, b) => a.localeCompare(b))
            if (parsed.server && !resourceServers.includes(parsed.server)) {
              throw new Error(
                resourceServers.length === 0
                  ? `MCP server "${parsed.server}" does not support resources`
                  : `MCP server "${parsed.server}" does not support resources. Available resource servers: ${resourceServers.join(", ")}`,
              )
            }
            const permissionPatterns = parsed.server
              ? [`mcp:${parsed.server}:*`]
              : resourceServers.map((server) => `mcp:${server}:*`)
            yield* plugin.trigger(
              "tool.execute.before",
              { tool: MCP_RESOURCE_TOOLS.list, sessionID: ctx.sessionID, callID: opts.toolCallId },
              { args },
            )
            yield* ctx.ask({
              permission: "read",
              metadata: parsed.server ? { server: parsed.server } : {},
              patterns: permissionPatterns,
              always: permissionPatterns,
            })

            const resources = Object.values(yield* mcp.resources(parsed.server))
            const filtered = resources
              .filter((resource) => !parsed.server || resource.client === parsed.server)
              .toSorted((a, b) =>
                (a.client + "\u0000" + a.name + "\u0000" + a.uri).localeCompare(
                  b.client + "\u0000" + b.name + "\u0000" + b.uri,
                ),
              )
            const content = JSON.stringify({ resources: filtered.map(formatMcpResource) }, null, 2)
            const truncated = yield* truncate.output(content, {}, input.agent)
            const output = {
              title: parsed.server ? `MCP resources: ${parsed.server}` : "MCP resources",
              metadata: {
                count: filtered.length,
                servers: resourceServers,
                ...(parsed.server ? { server: parsed.server } : {}),
                truncated: truncated.truncated,
                ...(truncated.truncated && { outputPath: truncated.outputPath }),
              },
              output: truncated.content,
            }
            yield* plugin.trigger(
              "tool.execute.after",
              { tool: MCP_RESOURCE_TOOLS.list, sessionID: ctx.sessionID, callID: opts.toolCallId, args },
              output,
            )
            return yield* finish(MCP_RESOURCE_TOOLS.list, output, opts) // kilocode_change
          }),
          opts.abortSignal, // kilocode_change
        )
      },
    })

    tools[MCP_RESOURCE_TOOLS.listTemplates] = tool({
      description:
        "Lists resource templates provided by connected MCP servers. Resource templates are parameterized resources that can be read after filling in their URI template.",
      inputSchema: jsonSchema(
        ProviderTransform.schema(input.model, {
          type: "object",
          properties: {
            server: {
              type: "string",
              description:
                "Optional MCP server name. When omitted, lists resource templates from every connected server.",
            },
          },
          additionalProperties: false,
        }),
      ),
      execute(args, opts) {
        return run.promise(
          Effect.gen(function* () {
            const parsed = parseListMcpResourcesArgs(args)
            const ctx = context(toRecord(args), opts)
            const clients = yield* mcp.clients()
            const resourceServers = Object.entries(clients)
              .filter((entry) => !!entry[1].getServerCapabilities()?.resources)
              .map((entry) => entry[0])
              .sort((a, b) => a.localeCompare(b))
            if (parsed.server && !resourceServers.includes(parsed.server)) {
              throw new Error(
                resourceServers.length === 0
                  ? `MCP server "${parsed.server}" does not support resources`
                  : `MCP server "${parsed.server}" does not support resources. Available resource servers: ${resourceServers.join(", ")}`,
              )
            }
            const permissionPatterns = parsed.server
              ? [`mcp:${parsed.server}:*`]
              : resourceServers.map((server) => `mcp:${server}:*`)
            yield* plugin.trigger(
              "tool.execute.before",
              { tool: MCP_RESOURCE_TOOLS.listTemplates, sessionID: ctx.sessionID, callID: opts.toolCallId },
              { args },
            )
            yield* ctx.ask({
              permission: "read",
              metadata: parsed.server ? { server: parsed.server } : {},
              patterns: permissionPatterns,
              always: permissionPatterns,
            })

            const templates = Object.values(yield* mcp.resourceTemplates(parsed.server))
            const filtered = templates
              .filter((template) => !parsed.server || template.client === parsed.server)
              .toSorted((a, b) =>
                (a.client + "\u0000" + a.name + "\u0000" + a.uriTemplate).localeCompare(
                  b.client + "\u0000" + b.name + "\u0000" + b.uriTemplate,
                ),
              )
            const content = JSON.stringify({ resourceTemplates: filtered.map(formatMcpResourceTemplate) }, null, 2)
            const truncated = yield* truncate.output(content, {}, input.agent)
            const output = {
              title: parsed.server ? `MCP resource templates: ${parsed.server}` : "MCP resource templates",
              metadata: {
                count: filtered.length,
                servers: resourceServers,
                ...(parsed.server ? { server: parsed.server } : {}),
                truncated: truncated.truncated,
                ...(truncated.truncated && { outputPath: truncated.outputPath }),
              },
              output: truncated.content,
            }
            yield* plugin.trigger(
              "tool.execute.after",
              { tool: MCP_RESOURCE_TOOLS.listTemplates, sessionID: ctx.sessionID, callID: opts.toolCallId, args },
              output,
            )
            return yield* finish(MCP_RESOURCE_TOOLS.listTemplates, output, opts) // kilocode_change
          }),
          opts.abortSignal, // kilocode_change
        )
      },
    })

    tools[MCP_RESOURCE_TOOLS.read] = tool({
      description:
        "Read a specific resource from an MCP server using the server name and resource URI. The URI is an MCP identifier and does not need to be a file URL.",
      inputSchema: jsonSchema(
        ProviderTransform.schema(input.model, {
          type: "object",
          properties: {
            server: {
              type: "string",
              description: "MCP server name exactly as returned by list_mcp_resources.",
            },
            uri: {
              type: "string",
              description: "Resource URI to read. Use the exact URI string returned by list_mcp_resources.",
            },
          },
          required: ["server", "uri"],
          additionalProperties: false,
        }),
      ),
      execute(args, opts) {
        return run.promise(
          Effect.gen(function* () {
            const parsed = parseReadMcpResourceArgs(args)
            const ctx = context(toRecord(args), opts)
            const clients = yield* mcp.clients()
            const client = clients[parsed.server]
            if (!client) {
              throw new Error(`MCP server "${parsed.server}" is not connected`)
            }
            if (!client.getServerCapabilities()?.resources) {
              throw new Error(`MCP server "${parsed.server}" does not support resources`)
            }
            yield* plugin.trigger(
              "tool.execute.before",
              { tool: MCP_RESOURCE_TOOLS.read, sessionID: ctx.sessionID, callID: opts.toolCallId },
              { args },
            )
            yield* ctx.ask({
              permission: "read",
              metadata: { server: parsed.server, uri: parsed.uri },
              patterns: [`mcp:${parsed.server}:${parsed.uri}`],
              always: [`mcp:${parsed.server}:*`],
            })

            const content = yield* mcp.readResource(parsed.server, parsed.uri)
            if (!content) throw new Error(`Failed to read MCP resource: ${parsed.server}/${parsed.uri}`)

            const formatted = formatMcpResourceContent(parsed.server, parsed.uri, content)
            const truncated = yield* truncate.output(formatted.text, {}, input.agent)
            const output = {
              title: `MCP resource: ${parsed.uri}`,
              metadata: {
                server: parsed.server,
                uri: parsed.uri,
                contents: formatted.contents,
                attachments: formatted.attachments.length,
                truncated: truncated.truncated,
                ...(truncated.truncated && { outputPath: truncated.outputPath }),
              },
              output: truncated.content,
              attachments: formatted.attachments.map((attachment) => ({
                ...attachment,
                id: PartID.ascending(),
                sessionID: ctx.sessionID,
                messageID: input.processor.message.id,
              })),
            }
            yield* plugin.trigger(
              "tool.execute.after",
              { tool: MCP_RESOURCE_TOOLS.read, sessionID: ctx.sessionID, callID: opts.toolCallId, args },
              output,
            )
            return yield* finish(MCP_RESOURCE_TOOLS.read, output, opts) // kilocode_change
          }),
          opts.abortSignal, // kilocode_change
        )
      },
    })
  }

  if (KiloCodeMode.wanted(flags, cfg)) return tools // kilocode_change

  const mcpTools = restricted ? {} : yield* mcp.tools() // kilocode_change
  for (const [key, entry] of Object.entries(mcpTools)) {
    const item = McpCatalog.convertTool(entry.def, entry.client, entry.timeout)
    const execute = item.execute
    if (!execute) continue

    const schema = yield* Effect.promise(() => Promise.resolve(asSchema(item.inputSchema).jsonSchema))
    const transformed = ProviderTransform.schema(input.model, { ...schema, properties: schema.properties ?? {} })
    item.inputSchema = jsonSchema(transformed)
    item.execute = (args, opts) =>
      run.promise(
        Effect.gen(function* () {
          const ctx = context(args, opts)
          // kilocode_change start - propagate MCP App UI metadata so hosts can preload the UI resource
          const mcpAppMeta = McpApps.toolMetadata(entry, flags)
          if (mcpAppMeta) {
            yield* input.processor.metadata(opts.toolCallId, { metadata: mcpAppMeta })
          }
          // kilocode_change end
          yield* plugin.trigger(
            "tool.execute.before",
            { tool: key, sessionID: ctx.sessionID, callID: opts.toolCallId },
            { args },
          )
          // kilocode_change start
          const result: Awaited<ReturnType<NonNullable<typeof execute>>> = yield* SandboxPolicy.executeMcp(
            ctx.sessionID,
            entry, // kilocode_change - retain the native entry's local/remote network authority marker
            Effect.gen(function* () {
              yield* ctx.ask({ permission: key, metadata: { mcpInput: args }, patterns: ["*"], always: ["*"] })
              return yield* Effect.promise(() => execute(args, opts))
            }),
          ).pipe(
            // kilocode_change end
            Effect.withSpan("Tool.execute", {
              attributes: {
                "tool.name": key,
                "tool.call_id": opts.toolCallId,
                "session.id": ctx.sessionID,
                "message.id": input.processor.message.id,
              },
            }),
          )
          yield* plugin.trigger(
            "tool.execute.after",
            { tool: key, sessionID: ctx.sessionID, callID: opts.toolCallId, args },
            result,
          )

          const textParts: string[] = []
          const attachments: Omit<SessionV1.FilePart, "id" | "sessionID" | "messageID">[] = []
          for (const contentItem of result.content) {
            if (contentItem.type === "text") textParts.push(contentItem.text)
            else if (contentItem.type === "image") {
              attachments.push({
                type: "file",
                mime: contentItem.mimeType,
                url: `data:${contentItem.mimeType};base64,${contentItem.data}`,
              })
            } else if (contentItem.type === "resource") {
              const { resource } = contentItem
              if (resource.text) textParts.push(resource.text)
              if (resource.blob) {
                const mime = resource.mimeType ?? "application/octet-stream"
                const size = base64Size(resource.blob)
                if (!SUPPORTED_MCP_RESOURCE_ATTACHMENT_MIMES.has(mime)) {
                  textParts.push(
                    `[Binary MCP resource omitted: ${resource.uri} (${mime}, ${formatBytes(size)}) is not a supported attachment type]`,
                  )
                  continue
                }
                if (size > MAX_MCP_RESOURCE_BLOB_BYTES) {
                  textParts.push(
                    `[Binary MCP resource omitted: ${resource.uri} (${mime}, ${formatBytes(size)}) exceeds ${formatBytes(MAX_MCP_RESOURCE_BLOB_BYTES)}]`,
                  )
                  continue
                }
                attachments.push({
                  type: "file",
                  mime,
                  url: `data:${mime};base64,${resource.blob}`,
                  filename: resource.uri,
                })
              }
            }
          }

          const truncated = yield* truncate.output(textParts.join("\n\n"), {}, input.agent)
          const metadata = {
            ...result.metadata,
            truncated: truncated.truncated,
            ...(truncated.truncated && { outputPath: truncated.outputPath }),
            ...mcpAppMeta, // kilocode_change - MCP App UI metadata
          }

          const output = {
            title: "",
            metadata,
            output: truncated.content,
            attachments: attachments.map((attachment) => ({
              ...attachment,
              id: PartID.ascending(),
              sessionID: ctx.sessionID,
              messageID: input.processor.message.id,
            })),
            content: result.content,
          }
          return yield* finish(key, output, opts) // kilocode_change
        }),
        opts.abortSignal, // kilocode_change
      )
    tools[key] = item
  }

  return tools
})

function toRecord(value: unknown) {
  if (isRecord(value)) return value
  return {}
}

function parseListMcpResourcesArgs(value: unknown) {
  const args = toRecord(value)
  return { server: optionalString(args, "server") }
}

function parseReadMcpResourceArgs(value: unknown) {
  const args = toRecord(value)
  return { server: requiredString(args, "server"), uri: requiredString(args, "uri") }
}

function optionalString(args: Record<string, unknown>, key: string) {
  const value = args[key]
  if (value === undefined || value === null || value === "") return undefined
  if (typeof value !== "string") throw new Error(`${key} must be a string`)
  return value
}

function requiredString(args: Record<string, unknown>, key: string) {
  const value = optionalString(args, key)
  if (value) return value
  throw new Error(`${key} is required`)
}

function formatMcpResource(resource: MCP.Resource) {
  const result = Object.fromEntries(Object.entries(resource).filter((entry) => entry[0] !== "client"))
  return { ...result, server: resource.client }
}

function formatMcpResourceTemplate(template: Record<string, unknown> & { client: string }) {
  const result = Object.fromEntries(Object.entries(template).filter((entry) => entry[0] !== "client"))
  return { ...result, server: template.client }
}

function formatMcpResourceContent(server: string, uri: string, content: { contents: unknown }) {
  const items = (Array.isArray(content.contents) ? content.contents : [content.contents]).filter(isRecord)
  const text: string[] = []
  const attachments: Omit<SessionV1.FilePart, "id" | "sessionID" | "messageID">[] = []

  for (const item of items) {
    const itemUri = typeof item.uri === "string" ? item.uri : uri
    const mime = typeof item.mimeType === "string" ? item.mimeType : "application/octet-stream"
    if (typeof item.text === "string") {
      text.push(`Resource: ${itemUri}\nMIME: ${mime}\n${item.text}`)
      continue
    }
    if (typeof item.blob === "string") {
      const size = base64Size(item.blob)
      if (!SUPPORTED_MCP_RESOURCE_ATTACHMENT_MIMES.has(mime)) {
        text.push(
          `[Binary MCP resource omitted: ${itemUri} (${mime}, ${formatBytes(size)}) is not a supported attachment type]`,
        )
        continue
      }
      if (size > MAX_MCP_RESOURCE_BLOB_BYTES) {
        text.push(
          `[Binary MCP resource omitted: ${itemUri} (${mime}, ${formatBytes(size)}) exceeds ${formatBytes(MAX_MCP_RESOURCE_BLOB_BYTES)}]`,
        )
        continue
      }
      text.push(`[Binary MCP resource attached: ${itemUri} (${mime})]`)
      attachments.push({
        type: "file",
        mime,
        url: `data:${mime};base64,${item.blob}`,
        filename: itemUri,
      })
      continue
    }
    text.push(`[MCP resource content without text or blob: ${itemUri}]`)
  }

  return {
    contents: items.length,
    attachments,
    text: text.join("\n\n") || `MCP resource ${uri} from ${server} returned no contents.`,
  }
}

function base64Size(value: string) {
  const trimmed = value.replace(/\s/g, "")
  const padding = trimmed.endsWith("==") ? 2 : trimmed.endsWith("=") ? 1 : 0
  return Math.max(0, Math.floor((trimmed.length * 3) / 4) - padding)
}

function formatBytes(value: number) {
  if (value < 1024) return `${value} B`
  if (value < 1024 * 1024) return `${Math.ceil(value / 1024)} KB`
  return `${Math.ceil(value / (1024 * 1024))} MB`
}

export * as SessionTools from "./tools"
