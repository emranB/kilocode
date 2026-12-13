// Small local models sometimes print a native tool call into the text channel,
// for example Gemma's `name{key:<|"|>value<|"|>}<tool_call|>`. Recover such a
// reply as a real call when it names an advertised tool and parses completely.

const QUOTE = '<|"|>'

type Value = string | number | boolean | null | Value[] | { [key: string]: Value }

function strip(text: string) {
  return text
    .trimStart()
    .replace(/^<\|?tool_call\|?>\s*/i, "")
    .replace(/^call\s*:\s*/i, "")
}

/** True while `text` could still be the start of a leaked call, so the caller should keep buffering it. */
export function leakedCallPrefix(text: string) {
  const start = text.trimStart().toLowerCase()
  if (["<|tool_call>", "<tool_call>"].some((tag) => tag.startsWith(start))) return true
  const body = strip(text)
  return /^[\w-]*(?::\s*)?$/.test(body) || /^[\w-]+\s*\{/.test(body)
}

/**
 * Parses Gemma's native argument syntax: unquoted keys, strings fenced by
 * `<|"|>`, bare numbers and booleans, and nested objects or arrays.
 * Returns undefined unless the whole input is consumed.
 */
function gemmaArguments(source: string): Value | undefined {
  let i = 0
  const space = () => {
    while (i < source.length && /\s/.test(source[i])) i++
  }
  const fail = (): never => {
    throw new Error("malformed")
  }
  const quoted = () => {
    const close = source.indexOf(QUOTE, i + QUOTE.length)
    if (close < 0) fail()
    const text = source.slice(i + QUOTE.length, close)
    i = close + QUOTE.length
    return text
  }
  const value = (): Value => {
    space()
    if (source.startsWith(QUOTE, i)) return quoted()
    const open = source[i]
    if (open === "{" || open === "[") {
      const close = open === "{" ? "}" : "]"
      const object: { [key: string]: Value } = {}
      const array: Value[] = []
      i++
      space()
      if (source[i] === close) {
        i++
        return open === "{" ? object : array
      }
      for (;;) {
        if (open === "{") {
          space()
          let key: string
          if (source.startsWith(QUOTE, i)) key = quoted()
          else {
            const match = /^[^:{}[\],\s]+/.exec(source.slice(i)) ?? fail()
            key = match[0].replace(/^"(.*)"$/, "$1")
            i += match[0].length
          }
          space()
          if (source[i] !== ":") fail()
          i++
          object[key] = value()
        } else array.push(value())
        space()
        if (source[i] === ",") {
          i++
          continue
        }
        if (source[i] !== close) fail()
        i++
        return open === "{" ? object : array
      }
    }
    const match = /^[^,{}[\]]+/.exec(source.slice(i)) ?? fail()
    i += match[0].length
    const token = match[0].trim()
    try {
      return JSON.parse(token) as Value
    } catch {
      return token
    }
  }
  try {
    const result = value()
    space()
    return i === source.length ? result : undefined
  } catch {
    return undefined
  }
}

export function leakedToolCall(text: string, tools: ReadonlySet<string>) {
  const body = strip(text.trim()).replace(/\s*<(?:\/tool_call|tool_call\|)>$/i, "")
  const match = /^([\w-]+)\s*(\{[\s\S]*\})$/.exec(body)
  if (!match || !tools.has(match[1])) return
  let args: unknown
  try {
    args = JSON.parse(match[2])
  } catch {
    args = gemmaArguments(match[2])
  }
  if (!args || typeof args !== "object" || Array.isArray(args)) return
  return { id: crypto.randomUUID(), function: { name: match[1], arguments: args } }
}
