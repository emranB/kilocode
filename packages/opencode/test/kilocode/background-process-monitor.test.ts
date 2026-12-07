import { describe, expect } from "bun:test"
import { Agent } from "@/agent/agent"
import { BackgroundProcess } from "@/kilocode/background-process"
import { BackgroundProcessTool } from "@/kilocode/tool/background-process"
import { MessageID, SessionID } from "@/session/schema"
import { Shell } from "@opencode-ai/core/shell"
import * as Truncate from "@/tool/truncate"
import type { Tool } from "@/tool/tool"
import { Effect, Layer } from "effect"
import path from "path"
import { TestInstance } from "../fixture/fixture"
import { it } from "../lib/effect"

// The product picks its command shell from $SHELL. Pin it so the streaming path
// runs against a real shell on every host instead of a wrapper that buffers.
if (process.platform !== "win32") process.env.SHELL = "/bin/sh"

function quote(input: string) {
  const value = input.replaceAll("\\", "/")
  if (process.platform === "win32") return `"${value.replaceAll('"', '""')}"`
  return `'${value.replaceAll("'", "'\\''")}'`
}

async function script(dir: string, name: string, source: string, exec = process.execPath) {
  const file = path.join(dir, name)
  await Bun.write(file, source)
  const bin = quote(exec)
  const arg = quote(file)
  if (Shell.ps(Shell.acceptable())) return `& ${bin} ${arg}`
  return `${bin} ${arg}`
}

function alive(pid: number) {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

async function read(pidfile: string) {
  const value = Number(await Bun.file(pidfile).text().catch(() => ""))
  return Number.isInteger(value) && value > 0 ? value : undefined
}

/**
 * Reap the grandchild a test spawned with inherited stdio. `stopSession` only
 * signals a non-terminal leader, so an orphan whose parent already exited is
 * left running; the pid file is written before the leader exits, so it is
 * readable here even when the monitor call fails.
 */
async function reap(pidfile: string) {
  const target = await read(pidfile)
  if (!target || !alive(target)) return
  try {
    process.kill(target, "SIGKILL")
  } catch (err) {
    if (alive(target)) throw err
  }
}

async function gone(target: number) {
  const end = Date.now() + 2_000
  while (Date.now() < end) {
    if (!alive(target)) return true
    await Bun.sleep(50)
  }
  return false
}

const agentInfo = {
  name: "code",
  mode: "primary",
  options: {},
  permission: {},
} as Agent.Info

const agents = Agent.Service.of({
  get: () => Effect.succeed(agentInfo),
  list: () => Effect.succeed([agentInfo]),
  defaultInfo: () => Effect.succeed(agentInfo),
  defaultAgent: () => Effect.succeed("code"),
  generate: () => Effect.succeed({ identifier: "code", whenToUse: "", systemPrompt: "" }),
})

const truncate = Truncate.Service.of({
  cleanup: () => Effect.void,
  write: () => Effect.succeed(""),
  output: (text) => Effect.succeed({ content: text as string, truncated: false }),
  limits: () => Effect.succeed({ maxLines: Truncate.MAX_LINES, maxBytes: Truncate.MAX_BYTES }),
})

/** Build the tool against stub Agent/Truncate services; the instance context comes from `it.instance`. */
function build() {
  return Effect.gen(function* () {
    const info = yield* BackgroundProcessTool.pipe(
      Effect.provide(Layer.mergeAll(Layer.succeed(Agent.Service, agents), Layer.succeed(Truncate.Service, truncate))),
    )
    return yield* info.init()
  })
}

function context(sessionID: SessionID) {
  const meta: Array<Record<string, unknown>> = []
  const ctx: Tool.Context = {
    sessionID,
    messageID: MessageID.make("msg_monitor"),
    callID: "call_monitor",
    agent: "code",
    abort: new AbortController().signal,
    messages: [],
    metadata: (input) => Effect.sync(() => void meta.push(input.metadata ?? {})),
    ask: () => Effect.void,
  }
  return { ctx, meta }
}

describe("background_process verify", () => {
  it.instance("returns the stopped receipt and releases a timed-out listener", () =>
    Effect.gen(function* () {
      const test = yield* TestInstance
      const net = yield* Effect.promise(() => import("node:net"))
      const command = yield* Effect.promise(() => script(test.directory, "listen.cjs",
        'const s=require("node:net").createServer();s.listen(0,"127.0.0.1",()=>console.log("port="+s.address().port))'))
      const tool = yield* build()
      const result = yield* tool.execute({ action: "verify", command, timeout: 5000 }, context(SessionID.descending()).ctx)
      expect(result.output).toContain("FAIL (timed out after 5000 ms)")
      expect(result.metadata.status).toBe("stopped")
      const port = Number(result.output.match(/port=(\d+)/)?.[1])
      expect(port).toBeGreaterThan(0)
      yield* Effect.promise(() => new Promise<void>((resolve, reject) => {
        const server = net.createServer()
        server.once("error", reject)
        server.listen(port, "127.0.0.1", () => server.close(err => err ? reject(err) : resolve()))
      }))
    }), 20_000)

  it.instance("requires a successful process exit", () =>
    Effect.gen(function* () {
      const test = yield* TestInstance
      const sessionID = SessionID.descending()
      const { ctx } = context(sessionID)
      const tool = yield* build()
      const good = yield* Effect.promise(() => script(test.directory, "pass.js", 'console.log("build output")'))
      const bad = yield* Effect.promise(() => script(test.directory, "fail.js", 'console.log("misleading pass"); process.exit(7)'))
      const passed = yield* tool.execute({ action: "verify", command: good }, ctx)
      const failed = yield* tool.execute({ action: "verify", command: bad }, ctx)
      expect(passed.output).toContain("PASS (exit code 0)")
      expect(passed.output).toContain("build output")
      expect(failed.output).toContain("FAIL (exit code 7)")
      expect(failed.output).toContain("misleading pass")
    }),
  )
})

describe("project verification", () => {
  it.instance("stops a failed Node test after its output falls idle and retains the exact output", () =>
    Effect.gen(function* () {
      const instance = yield* TestInstance
      const prior = process.env.SOVEREIGN_FAILED_TEST_IDLE_MS
      const previousExperiment = process.env.SOVEREIGN_REPAIR_EXPERIMENT
      const marker = "retained " + "z".repeat(7000)
      const session = SessionID.descending()
      try {
        process.env.SOVEREIGN_FAILED_TEST_IDLE_MS = "300"
        process.env.SOVEREIGN_REPAIR_EXPERIMENT = "focused"
        yield* Effect.promise(async () => {
          await Bun.write(path.join(instance.directory, "probe.test.cjs"), [
            'const {test}=require("node:test"); const fs=require("node:fs");',
            'test("contract check",async()=>{const server=require("node:net").createServer();',
            'await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));',
            'fs.writeFileSync("port",String(server.address().port));',
            'console.log('+ JSON.stringify(marker) +'); throw Error("bad return");});',
          ].join("\n"))
          await Bun.write(path.join(instance.directory,"sovereign.verify.json"), JSON.stringify({test:"node --test probe.test.cjs"}))
        })
        const tool = yield* build()
        const result = yield* tool.execute({action:"verify_project"}, context(session).ctx)
        const check = result.metadata.checks?.[0]
        expect(check?.passed).toBe(false)
        expect(check?.stalled).toBe(true)
        expect(check?.evidence?.kind).toBe("behavior")
        expect(check?.output).toContain("Verification stopped before the command exited")
        expect(check?.outputPath).toBeTruthy()
        const saved = yield* Effect.promise(() => Bun.file(check!.outputPath!).text())
        expect(saved).toContain(marker)
        expect(check?.outputBytes).toBe(Buffer.byteLength(saved))
        yield* Effect.promise(async () => {
          const {createServer} = await import("node:net")
          const port = Number(await Bun.file(path.join(instance.directory,"port")).text())
          await new Promise<void>((resolve,reject) => {
            const server = createServer().once("error",reject)
            server.listen(port,"127.0.0.1",()=>server.close(()=>resolve()))
          })
        })
      } finally {
        if (prior === undefined) delete process.env.SOVEREIGN_FAILED_TEST_IDLE_MS
        else process.env.SOVEREIGN_FAILED_TEST_IDLE_MS = prior
        if (previousExperiment === undefined) delete process.env.SOVEREIGN_REPAIR_EXPERIMENT
        else process.env.SOVEREIGN_REPAIR_EXPERIMENT = previousExperiment
        yield* Effect.promise(() => BackgroundProcess.stopSession(session))
      }
    }), 15000)

  it.instance("runs project build and test commands and stops before browser on failure", () =>
    Effect.gen(function* () {
      const test = yield* TestInstance
      const commands = yield* Effect.promise(async () => {
        await Bun.write(path.join(test.directory, "value.cjs"), "module.exports = 42")
        const build = await script(test.directory, "build.cjs", 'if (require("./value.cjs") !== 42) process.exit(3)')
        const testCommand = await script(test.directory, "test.cjs", 'console.error("first failure"); process.exit(2)')
        const browser = await script(test.directory, "browser.cjs", 'console.log("should never run")')
        await Bun.write(path.join(test.directory, "sovereign.verify.json"), JSON.stringify({ build, test: testCommand, browser }))
        return [build, testCommand]
      })
      const tool = yield* build()
      const { ctx } = context(SessionID.descending())
      const approved: string[] = []
      const result = yield* tool.execute({ action: "verify_project" }, {
        ...ctx,
        ask: (request) => Effect.sync(() => approved.push(...request.patterns)),
      })
      expect(approved).toEqual(commands)
      expect(result.metadata.checks?.map((check) => [check.name, check.passed])).toEqual([["build", true], ["test", false]])
      expect(result.output).toContain("first failure")
      const file = path.join(test.directory, "sovereign.verify.json")
      yield* Effect.promise(async () => {
        const checks = await Bun.file(file).json()
        await Bun.write(file, JSON.stringify({ success: checks }))
      })
      approved.length = 0
      const nested = yield* tool.execute({ action: "verify_project" }, {
        ...ctx,
        ask: (request) => Effect.sync(() => approved.push(...request.patterns)),
      })
      expect(approved).toEqual(commands)
      expect(nested.metadata.checks?.map((check) => [check.name, check.passed])).toEqual([["build", true], ["test", false]])
      expect(nested.output).toContain("first failure")
    }),
  )
})

describe("background_process stop_all", () => {
  it.instance("retains input for a service until stopped and verifies its port by binding", () =>
    Effect.gen(function* () {
      const test = yield* TestInstance
      const sessionID = SessionID.descending()
      const tool = yield* build()
      const { ctx } = context(sessionID)
      const probe = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("other") })
      const port = probe.port!
      yield* Effect.promise(() => probe.stop(true))
      const command = yield* Effect.promise(() => script(test.directory, "stdin.cjs", `
        const http = require("node:http")
        const server = http.createServer((req, res) => res.end("alive"))
        process.stdin.resume()
        process.stdin.on("end", () => server.close(() => process.exit(0)))
        server.listen(${port}, "127.0.0.1")
      `, "node"))
      const empty = yield* tool.execute({ action: "stop_all" }, ctx)
      expect(empty.output).not.toContain("PASS")
      try {
        const started = yield* tool.execute({ action: "start", command, ready: { port, timeout: 5000 } }, ctx)
        const id = started.metadata.processID!
        yield* Effect.sleep("300 millis")
        expect(yield* Effect.promise(async () => (await fetch("http://127.0.0.1:" + port)).text())).toBe("alive")
        const stopped = yield* tool.execute({ action: "stop", id }, ctx)
        expect(stopped.output).toContain("Listener released: yes")
        const current = yield* Effect.promise(() => BackgroundProcess.get(id))
        expect(current?.ready).toBe(false)
        const replacement = Bun.serve({ port, hostname: "127.0.0.1", fetch: () => new Response("other") })
        try {
          const cleanup = yield* tool.execute({ action: "stop_all" }, ctx)
          expect(cleanup.output).toContain("FAIL")
          expect(cleanup.output).toContain("port " + port)
          expect(yield* Effect.promise(async () => (await fetch("http://127.0.0.1:" + port)).text())).toBe("other")
        } finally {
          yield* Effect.promise(() => replacement.stop(true))
        }
      } finally {
        yield* Effect.promise(() => BackgroundProcess.stopSession(sessionID))
      }
    }),
  )

  it.instance("stops only processes owned by the caller", () =>
    Effect.gen(function* () {
      const test = yield* TestInstance
      const owner = SessionID.descending()
      const other = SessionID.descending()
      const tool = yield* build()
      const command = yield* Effect.promise(() =>
        script(test.directory, "stay.cjs", 'setInterval(() => {}, 1000)'),
      )
      try {
        const owned = yield* tool.execute({ action: "start", command }, context(owner).ctx)
        const foreign = yield* tool.execute({ action: "start", command }, context(other).ctx)
        const result = yield* tool.execute({ action: "stop_all" }, context(owner).ctx)
        expect(result.output).toContain("PASS")
        expect(result.output).toContain(owned.metadata.processID!)
        expect(result.output).not.toContain(foreign.metadata.processID!)
        const live = yield* Effect.promise(() => BackgroundProcess.get(foreign.metadata.processID!))
        expect(live?.status).toBe("running")
      } finally {
        yield* Effect.promise(() => Promise.all([BackgroundProcess.stopSession(owner), BackgroundProcess.stopSession(other)]))
      }
    }),
  )
})

describe("background_process monitor", () => {
  it.instance(
    "returns the output of a process that exits",
    () =>
      Effect.gen(function* () {
        const test = yield* TestInstance
        const sessionID = SessionID.descending()
        const command = yield* Effect.promise(() =>
          script(test.directory, "monitor-exit.mjs", `console.log("one")\nconsole.log("two")\nconsole.log("three")\n`),
        )
        const tool = yield* build()
        const { ctx, meta } = context(sessionID)

        try {
          const result = yield* tool.execute({ action: "monitor", command }, ctx)

          expect(result.metadata.reason).toBe("exit")
          expect(result.metadata.status).toBe("exited")
          expect(result.metadata.lines).toBe(3)
          expect(result.output).toContain("one")
          expect(result.output).toContain("two")
          expect(result.output).toContain("three")
          expect(result.output).toContain("monitor stopped")
          expect(result.output).toContain(result.metadata.processID ?? "missing")
          expect(meta.some((item) => String(item["output"]).includes("three"))).toBe(true)
        } finally {
          yield* Effect.promise(() => BackgroundProcess.stopSession(sessionID))
        }
      }),
    30_000,
  )

  it.instance(
    "finalizes when a descendant holds the stdio pipes",
    () =>
      Effect.gen(function* () {
        const test = yield* TestInstance
        const sessionID = SessionID.descending()
        // The command hands its stdio to a grandchild that outlives it, so the
        // pipes never close. `status`/`monitor` must still observe the exit
        // instead of reporting the dead parent as running until the cap. The
        // grandchild records its pid because `stopSession` drops the terminal
        // record without signalling the inherited pipes, so the test reaps it.
        const pidfile = path.join(test.directory, "monitor-orphan.pid")
        const command = yield* Effect.promise(() =>
          script(
            test.directory,
            "monitor-orphan.mjs",
            `import { spawn } from "node:child_process"\n` +
              `import { writeFileSync } from "node:fs"\n` +
              `const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "inherit" })\n` +
              `writeFileSync(${JSON.stringify(pidfile)}, String(child.pid))\n` +
              `child.unref()\n` +
              `console.log("launched")\n`,
          ),
        )
        const tool = yield* build()
        const { ctx } = context(sessionID)

        try {
          const result = yield* tool.execute({ action: "monitor", command, timeout: 5000 }, ctx)

          expect(result.metadata.reason).toBe("exit")
          expect(result.metadata.status).toBe("exited")
          expect(result.output).toContain("launched")
        } finally {
          yield* Effect.promise(() => BackgroundProcess.stopSession(sessionID))
          yield* Effect.promise(() => reap(pidfile))
        }
        // `stopSession` drops the terminal record without signalling the
        // inherited pipes, so the reap above is what stops the orphan.
        const orphan = yield* Effect.promise(() => read(pidfile))
        if (!orphan) throw new Error("the orphan did not record its pid")
        expect(yield* Effect.promise(() => gone(orphan))).toBe(true)
      }),
    30_000,
  )

  it.instance(
    "caps captured lines and leaves the process running",
    () =>
      Effect.gen(function* () {
        const test = yield* TestInstance
        const sessionID = SessionID.descending()
        const command = yield* Effect.promise(() =>
          script(
            test.directory,
            "monitor-lines.mjs",
            `for (let i = 1; i <= 250; i++) console.log("line " + i)\nsetInterval(() => {}, 1000)\n`,
          ),
        )
        const tool = yield* build()
        const { ctx } = context(sessionID)
        let id: BackgroundProcess.ID | undefined

        try {
          const result = yield* tool.execute({ action: "monitor", command }, ctx)
          id = result.metadata.processID
          if (!id) throw new Error("monitor did not return a process id")

          expect(result.metadata.reason).toBe("lines")
          expect(result.metadata.lines).toBe(200)
          expect(result.output).toContain("line 250")
          expect(result.output).toContain("line 51")
          expect(result.output).not.toContain("line 50\n")
          expect(result.output).toContain("200-line cap")
          const list = yield* Effect.promise(() => BackgroundProcess.list({ sessionID }))
          expect(list.map((item) => item.id)).toContain(id)
        } finally {
          const stopped = id
          if (stopped) yield* Effect.promise(() => BackgroundProcess.stop(stopped))
          yield* Effect.promise(() => BackgroundProcess.stopSession(sessionID))
        }
      }),
    30_000,
  )

  it.instance(
    "raises a sub-floor timeout to the wall-time floor",
    () =>
      Effect.gen(function* () {
        const test = yield* TestInstance
        const sessionID = SessionID.descending()
        const command = yield* Effect.promise(() =>
          script(test.directory, "monitor-time.mjs", `console.log("started")\nsetInterval(() => {}, 1000)\n`),
        )
        const tool = yield* build()
        const { ctx } = context(sessionID)
        const start = Date.now()
        let id: BackgroundProcess.ID | undefined

        try {
          // `timeout` is clamped to 5_000..600_000 ms, so 1500 ms runs to the 5-second floor.
          const result = yield* tool.execute({ action: "monitor", command, timeout: 1500 }, ctx)
          const elapsed = Date.now() - start
          id = result.metadata.processID
          if (!id) throw new Error("monitor did not return a process id")

          expect(result.metadata.reason).toBe("time")
          expect(result.metadata.status).toBe("running")
          expect(result.output).toContain("started")
          expect(result.output).toContain("5000 ms wall-time cap")
          expect(elapsed).toBeGreaterThanOrEqual(4_500)
          const list = yield* Effect.promise(() => BackgroundProcess.list({ sessionID }))
          expect(list.map((item) => item.id)).toContain(id)
        } finally {
          const stopped = id
          if (stopped) yield* Effect.promise(() => BackgroundProcess.stop(stopped))
          yield* Effect.promise(() => BackgroundProcess.stopSession(sessionID))
        }
      }),
    30_000,
  )

  it.instance(
    "surfaces a non-zero exit",
    () =>
      Effect.gen(function* () {
        const test = yield* TestInstance
        const sessionID = SessionID.descending()
        const command = yield* Effect.promise(() =>
          script(
            test.directory,
            "monitor-fail.mjs",
            `console.log("compiling")\nconsole.error("boom: build failed")\nprocess.exit(2)\n`,
          ),
        )
        const tool = yield* build()
        const { ctx } = context(sessionID)

        try {
          const result = yield* tool.execute({ action: "monitor", command }, ctx)

          expect(result.metadata.reason).toBe("exit")
          expect(result.metadata.status).toBe("failed")
          expect(result.output).toContain("compiling")
          expect(result.output).toContain("boom: build failed")
        } finally {
          yield* Effect.promise(() => BackgroundProcess.stopSession(sessionID))
        }
      }),
    30_000,
  )
})
