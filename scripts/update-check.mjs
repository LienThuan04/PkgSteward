import { randomUUID } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { styleText } from './console-ui.mjs';

const scriptsDir = dirname(fileURLToPath(import.meta.url));
const defaultRootDir = join(scriptsDir, '..');

export const UPDATE_CACHE_FILE_NAME = 'update-check.json';
export const CACHE_TTL_BOUNDS = Object.freeze({ min: 60_000, max: 604_800_000 });
export const TIMEOUT_BOUNDS = Object.freeze({ min: 500, max: 15_000 });
export const RESPONSE_BYTES_BOUNDS = Object.freeze({ min: 4_096, max: 1_048_576 });

const SEMVER_RE = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;
const SLUG_RE = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;
const HOSTNAME_RE = /^[a-z0-9.-]+$/i;

function isTruthyFlag(value) {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim().toLowerCase();
  return trimmed === '1' || trimmed === 'true' || trimmed === 'yes';
}

function nonBlankString(value) {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

function clampBoundedInt(raw, fallback, bounds) {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const parsed = typeof raw === 'number' ? raw : Number.parseInt(String(raw).trim(), 10);
  if (!Number.isSafeInteger(parsed)) return fallback;
  return Math.min(bounds.max, Math.max(bounds.min, parsed));
}

function parseJsonFileSafe(filePath) {
  if (!existsSync(filePath)) return null;
  const st = lstatSync(filePath);
  if (st.isSymbolicLink() || !st.isFile()) return null;
  const raw = readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
  return JSON.parse(raw);
}

/**
 * Loads canonical third-party origins and host allowlists from `external-endpoints.config.json`.
 */
export function loadExternalEndpointsConfig(pkgRoot = defaultRootDir) {
  const resolvedRoot = resolve(pkgRoot);
  const candidates = [
    join(resolvedRoot, 'apps', 'api', 'src', 'config', 'external-endpoints.config.json'),
    join(resolvedRoot, 'api', 'dist', 'config', 'external-endpoints.config.json'),
    join(resolvedRoot, 'apps', 'api', 'dist', 'config', 'external-endpoints.config.json'),
    ...(resolvedRoot !== resolve(defaultRootDir)
      ? [join(defaultRootDir, 'apps', 'api', 'src', 'config', 'external-endpoints.config.json')]
      : []),
  ];
  for (const filePath of candidates) {
    if (!existsSync(filePath)) continue;
    const parsed = parseJsonFileSafe(filePath);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error(`Invalid external-endpoints.config.json at ${filePath}`);
    }
    const githubUrl = new URL(String(parsed.githubOrigin));
    const githubApiUrl = new URL(String(parsed.githubApiOrigin));
    const npmRegUrl = new URL(String(parsed.npmRegistryOrigin));
    const npmWebHosts = normalizeHostList(parsed.npmWebHosts, []);
    const advisoryAllowedHosts = Array.isArray(parsed.advisoryAllowedHosts)
      ? normalizeHostList(parsed.advisoryAllowedHosts, [])
      : [];
    const preferredNpmWebHost = npmWebHosts.find((h) => h.startsWith('www.')) ?? npmWebHosts[0];
    return {
      githubOrigin: githubUrl.origin,
      githubHost: githubUrl.hostname.toLowerCase(),
      githubApiOrigin: githubApiUrl.origin,
      githubApiHost: githubApiUrl.hostname.toLowerCase(),
      npmRegistryOrigin: npmRegUrl.origin,
      npmRegistryHost: npmRegUrl.hostname.toLowerCase(),
      npmWebHosts,
      npmWebOrigin: `https://${preferredNpmWebHost}`,
      advisoryAllowedHosts,
    };
  }
  throw new Error(`Could not locate external-endpoints.config.json under ${resolvedRoot}`);
}

/**
 * Extracts a validated `owner/repo` GitHub slug from a package.json `repository` value.
 */
export function parseGitHubRepoSlug(repositoryField, expectedGitHubHost = loadExternalEndpointsConfig().githubHost) {
  const raw =
    typeof repositoryField === 'string'
      ? repositoryField
      : repositoryField && typeof repositoryField === 'object'
        ? repositoryField.url
        : '';
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const clean = raw.trim().replace(/^git\+/, '').replace(/\.git$/i, '');

  if (SLUG_RE.test(clean) && !clean.includes('..')) {
    return clean;
  }

  let parsed;
  try {
    parsed = new URL(clean);
  } catch {
    return null;
  }
  if (parsed.hostname.toLowerCase() !== String(expectedGitHubHost).toLowerCase()) return null;
  const slug = parsed.pathname.replace(/^\/+|\/+$/g, '');
  if (!SLUG_RE.test(slug) || slug.includes('..')) return null;
  return slug;
}

/**
 * Parses a SemVer string with optional leading `v` into comparable integer + prerelease tokens.
 */
export function parseSemver(raw) {
  if (typeof raw !== 'string') return null;
  const match = SEMVER_RE.exec(raw.trim());
  if (!match) return null;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  if (!Number.isSafeInteger(major) || !Number.isSafeInteger(minor) || !Number.isSafeInteger(patch)) {
    return null;
  }
  const prerelease = match[4]
    ? match[4].split('.').map((part) => (/^\d+$/.test(part) ? Number(part) : part))
    : [];
  return { major, minor, patch, prerelease };
}

/**
 * Compares two SemVer strings according to SemVer 2.0.0 prerelease precedence (-1, 0, or 1).
 */
export function compareSemver(a, b) {
  const pa = typeof a === 'string' ? parseSemver(a) : a;
  const pb = typeof b === 'string' ? parseSemver(b) : b;
  if (!pa || !pb) return 0;

  for (const key of ['major', 'minor', 'patch']) {
    if (pa[key] < pb[key]) return -1;
    if (pa[key] > pb[key]) return 1;
  }

  const aPre = pa.prerelease;
  const bPre = pb.prerelease;
  if (aPre.length === 0 && bPre.length === 0) return 0;
  if (aPre.length === 0) return 1;
  if (bPre.length === 0) return -1;

  const len = Math.max(aPre.length, bPre.length);
  for (let i = 0; i < len; i += 1) {
    if (i >= aPre.length) return -1;
    if (i >= bPre.length) return 1;
    const x = aPre[i];
    const y = bPre[i];
    if (x === y) continue;
    const xNum = typeof x === 'number';
    const yNum = typeof y === 'number';
    if (xNum && yNum) return x < y ? -1 : 1;
    if (xNum) return -1;
    if (yNum) return 1;
    return String(x) < String(y) ? -1 : 1;
  }
  return 0;
}

/**
 * Loads shared default update-check configuration JSON from either monorepo or packaged layout.
 */
export function loadDefaultUpdateCheckConfig(pkgRoot = defaultRootDir) {
  const resolvedRoot = resolve(pkgRoot);
  const candidates = [
    join(resolvedRoot, 'apps', 'api', 'src', 'config', 'update-check.config.json'),
    join(resolvedRoot, 'api', 'dist', 'config', 'update-check.config.json'),
  ];
  for (const filePath of candidates) {
    if (!existsSync(filePath)) continue;
    const parsed = parseJsonFileSafe(filePath);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error(`Invalid update-check.config.json at ${filePath}`);
    }
    return parsed;
  }
  throw new Error(`Could not locate update-check.config.json under ${resolvedRoot}`);
}

function normalizeHostList(raw, fallback) {
  const items = Array.isArray(raw)
    ? raw
    : typeof raw === 'string'
      ? raw.split(',')
      : fallback;
  if (!Array.isArray(items)) {
    throw new Error('allowedHosts must be a non-empty list of hostnames');
  }
  const hosts = [
    ...new Set(
      items
        .map((h) => String(h ?? '').trim().toLowerCase())
        .filter(Boolean),
    ),
  ];
  if (hosts.length === 0) {
    throw new Error('allowedHosts must not be empty');
  }
  for (const host of hosts) {
    if (!HOSTNAME_RE.test(host)) {
      throw new Error(`Invalid hostname "${host}" in allowedHosts`);
    }
  }
  return Object.freeze(hosts);
}

function normalizeCleanHttpsOrigin(raw, fieldName, allowedHosts) {
  if (typeof raw !== 'string' || !raw.trim()) {
    throw new Error(`Invalid ${fieldName}: must be a clean https:// origin`);
  }
  let url;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new Error(`Invalid ${fieldName}: "${raw}" is not a valid URL`);
  }
  if (
    url.protocol !== 'https:' ||
    !url.hostname ||
    url.username !== '' ||
    url.password !== '' ||
    url.search !== '' ||
    url.hash !== '' ||
    url.pathname !== '/'
  ) {
    throw new Error(`Invalid ${fieldName}: must be a clean https:// origin without credentials, path, query, or hash`);
  }
  const host = url.hostname.toLowerCase();
  if (!allowedHosts.includes(host)) {
    throw new Error(`${fieldName} host "${host}" is not listed in allowedHosts`);
  }
  return url.origin;
}

function readPackageMetadata(pkgRoot, expectedGitHubHost) {
  const resolvedRoot = resolve(pkgRoot);
  let name = 'pkgsteward';
  let version = '0.0.0-dev';
  let githubRepoSlug = null;

  for (const candidate of [join(resolvedRoot, 'package.json'), join(resolvedRoot, 'apps', 'api', 'package.json')]) {
    try {
      const parsed = parseJsonFileSafe(candidate);
      if (parsed && typeof parsed === 'object') {
        const candidateName = nonBlankString(parsed.name);
        if (candidateName && !candidateName.startsWith('@pkgsteward/')) {
          name = candidateName;
        }
        const candidateVer = nonBlankString(parsed.version);
        if (version === '0.0.0-dev' && candidateVer) {
          version = candidateVer;
        }
        const parsedSlug = parseGitHubRepoSlug(parsed.repository, expectedGitHubHost);
        if (parsedSlug) {
          githubRepoSlug = parsedSlug;
          break;
        }
      }
    } catch {
      // Try fallback manifest.
    }
  }
  return { name, version, githubRepoSlug };
}

/**
 * Resolves effective update-check settings using settings.json -> env -> default precedence.
 */
export function resolveUpdateCheckConfig({
  pkgRoot = defaultRootDir,
  env = process.env,
  overrides = {},
} = {}) {
  const defaults = loadDefaultUpdateCheckConfig(pkgRoot);
  const endpointsDefaults = loadExternalEndpointsConfig(pkgRoot);
  const endpointSettings = overrides?.endpoints && typeof overrides.endpoints === 'object' ? overrides.endpoints : {};

  const baseGithubOrigin =
    nonBlankString(endpointSettings.githubOrigin) ??
    nonBlankString(env.GITHUB_WEB_URL) ??
    defaults.githubOrigin ??
    endpointsDefaults.githubOrigin;
  const baseNpmRegistryOrigin =
    nonBlankString(endpointSettings.npmRegistryOrigin) ??
    nonBlankString(env.NPM_REGISTRY_URL) ??
    defaults.npmRegistryOrigin ??
    endpointsDefaults.npmRegistryOrigin;
  const baseNpmWebHosts = Array.isArray(endpointSettings.npmWebHosts) && endpointSettings.npmWebHosts.length > 0
    ? normalizeHostList(endpointSettings.npmWebHosts, endpointsDefaults.npmWebHosts)
    : nonBlankString(env.NPM_WEB_HOSTS)
      ? normalizeHostList(env.NPM_WEB_HOSTS, endpointsDefaults.npmWebHosts)
      : endpointsDefaults.npmWebHosts;
  const preferredNpmWebHost = baseNpmWebHosts.find((h) => h.startsWith('www.')) ?? baseNpmWebHosts[0];
  const baseNpmWebOrigin = `https://${preferredNpmWebHost}`;

  const defaultAllowedHosts = Object.freeze([
    ...new Set([
      ...(Array.isArray(defaults.allowedHosts) ? defaults.allowedHosts : []),
      endpointsDefaults.githubApiHost,
      new URL(baseGithubOrigin).hostname.toLowerCase(),
      new URL(baseNpmRegistryOrigin).hostname.toLowerCase(),
      ...baseNpmWebHosts,
      ...endpointsDefaults.advisoryAllowedHosts,
    ]),
  ]);

  const allowedHosts = normalizeHostList(
    nonBlankString(env.PKGSTEWARD_UPDATE_CHECK_ALLOWED_HOSTS),
    defaultAllowedHosts,
  );
  const githubOrigin = normalizeCleanHttpsOrigin(
    nonBlankString(env.PKGSTEWARD_UPDATE_CHECK_GITHUB_WEB_URL) ?? baseGithubOrigin,
    'githubOrigin',
    allowedHosts,
  );
  const githubHost = new URL(githubOrigin).hostname.toLowerCase();
  const githubApiOrigin = normalizeCleanHttpsOrigin(
    nonBlankString(env.PKGSTEWARD_UPDATE_CHECK_GITHUB_API_URL) ??
      defaults.githubApiOrigin ??
      endpointsDefaults.githubApiOrigin,
    'githubApiOrigin',
    allowedHosts,
  );
  const npmRegistryOrigin = normalizeCleanHttpsOrigin(
    nonBlankString(env.PKGSTEWARD_UPDATE_CHECK_NPM_REGISTRY_URL) ?? baseNpmRegistryOrigin,
    'npmRegistryOrigin',
    allowedHosts,
  );

  const meta = readPackageMetadata(pkgRoot, githubHost);
  const disabledByEnv = isTruthyFlag(env.PKGSTEWARD_NO_UPDATE_CHECK) || isTruthyFlag(env.CI);
  const enabled = !disabledByEnv && overrides?.behavior?.checkForUpdates === true;

  const envSlugRaw = nonBlankString(env.PKGSTEWARD_UPDATE_CHECK_GITHUB_REPO);
  const githubRepoSlug = envSlugRaw ? parseGitHubRepoSlug(envSlugRaw, githubHost) : meta.githubRepoSlug;
  if (envSlugRaw && !githubRepoSlug) {
    throw new Error(`Invalid PKGSTEWARD_UPDATE_CHECK_GITHUB_REPO "${envSlugRaw}"`);
  }

  return {
    enabled,
    disabledByEnv,
    currentVersion: meta.version,
    packageName: nonBlankString(env.PKGSTEWARD_UPDATE_CHECK_PACKAGE_NAME) ?? meta.name,
    githubRepoSlug,
    githubOrigin,
    githubHost,
    githubApiOrigin,
    npmRegistryOrigin,
    npmWebHosts: baseNpmWebHosts,
    npmWebOrigin: baseNpmWebOrigin,
    allowedHosts,
    cacheTtlMs: clampBoundedInt(
      env.PKGSTEWARD_UPDATE_CHECK_CACHE_TTL_MS,
      clampBoundedInt(defaults.cacheTtlMs, 86_400_000, CACHE_TTL_BOUNDS),
      CACHE_TTL_BOUNDS,
    ),
    timeoutMs: clampBoundedInt(
      env.PKGSTEWARD_UPDATE_CHECK_TIMEOUT_MS,
      clampBoundedInt(defaults.timeoutMs, 2_500, TIMEOUT_BOUNDS),
      TIMEOUT_BOUNDS,
    ),
    maxResponseBytes: clampBoundedInt(defaults.maxResponseBytes, 262_144, RESPONSE_BYTES_BOUNDS),
    preferPrereleaseChannelForPrereleaseVersion:
      defaults.preferPrereleaseChannelForPrereleaseVersion !== false,
  };
}

function sanitizeAllowedHttpsUrl(rawUrl, extraAllowedHosts) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return null;
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return null;
  }
  if (
    parsed.protocol !== 'https:' ||
    parsed.username !== '' ||
    parsed.password !== '' ||
    !new Set(extraAllowedHosts).has(parsed.hostname.toLowerCase())
  ) {
    return null;
  }
  return parsed.href;
}

function inferChannel(parsedVersion) {
  if (!parsedVersion || parsedVersion.prerelease.length === 0) return 'latest';
  return parsedVersion.prerelease[0] === 'beta' ? 'beta' : 'prerelease';
}

function buildUpgradeCommand(packageName, cleanVersion, parsedVersion) {
  if (!parsedVersion || parsedVersion.prerelease.length === 0) {
    return `npx ${packageName}@latest`;
  }
  if (parsedVersion.prerelease[0] === 'beta') {
    return `npx ${packageName}@beta`;
  }
  return `npx ${packageName}@${cleanVersion}`;
}

/**
 * Picks the highest eligible release version across npm dist-tags and GitHub Releases.
 */
export function selectLatestUpdateCandidate({
  currentVersion,
  npmDistTags = null,
  githubReleases = null,
  packageName = 'pkgsteward',
  githubRepoSlug = null,
  githubOrigin: githubOriginArg,
  npmWebOrigin: npmWebOriginArg,
  allowedHosts: allowedHostsArg,
  preferPrereleaseChannelForPrereleaseVersion = true,
}) {
  const endpointsDefaults =
    githubOriginArg && npmWebOriginArg && allowedHostsArg
      ? null
      : loadExternalEndpointsConfig();
  const githubOrigin = githubOriginArg ?? endpointsDefaults.githubOrigin;
  const npmWebOrigin = npmWebOriginArg ?? endpointsDefaults.npmWebOrigin;
  const allowedHosts = allowedHostsArg ?? [
    endpointsDefaults.githubApiHost,
    endpointsDefaults.githubHost,
    endpointsDefaults.npmRegistryHost,
    ...endpointsDefaults.npmWebHosts,
  ];
  const currentParsed = parseSemver(currentVersion);
  const allowPrerelease =
    Boolean(currentParsed && currentParsed.prerelease.length > 0) &&
    preferPrereleaseChannelForPrereleaseVersion;

  const candidates = [];

  if (npmDistTags && typeof npmDistTags === 'object' && !Array.isArray(npmDistTags)) {
    for (const tag of ['latest', ...(allowPrerelease ? ['beta', 'next'] : [])]) {
      const rawVer = npmDistTags[tag];
      const parsed = parseSemver(rawVer);
      if (!parsed) continue;
      if (!allowPrerelease && parsed.prerelease.length > 0) continue;
      const cleanVersion = String(rawVer).trim().replace(/^v/, '');
      const npmHref = sanitizeAllowedHttpsUrl(
        `${npmWebOrigin}/package/${encodeURIComponent(packageName)}/v/${encodeURIComponent(cleanVersion)}`,
        allowedHosts,
      );
      candidates.push({
        version: cleanVersion,
        parsed,
        source: 'npm',
        releaseUrl: npmHref,
      });
    }
  }

  if (Array.isArray(githubReleases)) {
    for (const rel of githubReleases) {
      if (!rel || typeof rel !== 'object' || rel.draft === true) continue;
      const tag = typeof rel.tag_name === 'string' ? rel.tag_name.trim() : '';
      const parsed = parseSemver(tag);
      if (!parsed) continue;
      const isPrerelease = Boolean(rel.prerelease) || parsed.prerelease.length > 0;
      if (!allowPrerelease && isPrerelease) continue;
      const cleanVersion = tag.replace(/^v/, '');
      const rawHtmlUrl = typeof rel.html_url === 'string' && rel.html_url.trim() !== '' ? rel.html_url : null;
      const fallbackReleaseUrl = githubRepoSlug
        ? `${githubOrigin}/${githubRepoSlug}/releases/tag/${encodeURIComponent(tag)}`
        : null;
      const safeReleaseUrl = sanitizeAllowedHttpsUrl(
        rawHtmlUrl ?? fallbackReleaseUrl,
        allowedHosts,
      );
      candidates.push({
        version: cleanVersion,
        parsed,
        source: 'github',
        releaseUrl: safeReleaseUrl,
      });
    }
  }

  let best = null;
  for (const cand of candidates) {
    if (!best) {
      best = cand;
      continue;
    }
    const cmp = compareSemver(cand.parsed, best.parsed);
    if (cmp > 0 || (cmp === 0 && best.source !== 'npm' && cand.source === 'npm')) {
      best = cand;
    }
  }

  if (!best) {
    return {
      latestVersion: null,
      updateAvailable: false,
      source: null,
      channel: null,
      releaseUrl: null,
      upgradeCommand: null,
    };
  }

  const updateAvailable = currentParsed ? compareSemver(best.parsed, currentParsed) > 0 : false;
  return {
    latestVersion: best.version,
    updateAvailable,
    source: best.source,
    channel: inferChannel(best.parsed),
    releaseUrl: best.releaseUrl ?? null,
    upgradeCommand: updateAvailable
      ? buildUpgradeCommand(packageName, best.version, best.parsed)
      : null,
  };
}

/**
 * Reads a fresh cached update-check result if present, regular-file, and inside TTL.
 */
export function readUpdateCheckCache(cachePath, nowMs, ttlMs) {
  if (!existsSync(cachePath)) return null;
  const st = lstatSync(cachePath);
  if (st.isSymbolicLink() || !st.isFile()) {
    throw new Error(`Refusing to read symlinked update-check cache at "${cachePath}"`);
  }
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(cachePath, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || parsed.schemaVersion !== 1) {
    return null;
  }
  const checkedAtMs = Number(parsed.checkedAtMs);
  if (!Number.isFinite(checkedAtMs) || nowMs < checkedAtMs || nowMs - checkedAtMs > ttlMs) {
    return { fresh: false, record: parsed };
  }
  return { fresh: true, record: parsed };
}

/**
 * Atomically writes update-check cache while refusing symlinks.
 */
export function writeUpdateCheckCacheAtomic(cachePath, record) {
  if (existsSync(cachePath)) {
    const st = lstatSync(cachePath);
    if (st.isSymbolicLink() || !st.isFile()) {
      throw new Error(`Refusing to overwrite symlinked update-check cache at "${cachePath}"`);
    }
  }
  mkdirSync(dirname(cachePath), { recursive: true });
  const tempPath = `${cachePath}.${randomUUID()}.tmp`;
  try {
    writeFileSync(tempPath, `${JSON.stringify(record, null, 2)}\n`, 'utf8');
    renameSync(tempPath, cachePath);
  } catch (err) {
    try {
      rmSync(tempPath, { force: true });
    } catch {
      // Ignore cleanup failures.
    }
    throw err;
  }
}

async function fetchJsonBounded(url, { fetchImpl, timeoutMs, maxResponseBytes, headers = {} }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error(`Timed out after ${timeoutMs}ms`)), timeoutMs);
  try {
    const response = await fetchImpl(url, {
      method: 'GET',
      redirect: 'error',
      signal: controller.signal,
      headers,
    });
    if (!response.ok) {
      await response.body?.cancel?.().catch(() => {});
      return { ok: false, status: response.status, data: null };
    }
    const contentLength = Number(response.headers?.get?.('content-length') ?? '');
    if (Number.isFinite(contentLength) && contentLength > maxResponseBytes) {
      throw new Error(`Update metadata exceeded response size limit of ${maxResponseBytes} bytes`);
    }

    let text;
    if (response.body && typeof response.body.getReader === 'function') {
      const reader = response.body.getReader();
      const chunks = [];
      let total = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          total += value.byteLength;
          if (total > maxResponseBytes) {
            try {
              await reader.cancel();
            } catch {
              // Ignore cancel errors.
            }
            throw new Error(`Update metadata exceeded response size limit of ${maxResponseBytes} bytes`);
          }
          chunks.push(value);
        }
      }
      text = Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8');
    } else {
      const raw = await response.text();
      if (Buffer.byteLength(raw, 'utf8') > maxResponseBytes) {
        throw new Error(`Update metadata exceeded response size limit of ${maxResponseBytes} bytes`);
      }
      text = raw;
    }

    return { ok: true, status: response.status, data: JSON.parse(text) };
  } finally {
    clearTimeout(timer);
  }
}

function readSettingsSafe(dataDir) {
  if (!dataDir) return {};
  const settingsPath = join(resolve(dataDir), 'settings.json');
  try {
    const parsed = parseJsonFileSafe(settingsPath);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

/**
 * Checks for PkgSteward updates (opt-in, 24h cached, bounded timeout, never throws).
 */
export async function checkForUpdates({
  pkgRoot = defaultRootDir,
  dataDir,
  env = process.env,
  forceRefresh = false,
  fetchImpl = globalThis.fetch,
  now = () => Date.now(),
} = {}) {
  const endpointBase = loadExternalEndpointsConfig(pkgRoot);
  const meta = readPackageMetadata(pkgRoot, endpointBase.githubHost);
  const overrides = readSettingsSafe(dataDir);

  let config;
  try {
    config = resolveUpdateCheckConfig({ pkgRoot, env, overrides });
  } catch (err) {
    return {
      status: 'error',
      enabled: false,
      disabledByEnv: false,
      currentVersion: meta.version,
      latestVersion: null,
      updateAvailable: false,
      source: null,
      channel: null,
      releaseUrl: null,
      upgradeCommand: null,
      checkedAt: null,
      fromCache: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }

  if (config.disabledByEnv || (!config.enabled && !forceRefresh)) {
    return {
      status: 'disabled',
      enabled: config.enabled,
      disabledByEnv: config.disabledByEnv,
      currentVersion: config.currentVersion,
      latestVersion: null,
      updateAvailable: false,
      source: null,
      channel: null,
      releaseUrl: null,
      upgradeCommand: null,
      checkedAt: null,
      fromCache: false,
      error: null,
    };
  }

  const nowMs = now();
  const cachePath = dataDir ? join(resolve(dataDir), 'cache', UPDATE_CACHE_FILE_NAME) : null;

  try {
    if (cachePath && !forceRefresh) {
      const cached = readUpdateCheckCache(cachePath, nowMs, config.cacheTtlMs);
      if (
        cached?.fresh &&
        cached.record.currentVersion === config.currentVersion &&
        cached.record.packageName === config.packageName
      ) {
        return {
          status: cached.record.updateAvailable ? 'update-available' : 'up-to-date',
          enabled: config.enabled,
          disabledByEnv: false,
          currentVersion: config.currentVersion,
          latestVersion: cached.record.latestVersion ?? null,
          updateAvailable: Boolean(cached.record.updateAvailable),
          source: cached.record.source ?? null,
          channel: cached.record.channel ?? null,
          releaseUrl: sanitizeAllowedHttpsUrl(
            cached.record.releaseUrl,
            config.allowedHosts,
          ),
          upgradeCommand: cached.record.upgradeCommand ?? null,
          checkedAt: cached.record.checkedAt ?? null,
          fromCache: true,
          error: null,
        };
      }
    }

    const npmUrl = `${config.npmRegistryOrigin}/-/package/${encodeURIComponent(config.packageName)}/dist-tags`;
    let npmDistTags = null;
    let npmError = null;
    try {
      const npmRes = await fetchJsonBounded(npmUrl, {
        fetchImpl,
        timeoutMs: config.timeoutMs,
        maxResponseBytes: config.maxResponseBytes,
        headers: { Accept: 'application/json' },
      });
      if (npmRes.ok && npmRes.data && typeof npmRes.data === 'object') {
        npmDistTags = npmRes.data;
      } else if (!npmRes.ok && npmRes.status !== 404) {
        npmError = `npm registry HTTP ${npmRes.status}`;
      }
    } catch (err) {
      npmError = err instanceof Error ? err.message : String(err);
    }

    const npmPick = npmDistTags
      ? selectLatestUpdateCandidate({
          currentVersion: config.currentVersion,
          npmDistTags,
          packageName: config.packageName,
          githubRepoSlug: config.githubRepoSlug,
          githubOrigin: config.githubOrigin,
          npmWebOrigin: config.npmWebOrigin,
          allowedHosts: config.allowedHosts,
          preferPrereleaseChannelForPrereleaseVersion: config.preferPrereleaseChannelForPrereleaseVersion,
        })
      : null;

    let githubReleases = null;
    let githubError = null;
    if ((!npmPick || !npmPick.updateAvailable) && config.githubRepoSlug) {
      const ghUrl = `${config.githubApiOrigin}/repos/${config.githubRepoSlug}/releases?per_page=10`;
      try {
        const ghRes = await fetchJsonBounded(ghUrl, {
          fetchImpl,
          timeoutMs: config.timeoutMs,
          maxResponseBytes: config.maxResponseBytes,
          headers: {
            Accept: 'application/vnd.github+json',
            'User-Agent': `${config.packageName}/${config.currentVersion}`,
          },
        });
        if (ghRes.ok && Array.isArray(ghRes.data)) {
          githubReleases = ghRes.data;
        } else if (!ghRes.ok) {
          githubError = `GitHub Releases HTTP ${ghRes.status}`;
        }
      } catch (err) {
        githubError = err instanceof Error ? err.message : String(err);
      }
    }

    const picked = selectLatestUpdateCandidate({
      currentVersion: config.currentVersion,
      npmDistTags,
      githubReleases,
      packageName: config.packageName,
      githubRepoSlug: config.githubRepoSlug,
      githubOrigin: config.githubOrigin,
      npmWebOrigin: config.npmWebOrigin,
      allowedHosts: config.allowedHosts,
      preferPrereleaseChannelForPrereleaseVersion: config.preferPrereleaseChannelForPrereleaseVersion,
    });

    if (!picked.latestVersion && (npmError || githubError)) {
      return {
        status: 'error',
        enabled: config.enabled,
        disabledByEnv: false,
        currentVersion: config.currentVersion,
        latestVersion: null,
        updateAvailable: false,
        source: null,
        channel: null,
        releaseUrl: null,
        upgradeCommand: null,
        checkedAt: new Date(nowMs).toISOString(),
        fromCache: false,
        error: githubError || npmError,
      };
    }

    const checkedAt = new Date(nowMs).toISOString();
    if (cachePath) {
      writeUpdateCheckCacheAtomic(cachePath, {
        schemaVersion: 1,
        checkedAtMs: nowMs,
        checkedAt,
        currentVersion: config.currentVersion,
        packageName: config.packageName,
        ...picked,
      });
    }

    return {
      status: picked.updateAvailable ? 'update-available' : 'up-to-date',
      enabled: config.enabled,
      disabledByEnv: false,
      currentVersion: config.currentVersion,
      latestVersion: picked.latestVersion,
      updateAvailable: picked.updateAvailable,
      source: picked.source,
      channel: picked.channel,
      releaseUrl: picked.releaseUrl,
      upgradeCommand: picked.upgradeCommand,
      checkedAt,
      fromCache: false,
      error: null,
    };
  } catch (err) {
    return {
      status: 'error',
      enabled: config.enabled,
      disabledByEnv: false,
      currentVersion: config.currentVersion,
      latestVersion: null,
      updateAvailable: false,
      source: null,
      channel: null,
      releaseUrl: null,
      upgradeCommand: null,
      checkedAt: null,
      fromCache: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Formats a single compact startup notice line when an update is available.
 */
export function formatStartupUpdateNotice(result, caps) {
  if (!result || !result.updateAvailable || !result.latestVersion) return null;
  const cmdPart = result.upgradeCommand ? `Run "${result.upgradeCommand}"` : 'Update available';
  const body = `Update available: v${result.currentVersion} -> v${result.latestVersion} · ${cmdPart}`;
  if (caps?.mode === 'branded') {
    const tag = styleText('UPDATE', 'warn', caps, { bold: true });
    const text = caps.unicode ? body : body.replace(/\s*·\s*/g, ' | ');
    return `  ${tag} ${text}`;
  }
  return `[pkgsteward] ${body}`;
}
