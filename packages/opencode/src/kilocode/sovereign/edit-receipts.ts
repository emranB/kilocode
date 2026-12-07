import path from "node:path"
import type { MessageV2 } from "@/session/message-v2"
import { mutationTools, unchangedPath } from "@/kilocode/session/unchanged-mutations"

export { mutationTools } from "@/kilocode/session/unchanged-mutations"

type Receipt = {
  key: string
  receiptID: string
  sessionID: string
  requestID: string
  model: string
  checkpoint?: string
  tool: string
  path: string
  outcome: "applied" | "rejected" | "unchanged"
  detail: string
  before?: string
  after?: string
  count: number
}

function bounded(rows: Receipt[], limit: number, relevant: string) {
  if (rows.length <= limit) return rows
  // Reserve room for each outcome. A long series of failures must not evict the
  // accepted change, and a later success does not erase earlier rejected tactics.
  const retained = new Set<Receipt>()
  for (const outcome of ["applied", "rejected", "unchanged"]) {
    const group = rows.filter(row => row.outcome === outcome)
    for (const row of [group[0], group.at(-1)]) if (row) retained.add(row)
  }
  const newest = rows.toReversed()
  const related = relevant ? newest.filter(row => row.path && relevant.includes(row.path)) : []
  for (const row of [...related, ...newest]) {
    if (retained.size >= limit) break
    retained.add(row)
  }
  return rows.filter(row => retained.has(row))
}

export function editReceipts() {
  const rows = new Map<string, Receipt>()
  const seen = new Set<string>()

  function merge(batch: unknown) {
    if (!Array.isArray(batch)) return
    for (const row of batch) {
      if (!row || typeof row.key !== "string" || typeof row.receiptID !== "string" ||
        typeof row.sessionID !== "string" || typeof row.requestID !== "string" ||
        typeof row.model !== "string" || ![row.checkpoint, row.before, row.after].every(v => v === undefined || typeof v === "string") ||
        typeof row.tool !== "string" || typeof row.path !== "string" || typeof row.detail !== "string" ||
        !["applied", "rejected", "unchanged"].includes(row.outcome) || !Number.isSafeInteger(row.count) || row.count < 1) continue
      if ((rows.get(row.key)?.count ?? 0) >= row.count) continue
      rows.delete(row.key)
      rows.set(row.key, row)
    }
  }

  function observe(message: MessageV2.WithParts, root: string) {
    const {info, parts} = message
    for (const [index, part] of parts.entries()) {
      if (part.type === "text" && part.synthetic && part.metadata?.background === true) merge(part.metadata.workerEdits)
      if (part.type !== "tool" || info.role !== "assistant" || seen.has(part.id)) continue
      const state = part.state
      if (state.status !== "completed" && state.status !== "error") continue
      seen.add(part.id)
      if (part.tool === "task") merge(state.metadata?.workerEdits)
      if (!mutationTools.has(part.tool)) continue
      const target = typeof state.input.filePath === "string" ? path.relative(root, path.resolve(root, state.input.filePath)) : ""
      const finish = parts.slice(index + 1).find(next => next.type === "step-finish" || next.type === "step-start")
      const checkpoint = finish?.type === "step-finish" ? finish.snapshot : undefined
      const outcome = state.status === "error" ? "rejected" : unchangedPath(part) || state.metadata?.unchanged === true ? "unchanged" : "applied"
      const detail = state.status === "error" ? state.error.slice(0, 900) : state.title.slice(0, 140)
      const key = Bun.hash(JSON.stringify([info.sessionID, info.parentID, info.modelID, checkpoint, part.tool, state.input, outcome, detail])).toString(16)
      const count = (rows.get(key)?.count ?? 0) + 1
      rows.delete(key)
      rows.set(key, {key, receiptID: part.id, sessionID: info.sessionID, requestID: info.parentID, model: info.modelID,
        checkpoint, tool: part.tool, path: target, outcome, detail, count,
        before: typeof state.input.oldString === "string" ? state.input.oldString.slice(0, 180) : undefined,
        after: typeof state.input.newString === "string" ? state.input.newString.slice(0, 180) : undefined})
    }
  }
  return {
    observe, merge,
    results: (limit: number, relevant = "") => bounded([...rows.values()], limit, relevant),
    accepted: () => [...new Set([...rows.values()].filter(row => row.outcome === "applied").map(row => row.path || row.detail))],
  }
}
