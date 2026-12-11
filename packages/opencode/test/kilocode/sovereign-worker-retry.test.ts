import { expect, test } from "bun:test"
import { readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { Effect } from "effect"
import { ProviderV2 } from "@opencode-ai/core/provider"
import { ModelV2 } from "@opencode-ai/core/model"
import { provideTestInstance } from "../fixture/fixture"
import { MessageID, PartID, SessionID } from "@/session/schema"
import { packageOutput } from "@/kilocode/sovereign/packages"
import { confinedWorkers, type WorkerPublication } from "@/kilocode/sovereign/confined-workers"
import type { Tool } from "@/tool/tool"
import { draftPage, type WorkerPlan } from "@/kilocode/sovereign/worker-scope"

test("private source pages preserve a long line and successive Unicode characters", () => {
  const text = "x".repeat(3199) + "\u{1f680}" + "z".repeat(4000)
  const first = draftPage(text, 0)
  const second = draftPage(text, first.nextOffset!)
  const third = draftPage(text, second.nextOffset!)
  expect(first.text + second.text + third.text).toBe(text)
  expect(() => draftPage(text, 3200)).toThrow("character boundary")
  expect(() => draftPage(text, text.length + 1)).toThrow("outside")
})

test.if(!!process.env.SOVEREIGN_WORKSPACE_SOCKET)(
  "failed scoped proposals and integration checks can resume without publishing partial changes",
  async () => {
    await using project = await packageOutput()
    await using config = await packageOutput()
    const env = {
      module: process.env.SOVEREIGN_PARALLEL_MODULE,
      suite: process.env.SOVEREIGN_AUTO_SWITCH_FILE,
      idle: process.env.SOVEREIGN_FAILED_TEST_IDLE_MS,
    }
    let phase = 0
    const diagnoses: { phase: number; publicCheck: boolean }[] = []
    const acceptanceCalls: number[] = []
    const plannedProposals: number[] = []
    const independentRequests: {
      phase: number
      model: string
      seed: string
      evidenceKeys: string[]
      think: boolean
    }[] = []
    const requests: {
      phase: number
      branch: string
      model: string
      think: boolean
      repair: boolean
      diagnostic: string
      previousAttempt?: {candidate: string; feedback: string}
      input: string
      rejected?: unknown
      parserLine?: { original: string; caret: string; line: number }
      tail?: { startLine: number; endLine: number }
      previous?: { failure: string }[]
      publicInputs?: string[]
      checkedSourceRevision?: string
    }[] = []
    const api = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(req) {
        const body = await req.json()
        const request = JSON.parse(body.messages[1].content)
        if (body.format?.properties?.criteria) {
          acceptanceCalls.push(phase)
          const row = {
            source: request.publicReferences[0].path,
            line: 1,
            target: request.allowedPaths[0],
            observable: "the published check passes",
            design: "preserve the exported function",
          }
          return new Response(
            JSON.stringify({
              message: { content: JSON.stringify({ criteria: [row, { ...row, source: "outside.mjs" }] }) },
              done: true,
              done_reason: "stop",
            }) + "\n",
          )
        }
        if (request.acceptancePlan) {
          expect(request.acceptancePlan).toHaveLength(1)
          expect(request.acceptancePlan[0].source).not.toBe("outside.mjs")
          plannedProposals.push(phase)
        }
        if (body.format?.properties?.cause) {
          diagnoses.push({
            phase,
            publicCheck: request.publicCheck?.some((f: { path: string }) => f.path === "quantity-check.mjs"),
          })
          const path = request.checkedSource[0].path
          return new Response(
            JSON.stringify({
              message: {
                content: JSON.stringify({
                  expected: "checked value",
                  observed: "earlier value",
                  cause: "implementation returns an earlier value",
                  changes: [{ path, line: 1, change: "correct implementation" }],
                }),
              },
              done: true,
              done_reason: "stop",
            }) + "\n",
          )
        }
        const [file] = request.allowedPaths
        const branch = file.split(".")[0]
        const repair =
          typeof request.recovery?.currentCandidate === "string" &&
          request.recovery.currentCandidate === request.recovery.latestCheck.snapshot
        requests.push({
          phase,
          branch,
          model: body.model,
          think: body.think,
          repair,
          diagnostic: request.previousFailure,
          previousAttempt: request.previousAttempt,
          input: request.files?.find((entry: { path: string }) => entry.path === file)?.text,
          rejected: request.recovery?.rejectedEdit,
          parserLine: request.parserLine,
          tail: request.sourceTail,
          previous: request.previousChecks ?? request.recovery?.previousChecks,
          publicInputs: request.editableSources?.map((s: { path: string }) => s.path),
          checkedSourceRevision: request.currentCandidate,
        })
        const name = branch === "right" && phase === 0 ? "outside.mjs" : file
        if (request.priorAttempt)
          independentRequests.push({
            phase,
            model: body.model,
            think: body.think,
            seed: request.files.find((entry: { path: string }) => entry.path === file)?.text,
            evidenceKeys: Object.keys(request.priorAttempt).sort(),
          })
        const content =
          (phase === 20 && (branch === "right" || body.model === "native-small")) || (phase === 22 && branch === "right")
            ? "still pending" :
          phase === 4 ? "private draft " + branch : phase < 2 && branch === "right" ? "valid pending" : "valid final"
        const attempt = requests.filter((r) => r.phase === phase && r.branch === branch).length
        const quantity = phase === 13 ? 1 : phase === 14 ? 3 : attempt === 1 ? 0 : 5
        const proposal =
          phase === 23 && branch === "quantity"
            ? request.editableSources
              ? { path: file, regions: [{ startLine: 1, lineCount: 1, replacementText:
                attempt === 2 ? "    export const value = 3;" : "export const value = 5;" }] }
              : { path: file, content: "export const value = 3;" }
            : phase >= 16 && phase <= 19 && branch === "quantity"
            ? request.priorAttempt
              ? { path: file, content: "export const value = " + (phase === 19 ? 5 : 4) + ";" }
              : request.editableSources
                ? { path: file, regions: [{ startLine: 1, lineCount: 1, replacementText: "export const value = 3;" }] }
                : { path: file, content: "export const value = 3;" }
            : phase >= 13 && phase <= 15 && branch === "quantity"
              ? request.editableSources
                ? {
                    path: file,
                    regions: [
                      { startLine: 1, lineCount: 1, replacementText: "export const value = " + quantity + ";" },
                    ],
                  }
                : { path: file, content: "export const value = " + quantity + ";" }
              : phase === 11 && branch === "quantity"
                ? attempt === 1
                  ? { path: file, content: "// existing helper\nexport const value = 4;\n// another helper" }
                  : request.editableSource
                    ? { path: file, startLine: 2, lineCount: 1, replacementText: "export const value = 5;" }
                    : {
                        path: file,
                        edits: [{ oldString: "throw Error('quantity not computed')", newString: "wrong file" }],
                      }
                : phase === 10 && branch === "quantity"
                  ? { path: file, edits: [{ oldString: "value = 9", newString: "value = 5" }] }
                  : phase === 8 && branch === "quantity"
                    ? request.sourceTail
                      ? {
                          path: file,
                          startLine: request.sourceTail.startLine,
                          endLine: request.sourceTail.endLine,
                          replacementText: request.sourceTail.original + "\n}",
                        }
                      : {
                          path: file,
                          content: "// unit\n".repeat(24) + "export let value = 0;\nif (true) {\nvalue = 5;",
                        }
                    : phase === 9 && branch === "quantity"
                      ? attempt === 1
                        ? { path: file, content: "export const value = 4;" }
                        : { path: file, edits: [{ oldString: "4", newString: attempt === 2 ? "(" : "5" }] }
                      : phase === 6 && branch === "quantity"
                        ? request.parserLine
                          ? {
                              path: file,
                              line: request.parserLine.line,
                              replacementLine: "export const value = (3 + 2);",
                            }
                          : { path: file, content: "export const value = (3 + 2));" }
                        : phase === 7 && branch === "quantity"
                          ? request.editableSources
                            ? {
                                path: file,
                                regions: [{ startLine: 1, lineCount: 1, replacementText: "export const value = 5;" }],
                              }
                            : { path: file, content: "export const value = " + (attempt === 1 ? "4" : "5") + ";" }
                          : phase === 0 && branch === "left"
                            ? attempt === 1
                              ? { path: file, content: "seed seed" }
                              : {
                                  path: file,
                                  edits: [{ oldString: attempt === 2 ? "seed" : "seed seed", newString: content }],
                                }
                            : {
                                path: name,
                                content:
                                  phase === 3 && branch === "left" && attempt < 4
                                    ? "failed contract " + attempt
                                    : content,
                              }
        return new Response(
          JSON.stringify({
            message: { content: JSON.stringify({ files: [proposal] }) },
            done: true,
            done_reason: "stop",
          }) + "\n",
        )
      },
    })
    try {
      process.env.SOVEREIGN_PARALLEL_MODULE = fileURLToPath(
        new URL("../../../../../plugins/parallel.mjs", import.meta.url),
      )
      process.env.SOVEREIGN_AUTO_SWITCH_FILE = path.join(config.root, "suite")
      await writeFile(
        process.env.SOVEREIGN_AUTO_SWITCH_FILE,
        JSON.stringify({
          suite: "custom",
          models: ["ollama/small", "ollama/large"],
          strongest: "ollama/large",
          autoEscalation: true,
          thinkMode: false,
        }),
      )
      const branches = ["left", "right"].map((name) => ({
        name,
        request: "Implement " + name,
        files: [name + ".txt"],
        context: [name + ".mjs", "both.mjs"],
      }))
      const plan: WorkerPlan = {
        branches,
        plans: { left: ["node", "left.mjs"], right: ["node", "right.mjs"] },
        checks: { gate: ["node", "both.mjs"], behavior: ["node", "both.mjs"] },
      }
      for (const b of branches) {
        await writeFile(path.join(project.root, b.files[0]), b.name)
        await writeFile(
          path.join(project.root, b.name + ".mjs"),
          "import fs from 'node:fs'; if(!fs.readFileSync('" +
            b.files[0] +
            "','utf8').includes('valid'))process.exit(1)",
        )
      }
      await writeFile(
        path.join(project.root, "both.mjs"),
        "import fs from 'node:fs'; if(!['left.txt','right.txt'].every(f=>fs.readFileSync(f,'utf8')==='valid final'))process.exit(1)",
      )
      await provideTestInstance({
        directory: project.root,
        fn: async () => {
          const ctx: Tool.Context = {
            sessionID: SessionID.descending(),
            messageID: MessageID.ascending(),
            agent: "code",
            messages: [],
            abort: AbortSignal.timeout(30_000),
            ask: () => Effect.void,
            metadata: () => Effect.void,
            filesystem: {
              root: project.root,
              read: () => true,
              packageWrite: () => true,
              choose: () => Effect.succeed(""),
            },
            extra: {
              model: { id: "small", providerID: "ollama" },
              sovereignOllama: { baseURL: api.url.href },
              verifyWorkerAuthority: async () => {},
              workerCatalog: {
                small: { id: "native-small", context: 12288 },
                large: { id: "native-large", context: 12288 },
              },
            },
          }
          const limited = {
            ...ctx,
            extra: {
              ...ctx.extra,
              workerCatalog: {
                small: { id: "native-small", context: 64 },
                large: { id: "native-large", context: 64 },
              },
            },
          }
          const oversized = await Effect.runPromise(confinedWorkers(limited, plan))
          expect(oversized.metadata.parallel.resumable).toBe(false)
          expect(oversized.output).toContain("no room for a reply")
          expect(oversized.output).toContain("checkpoint " + oversized.metadata.parallel.checkpoint)
          expect(oversized.output).toContain("left.txt, right.txt")
          expect(oversized.output).toContain("paged read")
          expect(requests).toHaveLength(0)
          const execute = () => Effect.runPromise(confinedWorkers(ctx, plan, undefined, phase > 0))
          const failed = await execute()
          expect(failed.metadata.parallel.status).toBe("branch-failed")
          expect(failed.output).toContain("outside this branch")
          expect(failed.output).toContain("resumeParallel=true")
          const repairedAttempts = requests.filter((row) => row.branch === "left")
          expect(repairedAttempts.map((row) => row.repair)).toEqual([false, true, true])
          expect(repairedAttempts.at(-1)?.diagnostic).toContain("matches multiple locations")
          expect(repairedAttempts.at(-1)?.diagnostic).toContain("complete corrected content")
          expect(repairedAttempts.at(-1)?.rejected).toMatchObject({
            path: "left.txt",
            oldString: "seed",
            index: 0,
            reason: "matches multiple locations",
          })
          expect(requests.filter((row) => row.branch === "right").every((row) => row.rejected === undefined)).toBe(true)
          expect(await readFile(path.join(project.root, "left.txt"), "utf8")).toBe("left")
          phase = 1
          await writeFile(path.join(project.root, "right.txt"), "separate parent edit")
          const integration = await execute()
          expect(integration.metadata.parallel.status).toBe("integration-failed")
          expect(await readFile(path.join(project.root, "right.txt"), "utf8")).toBe("separate parent edit")
          expect(await readFile(integration.metadata.parallel.receipt, "utf8")).toContain('"phase":"retained-check"')
          expect(requests.filter((r) => r.phase === 1).map((r) => r.branch)).toEqual(["right"])
          phase = 2
          const repaired = await execute()
          expect(repaired.metadata.parallel.status).toBe("passed")
          expect(await readFile(path.join(project.root, "right.txt"), "utf8")).toBe("valid final")
          expect(
            requests
              .filter((r) => r.phase === 2)
              .map((r) => r.branch)
              .sort(),
          ).toEqual(["left", "right"])
          expect(requests.every((r) => r.think === false)).toBe(true)
          expect(requests.map((r) => r.model)).toContain("native-large")
          for (const [parent, tier, expected] of [
            ["large", "lower", "native-small"],
            ["small", "higher", "native-large"],
          ] as const) {
            const context = { ...ctx, extra: { ...ctx.extra, model: { id: parent, providerID: "ollama" } } }
            const before = requests.length
            const result = await Effect.runPromise(
              confinedWorkers(context, plan, [
                { name: "left", tier, reason: "Test eligible tier" },
                { name: "right", tier: "same" },
              ]),
            )
            expect(result.metadata.parallel.status).toBe("passed")
            expect(requests.slice(before).find((r) => r.branch === "left")?.model).toBe(expected)
            expect(requests.slice(before).find((r) => r.branch === "right")?.model).toBe("native-" + parent)
          }
          const before = requests.length
          const denied = {
            ...ctx,
            filesystem: { ...ctx.filesystem!, read: (file: string) => !file.endsWith("/both.mjs") },
          }
          expect((await Effect.runPromiseExit(confinedWorkers(denied, plan)))._tag).toBe("Failure")
          expect(
            (
              await Effect.runPromiseExit(
                confinedWorkers(ctx, plan, [{ name: "left", model: "installed-outside-suite" }]),
              )
            )._tag,
          ).toBe("Failure")
          expect(requests.length).toBe(before)
          phase = 3
          await writeFile(
            path.join(project.root, "left.mjs"),
            "import fs from 'node:fs'; const value=fs.readFileSync('left.txt','utf8'); if(value!=='valid final') throw new Error(value)",
          )
          const progressed = await Effect.runPromise(confinedWorkers(ctx, plan))
          expect(progressed.metadata.parallel.status).toBe("passed")
          expect(requests.filter((r) => r.phase === 3 && r.branch === "left")).toHaveLength(4)
          phase = 4
          const active: Tool.Context = {
            ...ctx,
            messages: [
              {
                info: {
                  role: "user",
                  id: MessageID.ascending(),
                  sessionID: ctx.sessionID,
                  agent: "code",
                  time: { created: Date.now() },
                  model: { providerID: ProviderV2.ID.make("ollama"), modelID: ModelV2.ID.make("small") },
                },
                parts: [],
              },
            ],
          }
          // The new parent requests ordinary workers at an unchanged, partly verified checkpoint.
          const handoff = { ...active, sessionID: SessionID.descending() }
          const upper = { ...handoff, extra: { ...active.extra, model: { id: "large", providerID: "ollama" } } }
          phase = 20
          await writeFile(path.join(project.root, "left.txt"), "original left")
          const firstTier = await Effect.runPromise(confinedWorkers(handoff, plan))
          expect(firstTier.metadata.parallel.workers).toEqual([{ branch: "left", model: "large", files: ["left.txt"] }])
          const waiting = requests.length
          const declined = { ...upper, ask: (request: Parameters<Tool.Context["ask"]>[0]) =>
            request.permission === "bash" ? Effect.die("denied verifier") : Effect.void }
          expect((await Effect.runPromiseExit(confinedWorkers(declined, plan)))._tag).toBe("Failure")
          expect((await Effect.runPromiseExit(confinedWorkers({ ...upper, abort: AbortSignal.abort() }, plan)))._tag).toBe("Failure")
          expect(requests).toHaveLength(waiting)
          expect(await readFile(path.join(project.root, "left.txt"), "utf8")).toBe("original left")

          const differentTurn = { ...upper, messages: upper.messages.map(message => ({
            ...message, info: { ...message.info, id: MessageID.ascending() },
          })) }
          for (const context of [
            differentTurn,
            { ...upper, sessionID: SessionID.descending() },
            { ...upper, extra: { ...upper.extra, workerCatalog: {
              small: { id: "native-small", context: 12288 }, large: { id: "different-catalog-id", context: 12288 },
            } } },
          ]) {
            expect((await Effect.runPromiseExit(confinedWorkers(context, plan, undefined, true)))._tag).toBe("Failure")
          }
          const otherPlan = { ...plan, plans: { ...plan.plans, right: ["node", "both.mjs"] } }
          expect((await Effect.runPromiseExit(confinedWorkers(upper, otherPlan, undefined, true)))._tag).toBe("Failure")
          expect(requests).toHaveLength(waiting)
          phase = 21
          const promoted = await Effect.runPromise(confinedWorkers(upper, plan))
          expect(promoted.metadata.parallel.status).toBe("passed")
          const promotedLog = await readFile(promoted.metadata.parallel.receipt, "utf8")
          const verifiedLeft = promotedLog.trim().split("\n").map(line => JSON.parse(line)).filter(row => row.branch === "left")
          expect(verifiedLeft.map(row => row.phase)).toEqual(["retained-check", "reused"])
          expect(verifiedLeft[0]).toMatchObject({ passed: true, command: "node left.mjs" })
          expect(requests.slice(waiting).map(r => r.branch)).toEqual(["right"])
          expect(await readFile(path.join(project.root, "left.txt"), "utf8")).toBe("valid final")
          phase = 20
          await Effect.runPromise(confinedWorkers(handoff, plan))
          const beforeConcurrent = requests.length
          await writeFile(path.join(project.root, "left.txt"), "concurrent revision")
          expect((await Effect.runPromiseExit(confinedWorkers(upper, plan, undefined, true)))._tag).toBe("Failure")
          expect(requests).toHaveLength(beforeConcurrent)
          expect(await readFile(path.join(project.root, "left.txt"), "utf8")).toBe("concurrent revision")
          await writeFile(path.join(project.root, "left.txt"), "valid final")
          phase = 22
          const lowerOnly = await Effect.runPromise(confinedWorkers(handoff, plan))
          expect(lowerOnly.metadata.parallel.workers).toEqual([{ branch: "left", model: "small", files: ["left.txt"] }])
          const beforeUpper = requests.length
          phase = 21
          const checkedByUpper = await Effect.runPromise(confinedWorkers(upper, plan))
          expect(checkedByUpper.metadata.parallel.status).toBe("passed")
          expect(requests.slice(beforeUpper).map(r => [r.branch, r.model]).sort()).toEqual([
            ["left", "native-large"], ["right", "native-large"],
          ])
          phase = 4
          // A parent on another allowed tier can repair the same private draft without publishing a partial branch.
          const staged = { ...active, sessionID: SessionID.descending() }
          const failedStage = await Effect.runPromise(confinedWorkers(staged, plan))
          expect(failedStage.output).toContain("private draft left")
          const inspector = { ...staged, extra: { ...staged.extra, model: { id: "large", providerID: "ollama" } } }
          const draft = { branch: "left", file: "left.txt" }
          const page = await Effect.runPromise(confinedWorkers(inspector, plan, undefined, false, draft))
          expect(JSON.parse(page.output).text).toBe("private draft left")
          const deniedPage = { ...inspector, ask: () => Effect.die("operator declined") }
          expect((await Effect.runPromiseExit(confinedWorkers(deniedPage, plan, undefined, false, draft)))._tag).toBe("Failure")
          expect((await Effect.runPromiseExit(confinedWorkers(inspector, plan, undefined, false,
            { ...draft, file: "right.txt" })))._tag).toBe("Failure")
          expect((await Effect.runPromiseExit(confinedWorkers(inspector, plan, undefined, false,
            { ...draft, candidate: "former revision" })))._tag).toBe("Failure")
          const patch = { ...draft, edits: [{ oldString: "private draft left", newString: "valid final" }] }
          expect((await Effect.runPromiseExit(confinedWorkers(deniedPage, plan, undefined, false, patch)))._tag).toBe("Failure")
          const stopped = { ...inspector, abort: AbortSignal.abort(new Error("operator stopped")) }
          expect((await Effect.runPromiseExit(confinedWorkers(stopped, plan, undefined, false, patch)))._tag).toBe("Failure")
          const candidateCalls = requests.length
          const partial = await Effect.runPromise(confinedWorkers(inspector, plan, undefined, false, patch))
          expect(partial.metadata.parallel.status).toBe("branch-failed")
          expect(partial.metadata.parallel.workers.map(worker => worker.branch)).toContain("left")
          expect(partial.output).toContain('Retained private branch left passed its branch checks. Files: ["left.txt"]')
          const second = { branch: "right", file: "right.txt" }
          const secondPage = await Effect.runPromise(confinedWorkers(inspector, plan, undefined, false, second))
          const complete = await Effect.runPromise(confinedWorkers(inspector, plan, undefined, false, {
            ...second, candidate: JSON.parse(secondPage.output).candidate,
            edits: [{ oldString: "private draft right", newString: "valid final" }],
          }))
          expect(complete.metadata.parallel.status).toBe("passed")
          expect(requests).toHaveLength(candidateCalls)
          expect((await Effect.runPromiseExit(confinedWorkers(staged, plan, undefined, false, draft)))._tag).toBe("Failure")
          const drafts = await Effect.runPromise(confinedWorkers(active, plan))
          expect(drafts.metadata.parallel.status).toBe("branch-failed")
          expect(drafts.metadata.parallel.resumable).toBe(true)
          expect(drafts.metadata.parallel.workers).toEqual([])
          expect(await readFile(path.join(project.root, "left.txt"), "utf8")).toBe("valid final")
          const requestCount = requests.length
          const noAsk = { ...active, ask: () => Effect.die("Unexpected permission for duplicate batch") }
          const duplicate = await Effect.runPromise(confinedWorkers(noAsk, plan))
          expect(duplicate.metadata.parallel.receipt).toBe(drafts.metadata.parallel.receipt)
          expect(duplicate.output).toContain(drafts.output)
          const now = Date.now()
          const requestUser = active.messages[0].info
          if (requestUser.role !== "user") throw new Error("Expected a user turn")
          const messageID = MessageID.ascending()
          const completion = {
            id: PartID.ascending(), sessionID: ctx.sessionID, messageID, type: "tool" as const,
            tool: "background_process", callID: "original-worker-check",
            state: { status: "completed" as const, title: drafts.title, input: { action: "verify_parallel" },
              output: drafts.output, metadata: drafts.metadata, time: { start: now, end: now } },
          }
          const assistant = {
            role: "assistant" as const, parentID: requestUser.id, id: messageID, sessionID: ctx.sessionID,
            mode: "code", agent: "code", modelID: requestUser.model.modelID, providerID: requestUser.model.providerID,
            path: { cwd: project.root, root: project.root }, cost: 0, time: { created: now },
            tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
          }
          const withReport = { ...noAsk, messages: [...active.messages, { info: assistant, parts: [completion] }] }
          const referenced = await Effect.runPromise(confinedWorkers(withReport, plan))
          expect(referenced.output).toContain(completion.callID)
          expect(referenced.output).toContain(drafts.metadata.parallel.receipt)
          expect(referenced.output).toContain("branch-failed")
          expect(referenced.output).not.toContain(drafts.output)
          completion.state.output = drafts.output.slice(0, 96)
          expect((await Effect.runPromise(confinedWorkers(withReport, plan))).output).toContain(drafts.output)
          completion.state.output = drafts.output
          Object.assign(completion.state.time, { compacted: now })
          expect((await Effect.runPromise(confinedWorkers(withReport, plan))).output).toContain(drafts.output)

          expect(requests.length).toBe(requestCount)
          const exhausted = await Effect.runPromise(confinedWorkers(active, plan, undefined, true))
          expect(exhausted.metadata.parallel.resumable).toBe(false)
          const exhaustedCount = requests.length
          expect(
            (await Effect.runPromise(confinedWorkers(noAsk, plan, undefined, true))).metadata.parallel.receipt,
          ).toBe(exhausted.metadata.parallel.receipt)
          expect(requests.length).toBe(exhaustedCount)
          await writeFile(path.join(project.root, "right.txt"), "parent updated this branch")
          expect((await Effect.runPromiseExit(confinedWorkers(active, plan, undefined, false, draft)))._tag).toBe("Failure")
          phase = 5
          const resumed = await Effect.runPromise(confinedWorkers(active, plan, undefined, true))
          expect(resumed.metadata.parallel.status).toBe("passed")
          expect(requests.find((r) => r.phase === 5 && r.branch === "left")).toMatchObject({
            model: "native-large",
            input: "private draft left",
            repair: true,
          })
          expect(requests.find((r) => r.phase === 5 && r.branch === "right")).toMatchObject({
            model: "native-small",
            input: "parent updated this branch",
            repair: false,
          })
          const source = path.join(project.root, "quantity.mjs")
          const testSource = path.join(project.root, "quantity-check.mjs")
          const checked: WorkerPlan = {
            branches: [
              {
                name: "quantity",
                request: "Implement quantity.",
                files: ["quantity.mjs"],
                context: ["quantity-check.mjs"],
              },
              branches[1],
            ],
            plans: { quantity: ["node", "--test", "quantity-check.mjs"], right: plan.plans.right },
            checks: { gate: ["node", "quantity-check.mjs"], behavior: plan.plans.right },
          }
          await writeFile(source, "export const value = 0;")
          await writeFile(
            testSource,
            "import {value} from './quantity.mjs'; if (value !== 5) throw Error('incorrect quantity')",
          )
          phase = 6
          const parser = await Effect.runPromise(confinedWorkers(active, checked))
          expect(parser.metadata.parallel.status).toBe("passed")
          const lineRepair = requests.filter((r) => r.phase === 6 && r.branch === "quantity").at(-1)
          expect(lineRepair?.parserLine).toMatchObject({ original: "export const value = (3 + 2));", line: 1 })
          expect(lineRepair?.parserLine?.caret).toContain("^")
          expect(lineRepair?.input).toBeUndefined()
          expect(await readFile(source, "utf8")).toBe("export const value = (3 + 2);")
          phase = 23
          await writeFile(source, "export const value = 1;")
          await writeFile(testSource, "import {test} from 'node:test'; import assert from 'node:assert/strict'; " +
            "import {value} from './quantity.mjs'; test('desired quantity',()=>assert.equal(value,5));")
          const formatted = await Effect.runPromise(confinedWorkers(active, checked))
          expect(formatted.metadata.parallel.status, formatted.output).toBe("passed")
          const formattingLog = (await readFile(formatted.metadata.parallel.receipt, "utf8")).trim().split("\n").map(s => JSON.parse(s))
          const checkedQuantities = formattingLog.filter(row => row.branch === "quantity" && row.phase === "branch-check")
          expect(checkedQuantities.map(row => row.exit)).toEqual([1,1,0])
          const checkedRevisions = requests.filter(row => row.phase === 23 && row.branch === "quantity" && row.checkedSourceRevision)
          expect(checkedRevisions).toHaveLength(2)
          expect(checkedRevisions[1].checkedSourceRevision).toBe(checkedRevisions[0].checkedSourceRevision)
          expect(formattingLog.find(row => row.phase === "retained-progress")?.reason).toContain("only indentation changed")
          expect(await readFile(source, "utf8")).toBe("export const value = 5;")
          phase = 7
          process.env.SOVEREIGN_FAILED_TEST_IDLE_MS = "250"
          await writeFile(
            testSource,
            "import {test} from 'node:test'; import assert from 'node:assert/strict'; import {value} from './quantity.mjs'; test('quantity',()=>{if(value!==5)setInterval(()=>{},5000); assert.equal(value,5)});",
          )
          const hung = await Effect.runPromise(confinedWorkers(active, checked))
          expect(hung.metadata.parallel.status).toBe("passed")
          const rows = (await readFile(hung.metadata.parallel.receipt, "utf8"))
            .trim()
            .split("\n")
            .map((s) => JSON.parse(s))
          const stalled = rows.find((row) => row.phase === "branch-check" && row.exit === 124)
          expect(await readFile(stalled.outputPath, "utf8")).toContain("not ok")
          const focused = requests.find((r) => r.phase === 7 && r.branch === "quantity" && (r.repair || r.publicInputs))
          expect(focused?.diagnostic).toContain("produced no further output")
          expect(focused?.publicInputs).toEqual(["quantity.mjs"])
          expect(diagnoses.filter((d) => d.phase === 7)).toEqual([{ phase: 7, publicCheck: true }])
          phase = 8
          await writeFile(
            testSource,
            "import {value} from './quantity.mjs'; if (value !== 5) throw Error('quantity not computed')",
          )
          const end = await Effect.runPromise(confinedWorkers(active, checked))
          expect(end.metadata.parallel.status, end.output).toBe("passed")
          const tail = requests.find((r) => r.phase === 8 && r.tail)
          expect(tail?.input).toBeUndefined()
          expect(tail?.tail?.startLine).toBeGreaterThan(1)
          phase = 9
          const retained = await Effect.runPromise(confinedWorkers(active, checked))
          expect(retained.metadata.parallel.status, retained.output).toBe("passed")
          const retry = requests.filter((r) => r.phase === 9 && r.branch === "quantity").at(-1)
          expect(retry?.input).toBe("export const value = 4;")
          expect(retry?.previousAttempt?.feedback).toContain("lost checked progress")
          expect(retry?.previousAttempt?.candidate).not.toBe(retry?.checkedSourceRevision)
          expect(retry?.previous?.map((r) => r.failure).join(" ")).toContain("SyntaxError")
          expect(await readFile(retained.metadata.parallel.receipt, "utf8")).toContain('"phase":"retained-progress"')
          expect(await readFile(source, "utf8")).toBe("export const value = 5;")
          phase = 10
          const fullyScoped = "export function untouched() { return 12 }\nexport const value = 9;"
          await writeFile(source, fullyScoped)
          const incremental = await Effect.runPromise(confinedWorkers(active, checked))
          expect(incremental.metadata.parallel.status, incremental.output).toBe("passed")
          expect(requests.filter((r) => r.phase === 10 && r.branch === "quantity")).toHaveLength(1)
          expect(await readFile(source, "utf8")).toBe(fullyScoped.replace("value = 9", "value = 5"))
          phase = 11
          const selected = await Effect.runPromise(confinedWorkers(active, checked))
          expect(selected.metadata.parallel.status, selected.output).toBe("passed")
          expect(requests.filter((r) => r.phase === 11 && r.branch === "quantity")).toHaveLength(3)
          expect(await readFile(source, "utf8")).toBe("// existing helper\nexport const value = 5;\n// another helper")
          await writeFile(
            testSource,
            "import {test} from 'node:test';import assert from 'node:assert/strict';import {value} from './quantity.mjs';test('minimum supported',()=>assert.equal(value>=2,true));test('final value',()=>assert.equal(value,5));",
          )
          phase = 13
          const firstBatch = await Effect.runPromise(confinedWorkers(active, checked))
          expect(firstBatch.metadata.parallel.resumable).toBe(true)
          phase = 14
          const improved = await Effect.runPromise(confinedWorkers(active, checked, undefined, true))
          expect(improved.metadata.parallel.resumable).toBe(true)
          expect(await readFile(improved.metadata.parallel.receipt, "utf8")).toContain("minimum supported")
          phase = 15
          const finished = await Effect.runPromise(confinedWorkers(active, checked, undefined, true))
          expect(finished.metadata.parallel.status, finished.output).toBe("passed")
          const evidence = await readFile(finished.metadata.parallel.receipt, "utf8")
          expect(evidence).toContain("a previously passing public subtest now fails: minimum supported")
          expect(evidence).toContain('"phase":"retained-progress"')
          expect(acceptanceCalls).toContain(13)
          expect(plannedProposals).toContain(13)
          expect(acceptanceCalls).not.toContain(14)
          expect(plannedProposals).toContain(14)
          for (const first of [16, 18]) {
            phase = first
            const seed = "export const value = -" + first + ";"
            await writeFile(source, seed)
            const stalled = await Effect.runPromise(confinedWorkers(active, checked))
            expect(stalled.metadata.parallel.resumable).toBe(true)
            phase++
            const compared = await Effect.runPromise(confinedWorkers(active, checked, undefined, true))
            const wire = independentRequests.filter((r) => r.phase === phase)
            expect(wire).toEqual([
              {
                phase,
                model: "native-large",
                think: false,
                seed,
                evidenceKeys: ["checkedCandidate", "contradiction", "observedChecks", "passedRequirements"],
              },
            ])
            const log = await readFile(compared.metadata.parallel.receipt, "utf8")
            expect(log).toContain('"purpose":"independent-proposal"')
            if (phase === 17) {
              expect(compared.metadata.parallel.resumable).toBe(false)
              expect(log).toContain("the independent proposal earned no additional passing checks")
              expect(await readFile(source, "utf8")).toBe(seed)
            } else {
              expect(compared.metadata.parallel.status, compared.output).toBe("passed")
              expect(await readFile(source, "utf8")).toBe("export const value = 5;")
            }
          }
          phase = 2
          for (const result of [failed, integration, repaired]) {
            const rows = (await readFile(result.metadata.parallel.receipt, "utf8"))
              .trim()
              .split("\n")
              .map((line) => JSON.parse(line))
            expect(rows.at(-1).phase).toBe("complete")
            const event = rows.find((row) => row.phase === "provider-request")
            expect(JSON.parse(await readFile(event.requestPath, "utf8")).think).toBe(false)
            if (result === repaired) {
              const checks = rows.filter((row) => row.phase === "published-check")
              const checkpoint =
                "publishedCheckpoint" in result.metadata.parallel
                  ? result.metadata.parallel.publishedCheckpoint
                  : undefined
              expect(typeof checkpoint).toBe("string")
              expect(checks.map((row) => [row.name, row.exit])).toEqual([
                ["gate", 0],
                ["behavior", 0],
              ])
              expect(checks.every((row) => row.checkpoint === checkpoint)).toBe(true)
              expect(rows.find((row) => row.phase === "published-verified")?.checkpoint).toBe(checkpoint)
            }
          }
          // Revoke the request after both branch and combined checks have succeeded,
          // at the last parent authority refresh immediately before publication.
          for (const revoke of ["cancel", "permission"]) {
            await writeFile(path.join(project.root, "left.txt"), "parent's concurrent turn")
            const cancel = new AbortController()
            let calls = 0
            const context = {
              ...ctx,
              abort: cancel.signal,
              extra: {
                ...ctx.extra,
                verifyWorkerAuthority: async (stage: string) => {
                  if (stage !== "publish") return
                  calls++
                  if (revoke === "cancel") cancel.abort()
                  else throw new Error("Worker authority changed during the request")
                },
              },
            }
            const result = await Effect.runPromiseExit(confinedWorkers(context, plan))
            expect(result._tag).toBe("Failure")
            expect(calls).toBe(1)
            expect(await readFile(path.join(project.root, "left.txt"), "utf8")).toBe("parent's concurrent turn")
          }
          for (const changeAt of [1, 3, 4]) {
            let published = false,
              reports = 0
            const independent = "independent edit after merge " + changeAt
            const concurrent = {
              ...ctx,
              abort: AbortSignal.timeout(15000),
              extra: {
                ...ctx.extra,
                verifyWorkerAuthority: async (stage: string) => {
                  if (stage === "publish") published = true
                  else if (published && stage === "report" && ++reports === changeAt)
                    await writeFile(path.join(project.root, "left.txt"), independent)
                },
              },
            }
            const changed = await Effect.runPromise(confinedWorkers(concurrent, plan))
            expect(changed.metadata.parallel.status).toBe("merged-unverified")
            expect(await readFile(path.join(project.root, "left.txt"), "utf8")).toBe(independent)
            expect(await readFile(changed.metadata.parallel.receipt, "utf8")).not.toContain(
              '"phase":"published-verified"',
            )
          }
          await writeFile(path.join(project.root, "sovereign.verify.json"), JSON.stringify({ parallel: plan }))
          const user = MessageID.ascending(),
            call = "local-declared-plan"
          const publications: WorkerPublication[] = []
          const announced = {
            ...ctx,
            callID: call,
            abort: AbortSignal.timeout(15000),
            messages: [
              {
                info: {
                  role: "user" as const,
                  id: user,
                  sessionID: ctx.sessionID,
                  time: { created: Date.now() },
                  agent: "code",
                  model: { providerID: ProviderV2.ID.make("ollama"), modelID: ModelV2.ID.make("small") },
                },
                parts: [],
              },
            ],
            extra: { ...ctx.extra, onWorkerPublication: (p: WorkerPublication) => publications.push(p) },
          }
          const completed = await Effect.runPromise(confinedWorkers(announced))
          expect(completed.metadata.parallel.status).toBe("passed")
          expect(publications).toHaveLength(1)
          expect(publications[0]).toMatchObject({ user, call })
          await publications[0].current(AbortSignal.timeout(5000))
          await writeFile(path.join(project.root, "left.txt"), "new user change after published check")
          await expect(publications[0].current(AbortSignal.timeout(5000))).rejects.toThrow()
          expect(await readFile(path.join(project.root, "left.txt"), "utf8")).toBe(
            "new user change after published check",
          )
        },
      })
    } finally {
      await api.stop(true)
      if (env.module === undefined) delete process.env.SOVEREIGN_PARALLEL_MODULE
      else process.env.SOVEREIGN_PARALLEL_MODULE = env.module
      if (env.suite === undefined) delete process.env.SOVEREIGN_AUTO_SWITCH_FILE
      else process.env.SOVEREIGN_AUTO_SWITCH_FILE = env.suite
      if (env.idle === undefined) delete process.env.SOVEREIGN_FAILED_TEST_IDLE_MS
      else process.env.SOVEREIGN_FAILED_TEST_IDLE_MS = env.idle
    }
  },
  35000,
)
