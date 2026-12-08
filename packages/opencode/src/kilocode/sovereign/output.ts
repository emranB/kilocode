import { createHash } from "node:crypto"
import { mkdir, open } from "node:fs/promises"
import path from "node:path"
import { ToolID } from "@/tool/schema"
import { TRUNCATION_DIR } from "@/tool/truncation-dir"

const suffix = (session: string) => "-" + createHash("sha256").update(session).digest("hex")

export function outputRoot(session: string, file: string) {
  const name = path.basename(file)
  if (
    file === path.join(TRUNCATION_DIR, name) &&
    /^tool_[A-Za-z0-9]{26}-[a-f0-9]{64}$/.test(name) &&
    name.endsWith(suffix(session))
  )
    return TRUNCATION_DIR
}

export function outputPath(session: string) {
  return path.join(TRUNCATION_DIR, ToolID.ascending() + suffix(session))
}

export async function createOutput(session: string) {
  await mkdir(TRUNCATION_DIR, { recursive: true, mode: 0o700 })
  const file = outputPath(session)
  return { file, handle: await open(file, "wx+", 0o600) }
}
