import path from "node:path"
import type { CheckFault } from "./check-context"
import type { MessageV2 } from "@/session/message-v2"

// Compaction and its generated continuation each have a user message ID, but
// neither starts a new delegated instruction. Other user inputs bound the turn.
function continuation(row: MessageV2.WithParts) {
  return row.info.role === "user" && row.parts.length > 0 &&
    row.parts.every(part => part.type === "compaction" || (part.type === "text" && part.synthetic))
}

export function workerRequest(row: MessageV2.WithParts) {
  return row.info.role === "user" && !continuation(row)
}

export function* workerTurn(history: MessageV2.WithParts[], requestID: string) {
  const parents = new Set<string>()
  for (const row of history) {
    if (row.info.role === "user") {
      if (row.info.id === requestID) parents.add(requestID)
      else if (parents.size) {
        if (!continuation(row)) break
        parents.add(row.info.id)
      }
    } else if (parents.has(row.info.parentID)) yield row
  }
}

// A completed shell command is evidence about its own invocation. A step that
// changed the workspace cannot establish a pass on either snapshot.
export function workerCommands(message: MessageV2.WithParts) {
  const parts = message.parts
  return parts.flatMap((part, i) => {
    if (part.type !== "tool" || part.tool !== "bash" || part.state.status !== "completed") return []
    const { input, metadata } = part.state
    if (typeof input.command !== "string" || !Number.isSafeInteger(metadata.exit)) return []
    const before = parts.slice(0, i).findLast(p => p.type === "step-start" || p.type === "step-finish")
    const after = parts.slice(i + 1).find(p => p.type === "step-start" || p.type === "step-finish")
    const snapshot = before?.type === "step-start" && after?.type === "step-finish" && before.snapshot === after.snapshot
      ? before.snapshot : undefined
    const directory = message.info.role === "assistant" ? message.info.path.cwd : undefined
    const workdir = directory ? path.resolve(directory, typeof input.workdir === "string" ? input.workdir : ".") : undefined
    return [{ sessionID: message.info.sessionID, messageID: message.info.id, partID: part.id,
      command: input.command, workdir, exit: Number(metadata.exit), snapshot,
      outputPath: typeof metadata.outputPath === "string" ? metadata.outputPath : undefined,
      outputBytes: Number.isSafeInteger(metadata.byteLength) ? Number(metadata.byteLength) : undefined }]
  })
}

export type WorkerCommandHandoff = {
  count: number
  latest: string
  snapshot?: string
  receipt?: string
}

// A later success supersedes only the same command in the same directory. A
// suite or nested task fault has no equivalent shell identity.
export function workerCommandFault() {
  let pending: { fault: CheckFault; command?: string; workdir?: string } | undefined
  return (fault: CheckFault | undefined, command?: ReturnType<typeof workerCommands>[number]) => {
    if (fault) pending = { fault, command: command?.command, workdir: command?.workdir }
    else if (pending && command?.exit === 0 && command.snapshot && command.workdir &&
      command.command === pending.command && command.workdir === pending.workdir) pending = undefined
    return pending?.fault
  }
}
