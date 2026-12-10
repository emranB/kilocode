import { expect, test } from "bun:test"
import type { MessageV2 } from "@/session/message-v2"
import { parentBaseline, pendingParentChecks } from "@/kilocode/sovereign/edit-build"
import type { WorkerPlan } from "@/kilocode/sovereign/worker-scope"

test("a committed parent repair offers its declared branch check once through the ordinary shell", () => {
  const root = "/project"
  const check = "node --test colors.test.mjs"
  const plan = {
    branches: [{ name: "colors", files: ["mix.mjs"], request: "Mix colors", context: ["colors.test.mjs"] }],
    plans: { colors: check.split(" ") }, checks: { gate: [], behavior: [] },
  } satisfies WorkerPlan
  const published = new Set([check, "node preview.mjs"])
  const part = (tool: string, input: object, metadata: object, start: number, status = "completed", error = "") =>
    ({ type: "tool", tool, state: { status, input, metadata, error, time: { start, end: start + 1 } } }) as MessageV2.ToolPart
  const edit = (n: number, from: string, to: string) => part("edit", { filePath: "mix.mjs" }, {
    filepath: root + "/mix.mjs", committedWrite: { before: from.repeat(64), after: to.repeat(64) },
  }, n)
  const run = (n: number, extra = {}) => part("bash", { command: check, ...extra }, { exit: 1 }, n)
  const first = edit(2, "a", "b"), second = edit(6, "b", "c")
  const select = (...parts: MessageV2.ToolPart[]) => pendingParentChecks(parts, root, plan, published)
  expect(parentBaseline([first], root, plan, published)).toBeUndefined()
  expect(select(run(0), first)).toEqual([check])
  expect(select(first, run(4))).toEqual([])
  expect(select(first, run(4), second)).toEqual([check])
  expect(select(second, run(8), part("read", {}, {}, 10), part("edit", {}, {}, 12, "error"))).toEqual([])
  expect(select(second, run(5))).toEqual([check])
  expect(select(second, run(8, { candidateCheck: "private" }), run(10, { workdir: "child" }))).toEqual([check])
  expect(select(second, part("bash", { command: "sequence" }, { checks: [{ command: check, exit: 0 }] }, 9))).toEqual([])
  expect(select(edit(2, "a", "a"), part("edit", {}, {}, 4, "error"))).toEqual([])
  expect(select(part("bash", { command: check }, { permissionDecision: "rule-denied" }, 0, "error"), first)).toEqual([])
  expect(select(first, part("bash", { command: check }, {}, 5, "error", "User rejected"))).toEqual([])
  expect(select(first, part("question", {}, { dismissed: true }, 5))).toEqual([])
  expect(pendingParentChecks([first], root, plan, new Set(["node preview.mjs"]))).toEqual([])
})
