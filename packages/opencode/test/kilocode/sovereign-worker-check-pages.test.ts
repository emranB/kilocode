import { expect, test } from "bun:test"
import { rm, writeFile } from "node:fs/promises"
import { createOutput } from "@/kilocode/sovereign/output"
import { checkOutputSeal, failureExcerpt, sealCheckOutput, workerCheckPages } from "@/kilocode/sovereign/worker-check-evidence"

async function artifact(content: string | Buffer) {
  const session = crypto.randomUUID()
  const output = await createOutput(session)
  await using handle = output.handle
  await handle.writeFile(content)
  const row = { receipt: crypto.randomUUID(), branch: "sample", checkpoint: "baseline", candidate: "rejected child",
    command: "node compare.js", passed: false, rejected: true, scope: "original grant",
    outputPath: output.file, outputBytes: Buffer.byteLength(content), [checkOutputSeal]: await sealCheckOutput(handle, await handle.stat({ bigint: true }), signal) }
  return { row, session, async [Symbol.asyncDispose]() { await rm(output.file, { force: true }) } }
}

const allow = async () => {}
const signal = new AbortController().signal

test("sealed output retains named results across blocks and ignores partial diagnostic lines", async () => {
  const first = "#".padEnd(8192 - "\nnot ok 12".length, ".") + "\nnot ok 12"
  const second = "3 - alignment\r\nok 4 - aligned\n#".padEnd(8192, ".")
  await using saved = await artifact(first + second + "ok 8 - inside a comment\nok 9 - final")
  expect([...saved.row[checkOutputSeal].subtests]).toEqual([
    ["alignment", false], ["aligned", true], ["final", true],
  ])
})

test("duplicate, conflicting, skipped and nested labels cannot identify a lost subtest", async () => {
  await using saved = await artifact([
    "ok 1 - same", "ok 2 - same", "not ok 3 - mixed", "ok 3 - mixed",
    "ok 4 - deferred # SKIP later", "not ok 5 - pending # TODO",
    "    ok 1 - nested", "not ok 6 - changed", "1..6",
  ].join("\n"))
  expect([...saved.row[checkOutputSeal].subtests]).toEqual([
    ["same", null], ["mixed", null], ["changed", false],
  ])
})

test("check pages reconstruct a long UTF-8 receipt through EOF with the rejected revision on every page", async () => {
  const content = "x".repeat(2047) + "🍃".repeat(6200) + "\nnot ok 2 - changed result\n"
  await using saved = await artifact(content)
  const pages = workerCheckPages(saved.session, saved.row.scope, [saved.row])
  const [info] = pages.checks
  expect(info).not.toHaveProperty("outputPath")
  let offset: number | null = 0
  let text = ""
  do {
    const page = await pages.read({ receipt: info.receipt, byteOffset: offset }, signal, allow)
    expect(page).toMatchObject({ ...info, byteOffset: offset, candidate: "rejected child", rejected: true })
    expect(page.endByteOffset - offset).toBeLessThanOrEqual(2048)
    if (!("text" in page)) throw new Error("Expected UTF-8 text")
    expect(page.endByteOffset).toBe(offset + Buffer.byteLength(page.text))
    text += page.text
    offset = page.nextByteOffset
  } while (offset !== null)
  expect(text).toBe(content)
  expect(info.totalBytes).toBe(Buffer.byteLength(content))
  await expect(pages.read({ receipt: info.receipt, byteOffset: 0 }, signal, allow)).rejects.toThrow("no progress")
  expect(failureExcerpt(content.slice(0, 2400), undefined, saved.row[checkOutputSeal].excerpt)).toContain("not ok 2 - changed result")
})

test("capabilities reject another branch, checkpoint, session, invented path, negative offset and repeated page", async () => {
  await using saved = await artifact("z".repeat(4100))
  const request = { receipt: saved.row.receipt, byteOffset: 0 }
  for (const scope of ["other branch grant", "new checkpoint"]) {
    const other = workerCheckPages(saved.session, scope, [saved.row])
    expect(other.checks).toHaveLength(0)
    await expect(other.read(request, signal, allow)).rejects.toThrow("Unknown")
  }
  const wrongSession = workerCheckPages("other session", saved.row.scope, [saved.row])
  await expect(wrongSession.read(request, signal, allow)).rejects.toThrow("Invalid")
  const pages = workerCheckPages(saved.session, saved.row.scope, [saved.row])
  for (const bad of [{ ...request, path: saved.row.outputPath }, { ...request, command: "node" },
                     { ...request, byteOffset: -1 }, { ...request, receipt: saved.row.outputPath }])
    await expect(pages.read(bad, signal, allow)).rejects.toThrow()
  const first = await pages.read(request, signal, allow)
  await expect(pages.read(request, signal, allow)).rejects.toThrow("no progress")
  expect((await pages.read({ ...request, byteOffset: first.nextByteOffset }, signal, allow)).byteOffset).toBe(2048)
})

test("denial and Stop during permission consume no bytes or cursor", async () => {
  await using saved = await artifact(Buffer.from([0xc0, 0, 0xff]))
  const pages = workerCheckPages(saved.session, saved.row.scope, [saved.row])
  const request = { receipt: saved.row.receipt, byteOffset: 0 }
  await expect(pages.read(request, signal, async () => { throw new Error("declined") })).rejects.toThrow("declined")
  const stop = new AbortController()
  await expect(pages.read(request, stop.signal, async () => stop.abort())).rejects.toThrow()
  expect(await pages.read(request, signal, allow)).toMatchObject({ byteOffset: 0, endByteOffset: 3, nextByteOffset: null, base64: "wAD/" })
})

test("a missing or same-sized modified receipt cannot yield its replacement", async () => {
  await using saved = await artifact("original")
  const pages = workerCheckPages(saved.session, saved.row.scope, [saved.row])
  const request = { receipt: saved.row.receipt, byteOffset: 0 }
  await expect(pages.read(request, signal, () => writeFile(saved.row.outputPath, "modified"))).rejects.toThrow("changed")
  await rm(saved.row.outputPath)
  await expect(pages.read(request, signal, allow)).rejects.toThrow()
})

test("empty check output returns a single empty EOF page", async () => {
  await using saved = await artifact("")
  const pages = workerCheckPages(saved.session, saved.row.scope, [saved.row])
  expect(await pages.read({ receipt: saved.row.receipt, byteOffset: 0 }, signal, allow))
    .toMatchObject({ text: "", byteOffset: 0, nextByteOffset: null, totalBytes: 0 })
})

test("complete output is carried only after authorization on the same proposal candidate", async () => {
  await using saved = await artifact(Buffer.from([0, 255]))
  const { session, row } = saved
  const request = { receipt: row.receipt, byteOffset: 0 }
  const open = (candidate: string) => workerCheckPages(session, row.scope, [row], candidate)
  const pages = open("A")
  await expect(pages.read(request, signal, async () => { throw Error("denied") })).rejects.toThrow("denied")
  expect(open("A").checks[0]).not.toHaveProperty("completeOutput")
  await pages.read(request, signal, allow)
  expect(workerCheckPages(session, row.scope, [{ ...row }], "A").checks[0]).toMatchObject({ completeOutput: { base64: "AP8=" } })
  expect(workerCheckPages("another session", row.scope, [{ ...row }], "A").checks[0]).not.toHaveProperty("completeOutput")
  expect(workerCheckPages(session, "another scope", [row], "A").checks).toEqual([])
  expect(open("B").checks[0]).not.toHaveProperty("completeOutput")
  expect(open("A").checks[0]).not.toHaveProperty("completeOutput")
})

test("a multi-page receipt stays pageable at every retry", async () => {
  await using saved = await artifact("z".repeat(2049))
  for (let attempt = 0; attempt < 2; attempt++) {
    const pages = workerCheckPages(saved.session, saved.row.scope, [saved.row], "same candidate")
    expect(pages.checks[0]).not.toHaveProperty("completeOutput")
    const request = { receipt: saved.row.receipt, byteOffset: 0 }
    expect((await pages.read(request, signal, allow)).nextByteOffset).toBe(2048)
    expect(await pages.read({ ...request, byteOffset: 2048 }, signal, allow)).toMatchObject({ text: "z", nextByteOffset: null })
  }
})
