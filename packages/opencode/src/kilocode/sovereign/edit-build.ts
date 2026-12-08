import path from "node:path"
import type { MessageV2 } from "@/session/message-v2"
import { mutationFiles } from "./verification-progress"

function buildDirectory(command: unknown) {
  if (typeof command !== "string") return
  const match = /^npm (?:--prefix ([\w./-]+) )?run build$/.exec(command)
  const dir = match?.[1] ?? "."
  if (!match || path.isAbsolute(dir) || dir.split("/").includes("..")) return
  return dir
}

export function registeredBuild(manifest: string) {
  const data = JSON.parse(manifest)
  const workdir = buildDirectory((data?.success?.success ?? data?.success)?.build)
  return workdir ? { command: "npm run build", workdir, checkOnly: true } : undefined
}

// Schedule a declared package build once for each group of source changes
// inside its project. Permission checks and command execution use native bash.
export function pendingBuild(build: { command: string; workdir: string }, root: string, parts: MessageV2.ToolPart[]) {
  const project = path.resolve(root, build.workdir)
  let needed = false
  for (const part of parts) {
    for (const file of mutationFiles([part])) {
      const relative = path.relative(project, path.resolve(root, file))
      if (relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative)) needed = true
    }
    if (part.tool !== "bash" || !["completed", "error"].includes(part.state.status)) continue
    const { command, workdir } = part.state.input
    const prefix = buildDirectory(command)
    if (prefix && path.resolve(root, typeof workdir === "string" ? workdir : ".", prefix) === project) needed = false
  }
  return needed
}
