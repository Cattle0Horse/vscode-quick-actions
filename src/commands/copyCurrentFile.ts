import { stat } from "node:fs/promises"
import * as vscode from "vscode"
import { getEditorFile } from "../editorFile.js"

export async function copyCurrentFile(): Promise<void> {
  if (vscode.env.remoteName) {
    void vscode.window.showInformationMessage("文件复制暂不支持远程窗口。")
    return
  }
  const context = getEditorFile()
  let uri: vscode.Uri | undefined
  if (context?.kind === "textDiff" || context?.kind === "notebookDiff") uri = context.modified.uri
  else if (context?.kind === "commit") uri = context.current.file
  else if (context?.kind !== "embedded") uri = context?.current.uri
  if (!uri || uri.scheme !== "file") {
    void vscode.window.showInformationMessage("请先打开一个已保存的本地文件。")
    return
  }
  try {
    if (!(await stat(uri.fsPath)).isFile()) {
      void vscode.window.showInformationMessage("当前路径不是文件。")
      return
    }

    // Load native code only when a local file is copied.
    const { setFiles } = await import("@crosscopy/clipboard")
    await setFiles([uri.fsPath])
    vscode.window.setStatusBarMessage("已复制文件", 3000)
  } catch (error) {
    void vscode.window.showErrorMessage(`复制文件失败：${error instanceof Error ? error.message : String(error)}`)
  }
}
