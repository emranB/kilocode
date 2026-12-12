import { expect, test } from "bun:test"
import { workerCall } from "@/kilocode/sovereign/checklist"
import { Schema } from "effect"
import type { MessageV2 } from "@/session/message-v2"
import { itemWorkerPlan, PrivateDraftRequest, validateWorkerPlan, workerFile, workerModel, type WorkerPlan } from "@/kilocode/sovereign/worker-scope"

const plan: WorkerPlan = {
  branches: ["api", "ui"].map((name) => ({
    name,
    request: "Implement " + name,
    files: [name + ".js"],
    context: [name + ".test.js"],
  })),
  plans: { api: ["node", "--test", "api.test.js"], ui: ["node", "--test", "ui.test.js"] },
  checks: { gate: ["node", "--test", "api.test.js"], behavior: ["node", "--test", "ui.test.js"] },
}

test("worker scope requires independent writes and read-only verification scripts", () => {
  expect(() => validateWorkerPlan(plan)).not.toThrow()
  for (const files of [["api.js"], ["api.js/child"], ["ui.test.js"], ["../sibling.js"], [".git/config"]]) {
    expect(() =>
      validateWorkerPlan({ ...plan, branches: [plan.branches[0], { ...plan.branches[1], files }] }),
    ).toThrow()
  }
  expect(() => validateWorkerPlan({ ...plan, checks: { ...plan.checks, gate: ["node", "unread.js"] } })).toThrow()
  expect(() => validateWorkerPlan({ ...plan, plans: { ...plan.plans, api: ["sh", "-c", "true"] } })).toThrow()
  for (const name of ["__proto__", "constructor/x", "AGENTS.md", "sovereign.verify.json"])
    expect(() => workerFile(name)).toThrow()
})

test("parent tier is the default and explicit model selections remain within the ceiling", () => {
  const allow = ["low", "mid", "high", "installed-only"]
  const select = (input: Parameters<typeof workerModel>[0]) => workerModel(input, "mid", allow, "high").model
  expect(select({})).toEqual("mid")
  expect(select({ tier: "same" })).toEqual("mid")
  expect(select({ tier: "lower" })).toEqual("low")
  expect(select({ tier: "higher", reason: "integration complexity" })).toEqual("high")
  expect(select({ model: "low" })).toEqual("low")
  for (const input of [{ model: "other" }, { model: "installed-only" }, { model: "low", tier: "higher" as const }])
    expect(() => select(input)).toThrow()
  expect(() => workerModel({ tier: "higher" }, "high", allow, "high")).toThrow()
})

test("the native tool rejects a mixed private page and edit before it can request approval", async () => {
  const saved = process.env.SOVEREIGN_SAVED_DRAFT_MESSAGES
  let mixed = {
    branch: "ui", file: "ui.js", candidate: "a".repeat(64), checkpoint: "b".repeat(64),
    offset: 257, edits: [{ oldString: "old", newString: "new" }],
  }
  if (saved) {
    const history: MessageV2.WithParts[] = await Bun.file(saved).json()
    const call = history.at(-1)?.parts.find(part => part.type === "tool" && part.tool === "background_process")
    if (call?.type !== "tool" || call.state.status !== "error") throw new Error("Expected a rejected private edit")
    expect(call.state.metadata?.parallel?.status).toBe("authorizing")
    expect(call.state.error).toContain("rejected permission")
    mixed = call.state.input.privateDraft
  }
  const { offset, edits, ...target } = mixed
  expect(Number.isSafeInteger(offset)).toBe(true)
  expect(edits.length).toBeGreaterThan(0)
  const decode = Schema.decodeUnknownSync(PrivateDraftRequest)
  expect(() => decode(mixed)).toThrow()
  for (const request of [target, { ...target, offset }, { ...target, edits }]) {
    expect(decode(request)).toEqual(request)
  }
})


test("only reviewed items can run one worker with a writable syntax-check target", () => {
  const item = { title: "Extend the formatter", files: ["format.js"], read: ["rules.md"], check: "node --check format.js" }
  const plan = itemWorkerPlan(item)
  expect(plan.branches).toEqual([{ name: "item", request: item.title, files: item.files, context: item.read }])
  expect(() => validateWorkerPlan(plan)).toThrow()
  expect(workerCall({ action: "verify_parallel", resumeParallel: true })).toBe(true)
  for (const args of [{ action: "start" }, { action: "verify_parallel", plan }, { action: "verify_parallel", workers: [] },
    { action: "verify_parallel", privateDraft: { file: "other.js" } }]) expect(workerCall(args)).toBe(false)
  for (const check of ["node format.js", "node --test format.js", "node --check other.js", "node --check format.js extra"])
    expect(() => itemWorkerPlan({ ...item, check })).toThrow()
  expect(itemWorkerPlan({ ...item, read: ["public.mjs"], check: "node --test public.mjs" }).plans.item)
    .toEqual(["node", "--test", "public.mjs"])
})
