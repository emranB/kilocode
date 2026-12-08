// Observe completed loopback requests made by the public Node test. Omit
// headers, bodies, query values and opaque path identifiers.
const { channel } = require("node:diagnostics_channel")
const active = new WeakMap()
const segments = new Map()
const rows = []
let sequence = 0
let pending = 0
channel("undici:request:create").subscribe(({ request }) => {
  try {
    const url = new URL(request.path, request.origin)
    if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) || sequence >= 128) return
    const path = url.pathname
      .split("/")
      .map((part) => {
        if (part.length <= 26 && /^[a-zA-Z][a-zA-Z_-]*$/.test(part)) return part
        if (!part) return ""
        if (!segments.has(part)) segments.set(part, "{id" + (segments.size + 1) + "}")
        return segments.get(part)
      })
      .join("/")
      .slice(0, 140)
    active.set(request, { seq: ++sequence, method: String(request.method).slice(0, 12), path, otherPending: pending++ })
  } catch {}
})
function finish(request, status) {
  const row = active.get(request)
  if (!row) return
  active.delete(request)
  pending--
  rows.push({ ...row, status })
  if (rows.length > 16) rows.shift()
}
channel("undici:request:headers").subscribe(({ request, response }) => finish(request, response.statusCode))
channel("undici:request:error").subscribe(({ request }) => finish(request, "error"))
process.once("exit", () => {
  if (rows.length) process.stderr.write("[sovereign loopback requests] " + JSON.stringify(rows) + "\n")
})
