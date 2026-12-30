import { isAbsolute } from "node:path"
import * as vscode from "vscode"
import { decodeGitGraphPath } from "../node/gitGraph.js"

export const emptyDiffScheme = "quick-actions-empty"

export type EditorVersion = "working" | "index" | "head" | "empty" | "commit"

export type EditorResourceSource = "file" | "git" | "empty" | "mergeResult" | "gitGraph" | "other"

export interface EditorResource {
  uri: vscode.Uri
  file?: vscode.Uri
  version?: EditorVersion
  source: EditorResourceSource
}

export type EditorFileContext = {
  current: EditorResource
  position?: vscode.Position
  selections?: readonly vscode.Selection[]
} & ({ kind: "text" | "nonText" | "embedded" | "commit" } | { kind: "textDiff" | "notebookDiff"; original: EditorResource; modified: EditorResource })

export function getFocusedTextEditor(): vscode.TextEditor | undefined {
  const group = vscode.window.tabGroups.activeTabGroup
  const editor = vscode.window.activeTextEditor
  return editor && (editor.viewColumn === undefined || editor.viewColumn === group.viewColumn) ? editor : undefined
}

export function getEditorFile(): EditorFileContext | undefined {
  const group = vscode.window.tabGroups.activeTabGroup
  const tab = group.activeTab
  if (!tab) return

  const focused = getFocusedTextEditor()
  const focusedUri = focused?.document.uri.toString()
  const { input } = tab
  if (input instanceof vscode.TabInputTextDiff || input instanceof vscode.TabInputNotebookDiff) {
    const original = resolveResource(input.original)
    const modified = resolveResource(input.modified)
    const current = focusedUri === input.original.toString() ? original : modified
    const isFocused = focusedUri === current.uri.toString()
    return {
      kind: input instanceof vscode.TabInputTextDiff ? "textDiff" : "notebookDiff",
      original,
      modified,
      current,
      position: isFocused ? focused?.selection.active : undefined,
      selections: isFocused ? focused?.selections : undefined
    }
  }
  if (input instanceof vscode.TabInputText) {
    const isFocused = focusedUri === input.uri.toString()
    return {
      kind: "text",
      current: resolveResource(input.uri),
      position: isFocused ? focused?.selection.active : undefined,
      selections: isFocused ? focused?.selections : undefined
    }
  }
  if (input instanceof vscode.TabInputNotebook || input instanceof vscode.TabInputCustom) {
    return { kind: "nonText", current: resolveResource(input.uri) }
  }
  if (focused) {
    const current = resolveResource(focused.document.uri)
    // Commit and merge views expose the focused pane through the text editor API.
    return { kind: current.version === "commit" ? "commit" : "embedded", current, position: focused.selection.active, selections: focused.selections }
  }
}

export function findUnsavedDocument(uri: vscode.Uri): vscode.TextDocument | undefined {
  const path = uri.toString()
  return vscode.workspace.textDocuments.find((document) => document.isDirty && document.uri.toString() === path)
}

export function hasUnsavedChanges(uri: vscode.Uri): boolean {
  return Boolean(findUnsavedDocument(uri))
}

function resolveResource(uri: vscode.Uri): EditorResource {
  if (uri.scheme === "file") return { uri, file: uri, version: "working", source: "file" }
  if (uri.scheme === emptyDiffScheme || uri.scheme === "merge-result") {
    return {
      uri,
      file: uri.with({ scheme: "file", query: "", fragment: "" }),
      version: uri.scheme === emptyDiffScheme ? "empty" : undefined,
      source: uri.scheme === emptyDiffScheme ? "empty" : "mergeResult"
    }
  }
  if (uri.scheme !== "git") {
    const path = uri.scheme === "git-graph" ? decodeGitGraphPath(uri.query) : undefined
    return { uri, file: path ? vscode.Uri.file(path) : undefined, source: path ? "gitGraph" : "other" }
  }

  // The Git provider's display path may end in .git; the query owns the source path.
  // https://github.com/microsoft/vscode/blob/main/extensions/git/src/uri.ts
  try {
    const data: unknown = JSON.parse(uri.query)
    if (data && typeof data === "object" && "path" in data && typeof data.path === "string" && isAbsolute(data.path)) {
      return { uri, file: vscode.Uri.file(data.path), version: "ref" in data ? gitVersion(data.ref) : undefined, source: "git" }
    }
  } catch {
    return { uri, source: "git" }
  }
  return { uri, source: "git" }
}

function gitVersion(ref: unknown): EditorVersion | undefined {
  if (ref === "" || ref === "~") return "index"
  if (ref === "HEAD") return "head"
  if (typeof ref === "string" && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(ref)) return "commit"
}
