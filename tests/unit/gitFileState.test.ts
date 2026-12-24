import assert from "node:assert/strict"
import { test } from "node:test"
import type { Uri } from "vscode"
import { Status, type Change, type GitAPI, type Repository } from "../../src/node/gitApi.js"
import { readGitFileState } from "../../src/node/gitFileState.js"

function makeUri(path: string): Uri {
  return { fsPath: path, toString: () => `file://${path}` } as unknown as Uri
}

function makeChange(path: string, status: number, originalPath = path): Change {
  return { uri: makeUri(path), originalUri: makeUri(originalPath), status }
}

function makeRepo(state: Partial<Repository["state"]>): { repo: Repository; getStatusCalls: () => number } {
  let statusCalls = 0
  const repo: Repository = {
    rootUri: makeUri("/repo"),
    state: {
      workingTreeChanges: state.workingTreeChanges ?? [],
      untrackedChanges: state.untrackedChanges ?? [],
      indexChanges: state.indexChanges ?? [],
      mergeChanges: state.mergeChanges ?? []
    },
    status: async () => {
      statusCalls++
    },
    add: async () => {},
    revert: async () => {},
    buffer: async () => Buffer.alloc(0)
  }
  return { repo, getStatusCalls: () => statusCalls }
}

function makeApi(repo: Repository | null, openRepo: Repository | null = null): GitAPI {
  return {
    git: { path: "git" },
    repositories: repo ? [repo] : [],
    getRepository: () => repo,
    openRepository: async () => openRepo,
    toGitUri: (uri) => uri
  }
}

test("readGitFileState refreshes status and resolves staged rename from old path", async () => {
  const renamed = makeChange("/repo/new.txt", Status.INDEX_RENAMED, "/repo/old.txt")
  const working = makeChange("/repo/new.txt", 5)
  const { repo, getStatusCalls } = makeRepo({ indexChanges: [renamed], workingTreeChanges: [working] })

  const state = await readGitFileState(makeApi(repo), makeUri("/repo/old.txt"))
  assert.ok(state)
  assert.equal(getStatusCalls(), 1)
  assert.equal(state.uri.fsPath, "/repo/new.txt")
  assert.equal(state.staged, renamed)
  assert.equal(state.working, working)
  assert.equal(state.conflict, undefined)
})

test("readGitFileState detects untracked files and conflicts on current or original paths", async () => {
  const untracked = makeChange("/repo/untracked.txt", Status.UNTRACKED)
  const conflict = makeChange("/repo/conflict-new.txt", 16, "/repo/conflict-old.txt")
  const { repo } = makeRepo({ untrackedChanges: [untracked], mergeChanges: [conflict] })
  const api = makeApi(null, repo)

  const untrackedState = await readGitFileState(api, makeUri("/repo/untracked.txt"))
  assert.equal(untrackedState?.working, untracked)
  assert.equal(untrackedState?.staged, undefined)

  const conflictFromOld = await readGitFileState(api, makeUri("/repo/conflict-old.txt"))
  assert.equal(conflictFromOld?.conflict, conflict)
})

test("readGitFileState returns undefined when no repository owns the file", async () => {
  assert.equal(await readGitFileState(makeApi(null, null), makeUri("/outside/file.txt")), undefined)
})
