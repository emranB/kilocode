import * as path from "node:path"
import { realpath } from "node:fs/promises"
import * as vscode from "vscode"
import { previewEdit } from "./session-edits"

type Preview = {
  id: string
  uri: vscode.Uri
  original?: string
  render: (original: string) => { text: string; offset: number } | undefined
  content?: string
  offset: number
  opened?: boolean
}

function within(root: string, file: string) {
  const relative = path.relative(root, file)
  return relative !== "" && relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative)
}

export class FollowEditPreview implements vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<vscode.Uri>()
  private registration?: vscode.Disposable
  private documentChanges?: vscode.Disposable
  private current?: Preview

  constructor(private readonly scheme: string) {}

  update(id: string, tool: string, input: Record<string, unknown>, raw: string, base: string, active: () => boolean) {
    if (!active() || vscode.window.activeTextEditor?.document.isDirty) return
    if (!["write", "edit", "apply_patch", "multiedit"].includes(tool)) return
    const patch = tool === "apply_patch" && typeof input.patchText === "string" ? input.patchText : undefined
    const name = patch?.match(/^\*\*\* (?:Add|Update|Delete) File: ([^\r\n]+)\r?\n/m)?.[1]?.trim() ?? input.filePath
    if (typeof name !== "string") return
    const file = path.resolve(base, name)
    if (!within(base, file)) return
    const render = (original: string) => {
      const text = patch ?? (tool === "multiedit" ? raw : previewEdit(tool, input, original))
      if (text === undefined) return
      const offset = tool === "edit" && typeof input.oldString === "string" && typeof input.newString === "string"
        ? original.indexOf(input.oldString) + input.newString.length
        : text.length
      return { text, offset }
    }
    if (this.current?.id === id) {
      this.current.render = render
      this.publish(this.current, active)
      return
    }
    this.clear()
    const suffix = patch !== undefined ? ".diff" : tool === "multiedit" ? ".json" : ""
    const uri = vscode.Uri.from({ scheme: this.scheme, path: "/Proposed " + path.basename(file) + suffix, query: id })
    const preview: Preview = { id, uri, render, offset: 0 }
    this.current = preview
    this.registration ??= vscode.workspace.registerTextDocumentContentProvider(this.scheme, {
      onDidChange: this.changed.event,
      provideTextDocumentContent: (requested) =>
        this.current?.uri.toString() === requested.toString() ? this.current.content ?? "" : "",
    })
    this.documentChanges ??= vscode.workspace.onDidChangeTextDocument(({ document }) => {
      const current = this.current
      if (!current || document.uri.toString() !== current.uri.toString()) return
      const editor = vscode.window.visibleTextEditors.find((item) => item.document === document)
      if (editor) this.reveal(editor, current)
    })
    void this.open(preview, tool, base, file, active).catch(() => this.clear(id))
  }

  private publish(preview: Preview, active: () => boolean) {
    if (preview.original === undefined) return
    const content = preview.render(preview.original)
    if (!content || content.text === preview.content) return
    preview.content = content.text
    preview.offset = content.offset
    this.changed.fire(preview.uri)
    if (preview.opened) return
    preview.opened = true
    void this.show(preview, active).catch(() => this.clear(preview.id))
  }

  private async open(preview: Preview, tool: string, base: string, file: string, active: () => boolean) {
    const root = await realpath(base)
    const actual = await realpath(file).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT" || tool === "edit") throw error
      return realpath(path.dirname(file)).then((parent) => path.join(parent, path.basename(file)))
    })
    if (!within(root, actual) || this.current !== preview || !active()) return
    const original = tool === "edit" ? await vscode.workspace.openTextDocument(vscode.Uri.file(actual)) : undefined
    if (original?.isDirty || this.current !== preview || !active()) return
    preview.original = original?.getText() ?? ""
    this.publish(preview, active)
  }

  private async show(preview: Preview, active: () => boolean) {
    const document = await vscode.workspace.openTextDocument(preview.uri)
    if (this.current === preview && active() && !vscode.window.activeTextEditor?.document.isDirty) {
      const editor = await vscode.window.showTextDocument(document, { preserveFocus: true, preview: true })
      if (this.current === preview) this.reveal(editor, preview)
      else this.closeTab(preview.uri)
    }
  }

  private reveal(editor: vscode.TextEditor, preview: Preview) {
    const position = editor.document.positionAt(preview.offset)
    editor.revealRange(new vscode.Range(position, position), vscode.TextEditorRevealType.InCenterIfOutsideViewport)
  }

  clear(id?: string) {
    if (!this.current || (id && this.current.id !== id)) return
    const { uri } = this.current
    this.current = undefined
    this.closeTab(uri)
  }

  private closeTab(uri: vscode.Uri) {
    const tab = vscode.window.tabGroups.all.flatMap((group) => group.tabs).find((item) =>
      item.input instanceof vscode.TabInputText && item.input.uri.toString() === uri.toString())
    if (tab) void vscode.window.tabGroups.close(tab, true)
  }

  dispose() {
    this.clear()
    this.registration?.dispose()
    this.documentChanges?.dispose()
    this.changed.dispose()
  }
}
