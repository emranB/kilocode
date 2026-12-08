import { expect, test } from "bun:test"
import { equivalentOperationGroup, operationSelection } from "../../src/kilocode/sovereign/operation-selection"

const source = [
  "out.writeHead(200, { mode: 'ordinary' });",
  "if (kind === 'csv') out.writeHead(200, { mode: 'tabular' });",
  "if (kind === 'txt') out.writeHead(202, { mode: 'plain' });",
].join("\n")
const group = { from: 30, to: 32, method: "out.writeHead", text: source }
test("an observed one-shot failure preserves the original arguments for each guarded value and the default", () => {
  const v = operationSelection(group, "ERR_HTTP_HEADERS_SENT", 32)
  expect(v?.paths.map((p) => p.possibleCalls)).toEqual([[30, 31], [30, 32], [30]])
  for (const [value, status, mode] of [
    ["csv", 200, "tabular"],
    ["txt", 202, "plain"],
    ["other", 200, "ordinary"],
  ]) {
    const calls: unknown[][] = []
    new Function("out", "kind", v!.after)({ writeHead: (...args: unknown[]) => calls.push(args) }, value)
    expect(calls).toEqual([[status, { mode }]])
  }
  expect(operationSelection(group, "ERR_INVALID_ARG_TYPE", 32)).toBeUndefined()
  expect(operationSelection(group, "ERR_HTTP_HEADERS_SENT", 35)).toBeUndefined()
  for (const change of [
    source.replace(
      "out.writeHead(200, { mode: 'ordinary' });",
      "if(kind === 'other') out.writeHead(200, {mode: 'ordinary'});",
    ),
    source.replace("'txt'", "'csv'"),
    source.replace("kind === 'txt'", "other === 'txt'"),
    source.replace("kind === 'txt'", "getKind() === 'txt'"),
    source.replace("mode: 'plain'", "mode: getMode()"),
    source.replace("if (kind === 'txt')", "else if (kind === 'txt')"),
  ])
    expect(operationSelection({ ...group, text: change }, "ERR_HTTP_HEADERS_SENT", 32)).toBeUndefined()
})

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
