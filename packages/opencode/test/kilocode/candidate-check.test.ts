import { expect, spyOn, test } from "bun:test"
import { createHash } from "node:crypto"
import { chmod, link, mkdtemp, readFile, rm, stat, symlink, unlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import {
  candidateDiagnostic,
  comparisonFeedback,
  claimCandidateCheck,
  evaluateCandidateCheck,
  registerCandidateCheck,
  type CandidateCheckPlan,
} from "../../src/kilocode/sovereign/candidate-check"
import { directory, projection } from "../../src/kilocode/sovereign/filesystem"

const text = "initial source"
const oracle = Buffer.alloc(65537, 7)
const sha = (data: string | Buffer) => createHash("sha256").update(data).digest("hex")
const plan = (root: string): CandidateCheckPlan => ({
  root,
  session: "one",
  user: "request",
  command: "node check.cjs",
  file: "data.js",
  baseHash: sha(text),
  contents: ["candidate one", "candidate two", "candidate three"],
  immutable: { "check.cjs": sha(oracle) },
})

test("one-use checks bind the turn, root and command, and snapshot the supplied candidates", () => {
  const request = plan("/tmp/project")
  const token = registerCandidateCheck(request)
  for (const key of ["root", "session", "user", "command"]) {
    expect(() => claimCandidateCheck(token, { ...request, [key]: "different" })).toThrow("No matching")
  }
  request.contents = ["substituted"]
  request.immutable = {}
  expect(claimCandidateCheck(token, request).contents[0]).toBe("candidate one")
  expect(() => claimCandidateCheck(token, request)).toThrow("No matching")
})

test("rejects invalid targets, changed grant spellings, duplicate and no-op contents", () => {
  const request = plan("/tmp/project")
  for (const file of ["../escape", "/outside", "sub/../data.js", ".git/config", "check.cjs", "sovereign.verify.json"])
    expect(() => registerCandidateCheck({ ...request, file })).toThrow()
  for (const contents of [[], [text], ["one", "one"], ["a", "b", "c", "d"], ["a".repeat(65537)], ["\ud800"]])
    expect(() => registerCandidateCheck({ ...request, contents })).toThrow()
  for (const name of ["x/../check.cjs", "./check.cjs", "x//test", "/tmp/project/check.cjs"])
    expect(() => registerCandidateCheck({ ...request, immutable: { [name]: sha(oracle) } })).toThrow()
})

test("return observations require a pinned caller, a receipt and an ordinary unittest comparison", () => {
  const request = {...plan("/tmp/project"), file: "meter.py", command: "python3 -m unittest check_meter",
    immutable: {"check_meter.py": sha("caller")}}
  const assertion = {file: "check_meter.py", line: 9, receipt: "/tmp/check-results"}
  const token = registerCandidateCheck({...request, returnAssertion: assertion})
  expect(claimCandidateCheck(token, request).returnAssertion).toEqual(assertion)
  for (const invalid of [{...assertion, file: "other.py"}, {...assertion, line: 0},
      {...assertion, line: 16385}, {...assertion, receipt: ""}])
    expect(() => registerCandidateCheck({...request, returnAssertion: invalid})).toThrow()
  expect(() => registerCandidateCheck({...request, returnAssertion: assertion, traceMissingException: true})).toThrow()
})

test("expired one-use grants free their bounded registry slots", () => {
  const request = plan("/tmp/project")
  const start = performance.now() + 600_000
  const clock = spyOn(performance, "now").mockReturnValue(start)
  try {
    const tokens = Array.from({ length: 64 }, () => registerCandidateCheck(request))
    expect(() => registerCandidateCheck(request)).toThrow("Too many")
    clock.mockReturnValue(start + 300_001)
    expect(() => claimCandidateCheck(tokens[0], request)).toThrow("No matching")
    const fresh = registerCandidateCheck(request)
    expect(claimCandidateCheck(fresh, request).file).toBe(request.file)
  } finally {
    clock.mockRestore()
  }
})

async function box(allowed: (file: string) => boolean = () => true) {
  const root = await mkdtemp(path.join(tmpdir(), "candidate-check-test-"))
  const request = plan(root)
  const source = path.join(root, request.file)
  const pin = path.join(root, "check.cjs")
  await writeFile(source, text)
  await chmod(source, 0o744)
  await writeFile(pin, oracle)
  const dir = await directory(root)
  const stop = new AbortController()
  const stage = await projection(dir, stop.signal, allowed)
  const fd = stage.handle.fd
  return {
    request,
    source,
    fd,
    dir,
    stop,
    target: `/proc/self/fd/${fd}/data.js`,
    oracle: `/proc/self/fd/${fd}/check.cjs`,
    async [Symbol.asyncDispose]() {
      await stage[Symbol.asyncDispose]()
      await dir[Symbol.asyncDispose]()
      await rm(root, { recursive: true, force: true })
    },
  }
}

test.if(process.platform === "linux")("a non-unittest compile failure keeps its middle diagnostic and full log path", async () => {
  await using b = await box()
  const output = ["compiling widgets", ".".repeat(6500), "lib/widget.cc:35: error: mismatched arguments",
    ".".repeat(6500), "build finished with status 1"].join("\n")
  const rows = await evaluateCandidateCheck(b.request, b.fd, async () => ({
    exit: 1, output, outputPath: "/logs/compile.log",
  }), b.stop.signal)
  const result = rows[0].original
  const message = candidateDiagnostic(b.request.root, result)
  expect(message).toContain("compiling widgets")
  expect(message).toContain("widget.cc:35: error: mismatched arguments")
  expect(message).toContain("build finished with status 1")
  expect(message.length).toBeLessThanOrEqual(1100)
  expect(result.outputPath).toBe("/logs/compile.log")
})

test.if(process.platform === "linux")("a bounded output preserves UTF-8 boundaries and accounts for its excerpt separator", async () => {
  await using b = await box()
  const output = "x".repeat(999) + "\u{1f642}".repeat(1350)
  const [row] = await evaluateCandidateCheck(b.request, b.fd, async () => ({exit: 1, output}), b.stop.signal)
  expect(Buffer.byteLength(row.original.output)).toBeLessThanOrEqual(4000)
  expect(row.original.output).toContain("\n...\n")
  expect(row.original.output).not.toContain("\ufffd")
  expect(row.original.output.endsWith("\u{1f642}")).toBe(true)
})

test.if(process.platform === "linux")("private checks retain each pinned failure and its own full output receipt", async () => {
  await using b = await box()
  const cases = [
    ["test_one", "north", "south"],
    ["test_two", "first", "second"],
  ]
  const logs = ["one.log", "two.log", "three.log"]
  const blocks = cases.map(([name, actual, expected], i) => [
    "FAIL: " + name + " (suite.Example)", "------", "Traceback (most recent call last):",
    '  File "' + path.join(b.request.root, "check.cjs") + '", line ' + (i + 8) + ", in " + name,
    "    self.assertEqual(current, desired)",
    "AssertionError: " + actual + " != " + expected, "long diff detail\n".repeat(360),
  ].join("\n"))
  const output = blocks.join("\n") + "\nRan 2 tests in 0.20s\n\nFAILED (failures=2)\n"
  let calls = 0
  const rows = await evaluateCandidateCheck(b.request, b.fd, async () => ({
    exit: 1, output, outputPath: logs[calls++],
  }), b.stop.signal)
  expect(rows.map(row => row.original.outputPath)).toEqual(logs)
  for (const { original } of rows) {
    expect(Buffer.byteLength(original.output)).toBeLessThanOrEqual(4000)
    expect(original.unit?.failures).toEqual(["test_one (suite.Example)", "test_two (suite.Example)"])
    const diagnostic = candidateDiagnostic(b.request.root, original)
    expect(diagnostic.length).toBeLessThan(1800)
    expect(diagnostic).toContain("check.cjs:8")
    expect(diagnostic).toContain("north != south")
    expect(diagnostic).toContain("check.cjs:9")
    expect(diagnostic).toContain("first != second")
  }
})

test.if(process.platform === "linux")(
  "checks original then supplemental, stops at first full pass and restores original inode and permissions",
  async () => {
    await using b = await box()
    const before = await stat(b.target)
    const calls: string[] = []
    const result = await evaluateCandidateCheck(
      { ...b.request, instrumentation: "undefined-behavior" },
      b.fd,
      async ({ supplemental }) => {
        const content = await readFile(b.target, "utf8")
        expect(await readFile(b.source, "utf8")).toBe(text)
        expect((await stat(b.target)).mode).toBe(before.mode)
        calls.push(content + "/" + supplemental)
        return { exit: content === "candidate one" ? 1 : 0, output: "x".repeat(10000) }
      },
      b.stop.signal,
    )
    expect(calls).toEqual(["candidate one/false", "candidate two/false", "candidate two/true"])
    expect(result.map((r) => [r.index, r.original.exit, r.supplemental?.exit])).toEqual([
      [0, 1, undefined],
      [1, 0, 0],
    ])
    expect(Buffer.byteLength(result[0].original.output)).toBeLessThanOrEqual(4000)
    expect(await readFile(b.target, "utf8")).toBe(text)
    expect((await stat(b.target)).ino).toBe(before.ino)
  },
)

test.if(process.platform === "linux")(
  "never stages candidates with stale, missing or aliased targets and public inputs",
  async () => {
    await using b = await box()
    let calls = 0
    const run = async () => {
      calls++
      return { exit: 0, output: "" }
    }
    const check = (p: CandidateCheckPlan = b.request, fd = b.fd) => evaluateCandidateCheck(p, fd, run, b.stop.signal)
    await expect(check(b.request, b.dir.handle.fd)).rejects.toThrow("disposable projection")
    await expect(check({ ...b.request, baseHash: sha("other") })).rejects.toThrow("checkpoint changed")
    const changed = Buffer.from(oracle)
    changed[changed.length - 1] = 1
    await writeFile(b.oracle, changed)
    await expect(check()).rejects.toThrow("checkpoint changed")
    await writeFile(b.oracle, oracle)
    await unlink(b.target)
    await symlink(b.source, b.target)
    await expect(check()).rejects.toThrow()
    await unlink(b.target)
    await link(b.source, b.target)
    await expect(check()).rejects.toThrow()
    await using excluded = await box((file) => !file.endsWith("/data.js"))
    await expect(check(excluded.request, excluded.fd)).rejects.toThrow()
    expect(calls).toBe(0)
    expect(await readFile(b.source, "utf8")).toBe(text)
  },
)

test.if(process.platform === "linux")(
  "a supplemental failure advances and cancellation or command errors restore the private source",
  async () => {
    await using b = await box()
    const request = { ...b.request, instrumentation: "undefined-behavior" as const }
    const result = await evaluateCandidateCheck(
      request,
      b.fd,
      async ({ supplemental }) => ({
        exit: supplemental && (await readFile(b.target, "utf8")) === "candidate one" ? null : 0,
        output: "",
      }),
      b.stop.signal,
    )
    expect(result.map((row) => row.supplemental?.exit)).toEqual([null, 0])
    await expect(
      evaluateCandidateCheck(
        request,
        b.fd,
        async () => {
          throw new Error("worker failed")
        },
        b.stop.signal,
      ),
    ).rejects.toThrow("worker failed")
    expect(await readFile(b.target, "utf8")).toBe(text)
    await expect(
      evaluateCandidateCheck(
        request,
        b.fd,
        async () => {
          b.stop.abort(new Error("cancelled"))
          return { exit: 0, output: "" }
        },
        b.stop.signal,
      ),
    ).rejects.toThrow("cancelled")
    expect(await readFile(b.target, "utf8")).toBe(text)
    expect(await readFile(b.source, "utf8")).toBe(text)
  },
)

test.if(process.platform === "linux")(
  "rejects overlapping evaluators and checks a worker's reported pass against the pinned inputs",
  async () => {
    await using b = await box()
    await expect(
      evaluateCandidateCheck(
        b.request,
        b.fd,
        async () => {
          await expect(
            evaluateCandidateCheck(b.request, b.fd, async () => ({ exit: 0, output: "" }), b.stop.signal),
          ).rejects.toThrow("exclusive disposable projection")
          await writeFile(b.oracle, "different public verifier")
          return { exit: 0, output: "worker reported success" }
        },
        b.stop.signal,
      ),
    ).rejects.toThrow("checkpoint changed")
    expect(await readFile(b.target, "utf8")).toBe(text)
    expect(await readFile(b.source, "utf8")).toBe(text)
    expect(await readFile(path.join(b.request.root, "check.cjs"))).toEqual(oracle)
  },
)

test("a new private comparison receives only results from the same checked file and revision", () => {
  const receipt = {tree:"tree-a", file:"palette.py", sha:"source-a", evidence:"candidate shade returned 4, expected 6"}
  expect(comparisonFeedback(receipt, "tree-a", "palette.py", "source-a")).toContain(receipt.evidence)
  expect(comparisonFeedback(receipt, "tree-b", "palette.py", "source-a")).toBe("")
  expect(comparisonFeedback(receipt, "tree-a", "palette.py", "source-b")).toBe("")
  expect(comparisonFeedback(receipt, "tree-a", "other.py", "source-a")).toBe("")
  expect(comparisonFeedback(undefined, "tree-a", "palette.py", "source-a")).toBe("")
})
