import { expect, test } from "bun:test"
import { ollamaChat } from "@/kilocode/provider/ollama-chat"
import { editSchema, editSelectorError, lineEditInputError, nativeEdits, lineEditSchemaID } from "@/kilocode/sovereign/edit-contract"
import { nativeRequestSession } from "@/kilocode/provider/native-request-evidence"
import { Global } from "@opencode-ai/core/global"
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, symlink } from "node:fs/promises"
import path from "node:path"

const endpoint = new URL("http://localhost/prefix/v1/chat/completions")
test("semantic edit selector diagnostics preserve exact and combined legacy range calls", () => {
  expect(editSelectorError({})).toContain("Missing required oldString")
  expect(editSelectorError({ oldString: "color" })).toBeUndefined()
  expect(editSelectorError({ startLine: 3, endLine: 5, replaceAll: false })).toBeUndefined()
  expect(editSelectorError({ startLine: 3 })).toContain("Missing required endLine")
  expect(editSelectorError({ endLine: 5 })).toContain("Missing required startLine")
  expect(editSelectorError({ oldString: "color", endLine: 3 })).toContain("Remove startLine and endLine")
  expect(editSelectorError({ startLine: 3, endLine: 5, replaceAll: true })).toContain("Remove replaceAll")
})

test("line edit validation reports missing and incompatible selectors without echoing replacement content", () => {
  const input = {filePath:"server.mjs", endLine:1, newString:"nonpublic replacement", oldString:"original", replaceAll:false}
  const error = lineEditInputError(input)
  expect(error).toContain("Missing required startLine")
  expect(error).toContain('"oldString", "replaceAll"')
  expect(error).not.toContain(input.newString)
  expect(lineEditInputError({filePath:"p", startLine:2, endLine:1, newString:""})).toContain("at least startLine")
  expect(lineEditInputError({filePath:"p", startLine:"2", endLine:3, newString:""})).toContain("positive integer")
  expect(lineEditInputError({filePath:"p", startLine:1, endLine:1, newString:"", expectedSourceHash:123})).toContain("expectedSourceHash must be a string")
  expect(lineEditInputError({filePath:"p", startLine:1, endLine:1, newString:""})).toBeUndefined()
})
test("native edit functions require explicit targets and only valid range calls reach the shared executor", async () => {
  const str = {type:"string" as const}
  const parameters = editSchema({type:"object", properties:{filePath:str, oldString:str, newString:str, startLine:{type:"integer"},
    endLine:{type:"integer"}, expectedSourceHash:str, replaceAll:{type:"boolean"}}, required:["filePath","newString"]})
  const edit = { type:"function", function:{name:"edit", parameters} }
  const receiver = { type:"function", function:{name:"edit_lines", parameters:{$id:lineEditSchemaID}} }
  const tools = [edit, receiver]
  expect(nativeEdits([edit])).toEqual(nativeEdits(tools))
  expect(nativeEdits([receiver])).toBeUndefined()
  expect(nativeEdits([edit, {type:"function", function:{name:"edit_lines", parameters:{type:"object"}}}])).toBeUndefined()
  const input = {filePath:"note.txt", startLine:2, endLine:2, newString:"selected"}
  const response = await ollamaChat(async (_, init) => {
    const wire = JSON.parse(String(init.body))
    expect(wire.tools.map((tool: {function:{name:string}}) => tool.function.name)).toEqual(["edit","edit_lines"])
    const [exact, range] = wire.tools.map((tool: {function:{parameters:unknown}}) => tool.function.parameters)
    expect(exact.required).toEqual(["filePath","oldString","newString"])
    expect(range.required).toEqual(["filePath","startLine","endLine","newString"])
    expect(exact.properties.startLine).toBeUndefined()
    expect(range.properties.oldString).toBeUndefined()
    expect(wire.messages[0].tool_calls[0].function.name).toBe("edit_lines")
    expect(wire.messages[1].tool_name).toBe("edit_lines")
    return Response.json({done:true,done_reason:"stop",message:{tool_calls:[
      {function:{name:"edit_lines",arguments:input}},
      {function:{name:"edit_lines",arguments:{filePath:"note.txt",oldString:"a",newString:"b"}}},
    ]}})
  }, endpoint, {body:JSON.stringify({model:"local",tools,messages:[
    {role:"assistant",tool_calls:[{id:"prior",function:{name:"edit",arguments:JSON.stringify(input)}}]},
    {role:"tool",name:"edit",tool_call_id:"prior",content:"Saved file"},
  ]})},4096,256)
  const calls = (await response.json()).choices[0].message.tool_calls
  expect(calls[0].function).toEqual({ name:"edit", arguments:JSON.stringify(input) })
  expect(calls[1].function.name).toBe("edit_lines")
})
test.if(process.platform === "linux")("native wire recording requires a private operator-owned session directory", async () => {
  const parent = path.join(Global.Path.state, "native-request-evidence")
  await mkdir(parent, { recursive: true, mode: 0o700 })
  const selected = await mkdtemp(path.join(parent, "ses_audit"))
  const other = selected + "Other"
  const link = selected + "Link"
  const wire: string[] = []
  const execute = (session: string) => nativeRequestSession.run(session, () => ollamaChat(async (_url, init) => {
    wire.push(String(init.body))
    return Response.json({ done: true, done_reason: "stop", message: { content: "ok" } })
  }, endpoint, { headers: {authorization:"private sentinel"}, body:JSON.stringify({model:"test",messages:[]}) }, 4096, 64))
  try {
    await symlink(selected, link)
    await execute(path.basename(other))
    await execute(path.basename(link))
    await chmod(selected, 0o755)
    await execute(path.basename(selected))
    expect(await readdir(selected)).toEqual([])
    await chmod(selected, 0o700)
    await execute(path.basename(selected))
    const entries = await readdir(selected)
    expect(entries).toHaveLength(1)
    const file = path.join(selected, entries[0])
    expect(await readFile(file, "utf8")).toBe(wire.at(-1)!)
    expect(await readFile(file, "utf8")).not.toContain("private sentinel")
    expect((await stat(file)).mode & 0o777).toBe(0o600)
  } finally {
    await rm(link, {force:true})
    await rm(selected, {recursive:true, force:true})
  }
})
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
  expect((await error.json()).error).toMatchObject({message: expect.stringContaining(message), code: "context_length_exceeded"})
  const cut = await ollamaChat(
    async () => new Response('{"model":"local","message":{"content":"unfinished"}}'),
    endpoint,
    request,
    4096,
    100,
  )
  await expect(cut.text()).rejects.toThrow("before reporting completion")
})

test("classifies native runner errors by their reported cause", async () => {
  const message = "the prompt is longer than the context length currently available to the model; shorten the prompt"
  const malformed = "invalid tool schema: " + message
  for (const [status, detail, expected] of [
    [400, message, 413], [400, malformed, 400], [400, "invalid tool arguments", 400], [403, message, 403],
  ] as const) {
    const response = await ollamaChat(async () => Response.json({error: {message: detail}}, {status}),
      endpoint, {body: JSON.stringify({model: "local", messages: [], stream: true})}, 4096, 100)
    expect(response.status).toBe(expected)
    expect((await response.json()).error).toEqual(expected === 413
      ? {message: expect.stringContaining(detail), code: "context_length_exceeded"} : {message: detail})
  }
})

test("only identical plain-text results of the same tool can point to an earlier complete message", async () => {
  const text = "A measured value was recorded. ".repeat(90)
  const history = [
    {role:"system", content:text},
    {role:"tool", name:"read", tool_call_id:"first", content:text},
    {role:"tool", name:"read", tool_call_id:"changed", content:text + "!"},
    {role:"tool", name:"logs", tool_call_id:"different-tool", content:text},
    {role:"tool", name:"read", tool_call_id:"repeat", content:text},
    {role:"user", content:text},
  ]
  const packets: {messages: {content:string; tool_call_id?:string}[]}[] = []
  const response = await ollamaChat(async (_, init) => {
    const packet = JSON.parse(String(init.body))
    packets.push(packet)
    if (packets.length === 1) {
      return Response.json({error:{code:"context_length_exceeded", message:"Input exceeds context"}}, {status: 400})
    }
    return Response.json({model:"local", message:{content:"complete"}, done:true, done_reason:"stop"})
  }, endpoint, {body:JSON.stringify({model:"local",messages:history})}, 4096, 64)
  expect(response.ok).toBe(true)
  expect(packets).toHaveLength(2)
  const [before, after] = packets
  expect(after.messages[4]).toEqual({...before.messages[4],
    content:"[Exact duplicate of tool result in message 2 above. Its complete text also applies to this call.]"})
  expect(after.messages.map((m,i) => i === 4 ? before.messages[i] : m)).toEqual(before.messages)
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
