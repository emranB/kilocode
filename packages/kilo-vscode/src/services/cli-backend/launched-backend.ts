import { readFileSync } from "node:fs"
import { homedir } from "node:os"
import * as path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

// Root launchers opt in. A standalone editor still owns its workspace agent.
export function launchedBackend() {
  const mode = process.env.SOVEREIGN_AGENT_MODE
  if (mode !== "docker" && mode !== "native") return
  const state = process.env.SOVEREIGN_STATE_DIR || path.join(homedir(), ".local/share/sovereign-backend")
  const password = /^KILO_SERVER_PASSWORD=(.+)$/m.exec(readFileSync(path.join(state, "agent.env"), "utf8"))?.[1]?.trim()
  if (!password) throw new Error("The launched backend has no credentials.")
  return { port: 4096, password }
}

const fields = new Set(["directory", "cwd", "worktree", "root", "filePath", "filepath", "path", "workdir", "url"])

export function dockerEndpoint(value: string, incoming: boolean) {
  const backend = process.env.SOVEREIGN_CONTAINER_OLLAMA_URL?.replace(/\/+$/, "")
  const desktop = (process.env.SOVEREIGN_OLLAMA_URL || "http://127.0.0.1:11434").replace(/\/+$/, "")
  if (!backend) return value
  const [source, target] = incoming ? [backend, desktop] : [desktop, backend]
  return value === source || value === source + "/v1" ? target + value.slice(source.length) : value
}

export function dockerWorkspace(root: string) {
  const mount = "/workspace"
  function toHost(value: string) {
    if (value === mount || value.startsWith(mount + "/")) return path.join(root, path.posix.relative(mount, value))
    return value
  }
  function toContainer(value: string) {
    if (!path.isAbsolute(value)) return value
    const relative = path.relative(root, value)
    if (relative === ".." || relative.startsWith(".." + path.sep) || path.isAbsolute(relative)) {
      throw new Error("This path is outside the workspace mounted in Docker: " + value)
    }
    return path.posix.join(mount, relative.split(path.sep).join("/"))
  }
  function translate(value: string, incoming: boolean) {
    if (value.startsWith("file://")) {
      if (incoming) {
        const name = decodeURIComponent(new URL(value).pathname)
        return name === mount || name.startsWith(mount + "/") ? pathToFileURL(toHost(name)).href : value
      }
      const mapped = toContainer(fileURLToPath(value))
      const url = new URL("file:///")
      url.pathname = mapped.split("/").map(encodeURIComponent).join("/")
      return url.href
    }
    return incoming ? toHost(value) : toContainer(value)
  }
  // Translate protocol path fields only. Source text and patch contents are opaque.
  function map<T>(data: T, incoming: boolean): T {
    if (Array.isArray(data)) return data.map(item => map(item, incoming)) as T
    if (!data || typeof data !== "object") return data
    return Object.fromEntries(Object.entries(data).map(([key, value]) => [
      key, typeof value === "string" && (key === "baseURL" || key === "baseUrl") ? dockerEndpoint(value, incoming) :
        typeof value === "string" && fields.has(key) ? translate(value, incoming) : map(value, incoming),
    ])) as T
  }
  const request: typeof globalThis.fetch = async (input, init) => {
    const original = new Request(input, init)
    const url = new URL(original.url)
    for (const key of [...url.searchParams.keys()]) {
      if (fields.has(key) || key === "location[directory]") url.searchParams.set(key, translate(url.searchParams.get(key)!, false))
    }
    const target = new Request(url, original)
    const header = target.headers.get("x-kilo-directory")
    if (header) target.headers.set("x-kilo-directory", encodeURIComponent(toContainer(decodeURIComponent(header))))
    const options: RequestInit & { duplex: "half" } = { duplex: "half" }
    if (target.body && target.headers.get("content-type")?.includes("application/json")) {
      options.body = JSON.stringify(map(await target.json(), false))
      target.headers.delete("content-length")
    }
    const response = await fetch(target, options)
    if (!response.body || !response.headers.get("content-type")?.includes("application/json")) return response
    const headers = new Headers(response.headers)
    headers.delete("content-length")
    headers.delete("content-encoding")
    return new Response(JSON.stringify(map(await response.json(), true)), {
      status: response.status, statusText: response.statusText, headers,
    })
  }
  return { request, toHost, toContainer, incoming: <T>(data: T) => map(data, true) }
}
