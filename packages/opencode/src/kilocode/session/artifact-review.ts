import path from "node:path"
import type { MessageV2 } from "@/session/message-v2"

// An explicit request to run the recorded commands already has its primary evidence.
export function requestsCommandsOnly(request: string, commands: string[]) {
  let remaining = request.trim()
  for (const command of [...new Set(commands)].sort((a, b) => b.length - a.length)) {
    if (command) remaining = remaining.replaceAll(command, "")
  }
  return remaining !== request.trim() &&
    remaining.replace(/\b(?:please|run|execute|command|commands|and|then|separately)\b/gi, "").replace(/[\s.,;:"'\x60]+/g, "") === ""
}

export function artifactReview(files: string[], cwd: string) {
  const targets = new Set(files.filter(file => file && !path.isAbsolute(file) && !file.split(path.sep).includes(".."))
    .map(file => path.resolve(cwd, file)))
  if (!targets.size) return
  const matches = (file: unknown) => typeof file === "string" && targets.has(path.resolve(cwd, file))
  const observed = (parts: MessageV2.ToolPart[]) => parts.find(part => {
    const state = part.state
    if (state.status !== "completed") return false
    if (part.tool === "read") return matches(state.input.filePath)
    if (part.tool === "grep") return state.metadata?.matches > 0 &&
      state.output.split("\n").some(line => line.endsWith(":") && matches(line.slice(0, -1)))
    if (part.tool === "edit" || part.tool === "write") return matches(state.input.filePath) && !state.metadata?.unchanged
    return part.tool === "apply_patch" && Array.isArray(state.metadata?.files) &&
      state.metadata.files.some((file: { filePath?: string; type?: string }) => file.type === "update" && matches(file.filePath))
  })
  // Paths are a navigation preview. The full project remains accessible through normal tools.
  const relative = [...targets].map(file => path.relative(cwd, file)).sort()
  const preview = relative.slice(0, 16).map(file => JSON.stringify(file)).join(", ") +
    (relative.length > 16 ? " (" + (relative.length - 16) + " more; use glob to locate them)" : "")
  return { observed, preview }
}
