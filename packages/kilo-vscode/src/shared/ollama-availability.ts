type Availability = "missing" | "unreachable"

export async function ollamaAvailability(
  ids: string[],
  baseURL = "http://127.0.0.1:11434/v1",
  apiKey?: string,
): Promise<Record<string, Availability>> {
  try {
    const url = new URL(baseURL)
    if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("Invalid Ollama URL")
    url.pathname = url.pathname.replace(/\/v1\/?$/, "").replace(/\/$/, "") + "/api/tags"
    url.search = ""
    url.hash = ""
    const response = await fetch(url, {
      signal: AbortSignal.timeout(2000),
      redirect: "error",
      headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : undefined,
    })
    if (!response.ok) throw new Error("Ollama model listing failed")
    const data = (await response.json()) as { models?: { name?: string; model?: string }[] }
    if (!Array.isArray(data.models)) throw new Error("Invalid Ollama model listing")
    const installed = new Set(data.models.flatMap((entry) => [entry.name, entry.model]))
    return Object.fromEntries(ids
      .filter((id) => !installed.has(id) && (id.split("/").at(-1)?.includes(":") || !installed.has(id + ":latest")))
      .map((id) => [id, "missing"]))
  } catch {
    return Object.fromEntries(ids.map((id) => [id, "unreachable"]))
  }
}
