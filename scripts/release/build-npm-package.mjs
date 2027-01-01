#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir, hostname, tmpdir, userInfo } from 'node:os';
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPkgStewardDefaults, PKGSTEWARD_DEFAULTS } from '../runtime/defaults-loader.mjs';
import { readRootPackageVersion } from './sync-version.mjs';

const scriptsDir = dirname(fileURLToPath(import.meta.url));
const defaultRootDir = join(scriptsDir, '..', '..');

export const PACKAGE_NAME = PKGSTEWARD_DEFAULTS.runtime.packageName;
export const CLI_ALIAS = PKGSTEWARD_DEFAULTS.runtime.cliAlias;
export const DEFAULT_PACK_OUT_REL = join('dist', 'npm-package');
export const DEFAULT_GITHUB_PACK_OUT_REL = join('dist', 'github-package');
export const SUPPORTED_PUBLISH_REGISTRIES = Object.freeze(['npm', 'github']);
export const TARGET_OS = [...PKGSTEWARD_DEFAULTS.runtime.targetOs];
export const TARGET_ENGINES = { node: PKGSTEWARD_DEFAULTS.runtime.supportedNodeRange };

function readEndpointsConfig(rootDir = defaultRootDir) {
  return loadPkgStewardDefaults(rootDir).endpoints;
}

function extractRepoSlugFromManifest(manifest, expectedGithubHost) {
  const raw =
    typeof manifest?.repository === 'string'
      ? manifest.repository
      : typeof manifest?.repository?.url === 'string'
        ? manifest.repository.url
        : '';
  const clean = raw.trim().replace(/^git\+/, '').replace(/\.git$/i, '');
  if (!clean) return null;
  if (/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(clean)) return clean;
  try {
    const parsed = new URL(clean);
    if (parsed.hostname.toLowerCase() !== expectedGithubHost) return null;
    const pathnameSlug = parsed.pathname.replace(/^\/+|\/+$/g, '');
    return /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(pathnameSlug) ? pathnameSlug : null;
  } catch {
    return null;
  }
}

function parseCleanHttpsUrlObject(rawValue, fieldName, { rootPathOnly = false } = {}) {
  const trimmed = String(rawValue ?? '').trim();
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid ${fieldName} in configuration.`);
  }
  if (
    parsed.protocol !== 'https:' ||
    !parsed.hostname ||
    parsed.username !== '' ||
    parsed.password !== '' ||
    trimmed.includes('?') ||
    trimmed.includes('#') ||
    parsed.search !== '' ||
    parsed.hash !== '' ||
    (rootPathOnly && parsed.pathname !== '/')
  ) {
    throw new Error(
      `Invalid ${fieldName}: expected a clean https:// ${rootPathOnly ? 'origin' : 'URL'}.`,
    );
  }
  return parsed;
}

function parseCleanHttpsOrigin(rawOrigin, fieldName) {
  return parseCleanHttpsUrlObject(rawOrigin, fieldName, { rootPathOnly: true });
}

function parseCleanHttpsUrl(rawUrl, fieldName) {
  return parseCleanHttpsUrlObject(rawUrl, fieldName, { rootPathOnly: false }).href;
}

export function resolveRepoGithubUrls(rootDir = defaultRootDir, rootManifestOverride) {
  const endpoints = readEndpointsConfig(rootDir);
  const homepageUrl = parseCleanHttpsUrl(endpoints.homepageUrl, 'endpoints.homepageUrl');
  const githubOrigin = parseCleanHttpsOrigin(endpoints.githubOrigin, 'endpoints.githubOrigin').origin;
  const githubRawOrigin = parseCleanHttpsOrigin(endpoints.githubRawOrigin, 'endpoints.githubRawOrigin').origin;
  const githubPackagesUrl = parseCleanHttpsOrigin(
    endpoints.githubPackagesRegistryOrigin,
    'endpoints.githubPackagesRegistryOrigin',
  );
  const githubHost = new URL(githubOrigin).hostname.toLowerCase();
  const rootManifest = rootManifestOverride?.repository
    ? rootManifestOverride
    : readJson(join(defaultRootDir, 'package.json'));
  const slug = extractRepoSlugFromManifest(rootManifest, githubHost);
  if (!slug) {
    throw new Error('Could not resolve repository slug from root package.json.');
  }
  const [repoOwner, repoName] = slug.split('/');
  return {
    repoSlug: slug,
    repoOwner,
    repoName,
    repoWebUrl: `${githubOrigin}/${slug}`,
    repoRawUrl: `${githubRawOrigin}/${slug}/main`,
    githubPackagesRegistryOrigin: githubPackagesUrl.origin,
    homepageUrl,
  };
}

export const WEB_BUILD_BUNDLED_DEPENDENCIES = new Set([
  'class-variance-authority',
  'cn',
  'lucide-react',
  'next-intl',
  'next-themes',
  'radix-ui',
  'sonner',
  'tw-animate-css',
]);

export const FORBIDDEN_PUBLISHED_DEPENDENCIES = new Set([
  'node-pty',
  '@nestjs/swagger',
  'swagger-ui-dist',
  '@scarf/scarf',
  'next-intl',
  '@parcel/watcher',
  '@swc/core',
  '@yarnpkg/lockfile',
]);

export const PERMISSIVE_OSI_LICENSES = new Set([
  'MIT',
  'ISC',
  'Apache-2.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  '0BSD',
]);

export const RUNTIME_SCRIPTS = Object.freeze([
  'runtime/defaults-loader.mjs',
  'runtime/port-resolver.mjs',
  'runtime/loopback-browser.mjs',
  'runtime/package-manager.mjs',
  'runtime/update-check.mjs',
  'runtime/self-update.mjs',
  'cli/console-ui.mjs',
  'cli/setup-wizard.mjs',
  'cli/cli-workspace.mjs',
  'cli/cli-commands.mjs',
  'cli/commands/shared.mjs',
  'cli/commands/doctor.mjs',
  'cli/commands/inspect.mjs',
  'cli/commands/scan.mjs',
  'cli/commands/disk.mjs',
  'cli/commands/config.mjs',
  'cli/commands/update.mjs',
  'cli/commands/completion.mjs',
  'cli/cli-clean.mjs',
]);

const API_SKIP_FILES_RE = /(?:\.map|\.d\.ts|\.tsbuildinfo|\.test\.[^/]+|\.spec\.[^/]+)$/i;
const WEB_SKIP_TOP_DIRS = new Set(['dev', 'cache', 'types', 'diagnostics', 'build']);
const WEB_SKIP_FILE_NAMES = new Set(['trace', 'trace-build', '.previewinfo', '.rscinfo']);
const WEB_SKIP_FILES_RE = /(?:\.map|\.nft\.json|\.tsbuildinfo)$/i;
const BINARY_EXT_RE = /\.(?:png|jpg|jpeg|webp|gif|ico|woff|woff2|ttf|eot|otf|webm|mp4|zip|tgz|gz)$/i;
const IMAGE_EXT_RE = /\.(?:svg|png|jpg|jpeg|webp|gif|ico)(?:[?#].*)?$/i;

const LEGAL_OR_DOC_ROOT_FILES = new Set([
  'package.json',
  'LICENSE',
  'README.md',
  'CHANGELOG.md',
  'THIRD_PARTY_NOTICES.md',
]);

const FORBIDDEN_PATH_RE =
  /(?:^|\/)(?:\.git|\.env(?:\.[^/]+)?|node_modules|__tests__|CLAUDE\.md|AGENTS\.md|PROGRESS\.md|PROJECT_BRIEF\.md|design\.md|docs\/ai-team|docs\/plans|\.claude|\.codex|trace|trace-build|\.previewinfo|\.rscinfo)$|(?:\.map|\.d\.ts|\.tsbuildinfo|\.nft\.json|\.test\.[^/]+|\.spec\.[^/]+)$/i;

const SOURCE_MAP_COMMENT_RE = /(?:\r?\n)?\/\/# sourceMappingURL=[^\r\n]*\s*$/;

function readJson(filePath) {
  return JSON.parse(readFileSync(filePath, 'utf8'));
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function oneLineText(value) {
  return String(value ?? '').replace(/[\r\n]+/g, ' ').trim();
}

function escapeMarkdownCell(value) {
  return oneLineText(value).replace(/[\\|]/g, '\\$&');
}

function formatBundledAuthorName(author) {
  const raw =
    typeof author === 'string'
      ? author
      : typeof author?.name === 'string'
        ? author.name
        : '';
  const stripped = raw.split(/[<(]/, 1)[0];
  return escapeMarkdownCell(stripped) || '—';
}

function extractPackageSpdxLicense(pkgManifest) {
  if (typeof pkgManifest?.license === 'string' && pkgManifest.license.trim()) {
    return pkgManifest.license.trim();
  }
  if (typeof pkgManifest?.license?.type === 'string' && pkgManifest.license.type.trim()) {
    return pkgManifest.license.type.trim();
  }
  return null;
}

function isWithinDirectoryPath(candidateReal, baseReal) {
  const rel = relative(baseReal, candidateReal);
  return Boolean(rel) && !rel.startsWith('..') && !isAbsolute(rel);
}

/**
 * Builds THIRD_PARTY_NOTICES.md scoped strictly to permissive OSI-approved UI dependencies compiled into `web/.next/`.
 */
export function buildBundledThirdPartyNotices({
  rootDir = defaultRootDir,
  webManifest,
  repoUrls,
} = {}) {
  const resolvedRoot = resolve(rootDir);
  const effectiveRepoUrls = repoUrls ?? resolveRepoGithubUrls(resolvedRoot);
  const endpoints = readEndpointsConfig(resolvedRoot);
  const npmWebHosts = Array.isArray(endpoints?.npmWebHosts)
    ? endpoints.npmWebHosts.map((host) => String(host).trim().toLowerCase()).filter(Boolean)
    : [];
  const preferredNpmWebHost = npmWebHosts.find((host) => host.startsWith('www.')) ?? npmWebHosts[0];
  if (!preferredNpmWebHost) {
    throw new Error('Missing endpoints.npmWebHosts in pkgsteward.defaults.json.');
  }
  const npmWebOrigin = `https://${preferredNpmWebHost}`;

  const webDeps = webManifest?.dependencies && typeof webManifest.dependencies === 'object' ? webManifest.dependencies : {};
  const bundledNames = Object.keys(webDeps)
    .filter((pkgName) => WEB_BUILD_BUNDLED_DEPENDENCIES.has(pkgName))
    .sort((a, b) => a.localeCompare(b, 'en'));

  const webNodeModulesDir = join(resolvedRoot, 'apps', 'web', 'node_modules');
  const hasWebNodeModules = existsSync(webNodeModulesDir);
  const realRootDir = hasWebNodeModules ? realpathSync(resolvedRoot) : null;

  const rows = [];
  for (const pkgName of bundledNames) {
    const declaredVersion = String(webDeps[pkgName] ?? '').trim().replace(/^[\^~]/, '') || '—';
    let version = declaredVersion;
    let license = 'Permissive (see upstream package)';
    let author = '—';
    let homepage = `${npmWebOrigin}/package/${pkgName}`;

    if (hasWebNodeModules && realRootDir) {
      const candidateManifestPath = join(webNodeModulesDir, ...pkgName.split('/'), 'package.json');
      let manifestStat = null;
      try {
        manifestStat = lstatSync(candidateManifestPath);
      } catch (error) {
        if (error?.code !== 'ENOENT') throw error;
      }
      if (manifestStat) {
        if (manifestStat.isSymbolicLink() || !manifestStat.isFile()) {
          throw new Error(`Unsafe non-regular package manifest at "${candidateManifestPath}".`);
        }
        const realManifestPath = realpathSync(candidateManifestPath);
        if (!isWithinDirectoryPath(realManifestPath, realRootDir)) {
          throw new Error(`Bundled dependency manifest "${pkgName}" resolves outside repository root.`);
        }
        const pkgJson = readJson(realManifestPath);
        const resolvedLicense = extractPackageSpdxLicense(pkgJson);
        if (!resolvedLicense || !PERMISSIVE_OSI_LICENSES.has(resolvedLicense)) {
          throw new Error(
            `Bundled web dependency "${pkgName}" declares non-permissive or unrecognized license "${resolvedLicense ?? 'missing'}".`,
          );
        }
        if (typeof pkgJson?.version === 'string' && pkgJson.version.trim()) {
          version = pkgJson.version.trim();
        }
        license = resolvedLicense;
        author = formatBundledAuthorName(pkgJson?.author);
        if (typeof pkgJson?.homepage === 'string' && pkgJson.homepage.trim()) {
          homepage = oneLineText(pkgJson.homepage);
        }
      }
    }

    rows.push(
      `| ${escapeMarkdownCell(pkgName)} | ${escapeMarkdownCell(version)} | ${escapeMarkdownCell(license)} | ${author} | ${escapeMarkdownCell(homepage)} |`,
    );
  }

  const lines = [
    '# Third-party notices',
    '',
    'PkgSteward is Copyright (c) 2026 LianHarman (LienThuan04), released under the [MIT License](LICENSE).',
    '',
    '## Compiled web assets bundled in this archive',
    '',
    'The permissive OSI-approved front-end packages listed below (including their permissive UI runtime dependencies) are compiled into the prebuilt web assets (`web/.next/`) inside this package tarball:',
    '',
    '| Package | Version | License | Author | Homepage |',
    '|---|---|---|---|---|',
    ...(rows.length > 0 ? rows : ['| (none) | — | — | — | — |']),
    '',
    '## External runtime dependencies',
    '',
    'Runtime dependencies declared in `package.json` are installed separately by your package manager under their own upstream licenses and `LICENSE` files.',
    `For the full workspace dependency inventory and release CycloneDX 1.5 SBOM, see [${effectiveRepoUrls.repoSlug}/THIRD_PARTY_NOTICES.md](${effectiveRepoUrls.repoWebUrl}/blob/main/THIRD_PARTY_NOTICES.md) and the GitHub Releases page.`,
    '',
  ];

  return lines.join('\n');
}

/**
 * Merges runtime dependencies from API and Web manifests, omitting Web packages already bundled at build time
 * into `.next/`, rejecting version conflicts, and blocking build-time/telemetry/native PTY packages.
 */
export function mergeRuntimeDependencies(apiManifest, webManifest) {
  const merged = new Map();
  const sources = [
    ['apps/api', apiManifest?.dependencies ?? {}, new Set()],
    ['apps/web', webManifest?.dependencies ?? {}, WEB_BUILD_BUNDLED_DEPENDENCIES],
  ];
  for (const [label, source, bundled] of sources) {
    for (const [pkg, version] of Object.entries(source)) {
      if (pkg === 'node-pty') {
        throw new Error(`${label} declares "node-pty" in hard dependencies; move it to optionalDependencies.`);
      }
      if (bundled.has(pkg)) continue;
      if (FORBIDDEN_PUBLISHED_DEPENDENCIES.has(pkg)) {
        throw new Error(
          `${label} declares forbidden runtime dependency "${pkg}" for published CLI packaging.`,
        );
      }
      if (merged.has(pkg) && merged.get(pkg) !== version) {
        throw new Error(
          `Conflicting runtime dependency version for "${pkg}": ${merged.get(pkg)} vs ${version}`,
        );
      }
      merged.set(pkg, version);
    }
  }
  return Object.fromEntries([...merged.entries()].sort(([a], [b]) => a.localeCompare(b, 'en')));
}

/**
 * Rewrites repository-relative markdown and HTML links to absolute repository URLs for registry package pages.
 */
export function rewriteReadmeForNpm(
  markdown,
  {
    webBase,
    rawBase,
  } = {},
) {
  const resolvedDefaults = webBase && rawBase ? null : resolveRepoGithubUrls();
  const effectiveWebBase = webBase ?? `${resolvedDefaults.repoWebUrl}/blob/main`;
  const effectiveRawBase = rawBase ?? resolvedDefaults.repoRawUrl;
  const resolveTarget = (rawTarget) => {
    const trimmed = String(rawTarget).trim();
    if (
      !trimmed ||
      trimmed.startsWith('#') ||
      /^(?:https?:|mailto:|data:)/i.test(trimmed)
    ) {
      return trimmed;
    }
    const clean = trimmed.replace(/^\.\//, '');
    if (IMAGE_EXT_RE.test(clean)) {
      return `${effectiveRawBase}/${clean}`;
    }
    return `${effectiveWebBase}/${clean}`;
  };

  return String(markdown)
    .replace(/(\]\()([^)\s]+)(\))/g, (_m, open, target, close) => `${open}${resolveTarget(target)}${close}`)
    .replace(/(<img\b[^>]*\bsrc=")([^"]+)(")/gi, (_m, open, target, close) => `${open}${resolveTarget(target)}${close}`)
    .replace(/(<source\b[^>]*\bsrcset=")([^"]+)(")/gi, (_m, open, targetList, close) => {
      const rewritten = targetList
        .split(',')
        .map((candidate) => {
          const trimmed = candidate.trim();
          if (!trimmed) return candidate;
          const parts = trimmed.split(/\s+/);
          parts[0] = resolveTarget(parts[0]);
          return parts.join(' ');
        })
        .join(', ');
      return `${open}${rewritten}${close}`;
    });
}

/**
 * Normalizes and validates the target package registry identifier.
 */
export function normalizePublishRegistry(registry = 'npm') {
  const normalized = typeof registry === 'string' ? registry.trim().toLowerCase() : '';
  if (!SUPPORTED_PUBLISH_REGISTRIES.includes(normalized)) {
    throw new Error(
      `Unsupported publish registry "${registry}". Expected one of: ${SUPPORTED_PUBLISH_REGISTRIES.join(', ')}.`,
    );
  }
  return normalized;
}

/**
 * Resolves the target package name and optional publishConfig for the selected registry.
 */
export function resolvePublishedPackageTarget({ registry = 'npm', repoUrls } = {}) {
  const normalizedRegistry = normalizePublishRegistry(registry);
  if (normalizedRegistry === 'npm') {
    return {
      registry: 'npm',
      packageName: PACKAGE_NAME,
      publishConfig: undefined,
    };
  }

  const ownerScope = String(repoUrls?.repoOwner ?? '').trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9._-]*$/.test(ownerScope)) {
    throw new Error(
      `Invalid repository owner "${repoUrls?.repoOwner ?? ''}" for scoped GitHub Packages publishing.`,
    );
  }

  const githubPackagesUrl = parseCleanHttpsOrigin(
    repoUrls?.githubPackagesRegistryOrigin,
    'githubPackagesRegistryOrigin',
  );

  return {
    registry: 'github',
    packageName: `@${ownerScope}/${PACKAGE_NAME}`,
    publishConfig: {
      registry: githubPackagesUrl.origin,
    },
  };
}

/**
 * Builds the publishable package.json manifest with strict files allowlist and Node/OS policy.
 */
export function buildPublishedPackageManifest({
  rootManifest,
  apiManifest,
  webManifest,
  hasWebPublic = false,
  registry = 'npm',
  repoUrls = resolveRepoGithubUrls(defaultRootDir, rootManifest),
}) {
  const version = typeof rootManifest?.version === 'string' ? rootManifest.version.trim() : '';
  if (!version) {
    throw new Error('Root package.json must declare a valid version.');
  }

  const target = resolvePublishedPackageTarget({ registry, repoUrls });

  const files = [
    'bin/',
    'scripts/',
    'api/dist/',
    'web/.next/',
    ...(hasWebPublic ? ['web/public/'] : []),
    'web/messages/',
    'web/i18n/',
    'web/next.config.mjs',
    'plugins/',
    'LICENSE',
    'README.md',
    'CHANGELOG.md',
    'THIRD_PARTY_NOTICES.md',
  ];

  const manifest = {
    name: target.packageName,
    version,
    description:
      'Local CLI and web workspace to scan, inspect, measure disk usage, clean, and manage Node.js projects and npm / pnpm / Yarn packages.',
    license: rootManifest.license || 'MIT',
    ...(apiManifest?.author ? { author: apiManifest.author } : {}),
    repository: {
      type: 'git',
      url: `git+${repoUrls.repoWebUrl}.git`,
    },
    bugs: {
      url: `${repoUrls.repoWebUrl}/issues`,
    },
    homepage: parseCleanHttpsUrl(
      repoUrls?.homepageUrl ?? PKGSTEWARD_DEFAULTS.endpoints.homepageUrl,
      'endpoints.homepageUrl',
    ),
    keywords: [
      'pkgsteward',
      CLI_ALIAS,
      'npm',
      'pnpm',
      'yarn',
      'monorepo',
      'node_modules',
      'package-manager',
      'disk-usage',
      'cli',
    ],
    bin: {
      [PACKAGE_NAME]: 'bin/pkgsteward.mjs',
      [CLI_ALIAS]: 'bin/pstw.mjs',
    },
    os: [...TARGET_OS],
    engines: { ...TARGET_ENGINES },
    ...(target.publishConfig ? { publishConfig: target.publishConfig } : {}),
    files,
    dependencies: mergeRuntimeDependencies(apiManifest, webManifest),
  };

  return manifest;
}

/**
 * Strips build-machine absolute paths from Next.js required-server-files manifests.
 */
export function sanitizeNextServerFilesManifest(rawManifest) {
  const clone = structuredClone(rawManifest);
  clone.appDir = '.';
  clone.relativeAppDir = '.';
  if (clone.config && typeof clone.config === 'object') {
    if ('outputFileTracingRoot' in clone.config) clone.config.outputFileTracingRoot = '.';
    if ('repoRoot' in clone.config) clone.config.repoRoot = '.';
    if (clone.config.turbopack && typeof clone.config.turbopack === 'object') {
      if ('root' in clone.config.turbopack) clone.config.turbopack.root = '.';
    }
  }
  if (Array.isArray(clone.files)) {
    clone.files = clone.files.map((item) => String(item).replaceAll('\\', '/'));
  }
  return clone;
}

function copyFilteredTree(srcDir, dstDir, { skipEntry }) {
  mkdirSync(dstDir, { recursive: true });
  for (const entry of readdirSync(srcDir, { withFileTypes: true })) {
    const srcPath = join(srcDir, entry.name);
    const dstPath = join(dstDir, entry.name);
    if (skipEntry(entry, srcPath)) continue;
    if (entry.isDirectory()) {
      copyFilteredTree(srcPath, dstPath, { skipEntry });
    } else if (entry.isFile()) {
      if (entry.name.endsWith('.js')) {
        const cleaned = readFileSync(srcPath, 'utf8').replace(SOURCE_MAP_COMMENT_RE, '\n');
        writeFileSync(dstPath, cleaned, 'utf8');
      } else {
        cpSync(srcPath, dstPath);
      }
    }
  }
}

/**
 * Assembles the self-contained publishable package under `outDir`.
 */
export function assembleNpmPackage({
  rootDir = defaultRootDir,
  outDir,
  registry = 'npm',
  requireBuild = true,
} = {}) {
  const normalizedRegistry = normalizePublishRegistry(registry);
  const effectiveOutDir =
    outDir ??
    join(
      defaultRootDir,
      normalizedRegistry === 'github' ? DEFAULT_GITHUB_PACK_OUT_REL : DEFAULT_PACK_OUT_REL,
    );
  const resolvedRoot = resolve(rootDir);
  const resolvedOut = resolve(effectiveOutDir);
  const version = readRootPackageVersion(resolvedRoot);

  const rootManifest = readJson(join(resolvedRoot, 'package.json'));
  const apiManifest = readJson(join(resolvedRoot, 'apps', 'api', 'package.json'));
  const webManifest = readJson(join(resolvedRoot, 'apps', 'web', 'package.json'));

  const apiDistSrc = join(resolvedRoot, 'apps', 'api', 'dist');
  const webNextSrc = join(resolvedRoot, 'apps', 'web', '.next');
  if (requireBuild) {
    if (!existsSync(join(apiDistSrc, 'main.js'))) {
      throw new Error(`Missing API production build at ${join(apiDistSrc, 'main.js')}. Run "pnpm build" first.`);
    }
    if (!existsSync(join(webNextSrc, 'BUILD_ID'))) {
      throw new Error(`Missing Web production build at ${join(webNextSrc, 'BUILD_ID')}. Run "pnpm build" first.`);
    }
  }

  rmSync(resolvedOut, { recursive: true, force: true });
  mkdirSync(resolvedOut, { recursive: true });

  // 1. CLI entrypoints (LF-normalized + executable mode)
  mkdirSync(join(resolvedOut, 'bin'), { recursive: true });
  for (const binFile of ['pkgsteward.mjs', 'pstw.mjs']) {
    const srcPath = join(resolvedRoot, 'bin', binFile);
    if (!existsSync(srcPath)) continue;
    const binSrc = readFileSync(srcPath, 'utf8').replace(/\r\n/g, '\n');
    const binDst = join(resolvedOut, 'bin', binFile);
    writeFileSync(binDst, binSrc, 'utf8');
    try {
      chmodSync(binDst, 0o755);
    } catch {
      // POSIX permission bits may be a no-op on Windows.
    }
  }

  // 2. Shared runtime helper scripts
  mkdirSync(join(resolvedOut, 'scripts'), { recursive: true });
  for (const scriptRelPath of RUNTIME_SCRIPTS) {
    const src = join(resolvedRoot, 'scripts', scriptRelPath);
    if (existsSync(src)) {
      const dst = join(resolvedOut, 'scripts', scriptRelPath);
      mkdirSync(dirname(dst), { recursive: true });
      cpSync(src, dst);
    }
  }

  // 3. Backend compiled output (excluding maps, types, tests, tsbuildinfo)
  if (existsSync(apiDistSrc)) {
    copyFilteredTree(apiDistSrc, join(resolvedOut, 'api', 'dist'), {
      skipEntry: (entry, full) => {
        if (entry.isDirectory()) return entry.name === '__fixtures__';
        return API_SKIP_FILES_RE.test(full);
      },
    });
  }

  // 4. Web compiled Next.js output (excluding dev/cache/types/diagnostics/build/maps/trace)
  const webDst = join(resolvedOut, 'web');
  mkdirSync(webDst, { recursive: true });
  if (existsSync(webNextSrc)) {
    copyFilteredTree(webNextSrc, join(webDst, '.next'), {
      skipEntry: (entry, full) => {
        const rel = relative(webNextSrc, full).replaceAll('\\', '/');
        const topSeg = rel.split('/')[0];
        if (entry.isDirectory()) {
          return WEB_SKIP_TOP_DIRS.has(topSeg) || entry.name === 'cache';
        }
        return WEB_SKIP_FILE_NAMES.has(entry.name) || WEB_SKIP_FILES_RE.test(entry.name);
      },
    });

    const reqServerJsonPath = join(webDst, '.next', 'required-server-files.json');
    if (existsSync(reqServerJsonPath)) {
      const scrubbed = sanitizeNextServerFilesManifest(readJson(reqServerJsonPath));
      writeFileSync(reqServerJsonPath, `${JSON.stringify(scrubbed, null, 2)}\n`, 'utf8');
      writeFileSync(
        join(webDst, '.next', 'required-server-files.js'),
        `self.__SERVER_FILES_MANIFEST=${JSON.stringify(scrubbed, null, 2)}\n`,
        'utf8',
      );
    }
  }

  // 5. Web runtime config (production security headers without build-time next-intl/plugin), i18n, messages, and optional public assets
  for (const rel of ['messages', 'i18n']) {
    const src = join(resolvedRoot, 'apps', 'web', rel);
    if (existsSync(src)) {
      cpSync(src, join(webDst, rel), { recursive: true });
    }
  }
  if (existsSync(join(resolvedRoot, 'apps', 'web', 'next.config.ts'))) {
    writeFileSync(
      join(webDst, 'next.config.mjs'),
      [
        'export default {',
        '  async headers() {',
        '    return [',
        '      {',
        '        source: "/:path*",',
        '        headers: [',
        '          { key: "Content-Security-Policy", value: "frame-ancestors \'none\'" },',
        '          { key: "X-Frame-Options", value: "DENY" },',
        '        ],',
        '      },',
        '    ];',
        '  },',
        '};',
        '',
      ].join('\n'),
      'utf8',
    );
  }
  const webPublicSrc = join(resolvedRoot, 'apps', 'web', 'public');
  const hasWebPublic = existsSync(webPublicSrc) && readdirSync(webPublicSrc).length > 0;
  if (hasWebPublic) {
    cpSync(webPublicSrc, join(webDst, 'public'), { recursive: true });
  }

  // 6. Bundled plugins harness (runtime CLI, schema, lib, bundled packages)
  const pluginsSrc = join(resolvedRoot, 'apps', 'plugins');
  const pluginsDst = join(resolvedOut, 'plugins');
  mkdirSync(pluginsDst, { recursive: true });
  for (const item of [PKGSTEWARD_DEFAULTS.pluginsHarness.catalogFileName, 'cli', 'lib', 'packages', 'schema']) {
    const src = join(pluginsSrc, item);
    if (!existsSync(src)) continue;
    if (statSync(src).isFile()) {
      cpSync(src, join(pluginsDst, item));
    } else {
      copyFilteredTree(src, join(pluginsDst, item), {
        skipEntry: (entry) => entry.name === '__tests__' || entry.name === 'node_modules',
      });
    }
  }

  // 7. Legal docs & npmjs-ready README
  for (const doc of ['LICENSE', 'CHANGELOG.md']) {
    const src = join(resolvedRoot, doc);
    if (existsSync(src)) {
      cpSync(src, join(resolvedOut, doc));
    }
  }
  const repoUrls = resolveRepoGithubUrls(resolvedRoot, rootManifest);
  writeFileSync(
    join(resolvedOut, 'THIRD_PARTY_NOTICES.md'),
    buildBundledThirdPartyNotices({
      rootDir: resolvedRoot,
      webManifest,
      repoUrls,
    }),
    'utf8',
  );
  const rawReadme = readFileSync(join(resolvedRoot, 'README.md'), 'utf8');
  writeFileSync(
    join(resolvedOut, 'README.md'),
    rewriteReadmeForNpm(rawReadme, {
      webBase: `${repoUrls.repoWebUrl}/blob/main`,
      rawBase: repoUrls.repoRawUrl,
    }),
    'utf8',
  );

  // 8. Final publishable manifest
  const manifest = buildPublishedPackageManifest({
    rootManifest: { ...rootManifest, version },
    apiManifest,
    webManifest,
    hasWebPublic,
    registry: normalizedRegistry,
    repoUrls,
  });
  writeFileSync(join(resolvedOut, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

  return {
    outDir: resolvedOut,
    version,
    registry: normalizedRegistry,
    manifest,
  };
}

/**
 * Scans every file path and UTF-8 content inside an unpacked package directory for leaks or dev artifacts.
 */
export function scanDirectoryForLeaks(
  targetDir,
  {
    repoRoot = defaultRootDir,
    homeDir = homedir(),
    username = userInfo().username,
    host = hostname(),
    allowOwnerHandleFiles = new Set(),
  } = {},
) {
  const root = resolve(targetDir);
  const violations = [];

  const pathPatterns = [];
  for (const raw of [repoRoot, homeDir]) {
    if (!raw || typeof raw !== 'string') continue;
    const norm = resolve(raw);
    const variants = new Set([
      norm,
      norm.replaceAll('\\', '/'),
      norm.replaceAll('\\', '\\\\'),
    ]);
    for (const v of variants) {
      if (v.length >= 6) {
        pathPatterns.push({ label: 'local path', re: new RegExp(escapeRegExp(v), 'i') });
      }
    }
  }

  const fixedRules = [
    { label: 'Windows personal path', re: /[A-Za-z]:(?:\\|\\\\|\/)(?:Users|Coding|Documents and Settings)(?:\\|\\\\|\/)/i },
    { label: 'macOS home path', re: /\/Users\/(?!user(?:\/|$)|example(?:\/|$)|<)[^/\s"'<>`]+\// },
    { label: 'Linux home path', re: /\/home\/(?!user(?:\/|$)|example(?:\/|$)|<)[^/\s"'<>`]+\// },
    { label: 'personal email', re: /lienthuan2004/i },
    { label: 'GitHub PAT token', re: /\b(?:ghp|gho|ghu|ghs)_[A-Za-z0-9]{20,}\b|\bgithub_pat_[A-Za-z0-9_]{20,}\b/ },
    { label: 'npm token', re: /\bnpm_[A-Za-z0-9]{20,}\b/ },
    { label: 'AWS access key', re: /\bAKIA[0-9A-Z]{16}\b/ },
    { label: 'OpenAI/sk token', re: /\bsk-[A-Za-z0-9]{20,}\b/ },
    { label: 'private key header', re: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
    { label: 'internal workflow marker', re: /(?:docs\/ai-team|graphify-out|CLAUDE\.md|AGENTS\.md|supermemory)/ },
  ];

  if (username && username.length >= 4 && !['root', 'node', 'user', 'test', 'runner', 'admin'].includes(username.toLowerCase())) {
    fixedRules.push({
      label: 'machine username',
      re: new RegExp(`(?<![a-z0-9_])${escapeRegExp(username)}(?![a-z0-9_])`, 'i'),
    });
  }
  if (host && host.length >= 4 && !['localhost', 'windows', 'runner'].includes(host.toLowerCase())) {
    fixedRules.push({
      label: 'machine hostname',
      re: new RegExp(`(?<![a-z0-9_])${escapeRegExp(host)}(?![a-z0-9_])`, 'i'),
    });
  }

  const codeOnlyHandleRe = /(?:lienthuan04|lianharmandev|lianharman)/i;

  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const abs = join(dir, entry.name);
      const rel = relative(root, abs).replaceAll('\\', '/');
      if (FORBIDDEN_PATH_RE.test(rel)) {
        violations.push({ path: rel, reason: 'forbidden packaged path' });
        if (entry.isDirectory()) continue;
      }
      if (entry.isDirectory()) {
        walk(abs);
        continue;
      }
      if (!entry.isFile() || BINARY_EXT_RE.test(entry.name)) continue;

      const text = readFileSync(abs, 'utf8');
      for (const rule of [...pathPatterns, ...fixedRules]) {
        if (rule.re.test(text)) {
          violations.push({ path: rel, reason: `disallowed content (${rule.label})` });
        }
      }
      if (
        !LEGAL_OR_DOC_ROOT_FILES.has(rel) &&
        !allowOwnerHandleFiles.has(rel) &&
        codeOnlyHandleRe.test(text)
      ) {
        violations.push({ path: rel, reason: 'disallowed owner handle in runtime asset' });
      }
    }
  };

  walk(root);
  return violations;
}

/**
 * Resolves the active npm CLI entrypoint using process.execPath / npm_execpath for shell-free invocation.
 */
export function resolveNpmCliRunner() {
  const envExec = process.env.npm_execpath;
  if (envExec && /npm-cli\.js$/i.test(envExec) && existsSync(envExec)) {
    return { command: process.execPath, prefixArgs: [envExec] };
  }
  const execDir = dirname(process.execPath);
  for (const candidate of [
    join(execDir, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    resolve(execDir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
  ]) {
    if (existsSync(candidate)) {
      return { command: process.execPath, prefixArgs: [candidate] };
    }
  }
  return {
    command: process.platform === 'win32' ? 'npm.cmd' : 'npm',
    prefixArgs: [],
  };
}

/**
 * Extracts a `.tgz` archive using relative paths from the tarball directory so GNU tar on Windows Git Bash
 * does not interpret drive-letter colons as remote hosts, while staying compatible with bsdtar.
 */
export function extractTarball({ tgzPath, extractDir, tarCommand = 'tar', spawn = spawnSync }) {
  const resolvedTgz = resolve(tgzPath);
  const resolvedExtract = resolve(extractDir);
  const tgzDir = dirname(resolvedTgz);
  const tgzFile = basename(resolvedTgz);
  const relExtract = relative(tgzDir, resolvedExtract).replaceAll('\\', '/') || '.';

  if (tgzFile.includes(':') || relExtract.includes(':')) {
    throw new Error(
      `extractDir (${resolvedExtract}) must share the same drive/root as tarball (${resolvedTgz}) for portable tar extraction.`,
    );
  }

  mkdirSync(resolvedExtract, { recursive: true });

  const untar = spawn(tarCommand, ['-xzf', tgzFile, '-C', relExtract], {
    cwd: tgzDir,
    encoding: 'utf8',
    shell: false,
  });
  if (untar.error || untar.status !== 0) {
    const detail = (untar.stderr || untar.stdout || untar.error?.message || '').trim();
    throw new Error(`tar extract failed (${untar.status ?? 'spawn'}): ${detail}`);
  }
}

/**
 * Packs `outDir` into a `.tgz`, unpacks it completely, and runs `scanDirectoryForLeaks` across every extracted file.
 */
export function packAndVerifyTarball({
  outDir,
  packDir,
  keepArtifacts = false,
  tarCommand = 'tar',
  repoRoot = defaultRootDir,
  homeDir = homedir(),
  username = userInfo().username,
  host = hostname(),
}) {
  const resolvedOut = resolve(outDir);
  const resolvedPack = packDir ? resolve(packDir) : mkdtempSync(join(tmpdir(), 'pkgsteward-pack-verify-'));
  const extractDir = join(resolvedPack, 'extracted');
  mkdirSync(extractDir, { recursive: true });

  try {
    const runner = resolveNpmCliRunner();
    const packResult = spawnSync(
      runner.command,
      [...runner.prefixArgs, 'pack', '--json', '--pack-destination', resolvedPack],
      { cwd: resolvedOut, encoding: 'utf8', shell: false },
    );
    if (packResult.error || packResult.status !== 0) {
      const detail = (packResult.stderr || packResult.stdout || packResult.error?.message || '').trim();
      throw new Error(`npm pack failed (${packResult.status ?? 'spawn'}): ${detail}`);
    }

    let tgzName;
    try {
      const parsed = JSON.parse(packResult.stdout);
      tgzName = Array.isArray(parsed) ? parsed[0]?.filename : parsed?.filename;
    } catch {
      const fallback = readdirSync(resolvedPack).find((f) => f.endsWith('.tgz'));
      tgzName = fallback;
    }
    if (!tgzName) {
      throw new Error('npm pack did not report an output tarball filename.');
    }
    const tgzPath = join(resolvedPack, basename(tgzName));
    if (!existsSync(tgzPath)) {
      throw new Error(`Packed tarball missing at ${tgzPath}`);
    }

    extractTarball({ tgzPath, extractDir, tarCommand });

    const unpackedPkgDir = join(extractDir, 'package');
    const violations = scanDirectoryForLeaks(unpackedPkgDir, { repoRoot, homeDir, username, host });
    return {
      ok: violations.length === 0,
      tgzPath,
      unpackedPkgDir,
      violations,
      keepArtifacts,
    };
  } finally {
    if (!keepArtifacts && !packDir) {
      rmSync(resolvedPack, { recursive: true, force: true });
    }
  }
}

function runCli(argv = process.argv.slice(2)) {
  const pack = argv.includes('--pack');
  const verify = argv.includes('--verify');
  let explicitOutDir = null;
  let rawRegistry = 'npm';

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--out') {
      if (!argv[i + 1]) {
        throw new Error('Missing value for --out.');
      }
      explicitOutDir = resolve(argv[i + 1]);
      i += 1;
    } else if (arg.startsWith('--out=')) {
      explicitOutDir = resolve(arg.slice('--out='.length));
    } else if (arg === '--registry') {
      if (!argv[i + 1]) {
        throw new Error('Missing value for --registry.');
      }
      rawRegistry = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--registry=')) {
      rawRegistry = arg.slice('--registry='.length);
    }
  }

  const registry = normalizePublishRegistry(rawRegistry);
  const outDir =
    explicitOutDir ??
    join(
      defaultRootDir,
      registry === 'github' ? DEFAULT_GITHUB_PACK_OUT_REL : DEFAULT_PACK_OUT_REL,
    );

  const built = assembleNpmPackage({
    rootDir: defaultRootDir,
    outDir,
    registry,
    requireBuild: true,
  });
  console.log(`[build-npm-package] Assembled ${built.manifest.name}@${built.version} -> ${built.outDir}`);

  if (pack || verify) {
    const check = packAndVerifyTarball({ outDir: built.outDir, keepArtifacts: false, repoRoot: defaultRootDir });
    if (!check.ok) {
      console.error(`[build-npm-package] Leak scan FAILED (${check.violations.length} violation(s)):`);
      for (const v of check.violations) {
        console.error(`  - ${v.path}: ${v.reason}`);
      }
      process.exit(1);
    }
    console.log('[build-npm-package] Packed tarball content scan OK (0 leaks).');
  }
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
    console.error(`[build-npm-package] ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}
