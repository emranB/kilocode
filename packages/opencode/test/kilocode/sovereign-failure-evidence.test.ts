import { expect, test } from "bun:test"
import { evidence } from "@/kilocode/sovereign/evidence"
import { progress, replacement } from "@/kilocode/sovereign/focused"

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
