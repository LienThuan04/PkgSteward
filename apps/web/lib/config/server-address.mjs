import pkgstewardDefaults from "../../../api/src/config/pkgsteward.defaults.json" with { type: "json" }

export const DEFAULT_FRONTEND_PORT = pkgstewardDefaults.server.webPort
export const MIN_FRONTEND_PORT = pkgstewardDefaults.server.minPort
export const MAX_FRONTEND_PORT = pkgstewardDefaults.server.maxPort
export const DEFAULT_FRONTEND_HOST = pkgstewardDefaults.server.loopbackHost
export const ALLOWED_LOOPBACK_HOSTNAMES = pkgstewardDefaults.server.loopbackHostnames
export const MAX_PORT_PROBE_ATTEMPTS = pkgstewardDefaults.server.maxPortProbeAttempts

/** @template T @typedef {{ ok: true, value: T } | { ok: false, message: string }} Result */
/** @typedef {"127.0.0.1"} FrontendHost */

/**
 * @param {string | undefined} value
 * @param {string} [label]
 * @returns {Result<number>}
 */
export function parseFrontendPort(value, label = "PORT") {
  const normalized = value?.trim()
  if (!normalized) return { ok: true, value: DEFAULT_FRONTEND_PORT }
  const port = Number(normalized)
  if (
    !/^\d+$/.test(normalized) ||
    !Number.isInteger(port) ||
    port < MIN_FRONTEND_PORT ||
    port > MAX_FRONTEND_PORT
  ) {
    return {
      ok: false,
      message: `${label} must be an integer from ${MIN_FRONTEND_PORT} to ${MAX_FRONTEND_PORT} (got ${JSON.stringify(value)})`,
    }
  }
  return { ok: true, value: port }
}

/**
 * @param {readonly string[]} argv
 * @returns {Result<number | undefined>}
 */
export function parseFrontendCliPort(argv = []) {
  let port
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === "--") continue
    if (arg === "--port" || arg === "-p") {
      const next = argv[i + 1]
      if (next === undefined || next.startsWith("-")) {
        return {
          ok: false,
          message: `${arg} requires an integer from ${MIN_FRONTEND_PORT} to ${MAX_FRONTEND_PORT}`,
        }
      }
      const parsed = parseFrontendPort(next, "--port")
      if (!parsed.ok) return parsed
      port = parsed.value
      i += 1
      continue
    }
    if (arg.startsWith("--port=") || arg.startsWith("-p=")) {
      const rawVal = arg.slice(arg.indexOf("=") + 1)
      if (!rawVal.trim()) {
        return {
          ok: false,
          message: `--port must be an integer from ${MIN_FRONTEND_PORT} to ${MAX_FRONTEND_PORT} (got ${JSON.stringify(rawVal)})`,
        }
      }
      const parsed = parseFrontendPort(rawVal, "--port")
      if (!parsed.ok) return parsed
      port = parsed.value
    }
  }
  return { ok: true, value: port }
}

/** @param {string | undefined} value @returns {Result<FrontendHost>} */
export function parseFrontendHost(value) {
  void value
  return { ok: true, value: DEFAULT_FRONTEND_HOST }
}

/**
 * @param {ReadonlyArray<Readonly<Record<string, string | undefined>>>} sources
 * @returns {{ ok: true, port: number, host: FrontendHost, explicit: boolean } | { ok: false, message: string }}
 */
export function resolveServerAddress(sources) {
  const firstNonEmptyPort = sources.find((source) => source.PORT?.trim())?.PORT
  const explicit = firstNonEmptyPort !== undefined
  const port = parseFrontendPort(firstNonEmptyPort)
  if (!port.ok) return port
  return { ok: true, port: port.value, host: DEFAULT_FRONTEND_HOST, explicit }
}
