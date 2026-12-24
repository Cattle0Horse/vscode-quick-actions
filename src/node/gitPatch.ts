import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, relative } from "node:path"
import { Status } from "./gitApi.js"
import type { GitFileState } from "./gitFileState.js"
import { runGit } from "./gitProcess.js"

type PatchFile = Pick<GitFileState, "repository" | "uri" | "staged"> & { gitPath: string }

export interface GitHunk {
  oldStart: number
  oldCount: number
  newStart: number
  newCount: number
  getPatch(): Buffer
}

export async function getGitHunks(context: PatchFile, staged: boolean): Promise<GitHunk[]> {
  const root = context.repository.rootUri.fsPath
  const options = ["diff", "--no-ext-diff", "--no-textconv", "--no-color", "--unified=0", "--no-renames", "--src-prefix=a/", "--dst-prefix=b/"]
  // latin1 is deliberately byte preserving: patches may contain text in any file encoding.
  let text: string
  if (staged && context.staged?.status === Status.INDEX_RENAMED) {
    // Compare contents under the destination path: reversing a content hunk must preserve the rename.
    const directory = await mkdtemp(join(tmpdir(), "quick-actions-hunk-"))
    try {
      const original = join(directory, "original")
      const modified = join(directory, "modified")
      const [originalBuffer, modifiedBuffer] = await Promise.all([context.repository.buffer("HEAD", context.staged.originalUri.fsPath), context.repository.buffer("", context.uri.fsPath)])
      await Promise.all([writeFile(original, originalBuffer), writeFile(modified, modifiedBuffer)])
      const patch = await runGit(context.gitPath, root, [...options, "--no-index", "--", original, modified])
      const path = relative(context.repository.rootUri.fsPath, context.uri.fsPath).replaceAll("\\", "/")
      const quoted = (prefix: string) =>
        '"' +
        Buffer.from(prefix + path).reduce(
          (value, byte) => value + (byte >= 32 && byte < 127 && byte !== 34 && byte !== 92 ? String.fromCharCode(byte) : "\\" + byte.toString(8).padStart(3, "0")),
          ""
        ) +
        '"'
      text = patch.toString("latin1").replace(/^--- .*\n\+\+\+ .*\n/m, `--- ${quoted("a/")}\n+++ ${quoted("b/")}\n`)
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  } else {
    const patch = await runGit(context.gitPath, root, [...options, ...(staged ? ["--cached"] : []), "--", context.uri.fsPath])
    text = patch.toString("latin1")
  }
  const headers = [...text.matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@.*\n/gm)]
  const prefix = text.slice(0, headers[0]?.index ?? 0).replace(/^(?:old mode|new mode) .*\n/gm, "")
  return headers.map((match, index) => {
    const start = match.index
    const end = headers[index + 1]?.index ?? text.length
    return {
      oldStart: Number(match[1]),
      oldCount: match[2] === undefined ? 1 : Number(match[2]),
      newStart: Number(match[3]),
      newCount: match[4] === undefined ? 1 : Number(match[4]),
      getPatch: () => Buffer.from(prefix + text.slice(start, end), "latin1")
    }
  })
}

export async function applyGitHunk(file: PatchFile, hunk: GitHunk, reverse: boolean): Promise<void> {
  await runGit(file.gitPath, file.repository.rootUri.fsPath, ["apply", "--cached", "--unidiff-zero", "--whitespace=nowarn", ...(reverse ? ["--reverse"] : []), "-"], hunk.getPatch())
  void file.repository.status().catch(() => {})
}

export function findGitHunk(hunks: GitHunk[], line: number, original: boolean): GitHunk | undefined {
  return hunks.find((hunk) => {
    const start = original ? hunk.oldStart : hunk.newStart
    const count = original ? hunk.oldCount : hunk.newCount
    return count === 0 ? line === Math.max(1, start) : line >= start && line < start + count
  })
}

export function mapGitLine(hunks: GitHunk[], line: number, reverse: boolean): number {
  let offset = 0
  for (const hunk of hunks) {
    const fromStart = reverse ? hunk.newStart : hunk.oldStart
    const fromCount = reverse ? hunk.newCount : hunk.oldCount
    const toStart = reverse ? hunk.oldStart : hunk.newStart
    const toCount = reverse ? hunk.oldCount : hunk.newCount
    if (line < fromStart || (fromCount === 0 && line === fromStart)) break
    if (fromCount > 0 && line < fromStart + fromCount) return Math.max(1, toStart + Math.min(line - fromStart, Math.max(0, toCount - 1)))
    offset += toCount - fromCount
  }
  return Math.max(1, line + offset)
}
