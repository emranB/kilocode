import { expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { spawnSync } from "node:child_process"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { cAssertionTrace } from "../../src/kilocode/sovereign/c-assertion"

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
    expect(trace).toContain("counter.c:8 add(2) == 2 returned 2, expected 2")
    expect(trace).toContain("counter.c:9 add(3) == 4 returned 5, expected 4")
    expect(trace?.split("\n")).toHaveLength(9)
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
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
