import { randomUUID } from "node:crypto"
import { lstat, mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import * as vscode from "vscode"
import { withCurrentGitFile } from "./currentGitFile.js"

export function toggleGitIgnoreRule(destination: ".gitignore" | ".git/info/exclude"): Promise<void> {
  return withCurrentGitFile("切换 " + destination + " 规则失败", async ({ root, relativePath, hasGitDirectory }) => {
    const isExclude = destination === ".git/info/exclude"
    if (isExclude && !hasGitDirectory) {
      void vscode.window.showInformationMessage("当前 Git 仓库根目录没有 .git 目录。")
      return
    }
    if (/[\r\n]/.test(relativePath)) {
      void vscode.window.showInformationMessage("Git 忽略规则无法表示包含换行符的文件路径。")
      return
    }

    const target = join(root, destination)
    const targetUri = vscode.Uri.file(target).toString()
    const isDirty = () => vscode.workspace.textDocuments.some((document) => document.isDirty && document.uri.toString() === targetUri)
    if (isDirty()) {
      void vscode.window.showInformationMessage(destination + " 有未保存的编辑，请保存后再切换规则。")
      return
    }

    const before = await readIgnoreFile(target)
    const { contents, removed } = toggleExactRule(before?.contents, relativePath)

    const directory = dirname(target)
    if (isExclude && !before) {
      await mkdir(directory).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "EEXIST") throw error
      })
    }
    const temporary = join(directory, ".quick-actions-" + randomUUID() + ".tmp")
    try {
      await writeFile(temporary, contents, { flag: "wx", mode: before?.mode })
      const current = await readIgnoreFile(target)
      const changed = before ? !current || !before.contents.equals(current.contents) : !!current
      if (isDirty() || changed) throw new Error(destination + " 在切换期间已被编辑，请重试。")
      await rename(temporary, target)
    } finally {
      await unlink(temporary).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error
      })
    }
    vscode.window.setStatusBarMessage(removed ? "已从 " + destination + " 移除规则" : "已向 " + destination + " 添加规则", 3000)
  })
}

async function readIgnoreFile(path: string): Promise<{ contents: Buffer; mode: number } | undefined> {
  try {
    const stat = await lstat(path)
    if (!stat.isFile()) throw new Error("忽略规则路径不是普通文件。")
    return { contents: await readFile(path), mode: stat.mode }
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error
  }
}

function toggleExactRule(file: Buffer | undefined, relativePath: string): { contents: Buffer; removed: boolean } {
  // latin1 lets the line edits preserve the original bytes of unrelated rules.
  const original = file?.toString("latin1") ?? ""
  const bom = original.startsWith("\xef\xbb\xbf") ? original.slice(0, 3) : ""
  const contents = original.slice(bom.length)
  const path = Buffer.from(relativePath).toString("latin1")
  const lines = contents.split(/(?<=\n)/)
  const retained = lines.filter((line) => !isExactRule(line.replace(/\r?\n$/, ""), path))
  if (retained.length !== lines.length) return { contents: Buffer.from(bom + retained.join(""), "latin1"), removed: true }

  const eol = contents.match(/\r?\n/)?.[0] ?? "\n"
  const pattern = "/" + path.replace(/[\\*?[\]]/g, "\\$&").replace(/ +$/, (spaces) => spaces.replaceAll(" ", "\\ "))
  const separator = contents && !contents.endsWith("\n") ? eol : ""
  return { contents: Buffer.from(original + separator + pattern + eol, "latin1"), removed: false }
}

function isExactRule(rule: string, path: string): boolean {
  // A basename without an anchor also matches at other depths.
  if (!rule.includes("/") || rule.startsWith("#") || rule.startsWith("!") || rule.endsWith("/")) return false
  // Trim until an escaped trailing space, if any.
  let end = rule.length
  while (rule[end - 1] === " ") {
    let escapeStart = end - 1
    while (rule[escapeStart - 1] === "\\") escapeStart--
    if ((end - 1 - escapeStart) % 2 === 1) break
    end--
  }
  const trimmed = rule.slice(0, end)
  const body = trimmed.startsWith("/") ? trimmed.slice(1) : trimmed
  if (!/^(?:\\[\s\S]|[^\\*?[])+$/.test(body)) return false
  return body.replace(/\\([\s\S])/g, "$1") === path
}
