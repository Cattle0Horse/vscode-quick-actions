import { basename, dirname } from "node:path"
import * as vscode from "vscode"
import { getCurrentFileUri, resolveFilePath } from "../filePath.js"
import { findGitRoot, type GitExtension } from "../git.js"

export async function openRepositoryRoot(): Promise<void> {
  if (vscode.env.remoteName) {
    void vscode.window.showInformationMessage("请在本地 VS Code 窗口中打开仓库根目录。")
    return
  }
  try {
    const current = getCurrentFileUri("focused")
    const file = current && resolveFilePath(current)
    const repository = file && (await findGitRoot(dirname(file.fsPath)))
    let root = repository?.root
    if (!root) {
      const roots = await getWorkspaceRepositoryRoots()
      if (!roots.length) {
        void vscode.window.showInformationMessage("当前文件和工作区文件夹均未找到 Git 仓库。")
        return
      }
      if (roots.length === 1) root = roots[0]!
      else {
        const items = roots.map((path) => ({ label: basename(path), description: path, path }))
        const selected = await vscode.window.showQuickPick(items, { placeHolder: "选择要在文件资源管理器中打开的 Git 仓库", matchOnDescription: true })
        if (!selected) return
        root = selected.path
      }
    }
    if (!(await vscode.env.openExternal(vscode.Uri.file(root)))) {
      void vscode.window.showErrorMessage(`无法在文件资源管理器中打开仓库根目录：${root}`)
    }
  } catch (error) {
    void vscode.window.showErrorMessage(`打开仓库根目录失败：${error instanceof Error ? error.message : String(error)}`)
  }
}

async function getWorkspaceRepositoryRoots(): Promise<string[]> {
  const folders = (vscode.workspace.workspaceFolders ?? []).filter((folder) => folder.uri.scheme === "file")
  if (!folders.length) return []

  const repositories = await Promise.all(folders.map((folder) => findGitRoot(folder.uri.fsPath)))
  const roots = new Set<string>()
  const git = await vscode.extensions.getExtension<GitExtension>("vscode.git")?.activate()
  if (git?.enabled) {
    for (const { rootUri } of git.getAPI(1).repositories) {
      if (rootUri.scheme === "file" && vscode.workspace.getWorkspaceFolder(rootUri)) roots.add(rootUri.fsPath)
    }
  }
  for (const repository of repositories) {
    if (repository) roots.add(repository.root)
  }
  return [...roots]
}
