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
import { PKGSTEWARD_DEFAULTS } from '../runtime/defaults-loader.mjs';
import { DEFAULT_PACK_OUT_REL, resolveNpmCliRunner } from './build-npm-package.mjs';
import {
  deriveDistTagFromVersion,
  isPackageVersionNotFoundResult,
  validateReleaseTagMatchesVersion,
} from './github-packages-publish.mjs';

const defaultRootDir = resolve(fileURLToPath(new URL('../..', import.meta.url)));

const SEMVER_VERSION_RE =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

function redactSecrets(text, secrets) {
  let out = String(text ?? '');
  for (const secret of secrets) {
    if (typeof secret === 'string' && secret.trim()) {
      out = out.replaceAll(secret, '[REDACTED]');
    }
  }
  return out;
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

function hasOidcEnvironment(env) {
  return (
    typeof env?.ACTIONS_ID_TOKEN_REQUEST_URL === 'string' &&
    env.ACTIONS_ID_TOKEN_REQUEST_URL.trim().length > 0 &&
    typeof env?.ACTIONS_ID_TOKEN_REQUEST_TOKEN === 'string' &&
    env.ACTIONS_ID_TOKEN_REQUEST_TOKEN.trim().length > 0
  );
}

function resolveProvenanceFlag(provenance, env) {
  const hasOidc = hasOidcEnvironment(env);
  if (provenance === true) {
    if (!hasOidc) {
      throw new Error(
        'Cannot emit npm provenance attestation without GitHub Actions OIDC environment (ACTIONS_ID_TOKEN_REQUEST_URL and ACTIONS_ID_TOKEN_REQUEST_TOKEN).',
      );
    }
    return true;
  }
  if (provenance === false) {
    return false;
  }
  if (provenance === 'auto' || provenance === undefined) {
    return hasOidc;
  }
  throw new Error(`Unsupported provenance mode "${String(provenance)}". Expected "auto", true, or false.`);
}

function writeStepSummary(summaryPath, { status, name, version, distTag, registryOrigin, provenance }) {
  if (!summaryPath || typeof summaryPath !== 'string' || !summaryPath.trim()) {
    return;
  }
  const provenanceLabel = provenance ? 'provenance=enabled' : 'provenance=disabled';
  const lines = [
    '### npm Registry Publish',
    '',
    '| Package | Version | Dist-tag | Registry | Provenance | Status |',
    '|---|---|---|---|---|---|',
    `| \`${name}\` | \`${version}\` | \`${distTag}\` | ${registryOrigin} | ${provenanceLabel} | **${status}** |`,
    '',
  ];
  appendFileSync(summaryPath, lines.join('\n'), 'utf8');
}

/**
 * Verifies the assembled unscoped npm manifest and publishes idempotently to npmjs.org with optional OIDC provenance.
 */
export function publishNpmPackage({
  packageDir,
  distTagOverride = 'auto',
  dryRun = false,
  releaseTag = '',
  provenance = 'auto',
  expectedRegistryOrigin = PKGSTEWARD_DEFAULTS.endpoints.npmRegistryOrigin,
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
  const expectedName = PKGSTEWARD_DEFAULTS.runtime.packageName;
  const name = typeof manifest?.name === 'string' ? manifest.name.trim() : '';
  if (name !== expectedName) {
    throw new Error(
      `Invalid npm package name "${manifest?.name ?? ''}": expected unscoped "${expectedName}".`,
    );
  }

  const version = typeof manifest?.version === 'string' ? manifest.version.trim() : '';
  if (!SEMVER_VERSION_RE.test(version)) {
    throw new Error(`Invalid SemVer version "${manifest?.version ?? ''}" in "${manifestPath}".`);
  }

  const expectedOriginUrl = parseCleanHttpsOrigin(expectedRegistryOrigin, 'expectedRegistryOrigin');
  if (manifest?.publishConfig?.registry !== undefined) {
    const manifestRegistryUrl = parseCleanHttpsOrigin(
      manifest.publishConfig.registry,
      'package.json publishConfig.registry',
    );
    if (manifestRegistryUrl.origin !== expectedOriginUrl.origin) {
      throw new Error(
        `Refusing to publish: package.json publishConfig.registry (${manifestRegistryUrl.origin}) does not match expected npm registry (${expectedOriginUrl.origin}).`,
      );
    }
  }

  validateReleaseTagMatchesVersion(releaseTag, version);
  const distTag = deriveDistTagFromVersion(version, distTagOverride);
  const useProvenance = resolveProvenanceFlag(provenance, env);

  const authToken = typeof env?.NODE_AUTH_TOKEN === 'string' ? env.NODE_AUTH_TOKEN.trim() : '';
  const oidcToken =
    typeof env?.ACTIONS_ID_TOKEN_REQUEST_TOKEN === 'string'
      ? env.ACTIONS_ID_TOKEN_REQUEST_TOKEN.trim()
      : '';
  const secrets = [authToken, oidcToken];
  const hasToken = authToken.length > 0;
  const hasOidc = hasOidcEnvironment(env);
  if (!dryRun && !hasToken && !hasOidc) {
    throw new Error(
      'Missing authentication for npm publish: set NODE_AUTH_TOKEN or run with GitHub Actions OIDC trusted publishing.',
    );
  }

  const runner = resolveNpmCliRunner();
  const registryOrigin = expectedOriginUrl.origin;

  let tempDir = null;
  let npmrcPath = null;
  if (hasToken) {
    tempDir = mkdtempSync(join(tmpdir(), 'pkgsteward-npmpub-'));
    npmrcPath = join(tempDir, '.npmrc');
    writeFileSync(
      npmrcPath,
      `//${expectedOriginUrl.host}/:_authToken=\${NODE_AUTH_TOKEN}\n`,
      { encoding: 'utf8', mode: 0o600 },
    );
  }

  try {
    const userconfigArgs = npmrcPath ? ['--userconfig', npmrcPath] : [];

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
        ...userconfigArgs,
      ],
      { cwd: resolvedDir, encoding: 'utf8', shell: false, env },
    );

    if (viewResult?.error) {
      throw new Error(
        `Failed to query npm registry before publish: ${redactSecrets(viewResult.error.message, secrets)}`,
      );
    }
    if (viewResult?.status === 0 && parseViewVersionMatch(viewResult.stdout, version)) {
      const result = {
        status: 'skipped',
        name,
        version,
        distTag,
        registryOrigin,
        provenance: useProvenance,
      };
      writeStepSummary(summaryPath, result);
      return result;
    }
    if (viewResult?.status !== 0 && !isPackageVersionNotFoundResult(viewResult)) {
      const detail = redactSecrets(
        (viewResult?.stderr || viewResult?.stdout || '').trim(),
        secrets,
      );
      throw new Error(
        `Failed to query npm registry before publish (exit ${viewResult?.status ?? 'unknown'}): ${detail}`,
      );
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
      ...userconfigArgs,
      ...(useProvenance ? ['--provenance'] : []),
      ...(dryRun ? ['--dry-run'] : []),
    ];

    const publishResult = spawn(runner.command, publishArgs, {
      cwd: resolvedDir,
      encoding: 'utf8',
      shell: false,
      env,
    });
    if (publishResult?.error || publishResult?.status !== 0) {
      const detail = redactSecrets(
        (publishResult?.stderr || publishResult?.stdout || publishResult?.error?.message || '').trim(),
        secrets,
      );
      throw new Error(
        `npm publish failed (${publishResult?.status ?? 'spawn'}): ${detail}`,
      );
    }

    const result = {
      status: dryRun ? 'dry-run' : 'published',
      name,
      version,
      distTag,
      registryOrigin,
      provenance: useProvenance,
    };
    writeStepSummary(summaryPath, result);
    return result;
  } finally {
    if (tempDir) {
      rmSync(tempDir, { recursive: true, force: true });
    }
  }
}

function parseBooleanFlag(value) {
  const norm = String(value ?? '').trim().toLowerCase();
  return norm === 'true' || norm === '1' || norm === 'yes';
}

function runCli(argv = process.argv.slice(2), env = process.env) {
  let packageDir = join(defaultRootDir, DEFAULT_PACK_OUT_REL);
  let distTagOverride = env.PKGSTEWARD_NPM_DIST_TAG ?? 'auto';
  let dryRun = parseBooleanFlag(env.PKGSTEWARD_NPM_DRY_RUN);
  let releaseTag = env.PKGSTEWARD_RELEASE_TAG ?? '';
  let provenance = 'auto';

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--') continue;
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
    } else if (arg === '--provenance') {
      provenance = true;
    } else if (arg === '--no-provenance') {
      provenance = false;
    } else {
      throw new Error(`Unknown argument "${arg}".`);
    }
  }

  const outcome = publishNpmPackage({
    packageDir,
    distTagOverride,
    dryRun,
    releaseTag,
    provenance,
    env,
  });
  console.log(
    `[npm-publish] ${outcome.status.toUpperCase()} ${outcome.name}@${outcome.version} (tag=${outcome.distTag}, provenance=${outcome.provenance}) -> ${outcome.registryOrigin}`,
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
    ? normalizeEntryPath(process.argv[1]).toLowerCase() ===
      normalizeEntryPath(fileURLToPath(import.meta.url)).toLowerCase()
    : normalizeEntryPath(process.argv[1]) ===
      normalizeEntryPath(fileURLToPath(import.meta.url)));

if (isMainModule) {
  try {
    runCli();
  } catch (error) {
    console.error(
      `[npm-publish] ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exit(1);
  }
}
