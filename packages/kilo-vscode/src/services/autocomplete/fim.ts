import { ResponseMetaData } from "./types"
import type { KiloConnectionService } from "../cli-backend"
import { getAutocompleteModelById } from "../../shared/autocomplete-models"

const FIM_MAX_TOKENS = 256

async function generateLocalFim(
  options: Record<string, unknown> | undefined,
  modelId: string,
  prefix: string,
  suffix: string,
  onChunk: (text: string) => void,
  signal?: AbortSignal,
): Promise<ResponseMetaData> {
  const base = typeof options?.baseURL === "string" ? options.baseURL : "http://127.0.0.1:11434/v1"
  const url = new URL(base)
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("Invalid Ollama endpoint")
  url.pathname = url.pathname.replace(/\/v1\/?$/, "").replace(/\/$/, "") + "/api/generate"
  url.hash = ""
  url.search = ""
  const fim = modelId === "codegemma:2b-code"
  const deadline = AbortSignal.timeout(45000)
  const response = await fetch(url, {
    method: "POST",
    redirect: "error",
    signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
    headers: {
      "Content-Type": "application/json",
      ...(typeof options?.apiKey === "string" ? { Authorization: `Bearer ${options.apiKey}` } : {}),
    },
    body: JSON.stringify({
      model: modelId,
      ...(fim ? {
        raw: true,
        prompt: `<|fim_prefix|>${prefix}<|fim_suffix|>${suffix}<|fim_middle|>`,
      } : {
        system: "Complete the code at the cursor. Return only the missing code without Markdown.",
        prompt: JSON.stringify({ beforeCursor: prefix, afterCursor: suffix }),
        think: false,
      }),
      stream: false,
      truncate: false,
      shift: false,
      options: {
        temperature: 0, num_predict: 96,
        ...(fim && { stop: ["<|fim_prefix|>", "<|fim_suffix|>", "<|fim_middle|>", "<|file_separator|>", "<eos>"] }),
      },
    }),
  })
  if (!response.ok) throw new Error(`Ollama completion failed (HTTP ${response.status})`)
  const completion = (await response.json()) as {
    response?: string; prompt_eval_count?: number; eval_count?: number; done_reason?: string
  }
  if (completion.done_reason === "length" && (completion.eval_count ?? 0) < 96) {
    throw new Error("Ollama reached its context limit before completing the suggestion")
  }
  if (typeof completion.response === "string" && !signal?.aborted) onChunk(completion.response)
  return {
    cost: 0,
    inputTokens: completion.prompt_eval_count ?? 0,
    outputTokens: completion.eval_count ?? 0,
    cacheWriteTokens: 0,
    cacheReadTokens: 0,
  }
}


/**
 * Generate a FIM (Fill-in-the-Middle) completion via the CLI backend.
 * Uses the SDK's kilo.fim() SSE endpoint which handles auth and streaming.
 *
 * @param signal - Optional AbortSignal to cancel the SSE stream early (e.g. when the user types again)
 */
export async function generateFim(
  connectionService: KiloConnectionService,
  modelId: string,
  prefix: string,
  suffix: string,
  onChunk: (text: string) => void,
  signal?: AbortSignal,
): Promise<ResponseMetaData> {
  const client = await connectionService.getClientAsync()
  const info = getAutocompleteModelById(modelId)
  if (info.providerID === "ollama") {
    const config = (await client.config.get()).data
    if (config?.disabled_providers?.includes("ollama") ||
        (config?.enabled_providers && !config.enabled_providers.includes("ollama"))) {
      return { cost: 0, inputTokens: 0, outputTokens: 0, cacheWriteTokens: 0, cacheReadTokens: 0 }
    }
    return generateLocalFim(config?.provider?.ollama?.options, info.requestModel, prefix, suffix, onChunk, signal)
  }

  return generateHostedFim(client, info, prefix, suffix, onChunk, signal)
}

async function generateHostedFim(
  client: Awaited<ReturnType<KiloConnectionService["getClientAsync"]>>,
  info: ReturnType<typeof getAutocompleteModelById>,
  prefix: string,
  suffix: string,
  onChunk: (text: string) => void,
  signal?: AbortSignal,
): Promise<ResponseMetaData> {
  let cost = 0
  let inputTokens = 0
  let outputTokens = 0

  // Capture SSE-level errors so they propagate to the caller. The SDK's SSE
  // client catches HTTP errors (402, 401, 429, 5xx) internally and silently
  // ends the stream. Without this, errors never reach ErrorBackoff.
  let sseError: Error | undefined

  console.info(`[FIM] request provider=${info.providerID} model=${info.requestModel} url=/kilo/fim`)

  const { stream } = await client.kilo.fim(
    {
      prefix,
      suffix,
      provider: info.providerID,
      model: info.modelID,
      maxTokens: FIM_MAX_TOKENS,
      temperature: info.temperature,
    },
    {
      signal,
      sseMaxRetryAttempts: 1,
      onSseError: (error) => {
        sseError = error instanceof Error ? error : new Error(String(error))
      },
    },
  )

  for await (const chunk of stream) {
    const choice = chunk.choices?.[0]
    const content = choice?.delta?.content ?? choice?.text
    if (content) onChunk(content)
    if (chunk.usage) {
      inputTokens = chunk.usage.prompt_tokens ?? 0
      outputTokens = chunk.usage.completion_tokens ?? 0
    }
    if (chunk.cost !== undefined) cost = chunk.cost
  }

  if (sseError) throw sseError

  return {
    cost,
    inputTokens,
    outputTokens,
    cacheWriteTokens: 0,
    cacheReadTokens: 0,
  }
}

/**
 * Check if the CLI backend is connected. The CLI manages credentials internally,
 * so a connected state means we can issue FIM requests.
 */
export function hasValidCredentials(connectionService: KiloConnectionService): boolean {
  return connectionService.getConnectionState() === "connected"
}
