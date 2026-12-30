import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { mkdir, readFile } from "node:fs/promises"
import { resolve } from "node:path"

const IMAGE_INPUTS = ["tests/docker/Dockerfile", "tests/docker/entrypoint.sh", "package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml"]
const CACHE_VOLUME = "quick-actions-vscode-test"

function runDocker(args, options = {}) {
  const result = spawnSync("docker", args, { stdio: options.capture ? "pipe" : "inherit", encoding: "utf8", windowsHide: true })
  if (result.error) {
    throw new Error(`Unable to run docker: ${result.error.message}`)
  }
  return result
}

async function computeImageTag() {
  const hash = createHash("sha256")
  for (const file of IMAGE_INPUTS) {
    hash.update(file)
    hash.update("\0")
    hash.update(await readFile(file))
    hash.update("\0")
  }
  return `vscode-quick-actions-desktop-test:${hash.digest("hex").slice(0, 12)}`
}

function ensureDockerReady() {
  const daemon = runDocker(["info", "--format", "{{.OSType}}"], { capture: true })
  if (daemon.status !== 0) {
    const detail = (daemon.stderr || daemon.stdout || "").trim()
    console.error("Docker daemon is unavailable. Start Docker Desktop (Linux engine) or run without --headless to use the local desktop host.")
    if (detail) console.error(detail)
    process.exit(daemon.status ?? 1)
  }
  const osType = (daemon.stdout || "").trim()
  if (osType && osType !== "linux") {
    console.error(`Headless desktop tests require Docker Linux containers (current OSType: ${osType}). Switch Docker Desktop to Linux containers.`)
    process.exit(1)
  }
}

const rawArgs = process.argv.slice(2)
let rebuild = false
const forwardArgs = []
for (const arg of rawArgs) {
  if (arg === "--rebuild") rebuild = true
  else forwardArgs.push(arg)
}

ensureDockerReady()

const imageTag = await computeImageTag()
const inspect = runDocker(["image", "inspect", imageTag], { capture: true })
if (rebuild || inspect.status !== 0) {
  console.log(`Building headless desktop test image ${imageTag}...`)
  const build = runDocker(["build", "-f", "tests/docker/Dockerfile", "-t", imageTag, "."])
  if (build.status !== 0) process.exit(build.status ?? 1)
}

const repoRoot = resolve(".")
const artifactsDir = resolve("artifacts")
await mkdir(artifactsDir, { recursive: true })

const runArgs = ["run", "--rm", "--shm-size=1g", "--security-opt", "no-new-privileges", "-v", `${repoRoot}:/src:ro`, "-v", `${CACHE_VOLUME}:/opt/vscode-test`, "-v", `${artifactsDir}:/out`]

if (process.env.VSCODE_TEST_DOWNLOAD === "1") {
  runArgs.push("-e", "VSCODE_TEST_DOWNLOAD=1")
}

runArgs.push(imageTag, ...forwardArgs)

const run = runDocker(runArgs)
process.exit(run.status ?? 1)
