import { extensions } from "vscode"
import type { GitAPI, GitExtension } from "../node/gitApi.js"

export async function getGitApi(): Promise<GitAPI | undefined> {
  const git = await extensions.getExtension<GitExtension>("vscode.git")?.activate()
  if (git?.enabled) return git.getAPI(1)
}
