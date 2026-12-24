import * as vscode from "vscode"
import { readGitFileState } from "../node/gitFileState.js"
import { getEditorFile } from "../vscode/editorFile.js"
import { getGitApi } from "../vscode/gitExtension.js"

async function resolveConflictFile(source: vscode.Uri | undefined): Promise<vscode.Uri | undefined> {
  if (!source) return undefined
  const api = await getGitApi()
  if (api) return (await readGitFileState(api, source))?.conflict?.uri
}

export async function openDiffSourceFile(): Promise<void> {
  try {
    const context = getEditorFile()
    let source: vscode.Uri | undefined
    if (context?.kind === "textDiff") {
      source = context.modified.file
    } else if (context?.kind === "commit" || (context?.kind === "text" && context.current.source === "git")) {
      source = context.current.file
    } else if (context?.kind === "embedded") {
      source = await resolveConflictFile(context.current.file)
    } else {
      void vscode.window.showInformationMessage("请先打开一个 Git 文本视图或差异编辑器。")
      return
    }
    if (!source) {
      void vscode.window.showInformationMessage("无法从当前差异解析源文件路径。")
      return
    }
    try {
      const stat = await vscode.workspace.fs.stat(source)
      if (!(stat.type & vscode.FileType.File)) throw new Error("Not a file")
    } catch {
      void vscode.window.showInformationMessage("源文件在当前工作区中不存在。")
      return
    }
    const document = await vscode.workspace.openTextDocument(source)
    const position = context.position
    const target = position && document.validatePosition(position)
    const selection = target && new vscode.Range(target, target)
    const opened = await vscode.window.showTextDocument(document, { preview: false, selection })
    if (selection) opened.revealRange(selection, vscode.TextEditorRevealType.InCenterIfOutsideViewport)
  } catch (error) {
    void vscode.window.showErrorMessage(`打开源文件失败：${error instanceof Error ? error.message : String(error)}`)
  }
}
