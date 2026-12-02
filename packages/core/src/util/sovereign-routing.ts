// kilocode_change start - shared policy for the Sovereign model picker and task runner.
export type Suite = "gemma" | "qwen" | "custom"

export interface ModelSuite {
  suite: Suite
  models: string[]
  strongest: string
  autoEscalation: boolean
}

const gemma = ["gemma4:12b-it-qat", "gemma4:26b-a4b-it-qat", "gemma4:31b-it-qat"]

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
  const strongest = models.includes(input.strongest ?? "") ? (input.strongest ?? "") : (models.at(-1) ?? "")
  return {
    suite,
    models,
    strongest,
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
  if (suite.suite === "custom") return suite.models.includes(modelKey(choice))
  if (choice.providerID !== "ollama") return false
  const id = choice.modelID.split("/").at(-1) ?? ""
  if (/embedding|rerank|vision-embed/.test(id)) return false
  return new RegExp(`^${suite.suite}(?:[0-9.:-]|$)`, "i").test(id)
}

function strength(id: string) {
  const known = gemma.indexOf(id)
  if (known >= 0) return [12, 26, 31].at(known) ?? 0
  return Number(
    id
      .split(":")
      .at(1)
      ?.match(/(?:^|[-_])(\d+(?:\.\d+)?)b(?=[-_]|$)/i)?.[1] ?? 0,
  )
}

export function handoffOrder<T extends Choice>(suite: ModelSuite, choices: readonly T[]) {
  const allowed = choices.filter((choice) => inModelSuite(suite, choice))
  if (suite.suite === "custom") {
    const order = [suite.strongest, ...[...suite.models].reverse()]
    return allowed.sort((a, b) => order.indexOf(modelKey(a)) - order.indexOf(modelKey(b)))
  }
  return allowed.sort((a, b) => strength(b.modelID) - strength(a.modelID) || a.modelID.localeCompare(b.modelID))
}
// kilocode_change end
