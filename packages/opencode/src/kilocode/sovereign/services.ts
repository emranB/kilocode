import { spawn } from "node:child_process"
import { cp, open } from "node:fs/promises"
import path from "node:path"
import { Effect, Schema } from "effect"
import { workspaceCommand } from "@kilocode/sandbox"
import { Tool } from "@/tool/tool"
import { InstanceState } from "@/effect/instance-state"
import { EffectBridge } from "@/effect/bridge"
import { BackgroundProcess } from "@/kilocode/background-process"
import { directory, projection } from "./filesystem"
import { createOutput } from "./output"
import { dependencyStore, packageOutput } from "./packages"
import { PrivateDraftRequest } from "./worker-scope"
import { confinedWorkers } from "./confined-workers"
import { Worker, WorkerPlan } from "./worker-scope"

const params = Schema.Struct({
  action: Schema.Literals(["start", "stop", "logs", "status", "list", "verify_parallel"]),
  plan: Schema.optional(WorkerPlan).annotate({ description: "For verify_parallel, an explicit worker plan. Defaults to the project declaration." }),
  workers: Schema.optional(
    Schema.Array(
      Worker.mapFields((fields) => ({
        name: fields.name,
        model: fields.model,
        tier: fields.tier,
        reason: fields.reason,
      })),
    ),
  ).annotate({ description: "For verify_parallel, optional model selections for the plan branches." }),
  resumeParallel: Schema.optional(Schema.Boolean).annotate({ description: "For verify_parallel, continue a resumable checked batch." }),
  privateDraft: Schema.optional(PrivateDraftRequest).annotate({ description: "For verify_parallel, inspect or correct a checked private draft." }),
  command: Schema.optional(Schema.String).annotate({ description: "Required for start only. The npm service command." }),
  workdir: Schema.optional(Schema.String).annotate({ description: "For start, the service working directory." }),
  description: Schema.optional(Schema.String).annotate({ description: "For start, the service label." }),
  ready: Schema.optional(Schema.Struct({ port: Schema.Number })).annotate({ description: "Required for start only. The service readiness port." }),
  id: Schema.optional(BackgroundProcess.ID).annotate({ description: "Required for logs, status and stop. The tracked service ID." }),
})

async function released(port: number) {
  const launch = workspaceCommand({ op: "port-released", port })
  for (let i = 0; i < 10; i++) {
    const probe = spawn(launch.executable, launch.args, { env: {}, cwd: "/", stdio: "ignore" })
    const available = await new Promise<boolean>((resolve, reject) => {
      probe.once("error", reject)
      probe.once("close", (code) => resolve(code === 0))
    })
    if (available) return true
    await Bun.sleep(100)
  }
  return false
}

export const service = Tool.define<
  typeof params,
  { processID?: string; portReleased?: boolean; status?: string; ports?: number[]; parallel?: object },
  never
>(
  "background_process",
  Effect.succeed({
    parameters: params,
    description:
      "Start an approved npm service with command, workdir and ready.port. Stop with its id. Use verify_parallel for two or three independent changes. Supply a plan with disjoint writable files, read-only context, branch checks and combined checks, or use the project's declared plan. Workers inherit the current model. Request an eligible model or lower, same or higher tier with a reason in workers. The controller verifies each proposal in isolation before merging. After a private branch failure, use verify_parallel with privateDraft {branch,file,offset} to read its checked source. To test a correction on that same private file, supply privateDraft {branch,file,candidate,edits:[{oldString,newString}]}.",
    execute: (input: Schema.Schema.Type<typeof params>, ctx: Tool.Context) =>
      Effect.gen(function* () {
        if (input.action === "verify_parallel")
          return yield* confinedWorkers(ctx, input.plan, input.workers, input.resumeParallel, input.privateDraft)
        const root = yield* InstanceState.directory
        const auth = ctx.filesystem
        if (!auth || auth.root !== root || auth.intent) throw new Error("No current session service authority")
        if (input.action === "list") {
          const running = (yield* EffectBridge.fromPromise(() =>
            BackgroundProcess.list({ sessionID: ctx.sessionID }),
          )).filter((info) => info.sessionID === ctx.sessionID)
          return { title: "Tracked services", output: JSON.stringify(running), metadata: {} }
        }
        if (input.action !== "start") {
          if (!input.id) throw new Error("A tracked service id is required")
          const id = input.id
          const current = yield* EffectBridge.fromPromise(() => BackgroundProcess.get(id))
          if (!current || current.sessionID !== ctx.sessionID || current.lifetime !== "session")
            throw new Error("Unknown session service")
          if (input.action !== "stop")
            return { title: current.command, output: JSON.stringify(current), metadata: { processID: id } }
          yield* ctx.ask({
            permission: "background_process",
            patterns: ["stop " + id],
            always: [],
            metadata: { processID: id, command: current.command, workdir: current.cwd, disableAlways: true },
          })
          const stopped = yield* EffectBridge.fromPromise(() => BackgroundProcess.stop(id))
          const portReleased = yield* EffectBridge.fromPromise(() => BackgroundProcess.portReleased(id))
          if (!stopped || !["stopped", "exited", "failed"].includes(stopped.status) || portReleased !== true)
            throw new Error(
              `Service shutdown was not verified for ${id}: status=${stopped?.status ?? "unknown"}, portReleased=${portReleased ?? "unknown"}.`,
            )
          return {
            title: "Stopped service",
            output: JSON.stringify({ status: stopped.status, portReleased }),
            metadata: { processID: id, status: stopped.status, portReleased },
          }
        }
        const command = input.command?.trim()
        const port = input.ready?.port
        if (
          !command ||
          !/^npm +run +[\w.-]+(?: +[\w@.\/:=+-]+)*$/.test(command) ||
          !port ||
          !Number.isInteger(port) ||
          port < 1024 ||
          port > 65535
        )
          throw new Error("Use one npm run command and an unprivileged ready.port")
        const cwd = path.resolve(root, input.workdir ?? ".")
        const dir = yield* Effect.promise(() => directory(root, cwd))
        try {
          for (let current = dir.target; current !== path.resolve(root); current = path.dirname(current))
            if (!auth.read(current)) throw new Error("This working directory is excluded by the read policy")
          yield* ctx.ask({
            permission: "bash",
            patterns: [command],
            always: [],
            metadata: {
              command,
              workdir: dir.target,
              ready: { port },
              confinement: "isolated project with host loopback listener",
              disableAlways: true,
            },
          })
          // Projection and dependency copying await before the process registry opens
          // its own Effect runtime. Carry this request's instance through those awaits.
          const info = yield* EffectBridge.fromPromise(async () => {
            ctx.abort.throwIfAborted()
            await using stage = await projection(dir, ctx.abort, auth.read)
            const store = await dependencyStore(
              ctx.sessionID,
              dir.target,
              `/proc/self/fd/${stage.handle.fd}/package-lock.json`,
            )
            await cp(path.join(store, "node_modules"), `/proc/self/fd/${stage.handle.fd}/node_modules`, {
              recursive: true,
            })
            await using temp = await packageOutput()
            await using marker = await open(path.join(temp.root, "ready"), "wx+", 0o600)
            const receipt = await createOutput(ctx.sessionID)
            await using log = receipt.handle
            const launch = workspaceCommand({
              op: "service",
              args: command.split(/ +/).slice(1),
              port,
              projectedCwd: dir.target,
            })
            ctx.abort.throwIfAborted()
            return await BackgroundProcess.startConfined(
              {
                sessionID: ctx.sessionID,
                cwd: dir.target,
                command,
                description: input.description,
                ready: { port, timeout: 60000 },
              },
              {
                command: [launch.executable, ...launch.args],
                input: stage.handle.fd,
                marker: marker.fd,
                output: { fd: log.fd, path: receipt.file },
                isReady: async () => (await marker.stat()).size === 1,
                portReleased: () => released(port),
              },
            )
          })
          if (!info.ready || info.status !== "ready") {
            yield* EffectBridge.fromPromise(() => BackgroundProcess.stop(info.id))
            const failed = yield* EffectBridge.fromPromise(() => BackgroundProcess.get(info.id))
            throw new Error(
              "Service did not become ready. " + (failed?.output ?? "") + " " + (failed?.outputPath ?? ""),
            )
          }
          return {
            title: "Service ready",
            output: JSON.stringify(info),
            metadata: { processID: info.id, status: info.status, ports: info.ports },
          }
        } finally {
          yield* Effect.promise(() => dir.handle.close())
        }
      }),
  }),
)
