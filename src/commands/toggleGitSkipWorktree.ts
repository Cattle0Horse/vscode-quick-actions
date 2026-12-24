import { Uri } from "vscode"
import { runGit } from "../node/gitProcess.js"
import { withCurrentGitFile, type GitFileOutcome } from "../vscode/currentGitFile.js"
import { getGitApi } from "../vscode/gitExtension.js"

export function toggleGitSkipWorktree(): Promise<void> {
  return withCurrentGitFile("切换 skip-worktree 失败", async ({ root, relativePath }): Promise<GitFileOutcome> => {
    const api = await getGitApi()
    if (!api) {
      return { kind: "info", message: "请先启用 VS Code 内置 Git 扩展和 Git 功能。" }
    }

    const output = await runGit(api.git.path, root, ["ls-files", "-t", "-z", "--", relativePath])
    const entry = output
      .toString("utf8")
      .split("\0")
      .find((record) => record.slice(2) === relativePath)
    if (!entry) {
      return { kind: "info", message: "当前文件没有 Git 索引条目。" }
    }
    if (entry.startsWith("M ")) {
      return { kind: "info", message: "当前文件存在 Git 合并冲突。" }
    }

    const wasSkipped = entry.startsWith("S ")
    await runGit(api.git.path, root, ["update-index", wasSkipped ? "--no-skip-worktree" : "--skip-worktree", "--", relativePath])
    void api
      .getRepository(Uri.file(root))
      ?.status()
      .catch(() => {})
    return { kind: "statusBar", message: wasSkipped ? "已取消 skip-worktree" : "已设置 skip-worktree" }
  })
}
