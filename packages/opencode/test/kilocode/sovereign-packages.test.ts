import { expect, spyOn, test } from "bun:test"
import { createHash } from "node:crypto"
import { mkdir, open, readFile, readdir, writeFile } from "node:fs/promises"
import path from "node:path"
import { Effect } from "effect"
import { run as sandbox, type Profile } from "@kilocode/sandbox"
import * as workspace from "@kilocode/sandbox"
import { authorizeRegistry, initializerRetry, packageCommand, packageOutput, validatePackageOutput } from "@/kilocode/sovereign/packages"
import { BackgroundProcess } from "@/kilocode/background-process"
import { MessageID, SessionID } from "@/session/schema"
import { bash } from "@/kilocode/sovereign/process"
import { provideTestInstance } from "../fixture/fixture"
import { sovereign } from "@opencode-ai/core/kilocode/sovereign"
import * as network from "@/kilocode/sandbox/network"
import type { Tool } from "@/tool/tool"
import { checkContract } from "@/kilocode/sovereign/check-contract"
import { advancedPublicUnit, lostPublicAssertions, type PublicUnitLocations } from "@/kilocode/sovereign/edit-build"

test("a refused initializer quotes only a command and directory paired by the user", () => {
  const root = path.resolve("example")
  const command = "npm create notebook@2 . -- --layout grid"
  const attempted = packageCommand(command + " --destination copied", root)!
  const task = "From labs/summer, run " + command + ", then install the dependencies."
  expect(initializerRetry(task, root, attempted)).toEqual({ command, workdir: path.join("labs", "summer") })
  expect(initializerRetry(task + " From labs/winter run " + command + ".", root, attempted)).toBeUndefined()
  expect(initializerRetry("Use " + command + " in some project.", root, attempted)).toBeUndefined()
  expect(initializerRetry(task.replace("labs/summer", "../outside"), root, attempted)).toBeUndefined()
  expect(initializerRetry(task.replace("labs/summer", ".git"), root, attempted)).toBeUndefined()
  expect(initializerRetry(task.replace("grid,", "grid && other,"), root, attempted)).toBeUndefined()
  expect(initializerRetry(task.replace("grid,", "grid,other,"), root, attempted)).toBeUndefined()
  expect(initializerRetry(task, root, { ...attempted, cwd: path.join(root, "labs/summer") })).toBeUndefined()
})

test("inspected browser errors retain the public locator and failing call", async () => {
  const script = 'const item = page.getByRole("button", {name:"Save"})\nawait item.waitFor()'
  const check = await checkContract(
    "node ui.cjs",
    "locator.waitFor: Timeout exceeded.\n    at main (/app/ui.cjs:2:6) {\n  name: 'TimeoutError'\n}",
    "/app",
    async (file) => (file === "ui.cjs" ? script : undefined),
  )
  expect(check?.sites.map((s) => [s.line, s.text])).toEqual([
    [2, "await item.waitFor()"],
    [1, 'const item = page.getByRole("button", {name:"Save"})'],
  ])
})

test("Node runtime carets and EOF locations reference observed candidate source", async () => {
  const read = async (name: string) => (name === "unit.mjs" ? "export function unit() {\n  return unit()\n" : undefined)
  const caret =
    "# Exception in PromiseRejectCallback:\n# file:///app/unit.mjs:2\n#   return unit()\n#          ^\n# RangeError: Maximum call stack size exceeded\n# Subtest: sample"
  const runtime = await checkContract("node --test check.mjs", caret, "/app", read)
  expect(runtime?.sites).toEqual([{ file: "unit.mjs", line: 2, text: "return unit()" }])
  expect(runtime?.parser).toBeUndefined()
  const eof = "# file:///app/unit.mjs:4\n# SyntaxError: Unexpected end of input"
  const result = await checkContract("node --test check.mjs", eof, "/app", read)
  expect(result?.endOfInput).toEqual({ file: "unit.mjs", line: 4 })
  expect(result?.sites.map((s) => s.text)).toEqual(["export function unit() {", "return unit()", ""])
  expect(result?.parser).toBeUndefined()
  expect(await checkContract("node --test check.mjs", eof.replace("/app/", "/other/"), "/app", read)).toBeUndefined()
})

test("a nullish method receiver identifies its public factory binding and scoped declaration", async () => {
  const files: Record<string, string> = {
    "check.mjs": "import {make as build} from './unit.mjs'\nconst unit = build()\nunit.open()",
    "unit.mjs": "export function make() {}",
  }
  const result = await checkContract(
    "node check.mjs",
    "TypeError: Cannot read properties of undefined (reading 'open')\n    at /app/check.mjs:3:1",
    "/app",
    async (name) => files[name],
  )
  expect(result?.sites.map((s) => s.text)).toEqual(["unit.open()", "const unit = build()", "export function make() {}"])
})

test("a checked receiver includes its producer, returned value and separate runtime errors", async () => {
  const files: Record<string, string> = {
    "check.mjs": "import {make as open} from './channel.mjs'\nconst channel = open()\nchannel.activate()",
    "channel.mjs": [
      "export async function make() {",
      "  const channel = obtain()",
      "  const nested = () => { return secret }",
      "  await channel.activate()",
      "  return channel",
      "}",
    ].join("\n"),
  }
  const result = await checkContract(
    "node --test check.mjs",
    [
      "  error: 'channel.activate is not a function'",
      "    at /app/check.mjs:3:1",
      "  error: 'listen EADDRINUSE: address in use'",
    ].join("\n"),
    "/app",
    async (name) => files[name],
  )
  expect(result?.producer?.map((s) => s.line)).toEqual([1, 2, 4, 5])
  expect(result?.errors).toContain("error: 'listen EADDRINUSE: address in use'")
})

test("a public assertion carries deduplicated logged exceptions from its scoped implementation", async () => {
  const opened: string[] = []
  const sources: Record<string, string> = { "unit.mjs": "const stat = missing()", "check.mjs": "assert.equal(value,2)" }
  const trace = [
    "# Failure updating record: ReferenceError: missing is not defined",
    "#     at file:///app/unit.mjs:1:14",
  ]
  const result = await checkContract(
    "node --test check.mjs",
    [
      ...trace,
      ...trace,
      "# Side problem: Error: foreign frame",
      "#     at file:///elsewhere/private.mjs:1:1",
      "  error: 'Expected values to be strictly equal:'",
      "    at /app/check.mjs:1:1",
    ].join("\n"),
    "/app",
    async (name) => {
      opened.push(name)
      return sources[name]
    },
  )
  expect(result?.runtime?.map(({ column, context, ...diagnostic }) => diagnostic)).toEqual([
    {
      failure: "ReferenceError: missing is not defined",
      site: { file: "unit.mjs", line: 1, text: "const stat = missing()" },
    },
  ])
  expect(result?.runtime?.[0].column).toBe(14)
  expect(result?.runtime?.[0].context).toBeUndefined()
  expect(opened).not.toContain("../elsewhere/private.mjs")
})

test("an unbound use and a same-named function parameter retain their distinct lexical scopes", async () => {
  const file = "consume(target)\nexport function start({target}) {\n  return target\n}"
  const result = await checkContract(
    "node --test check.mjs",
    "  error: 'target is not defined'\n    at /app/unit.mjs:1:2",
    "/app",
    async (p) => (p === "unit.mjs" ? file : undefined),
  )
  expect(result?.runtime?.[0].context?.parameterBindings).toEqual([
    {
      file: "unit.mjs",
      line: 2,
      text: "export function start({target}) {",
      name: "target",
      start: 2,
      end: 4,
      containsFailure: false,
    },
  ])
  expect(result?.runtime?.[0].site.line).toBe(1)
})

test("a scoped check preserves bracketed native errors and only credits earlier direct awaited statements", async () => {
  const file =
    "async function task() {\n  await open()\n  if (flag) await optional()\n  expectSomething()\n  await finish()\n}"
  const result = await checkContract(
    "node --test check.mjs",
    [
      "# Save failed: [Error: ENOENT: no such file or directory, rename '/tmp/first' -> '/tmp/end'] {",
      "# Save failed: [Error: ENOENT: no such file or directory, rename '/tmp/second' -> '/tmp/end'] {",
      "  error: 'Expected values to be strictly equal:'",
      "    at /app/check.mjs:5:3",
    ].join("\n"),
    "/app",
    async (name) => (name === "check.mjs" ? file : undefined),
  )
  expect(result?.errors?.filter((m) => m.includes("ENOENT"))).toHaveLength(1)
  expect(result?.errors?.join(" ")).toContain("rename '/tmp/first'")
  expect(result?.progress?.steps.map((s) => s.text)).toEqual(["await open()"])
})

test("repeated statements in a public check keep distinct, stable progress IDs", async () => {
  const source = ["async function inspect() {", "  await sample()", "  assert.ok(first)",
    "  await sample()", "  assert.ok(second)", "}"].join("\n")
  const progressAt = async (line: number) => {
    const output = "  error: 'Expected values to be strictly equal:'\n    at /app/check.mjs:" + line + ":3"
    const check = await checkContract("node --test check.mjs", output, "/app",
      async (file) => file === "check.mjs" ? source : undefined)
    return check?.progress?.steps.filter(step => step.text === "await sample()").map(step => step.id) ?? []
  }
  const first = await progressAt(3)
  const both = await progressAt(5)
  expect(first).toHaveLength(1)
  expect(both[0]).toBe(first[0])
  expect(new Set(both).size).toBe(2)
  expect(await progressAt(5)).toEqual(both)
})

test("a failed public assertion includes its setup helper and the matching scoped factory", async () => {
  const sources: Record<string, string> = {
    "check.mjs": [
      "import {openStore as build} from './store.mjs'",
      "const target = join(directory, 'fixture.json')",
      "async function reopen() {",
      "  store = build({target})",
      "}",
      "await reopen()",
      "const observed = store.read()",
      "assert.deepEqual(observed, [5])",
    ].join("\n"),
    "store.mjs": "export function openStore(options) {\n  const data = options.data\n  return memory(data)\n}",
  }
  const output =
    "not ok 1 - opens prior result\n  error: expected data\n  expected: 5\n  actual: 0\n    at /app/check.mjs:8:1"
  const result = await checkContract("node --test check.mjs", output, "/app", async (file) => sources[file])
  expect(result?.setup?.map((s) => s.text)).toEqual(
    expect.arrayContaining([
      "const target = join(directory, 'fixture.json')",
      "store = build({target})",
      "await reopen()",
      "const observed = store.read()",
      "export function openStore(options) {",
      "const data = options.data",
    ]),
  )
})

test.if(!!process.env.SOVEREIGN_WORKSPACE_SOCKET)(
  "registered checks receive individual approvals and report contract evidence from their actual inputs",
  async () => {
    await using project = await packageOutput()
    const commands = ["node --test check.mjs", "node second.mjs"]
    const script = [
      'import { test } from "node:test"',
      'import { createMailbox as build } from "./mailbox.mjs"',
      'test("uses the mailbox", () => {',
      "  const box = build()",
      "  box.take()",
      "})",
    ].join("\n")
    await writeFile(path.join(project.root, "check.mjs"), script)
    await writeFile(
      path.join(project.root, "mailbox.mjs"),
      "export async function createMailbox() { return { take() {} } }",
    )
    await writeFile(path.join(project.root, "second.mjs"), 'console.log("verified")')
    await writeFile(
      path.join(project.root, "sovereign.verify.json"),
      JSON.stringify({ success: { test: commands[0], browser: commands[1] } }),
    )
    await provideTestInstance({
      directory: project.root,
      fn: async () => {
        const approved: string[] = []
        let deny: string | undefined
        const ctx: Tool.Context = {
          agent: "code",
          sessionID: SessionID.descending(),
          messageID: MessageID.ascending(),
          messages: [],
          abort: AbortSignal.timeout(30_000),
          metadata: () => Effect.void,
          ask: (request) => {
            const cmd = String(request.metadata.command)
            approved.push(cmd)
            return cmd === deny ? Effect.die("Denied") : Effect.void
          },
          filesystem: { root: project.root, read: () => true, choose: () => Effect.succeed("") },
          extra: { canSeparateVerification: () => true },
        }
        const execute = () => Effect.runPromise(bash(project.root, { command: commands.join(" && ") }, ctx))
        const failed = await execute()
        expect(approved).toEqual([commands[0]])
        expect(failed.metadata.exit).not.toBe(0)
        expect(failed.metadata).toMatchObject({ checks: [{
          command: commands[0], exit: failed.metadata.exit, diagnostic: expect.stringMatching(/box\.take|TypeError/),
        }] })
        expect(failed.output).toContain("check.mjs:5 box.take()")
        expect(failed.output).toContain("check.mjs:4 const box = build()")
        expect(failed.output).toContain("mailbox.mjs:1 export async function createMailbox()")
        await writeFile(
          path.join(project.root, "mailbox.mjs"),
          "export function createMailbox() { return { take() {} } }",
        )
        deny = commands[0]
        approved.length = 0
        await expect(execute()).rejects.toThrow()
        expect(approved).toEqual([commands[0]])
        deny = undefined
        approved.length = 0
        const passed = await execute()
        expect(approved).toEqual(commands)
        expect(passed.metadata.exit).toBe(0)
        expect(passed.output).toContain("verified")
        deny = commands[1]
        approved.length = 0
        await expect(execute()).rejects.toThrow()
        expect(approved).toEqual(commands)
        ctx.extra!.canSeparateVerification = () => false
        deny = commands.join(" && ")
        approved.length = 0
        await expect(execute()).rejects.toThrow()
        expect(approved).toEqual([deny])
        ctx.extra!.canSeparateVerification = () => true
        const unknown = commands[0] + " && node other.mjs"
        deny = unknown
        approved.length = 0
        await expect(Effect.runPromise(bash(project.root, { command: unknown }, ctx))).rejects.toThrow("No command ran")
        expect(approved).toEqual([])
        const shellSearch = "grep -n 'createMailbox' " + path.join(project.root, "mailbox.mjs")
        ctx.extra!.canSuggestInspection = () => true
        await expect(Effect.runPromise(bash(project.root, { command: shellSearch }, ctx))).rejects.toThrow(
          "native grep",
        )
        expect(approved).toEqual([])
        deny = shellSearch
        for (const command of ["cat mailbox.mjs", "head -n 5 mailbox.mjs"]) {
          await expect(Effect.runPromise(bash(project.root, { command }, ctx))).rejects.toThrow("native read")
          expect(approved).toEqual([])
        }
        ctx.extra!.canSuggestInspection = () => false
        await expect(Effect.runPromise(bash(project.root, { command: shellSearch }, ctx))).rejects.toThrow()
        expect(approved).toEqual([shellSearch])
      },
    })
  },
)

// Without a verifier service, launch only the named test driver on the production projection.
function projectedVerifier(root: string, file: string) {
  if (process.env.SOVEREIGN_WORKSPACE_SOCKET) return
  return spyOn(workspace, "workspaceCommand").mockImplementation(request => {
    expect(request).toEqual({ op: "verify", args: [file], projectedCwd: root })
    return { executable: process.execPath, args: ["/proc/self/fd/3/" + file] }
  })
}

type ReadingCheck = (expression: string) => Promise<PublicUnitLocations>

async function withReadingCheck(caller: string, run: (check: ReadingCheck) => Promise<void>) {
  await using project = await packageOutput()
  const file = "test_reading.py"
  const command = "python3 -m unittest test_reading"
  const manifest = JSON.stringify({success: {test: command}})
  const pins: Record<string, string> = {}
  for (const [name, content] of Object.entries({ [file]: caller, "sovereign.verify.json": manifest })) {
    await writeFile(path.join(project.root, name), content)
    pins[name] = createHash("sha256").update(content).digest("hex")
  }
  // The service mounts fd 3 at the logical project path. Locally compile the
  // same projected caller with that filename so unittest reports its real lines.
  using transport = process.env.SOVEREIGN_WORKSPACE_SOCKET ? undefined : spyOn(workspace, "workspaceCommand").mockImplementation(request => {
    expect(request).toEqual({op: "bash", command, projectedCwd: project.root})
    return {executable: "/usr/bin/python3", args: ["-I", "-B", "-c", [
      "import os, sys, unittest",
      "from pathlib import Path",
      "os.fchdir(3)",
      "sys.path.insert(0, os.getcwd())",
      "caller = Path(sys.argv.pop())",
      "exec(compile(Path(caller.name).read_bytes(), str(caller), 'exec'))",
      "unittest.main()",
    ].join("\n"), path.join(project.root, file)]}
  })
  await provideTestInstance({ directory: project.root, fn: async () => {
    const ctx: Tool.Context = {
      agent: "code", sessionID: SessionID.descending(), messageID: MessageID.ascending(), messages: [],
      abort: new AbortController().signal, metadata: () => Effect.void,
      filesystem: { root: project.root, read: () => true, choose: () => Effect.succeed("") },
      extra: { immutableInputs: pins },
      ask: request => { expect(request.patterns).toEqual([command]); return Effect.void },
    }
    await run(async expression => {
      await writeFile(path.join(project.root, "reading.py"), "def sample(n):\n    return " + expression + "\n")
      const {metadata} = await Effect.runPromise(bash(project.root, {command}, ctx))
      expect(metadata.exit).toBe(1)
      const output = await readFile(metadata.outputPath, "utf8")
      const locations: PublicUnitLocations = metadata.unitLocations
      for (const [name, site] of Object.entries(locations)) {
        expect(output).toContain(site.kind + ": " + name)
        expect(site.progress).toMatchObject({command, callerHash: pins[file]})
      }
      return locations
    })
  } })
}

test.skipIf(process.platform !== "linux")("public unittest receipts distinguish errors before and after a reached assertion", async () => {
  await withReadingCheck([
    "import unittest, reading",
    "class Reading(unittest.TestCase):",
    "    def test_sample(self):",
    "        value = reading.sample(",
    "            1",
    "        )",
    "        self.assertEqual(value, 2)",
    "        reading.sample(",
    "            0",
    "        )",
  ].join("\n"), async verify => {
    const check = async (expression: string, kind: string, line: number) => {
      const locations = await verify(expression)
      expect(Object.values(locations)).toMatchObject([{kind, file: "test_reading.py", line}])
      return locations
    }
    const prior = await check("n", "FAIL", 7)
    const earlier = await check("2 // (n - 1)", "ERROR", 4)
    expect(advancedPublicUnit(earlier, prior)).toBe(true)
    expect(advancedPublicUnit(prior, earlier)).toBe(false)
    const later = await check("2 // n", "ERROR", 8)
    expect(advancedPublicUnit(later, prior)).toBe(false)
    expect(advancedPublicUnit(prior, later)).toBe(true)
  })
})

test.skipIf(process.platform !== "linux")("a completed assertion lost in another case takes precedence over progress", async () => {
  await withReadingCheck([
    "import unittest, reading",
    "class Reading(unittest.TestCase):",
    "    def test_first(self):",
    "        self.assertEqual(reading.sample(0), 2)",
    "        self.assertEqual(reading.sample(1), 1)",
    "    def test_second(self):",
    "        value = reading.sample(1)",
    "        self.assertEqual(value, 1)",
    "        self.assertEqual(reading.sample(0), 2)",
  ].join("\n"), async check => {
    const prior = await check("[0, 1][n]")
    const current = await check("[2][n]")
    expect(Object.values(prior).map(site => site.kind)).toEqual(["FAIL", "FAIL"])
    expect(Object.values(current).map(site => site.kind)).toEqual(["ERROR", "ERROR"])
    expect(lostPublicAssertions(current, prior)).toEqual(["test_reading.py:4"])
    expect({lost: lostPublicAssertions(prior, current), advanced: advancedPublicUnit(prior, current)})
      .toEqual({lost: ["test_reading.py:8"], advanced: false})
  })
})

test.skipIf(process.platform !== "linux")("public check observations distinguish equal-length failures beyond the preview", async () => {
  await using project = await packageOutput()
  const command = "node check.cjs"
  const prefix = ".".repeat(128 * 1024) + "\n"
  const sources = {
    "sovereign.verify.json": JSON.stringify({ success: { test: command } }),
    "check.cjs": [
      'const fs = require("node:fs")',
      'const reading = fs.readFileSync(__dirname + "/reading.txt", "utf8")',
      'process.stdout.write(".".repeat(128 * 1024) + "\\nUnexpected " + reading + "\\n")',
      'process.exitCode = 1',
    ].join("\n"),
  }
  for (const [name, content] of Object.entries(sources)) await writeFile(path.join(project.root, name), content)
  const immutableInputs = Object.fromEntries(Object.entries(sources).map(([name, content]) =>
    [name, createHash("sha256").update(content).digest("hex")]))
  using transport = projectedVerifier(project.root, "check.cjs")
  await provideTestInstance({ directory: project.root, fn: async () => {
    const ctx: Tool.Context = {
      agent: "code", sessionID: SessionID.descending(), messageID: MessageID.ascending(), messages: [],
      abort: new AbortController().signal, metadata: () => Effect.void,
      filesystem: { root: project.root, read: () => true, choose: () => Effect.succeed("") },
      extra: { immutableInputs },
      ask: request => { expect(request.patterns).toEqual([command]); return Effect.void },
    }
    const check = async (reading: string) => {
      await writeFile(path.join(project.root, "reading.txt"), reading)
      const { metadata, output } = await Effect.runPromise(bash(project.root, { command }, ctx))
      const receipt = prefix + "Unexpected " + reading + "\n"
      expect(metadata).toMatchObject({ exit: 1, truncated: true, byteLength: Buffer.byteLength(receipt) })
      expect(await readFile(metadata.outputPath, "utf8")).toBe(receipt)
      expect(output).not.toContain("Unexpected " + reading)
      expect(metadata.publicObservation).toEqual(expect.any(String))
      return metadata
    }
    const first = await check("east")
    const changed = await check("west")
    expect(changed.publicObservation).not.toBe(first.publicObservation)
    const repeated = await check("west")
    expect(repeated.outputPath).not.toBe(changed.outputPath)
    expect(repeated.publicObservation).toBe(changed.publicObservation)
  } })
})

test.skipIf(process.platform !== "linux").each([0, 128 * 1024])("an approved check deadline retains output while a caller abort cancels (%i padding bytes)", async (padding) => {
  await using project = await packageOutput()
  const command = "node pending.cjs"
  const diagnostic = "public palette comparison failed\n"
  const receipt = diagnostic + ".".repeat(padding) + "end of readings\n"
  await writeFile(path.join(project.root, "pending.cjs"), [
    'const fs = require("node:fs")',
    `fs.writeFileSync(2, ${JSON.stringify(diagnostic)} + ".".repeat(${padding}) + "end of readings\\n")`,
    "setInterval(() => {}, 1000)",
  ].join("\n"))
  await writeFile(path.join(project.root, "sovereign.verify.json"), JSON.stringify({success: {test: command}}))
  using transport = projectedVerifier(project.root, "pending.cjs")
  await provideTestInstance({directory: project.root, fn: async () => {
    const approved: string[] = []
    const ctx: Tool.Context = {
      agent: "code", sessionID: SessionID.descending(), messageID: MessageID.ascending(), messages: [],
      abort: new AbortController().signal, metadata: () => Effect.void,
      filesystem: {root: project.root, read: () => true, choose: () => Effect.succeed("")},
      ask: request => { approved.push(request.patterns[0]); return Effect.void },
    }
    const result = await Effect.runPromise(bash(project.root, {command, timeout: 1500}, ctx))
    expect(approved).toEqual([command])
    expect(result.metadata).toMatchObject({exit: 124, timedOut: true, timeoutMs: 1500})
    expect(result.output).toContain("public palette comparison failed")
    expect(result.output).toContain("1500 ms")
    expect(result.output).toContain(result.metadata.outputPath)
    expect(result.metadata).toMatchObject({ byteLength: Buffer.byteLength(receipt), truncated: padding > 0 })
    expect(await readFile(result.metadata.outputPath, "utf8")).toBe(receipt)
    const cancelled = new AbortController()
    const timer = setTimeout(() => cancelled.abort(), 350)
    try {
      await expect(Effect.runPromise(bash(project.root, {command, timeout: 2500}, {...ctx, abort: cancelled.signal}))).rejects.toThrow(/abort|cancel/i)
    } finally {clearTimeout(timer)}
    expect(approved).toEqual([command, command])
    const short = await Effect.runPromise(bash(project.root, {command, timeout: 1}, ctx))
    expect(short.metadata).toMatchObject({exit: 124, timedOut: true, timeoutMs: 1})
    expect(short.output).toContain(short.metadata.outputPath)
  }})
})

function profile(root: string, network: Profile["network"]): Profile {
  return {
    network,
    filesystem: { allowWrite: [{ kind: "subtree", path: root }], denyWrite: [], denyNames: ["blocked"] },
    environment: { set: {}, deny: [] },
  }
}

test("registry access requires the approved public destination in a restricted session", async () => {
  await using temp = await packageOutput()
  for (const [mode, hosts, permitted] of [
    ["deny", [], false],
    ["proxy", ["example.org"], false],
    ["proxy", ["registry.npmjs.org:443"], true],
    ["allow", [], true],
  ] as const) {
    const effect = sandbox(profile(temp.root, { mode, allowedHosts: hosts }), authorizeRegistry)
    const result = await Effect.runPromiseExit(effect)
    expect(result._tag === "Success").toBe(permitted)
  }
})

test("restricted sessions deny a listener start and retain scoped access to the Sovereign verifier", async () => {
  await using project = await packageOutput()
  const restricted = profile(project.root, { mode: "deny", allowedHosts: [] })
  const tool = network.builtin({ id: "background_process" })
  for (const action of ["start", "list", "status", "logs", "stop", "verify_parallel"]) {
    const result = await Effect.runPromiseExit(sandbox(restricted, network.tool(tool, Effect.void, action)))
    expect(result._tag === "Success").toBe(sovereign && !["start", "list"].includes(action))
  }
})

test("package publication observes the caller's sandbox, config protection, and immutable inputs", async () => {
  await using project = await packageOutput()
  const rule = profile(project.root, { mode: "deny", allowedHosts: [] })
  const auth = { root: project.root, read: () => true, packageWrite: () => true, choose: () => Effect.succeed("") }
  for (const [name, expected] of [
    ["ordinary", true],
    ["blocked", false],
    ["AGENTS.md", false],
    ["input", false],
  ] as const) {
    await using output = await packageOutput()
    await mkdir(path.join(output.root, name))
    await writeFile(path.join(output.root, name, "entry"), "generated")
    const validated = validatePackageOutput(project.root, output.root, "create", auth, project.root, {
      "input/entry": "0".repeat(64),
    })
    const result = await Effect.runPromiseExit(sandbox(rule, validated))
    expect(result._tag === "Success").toBe(expected)
  }
})

test.if(process.platform === "linux")(
  "checks confined port readiness and release through the owning worker",
  async () => {
    await using project = await packageOutput()
    await provideTestInstance({
      directory: project.root,
      fn: async (instance) => {
        const local = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() })
        const sessionID = SessionID.descending()
        try {
          await using log = await open(path.join(instance.directory, "log"), "wx+")
          await using input = await open(instance.directory)
          const info = await BackgroundProcess.startConfined(
            {
              sessionID,
              cwd: instance.directory,
              command: "npm run dev",
              ready: { port: local.port!, timeout: 2000 },
            },
            {
              command: ["/bin/sleep", "30"],
              input: input.fd,
              marker: log.fd,
              output: { fd: log.fd, path: path.join(instance.directory, "log") },
              isReady: async () => true,
              portReleased: async () => true,
            },
          )
          expect(info.ready).toBe(true)
          const result = await BackgroundProcess.stopOwned(sessionID)
          expect(result).toMatchObject([{ id: info.id, ok: true }])
        } finally {
          local.stop(true)
          await BackgroundProcess.stopSession(sessionID)
        }
      },
    })
  },
)

test.if(!!process.env.SOVEREIGN_WORKSPACE_SOCKET)(
  "publishes an approved dependency-free project lock through the worker",
  async () => {
    await using project = await packageOutput()
    await writeFile(
      path.join(project.root, "package.json"),
      JSON.stringify({ name: "qualification", version: "1.0.0" }),
    )
    await provideTestInstance({
      directory: project.root,
      fn: async () => {
        const install = (ask: () => Effect.Effect<void>) =>
          bash(
            project.root,
            { command: "npm install" },
            {
              agent: "code",
              sessionID: SessionID.descending(),
              messageID: MessageID.ascending(),
              messages: [],
              abort: AbortSignal.timeout(30_000),
              ask,
              metadata: () => Effect.void,
              filesystem: {
                root: project.root,
                read: () => true,
                packageWrite: () => true,
                choose: () => Effect.succeed(""),
              },
            },
          )
        const rule = profile(project.root, { mode: "allow", allowedHosts: [] })
        const restricted = { ...rule, filesystem: { ...rule.filesystem, denyNames: ["package-lock.json"] } }
        const denied = await Effect.runPromiseExit(
          sandbox(
            restricted,
            install(() => Effect.void),
          ),
        )
        expect(denied._tag).toBe("Failure")
        expect(await readdir(project.root)).not.toContain("package-lock.json")
        const changed = await Effect.runPromiseExit(
          install(() => Effect.promise(() => writeFile(path.join(project.root, "extra"), "new source"))),
        )
        expect(changed._tag).toBe("Failure")
        expect(await readdir(project.root)).not.toContain("package-lock.json")
        const result = await Effect.runPromise(install(() => Effect.void))
        expect(result.metadata.exit).toBe(0)
        expect(JSON.parse(await readFile(path.join(project.root, "package-lock.json"), "utf8")).name).toBe(
          "qualification",
        )
      },
    })
  },
  35_000,
)
