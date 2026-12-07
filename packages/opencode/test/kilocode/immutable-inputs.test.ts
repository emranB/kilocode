import { expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { link, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { blockedInput, changedInput } from "../../src/kilocode/sovereign/immutable-inputs"
import { browserFailure } from "../../src/kilocode/sovereign/evidence"

test("only declared inputs and their aliases are protected and verified", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "immutable-input-"))
  try {
    await mkdir(path.join(root, "checks"))
    const name = "checks/smoke.cjs"
    const original = "original check"
    const inputs = {[name]: createHash("sha256").update(original).digest("hex")}
    await writeFile(path.join(root, name), original)
    await link(path.join(root, name), path.join(root, "alias"))
    expect(await blockedInput(root, inputs, [name, "src.js"])).toBe(name)
    expect(await blockedInput(root, inputs, ["checks"])).toBe(name)
    expect(await blockedInput(root, inputs, ["alias"])).toBe(name)
    expect(await blockedInput(root, inputs, ["checks/other.test.js"])).toBeUndefined()
    expect(await changedInput(root, inputs)).toBeUndefined()
    await writeFile(path.join(root, name), "weakened check")
    expect(await changedInput(root, inputs)).toBe(name)
  } finally {
    await rm(root, {recursive: true, force: true})
  }
})

test("browser evidence distinguishes expected locator and observed accessible state", () => {
  const locator = "waiting for getByRole('button', { name: 'Save' })"
  const failure = locator + "\n at app.test.ts:17:5"
  expect(browserFailure(failure)).toContain("did not record")
  const observed = 'Observed accessibility tree before browser close: "- button"'
  expect(browserFailure(failure + "\n" + observed)).toContain(observed)
})
