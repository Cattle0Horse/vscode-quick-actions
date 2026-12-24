import * as vscode from "vscode"
import { getEditorFile } from "../vscode/editorFile.js"
import { runGitStaging, toggleFileStaging } from "../vscode/gitStaging.js"

export async function toggleGitFileStaging(): Promise<void> {
  try {
    const message = await runGitStaging(getEditorFile(), toggleFileStaging)
    if (message) void vscode.window.showInformationMessage(message)
  } catch (error) {
    void vscode.window.showErrorMessage(`切换文件暂存状态失败：${error instanceof Error ? error.message : String(error)}`)
  }
}
