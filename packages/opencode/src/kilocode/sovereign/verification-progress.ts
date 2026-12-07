import path from "node:path"
import type { MessageV2 } from "@/session/message-v2"
import { mutationTools, unchangedPath } from "@/kilocode/session/unchanged-mutations"

export function affectedBuild(command: string, paths: string[], root: string) {
  if (!paths.length) return false
  const args = command.trim().split(/\s+/)
  // Scope only literal, single-file syntax checks. An opaque project build may
  // depend on any input, so conservatively run its declared command as a whole.
  const checkFile = (args[0] === "node" && ["--check", "-c"].includes(args[1])) ||
    (args[0] === "ruby" && args[1] === "-c") || (["bash", "sh"].includes(args[0]) && args[1] === "-n")
  if (args.length === 3 && checkFile && /^[\w./-]+$/.test(args[2])) {
    return paths.some(file => path.resolve(root, file) === path.resolve(root, args[2]))
  }
  const prefix = args.indexOf("--prefix")
  if (prefix >= 0 && args[0] === "npm" && /^[\w./-]+$/.test(args[prefix + 1] ?? "")) {
    const project = path.resolve(root, args[prefix + 1])
    return paths.some(file => {
      const relative = path.relative(project, path.resolve(root, file))
      return relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative)
    })
  }
  return true
}

export function mutationFiles(parts: MessageV2.WithParts["parts"]) {
  return parts.flatMap(part => {
    if (part.type !== "tool" || part.state.status !== "completed" || !mutationTools.has(part.tool) || unchangedPath(part)) return []
    if (typeof part.state.input.filePath === "string") return [part.state.input.filePath]
    const files = part.state.metadata.files
    return Array.isArray(files) ? files.flatMap(file => typeof file?.filePath === "string" ? [file.filePath] : []) : []
  })
}

// Record source as emitted in the tool's unified diff. Keep the session receipt
// ID for the full hunk when the diagnostic needs only the nearby changed lines.
export function changedHunk(diff: unknown, line: number | undefined) {
  if (typeof diff !== "string") return
  let current = 0
  const changes: {line: number; text: string}[] = []
  for (const row of diff.split("\n")) {
    const header = row.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/)
    if (header) current = Number(header[1])
    else if (current && row.startsWith("+")) changes.push({line: current++, text: row.slice(1)})
    else if (current && row.startsWith(" ")) current++
  }
  return changes.sort((a, b) => line === undefined ? a.line-b.line : Math.abs(a.line-line)-Math.abs(b.line-line))
    .slice(0, 4).sort((a,b) => a.line-b.line)
    .map(row => row.line + ": " + (row.text.length <= 280 ? row.text : row.text.slice(0,280) + " [line preview]")).join("\n")
}

// Only annotate the existing parser failure when a native edit introduced the exact
// caret line and the same-file read exposed it as unnumbered presentation markup.
export function readBoundaryHint(fault: {file: string; line: number; parser?: {source: string}} | undefined,
  parts: MessageV2.ToolPart[], cwd: string) {
  if (!fault?.parser) return
  const marker = fault.parser.source.trim()
  if (marker !== "<content>" && marker !== "</content>") return
  const file = path.resolve(cwd, fault.file)
  const ownsFile = (part: MessageV2.ToolPart) => typeof part.state.input.filePath === "string" &&
    path.resolve(cwd, part.state.input.filePath) === file
  const index = parts.findLastIndex(part => ["edit", "write"].includes(part.tool) && part.state.status === "completed" && ownsFile(part))
  const edit = parts[index]
  if (!edit || edit.state.status !== "completed") return
  const nearby = changedHunk(edit.state.metadata?.filediff?.patch, fault.line)
  if (!nearby?.split("\n").includes(fault.line + ": " + fault.parser.source)) return
  const read = parts.slice(0, index).findLast(part => part.tool === "read" && part.state.status === "completed" && ownsFile(part))
  if (!read || read.state.status !== "completed") return
  const rows = read.state.output.split(/\r?\n/)
  if (!rows.includes("<type>file</type>") || !rows.includes(marker) ||
      rows.some(row => /^\d+:\s/.test(row) && row.replace(/^\d+:\s?/, "").trim() === marker)) return
  return "The parser points to " + fault.file + ":" + fault.line + ". The edit [" + edit.id +
    "] added a line identical to the unnumbered native read delimiter " + JSON.stringify(marker) +
    " in [" + read.id + "]. Compare the numbered source lines and correct the implementation before rerunning the check."
}
