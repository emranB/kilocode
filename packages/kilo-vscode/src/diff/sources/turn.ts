import * as vscode from "vscode"
import { TurnReview } from "../shared/turn-review"
import type { SnapshotFileDiff } from "@kilocode/sdk/v2/client"
import type { DiffSource, DiffSourceDescriptor, DiffSourceFetch } from "./types"
import type { GeneratedFiles } from "../shared/git-attributes"
import { toSessionDiffFile } from "./session"

export const TURN_PREFIX = "turn:"

export function turnSourceId(sessionId: string, messageId: string): string {
  return `${TURN_PREFIX}${sessionId}:${messageId}`
}

export function turnDescriptor(sessionId: string, messageId: string): DiffSourceDescriptor {
  return {
    id: turnSourceId(sessionId, messageId),
    type: "turn",
    // Group is irrelevant here because turn sources only open in hide-picker
    // mode; the picker never renders them. Default to "Session" for cohesion.
    group: "Session",
    capabilities: { revert: false, comments: true, review: true },
  }
}

/**
 * Fetches the per-turn diffs attached to a user message. The session-level
 * `/session/:id/diff` endpoint ignores `messageID`, so the per-turn view has
 * to read from the message's own `summary.diffs`.
 */
export type TurnDiffFetch = (params: {
  sessionID: string
  messageID: string
  directory?: string
}) => Promise<SnapshotFileDiff[]>

/**
 * Static diff for a single turn (the file changes attributed to one user
 * message). Returns `stopPolling: true` so the controller runs `fetch` once
 * and never schedules a polling tick — a completed turn's snapshot doesn't
 * change.
 */
export function createTurnDiffSource(
  sessionId: string,
  messageId: string,
  fetch: TurnDiffFetch,
  workspaceRoot?: string,
  generated?: GeneratedFiles,
  cache?: Map<string, TurnReview>,
  assertIdle?: () => Promise<void>,
): DiffSource {
  const reviewKey = JSON.stringify([workspaceRoot, sessionId, messageId])
  let review = cache?.get(reviewKey)
  return {
    descriptor: turnDescriptor(sessionId, messageId),

    async review(decision) {
      if (!review) throw new Error("The turn snapshot is unavailable")
      if (decision.action === "reject") {
        if (!vscode.workspace.isTrusted) throw new Error("Trust the workspace before rejecting changes")
        await assertIdle?.()
      }
      await review.decide(decision, (path) => vscode.workspace.textDocuments.some(
        (document) => document.uri.scheme === "file" && document.uri.fsPath === path && document.isDirty,
      ))
    },

    async fetch(): Promise<DiffSourceFetch> {
      const raw = await fetch({ sessionID: sessionId, messageID: messageId, directory: workspaceRoot })
      if (workspaceRoot && !review) {
        review = new TurnReview(workspaceRoot, raw.map((file) => ({ ...file, file: file.file ?? "", patch: file.patch ?? "" })))
        cache?.set(reviewKey, review)
      }
      const configured = generated ? await generated(raw.map((file) => file.file ?? "")) : undefined
      const diffs = raw.map((file) => ({
        ...toSessionDiffFile(file, configured),
        reviewDecisions: review?.decisionsFor(file.file ?? ""),
      }))
      return { diffs, stopPolling: true }
    },
  }
}
