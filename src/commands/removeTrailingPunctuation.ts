import * as vscode from "vscode"
import { collectSelectedLineNumbers, DEFAULT_TRAILING_PUNCTUATION, findTrailingPunctuationSpan, parseTrailingPunctuationCharacters } from "../node/trailingPunctuation.js"
import { getFocusedTextEditor } from "../vscode/editorFile.js"

export type TrailingPunctuationScope = "line" | "file"

export async function removeTrailingPunctuation(scope: TrailingPunctuationScope): Promise<void> {
  const editor = getFocusedTextEditor()
  if (!editor) {
    void vscode.window.showInformationMessage("请先打开一个文本编辑器。")
    return
  }

  const rawCharacters = vscode.workspace.getConfiguration("quickActions", editor.document.uri).get<string>("trailingPunctuationCharacters", DEFAULT_TRAILING_PUNCTUATION)
  const punctuation = parseTrailingPunctuationCharacters(typeof rawCharacters === "string" ? rawCharacters : DEFAULT_TRAILING_PUNCTUATION)
  if (punctuation.size === 0) {
    void vscode.window.showInformationMessage("请先在 quickActions.trailingPunctuationCharacters 中配置要移除的结束标点字符。")
    return
  }

  const { document } = editor
  const lineNumbers = scope === "file" ? Array.from({ length: document.lineCount }, (_, index) => index) : collectSelectedLineNumbers(editor.selections, document.lineCount)

  const deletions: vscode.Range[] = []
  for (const lineNumber of lineNumbers) {
    const span = findTrailingPunctuationSpan(document.lineAt(lineNumber).text, punctuation)
    if (span) {
      deletions.push(new vscode.Range(lineNumber, span.start, lineNumber, span.end))
    }
  }
  if (deletions.length === 0) return

  try {
    const applied = await editor.edit((editBuilder) => {
      for (const range of deletions) {
        editBuilder.delete(range)
      }
    })
    if (!applied) {
      void vscode.window.showInformationMessage("当前文档为只读，无法移除末尾结束标点。")
    }
  } catch (error) {
    void vscode.window.showErrorMessage(`移除末尾结束标点失败：${error instanceof Error ? error.message : String(error)}`)
  }
}
