import { Effect } from "effect"
import { ollamaHasModel, ollamaInstalledModels } from "@opencode-ai/core/util/ollama"
import { handoffOrder, inModelSuite } from "@opencode-ai/core/util/sovereign-routing"
import type { MessageV2 } from "@/session/message-v2"
import type { Provider } from "@/provider/provider"
import type { Check } from "./evidence"
import { readModelRouting } from "./routing"

type Selection = MessageV2.User["model"]

export function installed(provider: Provider.Interface, requested: Selection) {
  const suite = readModelRouting()
  if (!suite || suite === true || !suite.autoEscalation || !inModelSuite(suite, requested)) {
    return Effect.succeed([requested])
  }
  return Effect.gen(function* () {
    const catalog = yield* provider.list()
    const options = catalog[requested.providerID]?.options
    if (!options || requested.providerID !== "ollama" || suite.suite === "custom") return [requested]
    const found = yield* Effect.tryPromise(() => ollamaInstalledModels(
      typeof options.baseURL === "string" ? options.baseURL : undefined,
      typeof options.apiKey === "string" ? options.apiKey : undefined,
    )).pipe(Effect.orElseSucceed(() => new Set<string>()))
    const choices = Object.values(catalog[requested.providerID]?.models ?? {})
      .filter((model) => ollamaHasModel(found, model.id))
      .map((model) => ({ providerID: model.providerID, modelID: model.id }))
    const ordered = handoffOrder(suite, choices).reverse()
    return ordered.length ? ordered : [requested]
  })
}

export const parallel = [
  "Use the task tool for distinct, independent work when there is enough work to overlap.",
  "Run independent investigations in background at the current model tier. Keep writes in the parent unless workers have disjoint, explicit scope.",
  "Collect required results, apply their findings to the working tree, and verify the combined candidate before reporting success.",
].join(" ")

export function diagnostic(check: Pick<Check, "name" | "output" | "evidence">) {
  if (check.evidence) return JSON.stringify(check.evidence)
  const output = check.output.replace(/^(?:id|pid|lifetime|cwd|command): .*$/gm, "").replace(/\n{3,}/g, "\n\n").trim()
  return check.name + "\n" + output
}

export function recovery(route: readonly Selection[]) {
  let tier = 0
  let count = 0
  const history: string[] = []
  const advance = () => {
    if (tier + 1 >= route.length) return false
    tier++
    count = 0
    history.length = 0
    return true
  }
  return {
    advance,
    get model() {
      return route.at(tier)
    },
    fail(signature: string) {
      count++
      history.push(signature)
      if (history.length > 4) history.shift()
      const same = history.slice(-3).every((value) => value === signature) && history.length >= 3
      const cycle = history.length >= 4 && history.at(-1) === history.at(-3) && history.at(-2) === history.at(-4)
      if (count >= 2 && advance()) return "handoff"
      if (tier + 1 === route.length && (same || cycle)) return "stalled"
      return count % 2 ? "diagnostic" : "requirements"
    },
  }
}

export const mutationTools = new Set(["write", "edit", "apply_patch", "multiedit"])
export const observationTools = new Set(["read", "glob", "grep"])

// Preserve the latest copy of each identical observation in the model input.
export function dedupeObservations(messages: MessageV2.WithParts[]): MessageV2.WithParts[] {
  const seen = new Map<string, Set<string>>()
  return messages.slice().reverse().map(message => ({
    ...message,
    parts: message.parts.slice().reverse().map(part => {
      if (part.type !== "tool" || !observationTools.has(part.tool) ||
        part.state.status !== "completed" || part.state.attachments?.length || part.state.time.compacted ||
        part.state.output.length < 160) return part
      const outputs = seen.get(part.tool) ?? new Set<string>()
      seen.set(part.tool, outputs)
      if (!outputs.has(part.state.output)) {
        outputs.add(part.state.output)
        return part
      }
      return { ...part, state: { ...part.state, output: "Identical result. See the most recent copy of this observation." } }
    }).reverse(),
  })).reverse()
}
