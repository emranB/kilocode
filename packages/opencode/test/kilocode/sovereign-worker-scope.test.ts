import { expect, test } from "bun:test"
import { validateWorkerPlan, workerFile, workerModel, type WorkerPlan } from "@/kilocode/sovereign/worker-scope"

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
