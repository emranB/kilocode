import path from "node:path"
import type { MessageV2 } from "@/session/message-v2"

// Recognize a single package command with an optional literal working-directory prefix.
export function packageCommand(input: string, cwd: string) {
  let command = input.trim()
  const prefix = /^(?:cd|chdir|set-location)\s+(?:"([\w .:/\\-]+)"|'([\w .:/\\-]+)'|([\w.:/\\-]+))\s*(?:&&|;)\s*/i.exec(command)
  if (prefix) {
    cwd = path.resolve(cwd, prefix[1] ?? prefix[2] ?? prefix[3])
    command = command.slice(prefix[0].length)
  }
  if (/[;&|<>`$\r\n]/.test(command)) return
  const match = /^(npm|pnpm|bun|yarn)(?:\.cmd)?\s+(ci|install|add|(?:run\s+)?build)(?:\s|$)/i.exec(command)
  if (!match) return
  const args = command.slice(match[0].length).trim()
  const kind = /build$/i.test(match[2]) ? "build" : "install"
  // An install with no named dependencies resolves the complete manifest.
  const scope = kind === "install" && !args.split(/\s+/).some(arg => arg && !arg.startsWith("-")) ? "" : args
  return { kind, cwd, key: JSON.stringify([cwd, match[1].toLowerCase(), kind, scope]) }
}

export function pendingPackageChecks(messages: MessageV2.WithParts[], user: string, cwd: string) {
  const pending = new Map<string, string>()
  for (const message of messages) {
    if (message.info.role !== "assistant" || message.info.parentID !== user) continue
    for (const part of message.parts) {
      if (part.type !== "tool" || (part.state.status !== "completed" && part.state.status !== "error")) continue
      const { input } = part.state
      if (part.tool !== "bash" && !(part.tool === "background_process" && input.action === "verify")) continue
      if (typeof input.command !== "string") continue
      const command = input.command.trim()
      const parsed = packageCommand(command, path.resolve(cwd, typeof input.workdir === "string" ? input.workdir : "."))
      if (!parsed) continue
      const { key, cwd: workdir } = parsed
      if (part.state.status === "error") {
        if (parsed.kind === "build") pending.set(key, `${command} in ${workdir}: ${part.state.error.slice(0, 1200)}`)
        continue
      }
      const { metadata, output } = part.state
      const exit = part.tool === "bash" ? metadata.exit : metadata.exitCode
      if (exit === 0) pending.delete(key)
      else if (typeof exit === "number" || exit === null) {
        pending.set(key, `${command} in ${workdir}: ${exit === null ? "no successful exit" : "exit code " + exit}.\n${output.slice(-1800)}`)
      }
    }
  }
  return [...pending.values()]
}
