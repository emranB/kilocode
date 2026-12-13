import { Log } from "@opencode-ai/core/util/log"
import { createHash } from "node:crypto"
import { nativeRequestSession, recordNativeRequest } from "./native-request-evidence"
import { lineEditInputError, nativeEdits } from "../sovereign/edit-contract"
import { leakedCallPrefix, leakedToolCall } from "./leaked-tool-call"

// Ollama's /v1 converter omits the native truncate and shift controls. Keep the
// existing AI SDK client while driving the native runner for local chat calls.
interface Call {
  id?: string
  function: { name: string; arguments: unknown }
}
interface Message {
  role: string
  content?: string | { type: string; text?: string; image_url?: { url: string }; input_audio?: { data: string } }[]
  reasoning?: string
  reasoning_content?: string
  tool_calls?: Call[]
  tool_call_id?: string
  name?: string
}
const timing = Log.create({service: "ollama-timing"})

interface NativeChunk {
  model: string
  message?: { content: string; thinking?: string; tool_calls?: Call[] }
  done?: boolean
  done_reason?: string
  prompt_eval_count?: number
  prompt_eval_cached_count?: number
  total_duration?: number
  load_duration?: number
  prompt_eval_duration?: number
  eval_duration?: number
  eval_count?: number
  error?: string
}

function recordTiming(row: NativeChunk) {
  if (!row.done) return
  const ms = (nanoseconds?: number) => nanoseconds === undefined ? undefined : nanoseconds / 1e6
  timing.info("generation", {model: row.model, finish: row.done_reason, input: row.prompt_eval_count, output: row.eval_count,
    totalMs: ms(row.total_duration), loadMs: ms(row.load_duration), prefillMs: ms(row.prompt_eval_duration), decodeMs: ms(row.eval_duration)})
}

function historicalArguments(input: unknown) {
  let value = input
  if (typeof input === "string") {
    try {
      value = JSON.parse(input)
    } catch {
      /* retain malformed historical input */
    }
  }
  return value && typeof value === "object" && !Array.isArray(value) ? value : { invalid_input: input }
}

function messages(input: Message[], splitEdits: boolean) {
  const names = new Map<string, string>()
  return input.flatMap((message) => {
    const calls = message.tool_calls?.map((call) => {
      const args = historicalArguments(call.function.arguments)
      const name = splitEdits && call.function.name === "edit" && !lineEditInputError(args) ? "edit_lines" : call.function.name
      if (call.id) names.set(call.id, name)
      return { ...call, function: { ...call.function, name, arguments: args } }
    })
    const calledName = message.tool_call_id && names.get(message.tool_call_id)
    const common = {
      role: message.role,
      tool_name: splitEdits && calledName === "edit_lines" ? calledName : message.name ?? calledName,
      tool_call_id: message.tool_call_id,
    }
    const parts = Array.isArray(message.content) ? message.content : []
    const result = parts.map((part) => {
      if (part.type === "text" && typeof part.text === "string") return { ...common, content: part.text }
      const data =
        part.type === "input_audio"
          ? part.input_audio?.data
          : part.type === "image_url" && part.image_url?.url.match(/^data:(?:image\/[^;]+)?;base64,(.+)$/s)?.[1]
      if (data) return { ...common, content: "", images: [data] }
      throw new Error("Unsupported Ollama message part: " + part.type)
    })
    if (!result.length) result.push({ ...common, content: typeof message.content === "string" ? message.content : "" })
    Object.assign(result[result.length - 1], {
      thinking: message.reasoning ?? message.reasoning_content,
      tool_calls: calls,
    })
    return result
  })
}

export async function ollamaChat(
  fetcher: (url: URL, init: RequestInit) => Promise<Response>,
  url: URL,
  init: RequestInit,
  context: number,
  output: number,
) {
  const request = JSON.parse(String(init.body))
  const effort = request.reasoning?.effort ?? request.reasoning_effort
  const editTools = nativeEdits(request.tools)
  const body = {
    model: request.model,
    messages: messages(request.messages, !!editTools),
    tools: editTools ?? request.tools,
    stream: !!request.stream,
    truncate: false,
    shift: false,
    think: effort === "none" ? false : effort ?? request.think,
    format: request.response_format?.type === "json_object" ? "json" : request.response_format?.json_schema?.schema,
    keep_alive: request.keep_alive,
    options: {
      num_ctx: context,
      num_predict: request.max_completion_tokens ?? request.max_tokens ?? output,
      temperature: request.temperature,
      top_p: request.top_p,
      seed: request.seed,
      frequency_penalty: request.frequency_penalty,
      presence_penalty: request.presence_penalty,
      stop: typeof request.stop === "string" ? [request.stop] : request.stop,
    },
  }
  const target = new URL(url)
  target.pathname = target.pathname.replace(/(?:\/(?:v1|api))?\/chat\/completions\/?$/, "/api/chat")
  const session = nativeRequestSession.getStore()
  const send = async (request: unknown) => {
    const wire = JSON.stringify(request)
    await recordNativeRequest(session, wire)
    return fetcher(target, { ...init, body: wire })
  }
  const response = await send(body)
  if (!response.ok) {
    const raw = await response.text()
    let message = raw
    let code: string | undefined
    try {
      const error = JSON.parse(raw).error
      message = typeof error === "string" ? error : (error?.message ?? raw)
      code = error?.code
    } catch {
      /* plain-text proxy response */
    }
    const overflow = code === "context_length_exceeded" || /exceeds the available context size/i.test(message)
    return Response.json(
      { error: { message, code: overflow ? "context_length_exceeded" : code } },
      {
        status: overflow ? 413 : response.status,
      },
    )
  }
  const id = crypto.randomUUID()
  const created = Math.floor(Date.now() / 1000)
  let toolCount = 0
  const advertised = new Set<string>(
    (Array.isArray(body.tools) ? body.tools : []).flatMap((tool: { function?: { name?: unknown } }) =>
      typeof tool?.function?.name === "string" ? [tool.function.name] : [],
    ),
  )
  // Hold the opening text only while it can still be a serialized call.
  let held: string | undefined = ""
  function recover(row: NativeChunk): NativeChunk {
    if (held === undefined || !advertised.size) return row
    const text = held + (row.message?.content ?? "")
    if (row.message?.tool_calls?.length || !leakedCallPrefix(text)) {
      held = undefined
      return text ? { ...row, message: { ...row.message, content: text } } : row
    }
    if (!row.done) {
      held = text
      return { ...row, message: { ...row.message, content: "" } }
    }
    held = undefined
    const call = leakedToolCall(text, advertised)
    return { ...row, message: { ...row.message, content: call ? "" : text, tool_calls: call ? [call] : undefined } }
  }
  function convert(row: NativeChunk) {
    if (row.error) throw new Error(row.error)
    const calls = row.message?.tool_calls?.map((call) => ({
      index: toolCount++,
      id: call.id || crypto.randomUUID(),
      type: "function",
      // Only checked-range inputs route to the shared edit. Invalid inputs
      // retain the advertised name and original arguments for validation.
      function: { name: editTools && call.function.name === "edit_lines" && !lineEditInputError(call.function.arguments)
        ? "edit" : call.function.name, arguments: JSON.stringify(call.function.arguments) },
    }))
    const content = {
      role: "assistant",
      content: row.message?.content ?? "",
      reasoning_content: row.message?.thinking,
      tool_calls: calls,
    }
    const finish = row.done
      ? row.done_reason === "stop" && toolCount
        ? "tool_calls"
        : (row.done_reason ?? "stop")
      : null
    const input = row.prompt_eval_count ?? 0
    const output = row.eval_count ?? 0
    return {
      id,
      created,
      model: row.model,
      object: request.stream ? "chat.completion.chunk" : "chat.completion",
      choices: [{ index: 0, [request.stream ? "delta" : "message"]: content, finish_reason: finish }],
      usage: row.done
        ? {
            prompt_tokens: input,
            completion_tokens: output,
            total_tokens: input + output,
            prompt_tokens_details:
              row.prompt_eval_cached_count === undefined ? undefined : { cached_tokens: row.prompt_eval_cached_count },
          }
        : undefined,
    }
  }
  // Follow-ups see the original task and a bounded suffix, never a growing transcript.
  // Require an exact echoed cursor so a restarted or overlapping answer cannot silently splice.
  let cursor = ""
  let characters = 0
  function remember(text: string) {
    cursor = Array.from(cursor + text).slice(-128).join("")
    characters += Array.from(text).length
  }
  async function finish(row: NativeChunk, publish?: (text: string) => void) {
    recordTiming(row)
    const original = row.message?.content ?? ""
    remember(original)
    if (!row.done || row.done_reason !== "length") return row
    // Governed repairs need the normal tool-enabled turn after an output cap.
    // The cursor protocol below is intentionally text-only and cannot perform it.
    const latest = body.messages.at(-1)
    if (body.tools?.length && latest?.role === "user" &&
        latest.content.includes("Session recovery record. Earlier checks apply only to their tested snapshot.")) return row
    let extra = ""
    const append = (text: string) => { if (publish) publish(text); else extra += text }
    const incomplete = (reason: string) => append("\n\n[Response incomplete: " + reason + ".]")
    const transitions = new Set<string>()
    if (publish && original) publish(original)
    const toolTurn = toolCount || row.message?.tool_calls?.length
    while (row.done_reason === "length") {
      init.signal?.throwIfAborted()
      if (toolTurn || !cursor) {
        incomplete(toolTurn ? "generation ended during a tool call" : "no text cursor")
        break
      }
      const nextBody = {
        ...body,
        stream: false,
        tools: undefined,
        format: undefined,
        messages: [...body.messages, {
          role: "user",
          content: `Continue your interrupted answer after character ${characters}. Begin with the exact suffix below, then write only the missing remainder. Do not restart or invoke tools. Suffix follows:\n${cursor}`,
        }],
      }
      try {
        const next = await send(nextBody)
        if (!next.ok) {
          await next.body?.cancel()
          incomplete(`continuation request returned HTTP ${next.status}`)
          break
        }
        const segment: NativeChunk = await next.json()
        recordTiming(segment)
        const text = segment.message?.content ?? ""
        if (!segment.done || segment.error || segment.message?.tool_calls?.length ||
            !text.startsWith(cursor) || !["stop", "length"].includes(segment.done_reason ?? "stop")) {
          incomplete("continuation did not confirm the cursor")
          break
        }
        const addition = text.slice(cursor.length)
        const transition = createHash("sha256").update(JSON.stringify([cursor, addition])).digest("hex")
        if (!addition || addition.startsWith(cursor) || transitions.has(transition)) {
          incomplete("continuation made no progress")
          break
        }
        transitions.add(transition)
        append(addition)
        remember(addition)
        row = { ...row, done_reason: segment.done_reason ?? "stop",
          prompt_eval_count: (row.prompt_eval_count ?? 0) + (segment.prompt_eval_count ?? 0),
          eval_count: (row.eval_count ?? 0) + (segment.eval_count ?? 0) }
      } catch {
        init.signal?.throwIfAborted()
        incomplete("continuation request failed")
        break
      }
    }
    return { ...row, message: { ...row.message, content: publish ? "" : original + extra } }
  }
  if (!request.stream) {
    const row = recover(await response.json())
    if (!row.done) throw new Error(row.error ?? "Ollama returned an incomplete response")
    return Response.json(convert(await finish(row)))
  }
  if (!response.body) throw new Error("Ollama returned an empty response")
  let pending = ""
  let finished = false
  async function emit(line: string, controller: TransformStreamDefaultController<string>) {
    if (!line.trim()) return
    if (finished) throw new Error("Ollama sent data after completion")
    const row = recover(JSON.parse(line))
    const emitChunk = (value: NativeChunk) => controller.enqueue("data: " + JSON.stringify(convert(value)) + "\n\n")
    emitChunk(await finish(row, content => emitChunk({ model: row.model, message: { content } })))
    finished = !!row.done
  }
  const events = response.body
    .pipeThrough(new TextDecoderStream())
    .pipeThrough(
      new TransformStream<string, string>({
        async transform(chunk, controller) {
          const lines = (pending + chunk).split("\n")
          pending = lines.pop()!
          for (const line of lines) await emit(line, controller)
        },
        async flush(controller) {
          await emit(pending, controller)
          if (!finished) throw new Error("Ollama stream ended before reporting completion")
          controller.enqueue("data: [DONE]\n\n")
        },
      }),
    )
    .pipeThrough(new TextEncoderStream())
  return new Response(events, { headers: { "content-type": "text/event-stream" } })
}
