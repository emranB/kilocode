import { createSignal, For, onCleanup, Show } from "solid-js"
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
  const [opened, setOpened] = createSignal<string>()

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
    setNotice(action === "accept" ? "Changes accepted." : "Changes rejected. The Git index was left intact.")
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

  function controls(scope: string, file?: string, line?: string, done?: ReviewDecision["action"]) {
    return (
      <div class="turn-review-actions">
        <Show when={done} fallback={
          <>
            <Button size="small" variant="secondary" disabled={!!pending()} onClick={() => decide("accept", file, line)}>
              Accept {scope}
            </Button>
            <Button size="small" variant="secondary" disabled={!!pending()} onClick={() => decide("reject", file, line)}>
              Reject {scope}
            </Button>
          </>
        }>
          {(value) => <span>{value() === "accept" ? "Accepted" : "Rejected"}</span>}
        </Show>
      </div>
    )
  }

  return (
    <section class="turn-review" aria-label="Review agent changes" data-source={props.scope}>
      <header>
        <strong>Review agent changes</strong>
        {controls("all")}
      </header>
      <Show when={notice()}><p role="status">{notice()}</p></Show>
      <For each={props.files}>
        {(file) => (
          <div class="turn-review-file">
            <header>
              <button class="turn-review-path" aria-expanded={opened() === file.file} onClick={() => setOpened(opened() === file.file ? undefined : file.file)}>
                {file.file}
              </button>
              {controls("file", file.file, undefined, status(file, "file"))}
            </header>
            <Show when={opened() === file.file}>
              <For each={fileLines(file)} fallback={<p>Review this change as a whole file.</p>}>
                {(row) => (
                  <div class="turn-review-row" data-kind={row.kind}>
                    <span class="turn-review-gutter">{row.kind === "addition" ? "+" : "−"} {row.line}</span>
                    <code>{row.text}</code>
                    {controls("line", file.file, row.id, status(file, row.id))}
                  </div>
                )}
              </For>
            </Show>
          </div>
        )}
      </For>
    </section>
  )
}
