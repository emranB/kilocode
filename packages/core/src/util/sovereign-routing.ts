// kilocode_change start - shared policy for the Sovereign model picker and task runner.
export type Suite = "gemma" | "qwen" | "custom"

export interface ModelSuite {
  suite: Suite
  models: string[]
  strongest: string
  thinkMode: boolean
  autoEscalation: boolean
}

const presets = {
  gemma: ["ollama/gemma4:e4b-it-q4_K_M", "ollama/nemotron-nano:9b-v2-q4_K_M", "ollama/gemma4:26b-a4b-it-qat"],
  qwen: ["ollama/qwen3.5:4b"],
}

export function modelSuite(value?: unknown, auto = true): ModelSuite {
  const input = value && typeof value === "object" ? (value as Partial<ModelSuite>) : {}
  const suite = input.suite === "qwen" || input.suite === "custom" ? input.suite : "gemma"
  const models = Array.isArray(input.models)
    ? [
        ...new Set(
          input.models.filter(
            (id): id is string => typeof id === "string" && /^[^/\s]+\/[^\s]+$/.test(id) && id.length <= 256,
          ),
        ),
      ]
    : []
  // Older custom settings chose a strongest model separately from the list order.
  const previous = input.strongest
  const ordered = previous && models.includes(previous) && models.at(-1) !== previous
    ? [...models.filter((key) => key !== previous).slice(0, 2), previous]
    : models.slice(0, 3)
  const strongest = ordered.at(-1) ?? ""
  return {
    suite,
    models: ordered,
    strongest,
    thinkMode: input.thinkMode === true,
    autoEscalation: typeof input.autoEscalation === "boolean" ? input.autoEscalation : auto,
  }
}

interface Choice {
  providerID: string
  modelID: string
}

export function modelKey(choice: Choice) {
  return `${choice.providerID}/${choice.modelID}`
}

export function inModelSuite(suite: ModelSuite, choice: Choice) {
  return (suite.suite === "custom" ? suite.models : presets[suite.suite]).includes(modelKey(choice))
}

export function handoffOrder<T extends Choice>(suite: ModelSuite, choices: readonly T[]) {
  const order = suite.suite === "custom" ? suite.models : presets[suite.suite]
  return order.slice().reverse().flatMap((key) => {
    const model = choices.find((choice) => modelKey(choice) === key)
    return model ? [model] : []
  })
}
// kilocode_change end
