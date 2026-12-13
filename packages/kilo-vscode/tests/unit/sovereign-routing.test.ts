import { expect, test } from "bun:test"
import { handoffOrder, inModelSuite, modelSuite } from "@opencode-ai/core/util/sovereign-routing"

const local = (modelID: string) => ({ providerID: "ollama", modelID })
const light = local("gemma4:e4b-it-q4_K_M")
const standard = local("nemotron-nano:9b-v2-q4_K_M")
const heavy = local("gemma4:26b-a4b-it-qat")
const qwen = local("qwen3.5:4b")
const remote = { providerID: "private", modelID: "team/large" }

test("Gemma and Qwen allow only their local chat family", () => {
  const catalog = [local("gemma4:12b-it-qat"), light, remote, qwen, standard, heavy, local("qwen3-embedding:0.6b")]
  expect(handoffOrder(modelSuite(), catalog)).toEqual([heavy, standard, light])
  expect(handoffOrder(modelSuite({ suite: "qwen" }), catalog)).toEqual([qwen])
})

test("custom model IDs retain the provider and respect the strongest selection", () => {
  const input = { suite: "custom", models: ["ollama/gemma4:e4b-it-q4_K_M", "private/team/large"] }
  const catalog = [light, remote, heavy]
  expect(handoffOrder(modelSuite(input), catalog)).toEqual([remote, light])
  const ordered = modelSuite({ ...input, models: [input.models[0], input.models[0], input.models[1], "ollama/third", "ollama/fourth"] })
  expect(ordered.models).toEqual([...input.models, "ollama/third"])
  expect(ordered.strongest).toBe("ollama/third")
  expect(modelSuite({ ...input, strongest: input.models[0] }).models).toEqual(input.models.toReversed())
  expect(inModelSuite(modelSuite(input), heavy)).toBe(false)
  expect(handoffOrder(modelSuite(input), [light, heavy])).toEqual([light])
})

test("empty custom selections and malformed lists admit no models", () => {
  const suite = modelSuite({ suite: "custom", models: [null, 4, "not qualified"], autoEscalation: false })
  expect(inModelSuite(suite, light)).toBe(false)
  expect(suite.autoEscalation).toBe(false)
})

test("local autocomplete sends CodeGemma infill only when a suggestion is requested", async () => {
  const { getAutocompleteModel } = await import("../../src/shared/autocomplete-models")
  const { generateFim } = await import("../../src/services/autocomplete/fim")
  const requests: Record<string, unknown>[] = []
  const server = Bun.serve({
    port: 0,
    async fetch(request) {
      expect(new URL(request.url).pathname).toBe("/api/generate")
      requests.push(await request.json())
      return Response.json({ response: "42", done: true })
    },
  })
  try {
    const connection = { getClientAsync: async () => ({ config: { get: async () => ({
      data: { provider: { ollama: { options: { baseURL: server.url.href + "v1" } } } },
    }) } }) } as unknown as Parameters<typeof generateFim>[0]
    const gemma = getAutocompleteModel(undefined, undefined, "gemma")
    const qwen = getAutocompleteModel(undefined, undefined, "qwen")
    expect(requests).toHaveLength(0)
    expect(qwen.requestModel).toBe("qwen3.5:4b")
    let result = ""
    await generateFim(connection, gemma.id, "x = ", "\nprint(x)", (text) => { result += text })
    expect(result).toBe("42")
    expect(requests[0]).toMatchObject({
      model: "codegemma:2b-code", raw: true,
      prompt: "<|fim_prefix|>x = <|fim_suffix|>\nprint(x)<|fim_middle|>",
    })
    expect(requests[0]).not.toHaveProperty("system")
  } finally {
    server.stop(true)
  }
})
