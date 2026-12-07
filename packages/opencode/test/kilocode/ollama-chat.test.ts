import { expect, test } from "bun:test"
import { ollamaChat } from "@/kilocode/provider/ollama-chat"

const endpoint = new URL("http://localhost/prefix/v1/chat/completions")
const tools = ["read", "glob", "custom"].map((name) => ({
  type: "function",
  function: { name, description: name, parameters: { type: "object" } },
}))

test("native chat keeps full tools, latest text, tool identity and generation limits", async () => {
  const text = "🚀 exact instruction\n".repeat(2500)
  const request = {
    model: "local",
    stream: true,
    max_tokens: 100,
    tools,
    reasoning_effort: "none",
    messages: [
      { role: "assistant", tool_calls: [{ id: "a", function: { name: "read", arguments: '{"path":"dir"}' } }] },
      { role: "tool", tool_call_id: "a", content: "file" },
      { role: "assistant", tool_calls: [{ id: "bad", function: { name: "bad_tool", arguments: "{broken" } }] },
      { role: "user", content: text },
    ],
  }
  const response = await ollamaChat(
    async (url, init) => {
      expect(String(url)).toBe("http://localhost/prefix/api/chat")
      const body = JSON.parse(String(init?.body))
      expect(body).toMatchObject({
        tools,
        truncate: false,
        shift: false,
        think: false,
        options: { num_ctx: 32768, num_predict: 100 },
      })
      expect(body.messages[0].tool_calls[0].function.arguments).toEqual({ path: "dir" })
      expect(body.messages[1]).toMatchObject({ tool_call_id: "a", tool_name: "read", content: "file" })
      expect(body.messages[2].tool_calls[0].function.arguments).toEqual({ invalid_input: "{broken" })
      expect(body.messages[3].content).toBe(text)
      return new Response(
        [
          {
            model: "local",
            message: { content: "", tool_calls: [{ id: "b", function: { name: "custom", arguments: { x: 1 } } }] },
          },
          { model: "local", done: true, done_reason: "stop", prompt_eval_count: 5000, eval_count: 8 },
        ]
          .map((row) => JSON.stringify(row))
          .join("\n"),
      )
    },
    endpoint,
    { body: JSON.stringify(request) },
    32768,
    2048,
  )
  const result = await response.text()
  expect(result).toContain('"finish_reason":"tool_calls"')
  expect(result).toContain('"prompt_tokens":5000')
  expect(result).toContain("[DONE]")
})

test("returns the measured runner overflow and rejects an interrupted stream", async () => {
  const request = { body: JSON.stringify({ model: "local", messages: [], stream: true }) }
  const message = "request (9016 tokens) exceeds the available context size (4096 tokens), try increasing it"
  const error = await ollamaChat(
    async () => Response.json({ error: message }, { status: 400 }),
    endpoint,
    request,
    4096,
    100,
  )
  expect(error.status).toBe(413)
  expect(await error.json()).toEqual({ error: { message, code: "context_length_exceeded" } })
  const cut = await ollamaChat(
    async () => new Response('{"model":"local","message":{"content":"unfinished"}}'),
    endpoint,
    request,
    4096,
    100,
  )
  await expect(cut.text()).rejects.toThrow("before reporting completion")
})

for (const stream of [true, false]) {
  test(`length resumes at the cursor as a single response (stream=${stream})`, async () => {
    const signal = new AbortController().signal
    let calls = 0
    const response = await ollamaChat(async (_, init) => {
      const body = JSON.parse(String(init.body))
      expect(init.signal).toBe(signal)
      if (++calls === 1) return Response.json({ model: "local", done: true, done_reason: "length", message: { content: "first🚀" } })
      expect(body.messages.at(-1).content).toEndWith("first🚀")
      expect(body.tools).toBeUndefined()
      return Response.json({ model: "local", done: true, done_reason: "stop", message: { content: "first🚀 second" } })
    }, endpoint, { signal, body: JSON.stringify({ model: "local", stream, messages: [] }) }, 4096, 32)
    const result = await response.text()
    const content = stream ? result.split("\n").filter(line => line.startsWith("data: {"))
      .map(line => JSON.parse(line.slice(6)).choices[0].delta.content).join("") : JSON.parse(result).choices[0].message.content
    expect(content).toBe("first🚀 second")
    expect(result).toContain('"finish_reason":"stop"')
    expect(calls).toBe(2)
  })
}

test("repeated length output surfaces incomplete without looping", async () => {
  let requests = 0
  const response = await ollamaChat(async () => {
    requests++
    return Response.json({ model: "local", done: true, done_reason: "length", message: { content: "abc" } })
  }, endpoint, { body: JSON.stringify({ model: "local", messages: [] }) }, 4096, 32)
  expect((await response.json()).choices[0].message.content).toBe("abc\n\n[Response incomplete: continuation made no progress.]")
  expect(requests).toBe(2)
})

test("delivers every confirmed segment beyond three cutoffs and keeps continuation tools disabled", async () => {
  const chunks = Array.from({length: 7}, (_, i) => "segment-" + i + "-🚀" + String(i).repeat(160))
  let completed = ""
  let calls = 0
  const response = await ollamaChat(async (_, init) => {
    const body = JSON.parse(String(init.body))
    const cursor = Array.from(completed).slice(-128).join("")
    if (calls > 0) {
      expect(body.messages.at(-1).content).toEndWith(cursor)
      expect(body.tools).toBeUndefined()
    }
    const text = cursor + chunks[calls++]
    completed += chunks[calls - 1]
    return Response.json({model:"local",done:true,done_reason:calls === chunks.length ? "stop" : "length",message:{content:text}})
  }, endpoint, {body:JSON.stringify({model:"local",stream:true,tools,messages:[]})}, 4096, 64)
  const stream = (await response.text()).split("\n").filter(line => line.startsWith("data: {")).map(line => JSON.parse(line.slice(6)).choices[0])
  expect(stream.map(row => row.delta.content).join("")).toBe(chunks.join(""))
  expect(stream.filter(row => row.delta.content).length).toBe(7)
  expect(stream.at(-1).finish_reason).toBe("stop")
  expect(calls).toBe(7)
})

test("an unconfirmed cursor preserves the previous text and reports the interruption", async () => {
  let calls = 0
  const response = await ollamaChat(async () => Response.json({model:"local",done:true,done_reason:++calls === 1 ? "length" : "stop",
    message:{content:calls === 1 ? "verified prefix" : "unrelated replacement"}}),
    endpoint,{body:JSON.stringify({model:"local",messages:[]})},4096,64)
  expect((await response.json()).choices[0].message.content).toBe("verified prefix\n\n[Response incomplete: continuation did not confirm the cursor.]")
  expect(calls).toBe(2)
})

test("cancellation stops the continuation and previously completed tool calls are never replayed", async () => {
  const abort = new AbortController()
  let requests = 0
  const cancelled = ollamaChat(async () => {
    if (++requests === 2) { abort.abort(); throw abort.signal.reason }
    return Response.json({model:"local",done:true,done_reason:"length",message:{content:"prefix"}})
  }, endpoint, {signal:abort.signal,body:JSON.stringify({model:"local",messages:[]})},4096,64)
  await expect(cancelled).rejects.toThrow()
  expect(requests).toBe(2)
  requests = 0
  const completed = await ollamaChat(async () => {
    requests++
    return new Response([
      {model:"local",message:{content:"",tool_calls:[{id:"accepted",function:{name:"custom",arguments:{x:1}}}]}},
      {model:"local",done:true,done_reason:"length",message:{content:""}},
    ].map(row => JSON.stringify(row)).join("\n"))
  },endpoint,{body:JSON.stringify({model:"local",messages:[],stream:true,tools})},4096,64)
  const transcript = await completed.text()
  expect(transcript.split('"id":"accepted"').length).toBe(2)
  expect(transcript).toContain('"finish_reason":"length"')
  expect(requests).toBe(1)
})
