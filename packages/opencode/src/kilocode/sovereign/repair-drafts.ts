import type { JSONSchema7 } from "ai"
import { checkedProposalContent, checkedProposalSchema, checkedRegionContent, correctDraft, draftCorrectionSchema } from "./edit-build"
import { sourceDigest } from "./source-edit"

const hash = (text: string) => sourceDigest(Buffer.from(text))
export type RejectedFragment = { label: string; text: string; postimage?: string; selector?: object; reason?: string }

// Extract the submitted replacement bytes, in submission order. A single-edit
// postimage is used only as a replay fingerprint, never as a pending write.
export function rejectedFragments(base: string, response: string, file: string, alternative = ""): RejectedFragment[] {
  let value
  try { value = JSON.parse(response) } catch { return [] }
  if (Array.isArray(value?.regions) && value.regions.length <= 4)
    return value.regions.flatMap((region: Record<string, unknown>, index: number) =>
      region && typeof region.sourceCode === "string" ? [{
        label: alternative + "region " + (index + 1), text: region.sourceCode,
        selector: { startLine: Number.isSafeInteger(region.startLine) ? region.startLine : undefined,
          endLine: Number.isSafeInteger(region.endLine) ? region.endLine : undefined },
        postimage: checkedRegionContent(base, JSON.stringify({regions: [region]}), file),
      }] : [])
  if (Array.isArray(value?.edits) && value.edits.length <= 4)
    return value.edits.flatMap((edit: Record<string, unknown>, index: number) =>
      edit && typeof edit.before === "string" && typeof edit.after === "string" ? [{
        label: alternative + "edit " + (index + 1), text: edit.after,
        selector: { beforeHash: hash(edit.before), offset: base.indexOf(edit.before), length: edit.before.length },
        postimage: checkedProposalContent(JSON.stringify({edits: [edit]}), base, true),
      }] : [])
  return []
}

type Draft = Omit<RejectedFragment, "postimage" | "reason"> & { id: string; sha256: string; rejection: string; receipt: string }
export type DraftScope = { workspace: string; user: string; command: string; checkpoint: string; file: string; baseHash: string }

export function syntaxRepairSchema(lines: number[], id: string): JSONSchema7 {
  return {type: "object", additionalProperties: false, properties: {
    ...checkedProposalSchema(false).properties, ...draftCorrectionSchema(lines).properties, continueDraft: {type: "string", enum: [id]},
  }, oneOf: [{required: ["sourceCode"]}, {required: ["continueDraft", "replacements"]}]}
}

export function syntaxRepairContent(saved: string, draft: {id: string; text: string}, response: string, lines: number[]) {
  let answer
  try { answer = JSON.parse(response) } catch { return }
  if (!answer || typeof answer !== "object") return
  const fields = Object.keys(answer)
  if (fields.length === 1 && fields[0] === "sourceCode") return checkedProposalContent(response, saved, false)
  if (fields.length === 2 && answer.continueDraft === draft.id && fields.includes("replacements"))
    return correctDraft(draft.text, response, lines)
}

export function repairDrafts() {
  // Owned by one parent invocation. A new rejection replaces the inline group,
  // while all rejected postimages remain ineligible on their original base.
  const scopes = new Map<string, { latest: Draft[]; saved: Map<string, Draft>; rejected: Set<string> }>()
  const pages = new Set<string>()
  let requested: { key: string; id: string; offset: number } | undefined
  return {
    remember(scope: DraftScope, receipt: string, reason: string, fragments: RejectedFragment[]) {
      if (!fragments.length) return
      const key = JSON.stringify(scope)
      const history = scopes.get(key) ?? { latest: [], saved: new Map<string, Draft>(), rejected: new Set<string>() }
      const entries = fragments.map(({label, text, selector, postimage, reason: individual}) => {
        if (postimage !== undefined) history.rejected.add(hash(postimage))
        const sha256 = hash(text)
        return { label, id: hash(JSON.stringify([key, receipt, label, sha256])), sha256, receipt, selector, text, rejection: (individual ?? reason).slice(0, 900) }
      })
      for (const entry of entries) history.saved.set(entry.id, entry)
      history.latest = entries
      scopes.set(key, history)
      requested = undefined
      return entries[0].id
    },
    rejects(scope: DraftScope, content: string) {
      return scopes.get(JSON.stringify(scope))?.rejected.has(hash(content))
    },
    view(scope: DraftScope, context: number) {
      const key = JSON.stringify(scope)
      const history = scopes.get(key)
      if (!history) return
      const {latest: drafts, saved} = history
      const budget = Math.max(32, Math.min(3000, Math.floor(context / 8)))
      const page = requested?.key === key && requested
      const selected = page && saved.get(page.id)
      const visible = selected && !drafts.includes(selected) ? [...drafts, selected] : drafts
      const share = Math.floor(budget / visible.length)
      const evidence = visible.map(({text, ...identity}) => {
        const offset = page && page.id === identity.id ? page.offset : 0
        const excerpt = text.slice(offset, offset + share)
        return { ...identity, length: text.length, offset, excerpt, nextOffset: offset + excerpt.length < text.length ? offset + excerpt.length : undefined }
      })
      return {
        message: "\nRead-only repair evidence. The saved file is the edit base. The drafts record the cited rejections. To inspect more text, return only readDraft with its id and zero-based UTF-16 offset.\n" +
          JSON.stringify({file: scope.file, baseHash: scope.baseHash, checkpoint: scope.checkpoint, drafts: evidence}),
        schema(schema: JSONSchema7): JSONSchema7 {
          return { ...schema, required: undefined, properties: { ...schema.properties, readDraft: {
            type: "object", required: ["id", "offset"], additionalProperties: false, properties: {
              id: { type: "string", enum: [...saved.keys()] }, offset: { type: "integer", minimum: 0 },
            },
          } }, oneOf: [...(schema.oneOf ?? [{required: schema.required}]), {required: ["readDraft"]}] }
        },
        // Even a malformed/mixed read request cannot fall through to an edit.
        read(response: string) {
          let value
          try { value = JSON.parse(response) } catch { return false }
          if (!value || typeof value !== "object" || !Object.hasOwn(value, "readDraft")) return false
          const read = value.readDraft
          const draft = saved.get(read?.id)
          const pageKey = JSON.stringify([read?.id, read?.offset])
          if (Object.keys(value).length !== 1 || !draft || Object.keys(read).length !== 2 || !Number.isSafeInteger(read.offset) || read.offset < 0 ||
              read.offset >= draft.text.length || pages.has(pageKey)) return "invalid"
          pages.add(pageKey)
          requested = { key, id: draft.id, offset: read.offset }
          return "page"
        },
      }
    },
  }
}
