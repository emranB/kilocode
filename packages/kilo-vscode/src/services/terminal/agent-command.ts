import * as vscode from "vscode"
import { stripVTControlCharacters } from "node:util"
import type { KiloClient } from "@kilocode/sdk/v2/client"

type Command = { sessionID: string; messageID: string; partID: string }
type Snapshot = { command: string; output: string; status: string; running: boolean }

const live = new Set(["pending", "running", "starting", "ready", "stopping"])

async function snapshot(client: KiloClient, directory: string, ids: Command, signal: AbortSignal): Promise<Snapshot> {
  const { data } = await client.session.message(
    { sessionID: ids.sessionID, messageID: ids.messageID, directory },
    { signal, throwOnError: true },
  )
  const part = data.parts.find((item) => item.id === ids.partID)
  if (part?.type !== "tool" || part.sessionID !== ids.sessionID) throw new Error("Command unavailable")
  const state = part.state
  const command = typeof state.input.command === "string" ? state.input.command : ""
  const meta = "metadata" in state ? state.metadata : undefined
  const output =
    state.status === "completed" ? state.output : state.status === "error" ? state.error : (meta?.output ?? "")
  if (part.tool === "background_process" && (state.input.action === "start" || state.input.action === "monitor")) {
    const id = meta?.processID
    if (typeof id === "string") {
      const result = await client.backgroundProcess.get({ processID: id, directory }, { signal, throwOnError: true })
      if (result.data.sessionID !== ids.sessionID) throw new Error("Process belongs to another session")
      return {
        command: result.data.command,
        output: result.data.output,
        status: result.data.status,
        running: live.has(result.data.status),
      }
    }
  } else if (part.tool !== "bash") {
    throw new Error("Command unavailable")
  }
  return {
    command,
    output: typeof output === "string" ? output : "",
    status: state.status,
    running: live.has(state.status),
  }
}

function clean(value: string): string {
  // Output is untrusted and may include terminal controls such as OSC clipboard writes.
  return stripVTControlCharacters(value)
    .replace(/[^\x09\x0a\x0d\x20-\x7e\u00a0-\u{10ffff}]/gu, "")
    .replace(/\r\n|\n|\r/g, "\r\n")
}

export class AgentCommandTerminals implements vscode.Disposable {
  private readonly terminals = new Map<string, vscode.Terminal>()

  show(client: KiloClient, directory: string, ids: Command): void {
    const key = JSON.stringify([directory, ids.sessionID, ids.messageID, ids.partID])
    const existing = this.terminals.get(key)
    if (existing) {
      existing.show()
      return
    }

    const text = new vscode.EventEmitter<string>()
    const closed = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    let previous = ""
    const refresh = async () => {
      try {
        const state = await snapshot(
          client,
          directory,
          ids,
          AbortSignal.any([closed.signal, AbortSignal.timeout(5_000)]),
        )
        if (closed.signal.aborted) return
        const next = clean(`$ ${state.command}\n\n${state.output.slice(-64_000)}`)
        if (next !== previous) {
          text.fire(next.startsWith(previous) ? next.slice(previous.length) : "\x1b[2J\x1b[3J\x1b[H" + next)
          previous = next
        }
        if (state.running) {
          timer = setTimeout(() => void refresh(), 1_000)
          return
        }
        text.fire(clean(`\n\n[Command ${state.status}]\n`))
      } catch (err) {
        if (closed.signal.aborted) return
        console.warn("[Kilo New] Unable to load agent command output:", err)
        text.fire("\r\nUnable to load command output. Reopen the terminal to retry.\r\n")
      }
    }
    const terminal = vscode.window.createTerminal({
      name: "Sovereign Agent Command",
      iconPath: new vscode.ThemeIcon("terminal"),
      pty: {
        onDidWrite: text.event,
        open: () => void refresh(),
        close: () => {
          closed.abort()
          clearTimeout(timer)
          text.dispose()
          this.terminals.delete(key)
        },
      },
    })
    this.terminals.set(key, terminal)
    terminal.show()
  }

  dispose(): void {
    for (const terminal of this.terminals.values()) terminal.dispose()
    this.terminals.clear()
  }
}
