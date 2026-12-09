import { $ } from "bun"
import { afterAll, expect, test } from "bun:test"
import { Effect } from "effect"
import { attempt } from "@/kilocode/sovereign/focused"
import { verifyProject } from "@/kilocode/tool/background-process"
import type { MessageV2 } from "@/session/message-v2"
import { MessageID, SessionID } from "@/session/schema"
import type { Tool } from "@/tool/tool"
import { Server } from "@/server/server"
import { disposeAllInstances, provideTestInstance, tmpdir } from "../fixture/fixture"
import { resetDatabase } from "../fixture/db"

const tiers = ["gemma4:e4b-it-q4_K_M", "gemma4:26b-a4b-it-qat", "gemma4:31b-it-qat"]

test("fresh scoped retry receives the rejected scratch edit only on its failing checkpoint", async () => {
  await using dir = await tmpdir()
  const file = "value.cjs"
  const target = Bun.file(dir.path + "/" + file)
  const seed = "module.exports = 0\n"
  await Bun.write(target, seed)
  await Bun.write(
    dir.path + "/check.cjs",
    'if (require("./value.cjs") !== 2) {require("node:fs").writeSync(2, "public-check-banner\\nFAIL: expected two\\n");process.exitCode=1}',
  )
  const saved = process.env.SOVEREIGN_REPAIR_EXPERIMENT
  process.env.SOVEREIGN_REPAIR_EXPERIMENT = "focused"
  try {
    await provideTestInstance({
      directory: dir.path,
      fn: async () => {
        const ctx: Tool.Context = {
          sessionID: SessionID.make("ses_feedback"),
          messageID: MessageID.ascending(),
          agent: "code",
          messages: [],
          abort: new AbortController().signal,
          metadata: () => Effect.void,
          ask: () => Effect.void,
        }
        const checks = [{ name: "test" as const, command: "node check.cjs" }]
        const live = await Effect.runPromise(verifyProject(ctx, checks))
        const previous = "checks" in live.metadata ? live.metadata.checks : undefined
        if (!previous?.[0]?.evidence) throw new Error("Missing public failure receipt")
        const snapshot = () => Effect.promise(async () => String(Bun.hash(await target.text())))
        const input = {
          spec: { directory: dir.path, file, context: ["check.cjs"] },
          worktree: dir.path,
          ctx,
          checks,
          previous,
          requirement: "Return two",
          snapshot,
          fingerprint: await Effect.runPromise(snapshot()),
          strategy: "edit" as const,
          brief: false,
          diagnose: false,
          diff: () => Effect.succeed(""),
          superseded: () => false,
        }
        const result = await Effect.runPromise(
          attempt({
            ...input,
            generate: () =>
              Effect.succeed(JSON.stringify({ path: file, before: "0", after: "1 //" + "x".repeat(2000) })),
          }),
        )
        expect(result.status).toBe("rejected")
        expect(await target.text()).toBe(seed)
        const trial = "trial" in result ? result.trial : undefined
        const probe = async () => {
          let prompt = ""
          await Effect.runPromise(
            attempt({
              ...input,
              fingerprint: await Effect.runPromise(snapshot()),
              brief: true,
              reason: result.reason.slice(-2400),
              trial,
              generate: (value) =>
                Effect.sync(() => {
                  prompt = value
                  return "{}"
                }),
            }),
          )
          return JSON.parse(prompt)
        }
        const retry = await probe()
        expect(retry.previous?.rejectedPatch).toContain("-module.exports = 0\n+module.exports = 1")
        expect(retry.previous.checkpointFailure.detail).toBe("FAIL: expected two")
        expect(retry.previous.scratchFailure).toEqual(retry.previous.checkpointFailure)
        expect(retry.previous.rejectedPatch.length).toBeLessThanOrEqual(1024)
        expect(retry.previous.rejectedPatch).toContain("omitted")
        expect(JSON.stringify(retry.previous)).not.toContain("public-check-banner")
        expect(retry.files[file]).toBe(seed)
        await Bun.write(target, seed + "// user change\n")
        expect((await probe()).previous).toBeUndefined()
      },
    })
  } finally {
    if (saved === undefined) delete process.env.SOVEREIGN_REPAIR_EXPERIMENT
    else process.env.SOVEREIGN_REPAIR_EXPERIMENT = saved
  }
}, 15000)

// Background requests can outlive the per-test fetch override. Give them a
// private endpoint and wait for their request body before returning a response.
const transport = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  async fetch(request) {
    await request.arrayBuffer()
    return new Response(null, { status: 503 })
  },
})
afterAll(() => transport.stop(true))

// Exercise the same /session/:id/message handler as the desktop. Only the provider transport is scripted.
for (const scenario of [
  "repair",
  "progress",
  "cycle",
  "concurrent",
  "verification-change",
  "verification-churn",
  "blocked",
  "deny-edit",
  "overflow",
  "focused-overflow",
  "stop",
  "structured",
  "structured-location",
  "structured-noop",
  "structured-fallback",
  "structured-disabled",
  "structured-context",
] as const) {
  test(
    "normal Code focused repair: " + scenario,
    async () => {
      const moving = scenario === "verification-change" || scenario === "verification-churn"
      const structured = scenario.startsWith("structured")
      const target = "value.cjs"
      const build = "node --check value.cjs"
      const check = "node smoke.cjs"
      const final = "node smoke.cjs --full"
      const previous = { ...process.env }
      const saved = globalThis.fetch
      const fixture = await tmpdir({
        git: true,
        config: {
          model: "ollama/" + tiers[0],
          small_model: "ollama/" + tiers[0],
          enabled_providers: ["ollama"],
          provider: {
            ollama: {
              npm: "@ai-sdk/openai-compatible",
              options: {
                baseURL: new URL("/v1", transport.url).href,
                ...(scenario === "structured-disabled" ? { supportsStructuredOutputs: false } : {}),
              },
              models: Object.fromEntries(
                tiers.map((tag) => [tag, { name: tag, tool_call: true, limit: { context: 12288, output: 2048 } }]),
              ),
            },
          },
          snapshot: true,
          permission: {
            "*": "deny",
            read: "allow",
            edit: scenario === "deny-edit" ? "deny" : "allow",
            bash: {
              "*": "deny",
              [build]: "allow",
              [final]: "allow",
              [check]: scenario === "blocked" ? "deny" : "allow",
            },
          },
        },
      })
      const directory = fixture.path
      const file = directory + "/" + target
      const read = () => Bun.file(file).text()
      const prefix = scenario === "structured-location" ? "const initial = 0\n" : ""
      const seed = prefix + "module.exports = 0\n"
      const failure =
        scenario === "structured-location"
          ? target + ":2:18: runtime error: expected two"
          : scenario === "structured-context"
            ? target + ":1:18: runtime error: expected two"
            : "expected two"
      const kept = "module.exports = 9 // user edit\n"
      let id = ""
      const probes: string[] = []
      const focused = Promise.withResolvers<void>()
      const request = async (route: string, body?: unknown) => {
        const res = await Server.Default().app.request(route, {
          method: body === undefined ? "GET" : "POST",
          headers: { "x-kilo-directory": directory, "content-type": "application/json" },
          body: JSON.stringify(body),
        })
        if (!res.ok) throw new Error(await res.text())
        return res.json()
      }
      let ordinary = 0
      try {
        process.env.SOVEREIGN_REPAIR_EXPERIMENT = "focused"
        if (structured) process.env.SOVEREIGN_REPAIR_STRUCTURED = "1"
        else delete process.env.SOVEREIGN_REPAIR_STRUCTURED
        process.env.SOVEREIGN_REPAIR_SCOPE = JSON.stringify({ directory, file: target, context: ["smoke.cjs"] })
        process.env.SOVEREIGN_AUTO_SWITCH_FILE = directory + "/routing.json"
        await Bun.write(
          process.env.SOVEREIGN_AUTO_SWITCH_FILE,
          JSON.stringify({ suite: "gemma", autoEscalation: true }),
        )
        await Bun.write(file, seed)
        await Bun.write(
          directory + "/smoke.cjs",
          scenario === "progress"
            ? 'const n = require("./value.cjs"); console.error("PUBLIC_SAMPLE n=0"); if(n > 0)console.error("PUBLIC_SAMPLE n=1"); if(n===0 || process.argv.includes("--full") && n!==2){console.error("Check failed at smoke.cjs:"+(n+1)+": expected two");process.exit(1)}'
            : `if (require("./value.cjs") !== 2) {require("node:fs").writeSync(2, ${JSON.stringify(failure + "\n")});process.exitCode=1}`,
        )
        if (moving) {
          // The verifier reads one revision and a background change lands before it returns.
          await Bun.write(directory + "/smoke.cjs", [
            'const fs = require("node:fs")',
            'const seen = fs.readFileSync("value.cjs", "utf8")',
            'console.log("Observed source:", seen.trim())',
            (scenario === "verification-change" ? 'if (!seen.includes("changed")) ' : '') +
              'fs.appendFileSync("value.cjs", "// changed during verification\\n")',
          ].join("\n"))
        }
        await Bun.write(
          directory + "/sovereign.verify.json",
          JSON.stringify({
            success: { build, test: check, ...(scenario === "progress" ? { browser: final } : {}) },
            verifyUnchanged: true,
          }),
        )
        await $`git add .`.cwd(directory).quiet()
        await $`git commit -qm Starter`.cwd(directory).quiet()
        globalThis.fetch = Object.assign(
          async (url: RequestInfo | URL, init?: RequestInit) => {
            const req = new Request(url, init)
            const { hostname, pathname } = new URL(req.url)
            if (hostname !== "127.0.0.1") return new Response(null, { status: 403 })
            if (pathname === "/api/tags") return Response.json({ models: tiers.map((name) => ({ name })) })
            if (req.method !== "POST") return Response.json({ data: tiers.map((id) => ({ id, object: "model" })) })
            const body = await req.json()
            const fresh = JSON.stringify(body.messages).includes("exact unique text")
            let content = "Candidate ready."
            if (!fresh) expect(body.format).toBeUndefined()
            if (fresh) {
              const diagnose = scenario === "structured-noop" && probes.length > 0
              if (
                structured &&
                scenario !== "structured-disabled" &&
                !(scenario === "structured-fallback" && probes.length)
              ) {
                expect(body.format).toEqual({
                  type: "object",
                  properties: {
                    ...(diagnose ? { diagnosis: { type: "string", minLength: 1 } } : {}),
                    path: { type: "string", enum: [target] },
                    before: { type: "string", minLength: 1 },
                    after: { type: "string" },
                  },
                  required: [...(diagnose ? ["diagnosis"] : []), "path", "before", "after"],
                  additionalProperties: false,
                })
              } else expect(body.format).toBeUndefined()
              expect((body.tools ?? []).length).toBe(0)
              expect(JSON.stringify(body.messages)).not.toContain("Candidate ready.")
              const prompt = JSON.parse(body.messages.at(-1).content)
              if (scenario === "repair" && probes.length === 3) {
                expect(prompt.previous.rejectedPatch).toContain("-module.exports = 0\n+module.exports = (")
                expect(prompt.previous.checkpointFailure.check).toBe("test")
                expect(prompt.previous.scratchFailure.check).toBe("build")
              }
              if (scenario === "structured-noop") {
                expect(prompt.format.includes('"diagnosis"')).toBe(diagnose)
                if (diagnose) expect(prompt.previous).toContain("identical")
              }
              expect(prompt.requirement).toContain("Return two")
              expect(prompt.files[target]).toBe(
                scenario === "progress" && probes.length ? seed.replace("0", "1") : seed,
              )
              if (scenario === "structured-context") {
                expect(prompt.reportedSource).toEqual({
                  path: target,
                  line: 1,
                  column: 18,
                  text: seed.trimEnd(),
                })
              }
              probes.push(body.model)
              if (scenario === "structured-fallback" && probes.length === 1)
                return Response.json(
                  {
                    error: {
                      code: "unsupported_response_format",
                      type: "invalid_request_error",
                      message: "Structured output via response_format is not supported.",
                    },
                  },
                  { status: 400 },
                )
              if ((scenario === "focused-overflow" || scenario === "structured-context") && probes.length === 1)
                return Response.json(
                  {
                    error: {
                      code: "context_length_exceeded",
                      type: "invalid_request_error",
                      message:
                        "This model's maximum context length is 12288 tokens. Your messages resulted in 50000 tokens.",
                    },
                  },
                  { status: 400 },
                )
              if (scenario === "concurrent") await Bun.write(file, kept)
              if (scenario === "stop") {
                focused.resolve()
                await new Promise<void>((_, reject) => {
                  if (req.signal.aborted) reject(req.signal.reason)
                  else req.signal.addEventListener("abort", () => reject(req.signal.reason), { once: true })
                })
              }
              const attempt = probes.length
              content =
                scenario === "cycle" || (scenario === "repair" && attempt === 1)
                  ? "{"
                  : JSON.stringify({
                      ...(diagnose ? { diagnosis: "The returned value differs from the declared check." } : {}),
                      path: target,
                      before: scenario === "progress" && attempt === 2 ? "1" : "0",
                      after:
                        scenario === "progress" && attempt === 1
                          ? "1"
                          : (scenario === "repair" && attempt === 2) || (scenario === "structured-noop" && attempt < 3)
                            ? "0"
                            : scenario === "repair" && attempt === 3
                              ? "("
                              : "2",
                    })
              if (scenario === "repair" && attempt === 4) content = "```json\n" + content + "\n```"
            } else if (body.tools?.length && ++ordinary === 2 && scenario === "overflow") {
              return Response.json(
                {
                  error: {
                    code: "context_length_exceeded",
                    type: "invalid_request_error",
                    message:
                      "This model's maximum context length is 12288 tokens. Your messages resulted in 50000 tokens.",
                  },
                },
                { status: 400 },
              )
            }
            expect(pathname).toBe("/api/chat")
            expect(body).toMatchObject({ truncate: false, shift: false })
            return new Response([
              { model: body.model, message: { role: "assistant", content } },
              { model: body.model, message: {}, done: true, done_reason: "stop" },
            ].map((row) => JSON.stringify(row)).join("\n"), {
              headers: { "content-type": "application/x-ndjson" },
            })
          },
          { preconnect: saved.preconnect },
        )
        id = (await request("/session", {})).id
        const turn = request("/session/" + id + "/message", {
          agent: "code",
          model: { providerID: "ollama", modelID: tiers[0] },
          parts: [{ type: "text", text: "Return two from value.cjs and verify." }],
        })
        if (scenario === "stop") {
          await Promise.race([
            focused.promise,
            turn.then(() => {
              throw new Error("Turn ended before Stop")
            }),
          ])
          await request("/session/" + id + "/abort", {})
        }
        await turn
        const messages = await request("/session/" + id + "/message")
        const transcript = JSON.stringify(messages)
        if (moving) {
          const states = (messages as MessageV2.WithParts[]).flatMap(row => row.parts).flatMap(part =>
            part.type === "tool" && part.tool === "background_process" && part.state.status === "completed" &&
              part.state.input.action === "verify_project" ? [part.state] : [])
          expect(states).toHaveLength(2)
          expect(states[0].title).toBe("Workspace changed during verification")
          expect(states[0].metadata.beforeCheck).not.toBe(states[0].metadata.afterCheck)
          expect(states[0].metadata.testedSnapshot).toBeUndefined()
          expect(states[0].metadata.checks).toBeUndefined()
          expect(states[0].metadata.supersededResult.checks.at(-1).raw).toContain("Observed source: module.exports = 0")
          expect(states[1].metadata.beforeCheck).toBe(states[0].metadata.afterCheck)
          expect(states[1].output).toContain("// changed during verification")
          if (scenario === "verification-change") {
            expect(states[1].title).toBe("Project verification passed")
            expect(states[1].metadata.testedSnapshot).toBe(states[1].metadata.afterCheck)
          } else {
            expect(states[1].title).toBe("Workspace changed during verification")
            expect(transcript).toContain("workspace changed during both verification attempts")
            expect(transcript).not.toContain("All required project checks passed")
          }
        }
        if (scenario === "repair") {
          expect(probes).toEqual([tiers[0], tiers[0], tiers[1], tiers[1]])
          expect(transcript).toContain("Focused repair verified")
        }
        if (scenario === "progress") {
          expect(transcript).toContain("Focused repair progress")
          expect(probes).toEqual([tiers[0], tiers[0]])
        }
        if (scenario === "deny-edit") {
          expect(probes).toEqual([tiers[0]])
          expect(transcript).toContain("repair-blocked")
        }
        if (scenario === "cycle") {
          expect(probes).toEqual(tiers.flatMap((tier) => [tier, tier]))
          expect(transcript).toContain("repeated-failure")
        }
        if (scenario === "overflow") expect(probes).toEqual([tiers[0]])
        if (scenario === "structured" || scenario === "structured-location" || scenario === "structured-disabled")
          expect(probes).toEqual([tiers[0]])
        if (scenario === "structured-noop") {
          expect(probes).toEqual([tiers[0], tiers[0], tiers[1]])
          expect(transcript).toContain("Focused repair verified")
        }
        if (scenario === "structured-fallback") {
          expect(probes).toEqual([tiers[0], tiers[0]])
          expect(transcript).toContain("Focused repair verified")
        }
        if (scenario === "focused-overflow" || scenario === "structured-context") {
          expect(probes).toEqual([tiers[0], tiers[0]])
          expect(transcript).toContain("Focused repair context")
        }
        if (scenario === "blocked") {
          expect(probes).toEqual([])
          expect(transcript).toContain("check-blocked")
        }
        if (scenario === "concurrent") expect(transcript).toContain("Workspace changed")
        if (scenario === "stop") expect(probes).toEqual([tiers[0]])
        const expected =
          structured ||
          scenario === "repair" ||
          scenario === "progress" ||
          scenario === "overflow" ||
          scenario === "focused-overflow"
            ? prefix + "module.exports = 2\n"
            : moving ? seed + "// changed during verification\n".repeat(scenario === "verification-change" ? 1 : 2)
            : scenario === "concurrent"
              ? kept
              : seed
        expect(await read()).toBe(expected)
      } finally {
        globalThis.fetch = saved
        for (const key of [
          "SOVEREIGN_REPAIR_EXPERIMENT",
          "SOVEREIGN_REPAIR_STRUCTURED",
          "SOVEREIGN_REPAIR_SCOPE",
          "SOVEREIGN_AUTO_SWITCH_FILE",
        ]) {
          if (previous[key] === undefined) delete process.env[key]
          else process.env[key] = previous[key]
        }
        await disposeAllInstances()
        await resetDatabase()
        await fixture[Symbol.asyncDispose]()
      }
    },
    35000,
  )
}
