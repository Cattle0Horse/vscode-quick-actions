import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdtemp, rm, unlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import type { Uri } from "vscode"
import { Status, type Repository } from "../../src/node/gitApi.js"
import { applyGitPatch, buildSelectedPatch, findGitHunk, getGitDiff, mapGitLine, mapGitLineRanges, resolveSelectedLineRanges, type GitHunk } from "../../src/node/gitPatch.js"

function makeHunk(oldStart: number, oldCount: number, newStart: number, newCount: number): GitHunk {
  return { oldStart, oldCount, newStart, newCount, oldLines: [], newLines: [], getPatch: () => Buffer.alloc(0) }
}

function makeUri(path: string): Uri {
  return { fsPath: path, toString: () => `file://${path}` } as unknown as Uri
}

function makeGitRepo(root: string): { git: (...args: string[]) => Buffer; repository: Repository } {
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "core.hooksPath=", "-c", "commit.gpgsign=false", ...args], {
      cwd: root,
      windowsHide: true
    })
  const repository: Repository = {
    rootUri: makeUri(root),
    state: { workingTreeChanges: [], untrackedChanges: [], indexChanges: [], mergeChanges: [] },
    status: async () => {},
    add: async () => {},
    revert: async () => {},
    buffer: async (ref, path) => {
      const rel = path.slice(root.length + 1).replaceAll("\\", "/")
      return git("show", `${ref}:${rel}`)
    }
  }
  return { git, repository }
}

async function withTempRepo(run: (root: string, git: (...args: string[]) => Buffer, repository: Repository) => Promise<void>): Promise<void> {
  const temp = await mkdtemp(join(tmpdir(), "qa-patch-"))
  try {
    const { git, repository } = makeGitRepo(temp)
    git("init", "--initial-branch=main")
    git("config", "user.name", "Sample")
    git("config", "user.email", "sample@example.invalid")
    git("config", "core.autocrlf", "false")
    await run(temp, git, repository)
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
}

test("findGitHunk matches range boundaries and zero-count insertions or deletions", () => {
  const hunks = [makeHunk(0, 0, 1, 2), makeHunk(5, 3, 7, 1), makeHunk(12, 2, 12, 0)]

  // Zero-count old side anchored at line 0 clamps to line 1.
  assert.equal(findGitHunk(hunks, 1, true), hunks[0])
  assert.equal(findGitHunk(hunks, 0, true), undefined)
  assert.equal(findGitHunk(hunks, 1, false), hunks[0])
  assert.equal(findGitHunk(hunks, 2, false), hunks[0])
  assert.equal(findGitHunk(hunks, 3, false), undefined)

  // Non-empty range [5, 8) on original side and [7, 8) on new side.
  assert.equal(findGitHunk(hunks, 4, true), undefined)
  assert.equal(findGitHunk(hunks, 5, true), hunks[1])
  assert.equal(findGitHunk(hunks, 7, true), hunks[1])
  assert.equal(findGitHunk(hunks, 8, true), undefined)
  assert.equal(findGitHunk(hunks, 7, false), hunks[1])

  // Zero-count deletion matches the anchor line on new side.
  assert.equal(findGitHunk(hunks, 12, true), hunks[2])
  assert.equal(findGitHunk(hunks, 13, true), hunks[2])
  assert.equal(findGitHunk(hunks, 12, false), hunks[2])
  assert.equal(findGitHunk(hunks, 13, false), undefined)
})

test("mapGitLine maps forward and reverse across insertions, deletions, and shrunk hunks", () => {
  const hunks = [makeHunk(3, 0, 4, 2), makeHunk(10, 4, 13, 1), makeHunk(20, 2, 20, 0)]

  assert.equal(mapGitLine(hunks, 2, false), 2)
  assert.equal(mapGitLine(hunks, 3, false), 3)
  assert.equal(mapGitLine(hunks, 5, false), 7)
  assert.equal(mapGitLine(hunks, 7, true), 5)
  assert.equal(mapGitLine(hunks, 10, false), 13)
  assert.equal(mapGitLine(hunks, 13, false), 13)
  assert.equal(mapGitLine(hunks, 13, true), 10)
  assert.equal(mapGitLine(hunks, 15, false), 14)
  assert.equal(mapGitLine(hunks, 14, true), 15)
  assert.equal(mapGitLine(hunks, 25, false), 22)
  assert.equal(mapGitLine(hunks, 22, true), 25)
  assert.equal(mapGitLine([makeHunk(1, 5, 1, 0)], 2, false), 1)
  assert.equal(mapGitLine([makeHunk(1, 0, 1, 5)], 0, true), 1)
})

test("resolveSelectedLineRanges normalizes non-empty selections, excludes col-0 end lines, and merges adjacent ranges", () => {
  assert.equal(resolveSelectedLineRanges([]), undefined)
  assert.equal(resolveSelectedLineRanges([{ start: { line: 4 }, end: { line: 4, character: 0 }, isEmpty: true }]), undefined)

  // Single-line partial selection produces a 1-indexed single-line range.
  assert.deepEqual(resolveSelectedLineRanges([{ start: { line: 4 }, end: { line: 4, character: 3 }, isEmpty: false }]), [{ start: 5, end: 5 }])

  // Multi-line selection ending at column 0 stops before the trailing line.
  assert.deepEqual(resolveSelectedLineRanges([{ start: { line: 2 }, end: { line: 5, character: 0 }, isEmpty: false }]), [{ start: 3, end: 5 }])
  assert.deepEqual(resolveSelectedLineRanges([{ start: { line: 2 }, end: { line: 5, character: 2 }, isEmpty: false }]), [{ start: 3, end: 6 }])

  // Multi-cursor selections ignore empty cursors, sort, and merge adjacent or overlapping intervals.
  assert.deepEqual(
    resolveSelectedLineRanges([
      { start: { line: 9 }, end: { line: 10, character: 1 }, isEmpty: false },
      { start: { line: 1 }, end: { line: 1, character: 0 }, isEmpty: true },
      { start: { line: 4 }, end: { line: 5, character: 0 }, isEmpty: false },
      { start: { line: 5 }, end: { line: 6, character: 3 }, isEmpty: false }
    ]),
    [
      { start: 5, end: 7 },
      { start: 10, end: 11 }
    ]
  )
})

test("mapGitLineRanges maps across insertions, deletions, equal replacements, and unequal replacements", () => {
  const hunks = [makeHunk(2, 0, 3, 2), makeHunk(6, 2, 8, 0), makeHunk(10, 3, 10, 3), makeHunk(15, 2, 15, 4)]

  // Ending on an insertion anchor does not pull in inserted lines, while spanning across includes them.
  assert.deepEqual(mapGitLineRanges(hunks, [{ start: 2, end: 2 }], false), [{ start: 2, end: 2 }])
  assert.deepEqual(mapGitLineRanges(hunks, [{ start: 2, end: 3 }], false), [{ start: 2, end: 5 }])

  // Lines completely removed in target map to empty rather than leaking onto a neighboring line.
  assert.deepEqual(mapGitLineRanges(hunks, [{ start: 6, end: 7 }], false), [])
  assert.deepEqual(mapGitLineRanges(hunks, [{ start: 5, end: 8 }], false), [{ start: 7, end: 8 }])

  // Equal replacement maps 1-to-1; unequal replacement expands to full target hunk.
  assert.deepEqual(mapGitLineRanges(hunks, [{ start: 11, end: 11 }], false), [{ start: 11, end: 11 }])
  assert.deepEqual(mapGitLineRanges(hunks, [{ start: 15, end: 15 }], false), [{ start: 15, end: 18 }])

  // Reverse mapping shifts back past insertions and deletions.
  assert.deepEqual(mapGitLineRanges([makeHunk(0, 0, 1, 2)], [{ start: 3, end: 5 }], true), [{ start: 1, end: 3 }])
})

test("getGitDiff and applyGitPatch stage one hunk with raw bytes, CRLF, and missing final newline preserved", async () => {
  await withTempRepo(async (temp, git, repository) => {
    const file = join(temp, "bytes.txt")
    const legacyByte = Buffer.from([0x80, 0xff])
    const base = Buffer.concat([Buffer.from("line1\r\nline2\r\n"), legacyByte, Buffer.from("\r\nline4\r\nline5")])
    await writeFile(file, base)
    git("add", "bytes.txt")
    git("commit", "-m", "base")

    const modified = Buffer.concat([Buffer.from("line1-changed\r\nline2\r\n"), legacyByte, Buffer.from("\r\nline4\r\nline5-changed")])
    await writeFile(file, modified)

    const context = { repository, uri: makeUri(file), gitPath: "git" }
    const diff = await getGitDiff(context, false)
    assert.equal(diff.hunks.length, 2)

    await applyGitPatch(context, diff.hunks[0]!.getPatch(), false)
    const staged = git("show", ":bytes.txt")
    const expectedStaged = Buffer.concat([Buffer.from("line1-changed\r\nline2\r\n"), legacyByte, Buffer.from("\r\nline4\r\nline5")])
    assert.ok(staged.equals(expectedStaged))
  })
})

test("getGitDiff and applyGitPatch unstage one content hunk or selected line on a staged rename without reverting the rename", async () => {
  await withTempRepo(async (temp, git, repository) => {
    const oldFile = join(temp, "before.txt")
    const newFile = join(temp, "中文 after.txt")
    const baseLines = Array.from({ length: 12 }, (_, index) => `rename-line-${index + 1}`).join("\n") + "\n"
    await writeFile(oldFile, baseLines)
    git("add", "before.txt")
    git("commit", "-m", "base")

    git("mv", "before.txt", "中文 after.txt")
    const changed = Array.from({ length: 12 }, (_, index) => {
      const line = index + 1
      return line === 1 || line === 2 || line === 3 || line === 12 ? `rename-line-${line}-edit` : `rename-line-${line}`
    })
    await writeFile(newFile, changed.join("\n") + "\n")
    git("add", "中文 after.txt")

    const context = {
      repository,
      uri: makeUri(newFile),
      staged: { uri: makeUri(newFile), originalUri: makeUri(oldFile), status: Status.INDEX_RENAMED },
      gitPath: "git"
    }
    const stagedDiff = await getGitDiff(context, true)
    assert.equal(stagedDiff.hunks.length, 2)

    // Partial unstage of a single line inside the first equal-length replacement hunk keeps the rename and sibling lines staged.
    const partial = buildSelectedPatch(stagedDiff, [{ start: 2, end: 2 }], { selectingOriginal: false, reverse: true })
    assert.ok(partial)
    await applyGitPatch(context, partial)
    const status = git("status", "--porcelain", "-z").toString("utf8")
    assert.ok(status.includes("R"), `rename should stay staged, got: ${status}`)
    const expected = [...changed]
    expected[1] = "rename-line-2"
    assert.equal(git("show", ":中文 after.txt").toString("utf8"), expected.join("\n") + "\n")

    // Whole-hunk reverse unstage of the second hunk also preserves the rename.
    const refreshedDiff = await getGitDiff(context, true)
    await applyGitPatch(context, refreshedDiff.hunks.at(-1)!.getPatch(), true)
    const statusAfterHunk = git("status", "--porcelain", "-z").toString("utf8")
    assert.ok(statusAfterHunk.includes("R"), `rename should still stay staged, got: ${statusAfterHunk}`)
    expected[11] = "rename-line-12"
    assert.equal(git("show", ":中文 after.txt").toString("utf8"), expected.join("\n") + "\n")
  })
})

test("buildSelectedPatch stages and unstages selected subsets across pure insertions, deletions, equal and unequal replacements, and multi-hunk spans", async () => {
  await withTempRepo(async (temp, git, repository) => {
    const file = join(temp, "sample.txt")
    const context = { repository, uri: makeUri(file), gitPath: "git" }

    // 1. Pure insertion: non-contiguous multi-cursor stage and unstage with raw bytes and CRLF preserved.
    const legacy = Buffer.from([0x80, 0xff])
    const baseInsert = Buffer.concat([Buffer.from("top\r\n"), legacy, Buffer.from("\r\nbottom\r\n")])
    await writeFile(file, baseInsert)
    git("add", "sample.txt")
    git("commit", "-m", "base")

    const workingInsert = Buffer.concat([Buffer.from("top\r\nadd1\r\nadd2\r\nadd3\r\nadd4\r\n"), legacy, Buffer.from("\r\nbottom\r\n")])
    await writeFile(file, workingInsert)
    const insertDiff = await getGitDiff(context, false)
    const stageInsert = buildSelectedPatch(
      insertDiff,
      [
        { start: 2, end: 2 },
        { start: 4, end: 4 }
      ],
      { selectingOriginal: false, reverse: false }
    )
    assert.ok(stageInsert)
    await applyGitPatch(context, stageInsert)
    assert.ok(git("show", ":sample.txt").equals(Buffer.concat([Buffer.from("top\r\nadd1\r\nadd3\r\n"), legacy, Buffer.from("\r\nbottom\r\n")])))

    const stagedInsertDiff = await getGitDiff(context, true)
    const unstageInsert = buildSelectedPatch(stagedInsertDiff, [{ start: 3, end: 3 }], { selectingOriginal: false, reverse: true })
    assert.ok(unstageInsert)
    await applyGitPatch(context, unstageInsert)
    assert.ok(git("show", ":sample.txt").equals(Buffer.concat([Buffer.from("top\r\nadd1\r\n"), legacy, Buffer.from("\r\nbottom\r\n")])))

    // 2. Pure deletion: stage subset from original side, then unstage subset from HEAD side.
    await writeFile(file, "k1\nd1\nd2\nd3\nk2\n")
    git("add", "sample.txt")
    git("commit", "-m", "del-base")
    await writeFile(file, "k1\nk2\n")
    const delWorking = await getGitDiff(context, false)
    const stageOneDel = buildSelectedPatch(delWorking, [{ start: 3, end: 3 }], { selectingOriginal: true, reverse: false })
    assert.ok(stageOneDel)
    await applyGitPatch(context, stageOneDel)
    assert.equal(git("show", ":sample.txt").toString("utf8"), "k1\nd1\nd3\nk2\n")

    git("add", "sample.txt")
    const delStaged = await getGitDiff(context, true)
    const restoreOneDel = buildSelectedPatch(delStaged, [{ start: 2, end: 2 }], { selectingOriginal: true, reverse: true })
    assert.ok(restoreOneDel)
    await applyGitPatch(context, restoreOneDel)
    assert.equal(git("show", ":sample.txt").toString("utf8"), "k1\nd1\nk2\n")

    // 3. Equal-length replacement: non-contiguous lines map 1-to-1.
    await writeFile(file, "h\na1\na2\na3\nt\n")
    git("add", "sample.txt")
    git("commit", "-m", "eq-base")
    await writeFile(file, "h\nb1\nb2\nb3\nt\n")
    const eqDiff = await getGitDiff(context, false)
    const eqPatch = buildSelectedPatch(
      eqDiff,
      [
        { start: 2, end: 2 },
        { start: 4, end: 4 }
      ],
      { selectingOriginal: false, reverse: false }
    )
    assert.ok(eqPatch)
    await applyGitPatch(context, eqPatch)
    assert.equal(git("show", ":sample.txt").toString("utf8"), "h\nb1\na2\nb3\nt\n")

    // 4. Unequal-length replacement: stage subset on working side, then multi-cursor unstage on index side without duplicating HEAD lines.
    await writeFile(file, "h\no1\no2\nt\n")
    git("add", "sample.txt")
    git("commit", "-m", "uneq-base")
    await writeFile(file, "h\nn1\nn2\nn3\nn4\nt\n")
    const uneqWorking = await getGitDiff(context, false)
    const uneqStage = buildSelectedPatch(uneqWorking, [{ start: 2, end: 2 }], { selectingOriginal: false, reverse: false })
    assert.ok(uneqStage)
    await applyGitPatch(context, uneqStage)
    assert.equal(git("show", ":sample.txt").toString("utf8"), "h\nn1\nt\n")

    git("add", "sample.txt")
    const uneqStaged = await getGitDiff(context, true)
    const uneqUnstage = buildSelectedPatch(
      uneqStaged,
      [
        { start: 2, end: 2 },
        { start: 4, end: 4 }
      ],
      { selectingOriginal: false, reverse: true }
    )
    assert.ok(uneqUnstage)
    await applyGitPatch(context, uneqUnstage)
    assert.equal(git("show", ":sample.txt").toString("utf8"), "h\no1\no2\nn2\nn4\nt\n")

    // 5. Multi-hunk selection stages only hunks inside the span and keeps delta offsets aligned.
    await writeFile(file, "1\n2\n3\n4\n5\n6\n7\n8\n")
    git("add", "sample.txt")
    git("commit", "-m", "multi-base")
    await writeFile(file, "1-a\n1-b\n2\n3\n4-a\n5\n6\n7-a\n8\n")
    const multiDiff = await getGitDiff(context, false)
    const multiPatch = buildSelectedPatch(multiDiff, [{ start: 1, end: 6 }], { selectingOriginal: false, reverse: false })
    assert.ok(multiPatch)
    await applyGitPatch(context, multiPatch)
    assert.equal(git("show", ":sample.txt").toString("utf8"), "1-a\n1-b\n2\n3\n4-a\n5\n6\n7\n8\n")
  })
})

test("buildSelectedPatch preserves EOF missing-newline invariants across appends and partial unequal replacements", async () => {
  await withTempRepo(async (temp, git, repository) => {
    const file = join(temp, "eof.txt")
    const context = { repository, uri: makeUri(file), gitPath: "git" }

    // Appending lines after a file without a trailing newline must keep the unchanged final line intact.
    await writeFile(file, "a\nb")
    git("add", "eof.txt")
    git("commit", "-m", "no-nl")

    await writeFile(file, "a\nb\nc\nd")
    const appendDiff = await getGitDiff(context, false)
    const stageOnlyC = buildSelectedPatch(appendDiff, [{ start: 3, end: 3 }], { selectingOriginal: false, reverse: false })
    assert.ok(stageOnlyC)
    await applyGitPatch(context, stageOnlyC)
    assert.equal(git("show", ":eof.txt").toString("utf8"), "a\nb\nc\n")

    // Stage remaining line d, then unstage c only, then unstage d to restore missing final newline on b.
    git("add", "eof.txt")
    const stagedAppend = await getGitDiff(context, true)
    const unstageOnlyC = buildSelectedPatch(stagedAppend, [{ start: 3, end: 3 }], { selectingOriginal: false, reverse: true })
    assert.ok(unstageOnlyC)
    await applyGitPatch(context, unstageOnlyC)
    assert.equal(git("show", ":eof.txt").toString("utf8"), "a\nb\nd")

    const stagedRemainingD = await getGitDiff(context, true)
    const unstageD = buildSelectedPatch(stagedRemainingD, [{ start: 3, end: 3 }], { selectingOriginal: false, reverse: true })
    assert.ok(unstageD)
    await applyGitPatch(context, unstageD)
    assert.equal(git("show", ":eof.txt").toString("utf8"), "a\nb")

    // Unequal replacement where HEAD lacks trailing newline: unstaging only a non-final line must not emit invalid middle-of-file no-newline marker.
    await writeFile(file, "a\nx")
    git("add", "eof.txt")
    git("commit", "-m", "short-no-nl")
    await writeFile(file, "a\nb\nc")
    git("add", "eof.txt")
    const stagedShrink = await getGitDiff(context, true)
    const unstageMiddle = buildSelectedPatch(stagedShrink, [{ start: 2, end: 2 }], { selectingOriginal: false, reverse: true })
    assert.ok(unstageMiddle)
    await applyGitPatch(context, unstageMiddle)
    assert.equal(git("show", ":eof.txt").toString("utf8"), "a\nx\nc")
  })
})

test("buildSelectedPatch handles partial staging and unstaging of untracked, intent-to-add, added, and deleted files", async () => {
  await withTempRepo(async (temp, git, repository) => {
    // 1. Untracked file with Unicode + space name: stage subset -> unstage subset -> unstage remaining (untracks file).
    const untracked = join(temp, "未跟踪 file.txt")
    await writeFile(untracked, "u1\nu2\nu3\nu4\n")
    const untrackedCtx = {
      repository,
      uri: makeUri(untracked),
      working: { uri: makeUri(untracked), originalUri: makeUri(untracked), status: Status.UNTRACKED },
      gitPath: "git"
    }
    const untrackedDiff = await getGitDiff(untrackedCtx, false)
    const stagePartialUntracked = buildSelectedPatch(untrackedDiff, [{ start: 2, end: 3 }], { selectingOriginal: false, reverse: false })
    assert.ok(stagePartialUntracked)
    await applyGitPatch(untrackedCtx, stagePartialUntracked)
    assert.equal(git("show", ":未跟踪 file.txt").toString("utf8"), "u2\nu3\n")

    const addedCtx = { repository, uri: makeUri(untracked), gitPath: "git" }
    const addedStagedDiff = await getGitDiff(addedCtx, true)
    const unstageOneAdded = buildSelectedPatch(addedStagedDiff, [{ start: 1, end: 1 }], { selectingOriginal: false, reverse: true })
    assert.ok(unstageOneAdded)
    await applyGitPatch(addedCtx, unstageOneAdded)
    assert.equal(git("show", ":未跟踪 file.txt").toString("utf8"), "u3\n")

    const addedLastDiff = await getGitDiff(addedCtx, true)
    const unstageLastAdded = buildSelectedPatch(addedLastDiff, [{ start: 1, end: 1 }], { selectingOriginal: false, reverse: true })
    assert.ok(unstageLastAdded)
    await applyGitPatch(addedCtx, unstageLastAdded)
    assert.equal(git("ls-files", "--", "未跟踪 file.txt").toString("utf8"), "")

    // 2. INTENT_TO_ADD file: partial selection stages only selected lines.
    const ita = join(temp, "ita.txt")
    await writeFile(ita, "i1\ni2\ni3\n")
    git("add", "-N", "ita.txt")
    const itaCtx = {
      repository,
      uri: makeUri(ita),
      working: { uri: makeUri(ita), originalUri: makeUri(ita), status: Status.INTENT_TO_ADD },
      gitPath: "git"
    }
    const itaDiff = await getGitDiff(itaCtx, false)
    const itaPatch = buildSelectedPatch(itaDiff, [{ start: 2, end: 2 }], { selectingOriginal: false, reverse: false })
    assert.ok(itaPatch)
    await applyGitPatch(itaCtx, itaPatch)
    assert.equal(git("show", ":ita.txt").toString("utf8"), "i2\n")

    // 3. Working tree deletion: partial stage from index side removes only selected lines, keeping file in index.
    const delFile = join(temp, "deleted.txt")
    await writeFile(delFile, "d1\nd2\nd3\n")
    git("add", "deleted.txt")
    git("commit", "-m", "del-file")
    await unlink(delFile)
    const delCtx = { repository, uri: makeUri(delFile), gitPath: "git" }
    const delWorkingDiff = await getGitDiff(delCtx, false)
    const partialStageDel = buildSelectedPatch(delWorkingDiff, [{ start: 2, end: 2 }], { selectingOriginal: true, reverse: false })
    assert.ok(partialStageDel)
    await applyGitPatch(delCtx, partialStageDel)
    assert.equal(git("show", ":deleted.txt").toString("utf8"), "d1\nd3\n")

    // 4. Staged deletion (INDEX_DELETED): partial unstage from HEAD side restores only selected lines into index.
    git("rm", "-f", "deleted.txt")
    const delStagedDiff = await getGitDiff(delCtx, true)
    const partialRestoreDel = buildSelectedPatch(delStagedDiff, [{ start: 2, end: 2 }], { selectingOriginal: true, reverse: true })
    assert.ok(partialRestoreDel)
    await applyGitPatch(delCtx, partialRestoreDel)
    assert.equal(git("show", ":deleted.txt").toString("utf8"), "d2\n")
  })
})
