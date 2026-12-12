import { expect, spyOn, test } from "bun:test"
import { spawn } from "node:child_process"
import { createHash } from "node:crypto"
import { EventEmitter } from "node:events"
import { existsSync } from "node:fs"
import { chmod, open, readFile, rename, symlink, writeFile } from "node:fs/promises"
import * as http from "node:http"
import path from "node:path"
import { Readable } from "node:stream"
import { fileURLToPath } from "node:url"
import { Effect, Schema } from "effect"
import { ModelV2 } from "@opencode-ai/core/model"
import { ProviderV2 } from "@opencode-ai/core/provider"
import { PermissionV1 } from "@opencode-ai/core/v1/permission"
import { OperatorPolicyDenied } from "@/kilocode/permission/operator-policy"
import { MessageID, PartID, SessionID } from "@/session/schema"
import { checkContract, projectedSource } from "@/kilocode/sovereign/check-contract"
import { type MessageV2 } from "@/session/message-v2"
import { mutation } from "@/kilocode/sovereign/authorization"
import { directory } from "@/kilocode/sovereign/filesystem"
import { sourceCheckpoint } from "@/kilocode/sovereign/checked-source"
import { confinedWorkers, preferredDraftRead } from "@/kilocode/sovereign/confined-workers"
import { createOutput } from "@/kilocode/sovereign/output"
import { packageOutput } from "@/kilocode/sovereign/packages"
import { checkOutputSeal, sealCheckOutput } from "@/kilocode/sovereign/worker-check-evidence"
import * as checkpoints from "@/kilocode/sovereign/worker-checkpoint"
import * as processRunner from "@/kilocode/sovereign/process"
import { asSchema, jsonSchema } from "ai"
import { privateDraftContinuation } from "@/kilocode/session/mode-continuity"
import { ollamaChat } from "@/kilocode/provider/ollama-chat"
import { PrivateDraftRequest, type WorkerPlan } from "@/kilocode/sovereign/worker-scope"
import type { Tool } from "@/tool/tool"
import { MAX_BYTES } from "@/tool/truncate"
import { provideTestInstance } from "../fixture/fixture"

const plugin =
  process.env.SOVEREIGN_PARALLEL_MODULE ??
  fileURLToPath(new URL("../../../../../plugins/parallel.mjs", import.meta.url))
const captionDraft = [
  "export function paint(row, caption) {",
  '  row.innerHTML = `<output>${caption}</output>`;',
  "}",
].join("\n")
const captionFix = captionDraft.replace('row.innerHTML = `<output>${caption}</output>`', 'row.textContent = caption')
const captionCheck = (checkLabelSeparately: boolean) => [
  'import { paint } from "./caption.mjs"',
  'import { label } from "./label.mjs"',
  'import assert from "node:assert/strict"',
  'assert.equal(label, "draft")',
  ...(checkLabelSeparately ? ['if (process.argv.includes("--label")) process.exit(0)'] : []),
  'const expected = "<em>North</em>", row = {}',
  'paint(row, expected)',
  'const inner = row.innerHTML?.slice("<output>".length, -"</output>".length) ?? ""',
  'const children = Array.from(inner.matchAll(/<([a-z]+)>/g), m => m[1])',
  'const name = row.textContent ?? inner.replace(/<[^>]+>/g, "")',
  'if (name !== expected) {',
  '  const control = {role: "status", name}',
  '  console.error("[sovereign browser page]", JSON.stringify({location: {path: "/", query: false}, events: []}))',
  '  const shape = {control: {tag: "output", children}, labels: [], labelledBy: [], hasAriaLabel: false}',
  '  console.error("[sovereign browser controls]", JSON.stringify([control]))',
  '  console.error("[sovereign accessible name sources]", JSON.stringify([{...control, shapes: [shape]}]))',
  '  console.error("waiting for getByRole(\'status\', { name: \'<em>North</em>\', exact: true })")',
  '  throw Object.assign(new Error("caption read " + name), {name: "locator.waitFor"})',
  '}',
].join("\n")
const source = (level: number) => "export const level = " + level + "\n"
const publicCheck = [
  'import { test } from "node:test"',
  'import assert from "node:assert/strict"',
  'import { level } from "./level.mjs"',
  'test("available", () => assert.equal(level >= 0, true))',
  'test("stages", () => {',
  "  assert.equal(level >= 1, true)",
  "  assert.equal(level >= 2, true)",
  "  assert.equal(level >= 3, true)",
  "})",
].join("\n")

const restoreCases = [
  "checked restore", "unchecked return", "external intermediate", "external replacement",
  "changed mode", "changed sibling", "rebound symlink", "changed check input", "changed extra pin",
]

const pageRefusals = new Map<string, PermissionV1.Error>([
  ["rejected check page", new PermissionV1.RejectedError()],
  ["corrected check page", new PermissionV1.CorrectedError({ feedback: "Use the summary from the first check." })],
  ["rule-denied check page", new PermissionV1.DeniedError({ ruleset: { permission: "read", pattern: "*", action: "deny" } })],
  ["policy-denied check page", new OperatorPolicyDenied({ ruleset: { permission: "read", patterns: ["output"], action: "deny" } })],
])

async function replaceWithCopy(target: string) {
  await writeFile(target + ".new", await readFile(target))
  await rename(target + ".new", target)
}

test
  .skipIf(process.platform !== "linux" || !existsSync(plugin))
  .each([
    "distinct rejected edits",
    "independent retry changes one of two files",
    "whole-file repair after a rejected expression",
    "resumed correction of an unchanged checked statement",
    "local text repair after unchanged parent edits",
    "repeated rejected edit",
    "equivalent edit outcomes",
    "varying runtime messages",
    "passing subtests from a direct Node script",
    "more reported passes at the same protected assertion",
    "all-pass TAP summary from a failing application",
    "conflicting TAP slots from a failing application",
    "whole-file retry loses a subtest after a long comment",
    "seven protected public assertions",
    "replayed passing TAP record",
    "passing TAP record outside the plan",
    "numbered diagnostics without a TAP plan",
    "additional passing subtest with a duplicate label",
    "renamed duplicate passing subtest",
    "shorter TAP comment with unchanged results",
    "additional passing subtest after a long TAP comment",
    "last scheduled rejection",
    "promoted continuation",
    "different draft author",
    "equal promoted progress",
    "equal starter progress",
    "parent draft selection",
    "more public assertions",
    "later workspace edit",
    ...restoreCases,
    ...pageRefusals.keys(),
    "Stop",
    "provider denial",
  ])("resumed scoped repair with %s", async (scenario) => {
  await using project = await packageOutput()
  const renamed = scenario === "renamed duplicate passing subtest"
  const shortened = scenario === "shorter TAP comment with unchanged results"
  const longComment = scenario === "additional passing subtest after a long TAP comment"
  const duplicate = scenario === "additional passing subtest with a duplicate label"
  const replayed = scenario === "replayed passing TAP record"
  const unplanned = scenario === "numbered diagnostics without a TAP plan"
  const extraRecord = unplanned ? "ok 2 - loaded" :
    scenario === "passing TAP record outside the plan" ? "ok 3 - sample" : replayed ? "ok 1 - available" : undefined
  const conflicting = scenario === "conflicting TAP slots from a failing application"
  const fabricated = conflicting || scenario === "all-pass TAP summary from a failing application"
  const lateLoss = scenario === "whole-file retry loses a subtest after a long comment"
  const stages = scenario === "seven protected public assertions"
  const stalledAssertion = scenario === "more reported passes at the same protected assertion"
  const directScript = stalledAssertion || fabricated || stages || !!extraRecord || duplicate || renamed || shortened || longComment || scenario === "passing subtests from a direct Node script"
  const unchangedParent = scenario === "local text repair after unchanged parent edits"
  const resumedStatement = scenario === "resumed correction of an unchanged checked statement"
  const expression = resumedStatement || unchangedParent || scenario === "whole-file repair after a rejected expression"
  const twoFiles = expression || scenario === "independent retry changes one of two files"
  const checkedFile = expression ? "caption.mjs" : "level.mjs"
  const sibling = "label.mjs"
  const originalLabel = 'export const label = "original"\n'
  const draftLabel = 'export const label = "draft"\n'
  const checkFile = expression ? "caption-check.mjs" : directScript ? "checks.cjs" : "level-check.mjs"
  const levelCommand = directScript || expression ? ["node", checkFile] : ["node", "--test", checkFile]
  const measured = duplicate || longComment || scenario === "passing subtests from a direct Node script"
  // Report the actual assertion site before any long application diagnostics.
  const assertions = measured || stalledAssertion ? [
    '  const assert = require("node:assert/strict")',
    '  try {',
    ...(stalledAssertion ? [] : ['    assert.ok(level >= 1)']),
    '    assert.ok(level >= 2)',
    '  } catch (error) { console.error(error); process.exitCode = 1 }',
  ] : []
  const checkSource = fabricated ? 'import("./level.mjs").then(() => { process.exitCode = 1 })' :
    stages ? [
      'const assert = require("node:assert/strict")',
      'import("./level.mjs").then(({ level }) => {',
      ...Array.from({ length: 8 }, (_, i) => '  assert.ok(level >= ' + (i + 1) + ')'),
      '})',
    ].join("\n") : lateLoss ? [
      'console.log("# " + ".".repeat(6000))',
      publicCheck,
      'test("retained reading", () => assert.ok(level <= 2))',
      'test("extended reading", () => assert.ok(level >= 4))',
    ].join("\n") : expression ? captionCheck(resumedStatement) : shortened || longComment ? [
    'import("./level.mjs").then(({ level }) => {',
    ...assertions,
    '  console.log("TAP version 13\\n1..3\\nok 1 - available")',
    `  console.log("# " + "x".repeat(${shortened ? "level === 0 ? 65536 : 8" : "65536"}))`,
    `  console.log((${shortened ? '"ok"' : 'level >= 1 ? "ok" : "not ok"'}) + " 2 - intermediate")`,
    '  console.log("not ok 3 - complete")',
    '  process.exitCode = 1',
    '})',
  ].join("\n") : extraRecord ? [
    'import("./level.mjs").then(({ level }) => {',
    ...(unplanned ? [
      '  console.log("ok 1 - initialized")',
      '  if (level < 3) { console.error("Expected level >= 3"); process.exitCode = 1 }',
    ] : [
      '  console.log("TAP version 13\\n1..2\\nok 1 - available\\nnot ok 2 - complete")',
      '  process.exitCode = 1',
    ]),
    `  if (level === 1) console.log(${JSON.stringify(extraRecord)})`,
    '})',
  ].join("\n") : renamed ? [
    'import("./level.mjs").then(({ level }) => {',
    '  console.log("TAP version 13\\n1..3\\nok 1 - available")',
    '  console.log("ok 2 - " + (level === 0 ? "available" : "present"))',
    '  console.log("not ok 3 - complete")',
    '  process.exitCode = 1',
    '})',
  ].join("\n") : directScript ? [
    'import("./level.mjs").then(({ level }) => {',
    ...assertions,
    '  console.log("TAP version 13\\n1..3")',
    `  for (const [i, label] of ["available", "${duplicate ? "available" : "intermediate"}", "complete"].entries()) {`,
    '    console.log((level >= i ? "ok " : "not ok ") + (i + 1) + " - " + label)',
    '    if (level < i) process.exitCode = 1',
    '  }',
    '})',
  ].join("\n") : publicCheck
  const implementation = (level: number) => {
    if (!fabricated) return source(level)
    const report = level === 0 ? ["1..2", "ok 1 - open", "not ok 2 - finish", "# fail 1"] :
      ["1..5", "ok 1 - open", ...(conflicting ? ["not ok 2 - stale"] : []),
        "ok 2 - finish", "ok 3 - read", "ok 4 - write", "ok 5 - close", "# pass 5", "# fail 0"]
    return source(level) + "console.log(" + JSON.stringify(report.join("\n")) + ")\n"
  }
  const revision = (level: number | string, label?: string) =>
    createHash("sha256")
      .update(JSON.stringify({ [checkedFile]: typeof level === "string" ? level : implementation(level), ...(label && { [sibling]: label }), [checkFile]: checkSource }))
      .digest("hex")
  const plan: WorkerPlan = {
    branches: [
      { name: "level", request: expression ? "Display the literal caption with the draft label" : "Implement level", files: twoFiles ? [checkedFile, sibling] : [checkedFile], context: [checkFile] },
      { name: "ready", request: "Implement ready", files: ["ready.mjs"], context: ["ready-check.mjs"] },
    ],
    ...(resumedStatement && { contracts: { level: [...levelCommand, "--label"] } }),
    plans: { level: levelCommand, ready: ["node", "ready-check.mjs"] },
    checks: { gate: scenario === "parent draft selection" ? ["node", checkFile] : levelCommand, behavior: ["node", "ready-check.mjs"] },
  }
  const restore = restoreCases.includes(scenario)
  const privateRepair = restore || ["parent draft selection", "more public assertions", "later workspace edit"].includes(scenario)
  const starter = expression ? "export function paint() {}" : scenario === "equal starter progress" ? source(2) + "// original" :
    scenario === "more public assertions" ? source(0) : source(-1)
  for (const [name, text] of Object.entries({
    "sovereign.verify.json": JSON.stringify({parallel: plan}),
    [checkedFile]: starter,
    ...(twoFiles && { [sibling]: originalLabel }),
    [checkFile]: checkSource,
    "ready.mjs": "export const ready = false",
    "instructions.txt": "Implement the declared scopes.",
    "ready-check.mjs": "import { ready } from './ready.mjs'; if (!ready) throw Error('unready')",
    suite: JSON.stringify({
      suite: "custom",
      models: ["ollama/small", "ollama/large"],
      strongest: "ollama/large",
      autoEscalation: true,
    }),
  }))
    await writeFile(path.join(project.root, name), text)

  // Run only the two test-authored scripts against the controller's disposable candidate.
  using verifier = spyOn(processRunner, "run").mockImplementation(async (dir, request, signal, session, _allowed, _limit, _grant, observe) => {
    if (request.op !== "verify") throw Error("unexpected verification")
    const command = request.args.join(" ")
    const args =
      resumedStatement && command === checkFile + " --label" ? [checkFile, "--label"] :
      command === "--test " + checkFile
        ? ["--test-reporter=tap", checkFile]
        : command === "ready-check.mjs" || ((directScript || expression || scenario === "parent draft selection") && command === checkFile)
          ? [command]
          : undefined
    if (!args) throw Error("unexpected check")
    const artifact = await createOutput(session)
    const outputPath = artifact.file
    await using log = artifact.handle
    const child = Bun.spawn(["node", ...args], { cwd: dir.target, signal, stdout: log.fd, stderr: log.fd })
    const exit = await child.exited
    const bytes = await readFile(outputPath)
    const result = { exit, output: bytes.subarray(0, MAX_BYTES).toString("utf8") }
    signal.throwIfAborted()
    const contract = result.exit
      ? await checkContract("node " + command, result.output, dir.target, projectedSource(dir.handle.fd))
      : undefined
    return {
      ...result,
      contract,
      outputPath,
      byteLength: bytes.length,
      ...(observe && { [checkOutputSeal]: await sealCheckOutput(log, await log.stat({ bigint: true }), signal) }),
      truncated: bytes.length > MAX_BYTES,
      returnedLines: result.output.split("\n").length,
    }
  })

  using checkpoint = spyOn(checkpoints, "applyCheckpoint").mockImplementation(
    async (root, fd, entries, outputs, check, signal) => {
      if (!privateRepair && !twoFiles && !stages) {
        expect(check).toBe(true)
        expect(Object.keys(outputs)).toEqual([])
        return
      }
      // Exercise the shipped checkpoint helper on the test directory. Use file
      // descriptors so this test also runs on builders that prohibit socketpairs.
      signal.throwIfAborted()
      await using io = await packageOutput()
      const input = path.join(io.root, "input")
      const base = Object.fromEntries(Object.entries(entries).map(([name, {parent, file}]) => [name, {parent, file}]))
      await writeFile(input, JSON.stringify({base, outputs}))
      await using body = await open(input, "r")
      const script = fileURLToPath(new URL("worker_merge.py", import.meta.resolve("@kilocode/sandbox")))
      const log = path.join(io.root, "errors")
      await using errors = await open(log, "wx")
      const child = spawn("/usr/bin/python3", ["-I", script, root, ...(check ? ["--check"] : [])],
        {stdio: [body.fd, "ignore", errors.fd, fd], signal})
      const code = await new Promise<number | null>((resolve, reject) => {
        child.once("error", reject)
        child.once("close", resolve)
      })
      if (code !== 0) throw Error(await readFile(log, "utf8"))
    },
  )

  let promoted = false
  let stage = 1
  let resumed = false
  const refusal = pageRefusals.get(scenario)
  let refusedReads = 0
  let requestsAfterRefusal = 0
  const captures: {
    file: string
    kind: string
    candidate?: string
    text?: string
    rejected: { candidate: string; baseCandidate: string; regression: string }[]
    scoped: boolean
  }[] = []
  // Capture the real serialized proposal before any socket is opened.
  using transport = spyOn(http, "request").mockImplementation(((
    url: URL,
    _options: unknown,
    respond: (response: Readable & { statusCode: number }) => void,
  ) => {
    if (url.hostname !== "worker.invalid") throw Error("unexpected test endpoint")
    return Object.assign(new EventEmitter(), {
      end(body: string) {
        if (refusedReads) requestsAfterRefusal++
        const payload = JSON.parse(body)
        const req = JSON.parse(payload.messages[1].content)
        let reply
        if (refusal && resumed && req.checkResults?.length && !refusedReads) {
          const { receipt, nextByteOffset } = req.checkResults[0]
          reply = { readCheck: { receipt, byteOffset: nextByteOffset } }
        } else if (payload.format.properties.criteria) reply = { criteria: [] }
        else if (payload.format.properties.cause)
          reply = {
            expected: "all stages",
            observed: "partial completion",
            cause: "level is too low",
            changes: scenario === "repeated rejected edit" ? [] : [{ path: checkedFile, line: 1, change: "adjust level" }],
          }
        else if (req.selectedExpression) {
          reply = { replacement: req.rejectedProposal ? req.selectedExpression : "caption.toUpperCase()" }
        } else if (req.selectedFunction) {
          const correct = resumedStatement && resumed && req.rejectedProposal?.body === req.selectedFunction.previousStatement
          reply = { body: correct ? "row.textContent = caption;" : req.selectedFunction.previousStatement, imports: [] }
        } else {
          const [file] = req.allowedPaths
          const kind = req.operation === "retained-file-repair" ? "retained-file-repair" : req.priorAttempt ? "independent" : "proposal"
          const text =
            req.editableSources?.[0].lines.map((line: [number, string]) => line[1]).join("\n") ??
            req.files?.find((entry: { path: string }) => entry.path === file)?.text
          const candidate = req.currentCandidate ?? req.recovery?.currentCandidate
          const rejected = req.previousChecks ?? req.recovery?.previousChecks ?? []
          const scoped = JSON.stringify(payload.format.properties.files.items).match(/"regions"|"edits"/) !== null
          if (resumed) captures.push({ file, kind, candidate, text, rejected, scoped })
          let next = 2
          if (kind === "independent") next = twoFiles ? 3 : -2
          else if (resumed && scenario !== "last scheduled rejection") next = captures.length === 1 ? 1 : 0
          if (!resumed && scenario === "repeated rejected edit" && payload.model === "large") next = 1
          if (directScript) next = resumed ? 1 : 0
          if (stages) next = stage
          if (lateLoss) next = kind === "independent" ? 4 : 2
          if (["promoted continuation", "different draft author", "equal promoted progress"].includes(scenario)) {
            if (promoted) next = scenario === "equal promoted progress" ? 2 : 0
            else next = (payload.model === "large") === (scenario !== "different draft author") ? 2 : -1
          }
          let content = file === checkedFile ? implementation(next) : "export const ready = true"
          if (expression && file === checkedFile) content = !resumedStatement && req.operation === "retained-file-repair" ? captionFix : captionDraft
          // A fresh spelling at the same anchor still gets verified. It produces the same public loss.
          if (resumed && scenario === "equivalent edit outcomes" && kind === "proposal")
            content = source(1).trimEnd() + " // variant " + captures.length + "\n"
          if (resumed && scenario === "varying runtime messages" && kind === "proposal") {
            // Each proposal reaches the same failed check with a different diagnostic.
            // Repeat the last value so even a regressed controller releases the test.
            content = "export const level = {valueOf() { throw Error('variant " + Math.min(captures.length, 16) + "') }}"
          }
          reply = {
            files: [
              req.editableSources
                ? { path: file, regions: [{ startLine: 1, lineCount: 1, replacementText: content.trimEnd() }] }
                : { path: file, content },
              ...(twoFiles && file === checkedFile && !resumed && !req.editableSources
                ? [{ path: sibling, content: draftLabel }] : []),
            ],
          }
        }
        const line = JSON.stringify({ done: true, done_reason: "stop", message: { content: JSON.stringify(reply) } })
        respond(Object.assign(Readable.from([Buffer.from(line + "\n")]), { statusCode: 200 }))
      },
    })
  }) as typeof http.request)

  const saved = { module: process.env.SOVEREIGN_PARALLEL_MODULE, suite: process.env.SOVEREIGN_AUTO_SWITCH_FILE }
  try {
    process.env.SOVEREIGN_PARALLEL_MODULE = plugin
    process.env.SOVEREIGN_AUTO_SWITCH_FILE = path.join(project.root, "suite")
    await provideTestInstance({
      directory: project.root,
      fn: async () => {
        const stop = new AbortController()
        let revoked = false
        const sessionID = SessionID.descending()
        const ctx: Tool.Context = {
          sessionID,
          messageID: MessageID.ascending(),
          agent: "code",
          messages: [
            {
              info: {
                role: "user",
                id: MessageID.ascending(),
                sessionID,
                agent: "code",
                time: { created: Date.now() },
                model: { providerID: ProviderV2.ID.make("ollama"), modelID: ModelV2.ID.make("small") },
              },
              parts: [],
            },
          ],
          abort: AbortSignal.any([stop.signal, AbortSignal.timeout(10000)]),
          ask: (request) => {
            if (refusal && request.permission === "read" && request.metadata.operation === "read worker check output") {
              refusedReads++
              return Effect.die(refusal)
            }
            return Effect.void
          },
          metadata: () => Effect.void,
          filesystem: {
            root: project.root,
            read: () => true,
            packageWrite: () => true,
            choose: () => Effect.succeed(""),
          },
          extra: {
            immutableInputs: { "instructions.txt": createHash("sha256").update("Implement the declared scopes.").digest("hex") },
            model: { providerID: "ollama", id: "small" },
            sovereignOllama: { baseURL: "http://worker.invalid" },
            verifyWorkerAuthority: async (stage: string) => {
              if (stage !== "provider" || !resumed || !captures.length) return
              if (scenario === "Stop") {
                revoked = true
                stop.abort()
              }
              if (scenario === "provider denial") {
                revoked = true
                throw Error("operator denied")
              }
            },
            workerCatalog: {
              small: { id: "small", context: 12000 },
              large: { id: "large", context: 12000 },
            },
          },
        }
        const selectParent = privateRepair || scenario === "equal starter progress"
        const proposal = selectParent ? undefined : plan
        const first = await Effect.runPromise(confinedWorkers(ctx, proposal))
        expect(first.metadata.parallel.workers.map((w) => w.branch)).toEqual(["ready"])
        expect(first.metadata.parallel.resumable).toBe(true)
        if (unchangedParent) {
          const identity = { branch: "level", file: checkedFile, candidate: revision(captionDraft, draftLabel),
            checkpoint: first.metadata.parallel.checkpoint }
          const run = (privateDraft: PrivateDraftRequest) =>
            Effect.runPromise(confinedWorkers(ctx, plan, undefined, false, privateDraft))
          const pageInput = { action: "verify_parallel", privateDraft: { ...identity, offset: 0 }, plan }
          const record = (input: Record<string, unknown>, result: Awaited<ReturnType<typeof run>>) =>
            ({ type: "tool", tool: "background_process", sessionID, id: PartID.ascending(), messageID: ctx.messageID, callID: PartID.ascending(), state: { ...result, status: "completed", input,
              time: { start: 1, end: 2 } } }) as MessageV2.ToolPart
          const page = record(pageInput, await run(pageInput.privateDraft))
          const oldString = captionDraft.split("\n")[1].trim()
          const unchanged = { ...identity, edits: [{ oldString, newString: oldString }] }
          const native = { inputSchema: jsonSchema({ type: "object" }),
            execute: ({ privateDraft }: { privateDraft: PrivateDraftRequest }) => run(privateDraft) }
          const initial = privateDraftContinuation(page, project.root, identity, native)!
          const noOp = { ...pageInput, privateDraft: unchanged }
          const mixed = { ...noOp, privateDraft: { ...unchanged, offset: 2 } }
          const wire = await asSchema(initial.tools.background_process.inputSchema).jsonSchema
          expect(wire.properties?.privateDraft).toMatchObject({ anyOf: [
            { required: expect.arrayContaining(["offset"]), additionalProperties: false },
            { required: expect.arrayContaining(["edits"]), additionalProperties: false },
          ] })
          expect(() => initial.tools.background_process.execute(mixed, { toolCallId: "mixed", messages: [] })).toThrow()
          const invalid = { ...page, state: { status: "error" as const, input: mixed, time: { start: 3, end: 4 },
            error: "Invalid input for tool background_process: Type validation failed" } }
          const corrected = privateDraftContinuation(invalid, project.root, identity, native, page)
          expect(corrected?.instruction).toBe(initial.instruction)
          const schema = asSchema(corrected!.tools.background_process.inputSchema)
          expect((await schema.validate!(mixed)).success).toBe(false)
          expect((await schema.validate!(noOp)).success).toBe(false)
          expect((await schema.validate!({ ...noOp, privateDraft: { ...identity, edits: [{ oldString, newString: "row.textContent = caption;" }] } })).success).toBe(true)
          expect(privateDraftContinuation(invalid, project.root, identity, native, invalid)).toBeUndefined()
          const other = { ...mixed, privateDraft: { ...mixed.privateDraft, candidate: "other revision" } }
          expect(privateDraftContinuation({ ...invalid, state: { ...invalid.state, input: other } },
            project.root, identity, native, page)).toBeUndefined()
          expect(privateDraftContinuation({ ...invalid, state: { ...invalid.state, metadata: { permissionDecision: "policy-denied" } } },
            project.root, identity, native, page)).toBeUndefined()
          const badAnchor = { ...pageInput, privateDraft: { ...identity, edits: [{ oldString: oldString + "\\n", newString: "row.textContent = caption;" }] } }
          const missed = record(badAnchor, await run(badAnchor.privateDraft))
          expect(missed.state.status === "completed" && missed.state.output).toContain("oldString must match one unique span")
          const afterMiss = privateDraftContinuation(missed, project.root, identity, native, page)!
          expect(afterMiss.instruction).toContain("Use the exact oldString")
          expect((await asSchema(afterMiss.tools.background_process.inputSchema).validate!(badAnchor)).success).toBe(false)
          expect(privateDraftContinuation(missed, project.root, { ...identity, candidate: "stale" }, native, page)).toBeUndefined()
          const noChange = record(noOp, await initial.tools.background_process.execute(noOp, { toolCallId: "first", messages: [] }))
          const retry = privateDraftContinuation(noChange, project.root, identity, native, page)
          expect(retry?.instruction).toContain("copied the source unchanged")
          expect(retry?.instruction).toContain('"required":"<em>North</em>","observed":"North","children":"em"')
          expect(privateDraftContinuation(noChange, project.root, identity, native, noChange)).toBeUndefined()
          expect(privateDraftContinuation(noChange, project.root, { ...identity, candidate: "stale" }, native, page)).toBeUndefined()
          expect(() => retry!.tools.background_process.execute(noOp, { toolCallId: "duplicate", messages: [] })).toThrow("changed rendering statement")
          const repaired = { ...identity, edits: [{ oldString, newString: "row.textContent = caption;" }] }
          const result = await afterMiss.tools.background_process.execute({ ...pageInput, privateDraft: repaired },
            { toolCallId: "retry", messages: [] })
          expect(result.metadata.parallel.status).toBe("passed")
          const events = (await readFile(result.metadata.parallel.receipt, "utf8")).trim().split("\n").map(line => JSON.parse(line))
          expect(events).toContainEqual(expect.objectContaining({ phase: "branch-check", branch: "level",
            candidate: revision(captionFix, draftLabel), passed: true }))
          expect(events).toContainEqual(expect.objectContaining({ phase: "retained-check", branch: "ready", passed: true }))
          expect(await readFile(path.join(project.root, checkedFile), "utf8")).toBe(captionFix)
          return
        }
        if (["promoted continuation", "different draft author", "equal promoted progress"].includes(scenario)) {
          promoted = true
          const upper = { ...ctx, extra: { ...ctx.extra, model: { providerID: "ollama", id: "large" } } }
          const fresh = await Effect.runPromise(confinedWorkers(upper, plan))
          expect(fresh.metadata.parallel.resumable).toBe(true)
          resumed = true
          const continued = await Effect.runPromise(confinedWorkers(upper, plan, undefined, true))
          const expected = scenario === "different draft author" ? 0 : 2
          const firstFailedBranch = captures.find(row => row.file === checkedFile)
          expect(firstFailedBranch?.candidate).toBe(revision(expected))
          expect(firstFailedBranch?.text).toBe(source(expected))
          const events = await readFile(continued.metadata.parallel.receipt, "utf8")
          expect(events.includes('"phase":"handoff-draft-check"')).toBe(scenario === "promoted continuation")
          expect(await readFile(path.join(project.root, checkedFile), "utf8")).toBe(starter)
          return
        }
        resumed = true
        const resume = () => confinedWorkers(ctx, proposal, undefined, true)
        if (refusal) {
          await expect(Effect.runPromise(resume())).rejects.toBe(refusal)
          expect(refusedReads).toBe(1)
          expect(requestsAfterRefusal).toBe(0)
          expect(await readFile(path.join(project.root, checkedFile), "utf8")).toBe(starter)
          return
        }
        if (scenario === "Stop" || scenario === "provider denial") {
          expect((await Effect.runPromiseExit(resume()))._tag).toBe("Failure")
          expect(revoked).toBe(true)
          expect(captures).toHaveLength(1)
          expect(await readFile(path.join(project.root, checkedFile), "utf8")).toBe(starter)
          return
        }
        if (stages) {
          let result = first
          const seen = new Set<string>()
          for (stage = 1; stage <= 7; stage++) {
            if (stage > 1) result = await Effect.runPromise(resume())
            expect(result.metadata.parallel.checkpoint).toBe(first.metadata.parallel.checkpoint)
            expect(result.metadata.parallel.resumable).toBe(true)
            const rows = (await readFile(result.metadata.parallel.receipt, "utf8")).trim().split("\n").map(line => JSON.parse(line))
            const check = rows.find(row => row.phase === "branch-check" && row.candidate === revision(stage))
            const progress = check.contract.progress
            expect(progress.steps.map((s: { text: string }) => s.text)).toEqual(
              Array.from({ length: stage }, (_, i) => "assert.ok(level >= " + (i + 1) + ")"))
            const mark = JSON.stringify(["level", levelCommand.join(" "), checkFile, progress.scope, progress.steps.at(-1).id])
            expect(rows.find(row => row.phase === "continuation-evidence").newlyPassed).toContain(mark)
            seen.add(mark)
          }
          expect(seen.size).toBe(7)
          expect((await Effect.runPromise(resume())).metadata.parallel.status).toBe("passed")
          expect(await readFile(path.join(project.root, checkedFile), "utf8")).toBe(source(8))
          return
        }
        const last = await Effect.runPromise(resume())
        expect(captures.every((r) => r.file === checkedFile)).toBe(true)
        const events = (await readFile(last.metadata.parallel.receipt, "utf8"))
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line))
        expect(events.some((row) => row.phase === "reused" && row.branch === "ready")).toBe(true)
        if (scenario === "independent retry changes one of two files") {
          const dispatch = events.find(row => row.purpose === "independent-proposal")
          const packet = JSON.parse(await readFile(dispatch.requestPath, "utf8"))
          const request = JSON.parse(packet.messages[1].content)
          expect(request.files.map(({ path, text }: { path: string; text: string }) => [path, text])).toEqual([
            [checkedFile, starter], [sibling, originalLabel], [checkFile, checkSource],
          ])
          expect(request.currentCandidate).toBe(revision(starter, originalLabel))
          expect(dispatch.candidate).toBe(request.currentCandidate)
          expect(request.priorAttempt.checkedCandidate).toBe(revision(2, draftLabel))
          const initial = (await readFile(first.metadata.parallel.receipt, "utf8")).trim().split("\n").map(line => JSON.parse(line))
          const checked = initial.findLast(row => row.phase === "branch-check" && row.candidate === request.priorAttempt.checkedCandidate)
          expect(checked?.receipt).toEqual(expect.any(String))
          expect(request.operation).toBe("independent-proposal")
          expect(request.priorDraft).toEqual({
            candidate: checked.candidate, files: { [checkedFile]: source(2), [sibling]: draftLabel },
          })
          expect(request.currentCheckReceipt).toBeUndefined()
          expect(request.currentCheckFailure).toBeUndefined()
          expect(request.checkResults).toContainEqual(expect.objectContaining({
            receipt: checked.receipt, candidate: request.priorAttempt.checkedCandidate, passed: false,
          }))
          expect(last.metadata.parallel.status, last.output).toBe("passed")
          expect(events.find(row => row.phase === "branch-verified" && row.branch === "level")?.candidate)
            .toBe(revision(3, originalLabel))
          expect(await readFile(path.join(project.root, checkedFile), "utf8")).toBe(source(3))
          expect(await readFile(path.join(project.root, sibling), "utf8")).toBe(originalLabel)
          return
        }
        if (resumedStatement) {
          const dispatch = events.find(row => row.branch === "level" && row.phase === "provider-request")
          expect(dispatch).toMatchObject({ purpose: "checked-statement", attempt: 1, model: "large",
            candidate: revision(captionDraft, draftLabel) })
          const packet = JSON.parse(await readFile(dispatch.requestPath, "utf8"))
          const request = JSON.parse(packet.messages[1].content)
          expect(request.rejectedProposal.body).toBe(request.selectedFunction.previousStatement)
          const initial = (await readFile(first.metadata.parallel.receipt, "utf8")).trim().split("\n").map(line => JSON.parse(line))
          const checked = initial.find(row => row.phase === "branch-check" && row.command === levelCommand.join(" ") &&
            row.candidate === dispatch.candidate && !row.passed)
          expect(checked.receipt).toEqual(expect.any(String))
          expect(request.currentCheckReceipt).toBe(checked.receipt)
          expect(events).toContainEqual(expect.objectContaining({ phase: "branch-verified", branch: "level",
            candidate: revision(captionFix, draftLabel) }))
          expect(last.metadata.parallel.status).toBe("passed")
          expect(events.filter(row => row.phase === "integration-check" && row.passed).map(row => row.command))
            .toEqual(Object.values(plan.checks).map(args => args.join(" ")))
          expect(await readFile(path.join(project.root, checkedFile), "utf8")).toBe(captionFix)
          return
        }
        if (expression) {
          const dispatch = events.find(row => row.purpose === "retained-file-repair")
          expect(dispatch).toBeDefined()
          const packet = JSON.parse(await readFile(dispatch.requestPath, "utf8"))
          const request = JSON.parse(packet.messages[1].content)
          expect(request.operation).toBe("retained-file-repair")
          expect(request.files.map(({ path, text }: { path: string; text: string }) => [path, text])).toEqual([
            [checkedFile, captionDraft], [sibling, draftLabel], [checkFile, checkSource],
          ])
          expect(request.currentCandidate).toBe(revision(captionDraft, draftLabel))
          expect(dispatch.candidate).toBe(request.currentCandidate)
          expect(request.priorAttempt.checkedCandidate).toBe(request.currentCandidate)
          const initial = (await readFile(first.metadata.parallel.receipt, "utf8")).trim().split("\n").map(line => JSON.parse(line))
          const checked = initial.find(row => row.phase === "branch-check" && row.candidate === request.currentCandidate)
          expect(checked?.receipt).toEqual(expect.any(String))
          expect(request.currentCheckReceipt).toBe(checked.receipt)
          expect(request.checkResults).toContainEqual(expect.objectContaining({
            receipt: checked.receipt, candidate: request.currentCandidate, passed: false,
          }))
          expect(request.currentCheckFailure).toContain("caption read North")
          const loss = initial.find(row => row.phase === "retained-progress" && row.retained === checked.candidate)
          expect(loss.receipt).not.toBe(checked.receipt)
          const retry = initial.findLast(row => row.purpose === "checked-text-expression")
          const statement = initial.slice(initial.indexOf(retry) + 1)
            .find(row => row.phase === "provider-request" && row.branch === retry.branch)
          expect(statement).toMatchObject({ purpose: "checked-statement", candidate: checked.candidate, model: retry.model })
          const statementPacket = JSON.parse(await readFile(statement.requestPath, "utf8"))
          expect(JSON.parse(statementPacket.messages[1].content).selectedFunction.previousStatement)
            .toBe('row.innerHTML = `<output>${caption}</output>`;')
          const retryPacket = JSON.parse(await readFile(retry.requestPath, "utf8"))
          const retryRequest = JSON.parse(retryPacket.messages[1].content)
          expect(retryRequest).toMatchObject({
            selectedExpression: "caption", currentCandidate: checked.candidate, currentCheckReceipt: checked.receipt,
            previousAttempt: { candidate: loss.rejected, receipt: loss.receipt },
            rejectedProposal: { body: "caption.toUpperCase()", failure: "locator.waitFor: caption read NORTH" },
          })
          expect(request.rejectedProposal).toMatchObject({
            body: "caption.toUpperCase()", candidate: loss.rejected, receipt: loss.receipt, failure: "locator.waitFor: caption read NORTH",
          })
          expect(request.checkResults).toContainEqual(expect.objectContaining({ candidate: loss.rejected, receipt: loss.receipt, rejected: true }))
          expect(last.metadata.parallel.status, last.output).toBe("passed")
          expect(events.find(row => row.phase === "branch-verified" && row.branch === "level")?.candidate)
            .toBe(revision(captionFix, draftLabel))
          expect(await readFile(path.join(project.root, checkedFile), "utf8")).toBe(captionFix)
          expect(await readFile(path.join(project.root, sibling), "utf8")).toBe(draftLabel)
          return
        }
        if (lateLoss) {
          const dispatch = events.find(row => row.purpose === "independent-proposal")
          expect(dispatch.candidate).toBe(revision(starter))
          const check = events.find(row => row.phase === "branch-check" && row.candidate === revision(4))
          expect(check.diagnostic).not.toContain("retained reading")
          const initial = (await readFile(first.metadata.parallel.receipt, "utf8")).trim().split("\n").map(line => JSON.parse(line))
          const retained = initial.find(row => row.phase === "branch-check" && row.candidate === revision(2))
          const baseline = (await readFile(retained.outputPath, "utf8")).split("\n")
          const retry = (await readFile(check.outputPath, "utf8")).split("\n")
          for (const [before, after] of [
            ["not ok 2 - stages", "ok 2 - stages"],
            ["ok 3 - retained reading", "not ok 3 - retained reading"],
            ["not ok 4 - extended reading", "ok 4 - extended reading"],
          ]) {
            expect(baseline).toContain(before)
            expect(retry).toContain(after)
          }
          const rejection = events.find(row => row.phase === "retained-progress" && row.rejected === revision(4))
          expect(rejection?.retained).toBe(revision(2))
          expect(rejection.reason).toContain("retained reading")
          expect(events.find(row => row.phase === "retained-draft" && row.branch === "level").candidate).toBe(revision(2))
          expect(last.metadata.parallel.resumable).toBe(false)
          return
        }
        if (stalledAssertion || fabricated || renamed || shortened || extraRecord) {
          const progress = events.find(row => row.phase === "continuation-evidence")
          expect(last.metadata.parallel.checkpoint).toBe(first.metadata.parallel.checkpoint)
          expect(events.some(row => row.phase === "branch-check" && row.candidate === revision(1))).toBe(true)
          const initial = (await readFile(first.metadata.parallel.receipt, "utf8")).trim().split("\n").map(line => JSON.parse(line))
          if (shortened) {
            const before = initial.find(row => row.phase === "branch-check" && row.candidate === revision(0))
            const after = events.find(row => row.phase === "branch-check" && row.candidate === revision(1))
            expect(before.diagnostic).not.toContain("ok 2 - intermediate")
            expect(after.diagnostic).toContain("ok 2 - intermediate")
            expect(await readFile(before.outputPath, "utf8")).toContain("\nok 2 - intermediate\n")
          }
          if (stalledAssertion) {
            const before = initial.find(row => row.phase === "branch-check" && row.candidate === revision(0))
            const after = events.find(row => row.phase === "branch-check" && row.candidate === revision(1))
            expect(before.diagnostic.split("\n")).toContain("not ok 2 - intermediate")
            expect(after.diagnostic.split("\n")).toContain("ok 2 - intermediate")
            expect(after.contract.sites).toEqual(before.contract.sites)
            expect(after.contract.progress.steps).toEqual([])
          }
          if (fabricated) {
            const check = events.find(row => row.phase === "branch-check" && row.candidate === revision(1))
            expect(check.exit).toBe(1)
            expect(check.contract).toBeUndefined()
            expect(check.diagnostic).toContain("# pass 5\n# fail 0")
          }
          if (extraRecord) {
            const before = initial.find(row => row.phase === "branch-check" && row.candidate === revision(0))
            const after = events.find(row => row.phase === "branch-check" && row.candidate === revision(1))
            const output = await readFile(before.outputPath, "utf8")
            expect(await readFile(after.outputPath, "utf8")).toBe(output + extraRecord + "\n")
          }
          const initialMarks = initial.find(row => row.phase === "continuation-evidence").newlyPassed
          expect(initialMarks).toEqual([JSON.stringify(["ready", "verified"])])
          expect(progress.newlyPassed).toEqual([])
          expect(last.metadata.parallel.resumable).toBe(false)
          const dispatched = captures.length
          expect((await Effect.runPromise(resume())).metadata.parallel.receipt).toBe(last.metadata.parallel.receipt)
          expect(captures).toHaveLength(dispatched)
          return
        }
        if (directScript) {
          expect(last.metadata.parallel.checkpoint).toBe(first.metadata.parallel.checkpoint)
          expect(last.metadata.parallel.status).toBe("branch-failed")
          expect(last.metadata.parallel.resumable).toBe(true)
          const progress = events.find(row => row.phase === "continuation-evidence")
          const check = events.find(row => row.phase === "branch-check" && row.candidate === revision(1))
          const reached = check.contract.progress
          expect(reached.steps.map((step: { text: string }) => step.text)).toEqual(["assert.ok(level >= 1)"])
          expect(progress.newlyPassed).toEqual([JSON.stringify(["level", "node checks.cjs", checkFile, reached.scope, reached.steps[0].id])])
          const stalled = await Effect.runPromise(resume())
          expect(stalled.metadata.parallel.receipt).not.toBe(last.metadata.parallel.receipt)
          expect(stalled.metadata.parallel.checkpoint).toBe(last.metadata.parallel.checkpoint)
          expect(stalled.metadata.parallel.resumable).toBe(false)
          expect(await readFile(path.join(project.root, checkedFile), "utf8")).toBe(starter)
          return
        }
        expect(last.metadata.parallel.resumable).toBe(false)
        if (selectParent) {
          const command = plan.plans.level.join(" ")
          const part = {type: "tool" as const, sessionID, messageID: ctx.messageID}
          const time = {start: Date.now(), end: Date.now()}
          const worker: MessageV2.ToolPart = {...part, id: PartID.ascending(), callID: "workers", tool: "background_process",
            state: { ...last, time, status: "completed", input: {action: "verify_parallel", resumeParallel: true} }}
          const user = ctx.messages[0].info.id
          const history = [...ctx.messages, { info: {role: "assistant", parentID: user}, parts: [worker] } as MessageV2.WithParts]
          const parent = {...ctx, messages: history}
          await using dir = await directory(project.root)
          const baseline = await processRunner.run(dir, {op: "verify", args: plan.plans.level.slice(1)}, ctx.abort, sessionID)
          const receipt = await sourceCheckpoint(parent, project.root, command)!(dir.handle.fd, baseline)
          const failure = {command, callID: "baseline", snapshot: "parent"}
          const check: MessageV2.ToolPart = {...part, id: PartID.ascending(), tool: "bash", callID: failure.callID,
            state: { status: "completed", title: command, time, input: {command}, output: baseline.output, metadata: {...baseline, ...receipt} }}
          const pins = Object.fromEntries(await Promise.all(["sovereign.verify.json", checkFile].map(async name =>
            [name, (await checkpoints.captureFile(project.root, name, false)).file!.sha])))
          const select = (allowed: (tool: string, name: string) => boolean) =>
            preferredDraftRead([worker, check], user, project.root, plan, pins, failure, allowed)
          expect(select((tool, name) => tool !== "edit" || name !== checkedFile)).toBeUndefined()
          const selection = select(() => true)
          const read = selection?.input
          if (scenario === "equal starter progress") {
            expect(read).toBeUndefined()
          } else {
            expect(selection?.privateRepair).toBeUndefined()
            expect(read?.privateDraft.candidate).toBe(revision(2))
            const readPage = (actor: Tool.Context) => confinedWorkers(actor, undefined, undefined, false, read!.privateDraft)
            const denied = {...parent, filesystem: {...parent.filesystem!, packageWrite: () => false}}
            expect((await Effect.runPromiseExit(readPage(denied)))._tag).toBe("Failure")
            let result = await Effect.runPromise(readPage(parent))
            if (restore) {
              const target = path.join(project.root, checkedFile)
              const saved = read!.privateDraft
              const args = { ...saved, edits: [{ oldString: source(2), newString: source(3) }] }
              const invoke = (actor: Tool.Context, request: PrivateDraftRequest) =>
                Effect.runPromise(confinedWorkers(actor, undefined, undefined, false, request))
              const history = parent.messages.at(-1)!.parts
              function record(tool: string, input: Record<string, unknown>, output: { title: string; output: string; metadata: Record<string, unknown> }) {
                const id = PartID.ascending()
                history.push({ ...part, tool, id, callID: id, state: { ...output, status: "completed", time, input } })
              }
              history.push(check)
              record("background_process", read!, result)
              const native = { ...parent, filesystem: { ...parent.filesystem!, choose: () => Effect.succeed("Authorize this target") } }
              const edit = { filePath: checkedFile, oldString: starter, newString: "import { unavailable } from 'node:fs'\n" + starter }
              record("edit", edit, await Effect.runPromise(mutation("edit", edit, native)))
              const outbound = history.at(-1)!
              if (scenario === "external intermediate") await replaceWithCopy(target)
              const broken = await processRunner.run(dir, { op: "verify", args: plan.plans.level.slice(1) }, ctx.abort, sessionID)
              const offered = await sourceCheckpoint(parent, project.root, command)!(dir.handle.fd, broken)
              expect(offered?.restoreChecked?.source).toBe(receipt?.checkedSource.files[checkedFile])
              record("bash", { command }, { title: command, output: broken.output, metadata: { ...broken, ...offered } })
              const write = scenario === "unchecked return" ? { filePath: checkedFile, content: starter } :
                { filePath: checkedFile, restoreChecked: offered!.restoreChecked!.source }
              record("write", write, await Effect.runPromise(mutation("write", write, native)))
              expect(await readFile(target, "utf8")).toBe(starter)

              if (scenario === "changed mode") await chmod(target, 0o700)
              if (scenario === "changed sibling") await writeFile(path.join(project.root, "ready.mjs"), "// external change")
              if (scenario === "external replacement") await replaceWithCopy(target)
              if (scenario === "rebound symlink") {
                await rename(target, target + ".saved")
                await symlink(target + ".saved", target)
              }
              if (scenario === "changed check input") await replaceWithCopy(path.join(project.root, checkFile))
              if (scenario === "changed extra pin") await replaceWithCopy(path.join(project.root, "instructions.txt"))
              if (scenario !== "checked restore") {
                await expect(invoke(parent, saved)).rejects.toThrow()
                await expect(invoke(parent, args)).rejects.toThrow()
                expect(await readFile(target, "utf8")).toBe(starter)
                expect(await readFile(path.join(project.root, "ready.mjs"), "utf8")).toBe(
                  scenario === "changed sibling" ? "// external change" : "export const ready = false")
                return
              }
              await expect(invoke(parent, args)).rejects.toThrow("checkpoint")
              await expect(invoke(denied, saved)).rejects.toThrow("grant")
              await expect(invoke({ ...parent, sessionID: SessionID.descending() }, saved)).rejects.toThrow("checkpoint")
              const laterTurn = { ...parent, messages: [...parent.messages, { ...ctx.messages[0], info: { ...ctx.messages[0].info, id: MessageID.ascending() } }] }
              await expect(invoke(laterTurn, saved)).rejects.toThrow("checkpoint")
              await expect(invoke({ ...parent, extra: { ...parent.extra, workerAuthority: "changed grants" } }, saved)).rejects.toThrow("checkpoint")
              await expect(invoke(parent, { ...saved, candidate: revision(1) })).rejects.toThrow("checkpoint")
              const missingEdit = { ...parent, messages: [...parent.messages.slice(0, -1), {
                ...parent.messages.at(-1)!, parts: history.filter(p => p !== outbound),
              }] }
              await expect(invoke(missingEdit, saved)).rejects.toThrow("checkpoint")
              await expect(invoke({ ...parent, abort: AbortSignal.abort() }, saved)).rejects.toThrow()
              await expect(invoke({ ...parent, ask: () => Effect.die("declined read") }, saved)).rejects.toThrow("declined read")

              const wrongScope = { filePath: checkedFile, oldString: source(2), newString: source(3) }
              await expect(Effect.runPromise(mutation("edit", wrongScope, native))).rejects.toThrow(JSON.stringify(read))
              const permissions: string[] = []
              // The same parent session can change model after a rejected public edit.
              parent.extra = { ...parent.extra, model: { providerID: "ollama", id: "large" } }
              result = await invoke({ ...parent, ask: req => Effect.sync(() => { permissions.push(req.permission) }) }, saved)
              expect(permissions).toEqual(["read"])
              const page = JSON.parse(result.output)
              expect(page.candidate).toBe(saved.candidate)
              expect(page.checkpoint).not.toBe(saved.checkpoint)
              expect(page.text).toBe(source(2))
              await expect(invoke(parent, { ...args, checkpoint: page.checkpoint })).rejects.toThrow("checkpoint")
              record("background_process", read!, result)
              await expect(invoke(parent, args)).rejects.toThrow("checkpoint")
              expect(await readFile(target, "utf8")).toBe(starter)
              expect(await readFile(path.join(project.root, "ready.mjs"), "utf8")).toBe("export const ready = false")
            }
            const reply = await ollamaChat(async (_url, init) => {
              const wire = JSON.parse(String(init.body)).messages
              expect(wire.at(-1).tool_name).toBe("background_process")
              const page = JSON.parse(wire.at(-1).content)
              expect(page.text).toBe(source(2))
              expect(page.passedSubtests).toContain("available")
              expect(page.repair.privateDraft.candidate).toBe(revision(2))
              const args = {...page.repair, privateDraft: {...page.repair.privateDraft,
                edits: [{oldString: page.text, newString: source(3)}]}}
              return Response.json({done: true, message: {tool_calls: [{function: {name: "background_process", arguments: args}}]}})
            }, new URL("http://worker.invalid/v1/chat/completions"), { body: JSON.stringify({model: "small", messages: [
              {role: "assistant", tool_calls: [{id: "draft", function: {name: "background_process", arguments: JSON.stringify(read)}}]},
              {role: "tool", tool_call_id: "draft", content: result.output},
            ]}) }, 8192, 256)
            const call = (await reply.json()).choices[0].message.tool_calls[0].function
            expect(call.name).toBe("background_process")
            const correction = Schema.decodeUnknownSync(PrivateDraftRequest)(JSON.parse(call.arguments).privateDraft)
            if (!correction.edits) throw new Error("Expected an edit of the checked private draft")
            const repair = (actor: Tool.Context, checkpoint = correction.checkpoint) =>
              confinedWorkers(actor, undefined, undefined, false, {...correction, checkpoint})
            expect((await Effect.runPromiseExit(repair(parent, "old checkpoint")))._tag).toBe("Failure")
            expect((await Effect.runPromiseExit(repair({...parent, ask: () => Effect.die("declined")})))._tag).toBe("Failure")
            expect(await readFile(path.join(project.root, checkedFile), "utf8")).toBe(starter)
            if (scenario === "later workspace edit") {
              // Simulate another writer while the ordinary approval is pending.
              const changed = {...parent, ask: (request: Parameters<Tool.Context["ask"]>[0]) => request.permission === "background_process"
                ? Effect.promise(() => writeFile(path.join(project.root, checkedFile), source(1))) : Effect.void}
              await expect(Effect.runPromise(repair(changed))).rejects.toThrow("Parent checkpoint changed")
              expect((await Effect.runPromiseExit(readPage(parent)))._tag).toBe("Failure")
              expect(await readFile(path.join(project.root, checkedFile), "utf8")).toBe(source(1))
              expect(await readFile(path.join(project.root, "ready.mjs"), "utf8")).toBe("export const ready = false")
              return
            }
            if (scenario === "parent draft selection") {
              const unchanged = {...correction, edits: [{oldString: source(2), newString: source(2)}]}
              const retry = () => Effect.runPromise(confinedWorkers(parent, undefined, undefined, false, unchanged))
              expect((await retry()).metadata.parallel.status).toBe("branch-failed")
              await expect(retry()).rejects.toThrow("repeated or exhausted")
              expect(await readFile(path.join(project.root, checkedFile), "utf8")).toBe(starter)
            }
            const approvals: string[] = []
            const approved: Tool.Context = { ...parent, ask: req => Effect.sync(() => {
              approvals.push(req.permission + " " + req.patterns.join(" "))
              if (req.permission !== "bash") expect(req.metadata.checkpoint).toBe(correction.checkpoint)
            }) }
            let published: typeof result
            if (scenario === "parent draft selection") {
              const page = { ...worker, state: { ...result, input: read!, status: "completed" as const, time } }
              const native = {
                inputSchema: jsonSchema({ type: "object" }),
                execute: ({ privateDraft }: { privateDraft: PrivateDraftRequest }) =>
                  Effect.runPromise(confinedWorkers(approved, undefined, undefined, false, privateDraft)),
              }
              const turn = privateDraftContinuation(page, project.root, read!.privateDraft, native)!
              expect(Object.keys(turn.tools)).toEqual(["background_process"])
              const schema = asSchema(turn.tools.background_process.inputSchema)
              const input = JSON.parse(result.output).repair
              const { edits } = correction
              const accepts = async (value: unknown) => (await schema.validate!(value)).success
              expect(await accepts({ ...input, privateDraft: { ...input.privateDraft, edits } })).toBe(true)
              expect(await accepts(read)).toBe(true)
              expect(privateDraftContinuation(page, project.root, { ...read!.privateDraft, file: "other.mjs" }, native)).toBeUndefined()
              expect(() => turn.tools.background_process.execute({ action: "verify_parallel" }, { toolCallId: "repair", messages: [] })).toThrow()
              expect(await accepts({ action: "verify_parallel" })).toBe(false)
              expect(await accepts({ ...input, privateDraft: { ...input.privateDraft, candidate: receipt!.checkedSource.files[checkedFile], edits } })).toBe(false)
              expect(privateDraftContinuation(page, project.root, read!.privateDraft)).toBeUndefined()

              const wrongTarget = { filePath: checkedFile, startLine: 1, endLine: 1, newString: source(3) }
              const actor = { ...parent, filesystem: { ...parent.filesystem!, choose: () => Effect.succeed("Authorize this target") } }
              for (const expectedSourceHash of [input.privateDraft.candidate, pins[checkFile]]) {
                expect(await accepts({ ...wrongTarget, expectedSourceHash })).toBe(false)
                await expect(Effect.runPromise(mutation("edit", { ...wrongTarget, expectedSourceHash }, actor)))
                  .rejects.toThrow("expectedSourceHash does not match")
              }
              expect(await readFile(path.join(project.root, checkedFile), "utf8")).toBe(starter)
              expect(approvals).toEqual([])
              published = await turn.tools.background_process.execute(JSON.parse(call.arguments), { toolCallId: "repair", messages: [] })
            } else published = await Effect.runPromise(repair(approved))
            expect(approvals).toEqual(["background_process verify_parallel", "edit " + checkedFile, "edit ready.mjs",
              ...new Set([...Object.values(plan.plans), ...Object.values(plan.checks)].map(args => "bash " + args.join(" ")))])
            expect(published.metadata.parallel.status).toBe("passed")
            const events = (await readFile(published.metadata.parallel.receipt, "utf8")).trim().split("\n").map(line => JSON.parse(line))
            const checks = events.slice(0, events.findIndex(e => e.phase === "merged"))
            expect(checks.some(e => e.phase === "branch-check" && e.branch === "level" && e.passed)).toBe(true)
            expect(checks.some(e => e.phase === "retained-check" && e.branch === "ready" && e.passed)).toBe(true)
            expect(checks.filter(e => e.phase === "integration-check" && e.passed).map(e => e.command)).toEqual(
              Object.values(plan.checks).map(args => args.join(" ")))

            expect(await readFile(path.join(project.root, checkedFile), "utf8")).toBe(source(3))
            expect(await readFile(path.join(project.root, "ready.mjs"), "utf8")).toBe("export const ready = true")
            expect((await Effect.runPromiseExit(repair(parent)))._tag).toBe("Failure")
            return
          }
        }
        const fresh = captures.findIndex((r) => r.kind === "independent")
        const paired = (level: number, base = revision(2)) =>
          captures.findIndex(
            (r) =>
              r.kind === "proposal" &&
              r.scoped &&
              r.candidate === revision(2) &&
              r.text === source(2) &&
              r.rejected.some(
                (row) => row.baseCandidate === base && row.candidate === revision(level) && row.regression,
              ),
          )
        if (scenario === "repeated rejected edit") {
          const initial = (await readFile(first.metadata.parallel.receipt, "utf8")).trim().split("\n").map(line => JSON.parse(line))
          const checked = initial.find(row => row.phase === "branch-check" && row.candidate === revision(2))
          const rejected = initial.find(row => row.phase === "retained-progress" && row.rejected === revision(1))
          expect(checked?.receipt).toEqual(expect.any(String))
          expect(rejected?.retained).toBe(checked.candidate)
          expect(rejected.receipt).toEqual(expect.any(String))
          expect(rejected.receipt).not.toBe(checked.receipt)
          const failed = events.find(row => row.phase === "attempt-failed" && row.branch === "level" && row.attempt === 1)
          expect(failed?.diagnostic).toContain("already lost checked progress")
          expect(failed).toMatchObject({
            checkpoint: rejected.checkpoint, candidate: rejected.rejected, receipt: rejected.receipt,
          })
          expect(events.some(row => row.phase === "branch-check" && row.candidate === rejected.rejected)).toBe(false)
          const next = events.find(row =>
            row.phase === "provider-request" && row.branch === "level" && row.attempt === 2 && row.purpose === "proposal")
          const packet = JSON.parse(await readFile(next.requestPath, "utf8"))
          const request = JSON.parse(packet.messages[1].content)
          expect(request).toMatchObject({
            currentCandidate: checked.candidate, currentCheckReceipt: checked.receipt,
            previousAttempt: { candidate: rejected.rejected, receipt: rejected.receipt, feedback: failed.diagnostic },
          })
          expect(request.currentCheckFailure).toContain("not ok 2 - stages")
          expect(request.previousFailure).toBe(request.currentCheckFailure)
        } else if (scenario === "varying runtime messages") {
          expect(captures.length).toBeLessThan(16)
          expect(captures.filter(r => r.kind === "proposal").length).toBeGreaterThan(1)
        } else if (scenario === "equal starter progress") {
          expect(captures.map((r) => r.kind)).toEqual(["proposal", "independent"])
        } else if (scenario === "equivalent edit outcomes") {
          expect(captures.map((r) => r.kind)).toEqual(["proposal", "proposal", "independent", "proposal"])
          expect(events.filter((row) => row.phase === "retained-progress")).toHaveLength(4)
        } else if (scenario === "last scheduled rejection") {
          expect(fresh).toBe(1)
          expect(paired(-2, revision(-1))).toBeGreaterThan(fresh)
          expect(captures).toHaveLength(3)
        } else {
          expect(
            events.some(
              (row) =>
                row.phase === "retained-progress" && row.retained === revision(2) && row.rejected === revision(1),
            ),
          ).toBe(true)
          expect(paired(1)).toBeGreaterThan(0)
          // Same assertion message, different public lines and rejected revisions.
          expect(paired(0)).toBeGreaterThan(paired(1))
          expect(fresh).toBeGreaterThan(paired(0))
          expect(captures[fresh].text).toBe(starter)
          expect(paired(-2, revision(-1))).toBeGreaterThan(fresh)
          expect(captures).toHaveLength(5)
        }
        const count = captures.length
        expect((await Effect.runPromise(resume())).metadata.parallel.receipt).toBe(last.metadata.parallel.receipt)
        expect(captures).toHaveLength(count)
        expect(await readFile(path.join(project.root, checkedFile), "utf8")).toBe(starter)
      },
    })
  } finally {
    for (const [key, value] of Object.entries({
      SOVEREIGN_PARALLEL_MODULE: saved.module,
      SOVEREIGN_AUTO_SWITCH_FILE: saved.suite,
    })) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
})
