import { expect, test } from "bun:test"
import { applicationWriteExceptions } from "@/kilocode/sovereign/application-observations"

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
  expect(issues[0].protectedBlock).toEqual({
    from: 3, to: 3, statements: [{from:3,to:3,firstLine:"try { await store.rename(value) }"}],
  })
  expect(JSON.stringify(issues)).not.toContain("private")
  expect(applicationWriteExceptions(output, files, [])).toEqual([])
  expect(applicationWriteExceptions(output, { ...files, "other.mjs": source }, [file, "other.mjs"])).toEqual([])
  expect(applicationWriteExceptions(output.replaceAll("'rename'", "'open'"), files, [file])).toEqual([])
  expect(issues[0]).not.toHaveProperty("replacement")
})


test("nested handlers report their own protected statements without attributing the throw to a specific call", () => {
  const file = "cache.js"
  const source = [
    "async function update(source, sink) {",
    "  try {",
    "    try {",
    "      const entry = await source.take()",
    "      await sink.put(entry)",
    "    } catch (e) { console.warn('Cache issue:', e) }",
    "    await sink.notify()",
    "  } catch (err) { console.error('Publish issue:', err) }",
    "}",
  ].join("\n")
  const error = (label: string) => label + ": [Error: EACCES: permission denied] {\n  code: 'EACCES',\n  syscall: 'write'\n}\n"
  const observations = applicationWriteExceptions(error("Cache issue") + error("Publish issue"), { [file]: source }, [file])
  expect(observations.map(row => [row.site.line, row.protectedBlock?.statements.map(s => [s.from, s.to])]))
    .toEqual([[6, [[4, 4], [5, 5]]], [8, [[3, 6], [7, 7]]]])
  expect(observations.every(row => !("replacement" in row))).toBe(true)
})
