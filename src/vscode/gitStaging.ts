import * as vscode from "vscode"
import { Status, type GitAPI } from "../node/gitApi.js"
import { readGitFileState, type GitFileState } from "../node/gitFileState.js"
import { applyGitPatch, buildSelectedPatch, findGitHunk, getGitDiff, mapGitLine, mapGitLineRanges, resolveSelectedLineRanges, type GitLineRange } from "../node/gitPatch.js"
import { enqueueGitWrite } from "../node/gitProcess.js"
import { formatSaveConfirmationWindow, resolveSaveConfirmationWindowMs, SaveConfirmationGate } from "../node/saveConfirmation.js"
import { findUnsavedDocument, hasUnsavedChanges, type EditorFileContext, type EditorVersion } from "./editorFile.js"
import { getGitApi } from "./gitExtension.js"

type HunkPosition = {
  version: Exclude<EditorVersion, "empty" | "commit">
  line: number
  selectedRanges?: GitLineRange[]
}

type StagingCommand = "file" | "hunk"

interface StagingContext extends GitFileState {
  api: GitAPI
  gitPath: string
  mode: "auto" | "unstaged" | "staged"
  position?: HunkPosition
  focusedUri?: string
}

const saveConfirmation = new SaveConfirmationGate()

export function clearPendingSaveConfirmation(): void {
  saveConfirmation.clear()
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
    const selectedRanges = editor?.selections ? resolveSelectedLineRanges(editor.selections) : undefined
    const position = version && version !== "commit" && line !== undefined ? { version, line, selectedRanges } : undefined
    return action({ ...file, api, gitPath: api.git.path, mode, position, focusedUri: editor?.current.uri.toString() }, hasUnsavedChanges(file.uri))
  })
}

function getSaveConfirmationWindowMs(): number {
  return resolveSaveConfirmationWindowMs(vscode.workspace.getConfiguration("quickActions").get("gitStagingSaveConfirmationMs"))
}

async function confirmAndSaveDirtyDocument(command: StagingCommand, context: StagingContext): Promise<{ context: StagingContext } | { message: string }> {
  const dirtyDocument = findUnsavedDocument(context.uri)
  if (!dirtyDocument) {
    saveConfirmation.clear()
    return { context }
  }

  const windowMs = getSaveConfirmationWindowMs()
  if (windowMs === 0) {
    saveConfirmation.clear()
    return {
      message: command === "file" ? "当前文件有未保存编辑，请先保存后再暂存。" : "当前文件有未保存编辑，请先保存后再切换 Git 块暂存状态。"
    }
  }

  const confirmed = saveConfirmation.confirmOrArm(
    {
      command,
      uri: context.uri.toString(),
      version: dirtyDocument.version
    },
    windowMs
  )
  if (!confirmed) {
    const duration = formatSaveConfirmationWindow(windowMs)
    return {
      message: command === "file" ? `当前文件有未保存编辑，${duration}内再次执行将保存并暂存。` : `当前文件有未保存编辑，${duration}内再次执行将保存并切换 Git 块暂存状态。`
    }
  }

  const saved = await dirtyDocument.save()
  if (!saved || hasUnsavedChanges(context.uri)) {
    return { message: "保存当前文件失败，未修改 Git 暂存状态。" }
  }

  const refreshed = await readGitFileState(context.api, context.uri)
  if (!refreshed) return { message: "当前文件不属于已打开的 Git 仓库。" }
  if (refreshed.conflict) return { message: "当前文件存在合并冲突，请先通过源代码管理处理冲突。" }

  let position = context.position
  const activeEditor = vscode.window.activeTextEditor
  // Re-read cursor line and selection ranges after save in case save participants (e.g., format-on-save) shifted lines.
  if (position && context.focusedUri && activeEditor?.document.uri.toString() === context.focusedUri) {
    position = {
      ...position,
      line: activeEditor.selection.active.line + 1,
      selectedRanges: resolveSelectedLineRanges(activeEditor.selections)
    }
  }

  return { context: { ...context, ...refreshed, position } }
}

export async function toggleFileStaging(context: StagingContext, dirty: boolean): Promise<string | undefined> {
  const unstage = context.mode === "staged" || (context.mode === "auto" && !context.working && !dirty)
  if (!unstage && dirty) {
    const resolved = await confirmAndSaveDirtyDocument("file", context)
    if ("message" in resolved) return resolved.message
    // Keep staging intent after confirmed save; never flip to unstage if saved content matches index.
    return setFileStaging(resolved.context, false)
  }

  saveConfirmation.clear()
  return setFileStaging(context, unstage)
}

async function setFileStaging({ working, staged, repository }: GitFileState, unstage: boolean): Promise<string | undefined> {
  const change = unstage ? staged : working
  if (!change) return "当前文件没有可切换的 Git 修改。"

  const paths = [change.uri.fsPath]
  const renameAlreadyStaged = staged?.status === Status.INDEX_RENAMED && staged.originalUri.toString() === change.originalUri.toString()
  if (change.originalUri.fsPath !== change.uri.fsPath && (unstage || !renameAlreadyStaged)) paths.push(change.originalUri.fsPath)
  if (unstage) await repository.revert(paths)
  else await repository.add(paths)
}

async function toggleSelectedRanges(current: StagingContext, version: HunkPosition["version"], ranges: readonly GitLineRange[]): Promise<string | undefined> {
  const { mode } = current
  const needWorking = mode !== "staged" && Boolean(current.working)
  const needStaged = mode !== "unstaged" && Boolean(current.staged)

  if (version === "head") {
    const [working, staged] = await Promise.all([needWorking ? getGitDiff(current, false) : undefined, needStaged ? getGitDiff(current, true) : undefined])
    if (mode !== "staged" && working) {
      const indexRanges = staged ? mapGitLineRanges(staged.hunks, ranges, false) : ranges
      const patch = buildSelectedPatch(working, indexRanges, { selectingOriginal: true, reverse: false })
      if (patch) {
        await applyGitPatch(current, patch)
        return
      }
    }
    if (mode !== "unstaged" && staged) {
      const patch = buildSelectedPatch(staged, ranges, { selectingOriginal: true, reverse: true })
      if (patch) {
        await applyGitPatch(current, patch)
        return
      }
    }
    return "选区范围内没有可切换的 Git 改动。"
  }

  const working = needWorking ? await getGitDiff(current, false) : undefined
  if (mode !== "staged" && working) {
    const patch = buildSelectedPatch(working, ranges, { selectingOriginal: version !== "working", reverse: false })
    if (patch) {
      await applyGitPatch(current, patch)
      return
    }
  }
  const staged = needStaged ? await getGitDiff(current, true) : undefined
  if (mode !== "unstaged" && staged) {
    const indexRanges = version === "working" && working ? mapGitLineRanges(working.hunks, ranges, true) : ranges
    const patch = buildSelectedPatch(staged, indexRanges, { selectingOriginal: false, reverse: true })
    if (patch) {
      await applyGitPatch(current, patch)
      return
    }
  }
  return "选区范围内没有可切换的 Git 改动。"
}

export async function toggleHunkStaging(context: StagingContext, dirty: boolean): Promise<string | undefined> {
  if (!context.position) return "请在工作区文件、当前未暂存差异或已暂存文本视图中定位 Git 块。"

  let current = context
  if (current.mode !== "staged" && dirty) {
    const resolved = await confirmAndSaveDirtyDocument("hunk", current)
    if ("message" in resolved) return resolved.message
    current = resolved.context
  } else {
    saveConfirmation.clear()
  }

  const { mode, position } = current
  if (!position) return "请在工作区文件、当前未暂存差异或已暂存文本视图中定位 Git 块。"
  const { version, line, selectedRanges } = position
  if (selectedRanges) {
    return toggleSelectedRanges(current, version, selectedRanges)
  }

  const needWorking = mode !== "staged" && Boolean(current.working) && current.working?.status !== Status.UNTRACKED
  const needStaged = mode !== "unstaged" && Boolean(current.staged)
  if (version === "head") {
    const [working, staged] = await Promise.all([needWorking ? getGitDiff(current, false) : undefined, needStaged ? getGitDiff(current, true) : undefined])
    const workingHunks = working?.hunks ?? []
    const stagedHunks = staged?.hunks ?? []
    const indexLine = mapGitLine(stagedHunks, line, false)
    const workingHunk = mode !== "staged" ? findGitHunk(workingHunks, indexLine, true) : undefined
    if (workingHunk) {
      await applyGitPatch(current, workingHunk.getPatch(), false)
      return
    }
    const stagedHunk = mode !== "unstaged" ? findGitHunk(stagedHunks, line, true) : undefined
    if (stagedHunk) {
      await applyGitPatch(current, stagedHunk.getPatch(), true)
      return
    }
  } else {
    const working = needWorking ? await getGitDiff(current, false) : undefined
    const workingHunks = working?.hunks ?? []
    const workingHunk = mode !== "staged" ? findGitHunk(workingHunks, line, version !== "working") : undefined
    if (workingHunk) {
      await applyGitPatch(current, workingHunk.getPatch(), false)
      return
    }
    const staged = needStaged ? await getGitDiff(current, true) : undefined
    const stagedHunks = staged?.hunks ?? []
    const indexLine = version === "working" ? mapGitLine(workingHunks, line, true) : line
    const stagedHunk = mode !== "unstaged" ? findGitHunk(stagedHunks, indexLine, false) : undefined
    if (stagedHunk) {
      await applyGitPatch(current, stagedHunk.getPatch(), true)
      return
    }
  }
  if (mode !== "staged" && (current.working?.status === Status.UNTRACKED || current.working?.status === Status.INTENT_TO_ADD)) {
    return setFileStaging(current, false)
  }
  return "光标所在位置没有可切换的 Git 改动块。"
}
