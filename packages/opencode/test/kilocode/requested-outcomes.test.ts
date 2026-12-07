import path from "node:path"
import { expect, test } from "bun:test"
import type { MessageV2 } from "@/session/message-v2"
import { outcomeFindings, outcomeSearch, requestedOutcomes, tacticForOutcome } from "@/kilocode/session/requested-outcomes"

const cwd = process.cwd()
const task = 'Create a panel named Glacier Desk and install dependencies. Make the panel say Ready for pickup.'
const read = (filePath: string, output: string) => ({ id: "read", type: "tool", tool: "read",
  state: { status: "completed", input: { filePath }, output, metadata: {} } }) as unknown as MessageV2.ToolPart

test("explicit wording and named properties keep independent evidence", () => {
  const criteria = requestedOutcomes(task)
  expect(criteria).toEqual([{ kind: "field", field: "name", value: "Glacier Desk" }, { kind: "display", field: "text", value: "Ready for pickup" }])
  const manifest = read("manifest.json", '{"description":"Glacier Desk", "metadata":{"name":"Glacier Desk"}}')
  const source = read("panel.xml", "<name>Glacier Desk</name>\n<label>Ready for pickup.</label>")
  expect(outcomeFindings(criteria, [manifest], cwd).map(row => row.passed)).toEqual([false, false])
  const rows = outcomeFindings(criteria, [manifest, source], cwd)
  expect(rows.map(row => row.passed)).toEqual([true, false])
  expect(rows[1].observed?.value).toBe("Ready for pickup.")
  expect(tacticForOutcome(path.join(cwd, "panel.xml"), "<label>Ready for pickup.</label>", rows, cwd)).toBe(true)
  expect(tacticForOutcome(path.join(cwd, "panel.xml"), "<label>Unrelated</label>", rows, cwd)).toBe(false)
  const conflicting = outcomeFindings(criteria, [read("unrelated.json", '{"name":"Other"}'), source], cwd)
  expect(conflicting[0].passed).toBe(false)
  expect(conflicting[0].conflict?.value).toBe("Other")
  expect(tacticForOutcome(path.join(cwd, "manifest.json"), "<label>Ready for pickup.</label>", rows, cwd)).toBe(false)
  expect(outcomeFindings(criteria, [manifest, source, read("panel.xml", "<label>Ready for pickup</label>")], cwd).every(row => row.passed)).toBe(true)
})

test("ordinary prose is not a literal and quoted terminal punctuation is preserved", () => {
  expect(requestedOutcomes("Investigate intermittent timeouts. Keep the existing interfaces and show all active records.")).toEqual([])
  expect(requestedOutcomes('Make the lamp say "All clear."').at(0)?.value).toBe("All clear.")
  for (const incidental of ["Diagnose an existing service called North Wind.", "Create a report using a library named Blue Sea.",
    "Do not create a widget named Red Button.", "Make recovery reliable when the status reads Failed."])
    expect(requestedOutcomes(incidental)).toEqual([])
  const display = requestedOutcomes('Make the lamp say "All clear."')
  expect(outcomeFindings(display, [read("index.xml", "<label>All clear</label>")], cwd)[0].passed).toBe(false)
  expect(outcomeFindings(display, [read("index.xml", "<label>All clear.</label>")], cwd)[0].passed).toBe(true)
  expect(new RegExp(outcomeSearch(outcomeFindings(display, [], cwd)[0])).test("All clearX")).toBe(false)
  expect(requestedOutcomes('Keep the mode set to "idle".')).toEqual([{kind:"field",field:"mode",value:"idle"}])
  expect(requestedOutcomes('Keep the display label North Harbor.')).toEqual([{kind:"field",field:"label",value:"North Harbor"}])
})

test("nested artwork metadata and documentation examples do not prove the containing project property", () => {
  const project = requestedOutcomes("Create a workspace named North Harbor.")
  const icon = read("assets/marker.svg", "<svg><name>North Harbor</name></svg>")
  const guide = read("docs/start.md", 'name = "North Harbor"')
  const metadata = read("workspace.xml", "<name>Default workspace</name>")
  const result = outcomeFindings(project, [metadata, icon, guide], cwd)[0]
  expect(result.passed).toBe(false)
  expect(result.observed?.file).toBe("workspace.xml")
  const artwork = requestedOutcomes("Create a vector icon named North Harbor.")
  expect(outcomeFindings(artwork, [icon], cwd)[0].passed).toBe(true)
})

test.skipIf(!process.env.SOVEREIGN_OUTCOME_REPLAY)("replays both native turns, including the final manifest read and rendered punctuation", async () => {
  for (const num of [3,4]) {
    const record = await Bun.file(path.join(process.env.SOVEREIGN_OUTCOME_REPLAY!, "turn-" + num + ".json")).json()
    const root = record.messages.find((message: MessageV2.WithParts) => message.info.role === "assistant").info.path.cwd
    const tools = record.messages.flatMap((message: MessageV2.WithParts) => message.parts.filter(p => p.type === "tool"))
    const findings = outcomeFindings(requestedOutcomes(record.prompt), tools, root)
    expect(findings.filter(row => !row.passed)).toHaveLength(1)
    if (num === 3) {
      expect(findings.length).toBe(1)
      expect(findings[0].kind).toBe("field")
    } else {
      expect(findings.length).toBe(2)
      const miss = findings.find(row => !row.passed)!
      expect(miss.kind).toBe("display")
      expect(miss.observed?.value).toBe(miss.value + ".")
    }
  }
})
