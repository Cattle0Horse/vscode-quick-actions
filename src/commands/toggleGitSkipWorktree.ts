import * as vscode from "vscode"
import { withCurrentGitFile } from "../currentGitFile.js"
import { runGit, type GitExtension } from "../git.js"

export function toggleGitSkipWorktree(): Promise<void> {
  return withCurrentGitFile("切换 skip-worktree 失败", async ({ root, relativePath }) => {
    const extension = await vscode.extensions.getExtension<GitExtension>("vscode.git")?.activate()
    if (!extension?.enabled) {
      void vscode.window.showInformationMessage("请先启用 VS Code 内置 Git 扩展和 Git 功能。")
      return
    }

    const api = extension.getAPI(1)
    const output = await runGit(api.git.path, root, ["ls-files", "-t", "-z", "--", relativePath])
    const entry = output
      .toString("utf8")
      .split("\0")
      .find((record) => record.slice(2) === relativePath)
    if (!entry) {
      void vscode.window.showInformationMessage("当前文件没有 Git 索引条目。")
      return
    }
    if (entry.startsWith("M ")) {
      void vscode.window.showInformationMessage("当前文件存在 Git 合并冲突。")
      return
    }

    const wasSkipped = entry.startsWith("S ")
    await runGit(api.git.path, root, ["update-index", wasSkipped ? "--no-skip-worktree" : "--skip-worktree", "--", relativePath])
    vscode.window.setStatusBarMessage(wasSkipped ? "已取消 skip-worktree" : "已设置 skip-worktree", 3000)
    await api.getRepository(vscode.Uri.file(root))?.status()
  })
}
