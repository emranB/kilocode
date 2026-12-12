import { expect, test } from "bun:test"
import path from "node:path"
import { createHash } from "node:crypto"
import { mkdir, readdir, rename, symlink, writeFile } from "node:fs/promises"
import { Effect, Exit, Fiber, Layer } from "effect"
import { sovereign } from "@opencode-ai/core/kilocode/sovereign"
import { ModelV2 } from "@opencode-ai/core/model"
import { ProviderV2 } from "@opencode-ai/core/provider"
import { AppNodeBuilder } from "@opencode-ai/core/effect/app-node-builder"
import { Instance } from "@/kilocode/instance"
import contractFixture from "./fixtures/checklist-contract.json"
import scopedFixture from "./fixtures/checklist-scoped-contract.json"
import emptyFixture from "./fixtures/checklist-scoped-empty.json"
import rangeFixture from "./fixtures/checklist-scoped-range.json"
import staticFixture from "./fixtures/checklist-scoped-syntax.json"
import syntaxFixture from "./fixtures/checklist-syntax.json"
import anchorFixture from "./fixtures/checklist-replace-all.json"
import objectiveFixture from "./fixtures/checklist-objective.json"
import selectorFixture from "./fixtures/checklist-selector.json"
import fieldFixture from "./fixtures/checklist-fields.json"
import * as Checklist from "@/kilocode/sovereign/checklist"
import { PlanFollowup } from "@/kilocode/plan-followup"
import { Permission } from "@/permission"
import { ToolRegistry } from "@/tool/registry"
import type { MessageV2 } from "@/session/message-v2"
import { MessageID, PartID, SessionID } from "@/session/schema"
import { TestInstance, tmpdir } from "../fixture/fixture"
import { Server } from "@/server/server"
import { testEffect, pollWithTimeout } from "../lib/effect"
import type { Tool } from "@/tool/tool"

if (!sovereign) {
  test("launches the registry and permission tests in Sovereign mode", async () => {
    const result = Bun.spawn([process.execPath, "test", import.meta.path], {
      cwd: import.meta.dir + "/../..",
      env: { ...process.env, SOVEREIGN_AGENT_MODE: "native" },
      stdout: "inherit",
      stderr: "inherit",
    })
    expect(await result.exited).toBe(0)
  }, 90000)
} else {
  const small = "gemma4:e4b-it-q4_K_M"
  const cases: { model: string; prompt: string; tool: string; accept: boolean; deny?: "edit" | "bash" }[] = [
    ...(process.platform === "linux"
      ? [small, "gemma4:31b-it-qat"].map((model) => ({
          model,
          prompt: "Create a folder report under notes",
          tool: "mkdir",
          accept: true,
        }))
      : []),
    ...["rmdir", "unlink"].flatMap((tool) =>
      [false, true].map((accept) => ({
        model: small,
        prompt: tool === "rmdir" ? "delete directory test_6" : "delete file note.txt",
        tool,
        accept,
      })),
    ),
    { model: small, prompt: "delete directory test_6", tool: "rmdir", accept: false, deny: "edit" },
    { model: small, prompt: "delete directory test_6", tool: "rmdir", accept: false, deny: "bash" },
  ]
  test.if(["linux", "win32"].includes(process.platform)).each(cases)(
    "desktop chat $model / $prompt / accept=$accept deny=$deny",
    async ({ model, prompt, tool, accept, deny }) => {
      await using box = await tmpdir({
        config: {
          model: "ollama/" + model,
          enabled_providers: ["ollama"],
          snapshot: false,
          provider: {
            ollama: {
              npm: "@ai-sdk/openai-compatible",
              options: { baseURL: "http://127.0.0.1:1/v1" },
              models: { [model]: { name: model, tool_call: true, limit: { context: 12288, output: 2048 } } },
            },
          },
          permission: {
            "*": "allow",
            ...(deny === "edit"
              ? { edit: { "b/notes/*": "deny" } }
              : deny === "bash"
                ? { bash: { "rmdir *": "deny" } }
                : {}),
          },
        },
      })
      await Promise.all(["a/notes", "b/notes"].map((dir) => mkdir(box.path + "/" + dir, { recursive: true })))
      const leaf = tool === "mkdir" ? "report" : tool === "rmdir" ? "test_6" : "note.txt"
      const dest = path.join("b", "notes", leaf)
      if (tool === "rmdir") await mkdir(path.join(box.path, dest))
      if (tool === "unlink") {
        await writeFile(path.join(box.path, dest), "selected")
        await writeFile(path.join(box.path, "a", "notes", leaf), "keep")
      }
      async function request<T>(route: string, body?: unknown): Promise<T> {
        const res = await Server.Default().app.request(route, {
          method: body === undefined ? "GET" : "POST",
          headers: { "x-kilo-directory": box.path, "content-type": "application/json" },
          body: JSON.stringify(body),
        })
        if (!res.ok) throw new Error(await res.text())
        return res.json()
      }
      const session = await request<{ id: string }>("/session", { title: "Filesystem test" })
      const url = "/session/" + session.id
      const turn = request<{ parts: { type: string; tool?: string; state?: { status: string }; text?: string }[] }>(
        url + "/message",
        {
          agent: "code",
          model: { providerID: "ollama", modelID: model },
          parts: [{ type: "text", text: prompt }],
        },
      )
      async function pending(route: string) {
        for (let i = 0; i < 200; i++) {
          const requests = await request<{ id: string; sessionID: string }[]>(route)
          const item = requests.find((req) => req.sessionID === session.id)
          if (item) return item.id
          await Promise.race([
            Bun.sleep(25),
            turn.then((value) => {
              throw new Error(JSON.stringify(value))
            }),
          ])
        }
        throw new Error("Missing " + route)
      }
      try {
        if (tool !== "rmdir") {
          const question = await pending("/question")
          await request("/question/" + question + "/reply", { answers: [[dest]] })
        }
        if (!deny) {
          const approval = await pending("/permission")
          const requests =
            await request<{ id: string; permission: string; metadata: { operation: string; filepath: string } }[]>(
              "/permission",
            )
          expect(requests.find((item) => item.id === approval)).toMatchObject({
            permission: "bash",
            metadata: { operation: tool, filepath: path.join(box.path, dest) },
          })
          expect(await readdir(box.path + "/b/notes")).toEqual(tool === "mkdir" ? [] : [leaf])
          await request("/permission/" + approval + "/reply", { reply: accept ? "once" : "reject" })
        }
        const result = await turn
        expect(result.parts.find((part) => part.type === "tool")).toMatchObject({
          tool,
          state: { status: accept ? "completed" : "error" },
        })
        expect(
          result.parts
            .filter((part) => part.type === "text")
            .map((part) => part.text)
            .join(" "),
        ).toContain(accept ? "Verified" : "Could not verify")
        expect(await readdir(box.path + "/a/notes")).toEqual(tool === "unlink" ? [leaf] : [])
        expect(await readdir(box.path + "/b/notes")).toEqual((tool === "mkdir") === accept ? [leaf] : [])
      } finally {
        await request(url + "/abort", {})
        await turn
      }
    },
    20000,
  )

  test.if(process.platform === "linux")(
    "a whole shared specification reaches the confined worker approval through ordinary chat",
    async () => {
      const previous = process.env.SOVEREIGN_PARALLEL_MODULE
      process.env.SOVEREIGN_PARALLEL_MODULE = path.resolve(import.meta.dir, "../../../../../plugins/parallel.mjs")
      await using box = await tmpdir({
        config: {
          model: "ollama/" + small,
          enabled_providers: ["ollama"],
          snapshot: false,
          permission: { "*": "allow" },
          provider: {
            ollama: {
              npm: "@ai-sdk/openai-compatible",
              options: { baseURL: "http://127.0.0.1:1/v1" },
              models: { [small]: { name: small, tool_call: true, limit: { context: 12288, output: 2048 } } },
            },
          },
        },
      })
      const branches = ["encode", "decode"].map((name) => ({
        name,
        request: "Implement " + name,
        files: [name + ".js"],
        context: ["format.md", "check.mjs"],
      }))
      const command = ["node", "check.mjs"]
      const plan = {
        branches,
        plans: { encode: command, decode: command },
        checks: { gate: command, behavior: command },
      }
      await Promise.all(
        Object.entries({
          "format.md": "Implement both operations.",
          "check.mjs": "console.log('ok')",
          "sovereign.verify.json": JSON.stringify({ parallel: plan }),
        }).map(([name, data]) => writeFile(path.join(box.path, name), data)),
      )
      async function api(url: string, body?: unknown) {
        const res = await Server.Default().app.request(url, {
          method: body === undefined ? "GET" : "POST",
          headers: { "x-kilo-directory": box.path, "content-type": "application/json" },
          body: JSON.stringify(body),
        })
        if (!res.ok) throw new Error(await res.text())
        return res
      }
      const { id } = await (await api("/session", { title: "Format implementation" })).json()
      try {
        await api("/session/" + id + "/prompt_async", {
          agent: "code",
          model: { providerID: "ollama", modelID: small },
          parts: [{ type: "text", text: "Build the whole feature described in format.md." }],
        })
        const end = Date.now() + 7000
        for (;;) {
          const requests = await (await api("/permission")).json()
          const req = requests.find((r: { sessionID: string }) => r.sessionID === id)
          if (req) {
            expect(req).toMatchObject({
              permission: "background_process",
              patterns: ["verify_parallel"],
              metadata: { workdir: box.path, action: "verify_parallel", disableAlways: true },
            })
            expect(req.metadata.scopes.map((s: { write: string[] }) => s.write)).toEqual(branches.map((b) => b.files))
            break
          }
          if (Date.now() > end) throw new Error("No confined worker approval for the complete shared spec")
          await Bun.sleep(30)
        }
      } finally {
        await api("/session/" + id + "/abort?scope=tree", {})
        if (previous === undefined) delete process.env.SOVEREIGN_PARALLEL_MODULE
        else process.env.SOVEREIGN_PARALLEL_MODULE = previous
      }
      expect((await readdir(box.path)).filter((f) => f === "encode.js" || f === "decode.js")).toEqual([])
    },
    17000,
  )

  test.if(process.platform === "linux").each(["denial", "provider failure"])("approved item worker route: %s", async scenario => {
    const nano = "nemotron-nano:9b-v2-q4_K_M"
    const check = "node --check next.js"
    const manifest = JSON.stringify({ success: { build: check } })
    const plan = "# Verified checklist\n- [ ] Update the first file\n  Files: `first.js`\n  Check: `" + check +
      "`\n- [ ] Update the next file\n  Files: `next.js`\n  Read: `contract.md`\n  Check: `" + check + "`"
    const sha = (value: string) => createHash("sha256").update(value).digest("hex")
    await using box = await tmpdir({ config: {
      snapshot: false, model: "ollama/" + small, enabled_providers: ["ollama"], immutable_inputs: { "sovereign.verify.json": sha(manifest) },
      permission: { "*": "deny", read: "allow", edit: "ask", bash: "ask", background_process: { verify_parallel: "ask" } },
      provider: { ollama: { npm: "@ai-sdk/openai-compatible", options: { baseURL: "http://127.0.0.1:1/v1" },
        models: Object.fromEntries([small, nano].map(id => [id, { name: id, tool_call: true, limit: { context: 12288, output: 2048 } }])) } },
    } })
    await using settings = await tmpdir()
    const policy = path.join(settings.path, "routing.json")
    await writeFile(policy, JSON.stringify({ suite: "custom", models: [small, nano].map(id => "ollama/" + id),
      strongest: "ollama/" + nano, autoEscalation: true, thinkMode: false }))
    for (const [name, value] of Object.entries({ "plan.md": plan, "sovereign.verify.json": manifest,
      "first.js": "export default 1", "next.js": "export default 2", "contract.md": "Update next.js" }))
      await writeFile(path.join(box.path, name), value)
    const request = async (route: string, body?: unknown) => {
      const res = await Server.Default().app.request(route, { method: body === undefined ? "GET" : "POST",
        headers: { "x-kilo-directory": box.path, "content-type": "application/json" }, body: JSON.stringify(body) })
      if (!res.ok) throw new Error(await res.text())
      return res
    }
    const { id } = await (await request("/session", {})).json()
    const turn = MessageID.ascending()
    const items = Checklist.parseChecklist(plan, box.path, "plan.md")
    const receipt = { ...syntaxFixture.prior, workdir: box.path, outputPath: path.join(box.path, "prior"), sessionID: id, messageID: MessageID.ascending(), partID: PartID.ascending() }
    await Checklist.save({ root: box.path, plan: "plan.md", sha256: sha(plan), submission: "review", owner: id, session: id,
      turn, status: "running", items: [{ ...items[0], status: "completed", receipt }, { ...items[1], status: "current" }] })
    const previous = { suite: process.env.SOVEREIGN_AUTO_SWITCH_FILE, module: process.env.SOVEREIGN_PARALLEL_MODULE }
    process.env.SOVEREIGN_AUTO_SWITCH_FILE = policy
    const engine = path.join(settings.path, "offline-provider.mjs")
    await writeFile(engine, `
      export class RejectedAnchor extends Error {}
      export function checkedRepairTarget() {}
      export async function ollamaProposal({ beforeRequest, model, think, files, task }) {
        await beforeRequest(JSON.stringify({ model, think, files, task }))
        throw new Error("scripted unavailable proposal")
      }`)
    process.env.SOVEREIGN_PARALLEL_MODULE = engine
    try {
      await request("/session/" + id + "/prompt_async", { agent: "code", messageID: turn,
        model: { providerID: "ollama", modelID: small }, parts: [{ type: "text", text: "Continue checklist" }] })
      const pending = await Effect.runPromise(pollWithTimeout(Effect.promise(async () =>
        (await (await request("/permission")).json()).find((r: { sessionID: string }) => r.sessionID === id)),
        "Missing current item worker approval"))
      expect(pending).toMatchObject({ permission: "background_process", patterns: ["verify_parallel"], metadata: {
        checks: { gate: check.split(" ") }, disableAlways: true,
        scopes: [{ name: "item", task: items[1].title, read: ["next.js", "contract.md"], write: ["next.js"],
          model: small, retryModels: [nano] }],
      } })
      await request("/permission/" + pending.id + "/reply", { reply: scenario === "denial" ? "reject" : "once" })
      if (scenario === "provider failure") {
        for (const [permission, pattern] of [["edit", "next.js"], ["bash", check]]) {
          const grant = await Effect.runPromise(pollWithTimeout(Effect.promise(async () =>
            (await (await request("/permission")).json()).find((r: { sessionID: string }) => r.sessionID === id)),
            "Missing worker " + permission + " approval"))
          expect(grant).toMatchObject({ permission, patterns: [pattern], tool: pending.tool })
          await request("/permission/" + grant.id + "/reply", { reply: "once" })
        }
      }
      await Effect.runPromise(pollWithTimeout(Effect.promise(async () => (await Checklist.load(id))?.status === "blocked" || undefined),
        "Worker denial did not stop the item"))
      if (scenario === "provider failure") {
        const history: MessageV2.WithParts[] = await (await request("/session/" + id + "/message")).json()
        const call = history.flatMap(row => row.parts).find(p => p.type === "tool" && p.tool === "background_process")
        if (call?.type !== "tool" || call.state.status !== "completed") throw new Error(JSON.stringify(call))
        const events = (await Bun.file(call.state.metadata.parallel.receipt).text()).trim().split("\n").map(line => JSON.parse(line))
        const requests = events.filter(e => e.phase === "provider-request")
        expect(requests.map(e => e.model)).toEqual([small, nano, nano])
        for (const e of requests) {
          const body = await Bun.file(e.requestPath).json()
          expect(body).toMatchObject({ model: e.model, think: false, task: { request: items[1].title } })
          expect(Object.keys(body.files).sort()).toEqual(["contract.md", "next.js"])
        }
      }
      const state = await Checklist.load(id)
      expect(state?.items[0].receipt).toEqual(receipt)
      expect(state?.items[1].receipt).toBeUndefined()
      expect(await Bun.file(path.join(box.path, "next.js")).text()).toBe("export default 2")
    } finally {
      await request("/session/" + id + "/abort", {})
      if (previous.suite === undefined) delete process.env.SOVEREIGN_AUTO_SWITCH_FILE
      else process.env.SOVEREIGN_AUTO_SWITCH_FILE = previous.suite
      if (previous.module === undefined) delete process.env.SOVEREIGN_PARALLEL_MODULE
      else process.env.SOVEREIGN_PARALLEL_MODULE = previous.module
    }
  }, 20000)

  test.each([
    { scenario: "reopened check", count: 0, reason: "Checklist blocked" },
    { scenario: "repeated stop", count: 3, reason: "without new tool evidence" },
    { scenario: "repeated read", count: 4, reason: "without new tool evidence" },
    { scenario: "step limit", count: 2, reason: "step limit" },
    { scenario: "decision", count: 2, reason: "decision" },
    { scenario: "first handoff asks for exact modifications", count: 1, reason: "decision" },
    { scenario: "denied tool", count: 3, reason: "failed" },
    { scenario: "mixed rejected edits", count: 2, reason: "outside the current approved checklist item" },
    { scenario: "edit correction accepted", count: 3, reason: "Checklist blocked" },
    { scenario: "edit correction missing target", count: 3, reason: "filePath" },
    { scenario: "edit correction outside scope", count: 3, reason: "outside the current approved checklist item" },
    { scenario: "missing startLine after syntax rejection", count: 4, reason: "Checklist blocked", endLine: 5 },
    { scenario: "missing startLine with end past EOF after syntax rejection", count: 4, reason: "Checklist blocked", endLine: 6 },
    { scenario: "scoped proposal with selector", count: 4, reason: "endLine" },
    { scenario: "selector write unchanged", count: 4, reason: "checked write did not change" },
    { scenario: "missing selectors across tools", count: 4, reason: "Checklist blocked" },
    { scenario: "selector omitted targets on a longer complete read", count: 4, reason: "Checklist blocked", line: {} },
    { scenario: "selector omitted targets", count: 4, reason: "Checklist blocked", line: {} },
    { scenario: "selector malformed target", count: 3, reason: "filePath must be a string", line: { filePath: null } },
    { scenario: "selector different target", count: 3, reason: "Missing required startLine, endLine", line: { filePath: "README.md" } },
    { scenario: "selector ambiguous target", count: 3, reason: "Missing required filePath, startLine, endLine", line: {} },
    { scenario: "missing fields then checked lines", count: 4, reason: "Checklist blocked" },
    { scenario: "current objective after reads and duplicate draft", count: 3, reason: "same rejected file" },
    { scenario: "additive edit repeats invalid range", count: 4, reason: "Unexpected token (13:0)" },
    { scenario: "additive edit after syntax rejection", count: 4, reason: "Outstanding public check" },
    { scenario: "scoped empty accepted", count: 6, reason: "Outstanding public check" },
    { scenario: "scoped empty repeated", count: 6, reason: "without new tool evidence" },
    { scenario: "scoped empty double proposal", count: 6, reason: "Expected one complete scoped file proposal" },
    { scenario: "scoped empty duplicate", count: 6, reason: "same rejected file" },
    { scenario: "scoped empty denied", count: 6, reason: "failed" },
    { scenario: "scoped empty stale", count: 5, reason: "current write authority" },
    { scenario: "scoped empty user Stop", count: 5, reason: "interrupted" },
    { scenario: "scoped empty prose", count: 5, reason: "Expected one complete scoped file proposal" },
    { scenario: "scoped range accepted", count: 4, reason: "Outstanding public check" },
    { scenario: "scoped range equivalent", count: 4, reason: "same rejected file" },
    { scenario: "scoped range double proposal", count: 4, reason: "Expected one complete scoped file proposal" },
    { scenario: "scoped range target denied", count: 3, reason: "Filesystem operation denied" },
    { scenario: "scoped range denied", count: 4, reason: "failed" },
    { scenario: "scoped range stale write", count: 4, reason: "expectedSourceHash does not match" },
    { scenario: "scoped range stale edit", count: 3, reason: "file changed after the authorized read" },
    { scenario: "scoped range partial read", count: 3, reason: "current page covers lines 2-13" },
    { scenario: "scoped range different target", count: 3, reason: "must target the file" },
    { scenario: "scoped range multiple targets", count: 3, reason: "current page covers lines 1-13" },
    { scenario: "scoped syntax accepted", count: 5, reason: "Outstanding public check" },
    { scenario: "scoped syntax range accepted", count: 5, reason: "Outstanding public check" },
    { scenario: "scoped syntax anchor denied", count: 5, reason: "failed" },
    { scenario: "scoped syntax edit equivalent", count: 5, reason: "same rejected file" },
    { scenario: "scoped syntax equivalent", count: 5, reason: "same rejected file" },
    { scenario: "scoped syntax then contract", count: 5, reason: "Immutable caller" },
    { scenario: "scoped syntax denied", count: 5, reason: "failed" },
    { scenario: "scoped syntax different target", count: 5, reason: "must target the file" },
    { scenario: "scoped contract accepted", count: 4, reason: "Outstanding public check" },
    { scenario: "scoped contract denied", count: 4, reason: "failed" },
    { scenario: "scoped contract equivalent", count: 4, reason: "same rejected file" },
    { scenario: "scoped contract second failure", count: 4, reason: "Immutable caller" },
    { scenario: "contract accepted", count: 4, reason: "Outstanding public check" },
    { scenario: "contract denied", count: 4, reason: "failed" },
    { scenario: "contract equivalent", count: 4, reason: "same rejected file" },
    { scenario: "contract second failure", count: 4, reason: "Immutable caller" },
    { scenario: "contract different target", count: 4, reason: "must target the file" },
    { scenario: "syntax accepted", count: 3, reason: "Checklist blocked" },
    { scenario: "syntax equivalent", count: 3, reason: "same rejected file" },
    { scenario: "syntax second invalid", count: 3, reason: "Unexpected token" },
    { scenario: "syntax denied", count: 3, reason: "failed" },
    { scenario: "syntax stale write", count: 3, reason: "expectedSourceHash does not match" },
    { scenario: "syntax different file", count: 3, reason: "must target the file" },
    { scenario: "replaceAll checked lines", count: 3, reason: "Outstanding public check: node --check server.mjs" },
    { scenario: "replaceAll global correction", count: 3, reason: "global replacement" },
    { scenario: "unobserved anchor", count: 1, reason: "Could not find oldString" },
    { scenario: "anchor ambiguous", count: 4, reason: "Checklist blocked" },
    { scenario: "anchor range accepted", count: 3, reason: "Checklist blocked" },
    { scenario: "anchor exact accepted", count: 4, reason: "Checklist blocked" },
    { scenario: "anchor repeated", count: 4, reason: "Choose a different exact anchor" },
    { scenario: "anchor different file", count: 4, reason: "must target the file" },
    { scenario: "anchor stale read", count: 4, reason: "file changed after the authorized read" },
    { scenario: "anchor range denied", count: 4, reason: "denied" },
  ])(
    "approved Code checklist replay: $scenario",
    async ({ scenario, count, reason, line, endLine }) => {
      const handoff = scenario === "first handoff asks for exact modifications"
      const correction = scenario.startsWith("edit correction")
      const anchor = scenario.startsWith("anchor ")
      const direct = scenario === "anchor range accepted"
      const empty = scenario.startsWith("scoped empty ")
      const range = empty ? emptyFixture : scenario.startsWith("scoped range ") ? {
        ...rangeFixture,
        edit: { ...rangeFixture.edit, newString: rangeFixture.newString },
        selector: { ...rangeFixture.selector, newString: rangeFixture.newString },
      } : undefined
      const proposalAt = empty ? 5 : 4
      const staticItem = scenario.startsWith("scoped syntax ")
      const scoped = staticItem ? staticFixture : scenario.startsWith("scoped contract ") ? scopedFixture : undefined
      const contract = scoped || scenario.startsWith("contract ")
      const syntax = scenario.startsWith("syntax ")
      const fields = scenario === "missing fields then checked lines"
      const replaceAll = scenario.startsWith("replaceAll ")
      const objective = scenario === "current objective after reads and duplicate draft"
      const unchanged = scenario === "selector write unchanged"
      const omitted = endLine !== undefined
      const longer = scenario === "selector omitted targets on a longer complete read"
      const malformed = scenario === "scoped proposal with selector"
      const selector = scenario === "missing selectors across tools" || unchanged || omitted || malformed || !!line
      const additive = scenario.startsWith("additive edit ")
      const recorded = range || additive || contract || syntax || fields || replaceAll || objective || selector
      const saved = fields ? fieldFixture : syntaxFixture
      const accepted = scenario === "scoped empty accepted" || scenario === "scoped range accepted" || scenario === "additive edit after syntax rejection" || (scoped && scenario.endsWith(" accepted")) || scenario === "contract accepted" || (selector && count === 4 && !malformed) || scenario === "replaceAll checked lines" || fields || scenario === "edit correction accepted" || scenario === "anchor exact accepted" || direct || scenario === "anchor ambiguous" || scenario === "syntax accepted"
      const model = handoff || correction || anchor || recorded ? "nemotron-nano:9b-v2-q4_K_M" : small
      const plan = scenario === "selector ambiguous target" ? selectorFixture.plan.replace("Files: `server.mjs`", "Files: `server.mjs`, `other.js`") :
        additive ? objectiveFixture.plan.replace(/- \[ \] .*/, "- [ ] Add a standalone direct-execution entry point after the existing createServer({ file }) factory. " +
          "When run directly, start the server using PORT and TASKS_FILE. Leave the factory body unchanged for the later API item and keep imports listener-free.") :
        range ? (scenario.endsWith("multiple targets") ? range.plan.replace(/(Implement GET[^\n]*\n  Files: `server.mjs`)/, "$1, `other.js`") : range.plan) :
        scoped ? scoped.plan : contract ? contractFixture.plan : selector ? selectorFixture.plan : objective ? objectiveFixture.plan : replaceAll ? anchorFixture.plan : recorded ? saved.plan :
        "# Verified checklist\n- [ ] Correct the export\n  Files: `value.js`\n  Read: `contract.md`\n  Check: `node check.js`" +
        "\n- [ ] Inspect the display\n  Files: `display.js`\n  Check: `node check.js`"
      const items = Checklist.parseChecklist(plan, process.cwd(), "plan.md")
      const current = range || syntax || fields ? 1 : 0
      const item = items[current]
      const file = item.files[0]
      const manifest = recorded ? syntaxFixture.manifest : JSON.stringify({ success: { test: item.check } })
      const sha = (text: string) => createHash("sha256").update(text).digest("hex")
      await using box = await tmpdir({
        config: {
          model: "ollama/" + model,
          snapshot: false,
          enabled_providers: ["ollama"],
          permission: { "*": "deny", read: "allow", edit: { [file]: anchor || recorded ? "ask" : "allow" }, bash: { [item.check]: "allow" } },
          agent: { code: { steps: scenario === "step limit" ? 3 : empty ? 10 : 8 } },
          immutable_inputs: { "sovereign.verify.json": sha(manifest), ...(contract && { "smoke.test.mjs": sha(contractFixture.caller) }) },
          provider: {
            ollama: {
              npm: "@ai-sdk/openai-compatible",
              options: { baseURL: "http://127.0.0.1:11434/v1" },
              models: { [model]: { name: model, tool_call: true, limit: { context: 32768, output: 2048 } } },
            },
          },
        },
      })
      const files = {
        "plan.md": plan,
        "sovereign.verify.json": manifest,
        [file]: longer ? "// observed line\n".repeat(83) + anchorFixture.source : range ? range.source : scoped ? scoped.source : additive || contract || replaceAll || objective || selector ? anchorFixture.source : recorded ? saved.source : "export default 0",
        [item.read[0]]: recorded ? syntaxFixture.reference : "Export one." + (handoff ? "\nDetail.".repeat(39) + "\nBeyond first page." : ""),
      }
      if (contract) files["smoke.test.mjs"] = contractFixture.caller
      await Promise.all(Object.entries(files).map(([file, text]) => writeFile(path.join(box.path, file), text)))
      const request = async (route: string, body: unknown) => {
        const response = await Server.Default().app.request(route, {
          method: "POST",
          headers: { "x-kilo-directory": box.path, "content-type": "application/json" },
          body: JSON.stringify(body),
        })
        if (!response.ok) throw new Error(await response.text())
        return response.json()
      }
      const { id } = await request("/session", { title: "Checklist recovery" })
      const messageID = MessageID.ascending()
      const receipt = range ? range.prior : saved.prior
      const prior = {
        ...receipt, messageID: MessageID.make(receipt.messageID), partID: PartID.make(receipt.partID),
        sessionID: id, workdir: box.path, outputPath: path.join(box.path, "prior-output"),
      }
      await Checklist.save({
        root: box.path,
        plan: "plan.md",
        sha256: sha(plan),
        submission: "approved",
        owner: id,
        session: id,
        turn: handoff || recorded ? messageID : "old",
        status: handoff || recorded ? "running" : "blocked",
        items: items.map((i, n) => ({
          ...i,
          status: n < current ? "completed" : n === current ? "current" : "planned",
          ...(n < current && { receipt: prior, attempt: { part: prior.partID, call: prior.call, turn: prior.turn, exit: 0 } }),
          ...(!n && scenario === "reopened check" && {
            attempt: { part: "prt_old", call: "prior", turn: "old", exit: 0 },
            receipt: { partID: PartID.make("prt_old"), messageID: MessageID.ascending(), sessionID: id,
              workdir: box.path, command: item.check, sha256: sha(""), snapshot: "old-tree",
              call: "prior", turn: "old", exit: 0, outputPath: "old-output", outputBytes: 0 },
          }),
        })),
      })
      const original = globalThis.fetch
      const stopping = Promise.withResolvers<void>()
      const catalogs: string[][] = []
      const calls: { role: string; content: string }[][] = []
      globalThis.fetch = Object.assign(
        async (input: RequestInfo | URL, init?: RequestInit) => {
          const req = new Request(input, init)
          if (req.method !== "POST") return Response.json({ models: [{ name: model }] })
          const body = await req.json()
          const n = body.tools?.length ? calls.push(body.messages) : 0
          if (n) catalogs.push(body.tools.map((tool: { function: { name: string } }) => tool.function.name))
          if ((range || selector) && n >= proposalAt) {
            const spec = body.tools[0].function
            expect(spec.description).toContain(path.join(box.path, file))
            expect(spec.description).toContain(range ? "lines 1-13" : longer ? "lines 1-88" : "lines 1-5")
            expect(spec.description).toContain(sha(files[file]))
            expect(Object.keys(spec.parameters.properties)).toEqual(["content"])
            expect(spec.parameters).toMatchObject({ required: ["content"], additionalProperties: false })
          }
          const read = (filePath: string) => ({ tool_calls: [{ function: { name: "read", arguments: { filePath } } }] })
          if (scenario === "anchor stale read" && n === 4)
            await writeFile(path.join(box.path, file), "export default 2")
          if (scenario === "syntax stale write" && n === 3) await writeFile(path.join(box.path, file), saved.source + "// newer\n")
          if ((scenario === "scoped range stale edit" && n === 3) || (scenario === "scoped range stale write" && n === 4))
            await writeFile(path.join(box.path, file), files[file] + "// newer\n")
          if (empty && n === proposalAt) {
            if (scenario.endsWith("stale")) await writeFile(path.join(box.path, file), files[file] + "// newer\n")
            if (scenario.endsWith("user Stop")) {
              stopping.resolve()
              await new Promise<void>(resolve => req.signal.addEventListener("abort", () => resolve(), { once: true }))
            }
          }
          const message = () => {
            if (range && n) {
              const filePath = path.join(box.path, file)
              if (n === 1) return { tool_calls: [{ function: { name: "read", arguments: {
                filePath, ...(scenario.endsWith("partial read") && { offset: 2 }),
              } } }] }
              if (empty && n === 2) return {}
              if (empty && n >= proposalAt) {
                if (scenario.endsWith("prose")) return { content: "I will update the file." }
                if (n === proposalAt || scenario.endsWith("repeated")) return {}
              }
              if (n < proposalAt) return { tool_calls: [{ function: { name: "edit_lines", arguments: {
                filePath: n === 3 && scenario.endsWith("different target") ? item.read[0] : filePath,
                ...(n === proposalAt - 2 ? range.edit : range.selector),
              } } }] }
              const content = scenario === "scoped empty duplicate"
                ? [...files[file].split("\n").slice(0, emptyFixture.edit.startLine - 1), emptyFixture.edit.newString].join("\n")
                : scenario.endsWith("equivalent") ? files[file].trimEnd().slice(0, -1) + rangeFixture.newString + "\n"
                : files[file].replace("writeHead(501)", "writeHead(404)")
              const proposal = { function: { name: "propose_file", arguments: { content } } }
              return { tool_calls: scenario.endsWith("double proposal") ? [proposal, proposal] : [proposal] }
            }
            if (n === 1 && handoff) return { content: "Could you provide the exact modifications needed?" }
            if ((n === 1 && scenario !== "unobserved anchor") || (n === 3 && scenario === "repeated read")) return read(replaceAll || objective || selector || scoped ? path.join(box.path, file) : file)
            if (additive) {
              const filePath = path.join(box.path, file)
              const comment = n === 2 ? "// Implementation of server logic using PORT and TASKS_FILE will be added here"
                : n === 3 ? "// Implementation using PORT and TASKS_FILE will go here" : "// Start server logic here"
              const newString = [
                "httpServer((request, response) => {", "  if (process.env.NODE_ENV === 'development') {",
                "    const port = process.env.PORT || 3000;", "    const tasksFile = process.env.TASKS_FILE || 'tasks.json';",
                "    " + comment, "  } else {", "    // Production implementation", "  }", "});",
              ].join("\n")
              const proposal = n === 2
                ? { name: "edit", arguments: { oldString: "httpServer((_request, response) => response.writeHead(501).end());", newString } }
                : { name: "edit_lines", arguments: n === 4 && accepted
                    ? { filePath, startLine: 5, endLine: 5, newString: "}\nexport const added = true;" }
                    : { filePath, startLine: 4, endLine: 5, newString } }
              return { tool_calls: [{ function: proposal }] }
            }
            if (selector) {
              const filePath = path.join(box.path, file)
              if (omitted && n === 2) return { tool_calls: [{ function: {
                name: "edit_lines", arguments: { filePath, startLine: 5, endLine: 5, newString: "const pending = true;" },
              } }] }
              const target = n === 2 && line ? {} : line ?? { filePath }
              const proposal = n === 4
                ? { name: "propose_file", arguments: { ...(malformed && { endLine: 5 }),
                    content: unchanged ? files[file] : files[file] + "// model-supplied correction\n" } }
                : { name: n === 2 ? "edit" : "edit_lines", arguments: { ...target, ...(omitted && { endLine }), newString: unchanged ? "export default 42" : selectorFixture.newString } }
              return { tool_calls: [{ function: proposal }] }
            }
            if (scoped) {
              const filePath = path.join(box.path, file)
              if (staticItem && n === 2) return { tool_calls: [{ function: { name: "edit_lines", arguments: { filePath, ...staticFixture.edit } } }] }
              if (n === count - 2) return { tool_calls: [{ function: { name: "edit_lines",
                arguments: { ...(staticItem && { filePath }), ...scoped.selector } } }] }
              if (n === count - 1) return { tool_calls: [{ function: { name: "propose_file", arguments: scoped.proposal } }] }
              if (scenario === "scoped syntax range accepted") {
                const row = files[file].split("\n")[4]
                return { tool_calls: [{ function: { name: "edit_lines", arguments: { filePath, startLine: 5, endLine: 5,
                  newString: row.replace("writeHead(501)", "writeHead(404)") } } }] }
              }
              if (scenario === "scoped syntax anchor denied" || scenario === "scoped syntax edit equivalent") {
                const edit = scenario.endsWith("equivalent")
                  ? { oldString: staticFixture.source, newString: staticFixture.proposal.content }
                  : { oldString: "writeHead(501)", newString: "writeHead(404)" }
                return { tool_calls: [{ function: { name: "edit", arguments: { filePath, ...edit } } }] }
              }
              const content = accepted || scenario.endsWith(" denied") ? files[file].replace("writeHead(501)", "writeHead(404)")
                : scenario.endsWith("then contract") ? files[file].replace("export function createServer", "function createServer")
                : scoped.proposal.content + (scenario.endsWith("second failure") ? "\n// distinct" : "")
              return { tool_calls: [{ function: { name: "write",
                arguments: { filePath: scenario.endsWith("different target") ? item.read[0] : filePath, content } } }] }
            }
            if (contract) {
              const filePath = path.join(box.path, file)
              if (n === 2) return { tool_calls: [{ function: { name: "edit", arguments: { filePath, ...contractFixture.syntax } } }] }
              if (n === 3) return { tool_calls: [{ function: { name: "edit_lines", arguments: { filePath, ...contractFixture.contract } } }] }
              const args = scenario === "contract equivalent" || scenario === "contract second failure"
                ? { filePath, oldString: files[file].slice(files[file].indexOf("\n") + 1).trimEnd(),
                    newString: contractFixture.contract.newString + (scenario === "contract second failure" ? "\n// distinct" : "") }
                : { filePath: scenario === "contract different target" ? item.read[0] : filePath, oldString: "writeHead(501)", newString: "writeHead(404)" }
              return { tool_calls: [{ function: { name: "edit", arguments: args } }] }
            }
            if (objective) return { tool_calls: [{ function: {
              name: "edit_lines", arguments: { filePath: path.join(box.path, file), ...objectiveFixture.rangeEdit },
            } }] }
            if (replaceAll) {
              const filePath = path.join(box.path, file)
              const proposal = n === 2
                ? { name: "edit", arguments: { ...anchorFixture.input, filePath } }
                : accepted
                  ? { name: "edit_lines", arguments: { filePath, startLine: 4, endLine: 4, newString: "  return httpServer();" } }
                  : { name: "edit", arguments: { filePath, oldString: "httpServer", newString: "serve", replaceAll: true } }
              return { tool_calls: [{ function: proposal }] }
            }
            if (fields) {
              const proposal = n === 4
                ? { name: "edit_lines", arguments: { filePath: file, startLine: 16, endLine: 16, newString: "      response.end('[]');" } }
                : { name: "edit", arguments: { ...(n === 3 && { filePath: path.join(box.path, file) }), newString: saved.newString } }
              return { tool_calls: [{ function: proposal }] }
            }
            if (syntax) {
              const filePath = n === 3 && scenario === "syntax different file" ? item.read[0] : file
              const valid = syntaxFixture.oldString.replace("handleTasks(request, response);", "response.end('[]');")
              const newString = n === 2 ? saved.newString : scenario === "syntax second invalid" ? saved.newString + " " : valid
              const proposal = scenario === "syntax stale write"
                ? { name: "write", arguments: { filePath, content: saved.source.replace(syntaxFixture.oldString, newString) } }
                : scenario === "syntax equivalent" && n === 3
                  ? { name: "edit", arguments: { filePath, oldString: "} " + syntaxFixture.oldString, newString: "} " + saved.newString } }
                  : { name: "edit", arguments: { filePath, oldString: syntaxFixture.oldString, newString } }
              return { tool_calls: [{ function: proposal }] }
            }
            if (anchor || scenario === "unobserved anchor") {
              const exact = { name: "edit", arguments: {
                ...((direct || n > 2 || scenario === "unobserved anchor") && { filePath: path.join(box.path, file) }),
                oldString: scenario === "anchor ambiguous" ? "e" : "export default 99", newString: "export default 9",
              } }
              if (n < (direct ? 3 : 4) || scenario === "anchor repeated") return { tool_calls: [{ function: exact }] }
              const proposal = scenario === "anchor exact accepted"
                ? { name: "edit", arguments: { filePath: "value.js", oldString: files[file], newString: "export default 1" } }
                : { name: "edit_lines", arguments: {
                    filePath: scenario === "anchor different file" ? "contract.md" : "value.js",
                    startLine: 1, endLine: 1, newString: "export default 1",
                  } }
              return { tool_calls: [{ function: proposal }] }
            }
            if (correction || scenario === "mixed rejected edits") {
              const edit = (filePath?: string) => ({ function: {
                name: "edit", arguments: { oldString: "default 0", newString: "default 1", filePath },
              } })
              if (scenario === "mixed rejected edits") return { tool_calls: [edit(), edit("contract.md")] }
              if (n === 2 || scenario === "edit correction missing target") return { tool_calls: [edit()] }
              return { tool_calls: [edit(scenario === "edit correction accepted" ? "value.js" : "contract.md")] }
            }
            if (n === 2 && scenario === "decision") return { content: "Which export should I change?" }
            if (n === 3 && scenario === "denied tool") return read("plan.md")
            return { content: n === 2 ? "I will modify the source to implement the contract." : "Done." }
          }
          return new Response(
            [
              { model, message: message() },
              { model, message: {}, done: true, done_reason: "stop", prompt_eval_count: empty && n === proposalAt ? 4204 : 4824, eval_count: empty && n === proposalAt ? 236 : 148 },
            ]
              .map((row) => JSON.stringify(row))
              .join("\n"),
          )
        },
        { preconnect: original.preconnect },
      )
      try {
        const turn = request("/session/" + id + "/message", {
          agent: "code",
          messageID,
          parts: [
            range || additive || contract || handoff || replaceAll || objective || selector ? { type: "text", synthetic: true, text: Checklist.instruction(item) }
              : { type: "text", text: "Continue checklist" },
          ],
        })
        const pending = (kind: "question" | "permission") =>
          Effect.runPromise(pollWithTimeout(Effect.promise(async () => {
            const res = await Server.Default().app.request("/" + kind, { headers: { "x-kilo-directory": box.path } })
            return (await res.json()).find((r: { sessionID: string }) => r.sessionID === id)
          }), "Missing checklist " + kind))
        const authorize = async (answer = "Authorize this target") => {
          const question = await pending("question")
          if ((scoped && calls.length >= count - 1) || (selector && calls.length === 4)) expect(question.questions[0].question).toContain(
            calls.length === count && ["scoped syntax range accepted", "scoped syntax anchor denied", "scoped syntax edit equivalent"].includes(scenario)
              ? "Authorize edit" : "Authorize write")
          if (fields || (selector && !omitted)) expect(calls).toHaveLength(4)
          expect(question.questions[0].question).toContain(path.join(box.path, file))
          if (range) expect(question.questions[0].question).toContain(calls.length >= proposalAt ? "Authorize write" : "Authorize edit")
          const expected = range && scenario.includes("stale") && calls.length === count ? files[file] + "// newer\n"
            : scenario === "anchor stale read" && calls.length === 4 ? "export default 2"
            : scenario === "syntax stale write" && calls.length === 3 ? saved.source + "// newer\n" : files[file]
          expect(await Bun.file(path.join(box.path, file)).text()).toBe(expected)
          await request("/question/" + question.id + "/reply", { answers: [[answer]] })
        }
        if (range) {
          await authorize()
          if (scenario.endsWith("user Stop")) {
            await stopping.promise
            await request("/session/" + id + "/abort", {})
          }
          if (!empty && !scenario.endsWith("different target")) await authorize(scenario.endsWith("target denied") ? "Deny" : undefined)
          if (scenario === "scoped empty denied" || scenario === "scoped empty duplicate") await authorize()
          if (count === 4 && !accepted && !scenario.endsWith("double proposal")) await authorize()
        } else if (scoped) {
          if (staticItem) await authorize()
          await authorize()
          if (!accepted && !scenario.endsWith("different target")) await authorize()
        } else if (contract) {
          await authorize()
          await authorize()
          if (!accepted && scenario !== "contract different target") await authorize()
        }
        if (omitted || additive || objective || replaceAll || anchor || syntax || scenario === "unobserved anchor") await authorize()
        if ((additive && !accepted) || objective || (syntax && scenario !== "syntax different file")) await authorize()
        if (scenario === "anchor range denied") await authorize("Deny")
        if ((accepted && !syntax) || scenario === "anchor stale read") await authorize()
        const denyDiff = scenario === "scoped empty denied" || scenario === "scoped range denied" || scenario === "syntax denied" || scenario.endsWith("contract denied") || scenario === "scoped syntax denied" || scenario === "scoped syntax anchor denied"
        if (((anchor || recorded) && accepted) || denyDiff) {
          const diff = await pending("permission")
          expect(diff.permission).toBe("edit")
          if (additive) expect(diff.metadata.observedRange).toMatchObject({ startLine: 5, endLine: 5, oldString: "}" })
          if (scenario === "scoped syntax range accepted")
            expect(diff.metadata.observedRange).toMatchObject({ startLine: 5, endLine: 5, oldString: staticFixture.source.split("\n")[4] })
          if (contract || range) expect(diff.metadata.diff).toContain("writeHead(404)")
          if (fields) {
            expect(diff.metadata.observedRange).toMatchObject({ startLine: 16, endLine: 16, oldString: "      // Read and return tasks array" })
            expect(diff.metadata.diff).toMatch(/^\+ +response\.end\('\[\]'\);$/m)
          }
          if (selector && !unchanged) expect(diff.metadata.diff).toContain("+// model-supplied correction")
          if (replaceAll) expect(diff.metadata.observedRange).toMatchObject({ startLine: 4, endLine: 4 })
          if (direct) expect(diff.metadata.observedRange).toMatchObject({ startLine: 1, endLine: 1, oldString: files[file] })
          expect(diff.metadata.expectedSourceHash).toBe(sha(files[file]))
          expect(await Bun.file(path.join(box.path, file)).text()).toBe(files[file])
          if (syntax) expect(diff.metadata.diff).toContain("response.end('[]')")
          await request("/permission/" + diff.id + "/reply", { reply: denyDiff ? "reject" : "once" })
        }
        if (scenario === "reopened check" || (accepted && !unchanged)) {
          const check = await pending("permission")
          expect(check.patterns).toEqual([item.check])
          await request("/permission/" + check.id + "/reply", { reply: "reject" })
        }
        const reply = await turn
        expect(calls).toHaveLength(count)
        if (range) {
          const target = path.join(box.path, file)
          const res = await Server.Default().app.request("/session/" + id + "/message", { headers: { "x-kilo-directory": box.path } })
          const rows = await res.json() as MessageV2.WithParts[]
          const parts = rows.flatMap(row => row.parts).filter(p => p.type === "tool")
          const read = parts.find(p => p.tool === "read" && p.state.input.filePath === target)!
          const [draft, bounds] = parts.filter(p => p.tool === "edit" || p.tool === "edit_lines")
          expect(draft.state).toMatchObject({ status: "error", input: range.edit,
            error: expect.stringContaining(range.diagnostic), metadata: { rejectedDraft: { baseHash: range.baseHash } } })
          expect(bounds.state).toMatchObject({ status: "error", input: range.selector })
          if (empty) {
            expect(bounds.state).toMatchObject({ error: range.error })
            expect(catalogs.slice(proposalAt - 1)).toEqual(Array(count - proposalAt + 1).fill(["propose_file"]))
            for (const messages of calls.slice(proposalAt - 1)) {
              const prompt = messages.at(-1)?.content
              for (const value of [bounds.callID, read.id, range.baseHash, files[file]]) expect(prompt).toContain(value)
            }
            if (count > proposalAt) {
              const blank = rows.find(r => r.info.role === "assistant" && r.info.tokens.output === 236)!
              expect(blank.info).toMatchObject({ finish: "stop" })
              expect(blank.parts.map(p => p.type)).toEqual(["step-start", "step-finish"])
            }
            const proposals = parts.filter(p => p.tool === "propose_file")
            const mapped = accepted || scenario.endsWith("denied") || scenario.endsWith("duplicate")
            expect(proposals).toHaveLength(scenario.endsWith("double proposal") ? 2 : mapped ? 1 : 0)
            expect(parts.filter(p => p.tool === "write").map(p => p.state.input)).toEqual(mapped ? [
              { filePath: target, content: proposals[0].state.input.content, expectedSourceHash: range.baseHash },
            ] : [])
          } else if (count === 4) {
            expect(bounds.state).toMatchObject({ error: rangeFixture.error, metadata: { outOfRangeRead: read.id } })
            expect(catalogs[3]).toEqual(["propose_file"])
            const prompt = calls[3].at(-1)?.content
            for (const evidence of [rangeFixture.error, bounds.callID, read.id, range.baseHash, files[file].trimEnd()])
              expect(prompt).toContain(evidence)
            const double = scenario.endsWith("double proposal")
            expect(parts.filter(p => p.tool === "propose_file")).toHaveLength(double ? 2 : 1)
            expect(parts.filter(p => p.tool === "write").map(p => p.state.input)).toEqual(double ? [] : [
              expect.objectContaining({ filePath: target, expectedSourceHash: range.baseHash }),
            ])
          } else {
            expect(parts.some(p => p.tool === "propose_file" || p.tool === "write")).toBe(false)
          }
          const expected = accepted ? files[file].replace("writeHead(501)", "writeHead(404)") :
            scenario.includes("stale") ? files[file] + "// newer\n" : files[file]
          expect(await Bun.file(target).text()).toBe(expected)
          const state = await Checklist.load(id)
          expect(state?.reason).toContain(reason)
          expect(state?.items[0].receipt).toEqual(prior)
          expect(state?.items[1].status).toBe("current")
          expect(state?.items[1].receipt).toBeUndefined()
          return
        }
        if (scenario === "reopened check") {
          const state = await Checklist.load(id)
          expect(reply.parts).toContainEqual(expect.objectContaining({
            tool: "bash", state: expect.objectContaining({ input: expect.objectContaining({ command: item.check }) }),
          }))
          expect(state?.status).toBe("blocked") // No snapshot in this control.
          expect(state?.items[0].receipt?.turn).toBe("old")
          return
        }
        expect(calls[0].filter((m) => m.role === "tool").map((m) => m.content)).toEqual([
          expect.stringContaining(recorded ? syntaxFixture.reference.split("\n")[0] : "Export one."),
        ])
        expect(JSON.stringify(calls[0])).not.toContain("Inspect the display")
        if (handoff) {
          expect(calls[0]).toContainEqual(expect.objectContaining({ role: "user", content: Checklist.instruction(item) }))
          expect(JSON.stringify(calls[0])).toContain("Use offset=41 to continue")
          expect(JSON.stringify(calls[0])).not.toContain("Beyond first page.")
        }
        if (count > 1) expect(calls[1].filter((m) => m.role === "tool").map((m) => m.content)).toEqual([
          expect.stringContaining(files[item.read[0]].split("\n").slice(0, 40).join("\n").trimEnd()),
          expect.stringContaining(files[file].replace(/\n$/, "")),
        ])
        if (count > 2) {
          expect(calls[2].at(-1)?.role).toBe("user")
          expect(calls[2].at(-1)?.content).toContain(Checklist.instruction(item))
          expect(JSON.stringify(calls[2])).not.toContain("Inspect the display")
        }
        if (additive) {
          const target = path.join(box.path, file)
          const example = "edit_lines with " + JSON.stringify({
            filePath: target, startLine: 5, endLine: 5, newString: "}\n<your addition>",
          })
          expect(calls[0].at(-1)?.content).not.toContain("<your addition>")
          for (const messages of calls.slice(1)) {
            expect(messages.at(-1)?.content).toContain(example)
            expect(messages.at(-1)?.content?.endsWith(Checklist.instruction(item))).toBe(true)
          }
          expect(calls[2].at(-1)?.content).toContain('["filePath"]: is missing')
          expect(calls[3].at(-1)?.content).toContain("Unexpected token")
          expect(catalogs[3].sort()).toEqual(["edit", "edit_lines"])
          expect(await Bun.file(target).text()).toBe(accepted ? files[file] + "export const added = true;\n" : files[file])
          const state = await Checklist.load(id)
          expect(state?.reason).toContain(reason)
          expect(state?.items[0].receipt).toBeUndefined()
          return
        }
        if (contract) {
          const prompt = calls[count - 1].at(-1)?.content
          if (scoped) {
            expect(catalogs[count - 2]).toEqual(["propose_file"])
            expect(calls[count - 2].at(-1)?.content).toContain(staticItem ? "Missing required startLine." : "Missing required filePath, startLine, endLine")
            const target = path.join(box.path, file)
            const diagnostic = staticItem ? `Proposed change would break JavaScript in ${target}: ${staticFixture.diagnostic}` : scopedFixture.contract.diagnostic
            expect(prompt).toContain(diagnostic)
            if (staticItem) {
              expect(calls[2].at(-1)?.content).toContain("(62:61)")
              expect(prompt).toContain("5 | " + staticFixture.source.split("\n")[4])
              expect(prompt).toContain(JSON.stringify(staticFixture.excerpt))
              expect(prompt).toContain(staticFixture.proposalHash)
            } else {
              expect(prompt).toContain(JSON.stringify(scopedFixture.contract.source))
              expect(prompt).toContain(JSON.stringify(scopedFixture.contract.related))
              expect(prompt).toContain(scopedFixture.contract.proposalHash)
            }
            const messages = await Server.Default().app.request("/session/" + id + "/message", { headers: { "x-kilo-directory": box.path } })
            const parts = (await messages.json() as MessageV2.WithParts[]).flatMap(row => row.parts)
            const read = parts.find(p => p.type === "tool" && p.tool === "read" && p.state.input.filePath === target)
            const failed = parts.find(p => p.type === "tool" && p.tool === "write")
            expect(failed).toMatchObject({ state: { status: "error", error: diagnostic,
              input: { filePath: target, expectedSourceHash: scoped.baseHash, content: scoped.proposal.content } } })
            expect(read).toMatchObject({ state: { status: "completed", metadata: { display: { sourceHash: scoped.baseHash } } } })
            expect(prompt).toContain('"receipt":"' + failed!.id + '"')
            expect(prompt).toContain('"read":"' + read!.id + '"')
          } else {
            expect(calls[2].at(-1)?.content).toContain("Unexpected reserved word 'await'. (17:17)")
            expect(prompt).toContain('Immutable caller smoke.test.mjs:6 imports "createServer". The current export is at server.mjs:3.')
            expect(prompt).toContain(contractFixture.proposalHash)
          }
          expect(prompt).toContain(scoped?.baseHash ?? anchorFixture.baseHash)
          expect(prompt).toContain(Checklist.instruction(item))
          expect(catalogs[count - 1].sort()).toEqual(staticItem ? ["edit", "edit_lines", "write"] : scoped ? ["write"] : ["edit", "edit_lines"])
          expect(await Bun.file(path.join(box.path, file)).text()).toBe(accepted ? files[file].replace("writeHead(501)", "writeHead(404)") : files[file])
          const state = await Checklist.load(id)
          expect(state?.reason).toContain(reason)
          expect(state?.items[0].receipt).toBeUndefined()
          return
        }
        if (objective) {
          for (const messages of calls) {
            const last = messages.at(-1)!
            expect(last.role).toBe("user")
            expect(last.content).toContain("reference material only as evidence")
            expect(last.content).toContain("Defer later items")
            expect(last.content).toContain("smallest independently checkable change")
            expect(last.content.endsWith(Checklist.instruction(item))).toBe(true)
            for (const later of items.slice(1)) expect(JSON.stringify(messages)).not.toContain(later.title)
          }
          for (const catalog of catalogs.slice(0, 2)) expect(catalog.sort()).toEqual(["bash", "edit", "edit_lines", "read", "write"])
          expect(calls[0].at(-2)?.content).toContain(syntaxFixture.reference.trimEnd())
          expect(calls[1].at(-2)?.content).toContain(files[file].trimEnd())
          expect(calls[2].at(-2)?.content).toContain("'return' outside of function")
          expect(calls[2].at(-1)?.content).toContain("Discard draft changes unrelated to the current objective")
          expect(catalogs[2].sort()).toEqual(["edit", "edit_lines"])
          expect(await Bun.file(path.join(box.path, file)).text()).toBe(files[file])
          const state = await Checklist.load(id)
          expect(state?.reason).toContain(reason)
          expect(state?.status).toBe("blocked")
          expect(state?.items.map(i => [i.status, i.receipt])).toEqual([
            ["current", undefined], ["planned", undefined], ["planned", undefined],
          ])
          return
        }
        if (selector) {
          const target = path.join(box.path, file)
          if (!accepted) {
            expect(catalogs.at(-1)?.sort()).toEqual(malformed ? ["propose_file"] : ["edit", "edit_lines"])
            expect((await Checklist.load(id))?.reason).toContain(reason)
            expect(await Bun.file(target).text()).toBe(files[file])
            return
          }
          if (!omitted && !longer) expect(calls[2].at(-1)?.content).toContain(JSON.stringify({ filePath: target, startLine: 1, endLine: 5,
            newString: "<your complete updated lines>" }))
          expect(calls[3].at(-2)?.content).toContain(omitted ? "Missing required startLine." : line ? "Missing required filePath, startLine, endLine" : "Missing required startLine, endLine")
          const prompt = calls[3].at(-1)?.content
          expect(catalogs[3]).toEqual(["propose_file"])
          expect(prompt).not.toContain("<your addition>")
          expect(prompt).toContain("propose_file")
          expect(prompt).toContain(sha(files[file]))
          expect(prompt).toContain(files[file].trimEnd())
          expect(prompt).toContain(Checklist.instruction(item))
          expect(await Bun.file(target).text()).toBe(unchanged ? files[file] : files[file] + "// model-supplied correction\n")
          if (unchanged) expect((await Checklist.load(id))?.reason).toContain(reason)
          expect((await Checklist.load(id))?.items.map(i => i.status)).toEqual(["current", "planned", "planned"])
          return
        }
        if (fields) {
          const prompt = calls[3].at(-1)?.content
          expect(catalogs[3].sort()).toEqual(["edit", "edit_lines"])
          expect(prompt).toContain(path.join(box.path, file))
          expect(prompt).toMatch(/Authorized read prt_\w+ .*lines 1-28/)
          expect(prompt).toContain(saved.baseHash)
          expect(prompt).toContain(saved.source.trimEnd().split("\n").map((line, i) => `${i + 1} | ${line}`).join("\n"))
          expect(prompt).toContain('Field failures seen this item turn:\n- ["filePath"]: is missing and is required\n- Missing required oldString')
          expect(prompt).toContain("edit_lines")
          expect(prompt).toContain(Checklist.instruction(item))
          expect(await Bun.file(path.join(box.path, file)).text()).toBe(saved.source.replace("// Read and return tasks array", "response.end('[]');"))
          const state = await Checklist.load(id)
          expect(state?.items.map(i => i.status)).toEqual(["completed", "current", "planned"])
          expect(state?.items[0].receipt).toEqual(prior)
          expect(state?.items[1].receipt).toBeUndefined()
          return
        }
        if (syntax) {
          const prompt = calls[2].at(-1)?.content
          expect(prompt).toContain("Unexpected token (78:4)")
          expect(prompt).toContain(JSON.stringify({ line: 78, source: "  } else {" }))
          expect(prompt).toContain(saved.baseHash)
          expect(prompt).toContain(syntaxFixture.proposalHash)
          expect(catalogs[2].sort()).toEqual(scenario === "syntax stale write" ? ["write"] : ["edit", "edit_lines"])
          const state = await Checklist.load(id)
          expect(state?.status).toBe("blocked")
          expect(state?.items.map(i => i.status)).toEqual(["completed", "current", "planned"])
          expect(state?.items[0].receipt).toEqual(prior)
          expect(state?.items[1].receipt).toBeUndefined()
          if (!accepted) expect(state?.reason).toContain(reason)
          const expected = accepted ? saved.source.replace("handleTasks(request, response);", "response.end('[]');") :
            scenario === "syntax stale write" ? saved.source + "// newer\n" : saved.source
          expect(await Bun.file(path.join(box.path, file)).text()).toBe(expected)
          return
        }
        if (replaceAll) {
          const messages = await Server.Default().app.request("/session/" + id + "/message", { headers: { "x-kilo-directory": box.path } })
          const parts = (await messages.json() as MessageV2.WithParts[]).flatMap(row => row.parts)
          const target = path.join(box.path, file)
          const read = parts.find(p => p.type === "tool" && p.tool === "read" && p.state.input.filePath === target)
          const failed = parts.find(p => p.type === "tool" && p.tool === "edit" && p.state.status === "error")
          expect(read?.id).toBeDefined()
          expect(failed).toMatchObject({ state: { input: { ...anchorFixture.input, filePath: target }, error: anchorFixture.error,
            metadata: { missingAnchorRead: read!.id } } })
          const prompt = calls[2].at(-1)?.content
          expect(prompt).toContain("Authorized read " + read!.id + ", lines 1-5, SHA-256 " + anchorFixture.baseHash)
          expect(prompt).toContain(anchorFixture.error)
          expect(catalogs[2].sort()).toEqual(["edit", "edit_lines"])
          expect(await Bun.file(target).text()).toBe(accepted
            ? anchorFixture.source.replace("httpServer((_request, response) => response.writeHead(501).end())", "httpServer()")
            : anchorFixture.source)
          const state = await Checklist.load(id)
          expect(state?.reason).toContain(reason)
          expect(state?.items.map(i => i.status)).toEqual(["current", "planned", "planned"])
          expect(state?.items[0].receipt).toBeUndefined()
          return
        }
        if (anchor) {
          expect(catalogs.at(-1)?.sort()).toEqual(["edit", "edit_lines"])
          const prompt = calls.at(-1)?.at(-1)?.content
          expect(prompt).toContain(path.join(box.path, file))
          if (scenario === "anchor ambiguous") {
            expect(prompt).toContain('oldString "e"')
            expect(prompt).toContain("Found multiple matches")
          } else {
            expect(prompt).toContain('oldString "export default 99"')
            expect(prompt).toContain("Could not find oldString")
            expect(prompt).toContain(JSON.stringify({ line: 1, source: files[file] }))
          }
          expect(prompt).toMatch(/Authorized read prt_\w+, lines 1-1/)
          expect(prompt).toContain(sha(files[file]))
          expect(prompt).toContain("edit_lines")
          expect(prompt).toContain(Checklist.instruction(item))
        }
        if (correction || anchor) {
          if (!direct) expect(calls[2].at(-1)?.content).toMatch(/latest edit call .*invalid arguments:.*filePath/s)
          expect(calls[2].at(-1)?.content).not.toContain("diagnosis decision")
          expect(await Bun.file(path.join(box.path, "contract.md")).text()).toBe(files[item.read[0]])
          const expected = scenario === "anchor stale read" ? "export default 2" : files[file]
          expect(await Bun.file(path.join(box.path, file)).text()).toBe(accepted ? "export default 1" : expected)
          if (accepted) {
            const state = await Checklist.load(id)
            expect(state?.status).toBe("blocked")
            expect(state?.items[0].status).toBe("current")
            expect(state?.items[0].receipt).toBeUndefined()
            return
          }
        }
        const state = await Checklist.load(id)
        expect(state?.reason).toContain(reason)
        expect(reply.parts).toContainEqual(expect.objectContaining({ type: "text", text: state?.reason }))
        expect(state?.status).toBe("blocked")
        expect(state?.items.map((i) => [i.status, i.receipt, i.attempt])).toEqual([
          ["current", undefined, undefined],
          ["planned", undefined, undefined],
        ])
      } finally {
        globalThis.fetch = original
      }
    },
    15000,
  )

  test.each([
    "same response", "empty after failed submission", "repeated empty", "step limit", "denied save",
    "text before save", "unchanged evidence", "planning question", "stop before save", "unsaved document",
    "repair malformed revision", "unchanged malformed revision", "denied malformed revision", "stale malformed revision",
    "stop during malformed revision", "invalid malformed revision", "repair assigned path", "repeat assigned path",
    "repair narrated reads", "repeat narrated reads", "checklist in chat",
    "edit before first save", "recover draft hash", "repeat draft hash", "changed draft hash", "unsaved draft hash",
    "null draft arguments", "mistyped draft arguments", "misnamed draft arguments", "repeat draft arguments", "deny draft arguments",
  ] as const)(
    "native Plan replay: %s",
    async (scenario) => {
      const name = "plans/design.md"
      const content = "# Verified checklist\n- [ ] Validate the output\n  Files: `output.js`\n  Check: `node check.js`"
      const schemaReplay = scenario.endsWith("draft arguments")
      const checklist = scenario === "checklist in chat"
      const blankReplay = scenario === "edit before first save"
      const revisionReplay = blankReplay || schemaReplay || scenario.endsWith("draft hash")
      const initialDraft = scenario === "changed draft hash" ? "# Earlier draft" : ""
      const narrated = scenario.endsWith("narrated reads")
      const trace = "[runs read on README.md]\n[runs read on browser.smoke.cjs]\n[runs read on smoke.test.mjs]\n[runs read on sovereign.verify.json]"
      const publicTask = "Read the public requirements and checks in `README.md`, `browser.smoke.cjs`, `smoke.test.mjs`, `sovereign.verify.json`. "
      const malformed = scenario.endsWith("malformed revision")
      const pathReplay = scenario.endsWith("assigned path")
      const corrected = content.replace("  Check:", "  Read: `check.js`\n  Check:")
      const item = content.slice(content.indexOf("- [ ]"))
      const duplicated = content.replace(item, corrected)
      const manifest = JSON.stringify({ success: { test: "node check.js" } })
      const sha = (text: string) => createHash("sha256").update(text).digest("hex")
      const permission = {
        "*": "deny",
        read: "allow",
        edit: { [name]: "allow" },
        plan_exit: scenario === "unsaved document" || malformed || pathReplay || narrated || revisionReplay || checklist ? { [name]: "allow" as const } : "allow",
      } as const
      await using box = await tmpdir({
        git: true,
        config: {
          model: "ollama/" + small,
          small_model: "ollama/" + small,
          snapshot: false,
          enabled_providers: ["ollama"],
          permission,
          agent: { plan: { permission, steps: scenario === "step limit" ? 2 : scenario === "unsaved document" || malformed ? 9 : 6 } },
          immutable_inputs: { "sovereign.verify.json": sha(manifest), ...(narrated || revisionReplay ? { "README.md": sha(publicTask) } : {}) },
          provider: {
            ollama: {
              npm: "@ai-sdk/openai-compatible",
              options: { baseURL: "http://127.0.0.1:11434/v1" },
              models: { [small]: { name: small, tool_call: true, limit: { context: 32768, output: 2048 } } },
            },
          },
        },
      })
      await mkdir(path.join(box.path, "plans"))
      await writeFile(path.join(box.path, "sovereign.verify.json"), manifest)
      const file = path.join(box.path, name)
      if (malformed) await writeFile(file, content)
      if (pathReplay || narrated || checklist) await writeFile(file, "")
      if (revisionReplay) await writeFile(file, initialDraft)
      if (narrated || revisionReplay) await writeFile(path.join(box.path, "README.md"), publicTask)
      const pending = ["empty after failed submission", "repeated empty", "step limit"].includes(scenario)
      const opening = ["text before save", "unchanged evidence", "stop before save"].includes(scenario)
      const saveStep = scenario === "text before save" ? 4 : opening ? 2 : 1
      const decision = "Which storage format must existing clients support?"
      const write = { function: { name: "write", arguments: { filePath: file, content } } }
      const submit = (path: string) => ({ function: { name: "plan_exit", arguments: { path } } })
      let calls = 0
      const original = globalThis.fetch
      globalThis.fetch = Object.assign(
        async (input: RequestInfo | URL, init?: RequestInit) => {
          const req = new Request(input, init)
          if (req.method !== "POST") return Response.json({ models: [{ name: small }] })
          const body = await req.json()
          let message: object = { content: "Session title" }
          if (body.tools?.length) {
            calls++
            if (revisionReplay) {
              const read = (filePath: string) => ({ function: { name: "read", arguments: { filePath } } })
              let invalidFields: Record<string, unknown> = { content, expectedSourceHash: null }
              if (scenario === "mistyped draft arguments") invalidFields = { content: [content] }
              if (scenario === "misnamed draft arguments") invalidFields = { text: content }
              const invalid = { function: { name: "write", arguments: { filePath: file, ...invalidFields } } }
              const withHash = (expectedSourceHash: string) => ({ function: { name: "write", arguments: { filePath: file, expectedSourceHash, content } } })
              if (blankReplay && calls <= 2) {
                const names = body.tools.map((t: { function: { name: string } }) => t.function.name)
                expect(names).toContain("read")
                expect(names).toContain("write")
                expect(names).not.toContain("edit")
                expect(names).not.toContain("edit_lines")
              }
              if (calls === 1) message = { tool_calls: [read("README.md")] }
              if (calls === 2) {
                if (blankReplay) message = { tool_calls: [
                  { function: { name: "edit", arguments: { filePath: file, oldString: "# Verified checklist", newString: content } } },
                  submit(file),
                ] }
                else if (schemaReplay) message = { tool_calls: [invalid, submit(file)] }
                else if (scenario === "unsaved draft hash") message = { tool_calls: [read(file), submit(file)] }
                else message = { tool_calls: [withHash(sha(publicTask))] }
              }
              if (calls === 3) {
                expect(body.tools.map((t: { function: { name: string } }) => t.function.name)).toEqual(["write"])
                const cue = body.messages.at(-1).content
                expect(cue).toContain("No native save succeeded")
                expect(cue).toContain("reference files")
                expect(cue).toContain(JSON.stringify({ filePath: file, expectedSourceHash: sha(initialDraft), content: "Complete Markdown plan" }))
                expect(await Bun.file(file).text()).toBe(initialDraft)
                if (scenario === "changed draft hash") await writeFile(file, "# Concurrent change")
                message = { tool_calls: [scenario === "repeat draft arguments" ? invalid :
                  withHash(scenario === "repeat draft hash" ? sha(publicTask) : sha(initialDraft))] }
              }
              if (calls === 4) {
                if (blankReplay) expect(body.tools.map((t: { function: { name: string } }) => t.function.name)).toContain("edit")
                expect(body.messages.at(-1).content).toContain("Submit the saved plan")
                message = { tool_calls: [submit(file)] }
              }
            } else if (narrated) {
              expect(body.model).toBe(small)
              if (calls === 2) {
                expect(body.messages.filter((m: { role: string }) => m.role === "tool")).toHaveLength(1)
                expect(JSON.stringify(body.messages.filter((m: { role: string }) => m.role === "tool"))).toContain(publicTask)
                const cue = body.messages.at(-1).content
                expect(cue).toContain("tool_calls")
                expect(cue).not.toContain(JSON.stringify({ filePath: path.join(box.path, "README.md") }))
                expect(cue).toContain(JSON.stringify({ filePath: path.join(box.path, "sovereign.verify.json") }))
                expect(cue).toContain(JSON.stringify({ path: file }))
                expect(await Bun.file(file).text()).toBe("")
              }
              message = calls === 2 && scenario === "repair narrated reads"
                ? { tool_calls: [write, submit(file)] } : { content: trace }
            } else if (pathReplay) {
              const badPath = file + "`}>" // Literal suffix from the rejected native write.
              const badWrite = { function: { name: "write", arguments: { filePath: badPath, content: content + "\n".repeat(calls) } } }
              const read = { function: { name: "read", arguments: { filePath: file } } }
              if (calls === 1 || calls === 3) {
                const reminder = calls === 1
                  ? body.messages.find((m: { content?: string }) => m.content?.includes("## Plan File\n")).content
                  : body.messages.at(-1).content
                const args = JSON.parse(reminder.split("\n").find((line: string) => line.startsWith('{"filePath"')))
                expect(args).toEqual({ filePath: file, content: expect.any(String) })
                expect(reminder).not.toContain("inline code span")
                expect(await Bun.file(file).text()).toBe("")
                expect(await Bun.file(badPath).exists()).toBe(false)
                if (calls === 3) expect(reminder).toContain("trailing markup")
                message = calls === 3 && scenario === "repair assigned path" ? { tool_calls: [
                  { function: { name: "write", arguments: { ...args, content } } }, submit(file),
                ] } : { tool_calls: [read] }
              } else message = { tool_calls: [badWrite] }
            } else if (malformed) {
              const read = { function: { name: "read", arguments: { filePath: file } } }
              if (calls === 1) message = { tool_calls: [read] }
              if (calls === 2) message = { tool_calls: [{ function: { name: "edit",
                arguments: { filePath: file, oldString: item, newString: corrected } } }] }
              if (calls === 3 || calls === 5) message = { tool_calls: [submit(file)] }
              if (calls === 4) {
                const direction = body.messages.at(-1).content
                expect(direction).toContain("Checklist line 2: expected an unchecked item title")
                expect(direction).toContain("2 | # Verified checklist")
                expect(direction).toContain(sha(duplicated))
                expect(direction).toContain(JSON.stringify({ filePath: file, content: "Complete Markdown plan" }))
                expect(body.tools.map((t: { function: { name: string } }) => t.function.name)).toEqual(["write"])
                expect(await Bun.file(file).text()).toBe(duplicated)
                if (scenario === "stale malformed revision") await writeFile(file, content)
                message = scenario === "unchanged malformed revision" ? { content: corrected } : { tool_calls: [
                  { function: { name: "write", arguments: { filePath: file,
                    content: scenario === "invalid malformed revision" ? duplicated : corrected } } },
                ] }
              }
            } else if (checklist) {
              if (calls === 1) message = { content: "I have prepared a plan." }
              if (calls === 2) {
                expect(body.messages.at(-1).content).toContain("No authorized draft write")
                message = { content: "Draft follows below.\n" + item }
              }
              if (calls === 3) {
                expect(await Bun.file(file).text()).toBe("")
                expect(body.tools.map((t: { function: { name: string } }) => t.function.name)).toEqual(["write"])
                message = { tool_calls: [write] }
              }
              if (calls === 4) message = { content: "" }
              if (calls === 5) {
                expect(body.messages.at(-1).content).toContain("Submit the saved plan with plan_exit")
                message = { tool_calls: [submit(file)] }
              }
            } else if (scenario === "unsaved document") {
              const instructions = body.messages.filter((m: { role: string }) =>
                m.role === "user" || m.role === "system").map((m: { content: string }) => m.content).join("\n")
              expect(instructions).toContain('"filePath":' + JSON.stringify(file))
              expect(instructions).not.toMatch(/generated filename|kebab-case-suffix|database-cache-plan|\.kilo[/\\]plans/i)
              if ([3, 5, 6, 8].includes(calls)) expect(body.messages.at(-1).content).toContain(file)
              // Premature native submission, empty stop, read, empty stop, narrated draft.
              if (calls === 1) message = { tool_calls: [submit(file)] }
              if (calls === 8) {
                expect(body.messages.at(-1).content).toContain("Submit the saved plan with plan_exit")
                message = { tool_calls: [submit(file)] }
              }
              if (calls === 2 || calls === 4 || calls === 7) message = { content: "" }
              if (calls === 3) message = { tool_calls: [{ function: { name: "read", arguments: { filePath: "sovereign.verify.json" } } }] }
              if (calls === 5) message = { content: "Content for the file:\n```markdown\n" + content + "\n```" }
              if (calls === 6) {
                expect(body.tools.map((tool: { function: { name: string } }) => tool.function.name)).toEqual(["write"])
                expect(await Bun.file(file).exists()).toBe(false)
                message = { tool_calls: [write] }
              }
            } else if (opening && calls === 1) message = { content: `plan_exit(path="${file}")` }
            else if (scenario === "planning question") message = { content: decision }
            else if (scenario === "unchanged evidence") message = { content: "I will save the plan now." }
            else if (scenario === "text before save" && calls === 2) {
              expect(body.messages.at(-1).content).toContain("native write")
              message = { tool_calls: [{ function: { name: "read", arguments: { filePath: "sovereign.verify.json" } } }] }
            } else if (scenario === "text before save" && calls === 3) message = { content: "The checklist is ready." }
            else if (calls === saveStep) {
              if (opening) expect(body.messages.at(-1).content).toContain("native write")
              message = {
                content: "I will save the plan and submit it.",
                tool_calls: [write, submit(pending ? path.join(box.path, "plans", "unsaved.md") : file)],
              }
            } else if (pending && calls === 2) message = { content: "" }
            else if (pending && calls === 3) {
              expect(JSON.stringify(body.messages)).toContain("Submit the saved plan with plan_exit")
              message = scenario === "repeated empty" ? { content: "" } : { tool_calls: [submit(file)] }
            } else message = { content: "I am blocked by the declined save." }
          }
          return new Response(
            [
              { model: small, message },
              { model: small, message: {}, done: true, done_reason: "stop", prompt_eval_count: 7264, eval_count: 1 },
            ]
              .map((row) => JSON.stringify(row))
              .join("\n"),
          )
        },
        { preconnect: original.preconnect },
      )

      async function request(route: string, body?: unknown) {
        const res = await Server.Default().app.request(route, {
          method: body === undefined ? "GET" : "POST",
          body: JSON.stringify(body),
          headers: { "content-type": "application/json", "x-kilo-directory": box.path },
        })
        if (!res.ok) throw new Error(await res.text())
        return res.json()
      }
      try {
        const session = await request("/session", { title: "Plan replay" })
        const url = "/session/" + session.id
        const turn = request(url + "/message", {
          agent: "plan",
          model: { providerID: "ollama", modelID: small },
          parts: [
            { type: "text", text: (narrated ? publicTask : "") + "The requested plan belongs at " + JSON.stringify(file) + ". Save and submit it for review." },
          ],
        })
        async function question() {
          for (;;) {
            const rows = (await request("/question")) as {
              id: string
              sessionID: string
              questions: { question: string }[]
            }[]
            const row = rows.find((row) => row.sessionID === session.id)
            if (row) return row
            await Promise.race([
              Bun.sleep(10),
              turn.then((value) => {
                throw new Error(JSON.stringify(value))
              }),
            ])
          }
        }
        try {
          if (revisionReplay) {
            const writes = scenario === "changed draft hash" ? 2 :
              scenario === "repeat draft arguments" || scenario === "repeat draft hash" ? 0 : 1
            for (let n = 0; n < writes; n++) {
              const auth = await question()
              if (schemaReplay) expect(calls).toBe(3)
              expect(auth.questions[0].question).toBe("Authorize write on " + file + " for this call?")
              await request("/question/" + auth.id + "/reply", { answers: [[scenario === "deny draft arguments" ? "Deny" : "Authorize this target"]] })
            }
            const saved = blankReplay || ["recover draft hash", "unsaved draft hash", "null draft arguments", "mistyped draft arguments", "misnamed draft arguments"].includes(scenario)
            if (saved) {
              const review = await question()
              expect(review.questions[0].question).toContain(name + " (" + sha(content) + ")")
              await request("/question/" + review.id + "/reject", {})
            }
            const answer = await turn
            expect(answer.info.error).toBeUndefined()
            expect(calls).toBe(saved ? 4 : 3)
            const rows: MessageV2.WithParts[] = await request(url + "/message")
            const receipts = rows.flatMap(row => row.parts).filter(p => p.type === "tool")
            expect(receipts.filter(p => p.tool === "read").map(p => p.state.input.filePath)).toEqual(["README.md", file])
            if (blankReplay) {
              expect(receipts[1]).toMatchObject({ tool: "edit", state: { status: "error", error: expect.stringContaining("unavailable tool") } })
              expect(receipts[2]).toMatchObject({ tool: "plan_exit", state: { status: "error" } })
            }
            if (schemaReplay) {
              expect(receipts[1]).toMatchObject({ tool: "write", state: { status: "error",
                error: scenario === "misnamed draft arguments" ? "Provide file content or the offered restoreChecked source hash" :
                  expect.stringContaining("The write tool was called with invalid arguments:") } })
              expect(receipts[2]).toMatchObject({ tool: "plan_exit", state: { status: "error",
                error: "Save the submitted plan with an authorized Plan write first" } })
            }
            const commits = receipts.filter(p => p.tool === "write" && p.state.status === "completed")
            expect(commits).toHaveLength(saved ? 1 : 0)
            if (saved) expect(commits[0].state).toMatchObject({ input: { filePath: file, expectedSourceHash: sha(initialDraft) },
              metadata: { committedWrite: { before: sha(initialDraft), after: sha(content) } } })
            expect(await Bun.file(file).text()).toBe(saved ? content : scenario === "changed draft hash" ? "# Concurrent change" : initialDraft)
            expect(await request("/question")).toEqual([])
            return
          }
          if (scenario === "repeat narrated reads") {
            const answer = await turn
            expect(calls).toBe(2)
            expect(answer.parts).toContainEqual(expect.objectContaining({ text: "Planning stopped before the plan was submitted for review." }))
            expect(await Bun.file(file).text()).toBe("")
            expect(await request("/question")).toEqual([])
            return
          }
          if (scenario === "repeat assigned path") {
            const answer = await turn
            expect(answer.parts).toContainEqual(expect.objectContaining({ text: "Stopped after a repeated invalid assigned Plan path." }))
            expect(calls).toBe(4)
            expect(await Bun.file(file).text()).toBe("")
            expect(await request("/question")).toEqual([])
            return
          }
          if (scenario === "unchanged evidence" || scenario === "planning question") {
            const answer = await turn
            expect(answer.info.error).toBeUndefined()
            expect(calls).toBe(scenario === "planning question" ? 1 : 2)
            expect(answer.parts).toContainEqual(expect.objectContaining({
              text: scenario === "planning question" ? decision : "Planning stopped before the plan was submitted for review.",
            }))
            expect(await Bun.file(file).exists()).toBe(false)
            expect(await request("/question")).toEqual([])
            return
          }
          const authorization = await question()
          expect(authorization.questions[0].question).toContain(file)
          if (scenario === "stop before save") {
            await request(url + "/abort", {})
            await turn
            expect(calls).toBe(2)
            expect(await Bun.file(file).exists()).toBe(false)
            expect(await request("/question")).toEqual([])
            return
          }
          await request("/question/" + authorization.id + "/reply", {
            answers: [[scenario === "denied save" ? "Deny" : "Authorize this target"]],
          })
          if (malformed && !["unchanged malformed revision", "invalid malformed revision"].includes(scenario)) {
            const rewrite = await question()
            expect(rewrite.questions[0].question).toBe("Authorize write on " + file + " for this call?")
            if (scenario === "stop during malformed revision") {
              await request(url + "/abort", {})
              await turn
              expect(calls).toBe(4)
              expect(await Bun.file(file).text()).toBe(duplicated)
              expect(await request("/question")).toEqual([])
              return
            }
            await request("/question/" + rewrite.id + "/reply", {
              answers: [[scenario === "denied malformed revision" ? "Deny" : "Authorize this target"]],
            })
          }
          if (checklist || scenario === "repair narrated reads" || scenario === "repair assigned path" || scenario === "repair malformed revision" || scenario === "unsaved document" || scenario === "same response" || scenario === "text before save" || scenario === "empty after failed submission") {
            const review = await question()
            expect(review.questions[0].question).toContain(name + " (" + sha(malformed ? corrected : content) + ")")
            await request("/question/" + review.id + "/reject", {})
          }
          const answer = await turn
          expect(answer.info.error).toBeUndefined()
          const history: import("@/session/message-v2").WithParts[] = await request(url + "/message")
          const parts = history.flatMap((row) => row.parts).filter((p) => p.type === "tool")
          if (checklist) {
            expect(calls).toBe(5)
            expect(parts.map(p => [p.tool, p.state.status])).toEqual([["write", "completed"], ["plan_exit", "completed"]])
            expect(parts[0].state).toMatchObject({ metadata: { committedWrite: { before: sha(""), after: sha(content) } } })
            expect(parts[1].state).toMatchObject({ metadata: { plan: name, sha256: sha(content) } })
            return
          }
          if (scenario === "repair narrated reads") {
            expect(parts.map(p => [p.tool, p.state.status])).toEqual([["read", "completed"], ["write", "completed"], ["plan_exit", "completed"]])
            expect(parts[0].state.input.filePath).toBe(path.join(box.path, "README.md"))
            expect(parts[2].state).toMatchObject({ metadata: { plan: name, sha256: sha(content) } })
            expect(calls).toBe(2)
            return
          }
          if (scenario === "repair assigned path") {
            expect(parts.map(p => [p.tool, p.state.status])).toEqual([
              ["read", "completed"], ["write", "error"], ["write", "completed"], ["plan_exit", "completed"],
            ])
            expect(parts[1].state).toMatchObject({ error: "Invalid workspace path", input: { filePath: file + "`}>" } })
            expect(parts[3].state).toMatchObject({ metadata: { plan: name, sha256: sha(content) } })
            expect(calls).toBe(3)
            return
          }
          if (malformed) {
            expect(parts[1].state).toMatchObject({ status: "completed", metadata: {
              committedWrite: { after: sha(duplicated) },
            } })
            expect(parts[2].state).toMatchObject({ status: "error",
              metadata: { checklistFormat: { file, sha256: sha(duplicated) } } })
            expect(calls).toBe(scenario === "repair malformed revision" ? 5 : 4)
            if (scenario === "repair malformed revision") {
              expect(parts[3].state).toMatchObject({ status: "completed", input: { filePath: file, content: corrected },
                metadata: { expectedSourceHash: sha(duplicated), committedWrite: { before: sha(duplicated), after: sha(corrected) } } })
              expect(await Bun.file(file).text()).toBe(corrected)
              expect(parts.at(-1)?.state).toMatchObject({ status: "completed", metadata: { sha256: sha(corrected) } })
            } else {
              expect(await Bun.file(file).text()).toBe(scenario === "stale malformed revision" ? content : duplicated)
              expect(await request("/question")).toEqual([])
              if (scenario !== "unchanged malformed revision")
                expect(parts[3].state).toMatchObject({ status: "error", error: expect.stringContaining(
                  scenario === "denied malformed revision" ? "denied" :
                  scenario === "invalid malformed revision" ? "Checklist line" : "expectedSourceHash") })
              expect(answer.parts).toContainEqual(expect.objectContaining({
                text: "Planning stopped before the plan was submitted for review.",
              }))
            }
            return
          }
          if (scenario === "unsaved document") {
            expect(parts.map((p) => [p.tool, p.state.status])).toEqual([
              ["plan_exit", "error"], ["read", "completed"], ["write", "completed"], ["plan_exit", "completed"],
            ])
            expect(calls).toBe(8)
            return
          }
          if (scenario === "text before save") expect(parts.shift()?.tool).toBe("read")
          expect(parts.slice(0, 2).map((p) => p.tool)).toEqual(["write", "plan_exit"])
          expect(parts[0].messageID).toBe(parts[1].messageID)
          expect(parts[0].state.status).toBe(scenario === "denied save" ? "error" : "completed")
          if (pending)
            expect(parts[1].state).toMatchObject({
              status: "error",
              error: "Save the submitted plan with an authorized Plan write first",
            })
          if (scenario === "denied save") {
            expect(parts[1].state.status).toBe("error")
            expect(await Bun.file(file).exists()).toBe(false)
          } else if (scenario === "repeated empty" || scenario === "step limit") {
            expect(calls).toBe(scenario === "step limit" ? 2 : 3)
            expect(answer.parts).toContainEqual(
              expect.objectContaining({ text: "Planning stopped before the plan was submitted for review." }),
            )
          } else {
            expect(calls).toBe(pending ? 3 : saveStep)
            expect(parts.at(-1)?.state).toMatchObject({
              status: "completed",
              metadata: {
                plan: name,
                sha256: sha(content),
              },
            })
          }
        } finally {
          await request(url + "/abort", {})
          await turn
        }
      } finally {
        globalThis.fetch = original
      }
    },
    15000,
  )

  const it = testEffect(Layer.mergeAll(AppNodeBuilder.build(ToolRegistry.node), AppNodeBuilder.build(Permission.node)))
  it.instance("confined plan submission requires the current authorized Markdown write", () =>
    Effect.gen(function* () {
      const root = (yield* TestInstance).directory
      const tools = yield* ToolRegistry.Service
      const model = { providerID: ProviderV2.ID.make("ollama"), modelID: ModelV2.ID.make(small) }
      const permission = Permission.fromConfig({
        "*": "deny",
        edit: { "plans/check.md": "allow" },
        plan_exit: { "plans/check.md": "allow" },
      })
      const catalog = (name: string) =>
        tools.tools({ ...model, agent: { name, mode: "primary", permission, options: {} } })
      for (const mode of ["code", "debug"])
        expect((yield* catalog(mode)).map((tool) => tool.id)).not.toContain("plan_exit")
      const blocked = yield* tools.tools({
        ...model,
        agent: { name: "plan", mode: "primary", permission, options: {} },
        permission: Permission.fromConfig({ "*": "deny" }),
      })
      expect(blocked.map((tool) => tool.id)).not.toContain("plan_exit")
      const plan = yield* catalog("plan")
      const submit = plan.find((tool) => tool.id === "plan_exit")!
      const write = plan.find((tool) => tool.id === "write")!
      const name = "plans/check.md"
      const sessionID = SessionID.make("ses_plan")
      const user = MessageID.make("msg_owner")
      const ctx: Tool.Context = {
        sessionID,
        messageID: MessageID.make("msg_saved"),
        agent: "plan",
        abort: AbortSignal.any([]),
        messages: [],
        metadata: () => Effect.void,
        filesystem: {
          root,
          read: () => true,
          choose: () => Effect.succeed("Authorize this target"),
        },
        ask: (req) =>
          Permission.evaluate(req.permission, req.patterns[0], permission).action === "allow"
            ? Effect.void
            : Effect.die(new Error("Unapproved target")),
      }
      yield* Effect.promise(() => mkdir(path.join(root, "plans")))
      const input = { filePath: name, content: "- [ ] Inspect the public check" }
      const result = yield* write.execute(input, ctx)
      ctx.messages = [
        { info: { role: "user", agent: "plan", id: user, sessionID, model, time: { created: 0 } }, parts: [] },
        {
          info: {
            role: "assistant",
            agent: "plan",
            parentID: user,
            sessionID,
            id: ctx.messageID,
            mode: "plan",
            ...model,
            time: { created: 1 },
            path: { cwd: root, root },
            cost: 0,
            tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
          },
          parts: [
            {
              type: "tool",
              tool: "write",
              id: PartID.ascending(),
              sessionID,
              messageID: ctx.messageID,
              callID: "save",
              state: {
                status: "completed",
                input,
                time: { start: 0, end: 1 },
                output: result.output,
                title: result.title,
                metadata: result.metadata,
              },
            },
          ],
        },
      ]
      const denied = (args: unknown, context = ctx) =>
        submit.execute(args, context).pipe(Effect.exit, Effect.map(Exit.isFailure))
      for (const args of [{}, { path: "plans/other.md" }, { path: "../check.md" }, { path: ".kilo/plans/check.md" }])
        expect(yield* denied(args)).toBe(true)
      for (const changes of [
        { messages: [] },
        { agent: "debug" },
        { ask: () => Effect.die("denied") },
        { filesystem: { ...ctx.filesystem!, root: path.dirname(root) } },
        { filesystem: { ...ctx.filesystem!, read: () => false } },
      ])
        expect(yield* denied({ path: name }, { ...ctx, ...changes })).toBe(true)
      const submission = yield* submit.execute({ path: name }, ctx)
      expect(submission.metadata).toMatchObject({
        root,
        plan: name,
        sha256: result.metadata.committedWrite.after,
      })
      ctx.messages[1].parts.push({
        type: "tool",
        tool: "plan_exit",
        sessionID,
        messageID: ctx.messageID,
        id: PartID.ascending(),
        callID: "submit",
        state: {
          status: "completed",
          input: { path: name },
          title: submission.title,
          output: submission.output,
          metadata: submission.metadata,
          time: { start: 1, end: 2 },
        },
      })
      const review = Instance.bind(PlanFollowup.ask)
      yield* Effect.promise(async () => {
        await expect(
          review({
            sessionID,
            messages: ctx.messages,
            abort: ctx.abort,
            question: {
              ask: async (request) => {
                expect(request.questions[0].questionKey).toBe("plan.followup.question")
                await writeFile(path.join(root, name), "changed during review")
                return [[PlanFollowup.ANSWER_CONTINUE]]
              },
              list: async () => [],
              reject: async () => {},
            },
          }),
        ).rejects.toThrow("differs from the approved write")
      })
      expect(yield* denied({ path: name })).toBe(true)
      if (process.platform === "linux") {
        yield* Effect.promise(async () => {
          await rename(path.join(root, name), path.join(root, "original.md"))
          await writeFile(path.join(root, "original.md"), input.content)
          await symlink(path.join(root, "original.md"), path.join(root, name))
        })
        expect(yield* denied({ path: name })).toBe(true)
      }
    }),
  )

  it.instance("E4B and stronger model catalogs enforce the same one-shot bash decision", () =>
    Effect.gen(function* () {
      const root = (yield* TestInstance).directory
      const tools = yield* ToolRegistry.Service
      const permission = yield* Permission.Service
      const sessionID = SessionID.make("ses_authorization")
      const rules = Permission.fromConfig({ "*": "allow" })
      for (const [index, model] of ["gemma4:e4b-it-q4_K_M", "gemma4:31b-it-qat", "gpt-5"].entries()) {
        const catalog = yield* tools.tools({
          providerID: ProviderV2.ID.make(index === 2 ? "openai" : "ollama"),
          modelID: ModelV2.ID.make(model),
          agent: { name: "code", mode: "primary", permission: rules, options: {} },
        })
        for (const name of [
          "bash",
          "read",
          "glob",
          "grep",
          "write",
          "edit",
          "mkdir",
          "unlink",
          "rmdir",
          "background_process",
        ])
          expect(catalog.map((tool) => tool.id)).toContain(name)
        for (const name of ["apply_patch", "task", "lsp", "execute"])
          expect(catalog.map((tool) => tool.id)).not.toContain(name)
        const tool = catalog.find((tool) => tool.id === "mkdir")!
        const leaf = "target-" + index
        const ctx: Tool.Context = {
          sessionID,
          messageID: MessageID.make("msg_authorization"),
          messages: [],
          agent: "code",
          abort: AbortSignal.any([]),
          metadata: () => Effect.void,
          filesystem: {
            root,
            read: () => true,
            intent: { operation: "mkdir", leaf },
            choose: () => Effect.die("unexpected question"),
          },
          ask: (req) => permission.ask({ ...req, sessionID, ruleset: rules }).pipe(Effect.asVoid, Effect.orDie),
        }
        if (process.platform !== "linux") {
          expect(Exit.isFailure(yield* tool.execute({ filePath: leaf }, ctx).pipe(Effect.exit))).toBe(true)
          continue
        }
        const fiber = yield* tool.execute({ filePath: leaf }, ctx).pipe(Effect.forkScoped)
        const request = yield* pollWithTimeout(
          permission.list().pipe(Effect.map((requests) => requests.at(0))),
          "Expected a bash permission request",
        )
        expect(request.permission).toBe("bash")
        expect(request.metadata.filepath).toBe(root + "/" + leaf)
        expect(yield* Effect.promise(() => readdir(root))).not.toContain(leaf)
        yield* permission.reply({ requestID: request.id, reply: index === 1 ? "reject" : "once" })
        expect(Exit.isSuccess(yield* Fiber.await(fiber))).toBe(index !== 1)
        expect((yield* Effect.promise(() => readdir(root))).includes(leaf)).toBe(index !== 1)
        if (index === 0) {
          const read = catalog.find((tool) => tool.id === "read")!
          yield* Effect.promise(() => Bun.write(root + "/note.txt", "fixture text"))
          expect((yield* read.execute({ filePath: "note.txt" }, ctx)).output).toContain("fixture text")
          const shell = catalog.find((tool) => tool.id === "bash")!
          if (process.env.KILO_BWRAP_PATH || process.env.SOVEREIGN_WORKSPACE_SOCKET) {
            const approved = { ...ctx, ask: () => Effect.void }
            const result = yield* shell.execute(
              {
                command: "head -c 131072 /dev/zero; printf END >&2",
                description: "Generate exact-byte paging fixture",
              },
              approved,
            )
            expect(result.metadata).toMatchObject({ exit: 0, byteLength: 131075, truncated: true })
            const filePath = result.metadata.outputPath
            const page = yield* read.execute({ filePath, byteOffset: 131071, byteLimit: 4 }, approved)
            expect(JSON.parse(page.output)).toMatchObject({ base64: "AEVORA==", nextByteOffset: null })
            expect(
              Exit.isFailure(
                yield* read
                  .execute(
                    { filePath, byteOffset: 0 },
                    {
                      ...approved,
                      sessionID: SessionID.make("ses_other"),
                    },
                  )
                  .pipe(Effect.exit),
              ),
            ).toBe(true)
            yield* Effect.promise(() => Bun.write(root + "/rows.txt", "match first\nmatch last\n"))
            const grep = catalog.find((tool) => tool.id === "grep")!
            const matches = yield* grep.execute({ pattern: "match", path: "rows.txt", limit: 1 }, approved)
            expect(matches.metadata.truncated).toBe(true)
            expect(matches.output).not.toContain("match last")
            const saved = yield* read.execute({ filePath: matches.metadata.outputPath, offset: 2, limit: 1 }, approved)
            expect(saved.output).toContain("match last")
            expect((yield* grep.execute({ pattern: "absent", path: "rows.txt" }, approved)).output).toBe("No matches")
            expect(
              Exit.isFailure(yield* grep.execute({ pattern: "[", path: "rows.txt" }, approved).pipe(Effect.exit)),
            ).toBe(true)
          }
          const job = yield* shell
            .execute({ command: "mkdir declined", description: "Create a test folder" }, ctx)
            .pipe(Effect.forkScoped)
          const pending = yield* pollWithTimeout(
            permission.list().pipe(Effect.map((items) => items.at(0))),
            "Expected bash approval",
          )
          expect(pending.metadata.workdir).toBe(root)
          yield* permission.allowEverything({ enable: true, sessionID })
          expect((yield* permission.list()).map((item) => item.id)).toContain(pending.id)
          yield* permission.reply({ requestID: pending.id, reply: "reject" })
          expect(Exit.isFailure(yield* Fiber.await(job))).toBe(true)
          expect(yield* Effect.promise(() => readdir(root))).not.toContain("declined")
        }
      }
    }),
  )
}
