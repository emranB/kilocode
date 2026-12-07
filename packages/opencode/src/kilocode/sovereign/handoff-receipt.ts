import { mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { ToolID } from "@/tool/schema"
import { TRUNCATION_DIR } from "@/tool/truncation-dir"

export async function writeHandoffReceipt(data: unknown) {
  await mkdir(TRUNCATION_DIR, { recursive: true, mode: 0o700 })
  const receipt = join(TRUNCATION_DIR, ToolID.ascending())
  await writeFile(receipt, JSON.stringify(data), { flag: "wx", mode: 0o600 })
  return receipt
}
