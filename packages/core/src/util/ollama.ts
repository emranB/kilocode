// kilocode_change start - share Ollama inventory and endpoint handling across packages.
export function ollamaEndpoint(value: string): string {
  const text = value.trim()
  const url = new URL(text.includes("://") ? text : "http://" + text)
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error("Enter an HTTP or HTTPS endpoint without credentials, a query, or a fragment.")
  }
  return url.origin + url.pathname.replace(/\/v1\/?$/, "").replace(/\/$/, "")
}

export function ollamaAPI(baseURL: string, endpoint: "tags" | "pull") {
  const url = new URL(baseURL)
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
    throw new Error("Enter an HTTP or HTTPS Ollama endpoint without credentials in its URL.")
  }
  url.pathname = url.pathname.replace(/\/v1\/?$/, "").replace(/\/$/, "") + "/api/" + endpoint
  url.search = ""
  url.hash = ""
  return url
}

export function ollamaHeaders(apiKey?: string): Record<string, string> {
  return apiKey ? { Authorization: "Bearer " + apiKey } : {}
}

export async function ollamaInstalledModels(
  baseURL = "http://127.0.0.1:11434/v1",
  apiKey?: string,
): Promise<Set<string>> {
  const response = await fetch(ollamaAPI(baseURL, "tags"), {
    signal: AbortSignal.timeout(3000),
    redirect: "error",
    headers: ollamaHeaders(apiKey),
  })
  if (!response.ok) throw new Error("Ollama model listing failed")
  const data = (await response.json()) as { models?: { name?: string; model?: string }[] }
  if (!Array.isArray(data.models)) throw new Error("Invalid Ollama model listing")
  return new Set(
    data.models
      .flatMap((entry) => [entry?.name, entry?.model])
      .filter((value): value is string => typeof value === "string"),
  )
}

export function ollamaHasModel(installed: ReadonlySet<string>, id: string) {
  return installed.has(id) || (!id.split("/").at(-1)?.includes(":") && installed.has(id + ":latest"))
}

// kilocode_change end
