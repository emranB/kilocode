import { expect, test } from "bun:test"
import { retryEvidence } from "@/kilocode/sovereign/recovery"
import { checkFault } from "@/kilocode/sovereign/check-context"
import { readBoundaryHint } from "@/kilocode/sovereign/verification-progress"
import type { MessageV2 } from "@/session/message-v2"

const root = process.cwd()
const read = (content: string) => ({id: "read", tool: "read", state: {status: "completed", time: {start: 1, end: 2}, input: {filePath: "module.js"},
  output: "<type>file</type>\n<content>\n" + content + "\n</content>\n(End of file)"}}) as unknown as MessageV2.ToolPart
const edit = {id:"edit",tool:"edit",state:{status:"completed",input:{filePath:"module.js"},metadata:{filediff:{patch:"@@ -1 +1,2 @@\n export {};\n+</content>"}}}} as unknown as MessageV2.ToolPart
const fault = {file:"module.js",line:2,parser:{source:"</content>"}}

test("read boundary advice needs both a parser diagnostic and a newly added same-file boundary", () => {
  expect(readBoundaryHint(fault,[read("1: export {};"),edit],root)).toContain("unnumbered native read delimiter")
  expect(readBoundaryHint(undefined,[read("1: export {};"),edit],root)).toBeUndefined()
  expect(readBoundaryHint(fault,[read("1: </content>"),edit],root)).toBeUndefined()
  expect(readBoundaryHint({...fault,file:"other.js"},[read("1: export {};"),edit],root)).toBeUndefined()
  expect(readBoundaryHint({...fault,line:1},[read("1: export {};"),edit],root)).toBeUndefined()
})

test.skipIf(!process.env.SOVEREIGN_READ_BOUNDARY_REPLAY)("retains the real implementation parser origin and links the original read and edit", async () => {
  const source = await Bun.file(process.env.SOVEREIGN_READ_BOUNDARY_REPLAY!).json()
  const fault = checkFault("build",source.output,source.root,source.candidate)
  expect(fault?.parser?.source).toBe("</content>")
  expect(readBoundaryHint(fault,source.parts,source.root)).toContain(fault!.file + ":" + fault!.line)
})

test("an unlocated failure arms the read detector at its tested checkpoint, including late verification receipts", () => {
  const evidence = retryEvidence()
  const failed = {name: "combined checks", passed: false, output: "A dependency did not start"}
  const tool = {type: "tool", tool: "background_process", id: "verified", state: {status: "completed", time: {start: 1, end: 2},
    input: {action: "verify_project"}, metadata: {checks: [failed], testedSnapshot: "tested"}, output: failed.output}}
  const input = (id: string, lines: string) => ({...read(lines), type: "tool", id, state: {...read(lines).state, metadata: {}}})
  const step = (parts: unknown[]) => ({info: {}, parts}) as MessageV2.WithParts
  evidence.observe(step([tool]), root, undefined)
  expect(evidence.testedFailure("tested")).toBe(true)
  expect(evidence.testedFailure("new")).toBe(false)
  const end = {type: "step-finish", snapshot: "tested"}
  evidence.observe(step([input("r1","1: first"), end]), root, undefined)
  expect(evidence.fullyRepeatedRead("module.js", "tested")).toBe(false)
  evidence.observe(step([input("r2","2: second"), end]), root, undefined)
  expect(evidence.fullyRepeatedRead("module.js", "tested")).toBe(false)
  evidence.observe(step([input("r3","1: first"), end]), root, undefined)
  expect(evidence.fullyRepeatedRead("module.js", "tested")).toBe(true)
  evidence.checks("tested", undefined, [{...failed, name: "unrelated", passed: true}], [], root)
  expect(evidence.testedFailure("tested")).toBe(true)
  evidence.checks("tested", undefined, [{...failed, passed: true}], [], root)
  expect(evidence.testedFailure("tested")).toBe(false)
})

test.skipIf(!process.env.SOVEREIGN_WORKER_WINDOW_CASE)("the saved retained-plan failure and full-file repeats share their real tested checkpoint", async () => {
  const messages = await Bun.file(process.env.SOVEREIGN_WORKER_WINDOW_CASE + "/messages.json").json() as MessageV2.WithParts[]
  const receipts = messages.flatMap(message => message.parts).filter(part => part.type === "tool" && part.tool === "background_process" &&
    part.state.status === "completed" && part.state.metadata?.parallel?.retained?.length && part.state.metadata?.testedSnapshot)
  const check = receipts.at(-1)
  if (check?.type !== "tool" || check.state.status !== "completed") throw new Error("Missing retained-plan verifier receipt")
  const candidate = check.state.metadata.testedSnapshot
  const evidence = retryEvidence()
  const readRoot = process.env.SOVEREIGN_WORKER_WINDOW_CASE + "/workspace"
  const located = messages.findIndex(message => message.parts.includes(check))
  for (const message of messages.slice(0, located + 1)) evidence.observe(message, readRoot, undefined)
  expect(evidence.testedFailure(candidate)).toBe(true)
  const repeats = new Set<string>()
  for (const message of messages.slice(located + 1)) {
    evidence.observe(message, readRoot, undefined)
    for (const part of message.parts) {
      const file = part.type === "tool" && part.tool === "read" && part.state.input.filePath
      if (typeof file === "string" && evidence.fullyRepeatedRead(file, candidate)) repeats.add(file)
    }
  }
  expect(repeats.size).toBeGreaterThan(0)
})
