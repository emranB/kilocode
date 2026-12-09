import { expect, test } from "bun:test"
import { equivalentOperationGroup } from "../../src/kilocode/sovereign/operation-selection"

test("braces and comments around the same expression preserve the checked operation", () => {
  const s = "if (chosen) record(1);"
  expect(equivalentOperationGroup(s, "if (chosen) { /* retry */ record(1); }")).toBe(true)
  for (const t of [
    "if (!chosen) record(1);",
    "if (chosen) { record(2); }",
    "if (chosen) { record(1); return; }",
    "if (chosen) record(1); else record(2);",
  ])
    expect(equivalentOperationGroup(s, t)).toBe(false)
  expect(equivalentOperationGroup("tag`\\x41`", "tag`A`")).toBe(false)
})
