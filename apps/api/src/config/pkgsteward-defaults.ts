import rawPkgStewardDefaults from '@/config/pkgsteward.defaults.json';

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    if (Array.isArray(value)) {
      for (const item of value) deepFreeze(item);
    } else {
      for (const key of Object.keys(value)) {
        deepFreeze((value as Record<string, unknown>)[key]);
      }
    }
    return Object.freeze(value);
  }
  return value;
}

export type PkgStewardDefaults = typeof rawPkgStewardDefaults;

export const PKGSTEWARD_DEFAULTS: PkgStewardDefaults = deepFreeze(
  structuredClone(rawPkgStewardDefaults),
);

export const DEFAULT_CORS_ORIGIN = `http://localhost:${PKGSTEWARD_DEFAULTS.server.webPort}`;

export const DEFAULT_API_BASE_URL = `http://${PKGSTEWARD_DEFAULTS.server.loopbackHost}:${PKGSTEWARD_DEFAULTS.server.apiPort}/${PKGSTEWARD_DEFAULTS.server.apiPrefix}/v${PKGSTEWARD_DEFAULTS.server.apiVersion}`;

const NORMALIZED_LOOPBACK_HOSTNAMES = new Set(
  PKGSTEWARD_DEFAULTS.server.loopbackHostnames.flatMap((host) => {
    const lower = host.trim().toLowerCase();
    const unbracketed = lower.replace(/^\[|\]$/g, '');
    return unbracketed !== lower ? [lower, unbracketed] : [lower];
  }),
);

/**
 * Checks whether a hostname matches the configured loopback host allowlist (including bare `::1`).
 */
export function isLoopbackHostname(hostname: string): boolean {
  const normalized = hostname.trim().toLowerCase();
  if (!normalized) return false;
  return NORMALIZED_LOOPBACK_HOSTNAMES.has(normalized);
}
