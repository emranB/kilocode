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

test("sealed TAP counts survive split records and exclude complete skip and todo directives", async () => {
  // End successive blocks inside a result number, a directive, and a longer label word.
  const first = "1..123\n#".padEnd(8192 - "\nok 12".length, ".") + "\nok 12"
  const skipped = "3 - repeated\r\nok 2 - deferred #".padEnd(8192 - 2, " ") + "sK"
  const todo = "iP later\nok 3 - deferred # TODO\nok 4 - repeated".padEnd(8192 - 7, ".") + " # skip"
  await using saved = await artifact(first + skipped + todo + "per\n  ok 5 - nested\nnot ok 6 - failed\nok 7")
  expect(saved.row[checkOutputSeal].passingSubtests).toBe(3)
})

test("sealed TAP counts identify a split ordinal across repeated and relabeled records", async () => {
  const prefix = "1..124\n#".padEnd(8192 - "\nok 12".length, ".") + "\nok 12"
  await using saved = await artifact(prefix + "3 - sample\nok 123 - sample\nok 123 - renamed\nok 124 - sample")
  expect(saved.row[checkOutputSeal].passingSubtests).toBe(2)
})

test("a trailing top-level TAP plan bounds the count across a block boundary", async () => {
  const results = "ok 1 - sample\nnot ok 2 - failed\nok 3 - outside\n    1..0\n#"
  const prefix = results.padEnd(8192 - "\n1..".length, ".")
  await using saved = await artifact(prefix + "\n1..2\r\n")
  expect(saved.row[checkOutputSeal].passingSubtests).toBe(1)
})

test("a repeated TAP slot with a failure, skip or todo cannot contribute a pass", async () => {
  await using saved = await artifact([
    "1..4", "ok 1", "not ok 2", "ok 2", "ok 3", "ok 3 # SKIP", "ok 4 # TODO", "ok 4",
  ].join("\n"))
  expect(saved.row[checkOutputSeal].passingSubtests).toBe(1)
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
