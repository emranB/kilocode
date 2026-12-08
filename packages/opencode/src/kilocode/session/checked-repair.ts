import path from "node:path"
import { isRecord } from "@/util/record"
import type { MessageV2 } from "@/session/message-v2"
import { exactReplacementPresent } from "./exact-replacement"
import { unchangedPath } from "./unchanged-mutations"

export type CheckedRepair = {
  command: string
  failure: string
  file: string
  line: number
  text: string
  hash: string
  bindings: string[]
}

export function requestsRepair(text: string) {
  return (
    /^\s*(?:(?:please|kindly)\s+|(?:can|could|would)\s+you\s+(?:please\s+)?)?(?:implement|build|create|fix|repair|update|modify|add|complete|resolve|write|develop)\b/i.test(
      text,
    ) &&
    !/\b(?:ask me|let me (?:choose|decide)|confirm with me|wait for my (?:approval|decision)|(?:ask|wait) (?:first|before))\b/i.test(
      text,
    )
  )
}

export function latestCheckedRepair(
  history: MessageV2.WithParts[],
  owner: string,
  root: string,
  commands: ReadonlySet<string>,
) {
  let result: { site: CheckedRepair; needsInspection: boolean } | undefined
  for (const message of history) {
    if (message.info.role !== "assistant" || message.info.parentID !== owner) continue
    for (const part of message.parts) {
      if (part.type !== "tool" || (part.state.status !== "completed" && part.state.status !== "error")) continue
      const state = part.state
      if (
        (state.status === "error" &&
          state.metadata?.permissionDecision !== "policy-denied" &&
          /user rejected|permission[^\n]*denied|cancelled|aborted/i.test(state.error)) ||
        (part.tool === "question" && state.status === "completed" && state.metadata?.dismissed)
      )
        return
      if (
        state.status === "completed" &&
        ["edit", "write", "apply_patch", "multiedit", "unlink", "rmdir"].includes(part.tool) &&
        !unchangedPath(part)
      )
        result = undefined
      if (
        part.tool === "bash" &&
        state.status === "completed" &&
        typeof state.input.command === "string" &&
        commands.has(state.input.command) &&
        (state.input.workdir === undefined ||
          (typeof state.input.workdir === "string" && path.resolve(root, state.input.workdir) === root))
      ) {
        const snapshot = state.metadata?.checkedSource
        if (result?.site.command === state.input.command) result = undefined
        const site =
          snapshot &&
          isRecord(snapshot.files) &&
          checkedRepair(root, state.input.command, Object.keys(snapshot.files), state.metadata)
        if (site) result = { site, needsInspection: false }
      }
      if (!result) continue
      if (
        part.tool === "read" &&
        state.status === "completed" &&
        state.metadata?.display?.path === path.resolve(root, result.site.file) &&
        state.metadata.display.sourceHash !== result.site.hash
      )
        result = undefined
      else if (
        state.status === "error" &&
        ((part.tool === "edit" &&
          typeof state.input.filePath === "string" &&
          path.resolve(root, state.input.filePath) === path.resolve(root, result.site.file) &&
          state.error.endsWith(exactReplacementPresent)) ||
          (part.tool === "question" && delegatesRepair(state.input, result.site)))
      )
        result.needsInspection = true
    }
  }
  return result
}

// Only a checked implementation site can drive recovery. Worker draft paths,
// test output prose, and model-generated tool arguments cannot select a target.
export function checkedRepair(
  root: string,
  command: string,
  files: string[],
  metadata: Record<string, any>,
): CheckedRepair | undefined {
  const source = metadata.checkedSource
  const contract = metadata.contract
  if (
    source?.root !== root ||
    source.command !== command ||
    typeof source.exit !== "number" ||
    source.exit === 0 ||
    typeof contract?.failure !== "string" ||
    !Array.isArray(contract.sites)
  )
    return
  for (const site of contract.sites) {
    if (
      !site ||
      !files.includes(site.file) ||
      !Number.isSafeInteger(site.line) ||
      site.line < 1 ||
      typeof site.text !== "string"
    )
      continue
    const relative = path.relative(root, path.resolve(root, site.file))
    const hash = source.files?.[site.file]
    if (
      !relative ||
      relative.startsWith(".." + path.sep) ||
      relative === ".." ||
      path.isAbsolute(relative) ||
      typeof hash !== "string" ||
      !/^[a-f0-9]{64}$/.test(hash)
    )
      continue
    const runtime =
      Array.isArray(contract.runtime) &&
      contract.runtime.find(
        (r: any) => r?.failure === contract.failure && r.site?.file === site.file && r.site.line === site.line,
      )
    const bindings: string[] = []
    for (const b of Array.isArray(runtime?.context?.parameterBindings)
      ? runtime.context.parameterBindings.slice(0, 3)
      : []) {
      if (
        b?.file === site.file &&
        Number.isSafeInteger(b.line) &&
        typeof b.text === "string" &&
        typeof b.containsFailure === "boolean" &&
        typeof b.name === "string"
      )
        bindings.push(
          "Parameter " +
            JSON.stringify(b.name.slice(0, 100)) +
            " at line " +
            b.line +
            " " +
            JSON.stringify(b.text.slice(0, 250)) +
            ". The failing line is " +
            (b.containsFailure ? "inside" : "outside") +
            " this function.",
        )
    }
    return {
      command,
      failure: contract.failure.slice(0, 300),
      file: site.file,
      line: site.line,
      text: site.text.slice(0, 360),
      hash,
      bindings,
    }
  }
}

export function repairDirection(site: CheckedRepair) {
  return [
    "The registered check " + JSON.stringify(site.command) + " failed with " + JSON.stringify(site.failure) + ".",
    "Checked source " + JSON.stringify(site.file) + " line " + site.line + " " + JSON.stringify(site.text) + ".",
    ...site.bindings,
    "Use a short exact anchor or line bounds from the latest read for one distinct implementation edit, then run the check. " +
      "Target and diff approvals are requested by the edit tool. Ask the user only for missing information or a decision about the desired behavior.",
  ].join(" ")
}

// A question about which technical action to take is distinct from a choice
// about desired behavior. Leave ambiguous questions to the user.
export function delegatesRepair(input: unknown, site: CheckedRepair) {
  if (!isRecord(input)) return false
  if (!Array.isArray(input.questions)) return !Object.keys(input).length
  if (!input.questions.length) return true
  return input.questions.every((q) => {
    if (!isRecord(q)) return false
    if (!Object.keys(q).length) return true
    if (!Array.isArray(q.options) || !q.options.length) return false
    const prompt = [q.header, q.question].filter((s): s is string => typeof s === "string").join(" ")
    const question =
      typeof q.question === "string"
        ? q.question
            .trim()
            .replaceAll("`", "")
            .replace(/[?.!]$/, "")
        : ""
    if (
      question.endsWith(" " + site.file) &&
      /^(?:may|can|should) I (?:apply |make )?(?:the |this )?(?:repair|fix)(?: (?:to|in))?$/i.test(
        question.slice(0, -site.file.length).trim(),
      ) &&
      q.options.every(
        (o) =>
          isRecord(o) && typeof o.label === "string" && /^(?:yes|no|proceed|cancel|approve|decline)$/i.test(o.label),
      )
    )
      return true
    if (
      !/\b(?:what|which)\s+(?:specific\s+|permitted\s+|next\s+)?(?:change|step|action|fix|edit)\s+(?:should|to)\b|\bchoose (?:a |the )?(?:permitted |next )?(?:edit|repair action)\b|\brequired action to (?:fix|resolve)\b|\b(?:may|should|can) I (?:proceed (?:with|to) |apply |make )?(?:the |this )?(?:fix|repair)\b/i.test(
        prompt,
      )
    )
      return false
    const options = q.options.map((o) =>
      isRecord(o) ? [o.label, o.description].filter((s) => typeof s === "string").join(" ") : "",
    )
    return (
      options.every((s) => /^(?:fix|repair|implement|update|modify|apply|correct|inspect|run)\b/i.test(s)) &&
      [prompt, ...options].some((s) => s.includes(site.file))
    )
  })
}
