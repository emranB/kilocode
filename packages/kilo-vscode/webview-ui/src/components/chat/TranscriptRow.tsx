import { type Component, Show, createEffect } from "solid-js"
import { DiffChanges } from "@kilocode/kilo-ui/diff-changes"
import { Icon } from "@kilocode/kilo-ui/icon"
import { Button } from "@kilocode/kilo-ui/button"
import { Dialog } from "@kilocode/kilo-ui/dialog"
import { useDialog } from "@kilocode/kilo-ui/context/dialog"
import { useI18n } from "@kilocode/kilo-ui/context/i18n"
import type { AssistantMessage as SDKAssistantMessage, Part as SDKPart, SnapshotFileDiff } from "@kilocode/sdk/v2"
import type { TranscriptRow } from "../../context/transcript-rows"
import type { TimelineHighlight } from "../../utils/timeline/highlight"
import { useSession } from "../../context/session"
import { useServer } from "../../context/server"
import { useLanguage } from "../../context/language"
import { useVSCode } from "../../context/vscode"
import { useFeedback } from "../../context/feedback"
import { AssistantMessage } from "./AssistantMessage"
import { ErrorDisplay, type ErrorDisplayProps } from "./ErrorDisplay"
import { VscodeUserMessage } from "./VscodeUserMessage"

interface TranscriptRowViewProps {
  row: TranscriptRow
  index?: number
  onSelectSession?: (id: string) => boolean | void
  isSessionOpen?: (id: string) => boolean
  onForkMessage?: (sessionId: string, messageId: string) => void
  onEditMessage?: (sessionID: string, messageID: string) => void
  /** Part behind the currently hovered/focused task-timeline bar, if any. */
  highlight?: () => TimelineHighlight | undefined
  activeSearch?: boolean
  readonly?: boolean
  interactivePrompts?: boolean
  followAgent?: boolean
  queuedDisabled?: boolean
  editDisabled?: boolean
}

export const TranscriptRowView: Component<TranscriptRowViewProps> = (props) => {
  const session = useSession()
  const server = useServer()
  const language = useLanguage()
  const vscode = useVSCode()
  const feedback = useFeedback()
  const i18n = useI18n()
  const dialog = useDialog()

  const checkpoint = (messageID: string) => {
    const id = session.currentSessionID()
    if (!id || props.readonly || session.status() !== "idle") return
    dialog.show(() => (
      <Dialog
        title={language.t("sovereign.checkpoint.restore")}
        description={language.t("sovereign.checkpoint.description")}
        fit
      >
        <div class="sovereign-checkpoint-actions">
          <Button variant="secondary" onClick={() => dialog.close()}>
            {language.t("common.cancel")}
          </Button>
          <Button
            variant="primary"
            onClick={() => {
              dialog.close()
              if (session.currentSessionID() === id && session.status() === "idle") session.revertSession(messageID)
            }}
          >
            {language.t("sovereign.checkpoint.restore")}
          </Button>
        </div>
      </Dialog>
    ))
  }

  createEffect(() => session.hydrateParts([props.row.message.id]))

  const open = () => vscode.postMessage({ type: "openChanges", turnId: props.row.message.id })

  return (
    <div
      class="vscode-session-turn"
      data-message={props.row.message.id}
      data-row={props.row.type}
      data-row-key={props.row.key}
      data-row-index={props.index}
      data-turn={props.row.turn}
      data-live={props.row.live ? "" : undefined}
      data-search-active={props.activeSearch ? "" : undefined}
    >
      <Show when={props.row.type === "user" ? props.row : undefined}>
        {(row) => (
          <div
            class="vscode-session-turn-user"
            data-revert-disabled={row().answered && session.status() !== "idle" ? "" : undefined}
            title={row().answered && session.status() !== "idle" ? language.t("revert.disabled.agentBusy") : undefined}
          >
            <VscodeUserMessage
              message={row().message}
              parts={row().parts}
              revertDisabled={row().answered && session.status() !== "idle"}
              onSelectSession={props.onSelectSession}
              isSessionOpen={props.isSessionOpen}
              interrupted={row().interrupted}
              queued={row().queued}
              onEdit={
                row().queued && !props.readonly && props.onEditMessage
                  ? () => props.onEditMessage?.(row().message.sessionID, row().message.id)
                  : undefined
              }
              queuedDisabled={props.queuedDisabled || !server.isConnected()}
              editDisabled={props.editDisabled}
              onFork={
                props.onForkMessage ? () => props.onForkMessage?.(row().message.sessionID, row().message.id) : undefined
              }
              onDelete={
                row().queued && !props.readonly
                  ? () => session.deleteQueuedMessage(row().message.sessionID, row().message.id)
                  : undefined
              }
              onRevert={row().answered && !props.readonly ? () => checkpoint(row().message.id) : undefined}
            />
          </div>
        )}
      </Show>

      <Show when={props.row.type === "assistant" ? props.row : undefined}>
        {(row) => (
          <div class="vscode-session-turn-assistant">
            <Show when={row().handoff}>
              <div role="status" class="model-handoff">
                <span>Model handoff</span>
                <span>{row().handoff}</span>
              </div>
            </Show>
            <AssistantMessage
              message={row().message as unknown as SDKAssistantMessage}
              parts={row().parts as unknown as SDKPart[]}
              showAssistantCopyPartID={row().copy}
              timing={row().timing}
              highlight={props.highlight}
              readonly={props.readonly}
              followAgent={props.followAgent}
              interactivePrompts={props.interactivePrompts}
              feedback={{
                enabled: feedback.telemetryEnabled(),
                rating: feedback.getRating(row().message.id),
                onRate: (next) =>
                  feedback.rate({
                    messageID: row().message.id,
                    sessionID: row().message.sessionID,
                    parentMessageID: row().message.parentID ?? "",
                    providerID: row().message.providerID ?? row().message.model?.providerID ?? "",
                    modelID: row().message.modelID ?? row().message.model?.modelID ?? "",
                    variant: row().message.model?.variant,
                    next,
                  }),
              }}
            />
          </div>
        )}
      </Show>

      <Show when={props.row.type === "diff" ? props.row : undefined}>
        {(row) => (
          <Show when={server.gitInstalled()}>
            <div class="vscode-session-turn-diffs" data-component="session-turn">
              <button
                type="button"
                class="vscode-session-turn-diffs-trigger"
                onClick={open}
                aria-label={i18n.t("ui.sessionReview.change.modified")}
              >
                <span data-slot="session-turn-diffs-label">{i18n.t("ui.sessionReview.change.modified")}</span>
                <span data-slot="session-turn-diffs-count">
                  {row().diffs.length}{" "}
                  {i18n.t(row().diffs.length === 1 ? "ui.common.file.one" : "ui.common.file.other")}
                </span>
                <span data-slot="session-turn-diffs-meta">
                  <DiffChanges changes={row().diffs as SnapshotFileDiff[]} variant="bars" />
                </span>
                <span data-slot="session-turn-diffs-chevron" aria-hidden="true">
                  <Icon name="chevron-right" size="small" />
                </span>
              </button>
              <Show when={!props.readonly}>
                <Button
                  class="sovereign-turn-checkpoint"
                  variant="ghost"
                  size="small"
                  disabled={session.status() !== "idle"}
                  title={session.status() !== "idle" ? language.t("revert.disabled.agentBusy") : undefined}
                  onClick={() => checkpoint(row().message.id)}
                >
                  {language.t("sovereign.checkpoint.restore")}
                </Button>
              </Show>
            </div>
          </Show>
        )}
      </Show>

      <Show when={props.row.type === "error" ? props.row : undefined}>
        {(row) => <ErrorDisplay error={row().error as ErrorDisplayProps["error"]} onLogin={server.goToLogin} />}
      </Show>
    </div>
  )
}
