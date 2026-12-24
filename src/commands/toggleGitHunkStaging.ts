import * as vscode from "vscode"
import { getEditorFile } from "../vscode/editorFile.js"
import { runGitStaging, toggleHunkStaging } from "../vscode/gitStaging.js"

export async function toggleGitHunkStaging(): Promise<void> {
  try {
    const message = await runGitStaging(getEditorFile(), toggleHunkStaging)
    if (message) void vscode.window.showInformationMessage(message)
  } catch (error) {
    void vscode.window.showErrorMessage(`切换 Git 块暂存状态失败：${error instanceof Error ? error.message : String(error)}`)
  }
}
