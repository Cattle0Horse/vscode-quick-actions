import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import type { Uri } from "vscode"
import { Status, type Repository } from "../../src/node/gitApi.js"
import { applyGitHunk, findGitHunk, getGitHunks, mapGitLine, type GitHunk } from "../../src/node/gitPatch.js"

function makeHunk(oldStart: number, oldCount: number, newStart: number, newCount: number): GitHunk {
  return { oldStart, oldCount, newStart, newCount, getPatch: () => Buffer.alloc(0) }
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

  // Before first hunk stays unchanged.
  assert.equal(mapGitLine(hunks, 2, false), 2)
  assert.equal(mapGitLine(hunks, 3, false), 3)

  // After insertion (+2) and before second hunk.
  assert.equal(mapGitLine(hunks, 5, false), 7)
  assert.equal(mapGitLine(hunks, 7, true), 5)

  // Inside shrunk hunk clamps to the last line of the target side.
  assert.equal(mapGitLine(hunks, 10, false), 13)
  assert.equal(mapGitLine(hunks, 13, false), 13)

  // Reverse map from modified line inside single-line replacement maps to start of old hunk.
  assert.equal(mapGitLine(hunks, 13, true), 10)

  // After hunk 2 (net offset +2 - 3 = -1).
  assert.equal(mapGitLine(hunks, 15, false), 14)
  assert.equal(mapGitLine(hunks, 14, true), 15)

  // After deletion hunk 3 (net offset -3).
  assert.equal(mapGitLine(hunks, 25, false), 22)
  assert.equal(mapGitLine(hunks, 22, true), 25)

  // Floor at line 1.
  assert.equal(mapGitLine([makeHunk(1, 5, 1, 0)], 2, false), 1)
  assert.equal(mapGitLine([makeHunk(1, 0, 1, 5)], 0, true), 1)
})

test("getGitHunks and applyGitHunk stage one hunk with raw bytes, CRLF, and missing final newline preserved", async () => {
  const temp = await mkdtemp(join(tmpdir(), "qa-patch-bytes-"))
  try {
    const { git, repository } = makeGitRepo(temp)
    git("init", "--initial-branch=main")
    git("config", "user.name", "Sample")
    git("config", "user.email", "sample@example.invalid")
    git("config", "core.autocrlf", "false")

    const file = join(temp, "bytes.txt")
    const legacyByte = Buffer.from([0x80, 0xff])
    const base = Buffer.concat([Buffer.from("line1\r\nline2\r\n"), legacyByte, Buffer.from("\r\nline4\r\nline5")])
    await writeFile(file, base)
    git("add", "bytes.txt")
    git("commit", "-m", "base")

    const modified = Buffer.concat([Buffer.from("line1-changed\r\nline2\r\n"), legacyByte, Buffer.from("\r\nline4\r\nline5-changed")])
    await writeFile(file, modified)

    const context = { repository, uri: makeUri(file), gitPath: "git" }
    const hunks = await getGitHunks(context, false)
    assert.equal(hunks.length, 2)

    await applyGitHunk(context, hunks[0]!, false)
    const staged = git("show", ":bytes.txt")
    const expectedStaged = Buffer.concat([Buffer.from("line1-changed\r\nline2\r\n"), legacyByte, Buffer.from("\r\nline4\r\nline5")])
    assert.ok(staged.equals(expectedStaged))
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
})

test("getGitHunks and applyGitHunk unstage one content hunk on a staged rename without reverting the rename", async () => {
  const temp = await mkdtemp(join(tmpdir(), "qa-patch-rename-"))
  try {
    const { git, repository } = makeGitRepo(temp)
    git("init", "--initial-branch=main")
    git("config", "user.name", "Sample")
    git("config", "user.email", "sample@example.invalid")
    git("config", "core.autocrlf", "false")

    const oldFile = join(temp, "before.txt")
    const newFile = join(temp, "中文 after.txt")
    const baseLines = ["a1", "a2", "a3", "a4", "a5", "a6", "a7", "a8"].join("\n") + "\n"
    await writeFile(oldFile, baseLines)
    git("add", "before.txt")
    git("commit", "-m", "base")

    git("mv", "before.txt", "中文 after.txt")
    const changedLines = ["a1-edit", "a2", "a3", "a4", "a5", "a6", "a7", "a8-edit"].join("\n") + "\n"
    await writeFile(newFile, changedLines)
    git("add", "中文 after.txt")

    const context = {
      repository,
      uri: makeUri(newFile),
      staged: { uri: makeUri(newFile), originalUri: makeUri(oldFile), status: Status.INDEX_RENAMED },
      gitPath: "git"
    }
    const stagedHunks = await getGitHunks(context, true)
    assert.equal(stagedHunks.length, 2)

    await applyGitHunk(context, stagedHunks[0]!, true)
    const status = git("status", "--porcelain", "-z").toString("utf8")
    assert.ok(status.includes("R"), `rename should stay staged, got: ${status}`)
    const indexAfter = git("show", ":中文 after.txt").toString("utf8")
    assert.equal(indexAfter, ["a1", "a2", "a3", "a4", "a5", "a6", "a7", "a8-edit"].join("\n") + "\n")
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
})
