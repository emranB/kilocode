import { expect, test } from "bun:test"
import { lostPublicCall } from "@/kilocode/sovereign/public-call"

const root = "/workspace"
const caller = "delivery.test.mjs"
const source = [
  'test("delivers the label", async () => {',
  "  const box = prepare();",
  "  const labels = await box.collect();",
  "  if (fallback) {",
  "    await optional();",
  "  }",
  "  try {",
  '    assert.deepEqual(labels, ["ready"]);',
  "  } finally {}",
  "});",
].join("\n")
function result(line: number, kind: string, name = "delivers the label", file = caller) {
  const output = [
    "# Subtest: " + name,
    "not ok 1 - " + name,
    "  ---",
    "  location: '" + root + "/" + file + ":1:1'",
    "  error: 'operation failed'",
    "  code: '" + (kind === "AssertionError" ? "ERR_ASSERTION" : "ERR_TEST_FAILURE") + "'",
    "  name: '" + kind + "'",
    "  stack: |-",
    "    TestContext.<anonymous> (file://" + root + "/" + file + ":" + line + ":6)",
    "  ...",
    "# tests 1",
    "# fail 1",
  ].join("\n")
  return { exit: 1, output }
}
const original = result(8, "AssertionError")

test("a failing public assertion proves earlier direct and awaited calls completed", () => {
  for (const [line, kind] of [
    [2, "ReferenceError"],
    [3, "TypeError"],
  ] as const)
    expect(lostPublicCall(root, caller, source, original, result(line, kind))).toEqual({
      test: "delivers the label",
      file: caller,
      line,
      assertionLine: 8,
    })
})

test("evidence from other callers, branches, checks and inconclusive outcomes does not establish a lost call", () => {
  const failure = result(3, "TypeError")
  for (const current of [
    result(3, "TypeError", "another test"),
    result(3, "TypeError", undefined, "other.test.mjs"),
    result(5, "ReferenceError"),
    result(8, "TypeError"),
    result(3, "AssertionError"),
    result(3, "TimeoutError"),
    { ...failure, exit: 124 },
    { ...failure, exit: 0 },
    { ...failure, output: failure.output + "\nok 2 - independent improvement\n" },
  ])
    expect(lostPublicCall(root, caller, source, original, current)).toBeUndefined()
  expect(
    lostPublicCall(root, caller, source.replace("delivers the label", "another test"), original, failure),
  ).toBeUndefined()
  expect(lostPublicCall(root, caller, source, result(8, "TypeError"), failure)).toBeUndefined()
})
