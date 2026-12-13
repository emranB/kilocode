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
    const scalar = jsonScalar(token)
    return scalar === undefined ? token : scalar
  }
  try {
    const result = value()
    space()
    return i === source.length ? result : undefined
  } catch {
    return undefined
  }
}

function isValue(value: unknown): value is Value {
  if (value === null || typeof value === "string" || typeof value === "number" || typeof value === "boolean") return true
  if (Array.isArray(value)) return value.every(isValue)
  if (typeof value === "object") return Object.values(value).every(isValue)
  return false
}

function jsonScalar(token: string): Value | undefined {
  try {
    const parsed: unknown = JSON.parse(token)
    return isValue(parsed) && !Array.isArray(parsed) && (parsed === null || typeof parsed !== "object") ? parsed : undefined
  } catch {
    return undefined
  }
}

function jsonObject(source: string): { [key: string]: Value } | undefined {
  let parsed: unknown
  try {
    parsed = JSON.parse(source)
  } catch {
    parsed = gemmaArguments(source)
  }
  if (!isValue(parsed) || !parsed || typeof parsed !== "object" || Array.isArray(parsed)) return undefined
  return parsed
}

/**
 * Recovers one complete leaked call as a native tool call.
 * Returns undefined unless the name is advertised and the arguments parse fully.
 */
export function leakedToolCall(text: string, tools: ReadonlySet<string>) {
  const body = strip(text.trim()).replace(/\s*<(?:\/tool_call|tool_call\|)>$/i, "")
  const match = /^([\w-]+)\s*(\{[\s\S]*\})$/.exec(body)
  if (!match || !tools.has(match[1])) return
  const args = jsonObject(match[2])
  if (!args) return
  return { id: crypto.randomUUID(), function: { name: match[1], arguments: args } }
}
