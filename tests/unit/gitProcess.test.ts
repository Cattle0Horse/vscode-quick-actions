import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { disposeGitProcesses, enqueueGitWrite, findGitRoot, runGit } from "../../src/node/gitProcess.js"

test("enqueueGitWrite serializes writes per repo, continues after rejection, and runs distinct repos concurrently", async () => {
  const events: string[] = []
  let releaseFirst!: () => void
  const firstGate = new Promise<void>((resolve) => {
    releaseFirst = resolve
  })

  const root = process.platform === "win32" ? "C:\\Repo\\One" : "/repo/one"
  const sameRoot = process.platform === "win32" ? "c:\\repo\\one" : "/repo/one"
  const otherRoot = process.platform === "win32" ? "C:\\Repo\\Two" : "/repo/two"

  const first = enqueueGitWrite(root, async () => {
    events.push("one-1-start")
    await firstGate
    events.push("one-1-fail")
    throw new Error("boom")
  })
  const second = enqueueGitWrite(sameRoot, async () => {
    events.push("one-2-run")
    return 42
  })
  const other = enqueueGitWrite(otherRoot, async () => {
    events.push("two-1-run")
    return "ok"
  })

  assert.equal(await other, "ok")
  assert.deepEqual(events, ["one-1-start", "two-1-run"])

  releaseFirst()
  await assert.rejects(first, /boom/)
  assert.equal(await second, 42)
  assert.deepEqual(events, ["one-1-start", "two-1-run", "one-1-fail", "one-2-run"])
})

test("findGitRoot detects .git directory, .git file, and paths outside any repository", async () => {
  const temp = await mkdtemp(join(tmpdir(), "qa-git-root-"))
  try {
    const dirRepo = join(temp, "dir-repo")
    const dirNested = join(dirRepo, "a", "b")
    await mkdir(join(dirRepo, ".git"), { recursive: true })
    await mkdir(dirNested, { recursive: true })
    assert.deepEqual(await findGitRoot(dirNested), { root: dirRepo, hasGitDirectory: true })

    const fileRepo = join(temp, "file-repo")
    const fileNested = join(fileRepo, "sub")
    await mkdir(fileNested, { recursive: true })
    await writeFile(join(fileRepo, ".git"), "gitdir: ../.git/worktrees/file-repo\n")
    assert.deepEqual(await findGitRoot(fileNested), { root: fileRepo, hasGitDirectory: false })

    const outside = join(temp, "outside")
    await mkdir(outside)
    const outsideResult = await findGitRoot(outside)
    assert.notEqual(outsideResult?.root, outside)
    assert.notEqual(outsideResult?.root, temp)
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
})

test("runGit executes git commands in a repository and surfaces stderr on failure", async () => {
  const temp = await mkdtemp(join(tmpdir(), "qa-run-git-"))
  try {
    execFileSync("git", ["init", "--initial-branch=main"], { cwd: temp, windowsHide: true })
    const status = await runGit("git", temp, ["status", "--porcelain"])
    assert.equal(status.toString("utf8").trim(), "")
    await assert.rejects(runGit("git", temp, ["not-a-real-subcommand"]), /is not a git command/i)
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
})

test("disposeGitProcesses terminates active git child processes cleanly", async () => {
  const temp = await mkdtemp(join(tmpdir(), "qa-dispose-git-"))
  try {
    execFileSync("git", ["init", "--initial-branch=main"], { cwd: temp, windowsHide: true })
    const pending = runGit("git", temp, ["status", "--porcelain"])
    disposeGitProcesses()
    await assert.rejects(pending)
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
})
