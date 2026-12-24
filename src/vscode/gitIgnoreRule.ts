import { randomUUID } from "node:crypto"
import { lstat, mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { Uri } from "vscode"
import { toggleExactIgnoreRule } from "../node/gitIgnorePattern.js"
import { withCurrentGitFile, type GitFileOutcome } from "./currentGitFile.js"
import { hasUnsavedChanges } from "./editorFile.js"

export function toggleGitIgnoreRule(destination: ".gitignore" | ".git/info/exclude"): Promise<void> {
  return withCurrentGitFile("切换 " + destination + " 规则失败", async ({ root, relativePath, hasGitDirectory }): Promise<GitFileOutcome> => {
    const isExclude = destination === ".git/info/exclude"
    if (isExclude && !hasGitDirectory) {
      return { kind: "info", message: "当前 Git 仓库根目录没有 .git 目录。" }
    }
    if (/[\r\n]/.test(relativePath)) {
      return { kind: "info", message: "Git 忽略规则无法表示包含换行符的文件路径。" }
    }

    const target = join(root, destination)
    const targetUri = Uri.file(target)
    if (hasUnsavedChanges(targetUri)) {
      return { kind: "info", message: destination + " 有未保存的编辑，请保存后再切换规则。" }
    }

    const before = await readIgnoreFile(target)
    const { contents, removed } = toggleExactIgnoreRule(before?.contents, relativePath)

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
      if (hasUnsavedChanges(targetUri) || changed) throw new Error(destination + " 在切换期间已被编辑，请重试。")
      await rename(temporary, target)
    } finally {
      await unlink(temporary).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error
      })
    }
    return { kind: "statusBar", message: removed ? "已从 " + destination + " 移除规则" : "已向 " + destination + " 添加规则" }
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
