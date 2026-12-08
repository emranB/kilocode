import { expect, test } from "bun:test"
import path from "node:path"
import type { MessageV2 } from "@/session/message-v2"
import {
  checkedRepair,
  delegatesRepair,
  latestCheckedRepair,
  repairDirection,
  requestsRepair,
} from "@/kilocode/session/checked-repair"
import { exactReplacementPresent } from "@/kilocode/session/exact-replacement"

const root = path.resolve("example")
const file = "worker.mjs"
const command = "node --test"
const failure = "ReferenceError: item is not defined"
const site = { file, line: 4, text: "const current = item" }
const binding = { name: "item", file, line: 12, text: "function save({item}) {", containsFailure: false }
const hash = "e".repeat(64)
const metadata = {
  checkedSource: { root, command, files: { [file]: hash }, exit: 1 },
  exit: 1,
  contract: { failure, sites: [site], runtime: [{ site, failure, context: { parameterBindings: [binding] } }] },
}
const observed = checkedRepair(root, command, [file], metadata)!
const receipt = (tool: string, input: object, extra: object = {}) =>
  ({
    info: { role: "assistant", parentID: "user" },
    parts: [{ type: "tool", tool, state: { status: "completed", input, output: "", metadata: {}, ...extra } }],
  }) as unknown as MessageV2.WithParts
const check = receipt("bash", { command }, { metadata })
const regular = {
  questions: [
    {
      header: "Next step",
      question: "What specific change should I make to proceed?",
      options: [{ label: "Fix parameter usage", description: "Repair worker.mjs" }, { label: "Implement missing API" }],
    },
  ],
}
const next = (...ms: MessageV2.WithParts[]) => latestCheckedRepair([check, ...ms], "user", root, new Set([command]))

test("only the registered checked implementation and matching runtime context reach a repair", () => {
  expect(repairDirection(observed)).toContain("outside this function")
  expect(repairDirection(observed)).toContain(site.text)
  expect(checkedRepair(root, command, [], metadata)).toBeUndefined()
  expect(checkedRepair(root, "node elsewhere", [file], metadata)).toBeUndefined()
  expect(
    checkedRepair(root, command, [file], { ...metadata, checkedSource: { ...metadata.checkedSource, exit: 0 } }),
  ).toBeUndefined()
  expect(next()?.needsInspection).toBe(false)
  expect(
    next(receipt("edit", { filePath: file }, { status: "error", error: exactReplacementPresent }))?.needsInspection,
  ).toBe(true)
  expect(next(receipt("question", regular, { status: "error", error: "invalid input" }))?.needsInspection).toBe(true)
  expect(
    next(
      receipt(
        "read",
        { filePath: file },
        { metadata: { display: { path: path.join(root, file), sourceHash: "0".repeat(64) } } },
      ),
    ),
  ).toBeUndefined()
  expect(next(receipt("edit", { filePath: file }, { metadata: { diff: "changed" } }))).toBeUndefined()
  expect(next(receipt("bash", { command }, { metadata: { exit: 0 } }))).toBeUndefined()
  expect(
    next(receipt("edit", { filePath: file }, { status: "error", error: "The user rejected permission" })),
  ).toBeUndefined()
  expect(next(receipt("question", regular, { metadata: { dismissed: true } }))).toBeUndefined()
  expect(latestCheckedRepair([check], "other", root, new Set([command]))).toBeUndefined()
})

test("a technical handoff and an empty question cannot substitute for repair, while material choices can", () => {
  expect(delegatesRepair(regular, observed)).toBe(true)
  expect(delegatesRepair({ questions: [] }, observed)).toBe(true)
  expect(delegatesRepair({}, observed)).toBe(true)
  expect(delegatesRepair({ questions: [{}] }, observed)).toBe(true)
  expect(
    delegatesRepair(
      { questions: [{ question: "May I apply the fix to worker.mjs?", options: [{ label: "Yes" }, { label: "No" }] }] },
      observed,
    ),
  ).toBe(true)
  expect(
    delegatesRepair(
      {
        questions: [
          { question: "May I remove compatibility to fix worker.mjs?", options: [{ label: "Yes" }, { label: "No" }] },
        ],
      },
      observed,
    ),
  ).toBe(false)
  expect(
    delegatesRepair(
      {
        questions: [{ header: "Required action to resolve worker.mjs error", options: [{ label: "Fix worker.mjs" }] }],
      },
      observed,
    ),
  ).toBe(true)
  expect(
    delegatesRepair(
      {
        questions: [
          { question: "Which timezone should worker.mjs use?", options: [{ label: "UTC" }, { label: "Local time" }] },
        ],
      },
      observed,
    ),
  ).toBe(false)
  expect(
    delegatesRepair(
      {
        questions: [
          {
            question: "Should I change the public API?",
            options: [{ label: "Keep compatibility" }, { label: "Change worker.mjs" }],
          },
        ],
      },
      observed,
    ),
  ).toBe(false)
  expect(
    delegatesRepair(
      {
        ...regular,
        questions: [
          ...regular.questions,
          { question: "Which destination?", options: [{ label: "A" }, { label: "B" }] },
        ],
      },
      observed,
    ),
  ).toBe(false)
  expect(requestsRepair("Implement the task and run the checks.")).toBe(true)
  expect(requestsRepair("Fix the defect, but ask me to select a repair.")).toBe(false)
  expect(requestsRepair("Inspect the failing project and explain.")).toBe(false)
})
