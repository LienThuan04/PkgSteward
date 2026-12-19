export const DEFAULT_FRONTEND_PORT = 24680
export const DEFAULT_FRONTEND_HOST = "127.0.0.1"

/** @template T @typedef {{ ok: true, value: T } | { ok: false, message: string }} Result */
/** @typedef {"127.0.0.1"} FrontendHost */

/** @param {string | undefined} value @returns {Result<number>} */
export function parseFrontendPort(value) {
  const normalized = value?.trim()
  if (!normalized) return { ok: true, value: DEFAULT_FRONTEND_PORT }
  const port = Number(normalized)
  if (!/^\d+$/.test(normalized) || !Number.isInteger(port) || port < 1 || port > 65535) {
    return {
      ok: false,
      message: `PORT must be an integer from 1 to 65535 (got ${JSON.stringify(value)})`,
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
 * @returns {{ ok: true, port: number, host: FrontendHost } | { ok: false, message: string }}
 */
export function resolveServerAddress(sources) {
  const firstNonEmptyPort = sources.find((source) => source.PORT?.trim())?.PORT
  const port = parseFrontendPort(firstNonEmptyPort)
  if (!port.ok) return port
  return { ok: true, port: port.value, host: DEFAULT_FRONTEND_HOST }
}
