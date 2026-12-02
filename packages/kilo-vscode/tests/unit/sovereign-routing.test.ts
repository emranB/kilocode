import { expect, test } from "bun:test"
import { handoffOrder, inModelSuite, modelSuite } from "@opencode-ai/core/util/sovereign-routing"

const local = (modelID: string) => ({ providerID: "ollama", modelID })
const light = local("gemma4:12b-it-qat")
const standard = local("gemma4:26b-a4b-it-qat")
const heavy = local("gemma4:31b-it-qat")
const qwen = local("qwen3.5:4b")
const remote = { providerID: "private", modelID: "team/large" }

test("Gemma and Qwen allow only their local chat family", () => {
  const catalog = [light, remote, qwen, standard, heavy, local("qwen3-embedding:0.6b")]
  expect(handoffOrder(modelSuite(), catalog)).toEqual([heavy, standard, light])
  expect(handoffOrder(modelSuite({ suite: "qwen" }), catalog)).toEqual([qwen])
})

test("custom model IDs retain the provider and respect the strongest selection", () => {
  const input = { suite: "custom", models: ["ollama/gemma4:12b-it-qat", "private/team/large"] }
  const catalog = [light, remote, heavy]
  expect(handoffOrder(modelSuite(input), catalog)).toEqual([remote, light])
  expect(handoffOrder(modelSuite({ ...input, strongest: "ollama/gemma4:12b-it-qat" }), catalog)).toEqual([
    light,
    remote,
  ])
  expect(inModelSuite(modelSuite(input), heavy)).toBe(false)
  expect(handoffOrder(modelSuite(input), [light, heavy])).toEqual([light])
})

test("empty custom selections and malformed lists admit no models", () => {
  const suite = modelSuite({ suite: "custom", models: [null, 4, "not qualified"], autoEscalation: false })
  expect(inModelSuite(suite, light)).toBe(false)
  expect(suite.autoEscalation).toBe(false)
})
