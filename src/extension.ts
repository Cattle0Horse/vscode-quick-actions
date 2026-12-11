import * as vscode from "vscode"
import { copyCurrentFile } from "./commands/copyCurrentFile.js"
import { copyCurrentFileName } from "./commands/copyCurrentFileName.js"
import { copyFilePath } from "./commands/copyFilePath.js"
import { openGitDiff, type DiffMode } from "./commands/openGitDiff.js"
import { openDiffSourceFile } from "./commands/openDiffSourceFile.js"
import { openRepositoryRoot } from "./commands/openRepositoryRoot.js"
import { toggleGitExclude } from "./commands/toggleGitExclude.js"
import { toggleGitFileStaging } from "./commands/toggleGitFileStaging.js"
import { toggleGitHunkStaging } from "./commands/toggleGitHunkStaging.js"
import { toggleGitIgnore } from "./commands/toggleGitIgnore.js"
import { toggleGitSkipWorktree } from "./commands/toggleGitSkipWorktree.js"

export function activate(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.commands.registerCommand("quickActions.toggleGitFileStaging", toggleGitFileStaging),
    vscode.commands.registerCommand("quickActions.toggleGitHunkStaging", toggleGitHunkStaging)
  )
  context.subscriptions.push(vscode.commands.registerCommand("quickActions.openDiffSourceFile", openDiffSourceFile))
  context.subscriptions.push(
    vscode.commands.registerCommand("quickActions.copyCurrentFileName", copyCurrentFileName),
    vscode.commands.registerCommand("quickActions.openRepositoryRoot", openRepositoryRoot)
  )
  context.subscriptions.push(
    vscode.commands.registerCommand("quickActions.toggleGitExclude", toggleGitExclude),
    vscode.commands.registerCommand("quickActions.toggleGitIgnore", toggleGitIgnore),
    vscode.commands.registerCommand("quickActions.toggleGitSkipWorktree", toggleGitSkipWorktree)
  )
  context.subscriptions.push(
    vscode.commands.registerCommand("quickActions.copyCurrentFile", async () => {
      try {
        await copyCurrentFile()
      } catch (error) {
        void vscode.window.showErrorMessage(`复制文件失败：${error instanceof Error ? error.message : String(error)}`)
      }
    })
  )
  context.subscriptions.push(
    vscode.commands.registerCommand("quickActions.copyFilePath", () => copyFilePath(false)),
    vscode.commands.registerCommand("quickActions.copyRelativeFilePath", () => copyFilePath(true)),
    vscode.commands.registerCommand("quickActions.copyCurrentFileAbsolutePathWithLine", () => copyFilePath(false, true)),
    vscode.commands.registerCommand("quickActions.copyCurrentFileRelativePathWithLine", () => copyFilePath(true, true))
  )
  context.subscriptions.push(vscode.workspace.registerTextDocumentContentProvider("quick-actions-empty", { provideTextDocumentContent: () => "" }))
  const registerDiff = (command: string, mode: DiffMode) => {
    context.subscriptions.push(
      vscode.commands.registerCommand(command, async () => {
        try {
          await openGitDiff(mode)
        } catch (error) {
          void vscode.window.showErrorMessage(`打开 Git 差异失败：${error instanceof Error ? error.message : String(error)}`)
        }
      })
    )
  }
  registerDiff("quickActions.openUnstagedDiff", "unstaged")
  registerDiff("quickActions.openHeadDiff", "head")
  registerDiff("quickActions.openStagedDiff", "staged")
  registerDiff("quickActions.openGitDiff", "auto")
}
