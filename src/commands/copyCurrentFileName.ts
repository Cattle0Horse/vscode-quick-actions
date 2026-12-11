import { basename } from "node:path"
import * as vscode from "vscode"
import { getCurrentFileUri, resolveFilePath } from "../filePath.js"

export async function copyCurrentFileName(): Promise<void> {
  try {
    const current = getCurrentFileUri("focused")
    const uri = current && resolveFilePath(current)
    if (!uri) {
      void vscode.window.showInformationMessage("请先打开有本地路径的文件或 Git 文本内容。")
      return
    }
    await vscode.env.clipboard.writeText(basename(uri.fsPath))
    vscode.window.setStatusBarMessage("已复制文件名", 3000)
  } catch (error) {
    void vscode.window.showErrorMessage(`复制文件名失败：${error instanceof Error ? error.message : String(error)}`)
  }
}
