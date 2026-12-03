import { expect, test } from "bun:test"
import { dedupeObservations } from "@/kilocode/sovereign/recovery"
import type { MessageV2 } from "@/session/message-v2"

const initial = "{ before edit }".repeat(20)
const changed = "{ after edit }".repeat(20)

function tool(name: string, output: string) {
  return { type: "tool", tool: name, state: { status: "completed", output, time: {} } }
}

test("elides only duplicate observations from the model input", () => {
  const messages = [
    { parts: [tool("read", initial), tool("background_process", initial)] },
    { parts: [tool("read", changed), tool("read", initial)] },
  ] as unknown as MessageV2.WithParts[]
  const projected = dedupeObservations(messages)
  const outputs = (input: MessageV2.WithParts[]) => input.flatMap(message =>
    message.parts.flatMap(part => part.type === "tool" && part.state.status === "completed" ? [part.state.output] : []),
  )
  expect(outputs(projected)).toEqual([
    "Identical result. See the most recent copy of this observation.", initial, changed, initial,
  ])
  expect(outputs(messages)).toEqual([initial, initial, changed, initial])
})
