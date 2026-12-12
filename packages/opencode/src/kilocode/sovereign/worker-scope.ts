import { Schema } from "effect"
import type { Item } from "./checklist"
import { protectedName } from "./filesystem"
import { ConfigProtection } from "@/kilocode/permission/config-paths"

const Command = Schema.Array(Schema.String)
const Tier = Schema.Literals(["lower", "same", "higher"])
export const Worker = Schema.Struct({
  name: Schema.String,
  request: Schema.String,
  files: Schema.Array(Schema.String),
  context: Schema.Array(Schema.String),
  model: Schema.optional(Schema.String),
  tier: Schema.optional(Tier),
  reason: Schema.optional(Schema.String),
})
export const WorkerPlan = Schema.Struct({
  branches: Schema.Array(Worker),
  plans: Schema.Record(Schema.String, Command),
  contracts: Schema.optional(Schema.Record(Schema.String, Command)),
  checks: Schema.Struct({ gate: Command, behavior: Command }),
})
export type WorkerPlan = Schema.Schema.Type<typeof WorkerPlan>
export type Worker = Schema.Schema.Type<typeof Worker>

export function workerFile(file: string) {
  const parts = file.split("/")
  if (
    file.length > 512 ||
    !parts.every(
      (p) =>
        /^[\w-][\w.-]*$/.test(p) &&
        !Object.hasOwn(Object.prototype, p) &&
        p !== "prototype" &&
        !p.endsWith(".") &&
        !protectedName(p),
    ) ||
    ConfigProtection.isRelative(file) ||
    file === "sovereign.verify.json"
  )
    throw new Error("Invalid or protected worker path: " + file)
  return file
}

export function workerCheck(args: readonly string[]) {
  if (
    args[0] !== "node" ||
    args.length < 2 ||
    args.length > 32 ||
    !args.every((arg) => /^[a-zA-Z0-9@._/=+-]{1,240}$/.test(arg))
  )
    throw new Error("Unsupported confined verification command")
  const file = args[1] === "--check" || args[1] === "--test" ? args[2] : args[1]
  if (!file || !/\.(?:cjs|mjs|js)$/.test(workerFile(file)) || file.startsWith("-"))
    throw new Error("Verification requires an approved JavaScript input")
  return file
}

// Only the runtime may construct a single worker from a reviewed checklist item.
export function itemWorkerPlan(item: Item): WorkerPlan {
  const command = item.check.split(" ")
  const plan = {
    branches: [{ name: "item", request: item.title, files: item.files, context: item.read }],
    plans: { item: command }, checks: { gate: command, behavior: command },
  }
  validateWorkerPlan(plan, true)
  return plan
}

export function validateWorkerPlan(plan: WorkerPlan, checklist = false) {
  const writes = new Set<string>()
  const names = new Set<string>()
  if (checklist ? plan.branches.length !== 1 : plan.branches.length < 2 || plan.branches.length > 3)
    throw new Error("Select two or three independent worker scopes")
  const syntaxOnly = (command: readonly string[]) =>
    checklist && command.length === 3 && command[1] === "--check" && plan.branches[0].files.includes(workerCheck(command))
  for (const branch of plan.branches) {
    if (
      !/^[\w-]{1,64}$/.test(branch.name) ||
      Object.hasOwn(Object.prototype, branch.name) ||
      branch.name === "prototype" ||
      names.has(branch.name) ||
      !branch.request.trim() ||
      branch.request.length > 6000 ||
      !branch.files.length ||
      branch.files.length > 12 ||
      branch.context.length > 24
    )
      throw new Error("Invalid worker scope")
    names.add(branch.name)
    for (const file of [...branch.files, ...branch.context]) workerFile(file)
    for (const file of branch.files) {
      const key = file.toLowerCase()
      if ([...writes].some((other) => other === key || other.startsWith(key + "/") || key.startsWith(other + "/")))
        throw new Error("Overlapping worker write grants: " + file)
      writes.add(key)
    }
    const commands = [plan.plans[branch.name], plan.contracts?.[branch.name]].filter(Boolean)
    if (!plan.plans[branch.name]) throw new Error("Missing branch verification")
    for (const command of commands) {
      const script = workerCheck(command!)
      if (!branch.context.includes(script) && !syntaxOnly(command!)) throw new Error("Branch check is outside its read-only context: " + script)
    }
  }
  for (const key of [...Object.keys(plan.plans), ...Object.keys(plan.contracts ?? {})])
    if (!names.has(key)) throw new Error("Unscoped verification command")
  for (const command of [plan.checks.gate, plan.checks.behavior])
    if (!syntaxOnly(command) && !plan.branches.some((b) => b.context.includes(workerCheck(command))))
      throw new Error("Integration check lacks a parent read grant")
  const checks = [
    ...Object.values(plan.plans),
    ...Object.values(plan.contracts ?? {}),
    plan.checks.gate,
    plan.checks.behavior,
  ]
  if (checks.some((command) => !syntaxOnly(command) && writes.has(workerCheck(command).toLowerCase())))
    throw new Error("Verification inputs must remain immutable")
}

export function workerModel(
  branch: Pick<Worker, "model" | "tier" | "reason">,
  parent: string,
  allow: readonly string[],
  ceiling: string,
) {
  const upper = allow.indexOf(ceiling)
  const choices = upper < 0 ? [] : allow.slice(0, upper + 1)
  const here = choices.indexOf(parent)
  if (here < 0) throw new Error("Parent model is outside the configured worker model policy")
  const delta = branch.tier === "lower" ? -1 : branch.tier === "higher" ? 1 : 0
  const model = branch.model ?? choices[here + delta]
  if (!model || !choices.includes(model) || (branch.tier && Math.sign(choices.indexOf(model) - here) !== delta))
    throw new Error("Requested worker tier or model is outside the approved route")
  return {
    model,
    reason:
      branch.reason?.slice(0, 500) ||
      (branch.model || delta ? "Explicit task-level model selection" : "Inherited parent model"),
  }
}

const draftTarget = {
  branch: Schema.String,
  file: Schema.String,
  candidate: Schema.optional(Schema.String),
  checkpoint: Schema.optional(Schema.String),
}
export const PrivateDraftRequest = Schema.Union([
  Schema.Struct({ ...draftTarget, offset: Schema.optional(Schema.Int), edits: Schema.optionalKey(Schema.Never) })
    .annotate({ description: "Read a checked private page at the optional offset." }),
  Schema.Struct({
    ...draftTarget,
    edits: Schema.Array(Schema.Struct({ oldString: Schema.String, newString: Schema.String })),
    offset: Schema.optionalKey(Schema.Never),
  }).annotate({ description: "Apply exact replacements to the checked private file. Omit the page offset." }),
])
export type PrivateDraftRequest = Schema.Schema.Type<typeof PrivateDraftRequest>

export function privateBatchStatus(report: {
  checkpoint: string
  editableFiles: string[]
  workers: { branch: string; files: string[] }[]
}) {
  return [
    "Worker verification failed before publication at checkpoint " + report.checkpoint + ".",
    "Declared editable project files: " + report.editableFiles.join(", ") + ". The unverified worker changes are private.",
    ...report.workers.map(worker => "Retained private branch " + worker.branch + " passed its branch checks. " +
      "Files: " + JSON.stringify(worker.files) + ". Changing its inputs invalidates this receipt."),
  ].join("\n")
}

export function draftPage(text: string, offset: number, size = 3200) {
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > text.length)
    throw new Error("The private page offset is outside the retained file.")
  if (offset && /[\uDC00-\uDFFF]/.test(text[offset] ?? "") && /[\uD800-\uDBFF]/.test(text[offset - 1]))
    throw new Error("The private page must start at a character boundary.")
  let end = Math.min(text.length, offset + size)
  if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1])) end--
  return { offset, text: text.slice(offset, end), total: text.length, ...(end < text.length && { nextOffset: end }) }
}
