import { readFileSync } from "node:fs"
import { modelSuite } from "@opencode-ai/core/util/sovereign-routing"

export function readModelRouting(path = process.env.SOVEREIGN_AUTO_SWITCH_FILE) {
  if (!path) return
  try {
    const value: unknown = JSON.parse(readFileSync(path, "utf8"))
    return typeof value === "object" && value !== null ? modelSuite(value) : value === true
  } catch {
    return false
  }
}

export function thinkModeEnabled() {
  const routing = readModelRouting()
  return typeof routing === "object" && routing.thinkMode
}
