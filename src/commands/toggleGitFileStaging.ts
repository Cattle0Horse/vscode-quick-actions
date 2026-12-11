import * as vscode from "vscode"
import { getEditorFile, hasUnsavedChanges } from "../editorFile.js"
import { getGitStagingContext, toggleFileStaging } from "../gitStaging.js"

export async function toggleGitFileStaging(): Promise<void> {
  try {
    const target = await getGitStagingContext(getEditorFile())
    const message = "message" in target ? target.message : await toggleFileStaging(target.context, hasUnsavedChanges(target.context.uri))
    if (message) void vscode.window.showInformationMessage(message)
  } catch (error) {
    void vscode.window.showErrorMessage(`切换文件暂存状态失败：${error instanceof Error ? error.message : String(error)}`)
  }
}
