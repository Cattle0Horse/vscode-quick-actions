import { isAbsolute } from "node:path"
import * as vscode from "vscode"
import { decodeGitGraphUri } from "./gitGraph.js"

export function getCurrentFileUri(diffSide: "modified" | "focused" = "modified"): vscode.Uri | undefined {
  const group = vscode.window.tabGroups.activeTabGroup
  const input = group.activeTab?.input
  const editor = diffSide === "focused" ? vscode.window.activeTextEditor : undefined
  if (input instanceof vscode.TabInputTextDiff || input instanceof vscode.TabInputNotebookDiff) {
    return editor?.document.uri.toString() === input.original.toString() ? input.original : input.modified
  }
  if (input instanceof vscode.TabInputText || input instanceof vscode.TabInputNotebook || input instanceof vscode.TabInputCustom) return input.uri
  // Merge editor panes are exposed as text editors even when the TabInput is unknown.
  if (group.activeTab && editor && (editor.viewColumn === undefined || editor.viewColumn === group.viewColumn)) return editor.document.uri
}

export function resolveFilePath(uri: vscode.Uri): vscode.Uri | undefined {
  if (uri.scheme === "file") return uri
  // The empty diff side and the temporary merge result retain the working file's path.
  if (uri.scheme === "quick-actions-empty" || uri.scheme === "merge-result") return uri.with({ scheme: "file", query: "", fragment: "" })
  if (uri.scheme !== "git") return decodeGitGraphUri(uri)
  // The Git provider's display path may end in .git; the query owns the source path.
  // https://github.com/microsoft/vscode/blob/main/extensions/git/src/uri.ts
  try {
    const data: unknown = JSON.parse(uri.query)
    if (!data || typeof data !== "object" || !("path" in data) || typeof data.path !== "string" || !isAbsolute(data.path)) return undefined
    return vscode.Uri.file(data.path)
  } catch {
    return undefined
  }
}
