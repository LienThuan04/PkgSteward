import { readFileSync } from 'node:fs';
import {
  EXTERNAL_ENDPOINTS,
  normalizeHttpsOriginString,
  type IEndpointsSettings,
} from '@/config/external-endpoints';
import defaultUpdateCheckJson from '@/config/update-check.config.json';

export const UPDATE_CHECK_ENV_KEYS = Object.freeze({
  disabled: 'PKGSTEWARD_NO_UPDATE_CHECK',
  githubOrigin: 'PKGSTEWARD_UPDATE_CHECK_GITHUB_WEB_URL',
  githubApiOrigin: 'PKGSTEWARD_UPDATE_CHECK_GITHUB_API_URL',
  npmRegistryOrigin: 'PKGSTEWARD_UPDATE_CHECK_NPM_REGISTRY_URL',
  allowedHosts: 'PKGSTEWARD_UPDATE_CHECK_ALLOWED_HOSTS',
  githubRepoSlug: 'PKGSTEWARD_UPDATE_CHECK_GITHUB_REPO',
  packageName: 'PKGSTEWARD_UPDATE_CHECK_PACKAGE_NAME',
  cacheTtlMs: 'PKGSTEWARD_UPDATE_CHECK_CACHE_TTL_MS',
  timeoutMs: 'PKGSTEWARD_UPDATE_CHECK_TIMEOUT_MS',
} as const);

export const UPDATE_CHECK_CACHE_TTL_BOUNDS = Object.freeze({
  min: 60_000,
  max: 604_800_000,
});
export const UPDATE_CHECK_TIMEOUT_BOUNDS = Object.freeze({
  min: 500,
  max: 15_000,
});
export const UPDATE_CHECK_MAX_BYTES_BOUNDS = Object.freeze({
  min: 4_096,
  max: 1_048_576,
});

export interface IUpdateCheckDefaults {
  readonly githubOrigin: string;
  readonly githubHost: string;
  readonly githubApiOrigin: string;
  readonly npmRegistryOrigin: string;
  readonly npmWebHosts: readonly string[];
  readonly npmWebOrigin: string;
  readonly allowedHosts: readonly string[];
  readonly cacheTtlMs: number;
  readonly timeoutMs: number;
  readonly maxResponseBytes: number;
  readonly preferPrereleaseChannelForPrereleaseVersion: boolean;
}

export interface IResolvedUpdateCheckConfig {
  readonly disabledByEnv: boolean;
  readonly githubOrigin: string;
  readonly githubHost: string;
  readonly githubApiOrigin: string;
  readonly npmRegistryOrigin: string;
  readonly npmWebHosts: readonly string[];
  readonly npmWebOrigin: string;
  readonly allowedHosts: readonly string[];
  readonly githubRepoSlug: string | null;
  readonly packageName: string;
  readonly cacheTtlMs: number;
  readonly timeoutMs: number;
  readonly maxResponseBytes: number;
  readonly preferPrereleaseChannelForPrereleaseVersion: boolean;
}

const SLUG_REGEX = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;
const HOSTNAME_REGEX = /^[a-z0-9.-]+$/i;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const nonBlankEnv = (
  env: Readonly<Record<string, string | undefined>>,
  key: string,
): string | undefined => {
  const raw = env[key];
  return typeof raw === 'string' && raw.trim() !== '' ? raw.trim() : undefined;
};

const isTruthyFlag = (raw: string | undefined): boolean => {
  if (typeof raw !== 'string') return false;
  const val = raw.trim().toLowerCase();
  return val === '1' || val === 'true' || val === 'yes';
};

const clampInt = (
  raw: unknown,
  fallback: number,
  bounds: Readonly<{ min: number; max: number }>,
): number => {
  if (typeof raw !== 'number' && typeof raw !== 'string') return fallback;
  if (typeof raw === 'string' && raw.trim() === '') return fallback;
  const parsed =
    typeof raw === 'number' ? raw : Number.parseInt(raw.trim(), 10);
  if (!Number.isSafeInteger(parsed)) return fallback;
  return Math.min(bounds.max, Math.max(bounds.min, parsed));
};

const normalizeHostList = (
  raw: unknown,
  fallback: readonly string[],
): readonly string[] => {
  const items = Array.isArray(raw)
    ? raw
    : typeof raw === 'string'
      ? raw.split(',')
      : fallback;
  if (!Array.isArray(items)) {
    throw new Error('allowedHosts must be a non-empty array of hostnames');
  }
  const hosts = [
    ...new Set(
      items
        .map((h) =>
          String(h ?? '')
            .trim()
            .toLowerCase(),
        )
        .filter(Boolean),
    ),
  ];
  if (hosts.length === 0) {
    throw new Error('allowedHosts must not be empty');
  }
  for (const host of hosts) {
    if (!HOSTNAME_REGEX.test(host)) {
      throw new Error(`Invalid hostname "${host}" in allowedHosts`);
    }
  }
  return Object.freeze(hosts);
};

const normalizeCleanHttpsOrigin = (
  raw: unknown,
  field: string,
  allowedHosts: readonly string[],
): string => {
  if (typeof raw !== 'string' || !raw.trim()) {
    throw new Error(`Invalid ${field}: must be a clean https:// origin`);
  }
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new Error(`Invalid ${field}: "${raw}" is not a valid URL`);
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
    throw new Error(
      `Invalid ${field}: must be a clean https:// origin without credentials, path, query, or hash`,
    );
  }
  const host = url.hostname.toLowerCase();
  if (!allowedHosts.includes(host)) {
    throw new Error(`${field} host "${host}" is not listed in allowedHosts`);
  }
  return url.origin;
};

/**
 * Extracts and validates an `owner/repo` slug from a package.json `repository` value.
 */
export function parseGitHubRepoSlug(
  repositoryField: unknown,
  expectedGitHubHost: string = EXTERNAL_ENDPOINTS.githubHost,
): string | null {
  const raw =
    typeof repositoryField === 'string'
      ? repositoryField
      : isRecord(repositoryField)
        ? repositoryField.url
        : '';
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const clean = raw
    .trim()
    .replace(/^git\+/, '')
    .replace(/\.git$/i, '');

  if (SLUG_REGEX.test(clean) && !clean.includes('..')) {
    return clean;
  }

  let parsed: URL;
  try {
    parsed = new URL(clean);
  } catch {
    return null;
  }
  if (parsed.hostname.toLowerCase() !== expectedGitHubHost.toLowerCase()) {
    return null;
  }
  const slug = parsed.pathname.replace(/^\/+|\/+$/g, '');
  if (!SLUG_REGEX.test(slug) || slug.includes('..')) return null;
  return slug;
}

/**
 * Loads default update-check settings from `update-check.config.json` combined with `EXTERNAL_ENDPOINTS`.
 */
export function loadDefaultUpdateCheckConfig(
  filePath?: string,
): IUpdateCheckDefaults {
  const parsed: unknown =
    filePath === undefined
      ? defaultUpdateCheckJson
      : JSON.parse(readFileSync(filePath, 'utf8'));
  if (!isRecord(parsed)) {
    throw new Error('update-check.config.json must contain a JSON object');
  }
  const defaultAllowed = Object.freeze([
    ...new Set([
      EXTERNAL_ENDPOINTS.githubApiHost,
      EXTERNAL_ENDPOINTS.githubHost,
      EXTERNAL_ENDPOINTS.npmRegistryHost,
      ...EXTERNAL_ENDPOINTS.npmWebHosts,
    ]),
  ]);
  const allowedHosts =
    parsed.allowedHosts === undefined
      ? defaultAllowed
      : normalizeHostList(parsed.allowedHosts, []);
  const githubOrigin = normalizeCleanHttpsOrigin(
    parsed.githubOrigin ?? EXTERNAL_ENDPOINTS.githubOrigin,
    'githubOrigin',
    allowedHosts,
  );
  const npmWebHosts = EXTERNAL_ENDPOINTS.npmWebHosts;
  const npmWebOrigin = EXTERNAL_ENDPOINTS.npmWebOrigin;

  return Object.freeze({
    githubOrigin,
    githubHost: new URL(githubOrigin).hostname.toLowerCase(),
    githubApiOrigin: normalizeCleanHttpsOrigin(
      parsed.githubApiOrigin ?? EXTERNAL_ENDPOINTS.githubApiOrigin,
      'githubApiOrigin',
      allowedHosts,
    ),
    npmRegistryOrigin: normalizeCleanHttpsOrigin(
      parsed.npmRegistryOrigin ?? EXTERNAL_ENDPOINTS.npmRegistryOrigin,
      'npmRegistryOrigin',
      allowedHosts,
    ),
    npmWebHosts,
    npmWebOrigin,
    allowedHosts,
    cacheTtlMs: clampInt(
      parsed.cacheTtlMs,
      86_400_000,
      UPDATE_CHECK_CACHE_TTL_BOUNDS,
    ),
    timeoutMs: clampInt(parsed.timeoutMs, 2_500, UPDATE_CHECK_TIMEOUT_BOUNDS),
    maxResponseBytes: clampInt(
      parsed.maxResponseBytes,
      262_144,
      UPDATE_CHECK_MAX_BYTES_BOUNDS,
    ),
    preferPrereleaseChannelForPrereleaseVersion:
      parsed.preferPrereleaseChannelForPrereleaseVersion !== false,
  });
}

/**
 * Resolves bounded, HTTPS-validated update-check runtime parameters from defaults, live endpoints, and env overrides.
 */
export function resolveUpdateCheckConfig(
  env: Readonly<Record<string, string | undefined>> = process.env,
  meta: { packageName?: string; repository?: unknown } = {},
  defaults: IUpdateCheckDefaults = loadDefaultUpdateCheckConfig(),
  liveEndpoints?: Partial<IEndpointsSettings>,
): IResolvedUpdateCheckConfig {
  const baseGithubOrigin = liveEndpoints?.githubOrigin
    ? normalizeHttpsOriginString(liveEndpoints.githubOrigin, 'githubOrigin')
    : defaults.githubOrigin;
  const baseGithubHost = new URL(baseGithubOrigin).hostname.toLowerCase();
  const baseNpmRegistryOrigin = liveEndpoints?.npmRegistryOrigin
    ? normalizeHttpsOriginString(
        liveEndpoints.npmRegistryOrigin,
        'npmRegistryOrigin',
      )
    : defaults.npmRegistryOrigin;
  const baseNpmRegistryHost = new URL(
    baseNpmRegistryOrigin,
  ).hostname.toLowerCase();
  const baseNpmWebHosts = liveEndpoints?.npmWebHosts?.length
    ? normalizeHostList(liveEndpoints.npmWebHosts, [])
    : defaults.npmWebHosts;
  const baseNpmWebHost =
    baseNpmWebHosts.find((host) => host.startsWith('www.')) ??
    baseNpmWebHosts[0];
  const baseNpmWebOrigin = `https://${baseNpmWebHost}`;

  const envAllowedHostsRaw = nonBlankEnv(
    env,
    UPDATE_CHECK_ENV_KEYS.allowedHosts,
  );
  const githubOriginCandidate =
    nonBlankEnv(env, UPDATE_CHECK_ENV_KEYS.githubOrigin) ?? baseGithubOrigin;
  const githubApiOriginCandidate =
    nonBlankEnv(env, UPDATE_CHECK_ENV_KEYS.githubApiOrigin) ??
    defaults.githubApiOrigin;
  const npmRegistryOriginCandidate =
    nonBlankEnv(env, UPDATE_CHECK_ENV_KEYS.npmRegistryOrigin) ??
    baseNpmRegistryOrigin;

  const computedDefaultAllowed = Object.freeze([
    ...new Set([
      ...defaults.allowedHosts,
      baseGithubHost,
      baseNpmRegistryHost,
      ...baseNpmWebHosts,
      ...(liveEndpoints?.advisoryAllowedHosts ?? []).map((h) =>
        h.trim().toLowerCase(),
      ),
    ]),
  ]);

  const allowedHosts = normalizeHostList(
    envAllowedHostsRaw,
    computedDefaultAllowed,
  );
  const githubOrigin = normalizeCleanHttpsOrigin(
    githubOriginCandidate,
    'githubOrigin',
    allowedHosts,
  );
  const githubHost = new URL(githubOrigin).hostname.toLowerCase();
  const githubApiOrigin = normalizeCleanHttpsOrigin(
    githubApiOriginCandidate,
    'githubApiOrigin',
    allowedHosts,
  );
  const npmRegistryOrigin = normalizeCleanHttpsOrigin(
    npmRegistryOriginCandidate,
    'npmRegistryOrigin',
    allowedHosts,
  );

  const envRepoRaw = nonBlankEnv(env, UPDATE_CHECK_ENV_KEYS.githubRepoSlug);
  const githubRepoSlug = envRepoRaw
    ? parseGitHubRepoSlug(envRepoRaw, githubHost)
    : parseGitHubRepoSlug(meta.repository, githubHost);
  if (envRepoRaw && !githubRepoSlug) {
    throw new Error(
      `Invalid ${UPDATE_CHECK_ENV_KEYS.githubRepoSlug}: "${envRepoRaw}"`,
    );
  }

  return Object.freeze({
    disabledByEnv:
      isTruthyFlag(env[UPDATE_CHECK_ENV_KEYS.disabled]) || isTruthyFlag(env.CI),
    githubOrigin,
    githubHost,
    githubApiOrigin,
    npmRegistryOrigin,
    npmWebHosts: baseNpmWebHosts,
    npmWebOrigin: baseNpmWebOrigin,
    allowedHosts,
    githubRepoSlug,
    packageName:
      nonBlankEnv(env, UPDATE_CHECK_ENV_KEYS.packageName) ??
      (typeof meta.packageName === 'string' && meta.packageName.trim()
        ? meta.packageName.trim()
        : 'pkgsteward'),
    cacheTtlMs: clampInt(
      nonBlankEnv(env, UPDATE_CHECK_ENV_KEYS.cacheTtlMs),
      defaults.cacheTtlMs,
      UPDATE_CHECK_CACHE_TTL_BOUNDS,
    ),
    timeoutMs: clampInt(
      nonBlankEnv(env, UPDATE_CHECK_ENV_KEYS.timeoutMs),
      defaults.timeoutMs,
      UPDATE_CHECK_TIMEOUT_BOUNDS,
    ),
    maxResponseBytes: defaults.maxResponseBytes,
    preferPrereleaseChannelForPrereleaseVersion:
      defaults.preferPrereleaseChannelForPrereleaseVersion,
  });
}
