import {
  AUTOCOMPLETE_MODELS as upstreamModels,
  getAutocompleteModel as getUpstreamModel,
  getAutocompleteModelById as getUpstreamModelById,
  validAutocompleteModel as validUpstreamModel,
  validAutocompleteProvider as validUpstreamProvider,
} from "@kilocode/kilo-gateway/autocomplete"

export const DEFAULT_AUTOCOMPLETE_MODEL = {
  id: "ollama/qwen3.5:4b",
  modelID: "qwen3.5:4b",
  requestModel: "qwen3.5:4b",
  label: "Qwen 3.5 4B",
  providerID: "ollama",
  provider: "Ollama",
  temperature: 0,
} as const

export const AUTOCOMPLETE_MODELS = [DEFAULT_AUTOCOMPLETE_MODEL, ...upstreamModels]

export function getAutocompleteModel(provider?: string, model?: string) {
  return provider === "ollama" || (!provider && !model) ? DEFAULT_AUTOCOMPLETE_MODEL : getUpstreamModel(provider, model)
}

export function getAutocompleteModelById(id: string) {
  return id === DEFAULT_AUTOCOMPLETE_MODEL.id ? DEFAULT_AUTOCOMPLETE_MODEL : getUpstreamModelById(id)
}

export function validAutocompleteModel(value: unknown) {
  return value === DEFAULT_AUTOCOMPLETE_MODEL.modelID || validUpstreamModel(value)
}

export function validAutocompleteProvider(value: unknown) {
  return value === DEFAULT_AUTOCOMPLETE_MODEL.providerID || validUpstreamProvider(value)
}
