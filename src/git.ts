import { execFile, type ChildProcess } from "node:child_process"
import { lstat } from "node:fs/promises"
import { dirname, join } from "node:path"
import type { Uri } from "vscode"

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
  const { extensions } = await import("vscode")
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

const gitWriteQueues = new Map<string, Promise<unknown>>()

export function enqueueGitWrite<T>(root: string, operation: () => Promise<T>): Promise<T> {
  const key = process.platform === "win32" ? root.toLowerCase() : root
  const previous = gitWriteQueues.get(key) ?? Promise.resolve()
  const run = previous.catch(() => {}).then(operation)
  const tail = run.then(
    () => {},
    () => {}
  )
  gitWriteQueues.set(key, tail)
  void tail.finally(() => {
    if (gitWriteQueues.get(key) === tail) gitWriteQueues.delete(key)
  })
  return run
}

const gitTimeoutMs = 30_000
const activeGitProcesses = new Set<ChildProcess>()

export function disposeGitProcesses(): void {
  for (const child of activeGitProcesses) child.kill()
  activeGitProcesses.clear()
}

export function runGit(gitPath: string, cwd: string, args: string[], input?: Buffer): Promise<Buffer> {
  const isNoIndexDiff = args[0] === "diff" && args.includes("--no-index")
  return new Promise((resolve, reject) => {
    const child = execFile(
      gitPath,
      ["--literal-pathspecs", ...args],
      { cwd, encoding: "buffer", windowsHide: true, maxBuffer: 32 * 1024 * 1024, timeout: gitTimeoutMs, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } },
      (error, stdout, stderr) => {
        activeGitProcesses.delete(child)
        if (error && !(isNoIndexDiff && error.code === 1)) {
          const message = stderr.toString("utf8").trim()
          reject(new Error(error.killed && !message ? "Git 命令执行超时。" : message || error.message))
        } else resolve(stdout)
      }
    )
    activeGitProcesses.add(child)
    child.stdin?.on("error", () => {})
    child.stdin?.end(input)
  })
}
