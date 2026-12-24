import { dirname, relative, sep } from "node:path"
import * as vscode from "vscode"
import { enqueueGitWrite, findGitRoot } from "../node/gitProcess.js"
import { getEditorFile } from "./editorFile.js"

interface CurrentGitFile {
  root: string
  relativePath: string
  hasGitDirectory: boolean
}

export type GitFileOutcome = { kind: "info" | "statusBar"; message: string } | undefined

export async function withCurrentGitFile(failureMessage: string, operation: (file: CurrentGitFile) => Promise<GitFileOutcome>): Promise<void> {
  const uri = getEditorFile()?.current.file
  if (!uri) {
    void vscode.window.showInformationMessage("请先打开一个有磁盘路径的文件。")
    return
  }

  try {
    const repository = await findGitRoot(dirname(uri.fsPath))
    if (!repository) {
      void vscode.window.showInformationMessage("当前文件不在 Git 仓库中，未找到 .git 目录。")
      return
    }
    const outcome = await enqueueGitWrite(repository.root, () => operation({ ...repository, relativePath: relative(repository.root, uri.fsPath).split(sep).join("/") }))
    if (outcome?.kind === "info") void vscode.window.showInformationMessage(outcome.message)
    else if (outcome?.kind === "statusBar") vscode.window.setStatusBarMessage(outcome.message, 3000)
  } catch (error) {
    void vscode.window.showErrorMessage(failureMessage + "：" + (error instanceof Error ? error.message : String(error)))
  }
}
