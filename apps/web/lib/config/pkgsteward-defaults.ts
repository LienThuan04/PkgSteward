import rawPkgStewardDefaults from "../../../api/src/config/pkgsteward.defaults.json" with { type: "json" }

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    if (Array.isArray(value)) {
      for (const item of value) deepFreeze(item)
    } else {
      for (const key of Object.keys(value as Record<string, unknown>)) {
        deepFreeze((value as Record<string, unknown>)[key])
      }
    }
    return Object.freeze(value)
  }
  return value
}

export type PkgStewardDefaults = typeof rawPkgStewardDefaults

export const PKGSTEWARD_DEFAULTS: PkgStewardDefaults = deepFreeze(
  structuredClone(rawPkgStewardDefaults)
)

const s = PKGSTEWARD_DEFAULTS.server

export const DEFAULT_API_BASE_URL = `http://${s.loopbackHost}:${s.apiPort}/${s.apiPrefix}/v${s.apiVersion}`
