import { expect, test } from "bun:test"
import { localCallReferences } from "@/kilocode/sovereign/local-call-references"

test("a selected body line reports only the direct callers of its own checked local binding", () => {
  const path = "palette.mjs"
  const source = [
    "const mix = async () => {",
    "  return palette.sample()",
    "}",
    "function render() {",
    "  palette.visit(() => {",
    "    palette.reset()",
    "  })",
    "  return mix()",
    "}",
    "render()",
    "await mix()",
  ].join("\n")
  const lookup = (line: number, text = source, editable = [path]) =>
    localCallReferences({ [path]: text }, editable, [{ path, line }])
  for (const header of ["const mix = async () => {", "async function mix() {", "const mix = async function () {"]) {
    const variant = source.replace("const mix = async () => {", header)
    expect(lookup(2, variant)).toEqual([{
      path, name: "mix", declarationLine: 1, selectedBodyLines: [2], callCount: 2,
      calls: [
        { line: 8, column: 10, directlyAwaited: false },
        { line: 11, column: 7, directlyAwaited: true },
      ],
    }])
  }
  expect(lookup(8).map((r) => [r.name, r.selectedBodyLines])).toEqual([["mix", undefined]])
  for (const line of [5, 6, 7]) expect(lookup(line)).toEqual([])
  expect(lookup(2, source + "\nconst saved = mix")).toEqual([])
  expect(lookup(2, source + "\nfunction draw(mix) { mix() }")).toEqual([])
  expect(lookup(2, source, [])).toEqual([])
})
