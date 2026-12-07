import { expect, test } from "bun:test"
import { Server } from "@/server/server"
import { disposeAllInstances, tmpdir } from "../fixture/fixture"

test("strict runner rejection compacts only older turns and fails explicitly on a fresh oversized turn", async () => {
  const model = "local-context-test"
  const old = "Earlier turn marker"
  const latest = "Keep the full latest request.\n🧪\nLast line"
  const fresh = "Irreducible fresh request"
  const attempts: boolean[] = []
  let originalTools: string[] = []
  const saved = globalThis.fetch
  await using fixture = await tmpdir({
    config: {
      enabled_providers: ["ollama"],
      model: "ollama/" + model,
      small_model: "ollama/" + model,
      provider: {
        ollama: {
          npm: "@ai-sdk/openai-compatible",
          options: { baseURL: "http://127.0.0.1:11434/v1" },
          models: { [model]: { name: model, tool_call: true, limit: { context: 32768, output: 2048 } } },
        },
      },
    },
  })
  async function post(path: string, data: unknown) {
    const response = await Server.Default().app.request(path, {
      method: "POST",
      body: JSON.stringify(data),
      headers: { "content-type": "application/json", "x-kilo-directory": fixture.path },
    })
    if (!response.ok) throw new Error(await response.text())
    return response.json()
  }
  const turn = (id: string, text: string) =>
    post("/session/" + id + "/message", {
      model: { providerID: "ollama", modelID: model },
      agent: "code",
      parts: [{ type: "text", text }],
    })
  try {
    globalThis.fetch = Object.assign(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const req = new Request(input, init)
        if (new URL(req.url).pathname === "/api/tags") return Response.json({ models: [{ name: model }] })
        if (req.method !== "POST") return Response.json({ data: [{ id: model }] })
        const body = await req.json()
        expect(new URL(req.url).pathname).toBe("/api/chat")
        expect(body).toMatchObject({ truncate: false, shift: false })
        const user = body.messages
          .filter((msg: { role: string }) => msg.role === "user")
          .map((msg: { content: string }) => msg.content)
        const tools: string[] = (body.tools ?? []).map((tool: { function: { name: string } }) => tool.function.name)
        if (tools.length && user.includes(old) && !user.includes(latest)) originalTools = tools
        if (tools.length && user.includes(latest)) {
          attempts.push(user.includes(old))
          expect(tools).toEqual(originalTools)
        }
        if (tools.length && ((user.includes(latest) && attempts.length === 1) || user.includes(fresh))) {
          return Response.json(
            { error: "request (40000 tokens) exceeds the available context size (32768 tokens)" },
            { status: 400 },
          )
        }
        return new Response(
          [
            { model, message: { content: "A complete response." } },
            { model, message: {}, done: true, done_reason: "stop", prompt_eval_count: 100, eval_count: 5 },
          ]
            .map((row) => JSON.stringify(row))
            .join("\n"),
        )
      },
      { preconnect: saved.preconnect },
    )
    const { id } = await post("/session", {})
    await turn(id, old)
    expect((await turn(id, latest)).info.finish).toBe("stop")
    expect(originalTools).toContain("read")
    expect(originalTools).toContain("bash")
    expect(attempts).toEqual([true, false])
    const result = await turn((await post("/session", {})).id, fresh)
    expect(result.info.error).toMatchObject({
      name: "ContextOverflowError",
      data: { message: expect.stringContaining("40000 tokens") },
    })
  } finally {
    globalThis.fetch = saved
    await disposeAllInstances()
  }
}, 30000)
