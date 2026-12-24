import assert from "node:assert/strict"
import { test } from "node:test"
import { findGitHunk, mapGitLine, type GitHunk } from "../../src/gitPatch.js"

function makeHunk(oldStart: number, oldCount: number, newStart: number, newCount: number): GitHunk {
  return { oldStart, oldCount, newStart, newCount, getPatch: () => Buffer.alloc(0) }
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
