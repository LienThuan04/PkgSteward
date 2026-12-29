#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import {
  appendFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_GITHUB_PACK_OUT_REL, resolveNpmCliRunner } from './build-npm-package.mjs';
import { PKGSTEWARD_DEFAULTS } from '../runtime/defaults-loader.mjs';

const defaultRootDir = resolve(fileURLToPath(new URL('../..', import.meta.url)));

export const ALLOWED_DIST_TAGS = Object.freeze(['latest', 'beta', 'alpha', 'next', 'rc']);

const SCOPED_PACKAGE_NAME_RE = /^(@[a-z0-9][a-z0-9._-]*)\/[a-z0-9][a-z0-9._-]*$/;
const SEMVER_VERSION_RE =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

function redactSecret(text, secret) {
  const str = String(text ?? '');
  if (!secret || typeof secret !== 'string' || !secret.trim()) return str;
  return str.replaceAll(secret, '[REDACTED]');
}

function parseCleanHttpsOrigin(rawOrigin, fieldName) {
  let url;
  try {
    url = new URL(String(rawOrigin ?? '').trim());
  } catch {
    throw new Error(`Invalid ${fieldName}: "${rawOrigin ?? ''}" is not a valid URL.`);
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
    throw new Error(`Invalid ${fieldName}: expected a clean https:// origin without path or credentials.`);
  }
  return url;
}

/**
 * Derives the npm dist-tag from a SemVer version string unless an explicit allowlisted tag is provided.
 */
export function deriveDistTagFromVersion(version, override = 'auto') {
  const normalizedOverride = typeof override === 'string' ? override.trim().toLowerCase() : '';
  if (normalizedOverride && normalizedOverride !== 'auto') {
    if (!ALLOWED_DIST_TAGS.includes(normalizedOverride)) {
      throw new Error(
        `Unsupported dist-tag "${override}". Expected "auto" or one of: ${ALLOWED_DIST_TAGS.join(', ')}.`,
      );
    }
    return normalizedOverride;
  }

  const rawVersion = typeof version === 'string' ? version.trim() : '';
  if (!rawVersion) {
    throw new Error('Package version must be a non-empty string.');
  }

  const withoutBuild = rawVersion.split('+')[0];
  const dashIndex = withoutBuild.indexOf('-');
  if (dashIndex === -1) {
    return 'latest';
  }

  const prerelease = withoutBuild.slice(dashIndex + 1).trim();
  if (!prerelease) {
    throw new Error(`Invalid prerelease segment in package version "${version}".`);
  }

  const primaryIdentifier = prerelease.split('.')[0].toLowerCase();
  if (ALLOWED_DIST_TAGS.includes(primaryIdentifier) && primaryIdentifier !== 'latest') {
    return primaryIdentifier;
  }
  return 'next';
}

/**
 * Ensures a GitHub Release tag (if supplied) matches the assembled package version.
 */
export function validateReleaseTagMatchesVersion(releaseTag, version) {
  const rawTag = typeof releaseTag === 'string' ? releaseTag.trim() : '';
  if (!rawTag) {
    return true;
  }
  const normalizedTag = rawTag.replace(/^v/i, '');
  if (normalizedTag !== version) {
    throw new Error(`Release tag "${rawTag}" does not match package version "${version}".`);
  }
  return true;
}

/**
 * Generates an isolated temporary .npmrc body using ${NODE_AUTH_TOKEN} env indirection (never raw tokens on disk).
 */
export function buildScopedNpmrcContent({ scope, registryOrigin, includeAuthToken = true }) {
  const cleanScope = typeof scope === 'string' ? scope.trim().toLowerCase() : '';
  if (!/^@[a-z0-9][a-z0-9._-]*$/.test(cleanScope)) {
    throw new Error(`Invalid npm scope "${scope}" for scoped .npmrc generation.`);
  }
  const url = parseCleanHttpsOrigin(registryOrigin, 'registryOrigin');
  const lines = [`${cleanScope}:registry=${url.origin}/`];
  if (includeAuthToken) {
    lines.push(`//${url.host}/:_authToken=\${NODE_AUTH_TOKEN}`);
  }
  return `${lines.join('\n')}\n`;
}

/**
 * Returns true strictly when an `npm view` process result indicates the version does not exist yet (E404).
 */
export function isPackageVersionNotFoundResult(result) {
  const stdout = String(result?.stdout ?? '');
  const stderr = String(result?.stderr ?? '');
  for (const streamText of [stdout, stderr]) {
    const trimmed = streamText.trim();
    if (!trimmed.startsWith('{')) continue;
    try {
      const parsed = JSON.parse(trimmed);
      const code = parsed?.error?.code;
      if (typeof code === 'string') {
        return code.toUpperCase() === 'E404';
      }
    } catch {
      // Fall through to text checks when output is non-JSON diagnostics.
    }
  }

  const combined = `${stdout}\n${stderr}`;
  if (/\b(?:E401|E403|ENOTFOUND|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN)\b/i.test(combined)) {
    return false;
  }
  return /\bE404\b|404 Not Found/i.test(combined);
}

function parseViewVersionMatch(stdout, expectedVersion) {
  const trimmed = String(stdout ?? '').trim();
  if (!trimmed) return false;
  try {
    const parsed = JSON.parse(trimmed);
    if (typeof parsed === 'string') return parsed.trim() === expectedVersion;
    if (Array.isArray(parsed)) return parsed.some((item) => String(item).trim() === expectedVersion);
  } catch {
    return trimmed === expectedVersion;
  }
  return false;
}

function writeStepSummary(summaryPath, { status, name, version, distTag, registryOrigin }) {
  if (!summaryPath || typeof summaryPath !== 'string' || !summaryPath.trim()) {
    return;
  }
  const lines = [
    '### GitHub Packages Publish',
    '',
    '| Package | Version | Dist-tag | Registry | Status |',
    '|---|---|---|---|---|',
    `| \`${name}\` | \`${version}\` | \`${distTag}\` | ${registryOrigin} | **${status}** |`,
    '',
  ];
  appendFileSync(summaryPath, lines.join('\n'), 'utf8');
}

/**
 * Verifies the assembled scoped package manifest and publishes idempotently to GitHub Packages.
 */
export function publishGitHubPackage({
  packageDir,
  distTagOverride = 'auto',
  dryRun = false,
  releaseTag = '',
  expectedRegistryOrigin = PKGSTEWARD_DEFAULTS.endpoints.githubPackagesRegistryOrigin,
  env = process.env,
  spawn = spawnSync,
  summaryPath = env?.GITHUB_STEP_SUMMARY,
} = {}) {
  const resolvedDir = resolve(packageDir);
  const manifestPath = join(resolvedDir, 'package.json');
  if (!existsSync(manifestPath)) {
    throw new Error(`Missing assembled package.json at "${manifestPath}".`);
  }

  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const name = typeof manifest?.name === 'string' ? manifest.name.trim() : '';
  const nameMatch = SCOPED_PACKAGE_NAME_RE.exec(name);
  if (!nameMatch) {
    throw new Error(
      `GitHub Packages requires a lowercase scoped package name (@owner/name); got "${manifest?.name ?? ''}".`,
    );
  }
  const scope = nameMatch[1];

  const version = typeof manifest?.version === 'string' ? manifest.version.trim() : '';
  if (!SEMVER_VERSION_RE.test(version)) {
    throw new Error(`Invalid SemVer version "${manifest?.version ?? ''}" in "${manifestPath}".`);
  }

  const expectedOriginUrl = parseCleanHttpsOrigin(expectedRegistryOrigin, 'expectedRegistryOrigin');
  const manifestRegistryUrl = parseCleanHttpsOrigin(
    manifest?.publishConfig?.registry,
    'package.json publishConfig.registry',
  );
  if (manifestRegistryUrl.origin !== expectedOriginUrl.origin) {
    throw new Error(
      `Refusing to publish: package.json publishConfig.registry (${manifestRegistryUrl.origin}) does not match expected GitHub Packages registry (${expectedOriginUrl.origin}).`,
    );
  }

  validateReleaseTagMatchesVersion(releaseTag, version);
  const distTag = deriveDistTagFromVersion(version, distTagOverride);

  const authToken = typeof env?.NODE_AUTH_TOKEN === 'string' ? env.NODE_AUTH_TOKEN.trim() : '';
  const hasToken = authToken.length > 0;
  if (!dryRun && !hasToken) {
    throw new Error('Missing NODE_AUTH_TOKEN environment variable for GitHub Packages publish.');
  }

  const runner = resolveNpmCliRunner();
  const registryOrigin = expectedOriginUrl.origin;
  const tempDir = mkdtempSync(join(tmpdir(), 'pkgsteward-ghpkg-'));
  const npmrcPath = join(tempDir, '.npmrc');

  try {
    writeFileSync(
      npmrcPath,
      buildScopedNpmrcContent({
        scope,
        registryOrigin,
        includeAuthToken: hasToken,
      }),
      { encoding: 'utf8', mode: 0o600 },
    );

    if (hasToken) {
      const viewResult = spawn(
        runner.command,
        [
          ...runner.prefixArgs,
          'view',
          `${name}@${version}`,
          'version',
          '--json',
          '--registry',
          registryOrigin,
          '--userconfig',
          npmrcPath,
        ],
        { cwd: resolvedDir, encoding: 'utf8', shell: false, env },
      );

      if (viewResult?.error) {
        throw new Error(
          `Failed to query GitHub Packages registry before publish: ${redactSecret(viewResult.error.message, authToken)}`,
        );
      }
      if (viewResult?.status === 0 && parseViewVersionMatch(viewResult.stdout, version)) {
        const result = { status: 'skipped', name, version, distTag, registryOrigin };
        writeStepSummary(summaryPath, result);
        return result;
      }
      if (viewResult?.status !== 0 && !isPackageVersionNotFoundResult(viewResult)) {
        const detail = redactSecret(
          (viewResult?.stderr || viewResult?.stdout || '').trim(),
          authToken,
        );
        throw new Error(
          `Failed to query GitHub Packages registry before publish (exit ${viewResult?.status ?? 'unknown'}): ${detail}`,
        );
      }
    }

    const publishArgs = [
      ...runner.prefixArgs,
      'publish',
      '--tag',
      distTag,
      '--access',
      'public',
      '--registry',
      registryOrigin,
      '--userconfig',
      npmrcPath,
      ...(dryRun ? ['--dry-run'] : []),
    ];

    const publishResult = spawn(runner.command, publishArgs, {
      cwd: resolvedDir,
      encoding: 'utf8',
      shell: false,
      env,
    });
    if (publishResult?.error || publishResult?.status !== 0) {
      const detail = redactSecret(
        (publishResult?.stderr || publishResult?.stdout || publishResult?.error?.message || '').trim(),
        authToken,
      );
      throw new Error(
        `GitHub Packages publish failed (${publishResult?.status ?? 'spawn'}): ${detail}`,
      );
    }

    const result = {
      status: dryRun ? 'dry-run' : 'published',
      name,
      version,
      distTag,
      registryOrigin,
    };
    writeStepSummary(summaryPath, result);
    return result;
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

function parseBooleanFlag(value) {
  const norm = String(value ?? '').trim().toLowerCase();
  return norm === 'true' || norm === '1' || norm === 'yes';
}

function runCli(argv = process.argv.slice(2), env = process.env) {
  let packageDir = join(defaultRootDir, DEFAULT_GITHUB_PACK_OUT_REL);
  let distTagOverride = env.PKGSTEWARD_GHPKG_DIST_TAG ?? 'auto';
  let dryRun = parseBooleanFlag(env.PKGSTEWARD_GHPKG_DRY_RUN);
  let releaseTag = env.PKGSTEWARD_RELEASE_TAG ?? '';

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dir') {
      if (!argv[i + 1]) throw new Error('Missing value for --dir.');
      packageDir = resolve(argv[i + 1]);
      i += 1;
    } else if (arg.startsWith('--dir=')) {
      packageDir = resolve(arg.slice('--dir='.length));
    } else if (arg === '--dist-tag') {
      if (!argv[i + 1]) throw new Error('Missing value for --dist-tag.');
      distTagOverride = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--dist-tag=')) {
      distTagOverride = arg.slice('--dist-tag='.length);
    } else if (arg === '--release-tag') {
      if (!argv[i + 1]) throw new Error('Missing value for --release-tag.');
      releaseTag = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--release-tag=')) {
      releaseTag = arg.slice('--release-tag='.length);
    } else if (arg === '--dry-run') {
      dryRun = true;
    } else {
      throw new Error(`Unknown argument "${arg}".`);
    }
  }

  const outcome = publishGitHubPackage({
    packageDir,
    distTagOverride,
    dryRun,
    releaseTag,
    env,
  });
  console.log(
    `[github-packages-publish] ${outcome.status.toUpperCase()} ${outcome.name}@${outcome.version} (tag=${outcome.distTag}) -> ${outcome.registryOrigin}`,
  );
}

function normalizeEntryPath(filePath) {
  try {
    return realpathSync(filePath);
  } catch {
    return resolve(filePath);
  }
}

const isMainModule =
  process.argv[1] !== undefined &&
  (process.platform === 'win32'
    ? normalizeEntryPath(process.argv[1]).toLowerCase() === normalizeEntryPath(fileURLToPath(import.meta.url)).toLowerCase()
    : normalizeEntryPath(process.argv[1]) === normalizeEntryPath(fileURLToPath(import.meta.url)));

if (isMainModule) {
  try {
    runCli();
  } catch (error) {
    console.error(
      `[github-packages-publish] ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exit(1);
  }
}
