import path from "node:path"
import type { Tool } from "@/tool/tool"
import type { Entry } from "./worker-checkpoint"

export type InputIdentities = Record<string, Pick<Entry, "file" | "parent">>
type Version = Omit<NonNullable<Entry["file"]>, "sha">

function sameVersion(a: Version, b?: Version) {
  return a.dev === b?.dev && a.ino === b.ino && a.ctime === b.ctime && a.mode === b.mode
}

// Start at the retained batch's own report. Require both sides of every
// committed write, including the actual inode installed by restoreChecked.
export function restoredInputs(ctx: Tool.Context, root: string, turn: string, receipt: string,
  before: InputIdentities, after: InputIdentities, writable: Set<string>) {
  const tools = ctx.messages.filter(m => m.info.role === "assistant" && m.info.parentID === turn && !m.info.error)
    .flatMap(m => m.parts.filter(p => p.type === "tool")).filter(p => p.sessionID === ctx.sessionID)
  const start = tools.findIndex(p => p.tool === "background_process" &&
    p.state.status === "completed" && p.state.metadata.parallel?.receipt === receipt)
  if (start < 0 || Object.keys(before).length !== Object.keys(after).length) return false
  return Object.entries(after).every(([name, current]) => {
    const saved = before[name]
    if (!saved || saved.parent[0] !== current.parent[0] || saved.parent[1] !== current.parent[1]) return false
    const original = saved.file, live = current.file
    if (!original || !live) return original === live
    if (original.mode !== live.mode || original.sha !== live.sha) return false
    if (sameVersion(original, live)) return true
    if (!writable.has(name)) return false
    let version: Version = original
    let sha = original.sha
    let restored = false
    const baselines = new Set<string>()
    for (const [index, p] of tools.entries()) {
      if (p.tool === "bash" && p.state.status === "completed") {
        const baseline = p.state.metadata.checkedSource
        if (baseline?.root === root && baseline.files?.[name] === original.sha) baselines.add(baseline.receipt)
      }
      if (index <= start || (p.tool !== "write" && p.tool !== "edit") || p.state.status !== "completed") continue
      const meta = p.state.metadata
      if (meta.filepath !== path.join(root, name) || !meta.committedWrite) continue
      const write = meta.committedWrite
      if (write.versions?.parent?.[0] !== saved.parent[0] || write.versions.parent[1] !== saved.parent[1] ||
          !sameVersion(version, write.versions.before) || write.before !== sha || write.versions?.after?.mode !== original.mode)
        return false
      restored = p.tool === "write" && sha !== original.sha && write.after === original.sha &&
        p.state.input.restoreChecked === original.sha && meta.restoredCheckedSource === original.sha &&
        baselines.has(meta.priorVerification)
      sha = write.after
      version = write.versions.after
    }
    return restored && sha === live.sha && sameVersion(version, live)
  })
}
