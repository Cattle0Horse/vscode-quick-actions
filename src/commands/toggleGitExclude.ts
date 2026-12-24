import { toggleGitIgnoreRule } from "../vscode/gitIgnoreRule.js"

export function toggleGitExclude(): Promise<void> {
  return toggleGitIgnoreRule(".git/info/exclude")
}
