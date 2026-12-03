import { lstat } from "node:fs/promises"
import { dirname, join, relative, sep } from "node:path"
import * as vscode from "vscode"
import { getCurrentFileUri, resolveFilePath } from "./filePath.js"

interface CurrentGitFile {
  root: string
  relativePath: string
  hasGitDirectory: boolean
}

// Serialize read-modify-write operations, including repeated invocations of a toggle.
let pending = Promise.resolve()

export function withCurrentGitFile(failureMessage: string, operation: (file: CurrentGitFile) => Promise<void>): Promise<void> {
  const current = getCurrentFileUri("focused")
  const uri = current && resolveFilePath(current)
  if (!uri) {
    void vscode.window.showInformationMessage("请先打开一个有磁盘路径的文件。")
    return Promise.resolve()
  }

  pending = pending.then(async () => {
    try {
      const file = await findGitFile(uri.fsPath)
      if (file) await operation(file)
      else void vscode.window.showInformationMessage("当前文件不在 Git 仓库中，未找到 .git 目录。")
    } catch (error) {
      void vscode.window.showErrorMessage(failureMessage + "：" + (error instanceof Error ? error.message : String(error)))
    }
  })
  return pending
}

async function findGitFile(path: string): Promise<CurrentGitFile | undefined> {
  let root = dirname(path)
  while (true) {
    const marker = await lstat(join(root, ".git")).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error
    })
    if (marker?.isDirectory() || marker?.isFile()) {
      return { root, relativePath: relative(root, path).split(sep).join("/"), hasGitDirectory: marker.isDirectory() }
    }
    const parent = dirname(root)
    if (parent === root) return
    root = parent
  }
}
