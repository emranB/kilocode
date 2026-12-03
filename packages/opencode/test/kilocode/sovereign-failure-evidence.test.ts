import { expect, test } from "bun:test"
import { evidence } from "@/kilocode/sovereign/evidence"
import { progress, replacement, request } from "@/kilocode/sovereign/focused"

test("keeps only the observed prefix since initialization and preserves the assertion identity across directories", () => {
  const output = (dir: string) =>
    [
      "PUBLIC_BUILD passed",
      "PUBLIC_INIT limit=1",
      "PUBLIC_SAMPLE temperature=1 tick=1 actual=NORMAL",
      "PUBLIC_INIT limit=70",
      "PUBLIC_SAMPLE temperature=70 tick=0 actual=NORMAL",
      "PUBLIC_SAMPLE temperature=70 tick=100 actual=NORMAL",
      "Check failed at " + dir + "/smoke.c:18: monitor_sample(&m, 70, 100) == ALARM",
    ].join("\n")
  const failure = evidence("test", 1, output("/trial-a"), "/trial-a")
  expect(failure).toMatchObject({
    kind: "behavior",
    code: 1,
    location: "smoke.c:18",
    actual: "NORMAL",
    expected: "ALARM",
  })
  expect(failure.input).toHaveLength(3)
  expect(failure.identity).toBe(evidence("test", 1, output("/trial-b"), "/trial-b").identity)
  const later = evidence(
    "test",
    1,
    output("/trial-a").split("Check failed")[0] +
      "PUBLIC_SAMPLE temperature=60 tick=500 actual=ALARM\nPUBLIC_INPUT temperature=-39 tick=1020\nmonitor.c:74:12: runtime error: signed integer overflow",
    "/trial-a",
  )
  const check = (value: typeof failure) => [{ name: "test", passed: false, output: "", evidence: value }]
  expect(later.location).toBe("monitor.c:74")
  expect(later.actual).toBeUndefined()
  expect(progress(check(failure), check(later))).toBe(true)
  expect(progress(check(later), check(failure))).toBe(false)
  expect(progress(check(failure), check(failure))).toBe(false)
})

test("classifies compiler and process errors independently from behavior, with a bounded fallback", () => {
  expect(evidence("test", 1, "monitor.c:3:4: error: syntax error", "/tmp").kind).toBe("build")
  expect(evidence("test", 127, "command not found", "/tmp").kind).toBe("backend")
  expect(evidence("test", null, "", "/tmp").kind).toBe("backend")
  expect(evidence("test", 1, "x".repeat(5000), "/tmp").excerpt.length).toBe(2000)
})

test("grounds the first public fault in the captured target even when the brief file stops above it", () => {
  const target = "src/count.c"
  const spec = { directory: "/trial", file: target, context: ["test/count.c"] }
  const decoy = "  return queued + offset;"
  const active = "  return served + offset;"
  const lines = [decoy, ...Array<string>(320).fill("/* unrelated code */"), active]
  const files = new Map([
    [target, { text: lines.join("\r\n"), mode: 0o644 }],
    ["test/count.c", { text: "/* check */", mode: 0o644 }],
  ])
  const prompt = (raw: string) => {
    const check = { name: "test", passed: false, output: raw, raw, evidence: evidence("test", 1, raw, spec.directory) }
    return JSON.parse(
      request("edit", spec, files, "Fix the counter", "", check, "src/count.c:1: error: old proposal", true),
    )
  }
  const fault = "/trial/src/count.c:322:17: runtime error: result out of range"
  const result = prompt(fault)
  expect(result.reportedSource).toEqual({ path: target, line: 322, column: 17, text: active })
  expect(result.files[target]).toContain(decoy)
  expect(result.files[target]).not.toContain(active)
  expect(prompt("./src/count.c:1: error: unknown identifier").reportedSource).toEqual({
    path: target,
    line: 1,
    text: decoy,
  })
  for (const first of ["test/count.c:1", "/other/src/count.c:1", "src/count.c:0", "src/count.c:400"]) {
    expect(prompt(first + ": error: earlier fault\n" + fault).reportedSource).toBeUndefined()
  }
  expect(prompt("Check failed at test/count.c:1: expected value").reportedSource).toBeUndefined()
})

test("accepts a unique exact edit and rejects ambiguous, empty, unchanged or out-of-scope proposals", () => {
  const patch = (path: string, before: string, after: string) =>
    replacement(JSON.stringify({ path, before, after }), "value", "a aa\n")
  expect(patch("value", "aa", "$&").text).toBe("a $&\n")
  for (const result of [
    patch("value", "a", "0"),
    patch("value", "", "0"),
    patch("value", "aa", "aa"),
    patch("other", "aa", "0"),
    replacement("{", "value", "aa"),
  ])
    expect(result.reason).toBeDefined()
})

test("binds a repeated quote only to one exact occurrence covering the captured fault", () => {
  const spec = { directory: "/trial", file: "src/count.js", context: [] }
  const first = "  return size + gap"
  const active = "    return size + gap"
  const edit = { path: spec.file, before: "size + gap", after: "size" }
  const raw = "./src/count.js:3:16: error: invalid operand"
  function parse(text: string, fault = raw, proposal = edit) {
    const files = new Map([[spec.file, { text, mode: 0o644 }]])
    const check = { name: "build", passed: false, output: fault, raw: fault }
    const source = JSON.parse(request("edit", spec, files, "", "", check)).reportedSource
    return replacement(JSON.stringify(proposal), spec.file, text, false, source)
  }
  for (const eol of ["\n", "\r\n", "\r"]) {
    const lines = [first, "// comment", active, ""]
    expect(parse(lines.join(eol)).text).toBe([first, "// comment", "    return size", ""].join(eol))
  }
  const text = [first, "", active].join("\n")
  for (const bad of [
    parse(text, raw.replace("src/", "tests/")),
    parse(text, raw.replace(":3:16", ":3")),
    parse(text, raw.replace(":3:16", ":3:11")),
    parse(text, raw.replace(":3:16", ":3:22")),
    parse(text, raw.replace(":3:16", ":2:1")),
    parse(text + " + size + gap"),
    parse(text.replace(active, "\t" + active)),
    parse(text.replace(active, "é" + active)),
    parse(text, raw, { ...edit, before: "size  + gap" }),
    parse(text, raw, { ...edit, path: "tests/count.js" }),
    parse(text, raw, { ...edit, before: "return size + gap", after: "return size + gap" }),
  ]) {
    expect(bad.text).toBeUndefined()
    expect(bad.unchanged).toBeUndefined()
  }
  expect(parse(text, raw, { ...edit, before: first + "\n", after: "" }).text).toBe("\n" + active)
})

test("only an exact in-scope no-op triggers diagnosis, and a diagnosis alone cannot repair it", () => {
  const file = "queue.ts"
  const base = "read();\nread();\nflush();\n"
  const edit = { path: file, before: "flush();", after: "flush();" }
  const parse = (value: object, diagnose = false) => replacement(JSON.stringify(value), file, base, diagnose)
  expect(parse(edit).unchanged).toBe(true)
  for (const proposal of [
    { ...edit, path: "other.ts" },
    { ...edit, before: "read();", after: "read();" },
    { ...edit, before: "absent" },
    { ...edit, after: "x".repeat(32769) },
  ]) {
    const rejected = parse(proposal)
    expect(rejected.reason).toBeDefined()
    expect(rejected.unchanged).toBeUndefined()
  }
  const diagnosis = "The callback runs before the pending writes have completed."
  expect(parse({ ...edit, diagnosis }, true).unchanged).toBe(true)
  const changed = { ...edit, after: "await flush();" }
  const expected = base.replace(edit.before, changed.after)
  expect(parse({ ...changed, diagnosis }, true).text).toBe(expected)
  expect(parse(changed, true).text).toBe(expected)
  expect(parse({ ...changed, diagnosis }).reason).toBeDefined()
  expect(parse({ ...changed, diagnosis, extra: true }, true).reason).toBeDefined()
  expect(parse({ ...changed, diagnosis, path: "other.ts" }, true).reason).toBeDefined()
})

test("accepts one complete JSON fence without weakening scope or syntax validation", () => {
  const fence = "```"
  const json = JSON.stringify({ path: "value", before: "old", after: "new" })
  const fenced = fence + "json\n" + json + "\n" + fence
  const invalid = [
    "Explanation\n" + fenced,
    fenced + "\nExplanation",
    fenced + "\n" + fenced,
    fence + "json\n" + json,
    fenced.replace('"value"', '"other"'),
  ]
  const replace = (body: string) => replacement(body, "value", "old\n")
  expect(replace(fenced).text).toBe("new\n")
  expect(replace(fenced.replaceAll("\n", "\r\n")).text).toBe("new\n")
  for (const input of invalid) expect(replace(input).reason).toBeDefined()
})
