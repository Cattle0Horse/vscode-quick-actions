import assert from "node:assert/strict"
import { test } from "node:test"
import type { Uri } from "vscode"
import { Status, type Change, type Repository } from "../../src/node/gitApi.js"
import { compareGitFile } from "../../src/node/gitDiff.js"
import type { GitFileState } from "../../src/node/gitFileState.js"

function makeUri(path: string): Uri {
  return { fsPath: path, toString: () => `file://${path}` } as unknown as Uri
}

function makeChange(path: string, status: number, originalPath = path): Change {
  return { uri: makeUri(path), originalUri: makeUri(originalPath), status }
}

function makeState(uri: Uri, working?: Change, staged?: Change): GitFileState {
  return { repository: {} as Repository, uri, working, staged }
}

test("compareGitFile returns undefined when file has no relevant diff", () => {
  const uri = makeUri("/repo/file.txt")
  assert.equal(compareGitFile(makeState(uri), "auto", false), undefined)
  assert.equal(compareGitFile(makeState(uri), "unstaged", false), undefined)
  assert.equal(compareGitFile(makeState(uri), "staged", false), undefined)
  assert.equal(compareGitFile(makeState(uri), "head", false), undefined)
  assert.equal(compareGitFile(makeState(uri, makeChange("/repo/file.txt", 5)), "staged", false), undefined)
  assert.equal(compareGitFile(makeState(uri, undefined, makeChange("/repo/file.txt", 5)), "unstaged", false), undefined)
})

test("compareGitFile handles auto mode priority and dirty buffers", () => {
  const uri = makeUri("/repo/file.txt")
  const working = makeChange("/repo/file.txt", 5)
  const staged = makeChange("/repo/file.txt", 5)

  assert.deepEqual(compareGitFile(makeState(uri, undefined, undefined), "auto", true), {
    mode: "unstaged",
    original: { uri, version: "index" },
    modified: { uri, version: "working" }
  })

  assert.deepEqual(compareGitFile(makeState(uri, working, staged), "auto", false), {
    mode: "unstaged",
    original: { uri, version: "index" },
    modified: { uri, version: "working" }
  })

  assert.deepEqual(compareGitFile(makeState(uri, undefined, staged), "auto", false), {
    mode: "staged",
    original: { uri: staged.originalUri, version: "head" },
    modified: { uri: staged.uri, version: "index" }
  })
})

test("compareGitFile handles untracked and intent-to-add files", () => {
  const uri = makeUri("/repo/new.txt")
  for (const status of [Status.UNTRACKED, Status.INTENT_TO_ADD]) {
    const working = makeChange("/repo/new.txt", status)
    assert.deepEqual(compareGitFile(makeState(uri, working), "unstaged", false), {
      mode: "unstaged",
      original: { uri, version: "empty" },
      modified: { uri, version: "working" }
    })
    assert.deepEqual(compareGitFile(makeState(uri, working), "head", false), {
      mode: "head",
      original: { uri, version: "empty" },
      modified: { uri, version: "working" }
    })
  }
})

test("compareGitFile handles worktree deletion clean and dirty", () => {
  const uri = makeUri("/repo/deleted.txt")
  const deleted = makeChange("/repo/deleted.txt", Status.DELETED)

  assert.deepEqual(compareGitFile(makeState(uri, deleted), "unstaged", false), {
    mode: "unstaged",
    original: { uri, version: "index" },
    modified: { uri, version: "empty" }
  })
  assert.deepEqual(compareGitFile(makeState(uri, deleted), "unstaged", true), {
    mode: "unstaged",
    original: { uri, version: "index" },
    modified: { uri, version: "working" }
  })
  assert.deepEqual(compareGitFile(makeState(uri, deleted), "head", false), {
    mode: "head",
    original: { uri, version: "head" },
    modified: { uri, version: "empty" }
  })
  assert.deepEqual(compareGitFile(makeState(uri, deleted), "head", true), {
    mode: "head",
    original: { uri, version: "head" },
    modified: { uri, version: "working" }
  })
})

test("compareGitFile handles INDEX_ADDED, INDEX_DELETED, and INDEX_RENAMED", () => {
  const uri = makeUri("/repo/new.txt")
  const added = makeChange("/repo/new.txt", Status.INDEX_ADDED)
  assert.deepEqual(compareGitFile(makeState(uri, undefined, added), "staged", false), {
    mode: "staged",
    original: { uri, version: "empty" },
    modified: { uri: added.uri, version: "index" }
  })
  assert.deepEqual(compareGitFile(makeState(uri, undefined, added), "head", false), {
    mode: "head",
    original: { uri, version: "empty" },
    modified: { uri, version: "working" }
  })

  const deleted = makeChange("/repo/old.txt", Status.INDEX_DELETED)
  assert.deepEqual(compareGitFile(makeState(deleted.uri, undefined, deleted), "staged", false), {
    mode: "staged",
    original: { uri: deleted.originalUri, version: "head" },
    modified: { uri: deleted.uri, version: "empty" }
  })
  assert.deepEqual(compareGitFile(makeState(deleted.uri, undefined, deleted), "head", false), {
    mode: "head",
    original: { uri: deleted.originalUri, version: "head" },
    modified: { uri: deleted.uri, version: "empty" }
  })
  assert.deepEqual(compareGitFile(makeState(deleted.uri, makeChange("/repo/old.txt", Status.UNTRACKED), deleted), "head", false), {
    mode: "head",
    original: { uri: deleted.originalUri, version: "head" },
    modified: { uri: deleted.uri, version: "working" }
  })

  const renamed = makeChange("/repo/after.txt", Status.INDEX_RENAMED, "/repo/before.txt")
  assert.deepEqual(compareGitFile(makeState(renamed.uri, undefined, renamed), "staged", false), {
    mode: "staged",
    original: { uri: renamed.originalUri, version: "head" },
    modified: { uri: renamed.uri, version: "index" }
  })
  assert.deepEqual(compareGitFile(makeState(renamed.uri, undefined, renamed), "head", false), {
    mode: "head",
    original: { uri: renamed.originalUri, version: "head" },
    modified: { uri: renamed.uri, version: "working" }
  })
})
