import * as vscode from "vscode"
import { copyCurrentFile } from "./commands/copyCurrentFile.js"
import { copyCurrentFileName } from "./commands/copyCurrentFileName.js"
import { copyFilePath } from "./commands/copyFilePath.js"
import { openGitDiff } from "./commands/openGitDiff.js"
import { openDiffSourceFile } from "./commands/openDiffSourceFile.js"
import { openRepositoryRoot } from "./commands/openRepositoryRoot.js"
import { removeTrailingPunctuation } from "./commands/removeTrailingPunctuation.js"
import { toggleGitExclude } from "./commands/toggleGitExclude.js"
import { toggleGitFileStaging } from "./commands/toggleGitFileStaging.js"
import { toggleGitHunkStaging } from "./commands/toggleGitHunkStaging.js"
import { toggleGitIgnore } from "./commands/toggleGitIgnore.js"
import { toggleGitSkipWorktree } from "./commands/toggleGitSkipWorktree.js"
import { disposeGitProcesses } from "./node/gitProcess.js"
import { emptyDiffScheme } from "./vscode/editorFile.js"
import { clearPendingSaveConfirmation } from "./vscode/gitStaging.js"

export function activate(context: vscode.ExtensionContext): void {
  context.subscriptions.push({ dispose: disposeGitProcesses }, { dispose: clearPendingSaveConfirmation })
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
    vscode.commands.registerCommand("quickActions.removeLineTrailingPunctuation", () => removeTrailingPunctuation("line")),
    vscode.commands.registerCommand("quickActions.removeFileTrailingPunctuation", () => removeTrailingPunctuation("file"))
  )
  context.subscriptions.push(
    vscode.commands.registerCommand("quickActions.copyCurrentFile", copyCurrentFile),
    vscode.commands.registerCommand("quickActions.copyFilePath", () => copyFilePath(false)),
    vscode.commands.registerCommand("quickActions.copyRelativeFilePath", () => copyFilePath(true)),
    vscode.commands.registerCommand("quickActions.copyCurrentFileAbsolutePathWithLine", () => copyFilePath(false, true)),
    vscode.commands.registerCommand("quickActions.copyCurrentFileRelativePathWithLine", () => copyFilePath(true, true))
  )
  context.subscriptions.push(
    vscode.workspace.registerTextDocumentContentProvider(emptyDiffScheme, { provideTextDocumentContent: () => "" }),
    vscode.commands.registerCommand("quickActions.openUnstagedDiff", () => openGitDiff("unstaged")),
    vscode.commands.registerCommand("quickActions.openHeadDiff", () => openGitDiff("head")),
    vscode.commands.registerCommand("quickActions.openStagedDiff", () => openGitDiff("staged")),
    vscode.commands.registerCommand("quickActions.openGitDiff", () => openGitDiff("auto"))
  )
}
