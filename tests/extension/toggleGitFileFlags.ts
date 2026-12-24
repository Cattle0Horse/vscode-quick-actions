import assert from "node:assert/strict"
import { execFileSync, spawnSync } from "node:child_process"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import * as vscode from "vscode"
import type { GitAPI } from "../../src/node/gitApi.js"

export async function testToggleGitFileFlags(root: string, api: GitAPI, cases: string[]): Promise<void> {
  const executable = api.git.path
  const outer = join(root, "file-flags")
  const repo = join(outer, "nested")
  await mkdir(join(repo, "sub"), { recursive: true })
  const git = (cwd: string, ...args: string[]) =>
    execFileSync(executable, ["--literal-pathspecs", "-c", "core.hooksPath=", "-c", "commit.gpgsign=false", ...args], {
      cwd,
      encoding: "utf8",
      windowsHide: true
    })
  const isIgnored = (cwd: string, path: string) => {
    const result = spawnSync(executable, ["-c", "core.excludesFile=", "check-ignore", "--no-index", "--quiet", "--", path], { cwd, windowsHide: true })
    assert.ok(result.status === 0 || result.status === 1, String(result.stderr))
    return result.status === 0
  }
  const toggleIgnore = () => vscode.commands.executeCommand("quickActions.toggleGitIgnore")
  const toggleExclude = () => vscode.commands.executeCommand("quickActions.toggleGitExclude")
  const toggleSkip = () => vscode.commands.executeCommand("quickActions.toggleGitSkipWorktree")
  const show = (directory: string, path: string) => vscode.window.showTextDocument(vscode.Uri.file(join(directory, path)), { preview: false })

  git(outer, "init", "--initial-branch=main")
  git(repo, "init", "--initial-branch=main")
  git(repo, "config", "user.name", "Sample Developer")
  git(repo, "config", "user.email", "sample@example.invalid")
  git(repo, "config", "core.autocrlf", "false")
  git(repo, "config", "core.sparseCheckout", "false")
  await writeFile(join(outer, ".gitignore"), "# outer\n")
  const ignore = join(repo, ".gitignore")
  const exclude = join(repo, ".git", "info", "exclude")
  const ignored = "sub/样本 [x].txt"
  const similarlyNamed = "sub/样本 x.txt"
  await writeFile(join(repo, ignored), "local\n")
  await writeFile(join(repo, similarlyNamed), "unrelated\n")
  try {
    await show(repo, ignored)
    await toggleIgnore()
    assert.equal(isIgnored(repo, ignored), true)
    assert.equal(isIgnored(repo, similarlyNamed), false)
    assert.equal(await readFile(join(outer, ".gitignore"), "utf8"), "# outer\n")
    await toggleIgnore()
    assert.equal(isIgnored(repo, ignored), false)
    cases.push("toggle-gitignore-uses-nearest-repository-and-escapes-literal-path")

    const original = Buffer.from("\ufeff# comment\r\n*.bak\r\n")
    await writeFile(exclude, original)
    await toggleExclude()
    assert.equal(isIgnored(repo, ignored), true)
    await toggleExclude()
    assert.equal(isIgnored(repo, ignored), false)
    assert.deepEqual(await readFile(exclude), original)
    await writeFile(exclude, "# comment\r\nsub/样本 \\[x].txt   \r\n*.bak\r\n")
    assert.equal(isIgnored(repo, ignored), true)
    await toggleExclude()
    assert.deepEqual(await readFile(exclude), Buffer.from("# comment\r\n*.bak\r\n"))
    assert.equal(isIgnored(repo, ignored), false)
    assert.equal(isIgnored(repo, "another.bak"), true)
    cases.push("toggle-git-exclude-preserves-bom-crlf-and-other-rules")

    const tracked = "sub/tracked [x].txt"
    await writeFile(join(repo, tracked), "original\n")
    git(repo, "add", "--", tracked)
    git(repo, "commit", "-m", "fixture")
    await writeFile(join(repo, tracked), "staged\n")
    git(repo, "add", "--", tracked)
    await writeFile(join(repo, tracked), "working\n")
    const staged = git(repo, "ls-files", "--stage")
    assert.ok(await api.openRepository(vscode.Uri.file(repo)))
    const trackedFile = vscode.Uri.file(join(repo, tracked))
    await vscode.commands.executeCommand("vscode.diff", api.toGitUri(trackedFile, "HEAD"), api.toGitUri(trackedFile, ""), "Staged fixture", { preview: false })
    await toggleSkip()
    assert.equal(git(repo, "ls-files", "-t", "-z", "--", tracked), "S " + tracked + "\0")
    assert.equal(git(repo, "status", "--porcelain", "-z", "--", tracked), "M  " + tracked + "\0")
    await toggleSkip()
    assert.equal(git(repo, "ls-files", "-t", "-z", "--", tracked), "H " + tracked + "\0")
    assert.equal(git(repo, "status", "--porcelain", "-z", "--", tracked), "MM " + tracked + "\0")
    assert.equal(git(repo, "ls-files", "--stage"), staged)
    assert.equal(await readFile(join(repo, tracked), "utf8"), "working\n")
    await show(repo, ignored)
    await toggleSkip()
    assert.equal(git(repo, "ls-files", "--stage"), staged)
    cases.push("toggle-skip-worktree-preserves-staged-and-working-file-content")

    const graph = (filePath: string) =>
      vscode.Uri.file("file.json").with({
        scheme: "git-graph",
        query: Buffer.from(JSON.stringify({ repo, filePath, commit: "fixture", exists: true })).toString("base64")
      })
    const left = graph(similarlyNamed)
    const right = graph(ignored)
    const provider = vscode.workspace.registerTextDocumentContentProvider("git-graph", {
      provideTextDocumentContent: (uri) => (uri.toString() === left.toString() ? "historical left\n" : "historical right\n")
    })
    try {
      await vscode.commands.executeCommand("vscode.diff", left, right, "Git Graph fixture", { preview: false })
      await toggleIgnore()
      assert.equal(isIgnored(repo, ignored), true)
      assert.equal(isIgnored(repo, similarlyNamed), false)
      await vscode.window.showTextDocument(left, { preview: false })
      await toggleExclude()
      assert.equal(isIgnored(repo, similarlyNamed), true)
      await toggleExclude()
      assert.equal(isIgnored(repo, similarlyNamed), false)
      await show(repo, ignored)
      await toggleIgnore()
      assert.equal(isIgnored(repo, ignored), false)
      cases.push("toggle-ignore-rules-resolve-git-graph-diff-and-history-tab")
    } finally {
      provider.dispose()
    }

    const linked = join(outer, "linked")
    git(repo, "worktree", "add", "--detach", linked)
    await writeFile(join(linked, "local.txt"), "local\n")
    await show(linked, "local.txt")
    const before = await readFile(exclude)
    await toggleExclude()
    assert.equal(isIgnored(linked, "local.txt"), false)
    assert.deepEqual(await readFile(exclude), before)
    await toggleIgnore()
    assert.equal(isIgnored(linked, "local.txt"), true)
    await toggleIgnore()
    assert.equal(isIgnored(linked, "local.txt"), false)
    assert.equal(await readFile(ignore, "utf8"), "")
    cases.push("linked-worktree-uses-its-root-gitignore-and-leaves-common-exclude-alone")
  } finally {
    await vscode.commands.executeCommand("workbench.action.closeAllEditors")
  }
}
