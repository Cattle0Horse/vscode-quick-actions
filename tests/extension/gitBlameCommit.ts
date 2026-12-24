import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import * as vscode from "vscode"
import type { GitExtension } from "../../src/node/gitApi.js"

export async function testGitBlameCommit(root: string, cases: string[], copiedFiles?: () => Promise<string[]>): Promise<void> {
  const repository = vscode.Uri.file(join(root, "blame-commit"))
  const first = vscode.Uri.joinPath(repository, "alpha.txt")
  const second = vscode.Uri.joinPath(repository, "beta.txt")
  await mkdir(repository.fsPath)
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "core.hooksPath=", "-c", "user.name=Sample Developer", "-c", "user.email=sample@example.invalid", "-c", "commit.gpgsign=false", ...args], {
      cwd: repository.fsPath,
      encoding: "utf8",
      windowsHide: true
    }).trim()
  git("init", "--initial-branch=main")
  for (const uri of [first, second]) await writeFile(uri.fsPath, "first\nbase\nthird\n")
  git("add", ".")
  git("commit", "-m", "base")
  for (const uri of [first, second]) await writeFile(uri.fsPath, "first\ncommitted\nthird\n")
  git("commit", "-am", "edit two files")
  const commit = git("rev-parse", "HEAD")
  for (const uri of [first, second]) await writeFile(uri.fsPath, "first\nworking\nthird\n")
  const api = (await vscode.extensions.getExtension<GitExtension>("vscode.git")!.activate()).getAPI(1)
  assert.ok(await api.openRepository(repository))

  const openCommit = async (uri: vscode.Uri) => {
    // This is the command and argument list used by the Git Blame status item.
    await vscode.commands.executeCommand("git.viewCommit", uri, commit, uri)
    await vscode.commands.executeCommand("workbench.action.focusActiveEditorGroup")
    const expected = api.toGitUri(uri, commit).toString()
    const deadline = Date.now() + 5000
    while (vscode.window.activeTextEditor?.document.uri.toString() !== expected) {
      assert.ok(Date.now() < deadline, "Could not focus the commit comparison for " + uri.fsPath)
      await vscode.commands.executeCommand("multiDiffEditor.goToNextChange")
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    return vscode.window.activeTextEditor
  }

  const previous = await vscode.env.clipboard.readText()
  try {
    await vscode.window.showTextDocument(first)
    const alpha = await openCommit(first)
    await vscode.commands.executeCommand("quickActions.copyCurrentFileName")
    assert.equal(await vscode.env.clipboard.readText(), "alpha.txt")
    const beta = await openCommit(second)
    assert.equal(alpha.document.getText(), "first\ncommitted\nthird\n")
    beta.selection = new vscode.Selection(1, 2, 1, 2)
    for (const [command, expected] of [
      ["copyCurrentFileName", "beta.txt"],
      ["copyFilePath", second.fsPath],
      ["copyCurrentFileRelativePathWithLine", "blame-commit/beta.txt:2"]
    ] as const) {
      await vscode.commands.executeCommand(`quickActions.${command}`)
      assert.equal(await vscode.env.clipboard.readText(), expected)
    }
    if (copiedFiles) {
      await vscode.commands.executeCommand("quickActions.copyCurrentFile")
      assert.deepEqual(await copiedFiles(), [second.fsPath])
    }
    cases.push("git-blame-commit-copy-focused-file")

    await vscode.commands.executeCommand("quickActions.openDiffSourceFile")
    assert.equal(vscode.window.activeTextEditor?.document.uri.toString(), second.toString())
    assert.equal(vscode.window.activeTextEditor?.selection.active.line, 1)
    assert.equal(vscode.window.activeTextEditor?.selection.active.character, 2)
    await openCommit(second)
    await vscode.commands.executeCommand("quickActions.openUnstagedDiff")
    const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input
    assert.ok(input instanceof vscode.TabInputTextDiff)
    assert.equal(input.modified.toString(), second.toString())
    assert.equal((await vscode.workspace.openTextDocument(input.modified)).getText(), "first\nworking\nthird\n")
    cases.push("git-blame-commit-open-source-and-working-diff")

    await openCommit(second)
    await vscode.commands.executeCommand("quickActions.toggleGitHunkStaging")
    assert.equal(git("diff", "--cached", "--name-only"), "")
    await vscode.commands.executeCommand("quickActions.toggleGitFileStaging")
    assert.equal(git("diff", "--cached", "--name-only"), "beta.txt")
    assert.equal(git("diff", "--name-only"), "alpha.txt")
    cases.push("git-blame-commit-stage-only-focused-file")
  } finally {
    await vscode.env.clipboard.writeText(previous)
    await vscode.commands.executeCommand("workbench.action.closeAllEditors")
  }
}
