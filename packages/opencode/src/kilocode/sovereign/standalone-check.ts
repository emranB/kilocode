import path from "node:path"
import { tokenizer } from "acorn"
import type { MessageV2 } from "@/session/message-v2"
import { committedParentFile, pendingWriteChecks } from "./edit-build"
import { captureFile } from "./worker-checkpoint"
import { workerCheck } from "./worker-scope"

// Recognize literal file reads from the command cwd and relative module loads
// from the driver. Computed paths do not establish which edit a check covers.
function directInputs(source: string, driver: string) {
  const files = new Set<string>()
  let previous = "", before = ""
  let argument: string | undefined
  for (const token of tokenizer(source, { ecmaVersion: "latest" })) {
    const kind = token.type.label
    if (argument !== undefined && (kind === ")" || kind === ",")) files.add(argument)
    argument = undefined
    if (kind === "string") {
      const file = source.slice(token.start + 1, token.end - 1)
      if (previous === "(" && ["readFile", "readFileSync"].includes(before)) argument = path.posix.normalize(file)
      else if (file.startsWith("./") || file.startsWith("../")) {
        const module = path.posix.join(path.posix.dirname(driver), file)
        if (previous === "from" || previous === "import") files.add(module)
        else if (previous === "(" && (before === "require" || before === "import")) argument = module
      }
    }
    before = previous
    previous = kind === "name" ? source.slice(token.start, token.end) : kind
  }
  return files
}

export async function standaloneCheck(root: string, parts: MessageV2.ToolPart[], pins: Record<string, string>,
  readable: (absolute: string) => boolean, explicitlyRequested = false) {
  const writes = parts.flatMap(part => committedParentFile(root, part) ?? [])
  if (!writes.length) return
  const pinned = async (file: string) => {
    if (!pins[file] || !readable(path.join(root, file))) return
    const entry = await captureFile(root, file, false)
    if (entry.file?.sha === pins[file]) return entry.content
  }
  try {
    const text = await pinned("sovereign.verify.json")
    if (!text) return
    const manifest = JSON.parse(text)
    const command = (manifest.success?.success ?? manifest.success)?.test
    if (manifest.parallel || typeof command !== "string") return
    const args = command.split(/ +/)
    const driver = workerCheck(args)
    if (args[1] === "--check") return
    const source = await pinned(driver)
    if (!source) return
    const inputs = explicitlyRequested ? undefined : directInputs(source, driver)
    const covers = (file: string) => !inputs || inputs.has(file)
    if (!writes.some(covers)) return
    const pending = pendingWriteChecks(parts, root, file => covers(file) ? command : undefined)
    return { command, pending: pending.includes(command) }
  } catch {
    // A missing or invalid declaration or driver cannot select a shell action.
  }
}
