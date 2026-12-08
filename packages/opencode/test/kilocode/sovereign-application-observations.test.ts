import { expect, test } from "bun:test"
import { applicationWriteExceptions, privateWriterAlternative } from "@/kilocode/sovereign/application-observations"

test("a passing check's structured filesystem failure is tied to an owned catch and bounded writer", async () => {
  const file = "records.mjs"
  const source = [
    "export function makeRecords(store) {",
    "  const persist = async (value) => {",
    "    try { await store.rename(value) }",
    "    catch (err) { console.error('Record failed:',err) }",
    "  }",
    "  return { change:async v=>await persist(v), reset:async v=>await persist(v) }",
    "}",
  ].join("\n")
  const record =
    "# Record failed: [Error: ENOENT: no such file or directory, rename '/private/a' -> '/private/b'] {\n#   code: 'ENOENT',\n#   syscall: 'rename'\n# }\n"
  const output = record + record + "ok 1 - public behavior\n"
  const files = { [file]: source }
  const issues = applicationWriteExceptions(output, files, [file])
  expect(issues).toHaveLength(1)
  expect(issues[0]).toMatchObject({ code: "ENOENT", operation: "rename", occurrences: 2, site: { file, line: 4 } })
  expect(JSON.stringify(issues)).not.toContain("private")
  expect(applicationWriteExceptions(output, files, [])).toEqual([])
  expect(applicationWriteExceptions(output, { ...files, "other.mjs": source }, [file, "other.mjs"])).toEqual([])
  expect(applicationWriteExceptions(output.replaceAll("'rename'", "'open'"), files, [file])).toEqual([])
  expect(privateWriterAlternative(files, [file], { ...issues[0], occurrences: 1 })).toBeUndefined()
  expect(
    privateWriterAlternative({ [file]: source.replace("await persist(v),", "persist(v),") }, [file], issues[0]),
  ).toBeUndefined()
  const alternative = privateWriterAlternative(files, [file], issues[0])!
  const { makeRecords } = await import(
    "data:text/javascript;base64," + Buffer.from(alternative.content).toString("base64")
  )
  let active = 0,
    peak = 0
  const results: number[] = []
  const api = makeRecords({
    rename: async (v: number) => {
      peak = Math.max(peak, ++active)
      await Bun.sleep(3)
      results.push(v)
      active--
    },
  })
  await Promise.all([api.change(1), api.reset(2), api.change(3)])
  expect(peak).toBe(1)
  expect(results).toEqual([1, 2, 3])
})
