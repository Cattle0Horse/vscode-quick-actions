import assert from "node:assert/strict"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import * as vscode from "vscode"

export async function testRemoveTrailingPunctuation(root: string, cases: string[]): Promise<void> {
  const dir = join(root, "trailing-punctuation")
  await mkdir(dir)
  const file = vscode.Uri.file(join(dir, "notes.md"))
  const lineCommand = "quickActions.removeLineTrailingPunctuation"
  const fileCommand = "quickActions.removeFileTrailingPunctuation"

  const openFresh = async (content: string) => {
    await vscode.commands.executeCommand("workbench.action.closeAllEditors")
    await writeFile(file.fsPath, content, "utf8")
    const editor = await vscode.window.showTextDocument(file, { preview: false })
    await vscode.commands.executeCommand("workbench.action.files.revert")
    assert.equal(editor.document.getText(), content)
    assert.equal(editor.document.isDirty, false)
    return editor
  }

  // 1. Single cursor removes consecutive trailing punctuation, preserves trailing spaces, leaves other lines & disk untouched.
  const initial = "第一行。！？  \n第二行无标点\n第三行...\n"
  const editor1 = await openFresh(initial)
  editor1.selection = new vscode.Selection(0, 1, 0, 1)
  await vscode.commands.executeCommand(lineCommand)
  assert.equal(editor1.document.getText(), "第一行  \n第二行无标点\n第三行...\n")
  assert.equal(editor1.document.isDirty, true)
  assert.equal(await readFile(file.fsPath, "utf8"), initial)
  cases.push("remove-line-trailing-punctuation-single-cursor")

  // 2. Clean line stays clean (no edit applied, document remains not dirty).
  const editor2 = await openFresh(initial)
  editor2.selection = new vscode.Selection(1, 2, 1, 2)
  await vscode.commands.executeCommand(lineCommand)
  assert.equal(editor2.document.getText(), initial)
  assert.equal(editor2.document.isDirty, false)
  cases.push("remove-line-trailing-punctuation-clean-line-stays-clean")

  // 3. Multi-cursor + multi-line selection ending at col 0 excludes the next line.
  const multiInitial = "line 0.\nline 1!\nline 2?\nline 3。\n"
  const editor3 = await openFresh(multiInitial)
  editor3.selections = [new vscode.Selection(0, 0, 2, 0), new vscode.Selection(3, 2, 3, 2)]
  await vscode.commands.executeCommand(lineCommand)
  assert.equal(editor3.document.getText(), "line 0\nline 1\nline 2?\nline 3\n")
  cases.push("remove-line-trailing-punctuation-multi-cursor-and-selection")

  // 4. File command cleans all lines atomically (single undo restores whole document) without saving.
  const fileInitial = "甲。\n乙无标点\n丙！？  \n丁...\n"
  const editor4 = await openFresh(fileInitial)
  await vscode.commands.executeCommand(fileCommand)
  assert.equal(editor4.document.getText(), "甲\n乙无标点\n丙  \n丁\n")
  assert.equal(editor4.document.isDirty, true)
  assert.equal(await readFile(file.fsPath, "utf8"), fileInitial)
  await vscode.commands.executeCommand("undo")
  assert.equal(editor4.document.getText(), fileInitial)
  cases.push("remove-file-trailing-punctuation-all-lines-and-single-undo")

  // 5. Custom setting quickActions.trailingPunctuationCharacters overrides defaults for both commands.
  const config = vscode.workspace.getConfiguration("quickActions")
  try {
    await config.update("trailingPunctuationCharacters", "；：;", vscode.ConfigurationTarget.Global)
    const customInitial = "保留句号。\n移除分号；：\n移除英文分号;\n"
    const editor5 = await openFresh(customInitial)
    editor5.selection = new vscode.Selection(1, 0, 1, 0)
    await vscode.commands.executeCommand(lineCommand)
    assert.equal(editor5.document.getText(), "保留句号。\n移除分号\n移除英文分号;\n")

    await vscode.commands.executeCommand(fileCommand)
    assert.equal(editor5.document.getText(), "保留句号。\n移除分号\n移除英文分号\n")

    await config.update("trailingPunctuationCharacters", "   ", vscode.ConfigurationTarget.Global)
    const editor6 = await openFresh("不变。\n")
    await vscode.commands.executeCommand(fileCommand)
    assert.equal(editor6.document.getText(), "不变。\n")
    assert.equal(editor6.document.isDirty, false)
    cases.push("remove-trailing-punctuation-respects-user-setting")
  } finally {
    await config.update("trailingPunctuationCharacters", undefined, vscode.ConfigurationTarget.Global)
  }

  // 6. Read-only virtual document with matching trailing punctuation fails gracefully without throwing or changing text.
  const scheme = "quick-actions-readonly-test"
  const provider = vscode.workspace.registerTextDocumentContentProvider(scheme, { provideTextDocumentContent: () => "只读文本。\n" })
  try {
    await vscode.commands.executeCommand("workbench.action.closeAllEditors")
    const readonlyEditor = await vscode.window.showTextDocument(vscode.Uri.parse(`${scheme}:/sample.txt`), { preview: false })
    await vscode.commands.executeCommand(fileCommand)
    assert.equal(readonlyEditor.document.getText(), "只读文本。\n")
    cases.push("remove-trailing-punctuation-read-only-document-no-throw")
  } finally {
    await vscode.commands.executeCommand("workbench.action.closeAllEditors")
    provider.dispose()
  }
}
