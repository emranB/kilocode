import { ollamaActionReserve } from "@/session/overflow"
import { asSchema, jsonSchema, type JSONSchema7, type ModelMessage, type Tool } from "ai"
import { openaiMessages, openaiTools } from "@/kilocode/auto-routing/messages"

function excerpt(text: string, limit: number) {
  if (text.length <= limit) return text
  const head = Math.floor(limit * 0.6)
  return text.slice(0, head) + "\n[… full result in session tool receipt …]\n" + text.slice(-(limit - head))
}

// Include resolved parameter schemas and all system messages. The runner's usage
// accounts for its tokenizer and template on the next step. Before its first
// report use a conservative UTF-8 estimate and leave room for the next receipt.
export async function fitOllamaRequest(messages: ModelMessage[], tools: Record<string, Tool>,
  context: number, output: number, stage: number, reported?: number, adaptiveThinking = false) {
  // Media token cost depends on the runner and resolution. Keep the existing
  // provider-reported sizing path rather than estimating image tokens from base64.
  if (messages.some(message => message.role === "user" && Array.isArray(message.content) &&
    message.content.some(part => part.type === "image" || part.type === "file"))) return
  const definitions = await openaiTools(tools)
  const estimate = (value: unknown) => Math.ceil(Buffer.byteLength(JSON.stringify(value)) * 1.3 / 4)
  // The model limit is a ceiling. Keep a small allowance for a complete next
  // action while allowing generation to use the remaining context headroom.
  const reserve = ollamaActionReserve(context, output)
  const margin = Math.min(2048, Math.floor(context / 8))
  const budget = context - reserve - margin
  let tokens = estimate(openaiMessages(messages)) + estimate(definitions)
  // Ollama shares num_predict between thinking and the final action. Use
  // spare capacity for governed thinking without displacing input receipts.
  const preferredOutput = (inputTokens: number) => {
    const headroom = context - Math.max(inputTokens, reported ?? 0) - margin
    return adaptiveThinking ? Math.max(output, Math.min(4096, headroom)) : output
  }
  if (!stage && Math.max(tokens, reported ?? 0) <= budget) {
    const headroom = context - Math.max(tokens, reported ?? 0) - margin
    const permitted = Math.min(preferredOutput(tokens), headroom)
    return permitted !== output ? {messages, tools, tokens, output: permitted} : undefined
  }
  const limit = stage > 1 ? 100 : stage ? 160 : 280
  // Only shorten descriptive prose. Preserve the original schema, validation,
  // handler and all permission checks, including for custom tools.
  const compactTools = Object.fromEntries(await Promise.all(Object.entries(tools).map(async ([name, tool]) => {
    const description = tool.description ?? ""
    const first = description.split(/\n|(?<=\.)\s+/).find(line => line.trim())
    let summary = description.length > limit ? (first || description).slice(0, limit) : description
    // The native task definition advertises the authorized agent names in its
    // generated prose. Keep these choices when shortening the examples.
    if (name === "task" && summary !== description) {
      const catalog = description.split("Available agent types and the tools they have access to:")[1]
      const names = Array.from((catalog ?? "").matchAll(/^- ([^:\n]+):/gm), match => match[1])
      if (names.length) summary += " Available subagent_type: " + names.join(", ") + "."
    }
    if (stage < 2 || tool.type === "provider") return [name, {...tool, description: summary}] as const
    // Only a second failure at the same checkpoint trims property annotations.
    // Never rewrite schema constraints, enum values, defaults or validation.
    const source = asSchema(tool.inputSchema)
    const schema = await source.jsonSchema
    if (!schema.properties) return [name, {...tool, description: summary}] as const
    const properties = Object.fromEntries(Object.entries(schema.properties).map(([key, value]) => {
      if (typeof value !== "object" || typeof value.description !== "string" || value.description.length <= 72)
        return [key, value]
      return [key, {...value, description: value.description.slice(0, 71) + "…"}]
    }))
    return [name, {...tool, description: summary, inputSchema: jsonSchema({...schema, properties} as JSONSchema7, {validate: source.validate})}] as const
  })))
  const schemaTokens = estimate(await openaiTools(compactTools))
  const lastTool = messages.findLastIndex(message => message.role === "tool")
  let projected = messages
  tokens = estimate(openaiMessages(projected)) + schemaTokens
  for (const bound of (stage > 1 ? [768, 256] : [2400, 1000, 400])) {
    if (tokens <= budget) break
    // Keep every tool call/result association and every original instruction.
    // Only excerpt text receipts; the full observations remain in the session.
    projected = messages.map((message, index) => message.role !== "tool" ? message : {
      ...message, content: message.content.map(part => {
        if (part.type !== "tool-result" || part.output.type !== "text") return part
        const text = part.output.value
        // The consumer must receive an exact new page to advance its byte cursor.
        // Historical pages can point back to their unchanged tool call and receipt.
        if (part.toolName === "read" && text.startsWith('{"byteOffset":')) {
          try {
            const page = JSON.parse(text)
            if (typeof page.base64 === "string" && Number.isSafeInteger(page.byteOffset)) {
              if (index === lastTool) return part
              const value = JSON.stringify({ byteOffset: page.byteOffset, byteLength: page.byteLength,
                nextByteOffset: page.nextByteOffset, preview: "Prior byte page. Use the original read call to retrieve it." })
              return {...part, output: {...part.output, value}}
            }
          } catch { /* An ordinary tool response can also begin with a JSON object. */ }
        }
        return {...part, output: {...part.output, value: excerpt(text, bound)}}
      }),
    })
    tokens = estimate(openaiMessages(projected)) + schemaTokens
  }
  const available = context - tokens - Math.max(64, Math.floor(margin / 3))
  // If the retained turn cannot leave its generation reserve, compact/reset
  // before sending it. A few hundred output tokens can truncate the next edit.
  return {messages: projected, tools: compactTools, tokens, output: available < (stage > 1 ? 1 : reserve) ? 0 : Math.min(preferredOutput(tokens), available)}
}

// Keep the original request and its evidence together. If the full observed
// page cannot fit, choose the largest line window around the attempted edit.
export async function fitRepairPage(
  page: { start: number; text: string }, focus: number, system: string[], schema: JSONSchema7,
  context: number, output: number,
  message: (source: string, start: number, end: number) => string,
) {
  const rows = page.text.split("\n")
  const anchor = Math.max(0, Math.min(rows.length - 1, focus - page.start))
  const fixed: ModelMessage[] = [...system, JSON.stringify(schema)].map(content => ({role: "system", content}))
  async function window(count: number) {
    const first = Math.max(0, Math.min(rows.length - count, anchor - Math.floor(count / 2)))
    const start = page.start + first
    const end = start + count - 1
    const source = rows.slice(first, first + count).join("\n")
    const content = message(source, start, end)
    const fit = await fitOllamaRequest([...fixed, {role: "user", content}], {}, context, output, 0)
    if (fit?.output !== 0) return {source, start, end, content}
  }
  const full = await window(rows.length)
  if (full) return full
  let best
  let low = 1
  let high = rows.length - 1
  while (low <= high) {
    const count = Math.floor((low + high) / 2)
    const candidate = await window(count)
    if (candidate) {
      best = candidate
      low = count + 1
    } else high = count - 1
  }
  return best
}
