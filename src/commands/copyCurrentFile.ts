import { stat } from "node:fs/promises"
import * as vscode from "vscode"
import { getEditorFile } from "../vscode/editorFile.js"

export async function copyCurrentFile(): Promise<void> {
  if (vscode.env.remoteName) {
    void vscode.window.showInformationMessage("文件复制暂不支持远程窗口。")
    return
  }
  const context = getEditorFile()
  let uri: vscode.Uri | undefined
  if (context?.kind === "textDiff" || context?.kind === "notebookDiff") uri = context.modified.source === "file" ? context.modified.file : undefined
  else if (context?.kind === "commit") uri = context.current.file
  else if (context?.kind !== "embedded") uri = context?.current.source === "file" ? context.current.file : undefined
  if (!uri) {
    void vscode.window.showInformationMessage("请先打开一个已保存的本地文件。")
    return
  }
  try {
    if (!(await stat(uri.fsPath)).isFile()) {
      void vscode.window.showInformationMessage("当前路径不是文件。")
      return
    }

    // Load native code only when a local file is copied.
    let clipboard: typeof import("@crosscopy/clipboard")
    try {
      clipboard = await import("@crosscopy/clipboard")
    } catch (error) {
      throw new Error(`当前平台 (${process.platform}-${process.arch}) 无法加载系统剪贴板原生模块：${error instanceof Error ? error.message : String(error)}`, { cause: error })
    }
    await clipboard.setFiles([uri.fsPath])
    vscode.window.setStatusBarMessage("已复制文件", 3000)
  } catch (error) {
    void vscode.window.showErrorMessage(`复制文件失败：${error instanceof Error ? error.message : String(error)}`)
  }
}
