import { expect, test } from "bun:test"
import { open, readFile } from "node:fs/promises"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { checkedAsyncRepair } from "@/kilocode/sovereign/async-repair"
import { applicationWriteExceptions } from "@/kilocode/sovereign/application-observations"
import { checkContract } from "@/kilocode/sovereign/check-contract"
import { candidate } from "@/kilocode/sovereign/worker-checkpoint"

test("a calibration processor loads its offset before use and sequences concurrent exports", async () => {
  const file = "calibrate.mjs"
  const source = `import fs from "node:fs"
class Meter {
  constructor(sample) { this.sample = sample }
}
export const instrument = () => {
  let offset = 0
  const hydrate = async () => {
    offset = Number(await fs.promises.readFile("offset", "utf8"))
  }
  const commit = async value => {
    try {
      fs.writeFileSync("pending", String(value))
      await Promise.resolve()
      await new Promise((yes, no) => fs.rename("pending", "reading", e => e ? no(e) : yes()))
    } catch (e) {
      console.error("Export failed:", e)
    }
  }
  hydrate()
  const convert = async value => {
    const reading = offset + value
    await commit(value)
    return reading
  }
  return new Meter(convert)
}`
  const caller = `import test from "node:test"
import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { instrument } from "./calibrate.mjs"
test("scale simultaneous readings", async () => {
  function connect() {
    return instrument()
  }
  const meter = connect()
  const readings = await Promise.all([1, 2, 3].map(value => meter.sample(value)))
  assert.deepEqual(readings, [11, 12, 13])
  assert.equal(await readFile("reading", "utf8"), "3")
})`
  const inputs = { [file]: source, "calibration.test.mjs": caller, offset: "10" }
  const writable = [file]
  const command = "node calibration.test.mjs"
  async function run(files: Record<string, string | null>) {
    await using stage = await candidate(files, {})
    const log = path.join(stage.root, "check.log")
    await using handle = await open(log, "wx")
    const result = spawnSync("node", ["calibration.test.mjs"], {
      stdio: ["ignore", handle.fd, handle.fd],
      cwd: stage.root, encoding: "utf8", env: { PATH: process.env.PATH, NODE_OPTIONS: "--test-reporter=tap" },
    })
    if (result.error) throw result.error
    const output = await readFile(log, "utf8")
    const applicationExceptions = applicationWriteExceptions(output, files, writable)
    const facts = await checkContract(command, output, stage.root, async name => files[name] ?? undefined)
    return { command, passed: result.status === 0 && !applicationExceptions.length, facts, applicationExceptions }
  }

  const before = await run(inputs)
  expect(before.facts?.ignoredLocalPromises).toHaveLength(1)
  expect(before.applicationExceptions[0]?.occurrences).toBe(2)
  const preview = async (files: Record<string, string | null>) => [await run(files)]
  const option = await checkedAsyncRepair(inputs, writable, before.facts, before.applicationExceptions, preview)
  expect(option?.changes.map(row => row.kind)).toEqual(["await initialization", "serialize writer"])
  expect(option?.checks.map(row => row.passed)).toEqual([false, true, true])
  expect(Object.keys(option!.edits)).toEqual(writable)
  expect(inputs[file]).toBe(source)

  const decline = () => { throw new Error("unexpected preview") }
  expect(await checkedAsyncRepair(inputs, [], before.facts, before.applicationExceptions, decline)).toBeUndefined()
  const stale = { ...inputs, [file]: "\n" + source }
  expect(await checkedAsyncRepair(stale, writable, before.facts, before.applicationExceptions, decline)).toBeUndefined()
  const oneError = [{ ...before.applicationExceptions[0], occurrences: 1 }]
  expect(await checkedAsyncRepair(inputs, writable, undefined, oneError, decline)).toBeUndefined()
  let checks = 0
  const intermittent = async () => [{ command, passed: ++checks === 1, applicationExceptions: [] }]
  expect(await checkedAsyncRepair(inputs, writable, undefined, before.applicationExceptions, intermittent)).toBeUndefined()
  expect(checks).toBe(2)
})
