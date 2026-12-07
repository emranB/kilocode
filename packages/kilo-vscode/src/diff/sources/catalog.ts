import { createHash } from "node:crypto"
import * as path from "node:path"
import { applyPatch, formatPatch, parsePatch, reversePatch, structuredPatch } from "diff"
import { realpath } from "node:fs/promises"
import { readSnapshotPath } from "../shared/turn-review"
import { fetchMessagePage, MESSAGE_PAGE_LIMIT } from "../../kilo-provider/message-page"
import * as vscode from "vscode"
import type { KiloConnectionService } from "../../services/cli-backend"
import { GitOps } from "../../agent-manager/GitOps"
import { gitGeneratedFiles } from "../shared/git-attributes"
import { resolveLocalDiffTarget } from "../shared/target"
import { appendOutput, getWorkspaceRoot } from "../../review-utils"
import type { BranchListItem } from "../../agent-manager/git-import"
import type { PanelContext } from "../types"
import type { DiffSource, DiffSourceDescriptor } from "./types"
import { createWorktreeDiffSource, WORKSPACE_DESCRIPTOR, WORKSPACE_SOURCE_ID } from "./worktree"
import {
  SESSION_PREFIX,
  createSessionDiffSource,
  sessionDescriptor,
  sessionSourceId,
  type SessionDiffFetch,
  type SnapshotEnabledCheck,
} from "./session"
import { TURN_PREFIX, createTurnDiffSource, type TurnDiffFetch } from "./turn"
import { STAGED_DESCRIPTOR, STAGED_SOURCE_ID, createStagedDiffSource } from "./staged"
import { UNSTAGED_DESCRIPTOR, UNSTAGED_SOURCE_ID, createUnstagedDiffSource } from "./unstaged"
import type { WorktreeDiffEntry } from "../../agent-manager/types"

export interface LocalDiffSource {
  summary: (dir: string, base: string) => Promise<WorktreeDiffEntry[]>
  file: (dir: string, base: string, file: string, signal?: AbortSignal) => Promise<WorktreeDiffEntry | null>
}

export interface WorkspaceBranchesResult {
  branches: BranchListItem[]
  defaultBranch: string
  /** Resolved auto base (tracking → default), shown next to the "Default" option. */
  autoBase: string | undefined
  /** Currently active base — the override when set, otherwise `autoBase`. */
  currentBase: string | undefined
  /** True when no override is active and `currentBase === autoBase`. */
  isAuto: boolean
  /** Currently checked-out branch (HEAD). Undefined when detached or unresolved. */
  currentBranch: string | undefined
}

/**
 * Enumerates and constructs diff sources for a PanelContext.
 */
export class DiffSourceCatalog implements vscode.Disposable {
  private readonly sessionFetch: SessionDiffFetch = async ({ sessionID, directory }) => {
    const client = this.connection.getClient()
    const { data } = await client.session.diff({ sessionID, directory }, { throwOnError: true })
    return data ?? []
  }

  /**
   * Turn diffs are stored on the user message itself (`summary.diffs`), not
   * on the session-level snapshot. The `/session/:id/diff` endpoint ignores
   * its `messageID` param today, so we fetch the message directly instead.
   */
  private readonly turnFetch: TurnDiffFetch = async ({ sessionID, messageID, directory }) => {
    const client = this.connection.getClient()
    const { data } = await client.session.message({ sessionID, messageID, directory }, { throwOnError: true })
    const info = data?.info
    if (!info || info.role !== "user") return []
    if (info.summary?.diffs?.length || !directory) return info.summary?.diffs ?? []

    // Some workspaces have no Git snapshot even though a native edit supplied
    // the exact file contents. Use only receipts from this turn in that case.
    const edits = new Map<string, string[]>()
    let cursor: string | undefined
    do {
      const page = await fetchMessagePage(client, { sessionID, workspaceDir: directory, limit: MESSAGE_PAGE_LIMIT, before: cursor })
      for (const item of page.items.toReversed()) {
        if (item.info.role !== "assistant" || item.info.parentID !== messageID) continue
        for (const part of item.parts.toReversed()) {
          if (part.type !== "tool" || part.state.status !== "completed" || part.tool !== "edit") continue
          const receipt = part.state.metadata.filediff as { file?: unknown; patch?: unknown } | undefined
          if (!receipt || typeof receipt.file !== "string" || typeof receipt.patch !== "string" || !receipt.patch) continue
          const relative = path.relative(directory, path.resolve(directory, receipt.file)).split(path.sep).join("/")
          if (!relative || relative === ".." || relative.startsWith("../") || path.isAbsolute(relative) ||
            relative.split("/").some(segment => segment.toLowerCase() === ".git")) continue
          const patches = edits.get(relative) ?? []
          patches.push(receipt.patch)
          edits.set(relative, patches)
        }
      }
      cursor = page.items.some(item => item.info.id === messageID) || cursor === page.cursor ? undefined : page.cursor
    } while (cursor)
    if (!edits.size) return []
    const root = await realpath(directory)
    const blob = (text: string) => createHash("sha1").update("blob " + Buffer.byteLength(text) + "\0").update(text).digest("hex")
    const files = await Promise.all([...edits].map(async ([file, patches]) => {
      const current = await readSnapshotPath(root, file).catch(() => undefined)
      if (!current) return undefined
      const after = current.toString("utf8")
      if (!Buffer.from(after).equals(current) || after.includes("\0")) return undefined
      let before = after
      for (const patch of patches) {
        const parsed = parsePatch(patch)
        if (parsed.length !== 1) return undefined
        const previous = applyPatch(before, reversePatch(parsed[0]), { fuzzFactor: 0 })
        if (previous === false) return undefined
        before = previous
      }
      if (before === after) return undefined
      const diff = structuredPatch("a/" + file, "b/" + file, before, after, "", "")
      const patch = "index " + blob(before) + ".." + blob(after) + " 100644\n" + formatPatch(diff)
      const lines = diff.hunks.flatMap(hunk => hunk.lines)
      return { file, patch, status: "modified" as const, additions: lines.filter(line => line[0] === "+").length,
        deletions: lines.filter(line => line[0] === "-").length }
    }))
    return files.filter(file => file !== undefined)
  }

  private readonly checkSnapshotsEnabled: SnapshotEnabledCheck = async (directory) => {
    const client = this.connection.getClient()
    const { data } = await client.config.get({ directory }, { throwOnError: true })
    // Snapshot tracking defaults to true when omitted.
    return data?.snapshot !== false
  }

  // Lazily created git ops for branch listing / auto base resolution. The
  // worktree source has its own GitOps for diff operations; this one is
  // owned by the catalog so it survives source swaps.
  private readonly turnReviews = new Map<string, import("../shared/turn-review").TurnReview>()
  private branchGit: GitOps | undefined
  private branchOutput: vscode.OutputChannel | undefined
  private attributeGit: GitOps | undefined
  private attributeOutput: vscode.OutputChannel | undefined

  constructor(
    private readonly connection: KiloConnectionService,
    private readonly local?: LocalDiffSource,
  ) {}

  listAvailable(ctx: PanelContext): DiffSourceDescriptor[] {
    if (ctx.hidePicker) return []
    const out: DiffSourceDescriptor[] = []
    if (ctx.workspaceRoot) {
      out.push(WORKSPACE_DESCRIPTOR)
      out.push(STAGED_DESCRIPTOR)
      out.push(UNSTAGED_DESCRIPTOR)
    }
    if (ctx.sessionId) out.push(sessionDescriptor(ctx.sessionId))
    return out
  }

  defaultSourceId(ctx: PanelContext): string | undefined {
    if (ctx.initialSourceId) return ctx.initialSourceId
    if (ctx.workspaceRoot) return WORKSPACE_SOURCE_ID
    if (ctx.sessionId) return sessionSourceId(ctx.sessionId)
    return undefined
  }

  build(id: string, ctx: PanelContext): DiffSource {
    const opts = { dir: () => ctx.dir, strictDir: ctx.strictDir, git: ctx.git, log: ctx.log }
    const dir = ctx.dir ?? ctx.workspaceRoot
    const generated = dir
      ? (files: readonly string[]) => gitGeneratedFiles(ctx.git ?? this.ensureAttributeGit(), dir, files)
      : undefined
    if (id === WORKSPACE_SOURCE_ID) {
      return createWorktreeDiffSource({
        ...opts,
        baseBranchOverride: ctx.baseBranchOverride,
        baseBranch: ctx.baseBranch,
        summary: this.local?.summary,
        file: this.local?.file,
      })
    }

    if (id === STAGED_SOURCE_ID) return createStagedDiffSource(opts)
    if (id === UNSTAGED_SOURCE_ID) return createUnstagedDiffSource(opts)

    if (id.startsWith(TURN_PREFIX)) {
      const [sessionId, messageId] = id.slice(TURN_PREFIX.length).split(":")
      if (!sessionId || !messageId) {
        throw new Error(`DiffSourceCatalog.build: malformed turn id "${id}" (expected turn:<sessionId>:<messageId>)`)
      }
      return createTurnDiffSource(sessionId, messageId, this.turnFetch, dir, generated, this.turnReviews, async () => {
        const { data } = await this.connection.getClient().session.status({ directory: dir }, { throwOnError: true })
        if (Object.values(data ?? {}).some((status) => status.type !== "idle")) {
          throw new Error("Wait for the active agent runs to finish before rejecting changes")
        }
      })
    }

    if (id.startsWith(SESSION_PREFIX)) {
      const sessionId = id.slice(SESSION_PREFIX.length)
      if (!sessionId) throw new Error(`DiffSourceCatalog.build: empty session id in "${id}"`)
      return createSessionDiffSource(sessionId, this.sessionFetch, dir, this.checkSnapshotsEnabled, generated)
    }

    throw new Error(`DiffSourceCatalog.build: unknown source id "${id}"`)
  }

  async listWorkspaceBranches(
    override: string | undefined,
    dir?: string,
  ): Promise<WorkspaceBranchesResult | undefined> {
    const root = dir ?? getWorkspaceRoot()
    if (!root) return undefined

    const git = this.ensureBranchGit()
    const [{ branches, defaultBranch }, autoTarget, head] = await Promise.all([
      git.listBranches(root),
      resolveLocalDiffTarget(git, this.branchLog, root),
      git.currentBranch(root),
    ])
    const autoBase = autoTarget?.baseBranch
    const currentBase = override ?? autoBase
    const currentBranch = head && head !== "HEAD" ? head : undefined
    return {
      branches,
      defaultBranch,
      autoBase,
      currentBase,
      isAuto: !override,
      currentBranch,
    }
  }

  dispose(): void {
    this.turnReviews.clear()
    this.branchGit?.dispose()
    this.branchGit = undefined
    this.attributeGit?.dispose()
    this.attributeGit = undefined
    this.branchOutput?.dispose()
    this.branchOutput = undefined
    this.attributeOutput?.dispose()
    this.attributeOutput = undefined
  }

  private readonly branchLog = (...args: unknown[]) => {
    if (!this.branchOutput) return
    appendOutput(this.branchOutput, "DiffSourceCatalog", ...args)
  }

  private ensureBranchGit(): GitOps {
    if (this.branchGit) return this.branchGit
    this.branchOutput = vscode.window.createOutputChannel("Kilo Diff: Branches")
    this.branchGit = new GitOps({ log: this.branchLog })
    return this.branchGit
  }

  private ensureAttributeGit(): GitOps {
    if (this.attributeGit) return this.attributeGit
    this.attributeOutput = vscode.window.createOutputChannel("Kilo Diff: Attributes")
    this.attributeGit = new GitOps({
      log: (...args) => appendOutput(this.attributeOutput!, "DiffSourceCatalog", ...args),
    })
    return this.attributeGit
  }
}
