import { expect, test } from "bun:test"
import path from "node:path"
import { artifactReview, requestsCommandsOnly } from "@/kilocode/session/artifact-review"
import type { MessageV2 } from "@/session/message-v2"

const cwd = process.cwd()
const files = ["docs/guide.md", "module/config.yaml"]
const probe = artifactReview(files, cwd)!
function part(tool: string, input: object, options: { status?: string; output?: string; metadata?: object } = {}) {
  return { id: "receipt", type: "tool", tool, state: { status: "completed", input, output: "", metadata: {}, ...options } } as MessageV2.ToolPart
}

test("requires a successful observation of a resulting file", () => {
  expect(artifactReview(["../elsewhere", "/outside"], cwd)).toBeUndefined()
  for (const evidence of [
    part("bash", { command: "setup" }), part("read", { filePath: "docs" }),
    part("read", { filePath: "README.md" }), part("read", { filePath: files[0] }, { status: "error" }),
    part("grep", {}, { metadata: { matches: 0 }, output: "No files found" }),
    part("write", { filePath: files[0] }, { metadata: { unchanged: true } }),
  ]) expect(probe.observed([evidence])).toBeUndefined()
  for (const evidence of [
    part("read", { filePath: path.resolve(cwd, files[0]) }),
    part("grep", {}, { metadata: { matches: 1 }, output: path.resolve(cwd, files[1]) + ":\n  Line 1: mode = default" }),
    part("edit", { filePath: files[1] }), part("apply_patch", {}, { metadata: { files: [{ type: "update", filePath: files[1] }] } }),
  ]) expect(probe.observed([evidence])).toBe(evidence)
})

test("accepts a command-only request from its recorded operations", () => {
  const commands = ["node initialize.cjs", "node check.cjs"]
  expect(requestsCommandsOnly("Please run node initialize.cjs and then node check.cjs.", commands)).toBe(true)
  expect(requestsCommandsOnly("Run node initialize.cjs and set the published label.", commands)).toBe(false)
  expect(requestsCommandsOnly("Create the requested project.", commands)).toBe(false)
})
