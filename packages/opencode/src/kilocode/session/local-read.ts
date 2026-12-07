import type { LanguageModelV3StreamPart } from "@ai-sdk/provider"

// Feed one locally selected read through the AI SDK's ordinary dispatch, permission and result pipeline.
export function localToolCall(toolCallId: string, toolName: "read" | "glob" | "grep" | "question" | "background_process", input: object) {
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
