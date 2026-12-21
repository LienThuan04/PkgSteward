import { lstatSync, readFileSync } from 'node:fs';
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

/**
 * Reads and parses a JSON config file strictly as a regular non-symlink file,
 * stripping any leading UTF-8 BOM.
 */
export function readRegularJsonFileStrict(filePath: string): unknown {
  const st = lstatSync(filePath);
  if (st.isSymbolicLink() || !st.isFile()) {
    throw new Error(
      `Refusing symlinked or non-regular config file at "${filePath}"`,
    );
  }
  return JSON.parse(readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
}
