import type { MessageV2 } from "@/session/message-v2"
export const mutationTools = new Set(["write", "edit", "apply_patch", "multiedit"])

export function unchangedPath(part: MessageV2.ToolPart) {
  if (part.state.status !== "completed" || !mutationTools.has(part.tool)) return
  const { metadata, output } = part.state
  const unchanged = metadata?.unchanged === true ||
    (part.tool === "write" && /^(No change\.|Repeated write skipped\.)/.test(output))
  if (unchanged && typeof metadata?.filepath === "string") return metadata.filepath
}

// Count completed no-change receipts across assistant messages in the same user turn.
// A successful mutation starts a fresh attempt. Reads and checks preserve the count.
export function unchangedMutations(messages: MessageV2.WithParts[], parent: string) {
  const targets = new Map<string, number>()
  let repeated: { file: string; count: number; first: string; verified: boolean } | undefined
  for (const { info, parts } of messages) {
    if (info.role !== "assistant" || info.parentID !== parent) continue
    for (const part of parts) {
      if (part.type !== "tool" || part.state.status !== "completed") continue
      if (repeated && part.tool === "background_process" && part.state.input.action === "verify_project")
        repeated.verified = part.state.title === "Project verification passed"
      if (!mutationTools.has(part.tool)) continue
      const file = unchangedPath(part)
      if (file) {
        const count = 1 + (targets.get(file) ?? 0)
        targets.set(file, count)
        if (count >= 2 && (!repeated || count > repeated.count)) {
          repeated = { file, count, first: repeated?.first ?? part.id, verified: repeated?.verified ?? false }
        }
      } else {
        targets.clear()
        repeated = undefined
      }
    }
  }
  return repeated
}
