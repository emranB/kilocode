import { expect, test } from "bun:test"
import { Server } from "@/server/server"
import { tmpdir } from "../fixture/fixture"

test("a completed high-usage tool step reaches the native context retry", async () => {
  const model = "local-tool-pressure"
  const instruction = "Read the same sample twice and report its contents."
  const sample = "Recorded measurement. ".repeat(40)
  await using fixture = await tmpdir({
    config: {
      enabled_providers: ["ollama"],
      model: "ollama/" + model,
      small_model: "ollama/" + model,
      permission: { "*": "deny", read: "allow" },
      provider: { ollama: {
        npm: "@ai-sdk/openai-compatible",
        options: { baseURL: "http://127.0.0.1:11434/v1" },
        models: { [model]: { name: model, tool_call: true, limit: { context: 32768, output: 2048 } } },
      } },
    },
    init: dir => Bun.write(dir + "/sample.txt", sample),
  })
  const post = async (path: string, data: unknown) => {
    const response = await Server.Default().app.request(path, {
      method: "POST", body: JSON.stringify(data),
      headers: { "content-type": "application/json", "x-kilo-directory": fixture.path },
    })
    expect(response.ok).toBe(true)
    return response.json()
  }
  let calls = 0
  const original = globalThis.fetch
  try {
    globalThis.fetch = Object.assign(async (input: RequestInfo | URL, init?: RequestInit) => {
      const req = new Request(input, init)
      if (req.method !== "POST") return Response.json({ models: [{ name: model }], data: [{ id: model }] })
      const body = await req.json()
      let message: object = { content: "Measurement reported." }
      let usage = 100
      if (body.tools?.length) {
        calls++
        expect(body).toMatchObject({ model, shift: false, truncate: false })
        expect(body.messages.some((m: { content: string }) => m.content === instruction)).toBe(true)
        if (calls === 1) {
          const read = { function: { name: "read", arguments: { filePath: "sample.txt" } } }
          message = { tool_calls: [read, read] }
          usage = 31000
        } else {
          const results = body.messages.filter((m: { role: string }) => m.role === "tool")
          expect(results).toHaveLength(2)
          expect(results[0].content).toContain(sample.trim())
          if (calls === 2) {
            expect(results[1].content).toBe(results[0].content)
            return Response.json({ error: { code: "context_length_exceeded" } }, { status: 400 })
          }
          expect(results[1].content).toContain("Exact duplicate of tool result")
        }
      }
      return new Response([
        { model, message },
        { model, message: {}, done: true, done_reason: "stop", prompt_eval_count: usage, eval_count: 24 },
      ].map(row => JSON.stringify(row)).join("\n"))
    }, { preconnect: original.preconnect })
    const { id } = await post("/session", {})
    const result = await post("/session/" + id + "/message", {
      agent: "code", model: { providerID: "ollama", modelID: model }, parts: [{ type: "text", text: instruction }],
    })
    expect(result.info.error).toBeUndefined()
    expect(calls).toBe(3)
  } finally {
    globalThis.fetch = original
  }
}, 30000)
