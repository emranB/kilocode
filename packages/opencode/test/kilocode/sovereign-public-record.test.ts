import { expect, test } from "bun:test"
import { applyRecordReviews, publicRecordReviews } from "@/kilocode/sovereign/public-record"

const code = [
  "const inventory = []",
  "export function list() { return inventory }",
  "export function register(input) {",
  '  const sample = input.sample ? String(input.sample).trim() : "";',
  '  if (!sample.length) throw Error("invalid")',
  '  const reading = { station: 1, sample, utc: "now" };',
  "  inventory.push(reading);",
  '  return { station: reading.station, utc: "now" };',
  "}",
].join("\n")
const docs = "A reading is { station, sample, utc }. Accept a string sample. Register returns the created reading."
const files = { "field.mjs": code, "guide.md": docs }
const review = (input: Record<string, string> = files, write = ["field.mjs"], context = ["guide.md"]) =>
  publicRecordReviews(input, write, context, "Implement the public record contract.")

test("validates scoped selections against the original source and returns only an unpublished candidate", () => {
  const choices = review()
  expect(choices.map((r) => r.kind)).toEqual(["input-type", "returned-record"])
  expect(choices[1].collection?.otherResults).toEqual(["return inventory"])
  expect(choices.every(review => !Object.hasOwn(review, "after"))).toBe(true)
  const proposed = ['typeof input.sample === "string" ? input.sample.trim() : ""',
    '({ utc: "now", station: reading.station, sample: reading.sample })']
  const updated = applyRecordReviews(files, choices, proposed)["field.mjs"]
  expect(updated).toContain('typeof input.sample === "string" ? input.sample.trim() : ""')
  expect(updated).toContain('return ({ utc: "now", station: reading.station, sample: reading.sample });')
  expect(applyRecordReviews(files, choices, [undefined, "{ privateKey: data }"])).toEqual({})
  expect(applyRecordReviews(files, choices, [undefined, "({}); writeSomething(); ({})"])).toEqual({})
  expect(files["field.mjs"]).toBe(code)
  expect(applyRecordReviews(files, choices, [])).toEqual({})
  expect(() => applyRecordReviews({ ...files, "field.mjs": code + "\n// current" }, choices, proposed)).toThrow(
    "source changed",
  )
})

test("an explicit subset, non-public property or asymmetric grant cannot extend a response", () => {
  for (const text of ["Send an acknowledgement response only.", "The response is a summary.", "Never expose sample."]) {
    expect(review({ ...files, "guide.md": docs + " " + text }).map((r) => r.kind)).toEqual(["input-type"])
  }
  for (const source of [
    code.replace("sample, utc:", 'sample, secret: "internal", utc:'),
    code.replace("sample, utc:", "...input, sample, utc:"),
    code
      .replace("return { station: reading.station", "console.log(JSON.stringify({ station: reading.station")
      .replace('utc: "now" };\n}', 'utc: "now" }));\n}'),
    code.replace("const reading =", "let reading ="),
  ])
    expect(review({ ...files, "field.mjs": source }).some((r) => r.kind === "returned-record")).toBe(false)
  expect(review(files, [], ["guide.md"])).toEqual([])
  expect(review(files, ["field.mjs"], [])).toEqual([])
  expect(
    review({
      ...files,
      "guide.md": docs + " The update accepts exactly one boolean and returns the updated record.",
    }).some((r) => r.kind === "returned-record"),
  ).toBe(true)
  expect(review({ ...files, "guide.md": "An example is { unknown, format }. Format is a concern." })).toEqual([])
})
