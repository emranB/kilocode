import { describe, expect, test } from "bun:test"
import { leakedCallPrefix, leakedToolCall } from "../../src/kilocode/provider/leaked-tool-call"

const tools = new Set(["task", "read", "edit"])

describe("leaked tool call recovery", () => {
  test("parses Gemma native argument syntax", () => {
    const call = leakedToolCall(
      'task{description:<|"|>Implement, then check<|"|>,prompt:<|"|>Line one\nLine {two}<|"|>,subagent_type:<|"|>general<|"|>}<tool_call|>',
      tools,
    )
    expect(call?.function).toEqual({
      name: "task",
      arguments: { description: "Implement, then check", prompt: "Line one\nLine {two}", subagent_type: "general" },
    })
  })

  test("parses nested values, bare scalars and JSON arguments", () => {
    expect(
      leakedToolCall('<|tool_call>call:read{filePath:<|"|>a.py<|"|>,offset:10,limit:20,flags:[true,null]}', tools)?.function
        .arguments,
    ).toEqual({ filePath: "a.py", offset: 10, limit: 20, flags: [true, null] })
    expect(leakedToolCall('edit {"filePath":"a, b.py","oldString":"x","newString":"y"}', tools)?.function.arguments).toEqual({
      filePath: "a, b.py",
      oldString: "x",
      newString: "y",
    })
  })

  test("rejects unknown tools, prose and incomplete bodies", () => {
    expect(leakedToolCall('bash{command:<|"|>rm -rf /<|"|>}', tools)).toBeUndefined()
    expect(leakedToolCall("I will read the file {soon}", tools)).toBeUndefined()
    expect(leakedToolCall('read{filePath:<|"|>a.py}', tools)).toBeUndefined()
    expect(leakedToolCall('read{filePath:<|"|>a.py<|"|>} trailing', tools)).toBeUndefined()
  })

  test("buffers only text that can still become a call", () => {
    for (const text of ["", "<|tool", "task", "call:", "task{desc", '<|tool_call>read{filePath:<|"|>a']) {
      expect(leakedCallPrefix(text)).toBe(true)
    }
    for (const text of ["I will", "Done.", "The file", "- step"]) expect(leakedCallPrefix(text)).toBe(false)
  })
})
