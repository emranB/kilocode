import type { JSONSchema7 } from "@ai-sdk/provider"
import z from "zod"

export const fileProposal = z.strictObject({ content: z.string() })

export const writeContentError = "Provide file content or the offered restoreChecked source hash"

const exactFields = ["filePath", "oldString", "newString"]
const lineFields = ["filePath", "startLine", "endLine", "newString"]
export const lineEditSchemaID = "urn:sovereign:tool:checked-line-edit"

// The persisted tool accepts either shape. Publish the same alternatives to
// schema-aware clients and as separate plain object declarations to Ollama.
export function editSchema(base: JSONSchema7): JSONSchema7 {
  if (typeof base !== "object" || !base.properties) throw new Error("Expected an edit parameter object")
  const fields = base.properties
  const select = (keys: string[]) => Object.fromEntries(keys.map((key) => [key, fields[key]]))
  return {
    ...base,
    oneOf: [
      {
        type: "object",
        required: exactFields,
        properties: select([...exactFields, "replaceAll", "expectedSourceHash"]),
        additionalProperties: false,
      },
      {
        type: "object",
        required: lineFields,
        properties: {
          ...select([...lineFields, "expectedSourceHash"]),
          replaceAll: { type: "boolean", enum: [false] },
        },
        additionalProperties: false,
      },
    ],
  }
}

type NativeTool = { type: string; function: { name: string; description?: string; parameters?: JSONSchema7 } }

export function nativeEditBranches(schema?: JSONSchema7) {
  if (!schema || typeof schema !== "object" || schema.oneOf?.length !== 2) return
  const [exact, range] = schema.oneOf
  if (
    typeof exact !== "object" ||
    typeof range !== "object" ||
    !range.properties ||
    !exactFields.every((key) => exact.required?.includes(key)) ||
    !lineFields.every((key) => range.required?.includes(key)) ||
    !schema.properties?.expectedSourceHash
  )
    return
  // Native line edits have no replaceAll field. The combined legacy API also
  // accepts an explicit false when callers supply a complete observed range.
  const { replaceAll: _unused, ...properties } = range.properties
  return { exact, range: { ...range, properties } }
}

export function nativeEdits(tools: NativeTool[] | undefined) {
  if (!tools) return
  const receiver = tools.find((t) => t.function?.name === "edit_lines")
  if (receiver) {
    if (receiver.function.parameters?.$id !== lineEditSchemaID) return
    tools = tools.filter((tool) => tool !== receiver)
  }
  const index = tools.findIndex((t) => t.type === "function" && t.function.name === "edit")
  if (index < 0) return
  const schema = tools[index].function.parameters
  if (schema && lineFields.every(key => schema.required?.includes(key)) && !schema.properties?.oldString)
    return tools.map((tool, i) => i === index ? { ...tool, function: { ...tool.function, name: "edit_lines" } } : tool)
  const branches = nativeEditBranches(schema)
  if (!branches) return
  return [
    ...tools.slice(0, index),
    {
      type: "function",
      function: {
        name: "edit",
        description:
          "Replace a unique exact oldString with newString in a host-authorized file. Copy oldString from current source.",
        parameters: branches.exact,
      },
    },
    {
      type: "function",
      function: {
        name: "edit_lines",
        description:
          "Replace inclusive startLine through endLine from this file's latest read with your newString. For a single line, set endLine equal to startLine. The file checkpoint and approval are verified before writing.",
        parameters: branches.range,
      },
    },
    ...tools.slice(index + 1),
  ]
}

// The combined editor also accepts legacy range calls. Diagnose the shape the caller selected.
export function editSelectorError(input: { oldString?: string; startLine?: number; endLine?: number; replaceAll?: boolean }) {
  const range = input.startLine !== undefined || input.endLine !== undefined
  if (!range) return input.oldString === undefined
    ? "Missing required oldString. Copy a unique exact span from the current source as oldString and supply your replacement as newString. A revision hash does not select text"
    : undefined
  if (input.oldString !== undefined) return "Remove startLine and endLine from an exact edit with oldString"
  if (input.startLine === undefined) return "Missing required startLine. Select the first line of the intended range from the latest read"
  if (input.endLine === undefined) return "Missing required endLine. Select the last line of the intended range from the latest read"
  if (input.replaceAll) return "Remove replaceAll from the selected line range"
}

export function lineEditInputError(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return "Supply an object with filePath, startLine, endLine and newString"
  const args = value as Record<string, unknown>
  const errors: string[] = []
  const missing = lineFields.filter((key) => !Object.hasOwn(args, key))
  if (missing.length) errors.push("Missing required " + missing.join(", "))
  const unexpected = Object.keys(args).filter((key) => !lineFields.includes(key) && key !== "expectedSourceHash")
  if (unexpected.length)
    errors.push(
      "Remove unsupported " +
        unexpected
          .slice(0, 8)
          .map((key) => JSON.stringify(key.slice(0, 80)))
          .join(", "),
    )
  for (const key of ["filePath", "newString", "expectedSourceHash"])
    if (Object.hasOwn(args, key) && typeof args[key] !== "string") errors.push(key + " must be a string")
  for (const key of ["startLine", "endLine"]) {
    const number = args[key]
    if (Object.hasOwn(args, key) && (typeof number !== "number" || !Number.isSafeInteger(number) || number < 1))
      errors.push(key + " must be a positive integer")
  }
  if (typeof args.startLine === "number" && typeof args.endLine === "number" && args.endLine < args.startLine)
    errors.push("endLine must be at least startLine")
  if (errors.length) return errors.join(". ") + ". Choose both inclusive line numbers from the latest read. No edit ran"
}
