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

export function packagePermissionBlocked(part: MessageV2.Part) {
  return part.type === "tool" && part.state.status === "error" && (
    !!part.state.metadata?.permissionDecision ||
    /user (?:dismissed|rejected|denied)|permission[^\n]*denied|operator policy declined|tool execution aborted/i.test(part.state.error)
  )
}

export function packageCheckReceipts(messages: MessageV2.WithParts[], user: string, cwd: string) {
  const pending = new Map<string, { detail: string; executed: boolean }>()
  const blocked = new Map<string, string>()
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
        if (packagePermissionBlocked(part)) {
          blocked.set(key, command + " in " + workdir + " did not run: " + part.state.error.slice(0, 1200))
        }
        if (parsed.kind === "build" && !pending.get(key)?.executed) {
          pending.set(key, { executed: false, detail: command + " in " + workdir + ": " + part.state.error.slice(0, 1200) })
        }
        continue
      }
      const { metadata, output } = part.state
      const exit = part.tool === "bash" ? metadata.exit : metadata.exitCode
      if (exit === 0) pending.delete(key)
      else if (typeof exit === "number" || exit === null) {
        const relative = path.relative(cwd, workdir)
        const contained = relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative)
        pending.set(key, { executed: typeof exit === "number" && contained, detail: `${command} in ${workdir}: ${exit === null ? "no successful exit" : "exit code " + exit}.\n${output.slice(-1800)}` })
      }
    }
  }
  return [...pending].map(([key, check]) => ({
    detail: check.executed && blocked.has(key) ? check.detail + "\n" + blocked.get(key) : check.detail,
    eligible: check.executed && !blocked.has(key),
  }))
}

export function pendingPackageChecks(messages: MessageV2.WithParts[], user: string, cwd: string) {
  return packageCheckReceipts(messages, user, cwd).map(check => check.detail)
}
