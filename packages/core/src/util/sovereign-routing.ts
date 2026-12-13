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

function recordField(value: object, key: string): unknown {
  if (!Object.prototype.hasOwnProperty.call(value, key)) return undefined
  return (value as Record<string, unknown>)[key]
}

export function modelSuite(value?: unknown, auto = true): ModelSuite {
  const input = value !== null && typeof value === "object" ? value : {}
  const suiteValue = recordField(input, "suite")
  const suite = suiteValue === "qwen" || suiteValue === "custom" ? suiteValue : "gemma"
  const listed = recordField(input, "models")
  const models = Array.isArray(listed)
    ? [
        ...new Set(
          listed.filter(
            (id): id is string => typeof id === "string" && /^[^/\s]+\/[^\s]+$/.test(id) && id.length <= 256,
          ),
        ),
      ]
    : []
  // Older custom settings chose a strongest model separately from the list order.
  const previous = recordField(input, "strongest")
  const strongestID = typeof previous === "string" ? previous : undefined
  const ordered = strongestID && models.includes(strongestID) && models.at(-1) !== strongestID
    ? [...models.filter((key) => key !== strongestID).slice(0, 2), strongestID]
    : models.slice(0, 3)
  const strongest = ordered.at(-1) ?? ""
  const escalation = recordField(input, "autoEscalation")
  return {
    suite,
    models: ordered,
    strongest,
    thinkMode: recordField(input, "thinkMode") === true,
    autoEscalation: typeof escalation === "boolean" ? escalation : auto,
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
