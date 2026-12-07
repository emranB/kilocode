import { expect, test } from "bun:test"
import { replace } from "@/tool/edit"

test("guarded edit preserves a multiline suffix spanning a partial source line", () => {
  const before="export function run(list) {\n  for (const x of"
  const tail=" list) {\n    console.log(x.value);\n    console.log(x.description);\n    console.log(x.id);\n  }\n}\n"
  const source=before+tail
  const proposed=source.replace("run(list)","walk(list)")
  for (const all of [false,true])
    expect(() => replace(source,before,proposed,all,true)).toThrow("Edit would duplicate the existing multiline suffix")
  expect(replace(source,source,proposed,false,true)).toBe(proposed)
  expect(replace(source,"run(list)","walk(list)",false,true)).toBe(proposed)
  expect(replace(source,before,proposed)).toBe(proposed+tail)
})
