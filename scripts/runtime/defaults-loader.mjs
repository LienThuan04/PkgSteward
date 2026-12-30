import { lstatSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptsDir = dirname(fileURLToPath(import.meta.url));
const defaultRootDir = resolve(scriptsDir, '..', '..');

function deepFreeze(value) {
  if (value !== null && typeof value === 'object') {
    if (Array.isArray(value)) {
      for (const item of value) deepFreeze(item);
    } else {
      for (const key of Object.keys(value)) deepFreeze(value[key]);
    }
    return Object.freeze(value);
  }
  return value;
}

function getCandidatePathsForRoot(resolvedRoot) {
  return [
    join(resolvedRoot, 'apps', 'api', 'src', 'config', 'pkgsteward.defaults.json'),
    join(resolvedRoot, 'api', 'dist', 'config', 'pkgsteward.defaults.json'),
    join(resolvedRoot, 'apps', 'api', 'dist', 'config', 'pkgsteward.defaults.json'),
  ];
}

/**
 * Loads the canonical `pkgsteward.defaults.json` configuration from either a monorepo
 * checkout or a packaged CLI bundle, refusing symlinks.
 */
export function loadPkgStewardDefaults(pkgRoot = defaultRootDir, { strictRoot = false } = {}) {
  const resolvedRoot = resolve(pkgRoot);
  const candidates = [...getCandidatePathsForRoot(resolvedRoot)];
  if (!strictRoot && resolvedRoot !== defaultRootDir) {
    candidates.push(...getCandidatePathsForRoot(defaultRootDir));
  }

  for (const filePath of candidates) {
    let st;
    try {
      st = lstatSync(filePath);
    } catch (err) {
      if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) continue;
      throw err;
    }
    if (st.isSymbolicLink() || !st.isFile()) {
      throw new Error(`Refusing symlinked or non-regular config file at "${filePath}"`);
    }
    const raw = readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error(`Invalid pkgsteward.defaults.json at "${filePath}"`);
    }
    return deepFreeze(parsed);
  }
  throw new Error(`Could not locate pkgsteward.defaults.json under ${resolvedRoot}`);
}

export const PKGSTEWARD_DEFAULTS = loadPkgStewardDefaults(defaultRootDir);

/**
 * Checks whether a hostname matches the configured loopback allowlist (including bare `::1`).
 */
export function isLoopbackHostname(hostname, defaults = PKGSTEWARD_DEFAULTS) {
  const normalized = String(hostname ?? '').trim().toLowerCase();
  if (!normalized) return false;
  const entries = Array.isArray(defaults?.server?.loopbackHostnames)
    ? defaults.server.loopbackHostnames
    : [];
  for (const host of entries) {
    const lower = String(host).trim().toLowerCase();
    const unbracketed = lower.replace(/^\[|\]$/g, '');
    if (normalized === lower || normalized === unbracketed) {
      return true;
    }
  }
  return false;
}

/**
 * Derives the default CORS origin (`http://localhost:<webPort>`) from canonical defaults.
 */
export function resolveDefaultCorsOrigin(defaults = PKGSTEWARD_DEFAULTS) {
  return `http://localhost:${defaults.server.webPort}`;
}

/**
 * Derives the default loopback API base URL (`http://<host>:<apiPort>/<prefix>/v<version>`).
 */
export function resolveDefaultApiBaseUrl(defaults = PKGSTEWARD_DEFAULTS) {
  const s = defaults.server;
  return `http://${s.loopbackHost}:${s.apiPort}/${s.apiPrefix}/v${s.apiVersion}`;
}
