import { expect, spyOn, test } from "bun:test"
import { createHash } from "node:crypto"
import { EventEmitter } from "node:events"
import { existsSync } from "node:fs"
import { open, readFile, writeFile } from "node:fs/promises"
import * as http from "node:http"
import path from "node:path"
import { Readable } from "node:stream"
import { fileURLToPath } from "node:url"
import { Effect } from "effect"
import { ModelV2 } from "@opencode-ai/core/model"
import { ProviderV2 } from "@opencode-ai/core/provider"
import { MessageID, SessionID } from "@/session/schema"
import { checkContract, projectedSource } from "@/kilocode/sovereign/check-contract"
import { confinedWorkers } from "@/kilocode/sovereign/confined-workers"
import { packageOutput } from "@/kilocode/sovereign/packages"
import * as checkpoints from "@/kilocode/sovereign/worker-checkpoint"
import * as processRunner from "@/kilocode/sovereign/process"
import type { WorkerPlan } from "@/kilocode/sovereign/worker-scope"
import type { Tool } from "@/tool/tool"
import { provideTestInstance } from "../fixture/fixture"

const plugin =
  process.env.SOVEREIGN_PARALLEL_MODULE ??
  fileURLToPath(new URL("../../../../../plugins/parallel.mjs", import.meta.url))
const checkedFile = "level.mjs"
const checkFile = "level-check.mjs"
const source = (level: number) => "export const level = " + level + "\n"
const publicCheck = [
  'import { test } from "node:test"',
  'import assert from "node:assert/strict"',
  'import { level } from "./level.mjs"',
  'test("available", () => assert.equal(level >= 0, true))',
  'test("stages", () => {',
  "  assert.equal(level >= 1, true)",
  "  assert.equal(level >= 2, true)",
  "  assert.equal(level >= 3, true)",
  "})",
].join("\n")
const revision = (level: number) =>
  createHash("sha256")
    .update(JSON.stringify({ [checkedFile]: source(level), [checkFile]: publicCheck }))
    .digest("hex")

test
  .skipIf(process.platform !== "linux" || !existsSync(plugin))
  .each([
    "distinct rejected edits",
    "equivalent edit outcomes",
    "varying runtime messages",
    "last scheduled rejection",
    "promoted continuation",
    "different draft author",
    "equal promoted progress",
    "equal starter progress",
    "Stop",
    "provider denial",
  ])("resumed scoped repair with %s", async (scenario) => {
  await using project = await packageOutput()
  const plan: WorkerPlan = {
    branches: [
      { name: "level", request: "Implement level", files: [checkedFile], context: [checkFile] },
      { name: "ready", request: "Implement ready", files: ["ready.mjs"], context: ["ready-check.mjs"] },
    ],
    plans: { level: ["node", "--test", checkFile], ready: ["node", "ready-check.mjs"] },
    checks: { gate: ["node", "--test", checkFile], behavior: ["node", "ready-check.mjs"] },
  }
  const starter = scenario === "equal starter progress" ? source(2) + "// original" : source(-1)
  for (const [name, text] of Object.entries({
    [checkedFile]: starter,
    [checkFile]: publicCheck,
    "ready.mjs": "export const ready = false",
    "ready-check.mjs": "import { ready } from './ready.mjs'; if (!ready) throw Error('unready')",
    suite: JSON.stringify({
      suite: "custom",
      models: ["ollama/small", "ollama/large"],
      strongest: "ollama/large",
      autoEscalation: true,
    }),
  }))
    await writeFile(path.join(project.root, name), text)

  // Run only the two test-authored scripts against the controller's disposable candidate.
  using verifier = spyOn(processRunner, "run").mockImplementation(async (dir, request, signal) => {
    if (request.op !== "verify") throw Error("unexpected verification")
    const command = request.args.join(" ")
    const args =
      command === "--test " + checkFile
        ? ["--test-reporter=tap", checkFile]
        : command === "ready-check.mjs"
          ? ["ready-check.mjs"]
          : undefined
    if (!args) throw Error("unexpected check")
    const outputPath = path.join(dir.target, "check.log")
    await using log = await open(outputPath, "wx")
    const child = Bun.spawn(["node", ...args], { cwd: dir.target, signal, stdout: log.fd, stderr: log.fd })
    const result = { exit: await child.exited, output: await readFile(outputPath, "utf8") }
    signal.throwIfAborted()
    const contract = result.exit
      ? await checkContract("node " + command, result.output, dir.target, projectedSource(dir.handle.fd))
      : undefined
    return {
      ...result,
      contract,
      outputPath,
      byteLength: result.output.length,
      truncated: false,
      returnedLines: result.output.split("\n").length,
    }
  })

  using checkpoint = spyOn(checkpoints, "applyCheckpoint").mockImplementation(
    async (_root, _fd, _entries, outputs, check) => {
      expect(check).toBe(true)
      expect(Object.keys(outputs)).toEqual([])
    },
  )

  let promoted = false
  let resumed = false
  const captures: {
    file: string
    kind: string
    candidate?: string
    text?: string
    rejected: { candidate: string; baseCandidate: string; regression: string }[]
    scoped: boolean
  }[] = []
  // Capture the real serialized proposal before any socket is opened.
  using transport = spyOn(http, "request").mockImplementation(((
    url: URL,
    _options: unknown,
    respond: (response: Readable & { statusCode: number }) => void,
  ) => {
    if (url.hostname !== "worker.invalid") throw Error("unexpected test endpoint")
    return Object.assign(new EventEmitter(), {
      end(body: string) {
        const payload = JSON.parse(body)
        const req = JSON.parse(payload.messages[1].content)
        let reply
        if (payload.format.properties.criteria) reply = { criteria: [] }
        else if (payload.format.properties.cause)
          reply = {
            expected: "all stages",
            observed: "partial completion",
            cause: "level is too low",
            changes: [{ path: checkedFile, line: 1, change: "adjust level" }],
          }
        else {
          const [file] = req.allowedPaths
          const kind = req.priorAttempt ? "independent" : "proposal"
          const text =
            req.editableSources?.[0].lines.map((line: [number, string]) => line[1]).join("\n") ??
            req.files?.find((entry: { path: string }) => entry.path === file)?.text
          const candidate = req.currentCandidate ?? req.recovery?.currentCandidate
          const rejected = req.previousChecks ?? req.recovery?.previousChecks ?? []
          const scoped = JSON.stringify(payload.format.properties.files.items).match(/"regions"|"edits"/) !== null
          if (resumed) captures.push({ file, kind, candidate, text, rejected, scoped })
          let next = 2
          if (kind === "independent") next = -2
          else if (resumed && scenario !== "last scheduled rejection") next = captures.length === 1 ? 1 : 0
          if (["promoted continuation", "different draft author", "equal promoted progress"].includes(scenario)) {
            if (promoted) next = scenario === "equal promoted progress" ? 2 : 0
            else next = (payload.model === "large") === (scenario !== "different draft author") ? 2 : -1
          }
          let content = file === checkedFile ? source(next) : "export const ready = true"
          // A fresh spelling at the same anchor still gets verified. It produces the same public loss.
          if (resumed && scenario === "equivalent edit outcomes" && kind === "proposal")
            content = source(1).trimEnd() + " // variant " + captures.length + "\n"
          if (resumed && scenario === "varying runtime messages" && kind === "proposal") {
            // Each proposal reaches the same failed check with a different diagnostic.
            // Repeat the last value so even a regressed controller releases the test.
            content = "export const level = {valueOf() { throw Error('variant " + Math.min(captures.length, 16) + "') }}"
          }
          reply = {
            files: [
              req.editableSources
                ? { path: file, regions: [{ startLine: 1, lineCount: 1, replacementText: content.trimEnd() }] }
                : { path: file, content },
            ],
          }
        }
        const line = JSON.stringify({ done: true, done_reason: "stop", message: { content: JSON.stringify(reply) } })
        respond(Object.assign(Readable.from([Buffer.from(line + "\n")]), { statusCode: 200 }))
      },
    })
  }) as typeof http.request)

  const saved = { module: process.env.SOVEREIGN_PARALLEL_MODULE, suite: process.env.SOVEREIGN_AUTO_SWITCH_FILE }
  try {
    process.env.SOVEREIGN_PARALLEL_MODULE = plugin
    process.env.SOVEREIGN_AUTO_SWITCH_FILE = path.join(project.root, "suite")
    await provideTestInstance({
      directory: project.root,
      fn: async () => {
        const stop = new AbortController()
        let revoked = false
        const sessionID = SessionID.descending()
        const ctx: Tool.Context = {
          sessionID,
          messageID: MessageID.ascending(),
          agent: "code",
          messages: [
            {
              info: {
                role: "user",
                id: MessageID.ascending(),
                sessionID,
                agent: "code",
                time: { created: Date.now() },
                model: { providerID: ProviderV2.ID.make("ollama"), modelID: ModelV2.ID.make("small") },
              },
              parts: [],
            },
          ],
          abort: AbortSignal.any([stop.signal, AbortSignal.timeout(10000)]),
          ask: () => Effect.void,
          metadata: () => Effect.void,
          filesystem: {
            root: project.root,
            read: () => true,
            packageWrite: () => true,
            choose: () => Effect.succeed(""),
          },
          extra: {
            model: { providerID: "ollama", id: "small" },
            sovereignOllama: { baseURL: "http://worker.invalid" },
            verifyWorkerAuthority: async (stage: string) => {
              if (stage !== "provider" || !resumed || !captures.length) return
              if (scenario === "Stop") {
                revoked = true
                stop.abort()
              }
              if (scenario === "provider denial") {
                revoked = true
                throw Error("operator denied")
              }
            },
            workerCatalog: {
              small: { id: "small", context: 12000 },
              large: { id: "large", context: 12000 },
            },
          },
        }
        const first = await Effect.runPromise(confinedWorkers(ctx, plan))
        expect(first.metadata.parallel.workers.map((w) => w.branch)).toEqual(["ready"])
        expect(first.metadata.parallel.resumable).toBe(true)
        if (["promoted continuation", "different draft author", "equal promoted progress"].includes(scenario)) {
          promoted = true
          const upper = { ...ctx, extra: { ...ctx.extra, model: { providerID: "ollama", id: "large" } } }
          const fresh = await Effect.runPromise(confinedWorkers(upper, plan))
          expect(fresh.metadata.parallel.resumable).toBe(true)
          resumed = true
          const continued = await Effect.runPromise(confinedWorkers(upper, plan, undefined, true))
          const expected = scenario === "different draft author" ? 0 : 2
          const firstFailedBranch = captures.find(row => row.file === checkedFile)
          expect(firstFailedBranch?.candidate).toBe(revision(expected))
          expect(firstFailedBranch?.text).toBe(source(expected))
          const events = await readFile(continued.metadata.parallel.receipt, "utf8")
          expect(events.includes('"phase":"handoff-draft-check"')).toBe(scenario === "promoted continuation")
          expect(await readFile(path.join(project.root, checkedFile), "utf8")).toBe(starter)
          return
        }
        resumed = true
        const resume = () => confinedWorkers(ctx, plan, undefined, true)
        if (scenario === "Stop" || scenario === "provider denial") {
          expect((await Effect.runPromiseExit(resume()))._tag).toBe("Failure")
          expect(revoked).toBe(true)
          expect(captures).toHaveLength(1)
          expect(await readFile(path.join(project.root, checkedFile), "utf8")).toBe(starter)
          return
        }
        const last = await Effect.runPromise(resume())
        expect(last.metadata.parallel.resumable).toBe(false)
        expect(captures.every((r) => r.file === checkedFile)).toBe(true)
        const events = (await readFile(last.metadata.parallel.receipt, "utf8"))
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line))
        expect(events.some((row) => row.phase === "reused" && row.branch === "ready")).toBe(true)
        const fresh = captures.findIndex((r) => r.kind === "independent")
        const paired = (level: number, base = revision(2)) =>
          captures.findIndex(
            (r) =>
              r.kind === "proposal" &&
              r.scoped &&
              r.candidate === revision(2) &&
              r.text === source(2) &&
              r.rejected.some(
                (row) => row.baseCandidate === base && row.candidate === revision(level) && row.regression,
              ),
          )
        if (scenario === "varying runtime messages") {
          expect(captures.length).toBeLessThan(16)
          expect(captures.filter(r => r.kind === "proposal").length).toBeGreaterThan(1)
        } else if (scenario === "equal starter progress") {
          expect(captures.map((r) => r.kind)).toEqual(["proposal", "independent"])
        } else if (scenario === "equivalent edit outcomes") {
          expect(captures.map((r) => r.kind)).toEqual(["proposal", "proposal", "independent", "proposal"])
          expect(events.filter((row) => row.phase === "retained-progress")).toHaveLength(4)
        } else if (scenario === "last scheduled rejection") {
          expect(fresh).toBe(1)
          expect(paired(-2, revision(-1))).toBeGreaterThan(fresh)
          expect(captures).toHaveLength(3)
        } else {
          expect(
            events.some(
              (row) =>
                row.phase === "retained-progress" && row.retained === revision(2) && row.rejected === revision(1),
            ),
          ).toBe(true)
          expect(paired(1)).toBeGreaterThan(0)
          // Same assertion message, different public lines and rejected revisions.
          expect(paired(0)).toBeGreaterThan(paired(1))
          expect(fresh).toBeGreaterThan(paired(0))
          expect(captures[fresh].text).toBe(starter)
          expect(paired(-2, revision(-1))).toBeGreaterThan(fresh)
          expect(captures).toHaveLength(5)
        }
        const count = captures.length
        expect((await Effect.runPromise(resume())).metadata.parallel.receipt).toBe(last.metadata.parallel.receipt)
        expect(captures).toHaveLength(count)
        expect(await readFile(path.join(project.root, checkedFile), "utf8")).toBe(starter)
      },
    })
  } finally {
    for (const [key, value] of Object.entries({
      SOVEREIGN_PARALLEL_MODULE: saved.module,
      SOVEREIGN_AUTO_SWITCH_FILE: saved.suite,
    })) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
})
