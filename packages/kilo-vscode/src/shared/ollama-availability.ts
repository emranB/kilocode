import { ollamaAPI, ollamaHasModel, ollamaHeaders, ollamaInstalledModels } from "../../../core/src/util/ollama"

export function isOllamaModelTag(value: string) {
  return (
    value.trim() === value &&
    value.length <= 200 &&
    /^(?:[a-zA-Z0-9][a-zA-Z0-9_.-]*\/)*[a-zA-Z0-9][a-zA-Z0-9_.-]*(?::[a-zA-Z0-9][a-zA-Z0-9_.-]*)?$/.test(value)
  )
}

type Availability = "missing" | "unreachable"

export async function ollamaAvailability(
  ids: string[],
  baseURL?: string,
  apiKey?: string,
): Promise<Record<string, Availability>> {
  try {
    const installed = await ollamaInstalledModels(baseURL, apiKey)
    return Object.fromEntries(ids.filter((id) => !ollamaHasModel(installed, id)).map((id) => [id, "missing"]))
  } catch {
    return Object.fromEntries(ids.map((id) => [id, "unreachable"]))
  }
}

export async function pullOllamaModel(
  baseURL: string,
  model: string,
  apiKey: string | undefined,
  signal: AbortSignal,
  progress: (status: string, percent?: number) => void,
) {
  const response = await fetch(ollamaAPI(baseURL, "pull"), {
    method: "POST",
    redirect: "error",
    signal,
    headers: { ...ollamaHeaders(apiKey), "Content-Type": "application/json" },
    body: JSON.stringify({ model, stream: true }),
  })
  if (!response.ok || !response.body) throw new Error("Ollama download request failed (HTTP " + response.status + ").")

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let pending = ""
  let finished = false
  const accept = (line: string) => {
    if (!line.trim()) return
    const event = JSON.parse(line) as { error?: string; status?: string; completed?: number; total?: number }
    if (typeof event.error === "string") throw new Error(event.error.slice(0, 400))
    if (typeof event.status !== "string") return
    if (event.status === "success") {
      finished = true
      return
    }
    const percent =
      typeof event.completed === "number" &&
      Number.isFinite(event.completed) &&
      typeof event.total === "number" &&
      Number.isFinite(event.total) &&
      event.total > 0
        ? Math.min(99, Math.max(0, Math.floor((event.completed / event.total) * 100)))
        : undefined
    progress(event.status.slice(0, 100), percent)
  }
  try {
    for (;;) {
      const chunk = await reader.read()
      pending += decoder.decode(chunk.value, { stream: !chunk.done })
      const lines = pending.split("\n")
      pending = lines.pop() ?? ""
      for (const line of lines) accept(line)
      if (pending.length > 65536) throw new Error("Ollama returned an invalid download response.")
      if (chunk.done) break
    }
    accept(pending)
    if (!finished) throw new Error("Ollama closed the download before confirming completion.")
    if (!ollamaHasModel(await ollamaInstalledModels(baseURL, apiKey), model)) {
      throw new Error("Ollama completed the download but did not list the requested model.")
    }
  } finally {
    await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
}
