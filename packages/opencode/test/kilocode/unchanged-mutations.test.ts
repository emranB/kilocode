import { expect, test } from "bun:test"
import type { MessageV2 } from "@/session/message-v2"
import { unchangedMutations } from "@/kilocode/session/unchanged-mutations"

function write(id: string, file: string, unchanged: boolean) {
  return { type: "tool", tool: "write", id,
    state: { status: "completed", metadata: { filepath: file, unchanged }, output: "", input: {} } }
}
function turn(parts: unknown[], parentID = "request") {
  return { info: { role: "assistant", parentID }, parts } as MessageV2.WithParts
}
test("counts repeated unchanged writes across assistant steps, preserving real mutations and user boundaries", () => {
  const messages = [
    turn([write("previous", "a", true)], "previous"),
    turn([write("first", "a", true)]),
    turn([write("other", "b", true)]),
  ]
  expect(unchangedMutations(messages, "request")).toBeUndefined()
  messages.push(turn([write("again", "a", true)]))
  expect(unchangedMutations(messages, "request")).toEqual({file:"a", count:2, first:"again", verified:false})
  messages.push(turn([{ type:"tool", tool:"background_process", state: {
    status:"completed", input:{action:"verify_project"}, title:"Project verification passed",
  } }]))
  expect(unchangedMutations(messages, "request")?.verified).toBe(true)
  messages.push(turn([write("changed", "a", false)]),turn([write("new", "a", true)]))
  expect(unchangedMutations(messages, "request")).toBeUndefined()
})
