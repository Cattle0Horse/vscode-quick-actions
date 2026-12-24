import { Status } from "../node/gitApi.js"
import { readGitFileState, type GitFileState } from "../node/gitFileState.js"
import { applyGitHunk, findGitHunk, getGitHunks, mapGitLine } from "../node/gitPatch.js"
import { enqueueGitWrite } from "../node/gitProcess.js"
import { hasUnsavedChanges, type EditorFileContext, type EditorVersion } from "./editorFile.js"
import { getGitApi } from "./gitExtension.js"

type HunkPosition = { version: Exclude<EditorVersion, "empty" | "commit">; line: number }

interface StagingContext extends GitFileState {
  gitPath: string
  mode: "auto" | "unstaged" | "staged"
  position?: HunkPosition
}

export async function runGitStaging(editor: EditorFileContext | undefined, action: (context: StagingContext, dirty: boolean) => Promise<string | undefined>): Promise<string | undefined> {
  const diff = editor?.kind === "textDiff" ? editor : undefined
  const selected = diff?.modified ?? (editor?.kind === "text" || editor?.kind === "commit" ? editor.current : undefined)
  if (!selected?.file) return "请先打开一个 Git 仓库中的文本文件或 Git 差异。"

  const api = await getGitApi()
  if (!api) return "请先启用 VS Code 内置 Git 扩展和 Git 功能。"
  const repository = api.getRepository(selected.file) ?? (await api.openRepository(selected.file))
  if (!repository) return "当前文件不属于已打开的 Git 仓库。"

  return enqueueGitWrite(repository.rootUri.fsPath, async () => {
    const file = await readGitFileState(api, selected.file!)
    if (!file) return "当前文件不属于已打开的 Git 仓库。"
    if (file.conflict) return "当前文件存在合并冲突，请先通过源代码管理处理冲突。"

    const line = editor?.position && editor.position.line + 1
    let mode: StagingContext["mode"] = "auto"
    let version = selected.version
    if (diff) {
      const left = diff.original.version
      const right = diff.modified.version
      const staged = (left === "head" || left === "empty") && (right === "index" || right === "empty")
      const unstaged = (left === "index" || left === "empty") && (right === "working" || right === "empty")
      mode = staged ? "staged" : unstaged ? "unstaged" : "auto"

      const original = diff.original.file?.toString()
      const knownPaths = [file.uri, selected.file, file.staged?.originalUri, file.working?.originalUri]
      const sameFile = original !== undefined && knownPaths.some((uri) => uri?.toString() === original)
      const supported = staged || unstaged || (left === "head" && right === "working")
      version = sameFile && supported ? diff.current.version : undefined
      if (version === "empty") version = mode === "staged" ? "index" : "working"
    } else {
      if (version === "index") mode = "staged"
      if (version !== "working" && version !== "index") version = undefined
    }
    const position = version && version !== "commit" && line !== undefined ? { version, line } : undefined
    return action({ ...file, gitPath: api.git.path, mode, position }, hasUnsavedChanges(file.uri))
  })
}

export async function toggleFileStaging(context: StagingContext, dirty: boolean): Promise<string | undefined> {
  const unstage = context.mode === "staged" || (context.mode === "auto" && !context.working && !dirty)
  return setFileStaging(context, unstage, dirty)
}

async function setFileStaging({ working, staged, repository }: GitFileState, unstage: boolean, dirty: boolean): Promise<string | undefined> {
  if (!unstage && dirty) return "当前文件有未保存编辑，请先保存后再暂存。"
  const change = unstage ? staged : working
  if (!change) return "当前文件没有可切换的 Git 修改。"

  const paths = [change.uri.fsPath]
  const renameAlreadyStaged = staged?.status === Status.INDEX_RENAMED && staged.originalUri.toString() === change.originalUri.toString()
  if (change.originalUri.fsPath !== change.uri.fsPath && (unstage || !renameAlreadyStaged)) paths.push(change.originalUri.fsPath)
  if (unstage) await repository.revert(paths)
  else await repository.add(paths)
}

export async function toggleHunkStaging(context: StagingContext, dirty: boolean): Promise<string | undefined> {
  if (!context.position) return "请在工作区文件、当前未暂存差异或已暂存文本视图中定位 Git 块。"
  const {
    mode,
    position: { version, line }
  } = context
  if (mode !== "staged" && dirty) return "当前文件有未保存编辑，请先保存后再切换 Git 块暂存状态。"

  const needWorking = mode !== "staged" && Boolean(context.working) && context.working?.status !== Status.UNTRACKED
  const needStaged = mode !== "unstaged" && Boolean(context.staged)
  if (version === "head") {
    const [working, staged] = await Promise.all([needWorking ? getGitHunks(context, false) : [], needStaged ? getGitHunks(context, true) : []])
    const indexLine = mapGitLine(staged, line, false)
    const workingHunk = mode !== "staged" ? findGitHunk(working, indexLine, true) : undefined
    if (workingHunk) {
      await applyGitHunk(context, workingHunk, false)
      return
    }
    const stagedHunk = mode !== "unstaged" ? findGitHunk(staged, line, true) : undefined
    if (stagedHunk) {
      await applyGitHunk(context, stagedHunk, true)
      return
    }
  } else {
    const working = needWorking ? await getGitHunks(context, false) : []
    const workingHunk = mode !== "staged" ? findGitHunk(working, line, version !== "working") : undefined
    if (workingHunk) {
      await applyGitHunk(context, workingHunk, false)
      return
    }
    const staged = needStaged ? await getGitHunks(context, true) : []
    const indexLine = version === "working" ? mapGitLine(working, line, true) : line
    const stagedHunk = mode !== "unstaged" ? findGitHunk(staged, indexLine, false) : undefined
    if (stagedHunk) {
      await applyGitHunk(context, stagedHunk, true)
      return
    }
  }
  if (mode !== "staged" && (context.working?.status === Status.UNTRACKED || context.working?.status === Status.INTENT_TO_ADD)) {
    return setFileStaging(context, false, dirty)
  }
  return "光标所在位置没有可切换的 Git 改动块。"
}
