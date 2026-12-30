import { spawn, spawnSync } from "node:child_process"
import { readFileSync, realpathSync } from "node:fs"
import { createRequire } from "node:module"
import net from "node:net"
import { join, resolve as resolvePath } from "node:path"
import { performance } from "node:perf_hooks"
import { createInterface } from "node:readline"
import { fileURLToPath } from "node:url"
import * as nodeUtil from "node:util"
import { nodeRuntimeNotice } from "./node-runtime.mjs"

const stripVTControlCharacters =
  typeof nodeUtil.stripVTControlCharacters === "function"
    ? nodeUtil.stripVTControlCharacters
    : (text) => String(text ?? "").replace(/\x1b\[[0-9;]*[A-Za-z]/g, "")

function parseDotEnvFallback(rawText) {
  const result = Object.create(null)
  for (const rawLine of String(rawText ?? "").split(/\r?\n/)) {
    const trimmed = rawLine.trim()
    if (!trimmed || trimmed.startsWith("#")) continue
    const eqIndex = trimmed.indexOf("=")
    if (eqIndex <= 0) continue
    const key = trimmed.slice(0, eqIndex).replace(/^export\s+/, "").trim()
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue
    let val = trimmed.slice(eqIndex + 1).trim()
    if (
      (val.startsWith('"') && val.endsWith('"') && val.length >= 2) ||
      (val.startsWith("'") && val.endsWith("'") && val.length >= 2)
    ) {
      val = val.slice(1, -1)
    } else {
      const commentIdx = val.indexOf(" #")
      if (commentIdx >= 0) val = val.slice(0, commentIdx).trim()
    }
    result[key] = val
  }
  return result
}

// JS thuần để Node cũ vẫn in cảnh báo và chạy được bước khởi động.
const notice = nodeRuntimeNotice(process.versions.node)
if (notice) console.warn(`[PkgSteward] ${notice}`)
let parseFrontendCliPort
let resolveServerAddress
let ALLOWED_LOOPBACK_HOSTNAMES
let MIN_PORT
let MAX_PORT
let MAX_PORT_PROBE_ATTEMPTS
try {
  ;({
    parseFrontendCliPort,
    resolveServerAddress,
    ALLOWED_LOOPBACK_HOSTNAMES,
    MIN_FRONTEND_PORT: MIN_PORT,
    MAX_FRONTEND_PORT: MAX_PORT,
    MAX_PORT_PROBE_ATTEMPTS,
  } = await import("../lib/config/server-address.mjs"))
} catch (error) {
  console.error(error.message)
  process.exit(1)
}

function probePortAvailable(port, host) {
  return new Promise((resolve) => {
    const server = net.createServer()
    let settled = false
    const finish = (result) => {
      if (settled) return
      settled = true
      resolve(result)
    }
    server.unref()
    server.once("error", (error) => {
      finish({ available: false, code: error?.code, message: error?.message ?? String(error) })
    })
    server.listen({ host, port, exclusive: true }, () => {
      server.close((closeErr) => {
        if (closeErr) {
          finish({ available: false, code: closeErr?.code, message: closeErr?.message ?? String(closeErr) })
          return
        }
        finish({ available: true })
      })
    })
  })
}

/**
 * Allows sequential default-port retries on EADDRINUSE and non-privileged win32 EACCES blocks.
 */
export function isRetryableDefaultPortError(code, candidatePort, platform = process.platform) {
  if (code === "EADDRINUSE") return true
  return platform === "win32" && code === "EACCES" && candidatePort >= MIN_PORT
}

export async function resolveBindPort({
  port,
  host,
  explicit,
  source,
  probe = probePortAvailable,
  platform = process.platform,
}) {
  if (explicit) {
    const result = await probe(port, host)
    if (result.available) return { port, requestedPort: port, shifted: false }
    if (result.code === "EADDRINUSE") {
      throw new Error(`Port ${port} (from ${source}) is already in use on ${host}. Stop the process using it or choose a different port.`)
    }
    throw new Error(`Could not bind port ${port} (from ${source}) on ${host}: ${result.message}`)
  }

  let candidate = port
  let attempts = 0
  while (attempts < MAX_PORT_PROBE_ATTEMPTS && candidate <= MAX_PORT) {
    attempts += 1
    const result = await probe(candidate, host)
    if (result.available) {
      return { port: candidate, requestedPort: port, shifted: candidate !== port }
    }
    if (!isRetryableDefaultPortError(result.code, candidate, platform)) {
      throw new Error(`Could not bind default port ${candidate} on ${host}: ${result.message}`)
    }
    candidate += 1
  }
  throw new Error(`Could not find an available port on ${host} starting from ${port} after ${attempts} attempts.`)
}

const frontendDirectory = fileURLToPath(new URL("../", import.meta.url))
const repoRoot = join(frontendDirectory, "..", "..")

function readEnvironment(filename) {
  try {
    const raw = readFileSync(new URL(`../${filename}`, import.meta.url), "utf8")
    return typeof nodeUtil.parseEnv === "function" ? nodeUtil.parseEnv(raw) : parseDotEnvFallback(raw)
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
    !ALLOWED_LOOPBACK_HOSTNAMES.includes(parsed.hostname)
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
    if (ver && ver !== "0.0.0-dev") return ver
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

async function runNext() {
  const mode = process.argv[2]
  if (mode !== "dev" && mode !== "start") {
    throw new Error(`Mode must be dev or start (got ${JSON.stringify(mode)})`)
  }

  const cliPort = parseFrontendCliPort(process.argv.slice(3))
  if (!cliPort.ok) throw new Error(cliPort.message)

  const local = readEnvironment(".env.local")
  const base = readEnvironment(".env")
  const cliOverrides = cliPort.value !== undefined ? [{ PORT: String(cliPort.value) }] : []
  const resolved = resolveServerAddress([...cliOverrides, process.env, local, base])
  if (!resolved.ok) throw new Error(resolved.message)

  const isRootManaged = process.env.PKGSTEWARD_ROOT_MANAGED === "1"
  let actualPort = resolved.port
  let shiftedFrom = null
  if (!isRootManaged) {
    const source = cliPort.value !== undefined ? "--port" : "PORT"
    const bound = await resolveBindPort({
      port: resolved.port,
      host: resolved.host,
      explicit: resolved.explicit,
      source,
    })
    actualPort = bound.port
    if (bound.shifted) shiftedFrom = bound.requestedPort
  }
  const address = { port: actualPort, host: resolved.host }
  const childEnv = { ...process.env, PORT: String(actualPort), HOST: address.host }

  const require = createRequire(import.meta.url)
  const nextBin = require.resolve("next/dist/bin/next")

  const ui = isRootManaged ? null : await loadOptional("../../../scripts/cli/console-ui.mjs")
  const pmModule = isRootManaged ? null : await loadOptional("../../../scripts/runtime/package-manager.mjs")
  const caps = ui ? ui.detectTerminalCapabilities() : null
  const errCaps = ui ? ui.detectTerminalCapabilities({ stream: process.stderr }) : null
  const useBranded = Boolean(!isRootManaged && ui && caps?.mode === "branded")

  if (!useBranded) {
    if (shiftedFrom !== null) {
      console.log(`[run-next] Port ${shiftedFrom} is in use on ${address.host}; using http://${address.host}:${actualPort} instead.`)
    }
    const child = spawn(
      process.execPath,
      [nextBin, mode, "-p", String(address.port), "-H", address.host],
      { cwd: frontendDirectory, env: childEnv, stdio: "inherit", shell: false }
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

  await runBrandedNext({ mode, address, shiftedFrom, childEnv, local, base, nextBin, ui, pmModule, caps, errCaps })
}

function runBrandedNext({ mode, address, shiftedFrom, childEnv, local, base, nextBin, ui, pmModule, caps, errCaps }) {
  return new Promise((resolveRun) => {
    const bootStart = performance.now()
    const displayHost = address.host === "::1" ? "[::1]" : address.host
    const resolvedUrl = `http://${displayHost}:${address.port}`
    const badge = mode === "dev" ? "DEV" : "PROD"
    const subtitle = mode === "dev" ? "Web Studio (Development)" : "Web Studio (Production)"
    const compactBoot = process.env.PKGSTEWARD_VERBOSE !== "1"
    const sanitizeLine = ui.sanitizeChildOutputLine ?? ((s) => s)
    const isDiagLine = ui.isBootDiagnosticLine ?? (() => false)
    const bootBuffer = compactBoot && ui.createLogRingBuffer ? ui.createLogRingBuffer() : null
    const spinner = compactBoot && process.stdout.isTTY && ui.createSpinner
      ? ui.createSpinner(process.stdout, caps)
      : null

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
    if (shiftedFrom !== null) {
      console.log(ui.renderRailStep("warn", `Default port ${shiftedFrom} in use — using ${resolvedUrl}`, "", caps))
    }
    if (spinner) {
      spinner.start("Starting Next.js runtime (apps/web)...")
    } else {
      console.log(ui.renderRailStep("info", "Starting Next.js runtime (apps/web)...", "", caps))
    }

    const env = { ...childEnv }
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
    let streamingLive = !compactBoot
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

    const prefix = ui.formatServicePrefix("web", caps)

    const writePrefixed = (target, content) => {
      if (spinner && !streamingLive) spinner.pause()
      target.write(`${prefix}  ${content}\n`)
      if (spinner && !streamingLive && !stoppedByUser) spinner.resume()
    }

    const flushBootBuffer = () => {
      if (!bootBuffer) return
      const unprinted = bootBuffer.getEntries().filter((entry) => !entry.printed)
      if (unprinted.length === 0) return
      console.log(ui.renderRailGap(caps))
      if (bootBuffer.isTruncated()) {
        process.stderr.write(`  ${prefix}  ... earlier log lines omitted (run with PKGSTEWARD_VERBOSE=1 for full output)\n`)
      }
      for (const entry of unprinted) {
        const target = entry.stream === "stderr" ? process.stderr : process.stdout
        target.write(`${prefix}  ${entry.line}\n`)
      }
      bootBuffer.clear()
    }

    const handleStdoutLine = (rawLine) => {
      const sanitized = sanitizeLine(rawLine)
      if (rawLine.length > 0 && sanitized.length === 0) return

      if (streamingLive) {
        process.stdout.write(`${prefix}  ${sanitized}\n`)
      }

      if (stoppedByUser) return
      const text = stripVTControlCharacters(sanitized)
      if (!webUrl) webUrl = text.match(/\bLocal:\s+(\S+)/)?.[1]

      if (/\bReady in\b/.test(text) && !dashboardPrinted) {
        dashboardPrinted = true
        streamingLive = true
        spinner?.stop()
        bootBuffer?.clear()
        const elapsed = ui.formatDuration(performance.now() - bootStart)
        console.log(ui.renderRailStep("success", "Web Studio ready", elapsed, caps))
        printWebLiveCard(elapsed)
        return
      }

      if (!streamingLive) {
        const entry = bootBuffer?.push("stdout", sanitized)
        if (isDiagLine(text)) {
          if (entry) entry.printed = true
          writePrefixed(process.stdout, sanitized)
        } else if (spinner) {
          if (/Next\.js/i.test(text)) {
            spinner.update("Initializing Next.js server (apps/web)...")
          } else if (/Starting|Compiling/i.test(text)) {
            spinner.update("Compiling Next.js routes (apps/web)...")
          }
        }
      }
    }

    const handleStderrLine = (rawLine) => {
      const sanitized = sanitizeLine(rawLine)
      if (rawLine.length > 0 && sanitized.length === 0) return
      if (streamingLive) {
        process.stderr.write(`${prefix}  ${sanitized}\n`)
        return
      }
      const entry = bootBuffer?.push("stderr", sanitized)
      if (entry) entry.printed = true
      writePrefixed(process.stderr, sanitized)
    }

    let stdoutRl
    let stderrRl
    if (child.stdout) {
      stdoutRl = createInterface({ input: child.stdout, crlfDelay: Infinity }).on("line", handleStdoutLine)
    }
    if (child.stderr) {
      stderrRl = createInterface({ input: child.stderr, crlfDelay: Infinity }).on("line", handleStderrLine)
    }

    const finish = (code) => {
      if (settled) return
      settled = true
      spinner?.stop()
      cleanupSignals()
      stdoutRl?.close()
      stderrRl?.close()
      const finalCode = stoppedByUser ? 0 : (code ?? 1)
      if (stoppedByUser && finalCode === 0) {
        console.log(ui.renderShutdownLine("success", "Web Studio stopped cleanly — port released.", caps))
      } else if (!stoppedByUser && finalCode !== 0) {
        if (!dashboardPrinted) {
          const elapsed = ui.formatDuration(performance.now() - bootStart)
          console.log(ui.renderRailStep("error", "Web Studio   apps/web", elapsed, caps))
          flushBootBuffer()
        }
        if (errCaps?.mode === "branded") {
          console.error(ui.renderErrorLine("apps/web", `${mode} exited (exit code ${finalCode})`, errCaps))
        }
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
        spinner?.stop()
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

function normalizeEntryPath(filePath) {
  try {
    return realpathSync(filePath)
  } catch {
    return resolvePath(filePath)
  }
}

const entryPath = process.argv[1] ? normalizeEntryPath(process.argv[1]) : null
const scriptFilePath = normalizeEntryPath(fileURLToPath(import.meta.url))
const isMainModule = Boolean(
  entryPath &&
  (process.platform === "win32"
    ? entryPath.toLowerCase() === scriptFilePath.toLowerCase()
    : entryPath === scriptFilePath)
)

if (isMainModule) {
  try {
    await runNext()
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
