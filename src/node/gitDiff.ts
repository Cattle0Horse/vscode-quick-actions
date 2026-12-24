import type { Uri } from "vscode"
import { Status } from "./gitApi.js"
import type { GitFileState } from "./gitFileState.js"

export type DiffMode = "unstaged" | "head" | "staged" | "auto"

type DiffSide = { uri: Uri; version: "working" | "index" | "head" | "empty" }

interface GitDiff {
  mode: Exclude<DiffMode, "auto">
  original: DiffSide
  modified: DiffSide
}

export function compareGitFile({ uri, working, staged }: GitFileState, mode: DiffMode, dirty: boolean): GitDiff | undefined {
  const selected = mode === "auto" ? (working || dirty ? "unstaged" : "staged") : mode
  const addedToWorktree = working?.status === Status.UNTRACKED || working?.status === Status.INTENT_TO_ADD
  const deletedFromWorktree = working?.status === Status.DELETED
  if (selected === "unstaged" && (working || dirty)) {
    return {
      mode: selected,
      original: { uri, version: addedToWorktree ? "empty" : "index" },
      modified: { uri, version: deletedFromWorktree && !dirty ? "empty" : "working" }
    }
  }
  if (selected === "head" && (working || staged || dirty)) {
    const added = staged ? staged.status === Status.INDEX_ADDED : addedToWorktree
    const deleted = working ? deletedFromWorktree : staged?.status === Status.INDEX_DELETED
    return {
      mode: selected,
      original: { uri: added ? uri : (staged?.originalUri ?? uri), version: added ? "empty" : "head" },
      modified: { uri, version: deleted && !dirty ? "empty" : "working" }
    }
  }
  if (selected === "staged" && staged) {
    const added = staged.status === Status.INDEX_ADDED
    return {
      mode: selected,
      original: { uri: added ? uri : staged.originalUri, version: added ? "empty" : "head" },
      modified: { uri: staged.uri, version: staged.status === Status.INDEX_DELETED ? "empty" : "index" }
    }
  }
}
