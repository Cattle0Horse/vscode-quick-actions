import type { Uri } from "vscode"
import type { Change, GitAPI, Repository } from "./gitApi.js"

export interface GitFileState {
  repository: Repository
  uri: Uri
  working?: Change
  staged?: Change
  conflict?: Change
}

export async function readGitFileState(api: GitAPI, source: Uri): Promise<GitFileState | undefined> {
  const repository = api.getRepository(source) ?? (await api.openRepository(source))
  if (!repository) return

  await repository.status()
  const { workingTreeChanges, untrackedChanges, indexChanges, mergeChanges } = repository.state
  const path = source.toString()
  const isRename = (change: Change) => change.originalUri.toString() === path && change.uri.toString() !== path
  const rename = workingTreeChanges.find(isRename) ?? indexChanges.find(isRename)
  const uri = rename?.uri ?? source
  const currentPath = uri.toString()
  const matches = (change: Change) => change.uri.toString() === currentPath
  return {
    repository,
    uri,
    working: workingTreeChanges.find(matches) ?? untrackedChanges.find(matches),
    staged: indexChanges.find(matches),
    conflict: mergeChanges.find((change) => matches(change) || change.originalUri.toString() === path)
  }
}
