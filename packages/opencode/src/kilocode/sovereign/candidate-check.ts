import { createHash, randomUUID } from "node:crypto"
import { chmod, mkdtemp, realpath, rename, rm, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { directory, openReadable, protectedName, relative } from "./filesystem"
import { checkedUnitLocations } from "./unit-progress"
import { advancedPublicUnit, changedPublicStatements, lostPublicAssertions, rejectedRepairs, publicCheckText, publicRegression, publicUnitEvidence, publicUnitFailures, publicUnitLocations, type PublicUnitLocations } from "./edit-build"
import type { SqliteSchemaPlan } from "./sqlite-contract"
import { workerFile } from "./worker-scope"

export type CandidateCheckScope = { session: string; user: string; root: string; command: string }
export type CandidateCheckPlan = CandidateCheckScope & {
  file: string
  baseHash: string
  immutable: Readonly<Record<string, string>>
  contents: readonly string[]
  returnAssertion?: {file: string; line: number; receipt: string}
  traceMissingException?: true
  sqliteSchema?: SqliteSchemaPlan
  instrumentation?: "undefined-behavior"
}
export type PublicReturnObservation = {
  file: string
  sourceHash: string
  caller: string
  callerHash: string
  line: number
  returnLine: number
  originalOutputPath: string
  outputPath: string
}
export type CandidateCheckOutcome = {
  exit: number | null
  output: string
  outputPath?: string
  diagnostic?: string
  unit?: ReturnType<typeof publicUnitEvidence>
}
export type CandidateCheckResult = {
  index: number
  original: CandidateCheckOutcome
  supplemental?: CandidateCheckOutcome
}
export type CandidateCheckRun = (check: { supplemental: boolean }) => Promise<CandidateCheckOutcome>

const registry = new Map<string, { plan: CandidateCheckPlan; expires: number }>()
const active = new Set<string>()
const sha = (text: string) => createHash("sha256").update(text).digest("hex")
const digest = /^[a-f0-9]{64}$/

function validate(plan: CandidateCheckPlan) {
  if (
    !plan.session ||
    !plan.user ||
    plan.session.length > 256 ||
    plan.user.length > 256 ||
    !plan.command ||
    plan.command !== plan.command.trim() ||
    /[\r\n\0]/.test(plan.command) ||
    plan.command.length > 2048 ||
    !path.isAbsolute(plan.root) ||
    path.resolve(plan.root) !== plan.root ||
    plan.root === path.parse(plan.root).root ||
    !digest.test(plan.baseHash) ||
    (plan.instrumentation && plan.instrumentation !== "undefined-behavior") ||
    (plan.traceMissingException && (plan.traceMissingException !== true || plan.sqliteSchema || plan.instrumentation || !/^[A-Za-z_]\w{0,63}\.py$/.test(plan.file))) ||
    (plan.sqliteSchema && plan.instrumentation)
  )
    throw new Error("Invalid candidate check scope")
  if (plan.returnAssertion) {
    const {file, line, receipt} = plan.returnAssertion
    if (!plan.immutable[file] || !file.endsWith(".py") || !Number.isInteger(line) || line < 1 || line > 16384 ||
        !receipt || !path.isAbsolute(receipt) || plan.traceMissingException || plan.sqliteSchema || plan.instrumentation ||
        !/^[A-Za-z_]\w{0,63}\.py$/.test(plan.file)) throw new Error("Invalid public return assertion")
  }
  workerFile(plan.file)
  const pins = Object.entries(plan.immutable)
  if (!pins.length || pins.length > 256 || Object.hasOwn(plan.immutable, plan.file))
    throw new Error("Invalid candidate oracle scope")
  for (const [name, hash] of pins) {
    if (
      !name ||
      name.length > 512 ||
      relative(plan.root, name) !== name ||
      name.split("/").some(protectedName) ||
      !digest.test(hash)
    )
      throw new Error("Invalid pinned candidate input")
  }
  if (!Array.isArray(plan.contents) || !plan.contents.length || plan.contents.length > 3)
    throw new Error("Supply one to three candidates")
  const distinct = new Set([plan.baseHash])
  for (const value of plan.contents) {
    if (
      typeof value !== "string" ||
      Buffer.byteLength(value) > 65536 ||
      value.includes("\0") ||
      Buffer.from(value).toString("utf8") !== value
    )
      throw new Error("Invalid candidate source text")
    const hash = sha(value)
    if (distinct.has(hash)) throw new Error("Duplicate or unchanged candidate")
    distinct.add(hash)
  }
}

export function registerCandidateCheck(plan: CandidateCheckPlan): string {
  validate(plan)
  const now = performance.now()
  for (const [id, record] of registry) if (record.expires <= now) registry.delete(id)
  if (registry.size >= 64) throw new Error("Too many pending candidate checks")
  const token = randomUUID()
  registry.set(token, { plan: structuredClone(plan), expires: now + 300_000 })
  return token
}

export function claimCandidateCheck(token: string, scope: CandidateCheckScope): CandidateCheckPlan {
  const record = registry.get(token)
  if (record && record.expires <= performance.now()) registry.delete(token)
  if (
    !record ||
    !registry.has(token) ||
    record.plan.session !== scope.session ||
    record.plan.user !== scope.user ||
    record.plan.root !== scope.root ||
    record.plan.command !== scope.command
  )
    throw new Error("No matching candidate check")
  registry.delete(token)
  return record.plan
}

// Open only ordinary, singly linked files in the granted projection. Stream the
// entire file so an oracle outside the displayed read window is still checked.
async function verifyFile(stage: string, name: string, expected: string, signal: AbortSignal) {
  signal.throwIfAborted()
  await using file = await openReadable(stage, path.join(stage, name))
  const before = await file.stat({ bigint: true })
  const hash = createHash("sha256")
  const buffer = Buffer.allocUnsafe(64 * 1024)
  for (;;) {
    signal.throwIfAborted()
    const { bytesRead } = await file.read(buffer, 0, buffer.length, null)
    if (!bytesRead) break
    hash.update(buffer.subarray(0, bytesRead))
  }
  const after = await file.stat({ bigint: true })
  if (before.ctimeNs !== after.ctimeNs || after.nlink !== 1n || hash.digest("hex") !== expected)
    throw new Error("Candidate checkpoint changed: " + name)
  return after
}

export function improvedPublicCandidate(root: string, immutable: Record<string, string>, rows: CandidateCheckResult[],
  failures: string[], locations?: PublicUnitLocations) {
  let best: CandidateCheckResult | undefined
  for (const row of rows) {
    const next = row.original.unit?.failures ?? publicUnitFailures(row.original.output)
    const nextLocations = row.original.unit?.locations ?? publicUnitLocations(root, row.original.output, immutable)
    if (next && !lostPublicAssertions(locations, nextLocations).length && (publicRegression(next, failures) || advancedPublicUnit(locations, nextLocations))) {
      best = row
      failures = next
      locations = nextLocations
    }
  }
  return best
}

type Checkpoint = {tree: string; file: string; sha: string}
export type CheckedComparison = Checkpoint & {evidence: string}
export type CheckedTrace = Checkpoint & {receipt: string; lines: Set<number>}

export function candidateChange(root: string, offer: Checkpoint & {source: string; contents: readonly string[]},
  row: CandidateCheckResult, receipt: string) {
  const failed = row.original.exit === 0 && row.supplemental ? row.supplemental : row.original
  return {candidate: row.index + 1, file: path.relative(root, offer.file), sourceHash: offer.sha, snapshot: offer.tree,
    receipt, change: changedPublicStatements(offer.source, offer.contents[row.index]), exit: failed.exit,
    diagnostic: candidateDiagnostic(root, failed), fullOutput: failed.outputPath}
}

export function checkedSourceKey(tree: string, file: string, sha: string) {
  return JSON.stringify([tree, file, sha])
}

function matches(checkpoint: Checkpoint, tree: string | undefined, file: string, sha: string) {
  return !!tree && checkpoint.tree === tree && checkpoint.file === file && checkpoint.sha === sha
}

export function comparisonFeedback(last: CheckedComparison | undefined, tree: string | undefined, file: string, sha: string) {
  if (!last || !matches(last, tree, file, sha)) return ""
  return "\nPrevious alternatives checked on this exact source. Each change and result came from the same disposable copy.\n" + last.evidence
}

export type EditValidation = Checkpoint & {reasons: string[]; rejectedAlternatives?: boolean}

export function validationFeedback(last: EditValidation | undefined, tree: string | undefined, file: string, sha: string) {
  if (!last || !matches(last, tree, file, sha)) return ""
  return "\nValidation of the previous exact edits against this original file " + sha +
    ". Every before string must match the same original source. Each alternative is atomic.\n" + last.reasons.join("\n")
}

export function checkedProposalMessage(root: string, input: string | Record<string, unknown>, feedback: string,
  evidence: {tree?: string; file: string; sha: string; comparison?: CheckedComparison; trace?: CheckedTrace; exits?: ReadonlySet<number>; drafts?: string},
  rejections = rejectedRepairs()) {
  const {tree, file, sha, comparison, trace, exits} = evidence
  const execution = trace && exits && matches(trace, tree, file, sha) ? {
    executedConditionalExits: [...exits].filter(line => trace.lines.has(line)),
    executionSource: {file: path.relative(root, file), sourceHash: sha, snapshot: tree, receipt: trace.receipt},
  } : undefined
  const proposal = typeof input === "string"
    ? input + (execution ? "\n" + JSON.stringify(execution) : "")
    : JSON.stringify({...input, ...execution})
  return rejections.messages(root, tree && checkedSourceKey(tree, file, sha), proposal, feedback, {
    comparison: comparisonFeedback(comparison, tree, file, sha), drafts: evidence.drafts,
  })[0]
}

export function candidateDiagnostic(root: string, outcome: CandidateCheckOutcome) {
  if (outcome.unit) return outcome.unit.diagnostic
  if (outcome.diagnostic) return outcome.diagnostic
  const output = publicCheckText(root, outcome.output).trim()
  if (output.length <= 1100) return output
  const notices = output.split("\n").filter(line => /\b(?:error|fail(?:ed|ure)?|panic|fatal|exception)\b/i.test(line))
  const excerpts = [output.slice(0, 230), ...notices.slice(0, 3).map(line => line.trim().slice(0, 180)), output.slice(-250)]
  return [...new Set(excerpts)].join("\n...\n")
}

function bounded(result: CandidateCheckOutcome, plan: CandidateCheckPlan): CandidateCheckOutcome {
  const unit = result.exit === 0 ? undefined : publicUnitEvidence(plan.root, result.output, plan.immutable)
  const bytes = Buffer.from(result.output)
  let output = result.output
  if (bytes.length > 4000) {
    const separator = "\n...\n"
    let head = 1000
    while ((bytes[head] & 0xc0) === 0x80) head--
    let tail = bytes.length - (4000 - head - Buffer.byteLength(separator))
    while ((bytes[tail] & 0xc0) === 0x80) tail++
    output = bytes.toString("utf8", 0, head) + separator + bytes.toString("utf8", tail)
  }
  const diagnostic = !unit && result.exit !== 0 && output !== result.output ? candidateDiagnostic(plan.root, result) : undefined
  return { exit: result.exit, output, ...(diagnostic && { diagnostic }), ...(unit && { unit }), ...(result.outputPath && { outputPath: result.outputPath }) }
}

export async function evaluateCandidateCheck(
  plan: CandidateCheckPlan,
  stageFD: number,
  run: CandidateCheckRun,
  signal: AbortSignal,
  checkBase?: () => Promise<boolean>,
): Promise<CandidateCheckResult[]> {
  validate(plan)
  signal.throwIfAborted()
  if (!Number.isSafeInteger(stageFD) || stageFD < 0) throw new Error("Invalid candidate projection descriptor")
  const descriptor = "/proc/self/fd/" + stageFD
  const stage = await realpath(descriptor)
  const root = await realpath(plan.root)
  const scratch = await realpath(tmpdir())
  if (
    path.dirname(stage) !== scratch ||
    !/^sovereign-process-[a-zA-Z0-9]+$/.test(path.basename(stage)) ||
    stage === root ||
    stage.startsWith(root + path.sep) ||
    root.startsWith(stage + path.sep) ||
    active.has(stage)
  )
    throw new Error("Candidate check requires an exclusive disposable projection")
  active.add(stage)
  try {
    const pins = Object.entries(plan.immutable)
    const checkpoint = async (hash: string) => {
      if ((await realpath(descriptor)) !== stage) throw new Error("Candidate projection changed")
      for (const [file, digest] of pins) await verifyFile(stage, file, digest, signal)
      return verifyFile(stage, plan.file, hash, signal)
    }
    const source = await checkpoint(plan.baseHash)
    if (checkBase) {
      const compare = await checkBase()
      await checkpoint(plan.baseHash)
      if (!compare) return []
    }
    await using parent = await directory(stage, path.dirname(plan.file))
    const leaf = path.join("/proc/self/fd/" + parent.handle.fd, path.basename(plan.file))
    const backup = await mkdtemp(path.join(scratch, "sovereign-candidates-"))
    const saved = path.join(backup, "original")
    const next = path.join(backup, "next")
    const results: CandidateCheckResult[] = []
    try {
      signal.throwIfAborted()
      await rename(leaf, saved)
      try {
        const actual = await stat(saved, { bigint: true })
        if (
          actual.dev !== source.dev ||
          actual.ino !== source.ino ||
          actual.nlink !== 1n ||
          actual.size !== source.size ||
          actual.mtimeNs !== source.mtimeNs
        )
          throw new Error("Candidate target changed")
        for (const [index, content] of plan.contents.entries()) {
          signal.throwIfAborted()
          await writeFile(next, content, { flag: "wx", mode: 0o600 })
          await chmod(next, Number(source.mode & 0o777n))
          await rename(next, leaf)
          const hash = sha(content)
          await checkpoint(hash)
          const raw = await run({ supplemental: false })
          const original = bounded(raw, plan)
          if (original.unit) original.unit.locations = await checkedUnitLocations(stage, root, plan.command, raw.output, plan.immutable) ?? original.unit.locations
          await checkpoint(hash)
          const row: CandidateCheckResult = { index, original }
          results.push(row)
          if (original.exit !== 0) continue
          if (!plan.sqliteSchema && !plan.instrumentation) break
          row.supplemental = bounded(await run({ supplemental: true }), plan)
          await checkpoint(hash)
          if (row.supplemental.exit === 0) break
        }
      } finally {
        await rename(saved, leaf)
      }
    } finally {
      await rm(backup, { recursive: true, force: true })
    }
    signal.throwIfAborted()
    return results
  } finally {
    active.delete(stage)
  }
}
