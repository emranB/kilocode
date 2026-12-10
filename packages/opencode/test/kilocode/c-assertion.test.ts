import { expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { spawnSync } from "node:child_process"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { cAssertionTrace, hasCheckedComparisons, regressedComparison, type CComparisonTrace } from "../../src/kilocode/sovereign/c-assertion"

const caller = [
  "#include <assert.h>",
  "static int total; typedef enum { zero, two=2, four=4, five=5 } count;",
  "static count add(int value) { return total += value; }",
  "int main(void) {",
  "    for (unsigned i=0; i<100; ++i) {",
  "        assert(add(0) == 0);",
  "    }",
  "    assert(add(2) == 2);",
  "    assert(add(3) == 4);",
  "    return 0;",
  "}",
].join("\n")

test.skipIf(process.platform !== "linux")("replays integer comparisons from the pinned C caller", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "c-comparison-"))
  const command = "node check.cjs"
  const files = {
    "sovereign.verify.json": JSON.stringify({ success: { test: command } }),
    "check.cjs": [
      "const { spawnSync } = require('child_process')",
      "const cc = spawnSync('cc', ['-std=c11','-Wall','-Wextra','-Werror','counter.c','-o','counter'], {stdio:'inherit'})",
      "if (cc.status) process.exit(cc.status)",
      "const job = spawnSync('./counter', [], {stdio:'inherit'})",
      "process.exit(job.status === null ? 1 : job.status)",
    ].join("\n"),
    "counter.c": caller,
  }
  try {
    const pins: Record<string, string> = {}
    for (const [name, content] of Object.entries(files)) {
      await writeFile(path.join(root, name), content)
      pins[name] = createHash("sha256").update(content).digest("hex")
    }
    const check = () => {
      const result = spawnSync("node", ["check.cjs"], { cwd: root, encoding: "utf8" })
      return { exit: result.status, output: result.stderr + result.stdout }
    }
    const original = check()
    expect(original.exit).toBe(1)
    const replay = async () => check()
    const trace = await cAssertionTrace(root, root, command, original, pins, replay)
    expect(trace?.text).toContain("counter.c:8 add(2) == 2 returned 2, expected 2")
    expect(trace?.text).toContain("counter.c:9 add(3) == 4 returned 5, expected 4")
    expect(trace?.text.split("\n")).toHaveLength(9)
    expect(trace?.comparisons).toBeUndefined()
    expect(await readFile(path.join(root, "counter.c"), "utf8")).toBe(caller)
    const unused = async () => { throw Error("unexpected replay") }
    expect(await cAssertionTrace(root, root, "node other.cjs", original, pins, unused)).toBeUndefined()
    for (const name of Object.keys(files)) {
      expect(await cAssertionTrace(root, root, command, original, { ...pins, [name]: "bad" }, unused)).toBeUndefined()
    }
    const outside = { ...original, output: original.output.replace("counter.c:", "../counter.c:") }
    expect(await cAssertionTrace(root, root, command, outside, pins, unused)).toBeUndefined()
    const drift = { ...original, output: original.output.replace("add(3)", "add(99)") }
    expect(await cAssertionTrace(root, root, command, drift, pins, unused)).toBeUndefined()
    expect(await cAssertionTrace(root, root, command, { ...original, exit: 0 }, pins, unused)).toBeUndefined()
    expect(await cAssertionTrace(root, root, command, original, pins, async () => ({ exit: 0, output: "" }))).toBeUndefined()
    expect(await readFile(path.join(root, "counter.c"), "utf8")).toBe(caller)
    for (const visits of [1, 2]) {
      const short = caller.replace("i<100", "i<" + visits)
      await writeFile(path.join(root, "counter.c"), short)
      const sourceHash = createHash("sha256").update(short).digest("hex")
      const observed = await cAssertionTrace(root, root, command, check(), { ...pins, "counter.c": sourceHash }, replay)
      if (visits === 2) {
        expect(observed?.comparisons).toBeUndefined()
      } else {
        expect(observed?.comparisons).toMatchObject({
          command, file: "counter.c", sourceHash, firstLine: 6,
          steps: [
            { line: 6, passed: true },
            { line: 8, actual: "2", expected: "2", passed: true },
            { line: 9, actual: "5", expected: "4", passed: false },
          ],
        })
      }
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("a checked C comparison regresses only on a shared executed prefix", () => {
  const step = (line: number, actual: string, expected: string) => ({ line, actual, expected, passed: actual === expected })
  const header = { command: "node check.cjs", file: "counter.c", sourceHash: "pinned", firstLine: 30 }
  const prior: CComparisonTrace = { ...header, steps: [step(32, "2", "2"), step(33, "4", "4"), step(35, "4", "6")] }
  const next: CComparisonTrace = { ...header, steps: [step(32, "2", "2"), step(33, "3", "4")] }
  expect(regressedComparison(prior, next)).toContain("counter.c:33 previously returned 4, expected 4")
  expect(regressedComparison(next, prior)).toBeUndefined()
  expect(regressedComparison(next, next)).toBeUndefined()
  for (const changed of [
    { sourceHash: "changed" }, { command: "node other.cjs" }, { file: "other.c" }, { firstLine: 31 },
    { steps: [step(31, "2", "2"), next.steps[1]] }, { steps: [next.steps[0], step(33, "3", "5")] },
    { steps: [step(32, "3", "3"), next.steps[1]] },
  ]) expect(regressedComparison(prior, { ...next, ...changed })).toBeUndefined()
})

test("a full-file retry pairs partial progress with the exact implementation read", () => {
  const source = "int total(int value) {\n    return value * 2;\n}\n"
  const hash = createHash("sha256").update(source).digest("hex")
  const trace: CComparisonTrace = {
    command: "node check.cjs", file: "caller.c", sourceHash: "pinned", firstLine: 8,
    steps: [
      { line: 9, actual: "4", expected: "4", passed: true },
      { line: 10, actual: "6", expected: "7", passed: false },
    ],
  }
  const checkpoint = { tree: "checked", source, cComparisons: trace }
  const pins = { "caller.c": "pinned" }
  expect(hasCheckedComparisons(checkpoint, "checked", trace.command, pins, hash)).toBe(true)
  expect(hasCheckedComparisons(checkpoint, "changed", trace.command, pins, hash)).toBe(false)
  expect(hasCheckedComparisons(checkpoint, "checked", "node other.cjs", pins, hash)).toBe(false)
  expect(hasCheckedComparisons(checkpoint, "checked", trace.command, {}, hash)).toBe(false)
  expect(hasCheckedComparisons(checkpoint, "checked", trace.command, pins, undefined)).toBe(false)
  expect(hasCheckedComparisons(checkpoint, "checked", trace.command, pins, "stale")).toBe(false)
  for (const steps of [[], [trace.steps[0]], [trace.steps[1]]]) {
    expect(hasCheckedComparisons({ ...checkpoint, cComparisons: { ...trace, steps } }, "checked", trace.command, pins, hash)).toBe(false)
  }
})
