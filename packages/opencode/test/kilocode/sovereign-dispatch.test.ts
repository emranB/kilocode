import { expect, test } from "bun:test"
import path from "node:path"
import { mkdir, readdir, rename, symlink, writeFile } from "node:fs/promises"
import { Effect, Exit, Fiber, Layer } from "effect"
import { sovereign } from "@opencode-ai/core/kilocode/sovereign"
import { ModelV2 } from "@opencode-ai/core/model"
import { ProviderV2 } from "@opencode-ai/core/provider"
import { AppNodeBuilder } from "@opencode-ai/core/effect/app-node-builder"
import { Instance } from "@/kilocode/instance"
import { PlanFollowup } from "@/kilocode/plan-followup"
import { Permission } from "@/permission"
import { ToolRegistry } from "@/tool/registry"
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
