import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, relative } from "node:path"
import { Status } from "./gitApi.js"
import type { GitFileState } from "./gitFileState.js"
import { runGit } from "./gitProcess.js"

type PatchFile = Pick<GitFileState, "repository" | "uri" | "working" | "staged"> & { gitPath: string }

export interface GitLineRange {
  start: number
  end: number
}

export interface SelectionLike {
  start: { line: number }
  end: { line: number; character: number }
  isEmpty: boolean
}

export interface DiffLine {
  content: string
  noNewline: boolean
}

export interface GitHunk {
  oldStart: number
  oldCount: number
  newStart: number
  newCount: number
  oldLines: readonly DiffLine[]
  newLines: readonly DiffLine[]
  getPatch(): Buffer
}

export interface GitDiff {
  aPath: string
  bPath: string
  fileChange: "normal" | "new" | "deleted"
  fileMode?: string
  hunks: GitHunk[]
}

interface PatchEdit {
  srcStart: number
  removed: readonly DiffLine[]
  added: readonly DiffLine[]
}

function quoteGitPath(prefix: "a/" | "b/", relativePath: string): string {
  return (
    '"' +
    Buffer.from(prefix + relativePath).reduce(
      (value, byte) => value + (byte >= 32 && byte < 127 && byte !== 34 && byte !== 92 ? String.fromCharCode(byte) : "\\" + byte.toString(8).padStart(3, "0")),
      ""
    ) +
    '"'
  )
}

function mergeLineRanges(ranges: readonly GitLineRange[]): GitLineRange[] {
  if (ranges.length === 0) return []
  const sorted = [...ranges].sort((left, right) => left.start - right.start || left.end - right.end)
  const merged: GitLineRange[] = []
  for (const range of sorted) {
    const previous = merged.at(-1)
    if (previous && range.start <= previous.end + 1) {
      previous.end = Math.max(previous.end, range.end)
    } else {
      merged.push({ ...range })
    }
  }
  return merged
}

export function resolveSelectedLineRanges(selections: readonly SelectionLike[]): GitLineRange[] | undefined {
  const nonEmpty = selections.filter((selection) => !selection.isEmpty)
  if (nonEmpty.length === 0) return
  return mergeLineRanges(
    nonEmpty.map((selection) => {
      const start = selection.start.line + 1
      // A multi-line selection ending at column 0 stops before the final line's content.
      const rawEnd = selection.end.line > selection.start.line && selection.end.character === 0 ? selection.end.line - 1 : selection.end.line
      return { start, end: Math.max(start, rawEnd + 1) }
    })
  )
}

function parseHunkLines(body: string): { oldLines: DiffLine[]; newLines: DiffLine[] } {
  const oldLines: DiffLine[] = []
  const newLines: DiffLine[] = []
  let lastSide: "old" | "new" | undefined
  let offset = 0
  while (offset < body.length) {
    const newline = body.indexOf("\n", offset)
    const end = newline === -1 ? body.length : newline
    const raw = body.slice(offset, end)
    offset = newline === -1 ? body.length : newline + 1
    if (raw.startsWith("-")) {
      oldLines.push({ content: raw.slice(1), noNewline: false })
      lastSide = "old"
    } else if (raw.startsWith("+")) {
      newLines.push({ content: raw.slice(1), noNewline: false })
      lastSide = "new"
    } else if (raw.startsWith("\\")) {
      const target = lastSide === "old" ? oldLines : lastSide === "new" ? newLines : undefined
      const last = target?.at(-1)
      if (last) last.noNewline = true
    }
  }
  return { oldLines, newLines }
}

export async function getGitDiff(context: PatchFile, staged: boolean): Promise<GitDiff> {
  const root = context.repository.rootUri.fsPath
  const options = ["diff", "--no-ext-diff", "--no-textconv", "--no-color", "--unified=0", "--no-renames", "--src-prefix=a/", "--dst-prefix=b/"]
  const relativePath = relative(root, context.uri.fsPath).replaceAll("\\", "/")
  const aPath = quoteGitPath("a/", relativePath)
  const bPath = quoteGitPath("b/", relativePath)

  // latin1 is deliberately byte preserving: patches may contain text in any file encoding.
  let text: string
  let syntheticPrefix: string | undefined
  let syntheticChange: GitDiff["fileChange"] | undefined
  let syntheticMode: string | undefined
  if (staged && context.staged?.status === Status.INDEX_RENAMED) {
    // Compare contents under the destination path: reversing a content hunk must preserve the rename.
    const directory = await mkdtemp(join(tmpdir(), "quick-actions-hunk-"))
    try {
      const original = join(directory, "original")
      const modified = join(directory, "modified")
      const [originalBuffer, modifiedBuffer] = await Promise.all([context.repository.buffer("HEAD", context.staged.originalUri.fsPath), context.repository.buffer("", context.uri.fsPath)])
      await Promise.all([writeFile(original, originalBuffer), writeFile(modified, modifiedBuffer)])
      const patch = await runGit(context.gitPath, root, [...options, "--no-index", "--", original, modified])
      text = patch.toString("latin1")
      syntheticPrefix = `diff --git ${aPath} ${bPath}\n--- ${aPath}\n+++ ${bPath}\n`
      syntheticChange = "normal"
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  } else if (!staged && context.working?.status === Status.UNTRACKED) {
    const directory = await mkdtemp(join(tmpdir(), "quick-actions-hunk-"))
    try {
      const empty = join(directory, "empty")
      await writeFile(empty, "")
      const patch = await runGit(context.gitPath, root, [...options, "--no-index", "--", empty, context.uri.fsPath])
      text = patch.toString("latin1")
      syntheticMode = /^index [0-9a-f]+\.\.[0-9a-f]+ (\d+)\n/m.exec(text)?.[1] ?? "100644"
      syntheticPrefix = `diff --git ${aPath} ${bPath}\nnew file mode ${syntheticMode}\n--- /dev/null\n+++ ${bPath}\n`
      syntheticChange = "new"
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  } else {
    const patch = await runGit(context.gitPath, root, [...options, ...(staged ? ["--cached"] : []), "--", context.uri.fsPath])
    text = patch.toString("latin1")
  }

  const headers = [...text.matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@.*\n/gm)]
  const rawPrefix = text.slice(0, headers[0]?.index ?? text.length)
  const prefix = syntheticPrefix ?? rawPrefix.replace(/^(?:old mode|new mode) .*\n/gm, "")
  const newFileMatch = /^new file mode (\d+)\n/m.exec(rawPrefix)
  const deletedFileMatch = /^deleted file mode (\d+)\n/m.exec(rawPrefix)
  const fileChange: GitDiff["fileChange"] = syntheticChange ?? (newFileMatch ? "new" : deletedFileMatch ? "deleted" : "normal")
  const fileMode = syntheticMode ?? newFileMatch?.[1] ?? deletedFileMatch?.[1]

  const hunks = headers.map((match, index) => {
    const start = match.index
    const bodyStart = start + match[0].length
    const end = headers[index + 1]?.index ?? text.length
    const { oldLines, newLines } = parseHunkLines(text.slice(bodyStart, end))
    return {
      oldStart: Number(match[1]),
      oldCount: match[2] === undefined ? 1 : Number(match[2]),
      newStart: Number(match[3]),
      newCount: match[4] === undefined ? 1 : Number(match[4]),
      oldLines,
      newLines,
      getPatch: () => Buffer.from(prefix + text.slice(start, end), "latin1")
    }
  })

  return { aPath, bPath, fileChange, fileMode, hunks }
}

export async function applyGitPatch(file: PatchFile, patch: Buffer, reverse = false): Promise<void> {
  await runGit(file.gitPath, file.repository.rootUri.fsPath, ["apply", "--cached", "--unidiff-zero", "--whitespace=nowarn", ...(reverse ? ["--reverse"] : []), "-"], patch)
  void file.repository.status().catch(() => {})
}

export function findGitHunk(hunks: readonly GitHunk[], line: number, original: boolean): GitHunk | undefined {
  return hunks.find((hunk) => {
    const start = original ? hunk.oldStart : hunk.newStart
    const count = original ? hunk.oldCount : hunk.newCount
    return count === 0 ? line === Math.max(1, start) : line >= start && line < start + count
  })
}

export function mapGitLine(hunks: readonly GitHunk[], line: number, reverse: boolean): number {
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

export function mapGitLineRanges(hunks: readonly GitHunk[], ranges: readonly GitLineRange[], reverse: boolean): GitLineRange[] {
  const mapped: GitLineRange[] = []
  for (const range of ranges) {
    let cursor = range.start
    let offset = 0
    for (const hunk of hunks) {
      const fromStart = reverse ? hunk.newStart : hunk.oldStart
      const fromCount = reverse ? hunk.newCount : hunk.oldCount
      const toStart = reverse ? hunk.oldStart : hunk.newStart
      const toCount = reverse ? hunk.oldCount : hunk.newCount

      if (fromCount === 0) {
        if (fromStart >= range.end) break
        if (fromStart >= cursor) {
          mapped.push({ start: Math.max(1, cursor + offset), end: Math.max(1, fromStart + offset) })
          if (toCount > 0) mapped.push({ start: toStart, end: toStart + toCount - 1 })
          cursor = fromStart + 1
        }
        offset += toCount
        continue
      }

      const fromEnd = fromStart + fromCount - 1
      if (fromEnd < cursor) {
        offset += toCount - fromCount
        continue
      }
      if (fromStart > range.end) break

      if (cursor < fromStart) {
        mapped.push({ start: Math.max(1, cursor + offset), end: Math.max(1, fromStart - 1 + offset) })
      }

      const overlapStart = Math.max(cursor, fromStart)
      const overlapEnd = Math.min(range.end, fromEnd)
      if (toCount > 0) {
        if (fromCount === toCount) {
          mapped.push({ start: toStart + (overlapStart - fromStart), end: toStart + (overlapEnd - fromStart) })
        } else {
          mapped.push({ start: toStart, end: toStart + toCount - 1 })
        }
      }
      cursor = overlapEnd + 1
      offset += toCount - fromCount
    }

    if (cursor <= range.end) {
      mapped.push({ start: Math.max(1, cursor + offset), end: Math.max(1, range.end + offset) })
    }
  }
  return mergeLineRanges(mapped)
}

function isLineSelected(ranges: readonly GitLineRange[], line: number): boolean {
  return ranges.some((range) => line >= range.start && line <= range.end)
}

function groupContiguous(indices: readonly number[]): Array<[number, number]> {
  const runs: Array<[number, number]> = []
  for (const index of indices) {
    const previous = runs.at(-1)
    if (previous && index === previous[1] + 1) {
      previous[1] = index
    } else {
      runs.push([index, index])
    }
  }
  return runs
}

function sliceHunk(srcStart: number, srcLines: readonly DiffLine[], dstStart: number, dstLines: readonly DiffLine[], ranges: readonly GitLineRange[], selectingSrc: boolean): PatchEdit[] {
  const srcCount = srcLines.length
  const dstCount = dstLines.length

  // Appending after a final line without a trailing newline pairs that unchanged line with the appended lines.
  if (srcCount === 1 && dstCount > 1 && srcLines[0]!.noNewline && !dstLines[0]!.noNewline && srcLines[0]!.content === dstLines[0]!.content) {
    if (selectingSrc) {
      return isLineSelected(ranges, srcStart) ? [{ srcStart, removed: srcLines, added: dstLines }] : []
    }
    const pickedTail = dstLines.slice(1).filter((_, index) => isLineSelected(ranges, dstStart + 1 + index))
    if (pickedTail.length > 0) {
      return [{ srcStart, removed: srcLines, added: [dstLines[0]!, ...pickedTail] }]
    }
    if (isLineSelected(ranges, dstStart)) {
      return [{ srcStart, removed: srcLines, added: [dstLines[0]!] }]
    }
    return []
  }

  // Reversing an append after a line that originally lacked a trailing newline: keep the newline while
  // any appended line remains, and restore the missing newline only when all appended lines are removed.
  if (dstCount === 1 && srcCount > 1 && dstLines[0]!.noNewline && !srcLines[0]!.noNewline && srcLines[0]!.content === dstLines[0]!.content) {
    if (!selectingSrc) {
      return isLineSelected(ranges, dstStart) ? [{ srcStart, removed: srcLines, added: dstLines }] : []
    }
    const pickedTailIndices: number[] = []
    for (let index = 1; index < srcCount; index++) {
      if (isLineSelected(ranges, srcStart + index)) pickedTailIndices.push(index)
    }
    if (pickedTailIndices.length === 0) return []
    if (pickedTailIndices.length === srcCount - 1) {
      return [{ srcStart, removed: srcLines, added: dstLines }]
    }
    return groupContiguous(pickedTailIndices).map(([runStart, runEnd]) => ({
      srcStart: srcStart + runStart,
      removed: srcLines.slice(runStart, runEnd + 1),
      added: []
    }))
  }

  if (srcCount === 0 && dstCount > 0) {
    if (selectingSrc) {
      return isLineSelected(ranges, Math.max(1, srcStart)) ? [{ srcStart, removed: [], added: dstLines }] : []
    }
    const picked = dstLines.filter((_, index) => isLineSelected(ranges, dstStart + index))
    return picked.length > 0 ? [{ srcStart, removed: [], added: picked }] : []
  }

  if (srcCount > 0 && dstCount === 0) {
    if (!selectingSrc) {
      return isLineSelected(ranges, Math.max(1, dstStart)) ? [{ srcStart, removed: srcLines, added: [] }] : []
    }
    const pickedIndices: number[] = []
    for (let index = 0; index < srcCount; index++) {
      if (isLineSelected(ranges, srcStart + index)) pickedIndices.push(index)
    }
    return groupContiguous(pickedIndices).map(([runStart, runEnd]) => ({
      srcStart: srcStart + runStart,
      removed: srcLines.slice(runStart, runEnd + 1),
      added: []
    }))
  }

  if (srcCount === dstCount) {
    const baseStart = selectingSrc ? srcStart : dstStart
    const pickedIndices: number[] = []
    for (let index = 0; index < srcCount; index++) {
      if (isLineSelected(ranges, baseStart + index)) pickedIndices.push(index)
    }
    return groupContiguous(pickedIndices).map(([runStart, runEnd]) => ({
      srcStart: srcStart + runStart,
      removed: srcLines.slice(runStart, runEnd + 1),
      added: dstLines.slice(runStart, runEnd + 1)
    }))
  }

  if (!selectingSrc) {
    const picked = dstLines.filter((_, index) => isLineSelected(ranges, dstStart + index))
    return picked.length > 0 ? [{ srcStart, removed: srcLines, added: picked }] : []
  }

  const pickedIndices: number[] = []
  for (let index = 0; index < srcCount; index++) {
    if (isLineSelected(ranges, srcStart + index)) pickedIndices.push(index)
  }
  if (pickedIndices.length === 0) return []
  const runs = groupContiguous(pickedIndices)
  return runs.map(([runStart, runEnd], runIndex) => {
    if (runIndex > 0) {
      return { srcStart: srcStart + runStart, removed: srcLines.slice(runStart, runEnd + 1), added: [] }
    }
    const touchesSrcEnd = runs.length === 1 && runEnd === srcCount - 1
    // A trailing "\ No newline at end of file" is only valid when the replacement still reaches EOF.
    const added = dstLines.map((line, index) => (index === dstCount - 1 && line.noNewline && !touchesSrcEnd ? { ...line, noNewline: false } : line))
    return { srcStart: srcStart + runStart, removed: srcLines.slice(runStart, runEnd + 1), added }
  })
}

function formatDiffLine(prefix: "-" | "+", line: DiffLine): string {
  return `${prefix}${line.content}\n${line.noNewline ? "\\ No newline at end of file\n" : ""}`
}

export function buildSelectedPatch(diff: GitDiff, ranges: readonly GitLineRange[], options: { selectingOriginal: boolean; reverse: boolean }): Buffer | undefined {
  if (ranges.length === 0 || diff.hunks.length === 0) return
  const { selectingOriginal, reverse } = options
  const selectingSrc = reverse ? !selectingOriginal : selectingOriginal

  const edits: PatchEdit[] = []
  let totalRemoved = 0
  let totalAdded = 0
  for (const hunk of diff.hunks) {
    const srcStart = reverse ? hunk.newStart : hunk.oldStart
    const srcLines = reverse ? hunk.newLines : hunk.oldLines
    const dstStart = reverse ? hunk.oldStart : hunk.newStart
    const dstLines = reverse ? hunk.oldLines : hunk.newLines
    for (const edit of sliceHunk(srcStart, srcLines, dstStart, dstLines, ranges, selectingSrc)) {
      edits.push(edit)
      totalRemoved += edit.removed.length
      totalAdded += edit.added.length
    }
  }
  if (edits.length === 0) return

  const sourceAbsent = reverse ? diff.fileChange === "deleted" : diff.fileChange === "new"
  const targetAbsent = reverse ? diff.fileChange === "new" : diff.fileChange === "deleted"
  const onlyHunkSrcCount = diff.hunks.length === 1 ? (reverse ? diff.hunks[0]!.newCount : diff.hunks[0]!.oldCount) : -1
  const deletesWholeFile = targetAbsent && totalAdded === 0 && totalRemoved === onlyHunkSrcCount
  const mode = diff.fileMode ?? "100644"

  let header: string
  if (sourceAbsent) {
    header = `diff --git ${diff.aPath} ${diff.bPath}\nnew file mode ${mode}\n--- /dev/null\n+++ ${diff.bPath}\n`
  } else if (deletesWholeFile) {
    header = `diff --git ${diff.aPath} ${diff.bPath}\ndeleted file mode ${mode}\n--- ${diff.aPath}\n+++ /dev/null\n`
  } else {
    header = `diff --git ${diff.aPath} ${diff.bPath}\n--- ${diff.aPath}\n+++ ${diff.bPath}\n`
  }

  let delta = 0
  let body = ""
  for (const edit of edits) {
    const oldCount = edit.removed.length
    const newCount = edit.added.length
    const oldStart = edit.srcStart
    const newStart = oldCount === 0 ? oldStart + delta + 1 : newCount === 0 ? oldStart + delta - 1 : oldStart + delta
    body += `@@ -${oldStart},${oldCount} +${newStart},${newCount} @@\n`
    for (const line of edit.removed) body += formatDiffLine("-", line)
    for (const line of edit.added) body += formatDiffLine("+", line)
    delta += newCount - oldCount
  }

  return Buffer.from(header + body, "latin1")
}
