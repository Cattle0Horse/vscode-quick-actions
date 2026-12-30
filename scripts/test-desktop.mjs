import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { createHash } from "node:crypto"
import { createWriteStream, existsSync } from "node:fs"
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { dirname, isAbsolute, join, relative, resolve } from "node:path"
import { pipeline } from "node:stream/promises"
import { downloadAndUnzipVSCode, runTests } from "@vscode/test-electron"
import yauzl from "yauzl"

const VALID_SUITES = new Set(["repo", "diff", "flags", "copy", "source", "staging", "edit"])

function parseArgs(argv) {
  let packaged = false
  let interactive = false
  let full = false
  let forceDownload = process.env.VSCODE_TEST_DOWNLOAD === "1"
  const suites = []

  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index]
    if (arg === "--package") packaged = true
    else if (arg === "--interactive") interactive = true
    else if (arg === "--full") full = true
    else if (arg === "--download") forceDownload = true
    else if (arg === "--suite" || arg.startsWith("--suite=")) {
      const raw = arg === "--suite" ? argv[++index] : arg.slice("--suite=".length)
      assert.ok(raw, "--suite requires a comma-separated suite name")
      for (const name of raw
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean)) {
        assert.ok(VALID_SUITES.has(name), `Unknown suite "${name}". Valid suites: ${[...VALID_SUITES].join(", ")}`)
        if (!suites.includes(name)) suites.push(name)
      }
    } else {
      throw new Error(`Unknown option: ${arg}`)
    }
  }

  assert.ok(!(packaged && interactive), "--package and --interactive cannot be combined")
  return { packaged, interactive, full, forceDownload, suites }
}

function parseSemver(raw) {
  const match = String(raw).match(/(\d+)\.(\d+)\.(\d+)/)
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : [0, 0, 0]
}

function compareSemver(a, b) {
  for (let index = 0; index < 3; index++) {
    if (a[index] !== b[index]) return a[index] - b[index]
  }
  return 0
}

function platformExecutable(archiveDir) {
  if (process.platform === "win32") return join(archiveDir, "Code.exe")
  if (process.platform === "darwin") return join(archiveDir, "Visual Studio Code.app", "Contents", "MacOS", "Electron")
  return join(archiveDir, "code")
}

async function findCachedVSCode(minVersion) {
  const cacheDir = resolve(".vscode-test")
  let entries
  try {
    entries = await readdir(cacheDir, { withFileTypes: true })
  } catch {
    return undefined
  }

  const candidates = []
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith("vscode-")) continue
    const versionMatch = entry.name.match(/(\d+\.\d+\.\d+)$/)
    if (!versionMatch) continue
    const version = parseSemver(versionMatch[1])
    if (compareSemver(version, minVersion) < 0) continue
    const executable = platformExecutable(join(cacheDir, entry.name))
    if (existsSync(executable)) candidates.push({ version, executable })
  }

  candidates.sort((a, b) => compareSemver(b.version, a.version))
  return candidates[0]?.executable
}

const { packaged, interactive, full, forceDownload, suites } = parseArgs(process.argv.slice(2))
await mkdir(".vscode-test", { recursive: true })
const runDirectory = await mkdtemp(resolve(".vscode-test", packaged ? "package-" : "development-"))
try {
  let extensionRoot = resolve(".")
  if (packaged) {
    extensionRoot = resolve(runDirectory, "extension")
    await new Promise((done, fail) => {
      yauzl.open("artifacts/quick-actions.vsix", { lazyEntries: true }, (error, zip) => {
        if (error) return fail(error)
        zip.on("error", fail)
        zip.on("end", done)
        zip.on("entry", (entry) => {
          void (async () => {
            if (entry.fileName.startsWith("extension/")) {
              const path = resolve(extensionRoot, entry.fileName.slice("extension/".length))
              const local = relative(extensionRoot, path)
              assert.ok(!isAbsolute(local) && local !== ".." && !local.startsWith("../") && !local.startsWith("..\\"))
              if (entry.fileName.endsWith("/")) await mkdir(path, { recursive: true })
              else {
                await mkdir(dirname(path), { recursive: true })
                const stream = await new Promise((accept, reject) => zip.openReadStream(entry, (err, value) => (err ? reject(err) : accept(value))))
                await pipeline(stream, createWriteStream(path))
              }
            }
            zip.readEntry()
          })().catch((err) => {
            zip.close()
            fail(err)
          })
        })
        zip.readEntry()
      })
    })
    await mkdir(resolve(extensionRoot, "test"), { recursive: true })
    await copyFile("artifacts/extension-tests/index.cjs", resolve(extensionRoot, "test/index.cjs"))
  }
  const workspace = resolve(runDirectory, "workspace")
  const otherWorkspace = resolve(runDirectory, "other-workspace")
  const userData = resolve(runDirectory, "user-data")
  const extensions = resolve(runDirectory, "extensions")
  await Promise.all([mkdir(workspace), mkdir(otherWorkspace), mkdir(resolve(userData, "User"), { recursive: true }), mkdir(extensions)])
  const workspaceFile = resolve(runDirectory, "test.code-workspace")
  await writeFile(workspaceFile, JSON.stringify({ folders: [{ path: workspace }, { path: otherWorkspace, name: "Other folder" }] }))
  await writeFile(
    resolve(userData, "User/settings.json"),
    JSON.stringify({
      "git.autofetch": false,
      "git.openRepositoryInParentFolders": "never",
      "git.detectSubmodules": false,
      "extensions.autoCheckUpdates": false,
      "extensions.autoUpdate": false,
      "update.mode": "none",
      "telemetry.telemetryLevel": "off",
      "files.autoSave": "off",
      "workbench.startupEditor": "none"
    })
  )

  const pkg = JSON.parse(await readFile("package.json", "utf8"))
  const minVersion = parseSemver(pkg.engines?.vscode ?? "1.140.0")
  const executable = process.env.VSCODE_EXECUTABLE_PATH || (!forceDownload && (await findCachedVSCode(minVersion))) || (await downloadAndUnzipVSCode("stable"))
  const launchArgs = [
    workspaceFile,
    "--user-data-dir",
    userData,
    "--extensions-dir",
    extensions,
    "--disable-extensions",
    "--disable-workspace-trust",
    "--skip-welcome",
    "--skip-release-notes",
    ...(process.env.QUICK_ACTIONS_CONTAINER === "1" ? ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage"] : [])
  ]
  if (interactive) {
    const child = spawn(executable, [...launchArgs, `--extensionDevelopmentPath=${extensionRoot}`, "--inspect-extensions=9229"], { stdio: "inherit", windowsHide: true })
    child.once("spawn", () => console.log("Isolated desktop host ready"))
    await new Promise((done, fail) => {
      child.once("error", fail)
      child.once("exit", (code) => (code === 0 ? done() : fail(Error(`VS Code exited: ${code}`))))
    })
  } else {
    const reportPath = resolve(runDirectory, "report.json")
    const packageSmoke = packaged && !full && suites.length === 0
    await runTests({
      vscodeExecutablePath: executable,
      extensionDevelopmentPath: extensionRoot,
      extensionTestsPath: packaged ? resolve(extensionRoot, "test/index.cjs") : resolve("artifacts/extension-tests/index.cjs"),
      extensionTestsEnv: {
        QUICK_ACTIONS_REPORT: reportPath,
        ...(suites.length > 0 ? { QUICK_ACTIONS_SUITES: suites.join(",") } : {}),
        ...(packageSmoke ? { QUICK_ACTIONS_PACKAGE_SMOKE: "1" } : {})
      },
      launchArgs
    })
    const report = JSON.parse(await readFile(reportPath, "utf8"))
    const bundleHash = createHash("sha256")
      .update(await readFile(resolve(extensionRoot, "dist/extension.cjs")))
      .digest("hex")
    assert.equal(report.bundleHash, bundleHash)
    await mkdir("artifacts", { recursive: true })
    await writeFile(`artifacts/${packaged ? "package" : "extension"}-desktop.json`, JSON.stringify({ ...report, packaged }, null, 2) + "\n")
    const label = packageSmoke ? "package smoke" : suites.length > 0 ? `suites [${suites.join(", ")}]` : "all suites"
    console.log(`${report.cases.length} desktop cases passed (${label}); VS Code ${report.vscodeVersion}; bundle ${bundleHash}`)
  }
} finally {
  await rm(runDirectory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
}
