import { build, context } from "esbuild"
import { copyFile, mkdir } from "node:fs/promises"
import { createRequire } from "node:module"
import { basename, dirname, join } from "node:path"

const flags = new Set(process.argv.slice(2))
for (const flag of flags) if (!["--production", "--watch", "--tests", "--unit-tests"].includes(flag)) throw Error(`Unknown option: ${flag}`)
const unitOptions = {
  entryPoints: ["tests/unit/index.ts"],
  outfile: "artifacts/unit-tests/index.cjs",
  bundle: true,
  platform: "node",
  target: "es2022",
  format: "cjs",
  external: ["vscode"],
  sourcemap: true
}
if (flags.has("--unit-tests") && flags.size === 1) {
  await build(unitOptions)
} else {
  const require = createRequire(import.meta.url)
  const entry = require.resolve("@crosscopy/clipboard")
  const clipboardRequire = createRequire(entry)
  const { optionalDependencies } = clipboardRequire("./package.json")
  const bindings = Object.keys(optionalDependencies ?? {}).map((name) => clipboardRequire.resolve(name))
  if (!bindings.length) throw new Error("No @crosscopy/clipboard native bindings found")
  const destination = "dist/node_modules/@crosscopy/clipboard"
  await mkdir(destination, { recursive: true })
  const files = [entry, join(dirname(entry), "package.json"), ...bindings]
  await Promise.all(files.map((source) => copyFile(source, join(destination, basename(source)))))
  const options = {
    entryPoints: ["src/extension.ts"],
    outfile: "dist/extension.cjs",
    bundle: true,
    platform: "node",
    target: "es2022",
    format: "cjs",
    external: ["vscode", "@crosscopy/clipboard"],
    sourcemap: !flags.has("--production"),
    minify: flags.has("--production")
  }
  if (flags.has("--watch")) {
    const watcher = await context({
      ...options,
      plugins: [
        {
          name: "watch",
          setup(builder) {
            builder.onStart(() => console.log("[watch] build started"))
            builder.onEnd(() => console.log("[watch] build finished"))
          }
        }
      ]
    })
    let disposing = false
    const dispose = () => {
      if (disposing) return
      disposing = true
      void watcher.dispose().finally(() => process.exit(0))
    }
    process.once("SIGINT", dispose)
    process.once("SIGTERM", dispose)
    await watcher.watch()
  } else {
    await build(options)
    if (flags.has("--tests")) await build({ ...options, entryPoints: ["tests/extension/index.ts"], outfile: "artifacts/extension-tests/index.cjs" })
    if (flags.has("--unit-tests")) await build(unitOptions)
  }
}
