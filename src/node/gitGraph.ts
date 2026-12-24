import { join } from "node:path"

// Git Graph stores the real path in the query; uri.path is only a display name.
// https://github.com/mhutchie/vscode-git-graph/blob/develop/src/diffDocProvider.ts
export function decodeGitGraphPath(query: string): string | undefined {
  if (!query) return undefined
  try {
    const data: unknown = JSON.parse(Buffer.from(query, "base64").toString("utf8"))
    if (!data || typeof data !== "object" || !("repo" in data) || !("filePath" in data)) return undefined
    if (typeof data.repo !== "string" || typeof data.filePath !== "string" || !data.repo || !data.filePath) return undefined
    return join(data.repo, data.filePath)
  } catch {
    return undefined
  }
}
