import { expect, spyOn, test } from "bun:test"
import { createHash } from "node:crypto"
import { chmod, link, mkdtemp, readFile, rm, stat, symlink, unlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import {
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
