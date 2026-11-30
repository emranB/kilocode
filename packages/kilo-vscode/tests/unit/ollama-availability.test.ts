import { afterEach, describe, expect, mock, test } from "bun:test"
import { isOllamaModelTag, ollamaAvailability, pullOllamaModel } from "../../src/shared/ollama-availability"

const originalFetch = globalThis.fetch
const baseURL = "http://127.0.0.1:11434/ollama/v1"
afterEach(() => {
  globalThis.fetch = originalFetch
})

describe("Ollama inventory and downloads", () => {
  test("reports missing tags and accepts Ollama's implicit latest tag", async () => {
    const request = mock(async () => Response.json({ models: [{ name: "gemma:latest" }, { model: "qwen:4b" }] }))
    globalThis.fetch = request as unknown as typeof fetch
    expect(await ollamaAvailability(["gemma", "qwen:4b", "gemma:31b"], baseURL, "example")).toEqual({
      "gemma:31b": "missing",
    })
    const [[url, options]] = request.mock.calls as unknown as [[URL, RequestInit]]
    expect(url.pathname).toBe("/ollama/api/tags")
    expect(options.headers).toEqual({ Authorization: "Bearer example" })
  })

  test("keeps missing distinct from unreachable", async () => {
    globalThis.fetch = mock(async () => new Response("", { status: 503 })) as unknown as typeof fetch
    expect(await ollamaAvailability(["gemma:31b"], baseURL)).toEqual({ "gemma:31b": "unreachable" })
  })

  test("parses split progress frames and confirms the installed tag", async () => {
    const encoder = new TextEncoder()
    globalThis.fetch = mock(async (url: URL) =>
      url.pathname.endsWith("/pull")
        ? new Response(
            new ReadableStream({
              start(controller) {
                controller.enqueue(encoder.encode('{"status":"pulling layer","total":10,"com'))
                controller.enqueue(encoder.encode('pleted":5}\n{"status":"success"}'))
                controller.close()
              },
            }),
          )
        : Response.json({ models: [{ name: "gemma:31b" }] }),
    ) as unknown as typeof fetch
    const progress = mock()
    await pullOllamaModel(baseURL, "gemma:31b", undefined, new AbortController().signal, progress)
    expect(progress.mock.calls).toEqual([["pulling layer", 50]])
  })

  test("rejects truncated and failed streams", async () => {
    for (const payload of ['{"status":"pulling"}', '{"error":"model not found"}']) {
      globalThis.fetch = mock(async () => new Response(payload)) as unknown as typeof fetch
      await expect(
        pullOllamaModel(baseURL, "gemma:31b", undefined, new AbortController().signal, () => {}),
      ).rejects.toThrow()
    }
  })

  test("rejects paths and accepts standard named tags", () => {
    expect(isOllamaModelTag("library/gemma:31b-it-qat")).toBe(true)
    expect(isOllamaModelTag("../gemma")).toBe(false)
    expect(isOllamaModelTag("gemma\n")).toBe(false)
  })
})
