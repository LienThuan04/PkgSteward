import { PKGSTEWARD_DEFAULTS } from "../../config/pkgsteward-defaults.ts"
import type { SettingsSnapshot } from "../types.ts"

function isLoopbackHostname(hostname: string): boolean {
  const normalized = hostname.trim().toLowerCase()
  const entries = PKGSTEWARD_DEFAULTS.server.loopbackHostnames
  return entries.some((entry) => {
    const lower = entry.toLowerCase()
    const unbracketed = lower.replace(/^\[|\]$/g, "")
    return normalized === lower || normalized === unbracketed
  })
}

function resolvePublicRunningAddress(
  fallbackHost: SettingsSnapshot["runningServer"]["host"],
  workspaceHost?: string | null
): { port: number; address: string } {
  const fallbackPort = PKGSTEWARD_DEFAULTS.server.webPort
  const raw = typeof workspaceHost === "string" ? workspaceHost.trim() : ""
  if (raw) {
    try {
      const candidate = raw.includes("://") ? raw : `http://${raw}`
      const parsed = new URL(candidate)
      if (!parsed.username && !parsed.password && isLoopbackHostname(parsed.hostname)) {
        const parsedPort = parsed.port ? Number(parsed.port) : fallbackPort
        const validPort =
          Number.isSafeInteger(parsedPort) &&
          parsedPort >= 1 &&
          parsedPort <= PKGSTEWARD_DEFAULTS.server.maxPort
            ? parsedPort
            : fallbackPort
        const formattedHost =
          parsed.hostname.includes(":") && !parsed.hostname.startsWith("[")
            ? `[${parsed.hostname}]`
            : parsed.hostname
        return {
          port: validPort,
          address: parsed.port ? parsed.host : `${formattedHost}:${validPort}`,
        }
      }
    } catch {
      // Malformed Host header falls back to canonical loopback port.
    }
  }
  return { port: fallbackPort, address: `${fallbackHost}:${fallbackPort}` }
}

/**
 * Masks internal backend server coordinates from SettingsSnapshot payloads when running in production.
 */
export function sanitizeSettingsSnapshotForBrowser(
  snapshot: SettingsSnapshot,
  workspaceHost?: string | null
): SettingsSnapshot {
  if (snapshot.runningServer.mode === "development") {
    return snapshot
  }
  const { port, address } = resolvePublicRunningAddress(
    snapshot.runningServer.host,
    workspaceHost
  )
  return {
    ...snapshot,
    runningServer: {
      ...snapshot.runningServer,
      port,
      address,
    },
  }
}
