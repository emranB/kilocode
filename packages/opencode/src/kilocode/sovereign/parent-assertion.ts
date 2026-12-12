import path from "node:path"
import { Effect } from "effect"
import { assertWrite } from "@kilocode/sandbox"
import type { MessageV2 } from "@/session/message-v2"
import { checkCalls } from "./check-context"
import { captureFile } from "./worker-checkpoint"
import type { WorkerPlan } from "./worker-scope"

// Ownership comes from the pinned branch declaration. A public stack frame,
// import or matching line is evidence for inspection, never an edit selector.
export const parentAssertion = Effect.fn("Sovereign.parentAssertion")(function* (
  root: string, command: string, part: MessageV2.ToolPart, plan: WorkerPlan,
  pins: Record<string, string>, permitted: (file: string, edit: boolean) => boolean,
) {
  if (part.tool !== "bash" || part.state.status !== "completed" || part.state.input.command !== command) return
  const { candidateCheck, instrumentation, sqliteSchema } = part.state.input
  if (candidateCheck || instrumentation || sqliteSchema || Array.isArray(part.state.metadata.checks)) return
  const { checkedSource: checked, contract, exit } = part.state.metadata
  if (!checked || checked.root !== root || checked.command !== command || !Number.isSafeInteger(exit) ||
      exit === 0 || checked.exit !== exit || typeof contract?.failure !== "string" || contract.failure !== checked.failure) return
  const sites = contract.sites
  if (!Array.isArray(sites) || sites.length !== 1) return
  const site = sites[0]
  if (!site || typeof site.file !== "string" || typeof site.text !== "string" || !Number.isSafeInteger(site.line) || site.line < 1) return
  const comparison = /\bexpected:/i.test(contract.failure) && /\bactual:/i.test(contract.failure)
  // Evaluating an operand can throw before the assertion compares its values.
  const operandFailure = /^error:\s*\S/i.test(contract.failure) && /^assert(?:\.\w+)?\s*\(/.test(site.text) &&
    Object.hasOwn(pins, site.file) && contract.progress?.file === site.file
  if (!comparison && !operandFailure) return
  const owners = plan.branches.filter(b => b.context.includes(site.file) && plan.plans[b.name]?.join(" ") === command)
  if (!permitted(site.file, false)) return
  const result = "Public check result: " + contract.failure + "\nRead-only assertion: " + site.file + ":" + site.line
  if (!Object.hasOwn(pins, site.file)) return owners.length && !permitted(site.file, true) ? result : undefined
  const caller = yield* Effect.tryPromise(() => captureFile(root, site.file, false))
  if (!caller.content || caller.file?.sha !== pins[site.file]) return
  const lines = caller.content.split(/\r?\n/)
  if (lines[site.line - 1]?.trim().slice(0, 360) !== site.text) return
  const branch = owners[0]
  if (owners.length !== 1 || branch.files.length !== 1) return result
  const file = branch.files[0]
  if (Object.hasOwn(pins, file) || !Object.hasOwn(checked.files ?? {}, file) || !permitted(file, true)) return result
  const writable = yield* Effect.result(assertWrite(path.join(root, file)))
  if (writable._tag === "Failure") return result
  const source = yield* Effect.tryPromise(() => captureFile(root, file, false))
  if (source.content === null || !source.file || source.file.sha !== checked.files[file]) return result
  const numbered = new Map(lines.map((s, i) => [i + 1, s] as const))
  const window = [...numbered].filter(([n]) => n >= site.line - 4 && n <= site.line)
  const { imports } = checkCalls(site.file, numbered, window, false)
  const rows = new Map(window)
  const prior = contract.progress?.file === site.file && contract.progress.steps?.at(-1)
  if (Number.isSafeInteger(prior?.line) && prior.line > 0 && prior.line < site.line &&
      lines[prior.line - 1]?.trim() === prior.text) rows.set(prior.line, lines[prior.line - 1])
  for (const link of imports) if (link.file === file) rows.set(link.n, lines[link.n - 1])
  const excerpt = source.content.split(/\r?\n/).slice(0, 12)
  return [result, "Writable implementation in the declared branch: " + file + " (checked SHA-256 " + source.file.sha + ")",
    "Current source from line 1 (up to 12 lines, 240 characters each): " + JSON.stringify(excerpt.map(s => s.slice(0, 240))),
    "Public caller lines: " + JSON.stringify([...rows].sort(([a], [b]) => a - b).map(([n, s]) => [n, s.slice(0, 240)])),
    "Inspect the implementation with the normal tools. Any edit requires its usual authorization."].join("\n")
})
