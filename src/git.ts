import { execFile } from "node:child_process"
import { lstat } from "node:fs/promises"
import { dirname, join } from "node:path"
import { extensions, type Uri } from "vscode"

// Used subset of the built-in Git extension's API v1:
// https://github.com/microsoft/vscode/blob/main/extensions/git/src/api/git.d.ts
// Numeric status values are part of that external protocol.
export const enum Status {
  INDEX_ADDED = 1,
  INDEX_DELETED = 2,
  INDEX_RENAMED = 3,
  DELETED = 6,
  UNTRACKED = 7,
  INTENT_TO_ADD = 9
}

export interface Change {
  readonly uri: Uri
  readonly originalUri: Uri
  readonly status: number
}

export interface Repository {
  readonly rootUri: Uri
  readonly state: {
    readonly workingTreeChanges: Change[]
    readonly untrackedChanges: Change[]
    readonly indexChanges: Change[]
    readonly mergeChanges: Change[]
  }
  status(): Promise<void>
  add(paths: string[]): Promise<void>
  revert(paths: string[]): Promise<void>
  buffer(ref: string, path: string): Promise<Buffer>
}

export interface GitAPI {
  readonly git: { readonly path: string }
  readonly repositories: Repository[]
  getRepository(uri: Uri): Repository | null
  openRepository(uri: Uri): Promise<Repository | null>
  toGitUri(uri: Uri, ref: string): Uri
}

export interface GitExtension {
  readonly enabled: boolean
  getAPI(version: 1): GitAPI
}

export async function getGitApi(): Promise<GitAPI | undefined> {
  const git = await extensions.getExtension<GitExtension>("vscode.git")?.activate()
  if (git?.enabled) return git.getAPI(1)
}

export async function findGitRoot(directory: string): Promise<{ root: string; hasGitDirectory: boolean } | undefined> {
  let root = directory
  while (true) {
    const marker = await lstat(join(root, ".git")).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT" && error.code !== "ENOTDIR") throw error
    })
    if (marker?.isDirectory() || marker?.isFile()) return { root, hasGitDirectory: marker.isDirectory() }
    const parent = dirname(root)
    if (parent === root) return
    root = parent
  }
}

export function runGit(gitPath: string, cwd: string, args: string[], input?: Buffer): Promise<Buffer> {
  const isNoIndexDiff = args[0] === "diff" && args.includes("--no-index")
  return new Promise((resolve, reject) => {
    const child = execFile(gitPath, ["--literal-pathspecs", ...args], { cwd, encoding: "buffer", windowsHide: true, maxBuffer: 32 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error && !(isNoIndexDiff && error.code === 1)) reject(new Error(stderr.toString("utf8").trim() || error.message))
      else resolve(stdout)
    })
    child.stdin?.on("error", () => {})
    child.stdin?.end(input)
  })
}
