import assert from "node:assert/strict"
import { writeFile } from "node:fs/promises"
import { join } from "node:path"
import * as vscode from "vscode"

export async function testOpenRepositoryRoot(first: string, second: string, cases: string[]): Promise<void> {
  const command = "quickActions.openRepositoryRoot"
  const left = vscode.Uri.file(join(first, "sample.txt"))
  const right = vscode.Uri.file(join(second, "other.txt"))
  await writeFile(right.fsPath, "distinct comparison content\n")
  const opened: string[] = []
  const openExternal = vscode.env.openExternal
  vscode.env.openExternal = async (uri) => {
    opened.push(uri.fsPath)
    return true
  }
  try {
    await vscode.window.showTextDocument(left)
    await vscode.commands.executeCommand(command)
    assert.deepEqual(opened.splice(0), [vscode.Uri.file(first).fsPath])

    await vscode.commands.executeCommand("workbench.action.closeAllEditors")
    await vscode.commands.executeCommand("vscode.diff", left, right, "Two repositories", { preview: false })
    await vscode.commands.executeCommand("workbench.action.focusActiveEditorGroup")
    for (const [side, uri, root] of [
      ["Primary", right, second],
      ["Secondary", left, first]
    ] as const) {
      const deadline = Date.now() + 5000
      do {
        await vscode.commands.executeCommand(`workbench.action.compareEditor.focus${side}Side`)
        if (vscode.window.activeTextEditor?.document.uri.toString() === uri.toString()) break
        await new Promise((resolve) => setTimeout(resolve, 100))
      } while (Date.now() < deadline)
      assert.equal(vscode.window.activeTextEditor?.document.uri.toString(), uri.toString())
      await vscode.commands.executeCommand(command)
      assert.deepEqual(opened.splice(0), [vscode.Uri.file(root).fsPath])
    }
    cases.push("open-repository-root-from-file-and-focused-diff-side")

    await vscode.commands.executeCommand("workbench.action.closeAllEditors")
    for (const action of ["workbench.action.acceptSelectedQuickOpenItem", "workbench.action.closeQuickOpen"]) {
      let completed = false
      const selection = Promise.resolve(vscode.commands.executeCommand(command)).finally(() => {
        completed = true
      })
      const deadline = Date.now() + 5000
      while (!completed && Date.now() < deadline) {
        await vscode.commands.executeCommand(action)
        await new Promise((resolve) => setTimeout(resolve, 100))
      }
      assert.ok(completed, "Repository picker did not close")
      await selection
      if (action === "workbench.action.closeQuickOpen") assert.deepEqual(opened.splice(0), [])
      else {
        assert.equal(opened.length, 1)
        assert.ok([vscode.Uri.file(first).fsPath, vscode.Uri.file(second).fsPath].includes(opened.pop()!))
      }
    }
    cases.push("open-repository-root-workspace-picker-selection-and-cancellation")
  } finally {
    vscode.env.openExternal = openExternal
    await vscode.commands.executeCommand("workbench.action.closeQuickOpen")
    await vscode.commands.executeCommand("workbench.action.closeAllEditors")
  }
}
