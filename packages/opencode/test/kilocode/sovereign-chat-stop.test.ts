import { expect, test } from "bun:test"
import { mkdir, stat } from "node:fs/promises"
import path from "node:path"
import { sovereign } from "@opencode-ai/core/kilocode/sovereign"
import { Server } from "@/server/server"
import { tmpdir } from "../fixture/fixture"

async function eventually(check: () => Promise<void> | void) {
  const deadline = Date.now() + 10_000
  for (;;) {
    try {
      return await check()
    } catch (error) {
      if (Date.now() >= deadline) throw error
      await Bun.sleep(40)
    }
  }
}

test.if(sovereign && process.platform === "linux")(
  "rendered Chat Stop cancels the parent and child and preserves an independent chat",
  async () => {
    const model = "gemma4:e4b-it-q4_K_M"
    // Child sessions use the provider path. A pending HTTP response stands in for inference.
    const childRequests: AbortSignal[] = []
    const provider = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      idleTimeout: 0,
      fetch(request) {
        if (new URL(request.url).pathname !== "/api/chat") return new Response(null, { status: 404 })
        childRequests.push(request.signal)
        return new Response(
          new ReadableStream({
            start(controller) {
              const chunk = { model, message: { role: "assistant", content: "waiting" }, done: false }
              controller.enqueue(new TextEncoder().encode(JSON.stringify(chunk) + "\n"))
            },
          }),
          { headers: { "content-type": "application/x-ndjson" } },
        )
      },
    })
    await using box = await tmpdir({
      config: {
        model: "ollama/" + model,
        enabled_providers: ["ollama"],
        snapshot: false,
        provider: {
          ollama: {
            npm: "@ai-sdk/openai-compatible",
            options: { baseURL: new URL("/v1", provider.url).href },
            models: { [model]: { name: model, tool_call: true, limit: { context: 12288, output: 2048 } } },
          },
        },
        permission: { "*": "allow" },
      },
    })
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: (request) => Server.Default().app.fetch(request),
    })
    async function api<T>(route: string, body?: unknown): Promise<T> {
      const response = await fetch(new URL(route, server.url), {
        method: body === undefined ? "GET" : "POST",
        headers: { "x-kilo-directory": box.path, "content-type": "application/json" },
        body: JSON.stringify(body),
      })
      const text = await response.text()
      if (!response.ok) throw new Error(route + " " + response.status + " " + text)
      return JSON.parse(text || "null")
    }
    const status = () => api<Record<string, { type: string }>>("/session/status")
    const permissions = () => api<{ id: string; sessionID: string }[]>("/permission")
    const abort = (id: string) => api("/session/" + id + "/abort?scope=tree", {})
    const start = (id: string, text: string) =>
      api("/session/" + id + "/prompt_async", {
        agent: "code",
        model: { providerID: "ollama", modelID: model },
        parts: [{ type: "text", text }],
      })
    const sessions: string[] = []
    async function create(title: string, parentID?: string) {
      const session = await api<{ id: string; parentID?: string }>("/session", { title, parentID })
      expect(session.parentID).toBe(parentID)
      sessions.push(session.id)
      return session.id
    }
    try {
      const parent = await create("Parent")
      const child = await create("Child", parent)
      const other = await create("Independent")
      const targets = ["probe_parent", "probe_other"]
      await Promise.all(targets.map((dir) => mkdir(path.join(box.path, dir))))
      await Promise.all([
        start(parent, "delete directory probe_parent"),
        start(child, "Describe the color green."),
        start(other, "delete directory probe_other"),
      ])
      await eventually(async () =>
        expect((await permissions()).map((p) => p.sessionID).sort()).toEqual([parent, other].sort()),
      )
      await eventually(() => expect(childRequests.length).toBeGreaterThan(0))
      await eventually(async () => expect((await status())[child]?.type).toBe("busy"))
      const independentApproval = (await permissions()).find((p) => p.sessionID === other)!
      const before = await status()

      const click = Bun.spawn(
        [
          process.execPath,
          "test",
          "tests/unit/kilo-provider-load-messages.test.ts",
          "-t",
          "routes the rendered Chat Stop",
        ],
        {
          cwd: path.resolve(import.meta.dir, "../../../kilo-vscode"),
          env: {
            ...process.env,
            KILO_TEST_CHAT_STOP_ID: parent,
            KILO_TEST_CHAT_STOP_DIRECTORY: box.path,
            KILO_TEST_CHAT_STOP_RECEIVER: server.url.href,
          },
          stdout: "pipe",
          stderr: "pipe",
        },
      )
      const [code, stdout, stderr] = await Promise.all([
        click.exited,
        new Response(click.stdout).text(),
        new Response(click.stderr).text(),
      ])
      expect(code, stdout + stderr).toBe(0)
      expect(stdout).toContain("CHAT_STOP_RECEIPT ")
      await eventually(async () => expect(await permissions()).toEqual([independentApproval]))
      await eventually(async () => {
        const current = await status()
        expect([parent, child, other].map((id) => current[id]?.type ?? "idle")).toEqual(["idle", "idle", "busy"])
      })
      await eventually(() => expect(childRequests.some((signal) => signal.aborted)).toBe(true))
      for (const dir of targets) expect((await stat(path.join(box.path, dir))).isDirectory()).toBe(true)
      if (process.env.KILO_TEST_CHAT_STOP_EVIDENCE === "1") {
        console.log(stdout.split("\n").find((line) => line.startsWith("CHAT_STOP_RECEIPT ")))
        console.log(
          "CHAT_STOP_RESULT " +
            JSON.stringify({
              sessions: { parent, child, independent: other },
              before,
              after: await status(),
              independentApproval: independentApproval.id,
              remainingApprovals: (await permissions()).map((p) => p.id),
              childTransportClosed: childRequests.some((signal) => signal.aborted),
            }),
        )
      }
    } finally {
      await Promise.allSettled(sessions.map(abort))
      server.stop(true)
      provider.stop(true)
    }
  },
  60_000,
)
