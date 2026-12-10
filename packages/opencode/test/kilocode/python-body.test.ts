import { expect, test } from "bun:test"
import { pythonBodyAlternatives, pythonBodyScope } from "../../src/kilocode/sovereign/python-body"

const original = "def tint(rgb):\n    \"\"\"Return the palette label.\"\"\"\n    raise NotImplementedError()\n"
const source = 'import math\n\ndef tint(rgb):\n    """Return the palette label."""\n\nMARKER = 3\n'
const caller = 'from palette import tint as paint\n\ndef test_color():\n    assert paint(5) == 6\n'
const locations = { "test_color": { kind: "FAIL" as const, file: "colors.py", line: 4 } }
const inspect = (current = source, initial = original, at = locations, testFile = caller) =>
  pythonBodyScope("palette.py", initial, current, { "colors.py": testFile }, at)

test.skipIf(process.platform !== "linux")("a public failed call selects an originally unimplemented Python function", async () => {
  const scope = await inspect()
  expect(scope).toEqual({ name:"tint", signature:"def tint(rgb):", first:4, last:4 })
  const bodies = ["import operator\nreturn operator.add(rgb, 1)", "return 0", "return 0"]
  const candidates = await pythonBodyAlternatives(source, scope!, JSON.stringify({bodies}), new Set())
  expect(candidates).toEqual([source.replace('    """Return the palette label."""', "    import operator\n    return operator.add(rgb, 1)"),
    source.replace('    """Return the palette label."""', "    return 0")])
  for (const [i, candidate] of candidates.entries()) {
    const result = Bun.spawnSync(["/usr/bin/python3","-I","-S","-c",candidate + "\nassert tint(5) == 6"])
    expect(result.exitCode === 0).toBe(i === 0)
  }
  expect(await pythonBodyAlternatives(source,scope!,JSON.stringify({ bodies }),new Set(candidates))).toEqual([])
})

test.skipIf(process.platform !== "linux")("a body stays within its declaration and keeps multiline literal bytes", async () => {
  const scope = await inspect()
  const bodies = ["\nreturn (", "pass", "return '''red\n  blue\ngray'''"]
  const [accepted, ...others] = await pythonBodyAlternatives(source,scope!,JSON.stringify({bodies}),new Set())
  expect(others).toEqual([])
  expect(accepted).toContain("    return '''red\n  blue\ngray'''\n\nMARKER = 3")
  expect(await pythonBodyAlternatives(source,scope!,JSON.stringify({bodies:["raise NotImplementedError()"]}),new Set())).toEqual([])
  const crlf=source.replaceAll("\n","\r\n")
  const [value]=await pythonBodyAlternatives(crlf,(await inspect(crlf))!,JSON.stringify({bodies:["return 2"]}),new Set())
  expect(value).toBe(crlf.replace('    """Return the palette label."""', "    return 2"))
})

test.skipIf(process.platform !== "linux")("unrelated checks, ambiguous calls, and already implemented functions keep exact edits", async () => {
  expect(await inspect(source,original,{test_color:{...locations.test_color,line:3}})).toBeUndefined()
  expect(await inspect(source,original,locations,caller.replace("from palette","from unrelated"))).toBeUndefined()
  expect(await inspect(source,original,locations,caller.replace("def test_color():","def test_color(paint):"))).toBeUndefined()
  expect(await inspect(source,original.replace("raise NotImplementedError()", "return 4"))).toBeUndefined()
  expect(await inspect(source.replace('"""Return the palette label."""',"return rgb+1"))).toBeUndefined()
  expect(await inspect(source.replace("tint(rgb)","tint(rgb, extra)"))).toBeUndefined()
  const other="\ndef fresh(rgb):\n    pass\n"
  expect(await inspect(source+other,original+other,locations,caller.replace("tint as paint","tint as paint, fresh").replace("paint(5)","paint(fresh(5))"))).toBeUndefined()
  expect(await pythonBodyScope("palette.py",original,source,{},locations)).toBeUndefined()
})
