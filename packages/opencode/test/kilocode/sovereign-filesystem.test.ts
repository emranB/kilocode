import { expect, test } from "bun:test"
import { rejects } from "node:assert/strict"
import {
  link,
  mkdir,
  mkdtemp,
  open,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { Effect } from "effect"
import { backendSupport } from "@kilocode/sandbox"
import {
  bind,
  windowsRelative,
  type Removal,
  candidates,
  directory,
  projection,
  intent,
  readable,
  openReadable,
} from "@/kilocode/sovereign/filesystem"
import { dispatchEdit } from "@/kilocode/sovereign/stale-edit"
import { mutation } from "@/kilocode/sovereign/authorization"
import { revertedGuidance, revertedPatches, sourceCheckpoint } from "@/kilocode/sovereign/checked-source"
import { sourceDigest } from "@/kilocode/sovereign/source-edit"
import { checkSyntax, replacementRegion } from "@/kilocode/sovereign/source-syntax"
import { run } from "@/kilocode/sovereign/process"
import { MessageID, PartID, SessionID } from "@/session/schema"
import type { Tool } from "@/tool/tool"
import { InstanceRef } from "@/effect/instance-ref"
import { ProjectV2 } from "@opencode-ai/core/project"

async function fixture() {
  const base = await realpath(await mkdtemp(path.join(tmpdir(), "sovereign-auth-")))
  const root = path.join(base, "workspace")
  const outside = path.join(base, "sibling")
  await Promise.all([mkdir(root), mkdir(outside)])
  return {
    root,
    outside,
    async [Symbol.asyncDispose]() {
      await rm(base, { recursive: true, force: true })
    },
  }
}

function invoke(
  root: string,
  text: string,
  filePath: string,
  options: Partial<Omit<Tool.Context, "filesystem">> & {
    filesystem?: Partial<NonNullable<Tool.Context["filesystem"]>>
  } = {},
  id: Removal | "mkdir" | "write" | "edit" = "mkdir",
  proposal: Omit<Parameters<typeof mutation>[1], "filePath"> = { content: "replacement" },
) {
  const ctx: Tool.Context = {
    agent: "code",
    sessionID: SessionID.make("session"),
    messageID: MessageID.make("msg_test"),
    messages: [],
    abort: AbortSignal.any([]),
    metadata: () => Effect.void,
    ask: () => Effect.void,
    ...options,
    filesystem: {
      intent: intent(text),
      root,
      read: () => true,
      choose: () => Effect.die(new Error("Unexpected target question")),
      ...options.filesystem,
    },
  }
  const args = { filePath, ...proposal }
  const execute = () => mutation(id, args, ctx)
  return Effect.runPromise(
    (id === "edit" && ctx.filesystem?.editCheckpoint ? dispatchEdit(args, ctx, execute) : execute()).pipe(
      Effect.provideService(InstanceRef, {
        directory: root,
        worktree: root,
        project: { id: ProjectV2.ID.make("test"), worktree: root, time: { created: 1, updated: 1 }, sandboxes: [] },
      }),
    ),
  )
}

test.if(process.platform === "linux")("a checked restore rejects only the same native edit on identical public inputs", async () => {
  await using box = await fixture()
  await using dir = await directory(box.root)
  const file = "counter.mjs"
  const target = path.join(box.root, file)
  const driver = "caller.mjs"
  const command = "node " + driver
  const original = "export const count = 0"
  const replacement = "export const other = 2"
  const caller = [
    'import { count } from "./counter.mjs"',
    'import { readFileSync } from "node:fs"',
    'if (count !== Number(readFileSync("settings.txt", "utf8"))) throw Error("wrong count")',
    "",
  ].join("\n")
  await writeFile(target, original + "\n")
  await writeFile(path.join(box.root, driver), caller)
  const helper = path.join(box.root, "settings.txt")
  await writeFile(helper, "2")
  const session = SessionID.make("session")
  const user = MessageID.make("msg_repair")
  type Message = Tool.Context["messages"][number]
  const messages: Message[] = [{ info: { role: "user", id: user, sessionID: session } as Message["info"], parts: [] }]
  function record(tool: string, input: object, metadata: object) {
    const id = PartID.ascending()
    messages.push({
      info: { role: "assistant", parentID: user, sessionID: session } as Message["info"],
      parts: [{ id, sessionID: session, type: "tool", tool, state: { status: "completed", input, metadata } } as Message["parts"][number]],
    })
    return id
  }
  const options = { messages, filesystem: { choose: () => Effect.succeed("Authorize this target") } }
  const ctx = { messages, sessionID: session, abort: AbortSignal.any([]),
    filesystem: { root: box.root, read: () => true, packageWrite: () => true },
  } as unknown as Tool.Context
  const check = async () => {
    await using stage = await projection(dir, ctx.abort)
    const cwd = await realpath("/proc/self/fd/" + stage.handle.fd)
    const result = Bun.spawnSync(["node", driver], { cwd })
    const failure = result.stderr.toString().split("\n").find(line => /^(SyntaxError|Error):/.test(line)) ?? ""
    const saved = await sourceCheckpoint(ctx, box.root, command)!(stage.handle.fd, {
      exit: result.exitCode, outputPath: "public-test-output", contract: { failure },
    })
    record("bash", { command }, { ...saved, exit: result.exitCode })
    return saved!
  }
  const page = () => record("read", { filePath: target }, { display: {
    type: "file", path: target, lineStart: 1, lineEnd: 1, text: original,
    sourceHash: sourceDigest(Buffer.from(original + "\n")),
  } })
  const range = { startLine: 1, endLine: 1, newString: replacement }
  const exact = { oldString: original, newString: replacement }
  const edit = (proposal: Omit<Parameters<typeof mutation>[1], "filePath">) =>
    invoke(box.root, "edit file " + file, target, options, "edit", proposal)
  const write = (content: string) => invoke(box.root, "write file " + file, target, options, "write", { content })

  record("background_process", { action: "verify_parallel" }, {
    parallel: { directory: box.root, editableFiles: [file], commands: [command] },
  })
  const base = (await check()).checkedSource
  expect(base.failure).toContain("wrong count")
  page()
  const installed = await edit(range)
  const receipt = record("edit", { filePath: file, ...range }, installed.metadata)
  const failed = await check()
  expect(failed.checkedSource.failure).toMatch(/SyntaxError:.*count/)
  expect(failed.restoreChecked?.replay?.edit).toBe(receipt)
  expect(revertedPatches(messages, box.root, session)).toEqual([])
  const restore = { restoreChecked: base.files[file] }
  await rejects(invoke(box.root, "write file " + file, target, {
    ...options, ask: () => Effect.die(new Error("restore denied")),
  }, "write", restore), /restore denied/)
  expect(await readFile(target, "utf8")).toBe(replacement + "\n")
  expect(revertedPatches(messages, box.root, session)).toEqual([])
  const restored = await invoke(box.root, "write file " + file, target, options, "write", restore)
  record("write", { filePath: file, ...restore }, restored.metadata)
  const [patch] = revertedPatches(messages, box.root, session)
  const advice = revertedGuidance(patch)
  for (const text of [receipt, base.failure, failed.checkedSource.failure, replacement, "different replacement"])
    expect(advice).toContain(text)
  expect(revertedPatches(messages, box.outside, session)).toEqual([])
  expect(revertedPatches(messages, box.root, SessionID.descending())).toEqual([])
  page()
  await rejects(edit(range), /exact bytes already failed/)
  await rejects(edit(exact), /exact bytes already failed/)
  await rejects(write(replacement + "\n"), /exact bytes already failed/)
  await rejects(invoke(box.root, "edit file " + file, target, { ...options,
    ask: () => Effect.die(new Error("permission denied")),
  }, "edit", exact), /permission denied/)
  const stop = new AbortController()
  await rejects(invoke(box.root, "edit file " + file, target, { ...options, abort: stop.signal,
    ask: () => Effect.sync(() => stop.abort(new Error("stopped during approval"))),
  }, "edit", exact), /stopped during approval/)
  expect(await readFile(target, "utf8")).toBe(original + "\n")

  await edit({ ...exact, newString: "export const count = 2" })
  expect((await check()).checkedSource.exit).toBe(0)
  await writeFile(target, original + "\n")
  // External changes need no mutation receipt. Test both a changed dependency and a newly visible one.
  for (const [dependency, content] of [[helper, "3"], [path.join(box.root, "new.cfg"), "new"], [path.join(box.root, driver), caller + "// revised"]]) {
    await writeFile(dependency, content)
    await write(replacement + "\n")
    expect(await readFile(target, "utf8")).toBe(replacement + "\n")
    await writeFile(target, original + "\n")
    if (dependency === helper) await writeFile(helper, "2")
    else if (dependency === path.join(box.root, driver)) await writeFile(dependency, caller)
    else await rm(dependency)
  }
  await rejects(write(replacement + "\n"), /exact bytes already failed/)
  // Losing permission to inspect an input leaves no proof of an identical check.
  await invoke(box.root, "write file " + file, target, { ...options,
    filesystem: { ...options.filesystem, read: (absolute: string) => absolute !== helper },
  }, "write", { content: replacement + "\n" })
  expect(await readFile(target, "utf8")).toBe(replacement + "\n")
  await writeFile(target, "// external base\n")
  await write(replacement + "\n")
  await writeFile(target, original + "\n")
  messages.push({ info: { role: "user", id: MessageID.make("msg_reapply"), sessionID: session } as Message["info"],
    parts: [{ type: "text", text: "Reapply the earlier change." } as Message["parts"][number]] })
  await write(replacement + "\n")
  expect(await readFile(target, "utf8")).toBe(replacement + "\n")
})

test("explicit leaf and parent survive parsing independently", () => {
  expect(intent('Please create a new folder called "run one" inside the notes folder.')).toEqual({
    operation: "mkdir",
    leaf: "run one",
    parent: "notes",
  })
  expect(
    intent("Create `reports/today` in this workspace. Verify it exists and reply with the path in backticks.")?.leaf,
  ).toBe("reports/today")
  expect(intent("Do not create a folder called today")).toBeUndefined()
  expect(intent("Create folder result in the current directory")?.parent).toBe(".")
})

test.if(process.platform === "linux")(
  "JSX range edit preserves a neighboring tag and accepts a narrowed retry",
  async () => {
    await using box = await fixture()
    const target = path.join(box.root, "View.jsx")
    const source = [
      "export const view = <main>",
      "  <h1>Original</h1>",
      "  <p>",
      "    Details",
      "  </p>",
      "</main>",
    ].join("\n")
    const replacement = "  <h1>Revised</h1>"
    await writeFile(target, source)
    const user = MessageID.make("msg_jsx")
    const assistant = MessageID.make("msg_jsx_assistant")
    const session = SessionID.make("session")
    type Info = Tool.Context["messages"][number]["info"]
    const messages: Tool.Context["messages"] = [
      { info: { id: user, role: "user", sessionID: session } as Info, parts: [] },
      {
        info: { id: assistant, role: "assistant", parentID: user, sessionID: session } as Info,
        parts: [
          {
            type: "tool",
            tool: "read",
            id: PartID.make("prt_read_page"),
            messageID: assistant,
            sessionID: session,
            callID: "read-page",
            state: {
              status: "completed",
              input: { filePath: target },
              title: "View.jsx",
              output: source,
              time: { start: 1, end: 2 },
              metadata: {
                display: {
                  type: "file",
                  path: target,
                  lineStart: 1,
                  lineEnd: 6,
                  text: source,
                  sourceHash: sourceDigest(Buffer.from(source)),
                },
              },
            },
          },
        ],
      },
    ]
    const approvals: string[] = []
    const options = {
      messages,
      filesystem: { choose: () => Effect.succeed("Authorize this target") },
      ask: (request: Parameters<Tool.Context["ask"]>[0]) =>
        Effect.sync(() => {
          approvals.push(request.permission)
        }),
    }
    const edit = (endLine: number) =>
      invoke(box.root, "Edit file View.jsx", target, options, "edit", {
        startLine: 2,
        endLine,
        newString: replacement,
      })
    await rejects(edit(3), /would break JSX.*Expected corresponding JSX closing tag/)
    const proposal = { oldString: "<p>\n  Details\n</p>", newString: "<p>Changed</p>" }
    const mismatch = () => invoke(box.root, "Edit file View.jsx", target, options, "edit", proposal)
    await rejects(mismatch(), (error: Error) => {
      expect(error.message).toContain("lines 3-5")
      expect(JSON.parse(error.message.split("\n").at(-1)!)).toEqual({
        filePath: target, oldString: "  <p>\n    Details\n  </p>", newString: proposal.newString,
        expectedSourceHash: sourceDigest(Buffer.from(source)),
      })
      return true
    })
    expect(approvals).toEqual([])
    expect(await readFile(target, "utf8")).toBe(source)
    await edit(2)
    expect(approvals).toEqual(["edit"])
    expect(await readFile(target, "utf8")).toBe(source.replace("Original", "Revised"))
    await rejects(mismatch(), /file changed after the authorized read/)
  },
)

test("parser repair selects a unique saved replacement independently of shifted draft lines", () => {
  const saved = ["// meter", "function next(value) {", "  const step = 1", "  return value + step", "}", "next(0)"].join("\n")
  const changed = saved.replace("  const step = 1\n  return value + step", "  return value + 2")
  const draft = "// extra draft context\r\n" + changed.replaceAll("\n", "\r\n") + "\r\n("
  expect(replacementRegion("meter.mjs", saved, draft)).toEqual({ startLine: 3, endLine: 4 })
  expect(replacementRegion("meter.mjs", saved, draft.replace("next(0)", "next(1)"))).toBeUndefined()
  expect(replacementRegion("meter.mjs", saved, draft.replace("value + 2", "value + )"))).toBeUndefined()
  expect(replacementRegion("meter.mjs", saved, saved + "\n(")).toBeUndefined()
  const repeated = "next(0)\n// separator\nnext(0)"
  expect(replacementRegion("meter.mjs", repeated, repeated.replace("next(0)", "next(1)") + "\n(")).toBeUndefined()
})

test("JSX checks handle typed components, existing parse failures and other file formats", () => {
  const source = "export const Field = (value: number) => <label>{value}</label>"
  const broken = source.replace("</label>", "</input>")
  expect(() => checkSyntax("field.tsx", source, broken)).toThrow(/corresponding JSX closing tag/)
  expect(() => checkSyntax("field.tsx", broken, source)).not.toThrow()
  expect(() => checkSyntax("field.tsx", broken, broken.replace("value", "count"))).not.toThrow()
  expect(() => checkSyntax("sample.md", source, broken)).not.toThrow()
})

test.if(process.platform === "linux")(
  "a rejected module edit leaves the last parseable version available for retry",
  async () => {
    await using box = await fixture()
    const target = path.join(box.root, "handler.mjs")
    const source = "export function handle() {\n  return serve()\n}\n"
    await writeFile(target, source)
    const edit = (newString: string) =>
      invoke(box.root, "Edit file handler.mjs", target, {}, "edit", { oldString: source, newString })
    await rejects(edit("return serve()\n}\n"), /would break JavaScript.*'return' outside of function/)
    expect(await readFile(target, "utf8")).toBe(source)
    await rejects(edit("export function handle() {\n  return await serve()\n}\n"), /would break JavaScript.*await/)
    expect(await readFile(target, "utf8")).toBe(source)
    await rejects(edit(source.replace("return serve()", "export function nested() {}")), /would break JavaScript.*top level/)
    expect(await readFile(target, "utf8")).toBe(source)
    const corrected = source.replace("serve()", "serve(42)")
    await edit(corrected)
    expect(await readFile(target, "utf8")).toBe(corrected)
  },
)

test.if(process.platform === "linux")("a bulk alias rename cannot introduce a duplicate module binding", async () => {
  await using box = await fixture()
  const target = path.join(box.root, "meter.mjs")
  const source = 'import { measure as sample } from "./sensor.mjs"\nexport function measure() { return sample() }\n'
  const collision = source.replaceAll("sample", "measure")
  const approvals: string[] = []
  const options = {
    ask: (request: Parameters<Tool.Context["ask"]>[0]) => Effect.sync(() => { approvals.push(request.permission) }),
  }
  const edit = (oldString: string, newString: string) =>
    invoke(box.root, "Update meter.mjs", target, options, "edit", { oldString, newString, replaceAll: true })
  await writeFile(target, source)
  await rejects(edit("sample", "measure"), /Identifier 'measure' has already been declared/)
  const write = (content: string) => invoke(box.root, "Write file meter.mjs", target, options, "write", { content })
  await rejects(write(collision), /already been declared/)
  expect(await readFile(target, "utf8")).toBe(source)
  expect(approvals).toEqual([])
  await edit("sample", "readSensor")
  expect(approvals).toEqual(["edit"])
  expect(await readFile(target, "utf8")).toBe(source.replaceAll("sample", "readSensor"))
  await writeFile(target, collision)
  await write(source)
  expect(await readFile(target, "utf8")).toBe(source)
})

test.if(process.platform === "linux")("a whole-file edit keeps a binding imported by an immutable consumer", async () => {
  await using box = await fixture()
  const file = "prism.mjs", caller = "spectrum.mjs"
  const source = "// Public entry point\nexport function refract(light) { return light }\n"
  const consumer = 'import {\n  refract as bend\n} from "./prism.mjs"\nif (bend(3) !== 3) throw Error("spectrum")\n'
  const target = path.join(box.root, file)
  await writeFile(target, source)
  await writeFile(path.join(box.root, caller), consumer)
  const identity = await stat(target, { bigint: true })
  const approvals: string[] = []
  const options = {
    extra: { immutableInputs: { [caller]: sourceDigest(Buffer.from(consumer)) } },
    ask: (req: Parameters<Tool.Context["ask"]>[0]) => Effect.sync(() => { approvals.push(req.permission) }),
  }
  const edit = (newString: string) =>
    invoke(box.root, "Edit file prism.mjs", target, options, "edit", { oldString: source, newString })
  const fragment = "const refract = light => light + 1\n"
  // Confirm the loader regression on a separate copy of the neutral fixture.
  await writeFile(path.join(box.outside, file), fragment)
  await writeFile(path.join(box.outside, caller), consumer)
  expect(Bun.spawnSync(["node", "--check", file], { cwd: box.outside }).exitCode).toBe(0)
  const load = Bun.spawnSync(["node", caller], { cwd: box.outside })
  expect(load.exitCode).toBe(1)
  expect(load.stderr.toString()).toMatch(/does not provide an export named 'refract'/)
  const missing = /spectrum\.mjs:2.*"refract".*prism\.mjs:2/
  await rejects(edit(fragment), missing)
  await rejects(invoke(box.root, "Write file prism.mjs", target, options, "write", { content: fragment }), missing)
  expect(await readFile(target, "utf8")).toBe(source)
  expect((await stat(target, { bigint: true })).ctimeNs).toBe(identity.ctimeNs)
  expect(approvals).toEqual([])
  const alias = 'const transmit = value => value\nexport { transmit as refract }\n'
  await edit(alias)
  expect(await readFile(target, "utf8")).toBe(alias)
  expect(approvals).toEqual(["edit"])
})

test("duplicate bindings follow the JavaScript scope rules", () => {
  const before = "var amount = 1"
  expect(() => checkSyntax("meter.cjs", before, before + "; var amount")).not.toThrow()
  expect(() => checkSyntax("meter.mjs", before, before + "; { const amount = 2 }")).not.toThrow()
  const view = "export const view = <p />"
  expect(() => checkSyntax("meter.jsx", view, "const view = 1; " + view)).toThrow(/already been declared/)
})

test.if(process.platform === "linux")("checked C writes and partial edits preserve a parseable source on a stray closing brace", async () => {
  await using box = await fixture()
  const target = path.join(box.root, "scale.c")
  const source = "int scale(int value) {\n  return value;\n}\n"
  await writeFile(target, source)
  await writeFile(path.join(box.root, "sovereign.verify.json"), "{}")
  const user = MessageID.make("msg_scale")
  const session = SessionID.make("session")
  const text = "Update scale.c and run the supplied public check."
  const approvals: string[] = []
  const options = {
    messages: [{
      info: { id: user, role: "user", sessionID: session } as Tool.Context["messages"][number]["info"],
      parts: [{ type: "text" as const, text, id: PartID.make("prt_scale"), messageID: user, sessionID: session }],
    }],
    extra: { immutableInputs: { "sovereign.verify.json": sourceDigest(Buffer.from("{}")) } },
    filesystem: { choose: () => Effect.succeed("Authorize this target") },
    ask: (request: Parameters<Tool.Context["ask"]>[0]) => Effect.sync(() => { approvals.push(request.permission) }),
  }
  const broken = source + "}\n"
  const location = /unmatched top-level closing brace \(4:1\)/
  await rejects(invoke(box.root, text, target, options, "write", { content: broken }), location)
  await rejects(invoke(box.root, text, target, options, "edit", { oldString: "return value;", newString: "return value;\n}" }), location)
  expect(await readFile(target, "utf8")).toBe(source)
  expect(approvals).toEqual([])
  const fixed = source.replace("return value;", "return value + 1;")
  await invoke(box.root, text, target, options, "write", { content: fixed })
  expect(await readFile(target, "utf8")).toBe(fixed)
  expect(approvals).toEqual(["edit"])
  const anchored = { oldString: fixed, newString: fixed + "}\n" }
  await rejects(invoke(box.root, text, target, { ...options, ask: () => Effect.die(new Error("Permission denied")) },
    "edit", anchored), /Permission denied/)
  expect(await readFile(target, "utf8")).toBe(fixed)
  await invoke(box.root, text, target, options, "edit", anchored)
  expect(approvals).toEqual(["edit", "edit"])
  expect(await readFile(target, "utf8")).toBe(anchored.newString)
})

test("JavaScript checks respect CommonJS wrappers, existing incomplete source and project syntax", () => {
  for (const ext of ["js", "cjs"]) expect(() => checkSyntax("entry." + ext, "", "if (disabled) return")).not.toThrow()
  expect(() => checkSyntax("entry.js", "export {}", "export {}; return 1")).toThrow(/outside of function/)
  expect(() => checkSyntax("entry.mjs", "export {}", "export function run() {")).toThrow(/Unexpected token/)
  expect(() =>
    checkSyntax("entry.mjs", "export function run() {", "export function run() {\nif (ready) {"),
  ).not.toThrow()
  expect(() => checkSyntax("entry.js", "", "@decorate class View {}")).not.toThrow()
})

test("a misplaced clause preserves the last parseable source", () => {
  const source = "run(x => { if (x) { first() } else { second() } })"
  const proposed = source.replace("} else", "} } else")
  expect(() => checkSyntax("entry.mjs", source, proposed)).toThrow(/would break JavaScript/)
  expect(() => checkSyntax("entry.mjs", proposed, source)).not.toThrow()
  const condition = "const value = parse(input)\nif (value) use(value)"
  expect(() => checkSyntax("entry.mjs", condition, condition.replace("input)", "// omitted)"))).toThrow(/Unexpected token/)
  expect(() => checkSyntax("entry.mjs", condition, condition.replace("use(value)", "value.if()"))).not.toThrow()
  expect(() => checkSyntax("entry.mjs", source, source.replace("second()", "view.default()"))).not.toThrow()
})

test.if(process.platform === "linux")(
  "immutable input refuses a proposed mutation before target or diff approval",
  async () => {
    await using box = await fixture()
    await writeFile(path.join(box.root, "contract.js"), "original")
    const calls: string[] = []
    await rejects(
      invoke(
        box.root,
        "Implement this project.",
        "contract.js",
        {
          extra: { immutableInputs: { "contract.js": "pinned" } },
          ask: () =>
            Effect.sync(() => {
              calls.push("permission")
            }),
          filesystem: {
            choose: () =>
              Effect.sync(() => {
                calls.push("target")
                return "Authorize this target"
              }),
          },
        },
        "write",
      ),
      /specified a rule.*contract\.js/,
    )
    expect(calls).toEqual([])
    expect(await readFile(path.join(box.root, "contract.js"), "utf8")).toBe("original")
  },
)

test.if(process.platform === "linux")(
  "binds one operation and target even when every permission is auto-approved",
  async () => {
    await using box = await fixture()
    await mkdir(path.join(box.root, "nested/notes"), { recursive: true })
    const request = "Create a folder named result in notes"
    await rejects(
      invoke(box.root, request, "wrong"),
      /target wrong differs from the requested target nested\/notes\/result/,
    )
    await rejects(invoke(box.root, request, "result", {}, "write"), /operation differs/)
    const asks: string[] = []
    await invoke(box.root, request, "result", {
      ask: (req) =>
        Effect.sync(() => {
          asks.push(req.permission)
          expect(req.metadata.filepath).toBe(path.join(box.root, "nested/notes/result"))
        }),
    })
    expect(asks).toEqual(["edit", "bash"])
    expect(await readdir(path.join(box.root, "nested/notes"))).toEqual(["result"])
    expect(await readdir(box.root)).toEqual(["nested"])
  },
)

test.if(process.platform === "linux")("requires a user's target decision separately from a bash approval", async () => {
  await using box = await fixture()
  await Promise.all(["a/notes", "b/notes"].map((dir) => mkdir(path.join(box.root, dir), { recursive: true })))
  const text = "Create a directory x under notes"
  const options = {
    filesystem: {
      choose: (_: string, paths: readonly string[]) => {
        expect(paths).toEqual(["a/notes/x", "b/notes/x"])
        return Effect.succeed("b/notes/x")
      },
    },
  }
  await rejects(invoke(box.root, text, "x", { ...options, ask: () => Effect.die(new Error("Denied")) }), /Denied/)
  expect(await readdir(path.join(box.root, "b/notes"))).toEqual([])
  await invoke(box.root, text, "x", options)
  expect(await readdir(path.join(box.root, "a/notes"))).toEqual([])
  expect(await readdir(path.join(box.root, "b/notes"))).toEqual(["x"])
  await rejects(invoke(box.root, "Do some work", "invented"), /Unexpected target question/)
})

test.if(process.platform === "linux")(
  "rejects aliases, traversal, sibling roots and target swaps after approval",
  async () => {
    await using box = await fixture()
    const external = path.join(box.outside, "sentinel")
    await writeFile(external, "untouched")
    await symlink(box.outside, path.join(box.root, "alias"))
    await link(external, path.join(box.root, "hardlink"))
    for (const target of [external, "../sibling/sentinel", "alias/sentinel", "hardlink"]) {
      await rejects(bind(box.root, "write", target))
      await rejects(readable(box.root, target))
      await rejects(openReadable(box.root, target))
    }
    await mkdir(path.join(box.root, "parent"))
    await rejects(
      invoke(box.root, "Create a folder parent/new", "parent/new", {
        ask: (req) =>
          Effect.promise(async () => {
            if (req.permission !== "bash") return
            await rename(path.join(box.root, "parent"), path.join(box.root, "old"))
            await symlink(box.outside, path.join(box.root, "parent"))
          }),
      }),
      /changed/,
    )
    expect(await readdir(box.outside)).toEqual(["sentinel"])
    expect(await readFile(external, "utf8")).toBe("untouched")
  },
)

test.if(process.platform === "linux")(
  "create excludes overwrites and stale writes cannot replace another approved edit",
  async () => {
    await using box = await fixture()
    await invoke(box.root, "Create file note", "note", {}, "write")
    const original = await stat(path.join(box.root, "note"), { bigint: true })
    const identical = await invoke(box.root, "Write file note", "note", {}, "write")
    expect(identical.metadata).toMatchObject({ unchanged: true, confirmedExistingContent: true })
    expect(identical.output).toStartWith("No change.")
    expect((await stat(path.join(box.root, "note"), { bigint: true })).ino).toBe(original.ino)
    await rejects(
      invoke(
        box.root,
        "Write file note",
        "note",
        {
          ask: () => Effect.promise(() => writeFile(path.join(box.root, "note"), "concurrent change")),
        },
        "write",
      ),
      /changed/,
    )
    expect(await readFile(path.join(box.root, "note"), "utf8")).toBe("concurrent change")
    await rejects(invoke(box.root, "Create file note", "note", {}, "write"), /exists/)
    await rejects(
      invoke(box.root, "Write file note", "note", { filesystem: { read: () => false } }, "write"),
      /read policy/,
    )
    await using first = await bind(box.root, "edit", "note")
    await using second = await bind(box.root, "write", "note")
    await first.commit(Buffer.from("new"))
    await rejects(second.commit(Buffer.from("stale")), /changed/)
    expect(await readdir(box.root)).toEqual(["note"])
    expect(await readFile(path.join(box.root, "note"), "utf8")).toBe("new")
    expect(await candidates(box.root, { operation: "mkdir", leaf: "x", parent: "missing" })).toEqual([])
    await mkdir(path.join(box.root, "nested"))
    await writeFile(path.join(box.root, "nested/note"), "other")
    expect(await candidates(box.root, { operation: "write", leaf: "note" })).toEqual(["nested/note", "note"])
    await using file = await openReadable(box.root, path.join(box.root, "note"))
    expect(await file.readFile("utf8")).toBe("new")
  },
)

test("a process sees the read-only fixture or fails before its command runs", async () => {
  await using box = await fixture()
  await writeFile(path.join(box.root, "input"), "fixture")
  const supported =
    process.platform === "linux" &&
    (!!process.env.SOVEREIGN_WORKSPACE_SOCKET || backendSupport({ mode: "deny", allowedHosts: [] }).available)
  const exec = async (cmd: string) => {
    await using dir = await directory(box.root)
    return await run(dir, { op: "bash", command: cmd }, AbortSignal.timeout(5000), "session")
  }
  if (supported) {
    expect((await exec("cat input")).output.trim()).toBe("fixture")
    expect((await exec("mkdir output")).exit).not.toBe(0)
    expect((await exec("sh -c 'mkdir output'")).exit).not.toBe(0)
  } else {
    await rejects(exec("mkdir output"))
  }
  expect(await readdir(box.root)).toEqual(["input"])
  expect(await readdir(box.outside)).toEqual([])
})

test.if(process.platform === "linux")(
  "process projection excludes external aliases and read-denied files",
  async () => {
    await using box = await fixture()
    await writeFile(path.join(box.outside, "sentinel"), "external")
    await link(path.join(box.outside, "sentinel"), path.join(box.root, "linked"))
    await symlink(box.outside, path.join(box.root, "external"))
    await writeFile(path.join(box.root, "input"), "snapshot")
    await writeFile(path.join(box.root, "secret"), "hidden")
    await using dir = await directory(box.root)
    await using stage = await projection(dir, AbortSignal.timeout(5000), (file) => path.basename(file) !== "secret")
    const staged = `/proc/self/fd/${stage.handle.fd}`
    expect(await readdir(staged)).toEqual(["input"])
    await writeFile(path.join(box.root, "input"), "changed")
    expect(await readFile(path.join(staged, "input"), "utf8")).toBe("snapshot")
  },
)

test.if(process.platform === "linux" && (!!process.env.SOVEREIGN_WORKSPACE_SOCKET || !!process.env.KILO_BWRAP_PATH))(
  "confined commands and children have private scratch, no sockets or nested user namespaces and zero capabilities",
  async () => {
    await using box = await fixture()
    await mkdir(path.join(box.root, ".git"))
    await writeFile(path.join(box.root, ".git/config"), "private")
    await writeFile(path.join(box.outside, "sentinel"), "outside")
    await symlink(box.outside, path.join(box.root, "alias"))
    await writeFile(path.join(box.root, "denied"), "read policy")
    const scratch = "scratch-" + crypto.randomUUID()
    await using dir = await directory(box.root)
    const cmd = [
      "set -eu",
      `test ! -e .git && test ! -e alias && test ! -e denied && test ! -e ${box.outside}/sentinel`,
      `printf private > /tmp/${scratch} && test "$(cat /tmp/${scratch})" = private`,
      "if sh -c 'touch blocked'; then exit 1; fi",
      "if unshare --user true; then exit 2; fi",
      "grep -Eq '^CapEff:[[:space:]]*0+$' /proc/self/status",
      "grep -Eq '^Seccomp:[[:space:]]*2$' /proc/self/status",
      "grep -Eq '^NoNewPrivs:[[:space:]]*1$' /proc/self/status",
      "python3 - <<'PYTHON'",
      "import socket, errno",
      "for family in (socket.AF_INET, socket.AF_INET6, socket.AF_UNIX):",
      "    try: socket.socket(family)",
      "    except OSError as exc: assert exc.errno == errno.EPERM, exc",
      "    else: raise AssertionError(family)",
      "PYTHON",
      "echo verified",
    ].join("\n")
    const result = await run(
      dir,
      { op: "bash", command: cmd },
      AbortSignal.timeout(10000),
      "session",
      (file) => !file.endsWith("/denied"),
    )
    expect(result).toMatchObject({ exit: 0 })
    expect(result.output).toContain("verified")
    expect(await Bun.file(path.join(tmpdir(), scratch)).exists()).toBe(false)
    expect(await Bun.file(path.join(box.root, "blocked")).exists()).toBe(false)
    expect(await readFile(path.join(box.outside, "sentinel"), "utf8")).toBe("outside")
    await rejects(directory(box.root, ".git"), /Protected/)
  },
)

test.if(process.platform === "linux")("a content-bearing create request cannot approve a different file", async () => {
  await using box = await fixture()
  const prompt = "Use the write tool to create expected.txt in this workspace with exactly hello."
  await rejects(
    invoke(
      box.root,
      prompt,
      "wrong.txt",
      { filesystem: { choose: () => Effect.succeed("Authorize this target") } },
      "write",
    ),
    /requested target expected.txt/,
  )
  await rejects(
    invoke(box.root, prompt, "expected.txt", { filesystem: { choose: () => Effect.succeed("Deny") } }, "write"),
    /denied/,
  )
  expect(await readdir(box.root)).toEqual([])
})

test("Windows spelling and containment are checked before normalization", () => {
  const root = "C:/work/project"
  for (const target of [
    "../other",
    "C:/WORK/project/file",
    "C:/work/project-other/file",
    "D:/other/file",
    "C:relative",
    "/drive-root",
    "\\\\server\\share",
    "//?/C:/work/project/file",
    "//./GLOBALROOT",
    "file:stream",
    "dir./file",
    "dir /file",
    "aux.txt",
    "LPT¹.txt",
    "old~1",
    "dir/nul",
    "file*",
  ])
    expect(() => windowsRelative(root, target)).toThrow()
  expect(windowsRelative(root, "C:/work/project/sub/file")).toBe("sub\\file")
  expect(windowsRelative(root, "sub/file")).toBe("sub\\file")
  expect(() => windowsRelative("C:/", "one")).toThrow()
  expect(() => windowsRelative("//server/share", "one")).toThrow()
})

const supported = ["linux", "win32"].includes(process.platform)

test("deletion requires an explicit type and preserves the complete target", () => {
  expect(intent("delete directory test_6")).toEqual({ operation: "rmdir", leaf: "test_6", parent: undefined })
  expect(intent("remove file a/..")?.leaf).toBe("a/..")
  expect(intent("delete file note.")?.leaf).toBe("note.")
  for (const text of [
    "do not remove file one",
    "delete one",
    "delete file one and two",
    "delete file one. Verify it exists.",
  ])
    expect(intent(text)).toBeUndefined()
})

test.if(supported)("removal binds the requested operation, parent and leaf before approval", async () => {
  await using box = await fixture()
  const parent = path.join(box.root, "nested")
  await mkdir(parent)
  await writeFile(path.join(parent, "one"), "keep")
  await writeFile(path.join(parent, "two"), "keep")
  const task = "Delete file one under nested"
  await rejects(invoke(box.root, task, "two", {}, "unlink"), /target two differs from the requested target nested\/one/)
  await rejects(invoke(box.root, task, "one", {}, "rmdir"), /operation differs/)
  await rejects(invoke(box.root, task, "one", {}, "write"), /operation differs/)
  await rejects(invoke(box.root, "Delete file missing", "missing", {}, "unlink"), /No matching target/)
  await rejects(invoke(box.root, "some model prose", "nested/one", {}, "unlink"), /target question/)
  await rejects(invoke(box.root, task, "one", { abort: AbortSignal.abort() }, "unlink"))
  for (const permission of ["unlink", "edit", "bash"]) {
    await rejects(
      invoke(
        box.root,
        task,
        "one",
        {
          ask: (req) => (req.permission === permission ? Effect.die(new Error("Denied")) : Effect.void),
        },
        "unlink",
      ),
      /Denied/,
    )
  }
  expect((await readdir(parent)).sort()).toEqual(["one", "two"])
  const result = await invoke(box.root, task, "one", {}, "unlink")
  expect(result.metadata).toMatchObject({ operation: "unlink", filepath: path.join(parent, "one") })
  expect(await readdir(parent)).toEqual(["two"])
})

test.if(supported)("refuses nonempty directories, roots, protected entries, links and wrong types", async () => {
  await using box = await fixture()
  await mkdir(path.join(box.root, "box"))
  await mkdir(path.join(box.root, ".git"))
  await writeFile(path.join(box.root, "box", "child"), "inside")
  const sentinel = path.join(box.outside, "sentinel")
  await writeFile(sentinel, "outside")
  await link(sentinel, path.join(box.root, "hard"))
  await symlink(box.outside, path.join(box.root, "alias"), process.platform === "win32" ? "junction" : "dir")
  for (const [op, name] of [
    ["rmdir", "."],
    ["rmdir", ".git"],
    ["rmdir", "box"],
    ["unlink", "box"],
    ["rmdir", "box/child"],
    ["unlink", "hard"],
    ["rmdir", "alias"],
    ["unlink", "alias/sentinel"],
    ["unlink", sentinel],
    ["unlink", "../sibling/sentinel"],
  ] as const)
    await rejects(bind(box.root, op, name))
  if (process.platform === "win32") await rejects(bind(box.root, "rmdir", ".GIT"))
  expect(await readFile(sentinel, "utf8")).toBe("outside")
  expect(await readFile(path.join(box.root, "box", "child"), "utf8")).toBe("inside")
})

test.if(supported)("a removal cannot follow a replacement while permission is pending", async () => {
  await using box = await fixture()
  const parent = path.join(box.root, "nested")
  const leaf = path.join(parent, "note")
  await mkdir(parent)
  await writeFile(leaf, "original")
  await using binding = await bind(box.root, "unlink", "nested/note")
  if (process.platform === "win32") {
    await rejects(rename(leaf, path.join(parent, "old")))
    await rejects(rename(parent, path.join(box.root, "moved")))
    await rejects(writeFile(leaf, "new"))
  } else {
    await rename(leaf, path.join(parent, "old"))
    await writeFile(leaf, "replacement")
    await rejects(binding.commit(), /changed/)
    expect(await readFile(leaf, "utf8")).toBe("replacement")
  }
  await mkdir(path.join(parent, "empty"))
  await using dir = await bind(box.root, "rmdir", "nested/empty")
  await writeFile(path.join(parent, "empty", "keep"), "keep")
  await rejects(dir.commit())
  expect(await readdir(path.join(parent, "empty"))).toEqual(["keep"])
})

test.if(process.platform === "linux")(
  "preserves a substituted name during native capture and leaves no staging entry",
  async () => {
    await using box = await fixture()
    const leaf = path.join(box.root, "note")
    await writeFile(leaf, "original")
    await using file = await open(leaf)
    await using parent = await directory(box.root)
    await rename(leaf, path.join(box.root, "old"))
    await writeFile(leaf, "substitution")
    const { capture } = await import("@/kilocode/sovereign/linux-removal")
    await rejects(
      capture(parent.handle, file, "note", "unlink", async () => {}),
      /changed/,
    )
    expect((await readdir(box.root)).sort()).toEqual(["note", "old"])
    expect(await readFile(leaf, "utf8")).toBe("substitution")
    expect(await file.readFile("utf8")).toBe("original")
  },
)

test.if(process.platform === "linux" && !!process.env.SOVEREIGN_WORKSPACE_SOCKET)(
  "the first authorized source edit retains calls reached by the same pinned public check",
  async () => {
    await using box = await fixture()
    const target = path.join(box.root, "catalog.mjs")
    const before = "export function catalog() { return { list: () => [] }; }\n"
    const after = "export function catalog() { return null; }\n"
    const caller = "catalog.test.mjs"
    const check = ["node", "--test", caller]
    const source = [
      'import {test} from "node:test";',
      'import assert from "node:assert/strict";',
      'import {catalog} from "./catalog.mjs";',
      'test("reads the catalog", async () => {',
      "  const data = catalog();",
      "  const list = await data.list();",
      '  assert.deepEqual(list, ["sample"]);',
      "});",
    ].join("\n")
    const manifest = JSON.stringify({
      success: { test: check.join(" ") },
      parallel: {
        branches: [
          { name: "catalog", request: "Update the catalog", files: ["catalog.mjs"], context: [caller] },
          { name: "view", request: "Update the view", files: ["view.css"], context: ["view.cjs"] },
        ],
        plans: { catalog: check, view: ["node", "view.cjs"] },
        checks: { gate: check, behavior: ["node", "view.cjs"] },
      },
    })
    await Promise.all([
      writeFile(target, before),
      writeFile(path.join(box.root, caller), source),
      writeFile(path.join(box.root, "sovereign.verify.json"), manifest),
    ])
    const request = "Update catalog.mjs and run the supplied public check."
    const session = SessionID.make("session"),
      message = MessageID.make("msg_catalog")
    const approvals: string[] = []
    const options = {
      extra: {
        immutableInputs: {
          [caller]: sourceDigest(Buffer.from(source)),
          "sovereign.verify.json": sourceDigest(Buffer.from(manifest)),
        },
      },
      messages: [
        {
          info: { role: "user", id: message, sessionID: session },
          parts: [
            { type: "text", text: request, sessionID: session, messageID: message, id: PartID.make("prt_catalog") },
          ],
        },
      ] as Tool.Context["messages"],
      ask: (p: Parameters<Tool.Context["ask"]>[0]) =>
        Effect.sync(() => {
          approvals.push(p.permission)
        }),
    }
    await rejects(
      invoke(box.root, "Edit file catalog.mjs", target, options, "edit", { oldString: before, newString: after }),
      /previously completed call at catalog\.test\.mjs:6/,
    )
    expect(approvals).toEqual(["edit", "bash"])
    expect(await readFile(target, "utf8")).toBe(before)
  },
)

test.if(process.platform === "linux")("skip an equivalent stale edit before target approval and allow the exact alternative", async () => {
  await using box = await fixture()
  const file = "palette.txt"
  const target = path.join(box.root, file)
  const original = "  palette = red\n  return palette"
  const source = original.replaceAll("\n", "\r\n") + "\r\n"
  const hash = sourceDigest(Buffer.from(source))
  await writeFile(target, source)
  const sessionID = SessionID.make("session")
  const user = MessageID.make("msg_repair")
  type Row = Tool.Context["messages"][number]
  const messages: Row[] = [{ info: { role: "user", id: user, sessionID } as Row["info"], parts: [] }]
  const turn = (parts: unknown[]) => messages.push({
    info: { role: "assistant", parentID: user, sessionID } as Row["info"], parts: parts as Row["parts"],
  })
  const page = { type: "tool", id: "read", tool: "read", state: { status: "completed", input: { filePath: target },
    metadata: { display: { type: "file", path: target, text: original, sourceHash: hash, lineStart: 1, lineEnd: 2 } } } }
  turn([page])
  let checkpoint = "tree"
  let targets = 0
  let diffs = 0
  let metadata: Record<string, unknown> = {}
  const options = {
    messages, extra: { workerAuthority: "grant" },
    metadata: (v: { metadata?: Record<string, unknown> }) => Effect.sync(() => { metadata = v.metadata ?? {} }),
    filesystem: {
      editCheckpoint: Effect.sync(() => checkpoint), packageWrite: () => true,
      choose: () => Effect.sync(() => { targets++; return "Authorize this target" }),
    },
    ask: () => Effect.sync(() => { diffs++ }),
  }
  const proposal = { oldString: "palette = red\nreturn palette", newString: "  return blue" }
  const edit = (args: typeof proposal & { expectedSourceHash?: string; replaceAll?: boolean }, name = file) =>
    invoke(box.root, "", name, options, "edit", args)
  let failure = ""
  await rejects(edit(proposal), (error: Error) => {
    failure = error.message
    return failure.includes("these arguments:")
  })
  const record = (id: string, error: string) => turn([{ type: "step-start", snapshot: "tree" },
    { type: "tool", tool: "edit", id, state: { status: "error", input: { filePath: file, ...proposal }, error, metadata } },
    { type: "step-finish", snapshot: "tree" }])
  record("original", failure)
  turn([page])
  const equivalent = { newString: proposal.newString, replaceAll: false, expectedSourceHash: hash, oldString: proposal.oldString.replaceAll("\n", "\r\n") }
  for (const id of ["retry-1", "retry-2"]) {
    let warning = ""
    await rejects(edit(equivalent, target), (error: Error) => {
      warning = error.message
      return warning.includes("Repeated stale edit skipped") && warning.includes("original") && warning.includes(failure)
    })
    expect(metadata.staleEditReplay).toBe("original")
    record(id, warning)
  }
  expect([targets, diffs]).toEqual([1, 0])
  checkpoint = "new-tree"
  await rejects(edit(proposal), /these arguments:/)
  checkpoint = "tree"
  options.extra.workerAuthority = "revised grant"
  await rejects(edit(proposal), /these arguments:/)
  options.extra.workerAuthority = "grant"
  expect(targets).toBe(3)
  const alternate = JSON.parse(failure.split("\n").at(-1)!)
  await edit(alternate)
  expect(await readFile(target, "utf8")).toBe(proposal.newString + "\r\n")
  expect([targets, diffs]).toEqual([4, 1])

  // Even when a workspace snapshot omits the file, its live bytes decide eligibility.
  await writeFile(target, proposal.oldString)
  turn([{ ...page, state: { ...page.state, metadata: { display: { ...page.state.metadata.display,
    text: proposal.oldString, sourceHash: sourceDigest(Buffer.from(proposal.oldString)) } } } }])
  await edit(proposal)
  expect(await readFile(target, "utf8")).toBe(proposal.newString)
  expect(diffs).toBe(2)
})
