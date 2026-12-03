import { toggleGitIgnoreRule } from "../gitIgnoreRule.js"

export function toggleGitIgnore(): Promise<void> {
  return toggleGitIgnoreRule(".gitignore")
}
