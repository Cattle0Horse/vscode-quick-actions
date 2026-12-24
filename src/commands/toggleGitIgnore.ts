import { toggleGitIgnoreRule } from "../vscode/gitIgnoreRule.js"

export function toggleGitIgnore(): Promise<void> {
  return toggleGitIgnoreRule(".gitignore")
}
