import { expect, test } from "bun:test"
import { asSchema, jsonSchema, type ModelMessage, type Tool } from "ai"
import { fitOllamaRequest, fitRepairPage } from "@/kilocode/session/ollama-budget"

const tools: Record<string, Tool> = {
  edit: { description: "Edit a file. " + "Detailed examples. ".repeat(300),
    inputSchema: jsonSchema({type: "object", required: ["oldString"], properties: {
      oldString: {type: "string", description: "Use current file contents. ".repeat(12)},
      mode: {enum: ["exact", "patch"], default: "exact"},
    }}) },
}

test("budget leaves short requests intact and reduces prose while retaining the tool contract", async () => {
  const messages: ModelMessage[] = [{role:"user",content:"Preserve the existing tests."}]
  expect(await fitOllamaRequest(messages,tools,32768,2048,0)).toBeUndefined()
  const first = await fitOllamaRequest(messages,tools,2048,512,1)
  const next = await fitOllamaRequest(messages,tools,2048,512,2)
  expect(next!.tokens).toBeLessThan(first!.tokens)
  expect(next!.messages).toEqual(messages)
  const schema = await asSchema(next!.tools.edit.inputSchema).jsonSchema
  expect(schema.required).toEqual(["oldString"])
  expect(schema.properties!.mode).toEqual({enum:["exact","patch"],default:"exact"})
  expect(next!.output).toBe(512)
})

test("oversized original requirements remain intact and produce an explicit capacity failure",async()=>{
  const messages: ModelMessage[]=[{role:"user",content:"original instruction ".repeat(5000)}]
  const next=await fitOllamaRequest(messages,tools,2048,512,2)
  expect(next!.messages).toEqual(messages)
  expect(next!.output).toBeLessThan(1)
})

const capture = process.env.SOVEREIGN_OLLAMA_CAPTURE
test.skipIf(!capture)("both exact captured native coding requests fit the unchanged window with every original parameter",async()=>{
  const rows = (await Bun.file(capture!).text()).trim().split("\n").map(line=>JSON.parse(line))
  const bodies = rows.map(row=>row.generation).filter(body=>body?.tools?.length)
  expect(bodies.length).toBeGreaterThanOrEqual(2)
  for (const body of bodies) {
    const provided: Record<string, Tool> = Object.fromEntries(body.tools.map(({function:f}: {function:{name:string;description:string;parameters:Parameters<typeof jsonSchema>[0]}}) =>
      [f.name,{description:f.description,inputSchema:jsonSchema(f.parameters)}]))
    const fit = await fitOllamaRequest(body.messages,provided,body.options.num_ctx,body.options.num_predict,0)
    expect(fit).toBeDefined()
    expect(Object.keys(fit!.tools)).toEqual(Object.keys(provided))
    expect(fit!.messages).toEqual(body.messages)
    for(const key of Object.keys(provided)) expect(await asSchema(fit!.tools[key].inputSchema).jsonSchema)
      .toEqual(await asSchema(provided[key].inputSchema).jsonSchema)
    expect(fit!.tokens+fit!.output).toBeLessThan(body.options.num_ctx)
    expect(fit!.output).toBe(body.options.num_predict)
    console.log("Recorded request",body.model,"estimated input",fit!.tokens,"reserved output",fit!.output,"context",body.options.num_ctx)
  }
})

test("adaptive thinking uses only spare context and preserves the fast-turn allowance", async () => {
  const messages: ModelMessage[] = [{role:"user",content:"Verify the recorded edit."}]
  const expanded = await fitOllamaRequest(messages, tools, 32768, 2048, 0, 12000, true)
  expect(expanded?.output).toBe(4096)
  expect(expanded?.messages).toBe(messages)
  expect(expanded?.tools).toBe(tools)
  expect((await fitOllamaRequest(messages, tools, 32768, 2048, 0, 28000, true))?.output).toBe(2720)
  expect(await fitOllamaRequest(messages, tools, 32768, 2048, 0, 28000, false)).toBeUndefined()
})

test("recalculates the thinking allowance after projecting tool descriptions", async () => {
  const messages: ModelMessage[] = [{ role: "user", content: "Find the missing setting." }]
  const largeTools = { edit: { ...tools.edit, description: "Edit a setting. " + "Configuration examples. ".repeat(4100) } }
  const fit = (thinking: boolean, reported = 20000) =>
    fitOllamaRequest(messages, largeTools, 32768, 2048, 0, reported, thinking)
  const expanded = await fit(true)
  expect(expanded?.output).toBe(4096)
  expect(expanded?.messages).toEqual(messages)
  expect(expanded?.tools.edit.description).toBe("Edit a setting.")
  expect((await fit(false))?.output).toBe(2048)
  expect((await fit(true, 28000))?.output).toBe(2720)
})

test("preserves the exact latest byte page while projecting historical receipts", async () => {
  const messages: ModelMessage[] = Array.from({length: 8}, (_, index) => ({
    role: "tool", content: [{type: "tool-result", toolCallId: String(index), toolName: "read",
      output: {type: "text", value: JSON.stringify({byteOffset: index * 8000, byteLength: 64000,
        nextByteOffset: index === 7 ? null : (index + 1) * 8000, base64: "A".repeat(10668)})}}],
  }))
  const result = await fitOllamaRequest(messages, tools, 16000, 2048, 0)
  expect(result!.output).toBe(2048)
  expect(result!.messages.at(-1)).toEqual(messages.at(-1))
  expect(JSON.stringify(result!.messages[0])).toContain("Prior byte page")
})


test("the configured output ceiling uses remaining context without reserving a quarter window", async () => {
  const prompt: ModelMessage[] = [{role: "user", content: "Keep the verified edits."}]
  const long = await fitOllamaRequest(prompt, tools, 32768, 32768, 0, 27500)
  expect(long?.output).toBe(3220)
  const short = await fitOllamaRequest(prompt, tools, 32768, 32768, 0, 9000)
  expect(short?.output).toBe(21720)
})

test("source-window fitting preserves the original request and the observed target line", async () => {
  const task = "Keep the existing behavior. ".repeat(200) + "Preserve the last record."
  const rows = Array.from({length: 1400}, (_, i) => "record " + i + " " + "x".repeat(80))
  const page = {start: 501, text: rows.join("\n")}
  const message = (source: string, start: number, end: number) => JSON.stringify({task, source, start, end})
  const fit = await fitRepairPage(page, 1764, ["Preserve the operator's scope."], {type:"object"}, 4096, 512, message)
  expect(fit).toBeDefined()
  expect(JSON.parse(fit!.content).task).toBe(task)
  expect(fit!.start).toBeLessThanOrEqual(1764)
  expect(fit!.end).toBeGreaterThanOrEqual(1764)
  expect(fit!.source).toBe(rows.slice(fit!.start - page.start, fit!.end - page.start + 1).join("\n"))
  expect(fit!.source.length).toBeLessThan(page.text.length)
  expect(await fitRepairPage(page, 1764, [], {type:"object"}, 128, 64, message)).toBeUndefined()
})
