import { createMemo, createSignal, For, onCleanup, Show } from "solid-js"
import { Button } from "@kilocode/kilo-ui/button"
import { getReviewLines } from "../../src/diff/shared/review-lines"
import type { ReviewDecision } from "../../src/diff/shared/turn-review"
import type { WorktreeFileDiff } from "../src/types/messages"
import { getVSCodeAPI } from "../src/context/vscode"
import "./turn-change-review.css"

let sequence = 0

function key(file: string, line: string) {
  return JSON.stringify([file, line])
}

function fileLines(file: WorktreeFileDiff) {
  try {
    return getReviewLines({ ...file, patch: file.patch ?? "" })
  } catch {
    return []
  }
}

export function TurnChangeReview(props: { scope: string; files: WorktreeFileDiff[] }) {
  const [pending, setPending] = createSignal<{ id: number; decision: ReviewDecision }>()
  const [decided, setDecided] = createSignal<Record<string, ReviewDecision["action"]>>({})
  const [notice, setNotice] = createSignal("")
  const [selected, setSelected] = createSignal<string>()
  const [confirm, setConfirm] = createSignal(false)
  const entries = createMemo(() => props.files.map((file) => ({ file, rows: fileLines(file) })))
  const active = () => selected() ?? entries().at(0)?.file.file
  const index = () => entries().findIndex(({ file }) => file.file === active())
  const focused = () => Math.max(0, index())
  const counts = createMemo(() =>
    entries().map(({ file, rows }) => {
      const decisions = rows.length ? rows.map((row) => status(file, row.id)) : [status(file, "file")]
      return {
        pending: decisions.filter((item) => !item).length,
        accepted: decisions.includes("accept"),
        rejected: decisions.includes("reject"),
      }
    }),
  )
  const remaining = () => counts().reduce((sum, item) => sum + item.pending, 0)
  const elements = new Map<string, HTMLElement>()

  function move(offset: number) {
    const next = entries().at(focused() + offset)?.file.file
    if (!next) return
    setSelected(next)
    elements.get(next)?.scrollIntoView({ block: "nearest" })
  }

  const receive = (event: MessageEvent) => {
    const message = event.data
    const current = pending()
    if (message?.type !== "diffViewer.reviewResult" || !current || message.requestId !== current.id) return
    setPending(undefined)
    if (message.error) {
      setNotice(message.error)
      return
    }
    const { action, file, line } = current.decision
    const files = file ? props.files.filter((item) => item.file === file) : props.files
    setDecided((previous) => {
      const next = { ...previous }
      for (const item of files) {
        const lines = fileLines(item)
        for (const id of line ? [line] : lines.length ? lines.map((row) => row.id) : ["file"]) {
          next[key(item.file, id)] ??= action
        }
      }
      return next
    })
    setNotice(action === "accept" ? "Changes kept." : "Changes rejected. The Git index was left intact.")
  }

  window.addEventListener("message", receive)
  onCleanup(() => window.removeEventListener("message", receive))

  function decide(action: ReviewDecision["action"], file?: string, line?: string) {
    const id = ++sequence
    const decision = { action, file, line }
    setNotice("")
    setPending({ id, decision })
    getVSCodeAPI().postMessage({ type: "diffViewer.review", requestId: id, ...decision })
  }

  function status(file: WorktreeFileDiff, id: string) {
    return decided()[key(file.file, id)] ?? file.reviewDecisions?.[id]
  }

  function controls(scope: string, file?: string, line?: string) {
    return (
      <div class="turn-review-actions">
        <Button size="small" variant="secondary" disabled={!!pending()} onClick={() => decide("accept", file, line)}>
          {scope === "all" ? "Keep All" : scope === "file" ? "Keep File" : "Keep Line"}
        </Button>
        <Button
          size="small"
          variant="ghost"
          disabled={!!pending()}
          onClick={() => (scope === "all" ? setConfirm(true) : decide("reject", file, line))}
        >
          Reject {scope}
        </Button>
      </div>
    )
  }

  return (
    <section class="turn-review" aria-label="Review agent changes" data-source={props.scope} aria-busy={!!pending()}>
      <header class="turn-review-toolbar">
        <div class="turn-review-summary">
          <strong>Review agent changes</strong>
          <span>{remaining() ? remaining() + " pending" : "Review complete"}</span>
        </div>
        <div class="turn-review-actions" aria-label="Changed file navigation">
          <Button size="small" variant="ghost" disabled={focused() <= 0} onClick={() => move(-1)}>
            Previous file
          </Button>
          <span>
            {focused() + 1} of {entries().length}
          </span>
          <Button size="small" variant="ghost" disabled={focused() >= entries().length - 1} onClick={() => move(1)}>
            Next file
          </Button>
        </div>
        <Show when={remaining() > 0 && !confirm()}>{controls("all")}</Show>
        <Show when={confirm()}>
          <div class="turn-review-confirm" role="group" aria-label="Confirm reject all pending changes">
            <span>Reject all pending changes in this turn?</span>
            <Button size="small" variant="secondary" onClick={() => setConfirm(false)}>
              Cancel
            </Button>
            <Button
              size="small"
              variant="primary"
              disabled={!!pending() || remaining() === 0}
              onClick={() => {
                setConfirm(false)
                decide("reject")
              }}
            >
              Reject pending changes
            </Button>
          </div>
        </Show>
        <p role="status">{pending() ? "Applying review decision…" : notice()}</p>
      </header>
      <For each={entries()}>
        {({ file, rows }, at) => {
          const state = () => counts().at(at())
          return (
            <div class="turn-review-file" ref={(el) => elements.set(file.file, el)}>
              <header>
                <button
                  type="button"
                  class="turn-review-path"
                  aria-expanded={active() === file.file}
                  title={file.file}
                  onClick={() => setSelected(active() === file.file ? "" : file.file)}
                >
                  {file.file}
                </button>
                <Show when={state()?.pending}>{controls("file", file.file)}</Show>
                <Show when={state() && !state()?.pending}>
                  <span class="turn-review-state">
                    {state()?.accepted && state()?.rejected ? "Reviewed" : state()?.accepted ? "Kept" : "Rejected"}
                  </span>
                </Show>
              </header>
              <Show when={active() === file.file}>
                <For each={rows} fallback={<p>Review this change as a whole file.</p>}>
                  {(row) => (
                    <div class="turn-review-row" data-kind={row.kind}>
                      <span class="turn-review-gutter">
                        <span class="sr-only">{row.kind === "addition" ? "Added line" : "Removed line"}</span>
                        {row.kind === "addition" ? "+" : "−"} {row.line}
                      </span>
                      <code>{row.text}</code>
                      <Show when={status(file, row.id)} fallback={controls("line", file.file, row.id)}>
                        {(value) => (
                          <span class="turn-review-state">{value() === "accept" ? "Kept" : "Rejected"}</span>
                        )}
                      </Show>
                    </div>
                  )}
                </For>
              </Show>
            </div>
          )
        }}
      </For>
    </section>
  )
}
