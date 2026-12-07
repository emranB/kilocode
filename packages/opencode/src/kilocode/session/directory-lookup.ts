import path from "node:path"
import type { MessageV2 } from "@/session/message-v2"

export function directoryName(parts: MessageV2.Part[]) {
  if (parts.length !== 1) return
  const [part] = parts
  if (part.type !== "text" || part.synthetic || part.ignored) return
  const match =
    /^(?:find|locate) (?:the )?([\w-][\w.-]*) (?:directory|folder) in (?:the |this |my )?(?:current )?workspace(?: and (?:tell me|report|return|show me) its path)?[.!?]?$/i.exec(
      part.text.trim(),
    )
  return match?.[1]
}

// Only an explicitly named immediate child can be confirmed by the native read result.
export function directoryPath(name: string, cwd: string, part?: MessageV2.Part) {
  if (part?.type !== "tool" || part.tool !== "read" || part.state.status !== "completed") return
  const display = part.state.metadata.display
  if (
    display?.type !== "directory" ||
    typeof display.path !== "string" ||
    path.relative(cwd, display.path) !== "" ||
    !Array.isArray(display.entries)
  )
    return
  const entry = display.entries.find((value: unknown) => value === name + "/")
  if (entry) return path.join(cwd, name)
}
