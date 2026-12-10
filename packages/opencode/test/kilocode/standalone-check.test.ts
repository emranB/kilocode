import { expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import type { MessageV2 } from "@/session/message-v2"
import { standaloneCheck } from "@/kilocode/sovereign/standalone-check"
import { permitsPublicTest } from "@/kilocode/sovereign/edit-build"

test.skipIf(process.platform !== "linux")("a pinned behavioral test follows only its committed inputs and consumes each shell attempt once", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "standalone-public-"))
  const driver = "checks/invoice.mjs", command = "node " + driver
  const manifest = "sovereign.verify.json"
  const pins: Record<string, string> = {}
  async function pin(file: string, content: string) {
    await writeFile(path.join(root, file), content)
    pins[file] = createHash("sha256").update(content).digest("hex")
  }
  const part = (tool: string, input: object, metadata: object, start: number, status = "completed", error = "") =>
    ({ type: "tool", tool, state: { input, metadata, status, error, time: { start, end: start + 1 } } }) as MessageV2.ToolPart
  const write = (file: string, start: number, before = "a", after = "b") => part("write", { filePath: file }, {
    filepath: path.resolve(root, file), committedWrite: { before: before.repeat(64), after: after.repeat(64) },
  }, start)
  const select = (...parts: MessageV2.ToolPart[]) => standaloneCheck(root, parts, pins, () => true)
  const changed = write("data/amount.txt", 3)
  const run = part("bash", { command }, { exit: 0 }, 5)
  try {
    await mkdir(path.join(root, "checks"))
    await pin(manifest, JSON.stringify({ success: { build: "node --check " + driver, test: command } }))
    await pin(driver, 'import "../src/price.mjs";\nfs.readFileSync("./data/amount.txt"); fs.readFileSync("prefix.txt" + suffix); // readFile("scratch.txt")')
    expect(await select()).toBeUndefined()
    // The public driver can invoke an executable without importing its source.
    expect(await standaloneCheck(root, [write("src/engine.cpp", 1)], pins, () => true, true))
      .toEqual({ command, pending: true })
    expect(await standaloneCheck(root, [write("src/engine.cpp", 1)], pins, () => false, true))
      .toBeUndefined()
    expect(await select(write("prefix.txt", 1))).toBeUndefined()
    expect(await select(write("scratch.txt", 1), part("read", {filePath:"data/amount.txt"}, {}, 2))).toBeUndefined()
    expect(await select(write("data/amount.txt", 1, "b", "b"), part("edit", {}, {}, 2, "error"))).toBeUndefined()
    expect(await select(part("edit", {}, {filepath: path.join(root, "data/amount.txt")}, 2))).toBeUndefined()
    expect(await select(write("src/price.mjs", 1))).toEqual({ command, pending: true })
    expect(await select(changed, run)).toEqual({ command, pending: false })
    expect(await select(changed, part("bash", { command }, {exit: 1}, 5))).toEqual({ command, pending: false })
    expect(await select(changed, run, write("data/amount.txt", 8, "b", "c"))).toEqual({ command, pending: true })
    expect(await select(changed, part("bash", { command }, {exit: 0}, 1))).toEqual({ command, pending: true })
    expect(await select(changed, part("bash", { command, workdir: "checks" }, {exit: 0}, 5))).toEqual({ command, pending: true })
    expect(await select(changed, part("bash", { command }, {permissionDecision: "rule-denied"}, 5, "error"))).toEqual({ command, pending: false })
    expect(await select(changed, part("question", {}, {dismissed: true}, 5))).toEqual({ command, pending: false })
    expect(await standaloneCheck(root, [changed], pins, file => file !== path.join(root, driver))).toBeUndefined()
    expect(await standaloneCheck(root, [changed], {...pins, [manifest]: "0".repeat(64)}, () => true)).toBeUndefined()
    expect(await standaloneCheck(root, [changed], {...pins, [driver]: "0".repeat(64)}, () => true)).toBeUndefined()
    await pin(manifest, JSON.stringify({ parallel: {}, success: { test: command } }))
    expect(await select(changed)).toBeUndefined()
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("a project test may be deferred or declined by the user", () => {
  for (const request of ["Fix the issue without running tests.", "Update the module but skip verification.",
    "Complete the change and run the public tests after I approve."]) expect(permitsPublicTest(request)).toBe(false)
})
