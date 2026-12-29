import { spawnSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { dirname, join } from "node:path"
import { performance } from "node:perf_hooks"
import { fileURLToPath } from "node:url"
import { nodeRuntimeNotice } from "./node-runtime.mjs"

const scriptsDir = dirname(fileURLToPath(import.meta.url))
const frontendDirectory = join(scriptsDir, "..")
const repoRoot = join(frontendDirectory, "..", "..")

const TASKS = {
  build: { kind: "build", badge: "BUILD", subtitle: "Web Studio Production Build" },
  postinstall: { kind: "postinstall", badge: "SETUP", subtitle: "Web Studio Bootstrap" },
}

const taskName = process.argv[2]
const extraArgs = process.argv.slice(3)

if (!Object.hasOwn(TASKS, taskName)) {
  console.error(
    `[run-web-task] Task must be one of: ${Object.keys(TASKS).join(", ")} (got ${JSON.stringify(taskName)}).`
  )
  process.exit(1)
}

const spec = TASKS[taskName]
const notice = nodeRuntimeNotice(process.versions.node)
if (notice) console.warn(`[PkgSteward] ${notice}`)

const require = createRequire(import.meta.url)
let nextArgs
if (spec.kind === "build") {
  try {
    nextArgs = [require.resolve("next/dist/bin/next"), "build", ...extraArgs]
  } catch (error) {
    console.error(`[run-web-task] Could not resolve next/dist/bin/next: ${error.message}`)
    process.exit(1)
  }
}

const isRootManaged = process.env.PKGSTEWARD_ROOT_MANAGED === "1"
const ui = isRootManaged ? null : await loadOptional("../../../scripts/cli/console-ui.mjs")
const caps = ui ? ui.detectTerminalCapabilities() : null
const errCaps = ui ? ui.detectTerminalCapabilities({ stream: process.stderr }) : null
const useBranded = Boolean(!isRootManaged && ui && caps?.mode === "branded")

if (spec.kind === "postinstall") {
  if (useBranded) runPostinstallBranded()
  process.exit(0)
}

if (!useBranded) {
  const result = spawnSync(process.execPath, nextArgs, {
    cwd: frontendDirectory,
    stdio: "inherit",
    shell: false,
  })
  if (result.error) console.error(`[run-web-task] ${result.error.message}`)
  process.exit(result.status ?? 1)
}

runBuildBranded()

async function loadOptional(relPath) {
  try {
    return await import(relPath)
  } catch {
    return null
  }
}

function detectPackageManagerLabel() {
  const firstToken = String(process.env.npm_config_user_agent ?? "").trim().split(/\s+/)[0] ?? ""
  const [name, version = ""] = firstToken.split("/")
  if (name === "npm" || name === "pnpm" || name === "yarn") {
    return {
      name,
      display: ui?.parseManagerDisplay(name, version) ?? name,
    }
  }
  return { name: "pnpm", display: "pnpm" }
}

function readPackageVersion() {
  if (ui) {
    const rootVer = ui.readRootVersion(repoRoot)
    if (rootVer && rootVer !== "0.0.0-dev") return rootVer
  }
  for (const candidate of [join(repoRoot, "package.json"), join(frontendDirectory, "package.json")]) {
    try {
      const pkg = JSON.parse(readFileSync(candidate, "utf8"))
      if (typeof pkg?.version === "string" && pkg.version.trim()) return pkg.version.trim()
    } catch {
      // Fallback to next candidate or neutral dev placeholder.
    }
  }
  return "0.0.0-dev"
}

function commandFor(scriptName) {
  const { name } = detectPackageManagerLabel()
  if (name === "npm") return scriptName === "start" ? "npm start" : `npm run ${scriptName}`
  return `${name} ${scriptName}`
}

function printHero(metaDetail) {
  const pm = detectPackageManagerLabel()
  const osLabel = process.platform === "win32" ? "Windows" : process.platform
  console.log("")
  console.log(
    ui.renderHeroBanner({
      modeBadge: spec.badge,
      subtitle: spec.subtitle,
      version: readPackageVersion(),
      meta: `Node ${process.version} · ${pm.display} · ${metaDetail ?? osLabel}`,
      caps,
    })
  )
  console.log("")
  console.log(ui.renderDivider(caps))
  console.log("")
}

function runPostinstallBranded() {
  printHero("apps/web")
  const devCmd = commandFor("dev")
  const buildCmd = commandFor("build")
  const startCmd = commandFor("start")
  const testCmd = commandFor("test")
  const cmdWidth = Math.max(devCmd.length, buildCmd.length, startCmd.length, testCmd.length) + 2

  console.log(
    ui.renderCard({
      title: "Web Studio Ready",
      rightText: "apps/web",
      tone: "success",
      prefixFirst: "  ",
      prefixRest: "  ",
      rows: [
        ui.formatCommandHint(devCmd, "Start Next.js studio (Turbopack dev)", cmdWidth, caps),
        ui.formatCommandHint(buildCmd, "Build production frontend bundle", cmdWidth, caps),
        ui.formatCommandHint(startCmd, "Serve built production web UI", cmdWidth, caps),
        ui.formatCommandHint(testCmd, "Execute frontend unit & script tests", cmdWidth, caps),
      ],
      footer: "Run from the repository root to launch API + Web together",
      caps,
    })
  )
  console.log("")
}

function runBuildBranded() {
  printHero("apps/web · Next.js")
  console.log(ui.renderRailStart("Building Web Studio (apps/web)", caps))
  console.log(ui.renderRailGap(caps))
  console.log(ui.renderProgressLine(0, 1, "0ms", caps))
  console.log(ui.renderRailStep("active", "Bundling Next.js app (next build)...", "", caps))

  const startMs = performance.now()
  const result = spawnSync(process.execPath, nextArgs, {
    cwd: frontendDirectory,
    stdio: "inherit",
    shell: false,
  })
  const elapsedText = ui.formatDuration(performance.now() - startMs)

  if (result.status !== 0) {
    const reason = result.error ? `: ${result.error.message}` : ` (exit code ${result.status})`
    console.log(ui.renderRailStep("error", "Web Studio   apps/web", elapsedText, caps))
    if (errCaps?.mode === "branded") {
      console.error(ui.renderErrorLine("apps/web", `build failed${reason}`, errCaps))
    }
    console.error(`[run-web-task] build failed${reason}`)
    process.exit(result.status || 1)
  }

  console.log(ui.renderRailStep("success", "Web Studio   apps/web", elapsedText, caps))
  console.log(ui.renderRailGap(caps))
  console.log(ui.renderProgressLine(1, 1, elapsedText, caps))
  console.log(ui.renderRailGap(caps))

  const startCmd = commandFor("start")
  const devCmd = commandFor("dev")
  const cmdWidth = Math.max(startCmd.length, devCmd.length) + 2
  console.log(
    ui.renderCard({
      title: "Web Build Ready",
      rightText: elapsedText,
      tone: "success",
      prefixFirst: caps.unicode ? "  ╰─ " : "  +- ",
      prefixRest: "     ",
      rows: [
        ui.formatCommandHint(startCmd, "Start compiled production Web UI", cmdWidth, caps),
        ui.formatCommandHint(devCmd, "Switch back to development mode", cmdWidth, caps),
      ],
      caps,
    })
  )
  console.log("")
  process.exit(0)
}
