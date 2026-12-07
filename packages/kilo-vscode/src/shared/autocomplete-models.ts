import {
  AUTOCOMPLETE_MODELS as upstreamModels,
  getAutocompleteModel as getUpstreamModel,
  getAutocompleteModelById as getUpstreamModelById,
  validAutocompleteModel as validUpstreamModel,
  validAutocompleteProvider as validUpstreamProvider,
} from "@kilocode/kilo-gateway/autocomplete"

const qwen = {
  id: "ollama/qwen3.5:4b",
  modelID: "qwen3.5:4b",
  requestModel: "qwen3.5:4b",
  label: "Qwen 3.5 4B",
  providerID: "ollama",
  provider: "Ollama",
  temperature: 0,
} as const

export const DEFAULT_AUTOCOMPLETE_MODEL = {
  ...qwen,
  id: "ollama/codegemma:2b-code",
  modelID: "codegemma:2b-code",
  requestModel: "codegemma:2b-code",
  label: "CodeGemma 2B Code",
} as const

export const AUTOCOMPLETE_MODELS = [DEFAULT_AUTOCOMPLETE_MODEL, qwen, ...upstreamModels]

export function getAutocompleteModel(provider?: string, model?: string, suite?: string) {
  if (provider === "ollama" || (!provider && !model)) {
    return model === qwen.modelID || (!model && suite === "qwen") ? qwen : DEFAULT_AUTOCOMPLETE_MODEL
  }
  return getUpstreamModel(provider, model)
}

export function getAutocompleteModelById(id: string) {
  return AUTOCOMPLETE_MODELS.find((model) => model.id === id) ?? getUpstreamModelById(id)
}

export function validAutocompleteModel(value: unknown) {
  return value === qwen.modelID || value === DEFAULT_AUTOCOMPLETE_MODEL.modelID || validUpstreamModel(value)
}

export function validAutocompleteProvider(value: unknown) {
  return value === DEFAULT_AUTOCOMPLETE_MODEL.providerID || validUpstreamProvider(value)
}
