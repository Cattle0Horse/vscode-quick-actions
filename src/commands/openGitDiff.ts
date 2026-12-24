import { basename } from "node:path"
import * as vscode from "vscode"
import { compareGitFile, type DiffMode } from "../node/gitDiff.js"
import { readGitFileState } from "../node/gitFileState.js"
import { emptyDiffScheme, getEditorFile, hasUnsavedChanges } from "../vscode/editorFile.js"
import { getGitApi } from "../vscode/gitExtension.js"

const labels = { unstaged: "未暂存", head: "HEAD", staged: "已暂存" }

export async function openGitDiff(mode: DiffMode): Promise<void> {
  try {
    const context = getEditorFile()
    const resource = context?.kind === "textDiff" ? context.modified : context?.current
    if (!resource?.file || context?.kind === "nonText" || context?.kind === "notebookDiff" || resource.source === "mergeResult") {
      void vscode.window.showInformationMessage("请先打开一个 Git 仓库中的文本文件。")
      return
    }

    const api = await getGitApi()
    if (!api) {
      void vscode.window.showInformationMessage("请先启用 VS Code 内置 Git 扩展和 Git 功能。")
      return
    }
    const file = await readGitFileState(api, resource.file)
    if (resource.source === "git" && context?.kind !== "commit") {
      const index = file?.staged && api.toGitUri(file.staged.uri, "")
      if (index?.toString() !== resource.uri.toString()) {
        void vscode.window.showInformationMessage("请在工作区文件或当前已暂存差异中运行此命令。")
        return
      }
    }
    if (!file) {
      void vscode.window.showInformationMessage("当前文件不属于已打开的 Git 仓库。")
      return
    }
    if (file.conflict) {
      void vscode.window.showInformationMessage("当前文件存在合并冲突，请先通过源代码管理处理冲突。")
      return
    }

    const diff = compareGitFile(file, mode, hasUnsavedChanges(file.uri))
    if (!diff) {
      void vscode.window.showInformationMessage("当前文件在所选模式下没有 Git 文本差异。")
      return
    }

    const toUri = ({ uri, version }: typeof diff.original) => {
      if (version === "working") return uri
      if (version === "empty") return uri.with({ scheme: emptyDiffScheme, query: "", fragment: "" })
      return api.toGitUri(uri, version === "head" ? "HEAD" : "")
    }
    await vscode.commands.executeCommand("vscode.diff", toUri(diff.original), toUri(diff.modified), `${basename(file.uri.fsPath)}（${labels[diff.mode]}）`, {
      preview: false,
      override: "default"
    })
  } catch (error) {
    void vscode.window.showErrorMessage(`打开 Git 差异失败：${error instanceof Error ? error.message : String(error)}`)
  }
}
