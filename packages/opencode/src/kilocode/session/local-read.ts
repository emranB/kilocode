import type { MessageV2 } from "@/session/message-v2"
import type { Removal } from "@/kilocode/sovereign/filesystem"
import type { LanguageModelV3StreamPart } from "@ai-sdk/provider"

export type Entry = { id: string; tool: "mkdir" | Removal; input: { filePath: string } }

export function receipt(call: Entry, parts: MessageV2.Part[]) {
  const part = parts.find((part) => part.type === "tool" && part.callID === call.id && part.tool === call.tool)
  if (part?.type === "tool" && part.state.status === "completed") {
    const meta = part.state.metadata
    if (meta.operation === call.tool && typeof meta.filepath === "string") {
      const label = {
        mkdir: "Verified directory",
        rmdir: "Verified empty directory removal",
        unlink: "Verified file deletion",
      }
      return `${label[call.tool]}: \`${meta.filepath}\`.`
    }
  }
  const reason = part?.type === "tool" && part.state.status === "error" ? " " + part.state.error : ""
  return `Could not verify ${call.tool}.${reason}`
}

// Feed one locally selected operation through the AI SDK's ordinary dispatch, permission and result pipeline.
export function localToolCall(
  toolCallId: string,
  toolName: Entry["tool"] | "read" | "edit" | "write" | "glob" | "grep" | "question" | "background_process" | "bash",
  input: object,
) {
  return {
    stream: new ReadableStream<LanguageModelV3StreamPart>({
      start(controller) {
        controller.enqueue({ type: "stream-start", warnings: [] })
        controller.enqueue({
          type: "tool-call",
          toolCallId,
          toolName,
          input: JSON.stringify(input),
        })
        controller.enqueue({
          type: "finish",
          finishReason: { unified: "tool-calls", raw: undefined },
          usage: {
            inputTokens: { total: 0, noCache: 0, cacheRead: 0, cacheWrite: 0 },
            outputTokens: { total: 0, text: 0, reasoning: 0 },
          },
        })
        controller.close()
      },
    }),
  }
}
