import { Effect, Schema } from "effect"
import type { JSONSchema7 } from "ai"
import { createPatch } from "diff"
import {
  chmodSync,
  constants,
  fstatSync,
  closeSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { randomUUID } from "node:crypto"
import { tmpdir } from "node:os"
import path from "node:path"
import { enabled as sandboxed } from "@kilocode/sandbox"
import { assertMutablePath } from "@/kilocode/agent-manager/protection"
import { KiloReadObject } from "@/kilocode/tool/read-object"
import type { Tool } from "@/tool/tool"
import { Process } from "@/util/process"
import { verifyProject } from "@/kilocode/tool/background-process"
import { diagnostic } from "./recovery"
import { type Check, firstFault } from "./evidence"

const Scope = Schema.Struct({ directory: Schema.String, file: Schema.String, context: Schema.Array(Schema.String) })
type Scope = typeof Scope.Type
type Files = Map<string, { text: string; mode: number }>
export type Strategy = "edit" | "contract"
type Result = {
  status: "rejected" | "blocked" | "progress" | "verified"
  reason: string
  checks?: Check[]
  trial?: RejectedTrial
}

export function scope(directory: string, declared?: unknown) {
  const binding = process.env.SOVEREIGN_REPAIR_SCOPE
  const decoded =
    binding === undefined
      ? Schema.decodeUnknownOption(Scope)({ ...(typeof declared === "object" ? declared : {}), directory })
      : Schema.decodeUnknownOption(Schema.fromJsonString(Scope))(binding)
  if (decoded._tag !== "Some" || decoded.value.directory !== directory) return
  const files = [decoded.value.file, ...decoded.value.context]
  if (
    new Set(files).size !== files.length ||
    files.length > 32 ||
    !files.every((file) =>
      file.split("/").every((part) => /^[a-z0-9_-][a-z0-9_.-]*$/i.test(part) && !part.endsWith(".")),
    )
  )
    return
  return decoded.value
}

export function responseSchema(file: string, diagnose = false): JSONSchema7 | undefined {
  if (process.env.SOVEREIGN_REPAIR_STRUCTURED !== "1") return
  return {
    type: "object",
    properties: {
      ...(diagnose ? { diagnosis: { type: "string" as const, minLength: 1 } } : {}),
      path: { type: "string", enum: [file] },
      before: { type: "string", minLength: 1 },
      after: { type: "string" },
    },
    required: [...(diagnose ? ["diagnosis"] : []), "path", "before", "after"],
    additionalProperties: false,
  }
}

// Only a single exact occurrence on the reported line can break a tie. On
// printable ASCII lines byte, character and display columns agree.
function reportedMatch(current: string, before: string, source: NonNullable<ReturnType<typeof reportedSource>>) {
  if (!source.column || !before.trim() || !/^[ -~]+$/.test(source.text)) return -1
  const at = source.text.indexOf(before)
  if (at < 0 || source.text.indexOf(before, at + 1) !== -1 || source.column <= at || source.column > at + before.length)
    return -1
  // Keep line endings in the prefix so the offset also addresses CRLF and CR files.
  const lines = current.split(/(?<=\n)|(?<=\r)(?!\n)/, source.line)
  if (lines.length !== source.line || lines.pop()?.replace(/[\r\n]+$/, "") !== source.text) return -1
  return lines.join("").length + at
}

export function replacement(
  input: string,
  file: string,
  current: string,
  diagnose = false,
  source?: ReturnType<typeof reportedSource>,
) {
  // A single full JSON fence is transport decoration. Validation below
  // still owns the edit schema, scope, and unique anchor.
  const trimmed = input.trim()
  const document = trimmed.match(/^```json[ \t]*\r?\n([\s\S]*?)\r?\n```$/i)?.[1] ?? trimmed
  let edit
  try {
    edit = JSON.parse(document)
  } catch {
    return { reason: "The model did not return a complete JSON object." } as const
  }
  // The diagnosis belongs to this generation only. Validate the edit itself
  // with the same rules, including plain edits returned by provider fallback.
  if (diagnose && typeof edit?.diagnosis === "string" && edit.diagnosis.trim()) delete edit.diagnosis
  if (
    !edit ||
    Object.keys(edit).length !== 3 ||
    edit.path !== file ||
    typeof edit.before !== "string" ||
    !edit.before ||
    typeof edit.after !== "string" ||
    edit.after.includes("\0")
  ) {
    return { reason: "The proposal must specify the scoped path and one exact before/after edit." } as const
  }
  let at = current.indexOf(edit.before)
  if (at >= 0 && current.indexOf(edit.before, at + 1) >= 0) {
    at = source?.path === file && edit.before !== edit.after ? reportedMatch(current, edit.before, source) : -1
  }
  if (at < 0) return { reason: "The original text must occur exactly once." } as const
  const text = current.slice(0, at) + edit.after + current.slice(at + edit.before.length)
  if (current === text) return { unchanged: true, reason: "The original and replacement text were identical." } as const
  if (Buffer.byteLength(text) > 32768) return { reason: "The proposed file exceeds the text limit." } as const
  return { text } as const
}

// Compare ordered public checks and observed steps. A different diagnostic by itself can be a regression.
export function progress(previous: Check[], next: Check[]) {
  const i = previous.findIndex((check) => !check.passed)
  const j = next.findIndex((check) => !check.passed)
  if (i < 0 || j < 0 || next[j].evidence?.kind === "backend") return false
  if (i !== j)
    return j > i && previous.slice(0, i + 1).every((check, k) => next[k]?.name === check.name && next[k]?.passed)
  const a = previous[i].evidence
  const b = next[j].evidence
  return (
    !!a && !!b && a.identity !== b.identity && b.kind !== "build" && (a.kind === "build" || b.observed > a.observed)
  )
}

function failureSummary(evidence: NonNullable<Check["evidence"]>) {
  return {
    check: evidence.name.slice(0, 64),
    kind: evidence.kind,
    detail: evidence.detail.split("\n", 1)[0].slice(0, 256),
    observed: evidence.observed,
  }
}

function rejectedTrial(
  file: string,
  before: string,
  after: string,
  checkpoint: string | undefined,
  baseline: Check | undefined,
  scratch: Check,
) {
  if (!checkpoint || !baseline?.evidence || !scratch.evidence) return undefined
  const patch = createPatch(file, before, after, "", "", { context: 0 })
  return {
    checkpoint,
    feedback: {
      rejectedPatch: patch.length <= 1024 ? patch : patch.slice(0, 500) + "\n[… omitted …]\n" + patch.slice(-500),
      checkpointFailure: failureSummary(baseline.evidence),
      scratchFailure: failureSummary(scratch.evidence),
    },
  }
}
export type RejectedTrial = NonNullable<ReturnType<typeof rejectedTrial>>

export const capture = Effect.fn("SovereignRepair.capture")(function* (
  spec: Scope,
  worktree: string,
  ctx: Tool.Context,
) {
  if (yield* sandboxed) return yield* Effect.fail(new Error("Isolated verification unavailable in sandbox mode."))
  const files: Files = new Map()
  let size = 0
  for (const name of [spec.file, ...spec.context]) {
    const filename = path.join(spec.directory, name)
    const file = yield* KiloReadObject.file(filename)
    if (file.target !== filename || file.stat.size > 32768n)
      return yield* Effect.fail(new Error("Expected a regular scoped text file: " + name))
    const pattern = path.relative(worktree, filename)
    yield* ctx.ask({ permission: "read", patterns: [pattern], always: [pattern], metadata: { filepath: filename } })
    const bytes = yield* KiloReadObject.use(file, (bound) => Effect.tryPromise((signal) => bound.read(32769, signal)))
    size += bytes.length
    if (bytes.length > 32768 || size > 65536 || bytes.includes(0))
      return yield* Effect.fail(new Error("Repair context exceeds the text limit."))
    const text = yield* Effect.try({
      try: () => new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes),
      catch: () => new Error("Expected UTF-8 text: " + name),
    })
    files.set(name, { text, mode: Number(file.stat.mode & 0o777n) })
  }
  return files
})

// Bind the public diagnostic to the captured edit target. Its display location
// uses a basename, which can also name a check or a different source file.
function reportedSource(spec: Scope, files: Files, failed: Check) {
  if (!failed.raw) return undefined
  const fault = firstFault(failed.raw.split(/\r?\n/))
  const site = fault?.match(/^(.+?):([1-9]\d*)(?::([1-9]\d*))?: (?:fatal error|error|runtime error): /)
  if (!site) return undefined
  const file = site[1].split(path.sep).join("/")
  const absolute = path.join(spec.directory, spec.file).split(path.sep).join("/")
  if (file !== spec.file && file !== "./" + spec.file && file !== absolute) return undefined
  const line = Number(site[2])
  const column = site[3] ? Number(site[3]) : undefined
  const text = files
    .get(spec.file)
    ?.text.split(/\r\n|\r|\n/)
    .at(line - 1)
  if (!text || text.length > 512 || (column !== undefined && !Number.isSafeInteger(column))) return undefined
  return { path: spec.file, line, column, text }
}

export function request(
  strategy: Strategy,
  spec: Scope,
  files: Files,
  original: string,
  diff: string,
  failed: Check,
  previous?: string | RejectedTrial["feedback"],
  brief = false,
  diagnose = false,
  source = reportedSource(spec, files, failed),
) {
  return JSON.stringify({
    instruction:
      strategy === "contract"
        ? "Replace the affected function from its contract. Preserve other functions."
        : "Make one focused edit addressing the first failing public check.",
    format: diagnose
      ? 'The last edit left the file unchanged. Return only one JSON object {"diagnosis":"which operation fails for the reported input and why the replacement changes that outcome, in one sentence","path":"...","before":"exact unique text","after":"replacement text"}.'
      : 'Return only one JSON object {"path":"...","before":"exact unique text","after":"replacement text"}.',
    path: spec.file,
    requirement: brief ? original.slice(0, 2000) : original,
    failure: diagnostic(failed).slice(0, brief ? 2000 : 4200),
    reportedSource: source,
    previous,
    diff: diff.slice(0, 3200),
    files: Object.fromEntries(
      Array.from(files, ([name, file]) => [
        name,
        brief ? file.text.slice(0, name === spec.file ? 5200 : 1000) : file.text,
      ]),
    ),
  })
}

function matches(filename: string, expected: string, mode: number) {
  if (realpathSync(filename) !== filename) return false
  const fd = openSync(filename, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = fstatSync(fd)
    return (
      stat.isFile() &&
      stat.size === Buffer.byteLength(expected) &&
      (stat.mode & 0o777) === mode &&
      readFileSync(fd, "utf8") === expected
    )
  } finally {
    closeSync(fd)
  }
}

function integrate(directory: string, file: string, base: { text: string; mode: number }, text: string) {
  const target = path.join(directory, file)
  assertMutablePath(target)
  const temp = path.join(path.dirname(target), ".sovereign-" + randomUUID())
  if (realpathSync(target) !== target) throw new Error("Workspace path changed before integration.")
  try {
    writeFileSync(temp, text, { flag: "wx", mode: 0o600 })
    chmodSync(temp, base.mode)
    if (!matches(target, base.text, base.mode)) throw new Error("Workspace changed before integration.")
    renameSync(temp, target)
  } finally {
    rmSync(temp, { force: true })
  }
}

type Verify = Parameters<typeof verifyProject>[1]
export const evaluate = Effect.fn("SovereignRepair.evaluate")(function* (input: {
  spec: Scope
  worktree: string
  files: Files
  response: string
  diagnose: boolean
  source?: ReturnType<typeof reportedSource>
  checks: Verify
  previous: Check[]
  fingerprint?: string
  ctx: Tool.Context
  current: () => Effect.Effect<boolean>
}) {
  const { spec, files, ctx } = input
  const base = files.get(spec.file)!
  const proposal = replacement(input.response, spec.file, base.text, input.diagnose, input.source)
  if (proposal.text === undefined) return { status: "rejected", ...proposal } satisfies Result
  const text = proposal.text
  const filename = path.join(spec.directory, spec.file)
  assertMutablePath(filename)
  const pattern = path.relative(input.worktree, filename)
  yield* ctx.ask({
    permission: "edit",
    patterns: [pattern],
    always: [pattern],
    metadata: { filepath: filename, diff: createPatch(spec.file, base.text, text) },
  })
  return yield* Effect.acquireUseRelease(
    Effect.tryPromise(() => mkdtemp(path.join(tmpdir(), "sovereign-candidate-"))),
    (scratch) =>
      Effect.gen(function* () {
        yield* Effect.tryPromise(async (signal) => {
          // Give checks a private Git working tree with only the permitted inputs and no shared index or hooks.
          await Process.run(["git", "init", "--quiet", "--template=", "."], {
            cwd: scratch,
            abort: signal,
            env: {
              PATH: process.env.PATH,
              SystemRoot: process.env.SystemRoot,
              GIT_CONFIG_NOSYSTEM: "1",
              GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null",
            },
            extendEnv: false,
          })
          for (const [name, item] of files) {
            const dest = path.join(scratch, name)
            await mkdir(path.dirname(dest), { recursive: true })
            await writeFile(dest, name === spec.file ? text : item.text, { mode: item.mode, flag: "wx" })
            chmodSync(dest, item.mode)
          }
        })
        const result = yield* verifyProject(ctx, input.checks, scratch)
        const checks = "checks" in result.metadata ? (result.metadata.checks ?? []) : []
        const failed = checks.find((check) => !check.passed)
        if (!checks.length || failed?.evidence?.kind === "backend")
          return { status: "blocked", reason: result.output, checks } satisfies Result
        if (failed && !progress(input.previous, checks)) {
          const baseline = input.previous.find((check) => !check.passed)
          const trial = rejectedTrial(spec.file, base.text, text, input.fingerprint, baseline, failed)
          return { status: "rejected", reason: diagnostic(failed), checks, trial } satisfies Result
        }
        for (const [name, item] of files) {
          if (!matches(path.join(scratch, name), name === spec.file ? text : item.text, item.mode))
            return {
              status: "blocked",
              reason: "Verification modified the isolated input " + name,
              checks,
            } satisfies Result
        }
        if (
          !(yield* input.current()) ||
          [...files].some(([name, item]) => !matches(path.join(spec.directory, name), item.text, item.mode))
        )
          return { status: "blocked", reason: "Workspace changed during repair.", checks } satisfies Result
        yield* Effect.sync(() => integrate(spec.directory, spec.file, base, text))
        return {
          status: failed ? "progress" : "verified",
          reason: failed ? diagnostic(failed) : "All isolated checks passed.",
          checks,
        } satisfies Result
      }),
    (scratch) => Effect.promise(() => rm(scratch, { recursive: true, force: true })),
  )
})

export const attempt = Effect.fn("SovereignRepair.attempt")(function* (input: {
  spec: Scope
  worktree: string
  ctx: Tool.Context
  checks: Verify
  strategy: Strategy
  requirement: string
  previous: Check[]
  reason?: string
  trial?: RejectedTrial
  brief: boolean
  diagnose: boolean
  snapshot: () => Effect.Effect<string | undefined>
  fingerprint?: string
  diff: () => Effect.Effect<string>
  generate: (prompt: string) => Effect.Effect<string, Error>
  superseded: () => boolean
}) {
  const current = () =>
    input.snapshot().pipe(Effect.map((tree) => !!tree && tree === input.fingerprint && !input.superseded()))
  if (!(yield* current()))
    return { status: "blocked", reason: "The failing snapshot is unavailable or has changed." } satisfies Result
  const files = yield* capture(input.spec, input.worktree, input.ctx)
  const failed = input.previous.find((check) => !check.passed)
  if (!failed) return { status: "blocked", reason: "No failed public check on this snapshot." } satisfies Result
  const source = reportedSource(input.spec, files, failed)
  let previous: string | RejectedTrial["feedback"] | undefined = input.reason
  if (input.trial) previous = input.trial.checkpoint === input.fingerprint ? input.trial.feedback : undefined
  const prompt = request(
    input.strategy,
    input.spec,
    files,
    input.requirement,
    input.brief ? "" : yield* input.diff(),
    failed,
    previous,
    input.brief,
    input.diagnose,
    source,
  )
  const proposal = yield* input.generate(prompt).pipe(
    Effect.map((response) => ({ response })),
    Effect.catch((error) =>
      /context|overflow/i.test(error.message) ? Effect.succeed({ overflow: true as const }) : Effect.fail(error),
    ),
  )
  if ("overflow" in proposal && !input.brief)
    return { status: "context", reason: "Retry the scoped request in a shorter fresh context." } as const
  const response = "response" in proposal ? proposal.response : ""
  if (!(yield* current()))
    return { status: "blocked", reason: "Workspace changed during the proposal." } satisfies Result
  const staged = yield* evaluate({
    ...input,
    current,
    files,
    response,
    source: input.strategy === "edit" ? source : undefined,
  })
  if (staged.status === "blocked" || (staged.status === "rejected" && input.strategy !== "contract")) return staged
  // Confirm progress on the live checkpoint, including every required check after a candidate passes.
  const tree = yield* input.snapshot()
  if (staged.status === "rejected" && tree !== input.fingerprint)
    return { status: "blocked", reason: "Workspace changed during the rejected proposal.", tree } as const
  const live = yield* verifyProject(input.ctx, input.checks)
  const after = yield* input.snapshot()
  if (!tree || tree !== after || input.superseded())
    return { status: "blocked", reason: "Workspace changed during confirmation.", tree: after } satisfies Result & {
      tree?: string
    }
  const checks = "checks" in live.metadata ? live.metadata.checks : undefined
  const failure = checks?.find((check) => !check.passed)
  if (live.title === "Project verification passed")
    return { status: "verified", reason: live.output, tree, checks } as const
  if (!failure || failure.evidence?.kind === "backend")
    return { status: "blocked", reason: live.output, tree, checks } as const
  if (staged.status === "rejected") {
    if (failure.evidence?.identity !== failed.evidence?.identity)
      return { status: "blocked", reason: "Public verification changed on the same checkpoint.", tree, checks } as const
    return { ...staged, tree, liveChecks: checks }
  }
  if (!progress(input.previous, checks ?? []))
    return {
      status: "blocked",
      reason: "Live and isolated verification disagree. " + diagnostic(failure),
      tree,
      checks,
    } as const
  return { status: "progress", reason: diagnostic(failure), tree, checks } as const
})
