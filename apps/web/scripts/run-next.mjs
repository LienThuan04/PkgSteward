import { spawn, spawnSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { join } from "node:path"
import { performance } from "node:perf_hooks"
import { createInterface } from "node:readline"
import { fileURLToPath } from "node:url"
import { parseEnv, stripVTControlCharacters } from "node:util"
import { nodeRuntimeNotice } from "./node-runtime.mjs"

// JS thuần để Node cũ vẫn in cảnh báo và chạy được bước khởi động.
const notice = nodeRuntimeNotice(process.versions.node)
if (notice) console.warn(`[PkgSteward] ${notice}`)
let resolveServerAddress
try {
  ;({ resolveServerAddress } = await import("../lib/config/server-address.mjs"))
} catch (error) {
  console.error(error.message)
  process.exit(1)
}

const frontendDirectory = fileURLToPath(new URL("../", import.meta.url))
const repoRoot = join(frontendDirectory, "..", "..")

function readEnvironment(filename) {
  try {
    return parseEnv(readFileSync(new URL(`../${filename}`, import.meta.url), "utf8"))
  } catch (error) {
    if (error.code === "ENOENT") return {}
    throw new Error(`Failed to read ${filename}: ${error.message}`)
  }
}

async function loadOptional(relPath) {
  try {
    return await import(relPath)
  } catch {
    return null
  }
}

function isLoopbackHttpUrl(rawUrl) {
  if (!rawUrl) return undefined
  let parsed
  try {
    parsed = new URL(rawUrl)
  } catch {
    return undefined
  }
  if (
    parsed.protocol !== "http:" ||
    parsed.username ||
    parsed.password ||
    !["127.0.0.1", "localhost", "[::1]"].includes(parsed.hostname)
  ) {
    return undefined
  }
  return parsed
}

function detectPackageManagerDisplay(ui) {
  const firstToken = String(process.env.npm_config_user_agent ?? "").trim().split(/\s+/)[0] ?? ""
  const [name, version = ""] = firstToken.split("/")
  if (name === "npm" || name === "pnpm" || name === "yarn") {
    return ui?.parseManagerDisplay(name, version) ?? name
  }
  return "pnpm"
}

function readVersion(ui) {
  if (ui) {
    const ver = ui.readRootVersion(repoRoot)
    if (ver) return ver
  }
  try {
    const pkg = JSON.parse(readFileSync(join(frontendDirectory, "package.json"), "utf8"))
    return typeof pkg?.version === "string" && pkg.version.trim() ? pkg.version.trim() : "1.0.0"
  } catch {
    return "1.0.0"
  }
}

async function runNext() {
  const mode = process.argv[2]
  if (mode !== "dev" && mode !== "start") {
    throw new Error(`Mode must be dev or start (got ${JSON.stringify(mode)})`)
  }

  const local = readEnvironment(".env.local")
  const base = readEnvironment(".env")
  const address = resolveServerAddress([process.env, local, base])
  if (!address.ok) throw new Error(address.message)

  const require = createRequire(import.meta.url)
  const nextBin = require.resolve("next/dist/bin/next")

  const isRootManaged = process.env.PKGSTEWARD_ROOT_MANAGED === "1"
  const ui = isRootManaged ? null : await loadOptional("../../../scripts/console-ui.mjs")
  const pmModule = isRootManaged ? null : await loadOptional("../../../scripts/package-manager.mjs")
  const caps = ui ? ui.detectTerminalCapabilities() : null
  const errCaps = ui ? ui.detectTerminalCapabilities({ stream: process.stderr }) : null
  const useBranded = Boolean(!isRootManaged && ui && caps?.mode === "branded")

  if (!useBranded) {
    const child = spawn(
      process.execPath,
      [nextBin, mode, "-p", String(address.port), "-H", address.host],
      { cwd: frontendDirectory, stdio: "inherit", shell: false }
    )
    child.once("error", (error) => {
      console.error(error.message)
      process.exitCode = 1
    })
    child.once("exit", (code) => {
      process.exitCode = code ?? 1
    })
    return
  }

  await runBrandedNext({ mode, address, local, base, nextBin, ui, pmModule, caps, errCaps })
}

function runBrandedNext({ mode, address, local, base, nextBin, ui, pmModule, caps, errCaps }) {
  return new Promise((resolveRun) => {
    const bootStart = performance.now()
    const displayHost = address.host === "::1" ? "[::1]" : address.host
    const resolvedUrl = `http://${displayHost}:${address.port}`
    const badge = mode === "dev" ? "DEV" : "PROD"
    const subtitle = mode === "dev" ? "Web Studio (Development)" : "Web Studio (Production)"

    console.log("")
    console.log(
      ui.renderHeroBanner({
        modeBadge: badge,
        subtitle,
        version: readVersion(ui),
        meta: `Node ${process.version} · ${detectPackageManagerDisplay(ui)} · apps/web (${displayHost}:${address.port})`,
        caps,
      })
    )
    console.log("")
    console.log(ui.renderDivider(caps))
    console.log("")
    console.log(ui.renderRailStart(`Booting Web Studio (${mode})`, caps))
    console.log(ui.renderRailStep("info", "Starting Next.js runtime (apps/web)...", "", caps))

    const env = { ...process.env }
    if (process.stdout.isTTY && env.FORCE_COLOR === undefined && env.NO_COLOR === undefined) {
      env.FORCE_COLOR = "1"
    }

    const child = spawn(
      process.execPath,
      [nextBin, mode, "-p", String(address.port), "-H", address.host],
      { cwd: frontendDirectory, env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true, shell: false }
    )

    let webUrl
    let dashboardPrinted = false
    let stoppedByUser = false
    let stoppingPrinted = false
    let settled = false
    const signalHandlers = new Map()

    const cleanupSignals = () => {
      for (const [sig, handler] of signalHandlers) process.off(sig, handler)
      signalHandlers.clear()
    }

    const stopChild = () => {
      if (pmModule?.stopProcessTree) {
        pmModule.stopProcessTree(child)
        return
      }
      if (child.exitCode !== null || child.signalCode !== null || child.pid === undefined) return
      if (process.platform === "win32") {
        spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], {
          stdio: "ignore",
          windowsHide: true,
          shell: false,
        })
      } else {
        child.kill("SIGTERM")
      }
    }

    const printWebLiveCard = (bootElapsed) => {
      const targetUrl = webUrl || resolvedUrl
      const validWeb = isLoopbackHttpUrl(targetUrl)
      const rows = [
        `${ui.formatCardTag("WEB", "web", caps)} ${validWeb ? ui.hyperlink(validWeb.href, targetUrl, caps) : targetUrl}`,
      ]
      const apiRaw = [process.env.API_BASE_URL, local.API_BASE_URL, base.API_BASE_URL].find(
        (v) => typeof v === "string" && v.trim()
      )
      const validApi = isLoopbackHttpUrl(apiRaw?.trim())
      if (validApi) {
        const cleanApi = validApi.href.replace(/\/+$/, "")
        rows.push(`${ui.formatCardTag("API", "api", caps)} ${ui.hyperlink(validApi.href, cleanApi, caps)}`)
      }

      console.log(ui.renderRailGap(caps))
      console.log(
        ui.renderCard({
          title: "Web Studio Live",
          rightText: `ready in ${bootElapsed}`,
          tone: "success",
          prefixFirst: caps.unicode ? "  ╰─ " : "  +- ",
          prefixRest: "     ",
          rows,
          footer: "Ctrl+Click URL to open · Press Ctrl+C to stop cleanly",
          caps,
        })
      )
      console.log("")
    }

    const watchLine = (line) => {
      if (stoppedByUser) return
      const text = stripVTControlCharacters(line)
      if (!webUrl) webUrl = text.match(/\bLocal:\s+(\S+)/)?.[1]
      if (/\bReady in\b/.test(text) && !dashboardPrinted) {
        dashboardPrinted = true
        const elapsed = ui.formatDuration(performance.now() - bootStart)
        console.log(ui.renderRailStep("success", "Web Studio ready", elapsed, caps))
        printWebLiveCard(elapsed)
      }
    }

    let stdoutRl
    let stderrRl
    const prefix = ui.formatServicePrefix("web", caps)
    if (child.stdout) {
      stdoutRl = createInterface({ input: child.stdout, crlfDelay: Infinity }).on("line", (line) => {
        process.stdout.write(`${prefix}  ${line}\n`)
        watchLine(line)
      })
    }
    if (child.stderr) {
      stderrRl = createInterface({ input: child.stderr, crlfDelay: Infinity }).on("line", (line) => {
        process.stderr.write(`${prefix}  ${line}\n`)
      })
    }

    const finish = (code) => {
      if (settled) return
      settled = true
      cleanupSignals()
      stdoutRl?.close()
      stderrRl?.close()
      const finalCode = stoppedByUser ? 0 : (code ?? 1)
      if (stoppedByUser && finalCode === 0) {
        console.log(ui.renderShutdownLine("success", "Web Studio stopped cleanly — port released.", caps))
      } else if (!stoppedByUser && finalCode !== 0 && errCaps?.mode === "branded") {
        console.error(ui.renderErrorLine("apps/web", `${mode} exited (exit code ${finalCode})`, errCaps))
      }
      process.exitCode = finalCode
      resolveRun()
    }

    child.once("error", (error) => {
      console.error(error.message)
      if (child.pid === undefined) finish(1)
    })
    child.once("close", (code) => finish(code))

    for (const signal of ["SIGINT", "SIGTERM", "SIGBREAK", "SIGHUP"]) {
      const handler = () => {
        stoppedByUser = true
        if (!stoppingPrinted) {
          stoppingPrinted = true
          console.log("")
          console.log(ui.renderShutdownLine("info", "Stopping Web Studio (apps/web)...", caps))
        }
        stopChild()
      }
      signalHandlers.set(signal, handler)
      process.on(signal, handler)
    }
  })
}

try {
  await runNext()
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
