import path from "node:path"
import { diffLines } from "diff"
import { exactReplacementPresent } from "@/kilocode/session/exact-replacement"
import { mutationFiles } from "@/kilocode/sovereign/verification-progress"
import { captureFile } from "@/kilocode/sovereign/worker-checkpoint"
import { observedPage, permissionErrorText } from "@/kilocode/sovereign/observed-lines"
import type { ObservedSelectorError } from "@/kilocode/sovereign/source-edit"
import type { MessageV2 } from "@/session/message-v2"

type ReadWindow = { text: string; lineStart: number; complete: boolean; sourceHash?: string }

function observedOffset(window: ReadWindow | undefined, original: string, changeStart: number) {
  if (!window) return 1
  const lineEnd = original.indexOf("\n", changeStart)
  const nearby = original.slice(0, lineEnd < 0 ? original.length : lineEnd).split("\n").slice(-4).reverse()
  const lines = window.text.split("\n")
  for (const line of nearby) {
    if (!/[\p{L}\p{N}]/u.test(line)) continue
    const index = lines.indexOf(line)
    if (index >= 0 && index === lines.lastIndexOf(line)) return window.lineStart + Math.max(0, index - 20)
  }
  return 1
}

type Input = { before: string; after: string; offset: number }

// Shared surrounding context may be removed on retry, but a different change in the same file
// must not clear the failure. Only compare the differing text of the two submitted replacements.
function change(oldText: unknown, newText: unknown, window?: ReadWindow): Input | undefined {
  if (typeof oldText !== "string" || typeof newText !== "string") return
  const before = oldText.replaceAll("\r\n", "\n")
  const after = newText.replaceAll("\r\n", "\n")
  let start = 0
  while (start < before.length && start < after.length && before[start] === after[start]) start++
  let left = before.length
  let right = after.length
  while (left > start && right > start && before[left - 1] === after[right - 1]) {
    left--
    right--
  }
  return {
    before: before.slice(start, left),
    after: after.slice(start, right),
    offset: observedOffset(window, before, start),
  }
}

type PendingEdit = {
  path: string
  change: Input
  replacement: string
  originalText: string
  failureReceipt: string
  selector?: ObservedSelectorError["selector"]
  retry?: { oldString: string; newString: string }
  repeated?: boolean
  expectedSourceHash?: string
  rangeGuidance?: string
  alternative?: { snapshot: string; replacementReceipt: string }
  read: boolean
  all: boolean
  missing: boolean
  ambiguous?: boolean
  search?: { path: string; pattern: string }
  searched: boolean
  candidates: string[]
  inspected: Set<string>
  confirmed: Set<string>
  blocked?: string
}

// A copied call/expression may include punctuation belonging to its surrounding
// statement. Only trim unchanged edges of both inputs. The remaining literal
// must identify one occurrence in a complete, current read of this file.
function observedRetry(item: PendingEdit, window: ReadWindow | undefined) {
  if (!window?.complete || item.all || item.ambiguous || item.missing || item.blocked) return
  const before = item.originalText
  const after = item.replacement
  const source = window.text
  if (before === after || before.length > 400 || after.length > 400 || source.includes(before) || /[\r\n]/.test(before + after)) return
  let left = 0
  let right = 0
  const edge = (char: string) => /^[ \t()[\]{},;]$/.test(char)
  while (left < 8 && before[left] === after[left] && edge(before[left] ?? "")) left++
  while (right < 8 && right < Math.min(before.length, after.length) - left &&
    before.at(-1 - right) === after.at(-1 - right) && edge(before.at(-1 - right)!)) right++
  if (!left && !right) return
  const core = before.slice(left, before.length - right)
  if ((core.match(/[\p{L}\p{N}_$]+/gu) ?? []).length < 2) return
  const at = source.indexOf(core)
  if (at < 0 || at !== source.lastIndexOf(core)) return
  const word = (char: string | undefined) => !!char && /^[\p{L}\p{N}_$]$/u.test(char)
  if ((word(core[0]) && word(source[at - 1])) || (word(core.at(-1)) && word(source[at + core.length]))) return
  // Keep all matching surrounding bytes from the original proposal.
  let start = left
  let end = before.length - right
  while (start > 0 && source[at + start - left - 1] === before[start - 1]) start--
  while (end < before.length && source[at + end - left] === before[end]) end++
  const oldString = before.slice(start, end)
  const newString = after.slice(start, after.length - (before.length - end))
  let prefix = 0
  let suffix = 0
  const length = Math.min(oldString.length, newString.length)
  while (prefix < length && oldString[prefix] === newString[prefix]) prefix++
  while (suffix < length - prefix && oldString.at(-suffix - 1) === newString.at(-suffix - 1)) suffix++
  if (!/[\p{L}\p{N}_$]/u.test(oldString.slice(0, prefix)) ||
      !/[\p{L}\p{N}_$]/u.test(oldString.slice(oldString.length - suffix))) return
  return { oldString, newString }
}

// Recognize a different implementation of a failed block replacement only when
// a single real diff hunk removed its source and introduced the requested text.
// Line indentation is irrelevant here; literal characters and case still count.
function coversReplacement(item: PendingEdit, patch: unknown) {
  if (typeof patch !== "string" || item.all || item.missing || item.blocked) return false
  const lines = (text: string) => text.split(/\r?\n/).map(line => line.trim()).filter(line => /[\p{L}\p{N}]/u.test(line))
  const before = new Set(lines(item.originalText))
  const after = lines(item.replacement)
  const removed = [...before].filter(line => !after.includes(line))
  const added = after.filter(line => !before.has(line))
  if (removed.length < 2 || !added.length) return false
  for (const hunk of patch.split(/^@@[^\n]*@@[^\n]*\n/gm).slice(1)) {
    const rows = hunk.split(/\r?\n/)
    const deleted = new Set(rows.filter(line => line.startsWith("-")).map(line => line.slice(1).trim()))
    const inserted = new Set(rows.filter(line => line.startsWith("+")).map(line => line.slice(1).trim()))
    const present = rows.filter(line => /^[+ ]/.test(line)).map(line => line.slice(1).trim())
    if (removed.filter(line => deleted.has(line)).length < Math.max(2, Math.ceil(removed.length * 0.9))) continue
    if (removed.some(line => present.includes(line) && !after.includes(line))) continue
    if (!added.some(line => inserted.has(line) && /[\p{L}\p{N}]+[^\p{L}\p{N}]+[\p{L}\p{N}]+/u.test(line))) continue
    let matched = 0
    for (const line of present) if (line === added[matched]) matched++
    if (matched === added.length) return true
  }
  return false
}

function recordAlternative(item: PendingEdit, patch: unknown, receipt: string, following: MessageV2.Part[]) {
  delete item.alternative
  const boundary = following.find(next => next.type === "step-finish" || next.type === "step-start")
  if (boundary?.type === "step-finish" && boundary.snapshot && coversReplacement(item, patch)) {
    item.alternative = { snapshot: boundary.snapshot, replacementReceipt: receipt }
  }
}

function locationSearch(cwd: string, target: string) {
  const relative = path.relative(cwd, target)
  const name = path.basename(target)
  if (!relative || relative === ".." || relative.startsWith(".." + path.sep) || path.isAbsolute(relative) || !/^[\w. -]+$/.test(name)) return
  const parent = path.dirname(target)
  return { path: parent === cwd ? cwd : path.dirname(parent), pattern: "**/" + name }
}

export function pendingEdits(messages: MessageV2.WithParts[], user: string, cwd: string) {
  const pending: PendingEdit[] = []
  const applied = new Set<string>()
  const accepted = new Map<string, { input: Record<string, unknown>; receipt: string; snapshot: string }>()
  const replays: { failureReceipt: string; replacementReceipt: string; snapshot: string }[] = []
  const reads = new Map<string, ReadWindow>()
  let latest: string | undefined
  const superseded: { path: string; failureReceipt: string; replacementReceipt: string; verificationReceipt: string; snapshot: string }[] = []
  for (const message of messages) {
    if (message.info.role !== "assistant" || message.info.parentID !== user) continue
    for (const [index, part] of message.parts.entries()) {
      if (part.type !== "tool") continue
      if (part.state.status === "error" && part.state.metadata?.staleEditReplay) continue
      latest = part.id
      // A submitted replacement can come from another checkout. Only a workspace read locates its lines.
      if (part.state.status === "completed" && !["read", "glob", "grep", "ls"].includes(part.tool)) reads.clear()
      if (part.tool === "background_process" && part.state.status === "completed" &&
          part.state.input.action === "verify_project" && part.state.input.automatic === true) {
        const meta = part.state.metadata
        if (meta?.testedSnapshot && meta.testedSnapshot === meta.beforeCheck && meta.testedSnapshot === meta.afterCheck &&
            Array.isArray(meta.checks) && meta.checks.length && meta.checks.every((check: { passed?: boolean } | null) => check?.passed === true)) {
          for (let i = pending.length - 1; i >= 0; i--) {
            const item = pending[i]
            if (!item.alternative || item.alternative.snapshot !== meta.testedSnapshot) continue
            superseded.push({ path: item.path, failureReceipt: item.failureReceipt, verificationReceipt: part.id, ...item.alternative })
            pending.splice(i, 1)
          }
        }
        continue
      }
      if (part.state.status === "completed" && pending.length && (part.tool === "write" || part.tool === "apply_patch")) {
        const { input, metadata } = part.state
        const files = part.tool === "write"
          ? [{ filePath: input.filePath, patch: metadata?.filediff?.patch, type: "update" }]
          : Array.isArray(metadata?.files) ? metadata.files : []
        for (const file of files) {
          if (typeof file?.filePath !== "string") continue
          const target = path.resolve(cwd, file.filePath)
          for (const item of pending) if (item.path === target) {
            recordAlternative(item, file.type === "update" ? file.patch : undefined, part.id, message.parts.slice(index + 1))
          }
        }
        continue
      }
      if (!["glob", "read", "edit"].includes(part.tool)) continue
      const state = part.state
      if (state.status !== "error" && state.status !== "completed") continue
      // A selector rejection quotes arbitrary source and replacement text below its diagnostic.
      const selector = state.status === "error" && !state.metadata?.permissionDecision ? state.metadata?.observedSelector : undefined
      const reason = state.status === "error" ? (selector ? state.error.split("\n", 1)[0] : state.error) : ""
      const denied = state.status === "error" && (state.metadata?.permissionDecision || /permission|user (?:rejected|denied)|operator policy declined|filesystem operation denied/i.test(selector ? reason : permissionErrorText(part.tool, state)))
      if (part.tool === "glob") {
        for (const item of pending) {
          if (!item.search || item.search.path !== state.input.path || item.search.pattern !== state.input.pattern) continue
          item.searched = true
          if (denied && state.status === "error") item.blocked = state.error
          if (state.status !== "completed") continue
          if (state.metadata?.truncated || state.metadata?.partial || state.metadata?.count !== 1) continue
          item.candidates = state.output.split(/\r?\n/).filter(file => {
            const rel = path.relative(item.search!.path, file)
            return path.isAbsolute(file) && path.basename(file) === path.basename(item.path) &&
              rel !== ".." && !rel.startsWith(".." + path.sep) && !path.isAbsolute(rel)
          })
        }
        continue
      }
      if (typeof state.input.filePath !== "string") continue
      const target = path.resolve(cwd, selector?.filePath ?? state.input.filePath)
      if (denied && state.status === "error") {
        for (const item of pending) if (item.path === target || item.candidates.includes(target)) item.blocked = state.error
      }
      if (part.tool === "read") {
        reads.delete(target)
        const display = state.status === "completed" && state.metadata?.display
        if (display?.type === "file" && display.path === target && typeof display.text === "string" &&
            Number.isSafeInteger(display.lineStart) && display.lineStart >= 1) {
          reads.set(target, { text: display.text, lineStart: display.lineStart,
            sourceHash: typeof display.sourceHash === "string" && /^[a-f0-9]{64}$/.test(display.sourceHash) ? display.sourceHash : undefined,
            complete: display.lineStart === 1 && Number.isSafeInteger(display.lineEnd) &&
              display.lineEnd === display.totalLines && display.truncated === false })
        }
        for (const item of pending) {
          if (target !== item.path && !item.candidates.includes(target)) continue
          item.inspected.add(target)
          if (state.status === "completed") {
            item.confirmed.add(target)
            if (item.path === target) item.read = true
          }
        }
        continue
      }
      const missing = /(?:File .* not found|File not found:)/i.test(reason)
      if (state.status === "completed") {
        applied.add(target)
        const finish = message.parts.slice(index + 1).find(p => p.type === "step-finish" || p.type === "step-start")
        if (finish?.type === "step-finish" && finish.snapshot && state.metadata?.filediff?.patch) {
          accepted.set(target, { input: state.input, receipt: part.id, snapshot: finish.snapshot })
        } else accepted.delete(target)
        if (!pending.length) continue
      } else if (!missing && !/Could not find oldString|Found multiple matches for oldString/i.test(state.error)) continue
      // A missing anchor alone proves nothing. Match this failed edit to a successful receipt
      // and the same snapshot, with the replacement confirmed by the tool's locked file read.
      const prior = accepted.get(target)
      if (state.status === "error" && prior && state.error.endsWith(exactReplacementPresent) &&
          prior.input.oldString === state.input.oldString && prior.input.newString === state.input.newString &&
          !prior.input.replaceAll && !state.input.replaceAll) {
        const finish = message.parts.slice(index + 1).find(p => p.type === "step-finish" || p.type === "step-start")
        if (finish?.type === "step-finish" && finish.snapshot === prior.snapshot) {
          replays.push({ failureReceipt: part.id, replacementReceipt: prior.receipt, snapshot: prior.snapshot })
          continue
        }
      }
      const actualOld = state.status === "completed" ? state.metadata?.observedRange?.oldString : undefined
      const desired = change(actualOld ?? state.input.oldString, state.input.newString, reads.get(target))
      if (!desired || typeof state.input.newString !== "string") continue
      const all = state.input.replaceAll === true
      if (state.status === "completed") {
        for (let n = pending.length - 1; n >= 0; n--) {
          const item = pending[n]
          const exact = item.path === target && item.change.before === desired.before && item.change.after === desired.after
          const relocated = item.missing && item.candidates.length === 1 && item.candidates[0] === target && item.confirmed.has(target) &&
            item.replacement.length > 0 && state.input.newString.includes(item.replacement) &&
            !String(state.input.oldString).includes(item.replacement)
          const reviewed = item.selector && item.path === target && !all &&
            state.metadata?.committedWrite?.before === item.selector.sourceHash &&
            (actualOld ?? state.input.oldString) === item.selector.oldString && state.input.newString === item.replacement
          if (item.all === all && (exact || relocated || reviewed)) pending.splice(n, 1)
          else if (item.path === target) {
            recordAlternative(item, state.metadata?.filediff?.patch, part.id, message.parts.slice(index + 1))
          }
        }
      } else {
        const previous = pending.findIndex(item => item.path === target && item.change.before === desired.before &&
          item.change.after === desired.after && item.all === all)
        if (previous >= 0) {
          const [item] = pending.splice(previous, 1)
          const repeated = item.originalText === state.input.oldString && item.replacement === state.input.newString
          pending.push({ ...item, selector, originalText: String(state.input.oldString), replacement: state.input.newString, failureReceipt: part.id, repeated })
          continue
        }
        pending.push({ path: target, change: desired, replacement: state.input.newString, originalText: String(state.input.oldString), failureReceipt: part.id, selector, all, read: false,
          missing, ambiguous: /Found multiple matches for oldString/i.test(reason), search: missing ? locationSearch(cwd, target) : undefined, searched: false, candidates: [],
          inspected: new Set(), confirmed: new Set() })
      }
    }
  }
  for (const item of pending) {
    const window = reads.get(item.path)
    if (item.selector && !item.blocked && item.failureReceipt === latest) {
      const page = observedPage(messages, cwd, item.path)
      if (page?.sourceHash === item.selector.sourceHash && page.start <= item.selector.start && page.end >= item.selector.end) {
        item.read = true
        item.rangeGuidance = `Review the exact selector for lines ${item.selector.start}-${item.selector.end} of ${JSON.stringify(item.path)} in edit receipt ${item.failureReceipt}. If its arguments are outside context, inspect that range again. Check the replacement's indentation before submitting it.`
        continue
      }
    }
    item.retry = observedRetry(item, window)
    if (item.retry && item.repeated && item.read) item.expectedSourceHash = window?.sourceHash
    if (item.retry || item.blocked || item.missing ||
      (!item.ambiguous && item.originalText.length <= 400 && item.replacement.length <= 400)) continue
    const page = observedPage(messages, cwd, item.path)
    if (!page) continue
    const relative = path.relative(cwd, item.path)
    const check = messages.filter(m => m.info.role === "assistant" && m.info.parentID === user)
      .flatMap(m => m.parts).findLast(p => p.type === "tool" && p.tool === "bash" && p.state.status === "completed" &&
        p.state.metadata?.checkedSource?.root === cwd && p.state.metadata.checkedSource.files?.[relative] !== undefined)
    const meta = check?.type === "tool" && check.state.status === "completed" ? check.state.metadata : undefined
    const diagnosis: string[] = []
    if (meta?.checkedSource?.files[relative] === page.sourceHash && typeof meta.checkedSource.exit === "number" &&
        meta.checkedSource.exit !== 0 && typeof meta.contract?.failure === "string") {
      diagnosis.push("Current check failure " + JSON.stringify(meta.contract.failure.slice(0, 300)) + ".")
      const lines = page.text.split("\n")
      for (const site of Array.isArray(meta.contract.sites) ? meta.contract.sites.slice(0, 4) : []) {
        if (site?.file !== relative || !Number.isInteger(site.line) || site.line < page.start || site.line > page.end ||
            typeof site.text !== "string" || site.text.trim() !== lines[site.line - page.start].trim()) continue
        diagnosis.push("Observed line " + site.line + " " + JSON.stringify(lines[site.line - page.start].slice(0, 320)) + ".")
      }
    }
    item.rangeGuidance = [...diagnosis, `The latest read of ${JSON.stringify(item.path)} covers lines ${page.start}–${page.end}. Choose the smallest source change that addresses the current failure. Use the line-range tool with filePath, inclusive startLine and endLine from that page, and your own newString for those lines. Read another page if needed. Then rerun the check.`].join(" ")
  }
  return { pending, applied: [...applied], superseded, replays }
}

export function editGuidance(item: ReturnType<typeof pendingEdits>["pending"][number]) {
  if (item.missing && item.candidates.length === 1 && item.confirmed.has(item.candidates[0])) {
    return `The failed path was ${JSON.stringify(item.path)}. Glob found a unique candidate ${JSON.stringify(item.candidates[0])}; its current contents are in the successful read. Apply an edit to that verified path using the smallest unique oldString from the read and the requested replacement ${JSON.stringify(item.replacement.slice(0, 400))}. Preserve other changes.`
  }
  if (item.missing) return `The edit target ${JSON.stringify(item.path)} was missing. Locate the intended file, read its current text, and edit the verified target using the requested replacement ${JSON.stringify(item.replacement.slice(0, 400))}. Preserve completed edits.`
  if (item.retry) {
    const input = { filePath: item.path, ...item.retry }
    return `The previous edit failed. The latest complete read contains this narrower oldString exactly once. If the change serves the request, submit this edit through the normal tool: ${JSON.stringify(input)}. Otherwise choose a different change based on the current source. The file is unchanged by the rejected call.`
  }
  if (item.rangeGuidance) return "The rejected edit changed no source. " + item.rangeGuidance
  if (item.originalText.length > 400 || item.replacement.length > 400)
    return `The rejected edit changed no source. Read the source near the failing check in ${JSON.stringify(item.path)} and choose a smaller edit using the current lines. Rejected edit receipt: ${item.failureReceipt}.`
  const preview = (text: string) => JSON.stringify(text.length <= 180 ? text : text.slice(0, 180) + "…")
  const changes = diffLines(item.originalText, item.replacement, { timeout: 30, maxEditLength: 600 })
  const added = changes?.filter(row => row.added).slice(0, 4).map(row => preview(row.value))
  const summary = added?.length ? " The rejected proposal intended to introduce " + added.join(", ") + "." : ""
  return `The edit for ${JSON.stringify(item.path)} failed to match. Inspect the current file and choose a different exact oldString, or a permitted patch with fresh context.${summary} Rejected edit receipt: ${item.failureReceipt}. Preserve unrelated edits.`
}

// A later mutation warrants checking the new workspace even if its diff did not establish the rejected edit.
export function laterEdit(parts: MessageV2.ToolPart[], pending: PendingEdit[]) {
  const failures = new Set(pending.map(item => item.failureReceipt))
  const first = parts.findIndex(part => failures.has(part.id))
  if (first >= 0) return parts.slice(first + 1).findLast(part => mutationFiles([part]).length > 0)?.id
}

export async function replacementEvidence(root: string, pending: PendingEdit[], canRead: (file: string) => boolean) {
  const results: string[] = []
  const sources = new Map<string, Awaited<ReturnType<typeof captureFile>> | undefined>()
  for (const item of pending) {
    const name = path.relative(root, item.path)
    if (!name || path.isAbsolute(name) || name === ".." || name.startsWith(".." + path.sep) || !canRead(item.path)) {
      results.push("Rejected edit " + item.failureReceipt + ": no authorized source comparison.")
      continue
    }
    if (!sources.has(name)) sources.set(name, await captureFile(root, name, false).catch(() => undefined))
    const source = sources.get(name)
    const status = source?.content == null || !item.replacement ? "literal comparison unavailable" :
      source.content.includes(item.replacement) ? "submitted replacement text is present" : "submitted replacement text is absent"
    results.push("Rejected edit " + item.failureReceipt + " in " + name +
      (source?.file ? " at " + source.file.sha : "") + ": " + status + ".")
  }
  return results
}

export function editStatus(result: ReturnType<typeof pendingEdits>) {
  const files = [...new Set(result.pending.map((item) => item.path))]
  return [
    result.applied.length ? "Successful edits: " + result.applied.join(", ") + "." : "",
    "Unconfirmed replacement" +
      (files.length === 1 ? "" : "s") +
      ": " +
      files.join(", ") +
      (result.pending.some(item => item.missing) ? ". The intended edit target was not confirmed." : ". The edit tool could not match the requested text."),
    ...result.pending.flatMap((item) =>
      item.blocked ? ["Recovery stopped for " + item.path + ": " + item.blocked] : [],
    ),
  ]
    .filter(Boolean)
    .join("\n")
}

/** Find a single workspace path supported by successful tool receipts. */
export function observedWorkspacePath(parts: MessageV2.Part[], failedPath: string, cwd: string) {
  const failed = path.resolve(cwd, failedPath)
  const failedRelative = path.relative(cwd, failed)
  const inside = (relative: string) =>
    relative !== "" && relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative)
  const matches = new Set<string>()
  const failedSegments = path.relative(path.parse(failed).root, failed).split(path.sep)
  for (const part of parts) {
    if (part.type !== "tool" || part.state.status !== "completed") continue
    const metadata = part.state.metadata
    const fromGlob = part.tool === "glob" && metadata?.count === 1 && !metadata.truncated && !metadata.partial
    const file = fromGlob ? part.state.output.trim()
      : part.tool === "read" && metadata?.display?.type === "file" ? metadata.display.path : undefined
    if (typeof file !== "string" || !path.isAbsolute(file) || file.includes("\n") || !path.relative(file, failed)) continue
    const relative = path.relative(cwd, file)
    if (!inside(relative)) continue
    const segments = relative.split(path.sep)
    const tail = failedSegments.slice(-segments.length).join(path.sep)
    const matchesSuffix = segments.length > 1 && !path.relative(tail, relative)
    const matchesGlob = fromGlob && inside(failedRelative) &&
      !path.relative(path.basename(failed), path.basename(file))
    if (matchesSuffix || matchesGlob) matches.add(relative)
  }
  if (matches.size === 1) return matches.values().next().value
}
