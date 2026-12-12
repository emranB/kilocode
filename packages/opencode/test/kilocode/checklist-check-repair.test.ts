import { expect } from "bun:test"
import { spawnSync } from "node:child_process"
import path from "node:path"
import { createHash } from "node:crypto"
import { Effect } from "effect"
import { jsonSchema } from "ai"
import { AppNodeBuilder } from "@opencode-ai/core/effect/app-node-builder"
import { LayerNode } from "@opencode-ai/core/effect/layer-node"
import { Database } from "@opencode-ai/core/database/database"
import { SessionProjector } from "@opencode-ai/core/session/projector"
import { EventV2Bridge } from "@/event-v2-bridge"
import { Session } from "@/session/session"
import { MessageV2 } from "@/session/message-v2"
import { MessageID, PartID } from "@/session/schema"
import { run } from "@/kilocode/session/checklist-turn"
import * as Checklist from "@/kilocode/sovereign/checklist"
import { checkContract } from "@/kilocode/sovereign/check-contract"
import { createOutput } from "@/kilocode/sovereign/output"
import { ProviderTest } from "../fake/provider"
import { TestInstance, seedProject } from "../fixture/fixture"
import { testEffect } from "../lib/effect"

const it = testEffect(AppNodeBuilder.build(LayerNode.group([Session.node, SessionProjector.node, Database.node, EventV2Bridge.node])))
const sha = (text: string) => createHash("sha256").update(text).digest("hex")
const tokens = { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } }

for (const outcome of ["pass", "runtime", "repeat", "decision", "stop", "stale", "timeout", "timeout-repeat"] as const) {
  it.instance("failed public check continues the current item: " + outcome, Effect.gen(function* () {
    yield* seedProject
    const sessions = yield* Session.Service
    const session = yield* sessions.create({})
    const sessionID = session.id
    const root = (yield* TestInstance).directory
    const model = ProviderTest.model()
    const user = yield* sessions.updateMessage({ id: MessageID.ascending(), sessionID, role: "user", agent: "code",
      model: { providerID: model.providerID, modelID: model.id }, time: { created: Date.now() } })
    const file = "entry.mjs"
    const runtime = outcome === "runtime"
    const deadline = outcome === "timeout" || outcome === "timeout-repeat"
    const repeat = outcome === "repeat" || outcome === "timeout-repeat"
    const driver = "consumer.mjs"
    const doc = "Keep the exported openMeter() factory. Its caller starts the meter."
    const consumer = [
      'import { openMeter } from "./entry.mjs"',
      'import { test } from "node:test"',
      'test("meter can start", () => {',
      '  const meter = openMeter()',
      '  meter.start()',
      '})',
    ].join("\n")
    const command = deadline ? "node " + driver : runtime ? "node " + file : "node --check " + file
    const item = { title: "Repair the module", files: runtime ? ["other.mjs", file] : [file], read: deadline ? ["README.md", driver] : [], check: command }
    const prior = { sessionID, messageID: MessageID.ascending(), partID: PartID.ascending(), command: "node check.cjs",
      call: "prior", turn: "old", exit: 0, sha256: sha("passed"), snapshot: "older", workdir: root, outputPath: "old", outputBytes: 6 }
    const state: Checklist.Checklist = { root, session: sessionID, owner: sessionID, turn: user.id, status: "running",
      plan: "plan.md", sha256: sha("plan"), submission: "reviewed", items: [
        { ...item, title: "Preserve the API", check: prior.command, status: "completed", receipt: prior },
        { ...item, status: "current" }, { ...item, title: "Next task", status: "planned" }] }
    yield* Effect.promise(() => Checklist.save(state))
    const retries = new Set<string>()
    const broken = deadline ? "export function openMeter() { setInterval(() => {}, 1000) }\n" : runtime ? "throw Error('unavailable')\n" : "\n".repeat(34) + "const value = Number(//missing argument)\nif (value) console.log(value)\n"
    const fixed = deadline ? "export function openMeter() { return { start() {} } }\n" : runtime ? "export const value = 42\n" : broken.replace("//missing argument", "42")
    const target = path.join(root, file)
    yield* Effect.promise(() => Bun.write(target, broken))
    const assistant = () => sessions.updateMessage({ id: MessageID.ascending(), sessionID, parentID: user.id,
      role: "assistant", mode: "code", agent: "code", path: { cwd: root, root }, modelID: model.id,
      providerID: model.providerID, cost: 0, tokens, time: { created: Date.now() }, finish: "tool-calls" })
    const part = (messageID: MessageID) => ({ id: PartID.ascending(), sessionID, messageID })
    const tool = (id: MessageID, name: string, input: Record<string, unknown>, metadata: Record<string, unknown>, output = "") =>
      sessions.updatePart({ ...part(id), type: "tool", tool: name, callID: crypto.randomUUID(),
        state: { status: "completed", input, metadata, output, title: name, time: { start: 1, end: 2 } } })
    const history: MessageV2.WithParts[] = [{ info: user, parts: [] }]
    if (deadline) {
      for (const [name, text] of [["README.md", doc], [driver, consumer]]) {
        const filePath = path.join(root, name)
        yield* Effect.promise(() => Bun.write(filePath, text))
        const read = yield* assistant()
        yield* tool(read.id, "read", { filePath }, { display: { type: "file", path: filePath, sourceHash: sha(text),
          lineStart: 1, lineEnd: text.split("\n").length, text } }, text)
        history.push(yield* MessageV2.get({ sessionID, messageID: read.id }))
      }
    }
    const first = yield* assistant()
    yield* tool(first.id, "edit", { filePath: target }, { filepath: target, committedWrite: { after: sha(broken) } })
    history.push(yield* MessageV2.get({ sessionID, messageID: first.id }))
    const placeholder = { inputSchema: jsonSchema({ type: "object" }) }
    const tools = { read: placeholder, edit: placeholder, bash: placeholder }
    const snapshot = () => Effect.promise(async () => sha(await Bun.file(target).text()))
    const step = Effect.fnUntraced(function* (message: MessageV2.Assistant,
      process: Parameters<typeof run>[0]["handle"]["process"]) {
      const result = yield* run({ state: (yield* Effect.promise(() => Checklist.load(sessionID)))!, user, sessions, session,
        prior: history, model, tools, agent: { name: "code", mode: "primary", permission: [], options: {} },
        checkpoint: snapshot(), covers: () => Effect.succeed(true), retries, paused: false, last: false,
        validate: async () => {}, handle: { message, process } })
      history.push(yield* MessageV2.get({ sessionID, messageID: message.id }))
      return result
    })
    // Replay only the processor boundary. Execute the actual parser and use its saved output and both snapshot parts.
    const check = Effect.fnUntraced(function* () {
      const msg = yield* assistant()
      const tree = yield* snapshot()
      const artifact = yield* Effect.promise(() => createOutput(sessionID))
      const result = spawnSync("node", command.split(" ").slice(1), { cwd: root,
        stdio: ["ignore", artifact.handle.fd, artifact.handle.fd],
        ...(deadline && { timeout: 800, killSignal: "SIGKILL" as const,
          env: { ...process.env, NODE_OPTIONS: "--test-reporter=tap" } }) })
      yield* Effect.promise(() => artifact.handle.close())
      const timedOut = (result.error as NodeJS.ErrnoException | undefined)?.code === "ETIMEDOUT"
      const exit = timedOut ? 124 : result.status
      const output = yield* Effect.promise(() => Bun.file(artifact.file).text())
      const contract = yield* Effect.promise(() => checkContract(command, output, root, async file => Bun.file(path.join(root, file)).text()))
      yield* sessions.updatePart({ ...part(msg.id), type: "step-start", snapshot: tree })
      yield* tool(msg.id, "bash", { command, workdir: root }, { exit, output, contract,
        ...(timedOut && { timedOut: true, timeoutMs: 800, publicObservation: sha(output) }),
        byteLength: Buffer.byteLength(output), outputPath: artifact.file }, output)
      yield* sessions.updatePart({ ...part(msg.id), type: "step-finish", reason: "tool-calls", cost: 0, tokens, snapshot: tree })
      return yield* step(msg, input => Effect.sync(() => {
        if (!runtime || history.length > 2) expect(input.localBuild?.input).toEqual({ command, workdir: root })
        return "continue" as const
      }))
    })
    expect(yield* check()).toBe("retry")
    const current = (yield* Effect.promise(() => Checklist.load(sessionID)))!
    expect(current.items[1].attempt).toMatchObject({ exit: deadline ? 124 : 1, checked: { snapshot: sha(broken) } })
    expect(current.items[1].receipt).toBeUndefined()
    expect(current.items[0].receipt).toEqual(prior)
    if (outcome === "stale") yield* Effect.promise(() => Bun.write(target, fixed))
    const read = yield* assistant()
    const offset = runtime || deadline ? 1 : 26
    const rows = broken.trimEnd().split("\n").slice(offset - 1)
    yield* tool(read.id, "read", { filePath: target, offset, limit: 40 }, { display: {
      type: "file", path: target, sourceHash: sha(broken), lineStart: offset, lineEnd: offset + rows.length - 1, text: rows.join("\n"),
    } }, rows.join("\n"))
    const inspected = yield* step(read, input => Effect.sync(() => {
      expect(outcome).not.toBe("stale")
      expect(input.localRead?.input).toEqual({ filePath: target, offset, limit: 40 })
      return "continue" as const
    }))
    if (outcome === "stale") { expect(inspected).toBe("error"); return }
    expect(inspected).toBe("retry")
    const repair: MessageV2.Assistant = yield* assistant()
    if (outcome === "decision") {
      repair.finish = "stop"
      yield* sessions.updatePart({ ...part(repair.id), type: "text", text: "Which output should the API return?" })
    } else if (outcome === "stop") {
      repair.error = new MessageV2.AbortedError({ message: "Stopped by user" }).toObject()
    } else {
      yield* tool(repair.id, "edit", { filePath: target }, { committedWrite: { before: sha(broken), after: sha(fixed) } })
    }
    const result = yield* step(repair, input => Effect.sync(() => {
      const prompt = String(input.messages.at(-1)?.content)
      for (const value of [command, ...(deadline ? ["Cannot read properties of undefined (reading 'start')", doc,
        driver + ":4   const meter = openMeter()", driver + ":5   meter.start()"] : runtime ? ["Error: unavailable"] : ["Unexpected token 'if'", "^^"]), sha(broken), prior.command, prior.snapshot, "edit_lines"])
        expect(prompt).toContain(value)
      expect(prompt).toContain(deadline ? "1 | export function openMeter" : runtime ? "1 | throw Error" : "35 | const value = Number(//missing argument)")
      expect(input.tools).toBe(tools)
      return "continue" as const
    }))
    if (outcome === "stop" || outcome === "decision") {
      expect(result).toBe(outcome === "stop" ? "interrupted" : "error")
    } else {
      expect(result).toBe("retry")
      yield* Effect.promise(() => Bun.write(target, repeat ? broken + "// unrelated\n" : fixed))
      expect(yield* check()).toBe(outcome === "pass" || runtime || outcome === "timeout" ? "done" : "error")
    }
    const end = (yield* Effect.promise(() => Checklist.load(sessionID)))!
    expect(end.items[0].receipt).toEqual(prior)
    if (outcome === "pass" || runtime || outcome === "timeout") {
      expect(end.items[1].receipt).toMatchObject({ exit: 0, snapshot: sha(fixed) })
      expect(end.items[0].status).toBe("current")
    } else {
      expect(end.status).toBe("blocked")
      expect(end.items[1].receipt).toBeUndefined()
      expect(end.reason).toContain({ stop: "interrupted", decision: "decision", repeat: "repeated evidence", "timeout-repeat": "repeated evidence" }[outcome])
    }
  }))
}
