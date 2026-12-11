import { expect, test } from "bun:test"
import { applyRecordReviews, publicRecordReviews, reviewedRecordChoice } from "@/kilocode/sovereign/public-record"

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

test("a malformed review gets one source-bound retry before the public check", async () => {
  const reviews = review()
  const [input, result] = reviews
  expect(result.missingFields).toEqual(["sample"])
  const malformed = ["null", "return " + result.before + ";"]
  const corrected = [
    'typeof input.sample === "string" ? input.sample.trim() : ""',
    "{ station: reading.station, sample: reading.sample, utc: reading.utc }",
  ]
  expect(applyRecordReviews(files, reviews, malformed)).toEqual({})
  const choices = await Promise.all(reviews.map((review, i) =>
    reviewedRecordChoice(review, true, async (previous) => {
      if (!previous) return malformed[i]
      expect(previous.replacement).toBe(malformed[i])
      expect(previous.issue).toContain(i ? "station, sample, utc" : "discards every input")
      return corrected[i]
    }),
  ))
  expect(choices).toEqual(corrected)
  const source = applyRecordReviews(files, reviews, choices)["field.mjs"]
  const { register, list } = await import("data:text/javascript;base64," + Buffer.from(source).toString("base64"))
  expect(register({ sample: "  clay  " })).toEqual({ station: 1, sample: "clay", utc: "now" })
  expect(() => register({ sample: 7 })).toThrow("invalid")
  expect(list()).toHaveLength(1)

  for (const [first, retry, expectedCalls] of [
    [undefined, true, 1], [corrected[1], true, 1], [malformed[1], false, 1], [result.before, true, 2],
  ] as const) {
    let calls = 0
    const choice = await reviewedRecordChoice(result, retry, async () => {
      calls++
      return first
    })
    expect(calls).toBe(expectedCalls)
    expect(choice).toBe(first)
  }
  expect(applyRecordReviews(files, [result], ["{ station: reading.station }"])).toEqual({})
  const denied = new Error("review permission denied")
  await expect(reviewedRecordChoice(input, true, async (previous) => {
    if (previous) throw denied
    return "null"
  })).rejects.toThrow(denied.message)
})

test("a review can repeat the checked serializer around its complete record expression", async () => {
  const [, direct] = review()
  const serialized = { ...files, "field.mjs": code.replace("return " + direct.before, "return JSON.stringify(" + direct.before + ")") }
  const [, record] = review(serialized)
  const object = "{ station: reading.station, sample, utc: reading.utc }"
  const proposal = "JSON.stringify(" + object + ")"
  const incomplete = "JSON.stringify(" + record.before + ")"
  const choice = await reviewedRecordChoice(record, true, async (previous) => {
    if (!previous) return incomplete
    expect(previous.replacement).toBe(incomplete)
    return proposal
  })
  const expected = serialized["field.mjs"].replace(record.before, object)
  expect(applyRecordReviews(serialized, [record], [choice])).toEqual({ "field.mjs": expected })
  expect(applyRecordReviews(files, [direct], [proposal])).toEqual({})
  for (const invalid of [
    incomplete, "serialize(" + object + ")", "JSON.stringify(" + object + ", filter)",
    "JSON.stringify(" + proposal + ")", proposal + "; send()", "JSON.stringify({ ...reading })",
  ]) expect(applyRecordReviews(serialized, [record], [invalid])).toEqual({})
  expect(() => applyRecordReviews(files, [record], [proposal])).toThrow("source changed")
})
