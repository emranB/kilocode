import path from "node:path"
import { requestsWorkspaceWork } from "./mode-continuity"
import { Hash } from "@opencode-ai/core/util/hash"
import type { MessageV2 } from "@/session/message-v2"

function promisedInspection(text: string) {
  const last = text.trim().split(/\n\s*\n/).at(-1)?.trim() ?? ""
  if (!last || /[?？]/.test(text) || /\b(?:confirm|approval|permission|if)\b/i.test(last)) return
  const promise = /^(?:i(?:['’]ll| will)|let me)\s+(?:(?:now|first|next)\s+|(?:start|begin)\s+by\s+)*(?:read(?:ing)?|inspect(?:ing)?|examin(?:e|ing)|review(?:ing)?|check(?:ing)?)\b(.+)$/i.exec(last)
  if (!promise || !promise[1].trim() || /[.!]\s+\S/.test(promise[1])) return
  return { file: /`([^`]+)`/.exec(promise[1])?.[1] }
}

// Recover an imperative addressed to the agent only when the user asked for workspace work
// and supplied the same literal path. An explanatory request may legitimately return instructions.
export function openingDebugLookup(parts: MessageV2.Part[], task: string) {
  if (parts.some(part => part.type === "tool")) return
  const line = parts.flatMap(part => part.type === "text" && !part.synthetic ? [part.text.trim()] : []).join("\n")
  if (!/^(?:check(?:\s+for)?|locate|find|look\s+for|inspect|read|open)\s/i.test(line) || /[\n?;]|\.\s+\S/.test(line)) return
  const named = [...line.matchAll(/`([^`\n]+)`/g)]
  if (named.length !== 1) return
  const file = named[0][1]
  if (!/^[\w.-][\w./ -]*$/u.test(file) || file.split("/").some(part => !part || part === ".." || part === ".")) return
  if (!requestsWorkspaceWork(task)) return
  const references = [...task.matchAll(/`([^`\n]+)`|([^\s`"'()[\]{}<>,;:!?]+)/g)]
  return references.some(match => (match[1] ?? match[2].replace(/\.$/, "")) === file) ? file : undefined
}

export function nextDebugInspection(parts: MessageV2.Part[], history: MessageV2.WithParts[], userID: string, directory: string) {
  if (parts.some(part => part.type === "tool")) return
  const promise = promisedInspection(parts.flatMap(part => part.type === "text" && !part.synthetic ? [part.text] : []).join("\n"))
  if (!promise) return
  const requested = promise.file && path.resolve(directory, promise.file)
  const relative = requested && path.relative(directory, requested)
  if (!requested || !relative || relative === ".." || relative.startsWith(".." + path.sep) || path.isAbsolute(relative)) {
    return { key: "unlocated", direction: "Complete the announced inspection using a permitted native tool, or explain which evidence is unavailable." }
  }
  let discovered = false
  let inspected = false
  for (const message of history) {
    if (message.info.role !== "assistant" || message.info.parentID !== userID) continue
    for (const part of message.parts) {
      if (part.type !== "tool" || part.state.status !== "completed") continue
      if (part.tool === "glob" && !part.state.metadata.partial && !part.state.metadata.truncated) {
        discovered ||= part.state.output.split(/\r?\n/).some(line => path.resolve(directory, line.trim()) === requested)
      }
      if (part.tool === "read" && typeof part.state.input.filePath === "string") {
        inspected ||= path.resolve(directory, part.state.input.filePath) === requested
      }
    }
  }
  if (inspected) return { key: "review:" + relative, direction: "Use the completed native read to report the observed diagnosis and request confirmation before applying a fix." }
  return {
    key: discovered ? "inspect:" + relative : "unlocated",
    file: discovered ? requested : undefined,
    direction: "Carry out the announced inspection using the permitted native tools before presenting a diagnosis.",
  }
}

function visibleDebugReply(parts: MessageV2.Part[]) {
  return parts.some(part => part.type === "text" && !part.synthetic && part.text.trim())
}

// Only reopen a blank normal stop after a diagnostic in the same user turn. Never
// cross a user-facing answer, failed tool, confirmation decision, or unrelated turn.
export function unansweredDebugReceipt(parts: MessageV2.Part[], history: MessageV2.WithParts[], userID: string) {
  if (visibleDebugReply(parts) || parts.some(part => part.type === "tool")) return
  for (let i = history.length - 1; i >= 0; i--) {
    const message = history[i]
    if (message.info.role !== "assistant" || message.info.parentID !== userID) continue
    const latest = message.parts.findLast(part => part.type === "tool")
    if (!latest) {
      if (visibleDebugReply(message.parts)) return
      continue
    }
    if (message.info.error || latest.state.status !== "completed") return
    const { input, output } = latest.state
    const diagnostic = ["read", "glob", "grep", "bash"].includes(latest.tool) ||
      (latest.tool === "background_process" && ["verify", "verify_project"].includes(input.action))
    if (!diagnostic) return
    const target = input.filePath ?? input.pattern ?? input.command ?? input.action
    const label = latest.tool + (typeof target === "string" ? " " + JSON.stringify(target) : "")
    return {
      label,
      checked: latest.tool === "bash" || latest.tool === "background_process",
      key: "unanswered:" + Hash.fast(JSON.stringify([latest.tool, target, input.path, input.offset, input.limit, output])),
    }
  }
}

export function debugShellDenial(parts: MessageV2.Part[]) {
  return parts.some(part => part.type === "tool" && part.tool === "bash" && part.state.status === "error" &&
    part.state.metadata?.permissionDecision === "rule-denied")
}
