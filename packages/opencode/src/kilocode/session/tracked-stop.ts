import type { MessageV2 } from "@/session/message-v2"

// Recognize an unconditional service shutdown followed by a matching port check.
// Additional instructions and ambiguous targets stay with the model.
export function trackedStop(parts: MessageV2.Part[], history: MessageV2.WithParts[], sessionID: string) {
  if (parts.length !== 1) return
  const [part] = parts
  if (part.type !== "text" || part.synthetic || part.ignored) return
  const clauses = part.text.trim().split(/[.!?]\s+|[.!?]$/).filter(Boolean)
  const instruction = clauses[0]?.split(/\s+and\s+(?=(?:verify|check|confirm)\b)/i)[0]
    .replace(/\s+(?:with|using) (?:[\w’'-]+\s+){0,4}(?:background|tracked)[ _-]process tool$/i, "")
  if (!/^(?:please )?(?:stop|shut down|bring down) (?:the |that |this )?(?:tracked )?(?:app|server|service|application)(?: process)?(?: on port \d+)?$/i.test(instruction ?? "")) return
  // Route only independent verification, cleanup and preservation imperatives after
  // the shutdown. Conditional, reordered, or qualified instructions need interpretation.
  if (clauses.slice(1).some(clause => !/^(?:verify|check|confirm|clean up|keep|preserve)\s/i.test(clause))) return
  if (/\b(?:if|unless|except|until|before|after|while|only|instead|never|not|without|provided|but|then)\b/i.test(part.text)) return
  const ports = new Set([...part.text.matchAll(/\bport (\d+)\b/gi)].map(match => Number(match[1])))
  if (ports.size !== 1) return
  const [port] = ports
  if (port < 1 || port > 65535) return
  const ids = new Set<string>()
  for (const message of history) {
    if (message.info.role !== "assistant" || message.info.sessionID !== sessionID) continue
    for (const tool of message.parts) {
      if (tool.type !== "tool" || tool.tool !== "background_process" || tool.state.status !== "completed") continue
      const { input, metadata } = tool.state
      if (input.action !== "start" || input.inherit || input.persistent || input.ready?.port !== port) continue
      if (typeof metadata.processID === "string" && metadata.status === "ready") ids.add(metadata.processID)
    }
  }
  if (ids.size === 1) return [...ids][0]
}
