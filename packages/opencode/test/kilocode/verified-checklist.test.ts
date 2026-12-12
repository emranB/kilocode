import { expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { writeFile } from "node:fs/promises"
import path from "node:path"
import { Effect } from "effect"
import * as Checklist from "@/kilocode/sovereign/checklist"
import { planReadTrace, publicChecks, verifyPlan } from "@/kilocode/sovereign/plan"
import { createOutput } from "@/kilocode/sovereign/output"
import type { MessageV2 } from "@/session/message-v2"
import { restore } from "@/kilocode/session/checklist-turn"
import { coversTree } from "@/kilocode/snapshot/coverage"
import { tmpdir } from "../fixture/fixture"

const first = { title: "Repair the meter", files: ["meter.cjs"], read: ["check.cjs"], check: "node check.cjs" }
const second = { ...first, title: "Verify the display", files: ["display.cjs"] }
const plan =
  "# Verified checklist\n- [ ] Repair the meter\n  Files: `meter.cjs`\n  Read: `check.cjs`\n  Check: `node check.cjs`\n"
const sha = (text: string) => createHash("sha256").update(text).digest("hex")

test("narrated Plan reads only select explicitly requested, readable public inputs", () => {
  const root = "/workspace"
  const pins = { "spec.md": sha("spec"), "extra.md": sha("extra"), ".git/config.md": sha("protected") }
  const select = (reply: string, task = "Read `spec.md`. Later edit `extra.md`.", allowed = true) =>
    planReadTrace(reply, task, root, pins, () => allowed, [])?.file
  expect(select("[runs read on spec.md]")).toBe(path.join(root, "spec.md"))
  expect(select("[runs read on spec.md]", "Read `spec.md`. Ask me first.")).toBeUndefined()
  expect(select("[runs read on spec.md]", "Read `spec.md`.", false)).toBeUndefined()
  expect(select("[runs read on extra.md]")).toBeUndefined()
  for (const name of ["unlisted.md", "../spec.md", ".git/config.md"])
    expect(select("[runs read on " + name + "]", "Read `" + name + "`.")).toBeUndefined()
  for (const action of ["write", "edit", "bash", "plan_exit"])
    expect(select("[runs read on spec.md]\n[runs " + action + " on spec.md]")).toBeUndefined()
})

test("submission binds ordered scopes and public checks to the saved bytes", async () => {
  await using box = await tmpdir()
  const name = "plan.md"
  await writeFile(path.join(box.path, name), plan)
  expect(await verifyPlan(box.path, name, sha(plan))).toEqual([first])
  await expect(verifyPlan(box.path, name, sha(plan + " "))).rejects.toThrow()
  for (const file of ["../meter.cjs", ".git/config", name, "/etc/passwd"])
    expect(() => Checklist.parseChecklist(plan.replace("meter.cjs", file), box.path, name)).toThrow()
  const manifest = JSON.stringify({ success: { test: first.check } })
  await writeFile(path.join(box.path, "sovereign.verify.json"), manifest)
  const pins = { "sovereign.verify.json": sha(manifest), "check.cjs": "pinned" }
  await publicChecks(box.path, [first, second], pins, true)
  await expect(publicChecks(box.path, [first], pins, false)).rejects.toThrow()
  await expect(publicChecks(box.path, [{ ...first, check: "node private.cjs" }], pins, true)).rejects.toThrow()
  await expect(publicChecks(box.path, [{ ...first, files: ["check.cjs"] }], pins, true)).rejects.toThrow()
  expect(Checklist.allowed(first, "read", { filePath: "check.cjs" }, box.path)).toBe(true)
  for (const [tool, args] of [
    ["read", { filePath: name }],
    ["edit", { filePath: "display.cjs" }],
    ["write", { filePath: "check.cjs" }],
    ["bash", { command: first.check, workdir: "nested" }],
    ["bash", { command: first.check, instrumentation: true }],
    ["bash", { command: first.check + " && true" }],
    ["background_process", {}],
  ] as const)
    expect(Checklist.allowed(first, tool, args, box.path)).toBe(false)
})

test("format diagnostics use physical lines from the digest-verified draft", async () => {
  await using box = await tmpdir()
  const name = "plan.md"
  const malformed = plan.replace("  Files:", "\n# Verified checklist\n- [ ] Repair the meter\n  Files:").replaceAll("\n", "\r\n")
  await writeFile(path.join(box.path, name), malformed)
  await expect(verifyPlan(box.path, name, sha(malformed))).rejects.toThrow(
    /Checklist line 4: expected Files:[^\n]*\n2 \| - \[ \] Repair the meter\n3 \| \n4 \| # Verified checklist/,
  )
  await expect(verifyPlan(box.path, name, sha(plan))).rejects.toThrow("differs from the approved write")
})

test("only the current item's exact receipt advances the saved checklist", async () => {
  await using box = await tmpdir()
  const state: Checklist.Checklist = {
    root: box.path,
    owner: "owner",
    submission: "submitted",
    session: "ses_" + crypto.randomUUID(),
    turn: "first-turn",
    plan: "plan.md",
    sha256: sha(plan),
    status: "running",
    items: [
      { ...first, status: "current" },
      { ...second, status: "planned" },
    ],
  }
  const artifact = await createOutput(state.session)
  await writeFile(path.join(box.path, "check.cjs"), "console.log('passed')")
  const check = Bun.spawnSync(["node", "check.cjs"], { cwd: box.path })
  expect(check.exitCode).toBe(0)
  await artifact.handle.writeFile(check.stdout)
  await artifact.handle.close()
  const tree = sha("checkpoint")
  const part = {
    type: "tool",
    tool: "bash",
    id: "part",
    messageID: "reply",
    sessionID: state.session,
    callID: "call",
    state: {
      status: "completed",
      input: { command: first.check },
      metadata: { exit: check.exitCode, byteLength: check.stdout.length, outputPath: artifact.file },
    },
  }
  const row = {
    info: {
      role: "assistant",
      agent: "code",
      id: "reply",
      parentID: state.turn,
      sessionID: state.session,
      path: { cwd: state.root },
    },
    parts: [{ type: "step-start", snapshot: tree }, part, { type: "step-finish", snapshot: tree }],
  } as unknown as MessageV2.WithParts
  for (const copy of [
    { ...state, turn: "old" },
    { ...state, root: "/elsewhere" },
    { ...state, session: "other" },
  ])
    expect(await Checklist.verify(copy, row, tree)).toBeUndefined()
  for (const invalid of [undefined, "changed"]) expect(await Checklist.verify(state, row, invalid)).toBeUndefined()
  expect(await Checklist.verify(state, { ...row, parts: [] }, tree)).toBeUndefined()
  part.state.metadata.exit = 125
  expect(await Checklist.verify(state, row, tree)).toBeUndefined()
  expect(state.items[0].receipt).toBeUndefined()
  expect(state.items[0].attempt?.checked?.snapshot).toBe(tree)
  const tool = row.parts[1]
  if (tool.type !== "tool" || tool.state.status !== "completed") throw new Error("Missing completed command")
  // A display-only diagnosis cannot substitute for the retained bytes.
  const timeout = { exit: 124, timedOut: true, publicObservation: sha("observation"),
    contract: { failure: "Error: missing", sites: [{ file: "check.cjs", line: 1 }] } }
  for (const invalid of [timeout, { ...timeout, exit: 0 }, { timedOut: true }, { reused: true }, { permissionDecision: "rule-denied" },
    { byteLength: -1 }, { outputPath: path.join(box.path, "check.cjs") }]) {
    const other = { ...tool, state: { ...tool.state, metadata: { ...tool.state.metadata, ...invalid } } }
    expect(await Checklist.verify(state, { ...row, parts: [row.parts[0], other, row.parts[2]] }, tree)).toBeUndefined()
    expect(state.items[0].attempt?.checked).toBeUndefined()
    expect(state.items[0].receipt).toBeUndefined()
  }
  part.state.metadata.exit = 0
  expect(await Checklist.verify(state, row, tree)).toContain("Item 2 is queued")
  await Checklist.save(state)
  const restored = (await Checklist.load(state.session))!
  expect(restored).toEqual(state)
  expect(restored.items[0].receipt).toMatchObject({
    partID: part.id,
    call: part.callID,
    sha256: sha(check.stdout.toString()),
  })
  expect(await Checklist.verify(restored, row, tree)).toBeUndefined()
  const resume = (id: string, current: string) => Effect.runPromise(restore({
    info: { role: "user", id, sessionID: state.session },
    parts: [{ type: "text", text: "Continue checklist" }],
  } as MessageV2.WithParts, state.root, {
    track: () => Effect.succeed(current),
    covers: () => Effect.succeed(true),
  }))
  const resumed = (await resume("msg_resume", tree))!
  expect(resumed.items.find(i => i.status === "current")?.title).toBe(second.title)
  expect(await Checklist.verify(resumed, row, tree)).toBeUndefined()
  const changed = (await resume("msg_after_reset", "changed"))!
  expect(changed.items.find(i => i.status === "current")?.title).toBe(first.title)
  expect(changed.items[0].receipt).toEqual(state.items[0].receipt)
  await expect(Checklist.save(restored)).rejects.toThrow("changed in another turn")
  expect(Checklist.revalidate(restored, tree)?.title).toBe(second.title)
  expect(Checklist.revalidate(restored, "changed")?.title).toBe(first.title)
  expect(restored.items.map((i) => i.status)).toEqual(["current", "planned"])
})

test("source omitted by git or changed since checkpoint cannot certify a check", async () => {
  await using box = await tmpdir({ git: true })
  await writeFile(path.join(box.path, ".gitignore"), "ignored\n")
  await writeFile(path.join(box.path, "ignored"), "ignored")
  await writeFile(path.join(box.path, "source"), "original")
  function git(args: string[]) {
    const result = Bun.spawnSync(["git", ...args], { cwd: box.path })
    return { code: result.exitCode, text: result.stdout.toString() }
  }
  expect(git(["add", "source", ".gitignore"]).code).toBe(0)
  const tree = git(["write-tree"]).text.trim()
  const covers = (files: string[]) =>
    Effect.runPromise(coversTree(tree, files, box.path, box.path, (args) => Effect.sync(() => git(args))))
  expect(await covers(["source"])).toBe(true)
  expect(await covers(["ignored"])).toBe(false)
  await writeFile(path.join(box.path, "source"), "different")
  expect(await covers(["source"])).toBe(false)
})
