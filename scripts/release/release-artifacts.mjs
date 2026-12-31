#!/usr/bin/env node
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_PACK_OUT_REL,
  packAndVerifyTarball,
  scanDirectoryForLeaks,
} from './build-npm-package.mjs';
import { validateReleaseTagMatchesVersion } from './github-packages-publish.mjs';

const defaultRootDir = resolve(fileURLToPath(new URL('../..', import.meta.url)));

export const DEFAULT_RELEASE_ASSETS_OUT_REL = join('dist', 'release-assets');

const NPM_PACKAGE_NAME_RE = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/i;
const SEMVER_VERSION_RE =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const SHA256_HEX_RE = /^[a-f0-9]{64}$/i;
const UNSAFE_FILENAME_RE = /[\s\x00-\x1f\x7f/\\:]/;

/**
 * Encodes an npm package name and version into a canonical Package URL (purl).
 */
export function encodeNpmPurl(name, version) {
  const cleanName = typeof name === 'string' ? name.trim() : '';
  if (!NPM_PACKAGE_NAME_RE.test(cleanName)) {
    throw new Error(`Invalid npm package name "${name ?? ''}" for PURL generation.`);
  }
  const cleanVersion = typeof version === 'string' ? version.trim() : '';
  if (!cleanVersion || /[\s\x00-\x1f\x7f]/.test(cleanVersion)) {
    throw new Error(`Invalid package version "${version ?? ''}" for PURL generation.`);
  }
  const encodedName = cleanName.startsWith('@') ? `%40${cleanName.slice(1)}` : cleanName;
  return `pkg:npm/${encodedName}@${cleanVersion}`;
}

/**
 * Computes the lowercase SHA-256 hex digest of a file on disk.
 */
export function computeFileSha256(filePath) {
  const resolved = resolve(filePath);
  return createHash('sha256').update(readFileSync(resolved)).digest('hex');
}

/**
 * Formats sorted GNU sha256sum entries after validating basenames and 64-char hex digests.
 */
export function formatSha256Sums(entries) {
  if (!Array.isArray(entries) || entries.length === 0) {
    throw new Error('At least one checksum entry is required.');
  }

  const normalized = entries.map((entry) => {
    const filename = typeof entry?.filename === 'string' ? entry.filename : '';
    if (
      !filename ||
      filename === '.' ||
      filename === '..' ||
      filename.includes('..') ||
      basename(filename) !== filename ||
      UNSAFE_FILENAME_RE.test(filename)
    ) {
      throw new Error(`Invalid checksum filename "${filename}".`);
    }

    const sha256 = typeof entry?.sha256 === 'string' ? entry.sha256.trim().toLowerCase() : '';
    if (!SHA256_HEX_RE.test(sha256)) {
      throw new Error(`Invalid SHA-256 digest for "${filename}".`);
    }

    return { filename, sha256 };
  });

  normalized.sort((a, b) => a.filename.localeCompare(b.filename, 'en'));
  return `${normalized.map((item) => `${item.sha256}  ${item.filename}`).join('\n')}\n`;
}

function isWithinDirectory(candidatePath, baseDirReal) {
  const rel = relative(baseDirReal, candidatePath);
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
}

function extractSpdxLicense(pkgManifest) {
  if (typeof pkgManifest?.license === 'string' && pkgManifest.license.trim()) {
    return pkgManifest.license.trim();
  }
  if (typeof pkgManifest?.license?.type === 'string' && pkgManifest.license.type.trim()) {
    return pkgManifest.license.type.trim();
  }
  return null;
}

function formatCycloneDxLicenses(rawLicense) {
  if (typeof rawLicense !== 'string' || !rawLicense.trim()) {
    return undefined;
  }
  const trimmed = rawLicense.trim();
  if (/\s(?:OR|AND|WITH)\s/i.test(trimmed)) {
    return [{ expression: trimmed }];
  }
  return [{ license: { id: trimmed } }];
}

function normalizeDeclaredVersionFallback(declaredRange) {
  const cleaned = String(declaredRange ?? '').trim().replace(/^[\^~]/, '');
  return cleaned || '0.0.0';
}

/**
 * Resolves installed runtime dependency versions and SPDX licenses from workspace node_modules safely.
 */
export function collectResolvedRuntimeDependencies({ manifest, rootDir = defaultRootDir }) {
  const rawDeps = manifest?.dependencies;
  if (!rawDeps || typeof rawDeps !== 'object' || Array.isArray(rawDeps)) {
    return [];
  }

  const resolvedRoot = resolve(rootDir);
  const searchBases = [
    join(resolvedRoot, 'apps', 'api', 'node_modules'),
    join(resolvedRoot, 'apps', 'web', 'node_modules'),
  ]
    .filter((base) => existsSync(base))
    .map((base) => realpathSync(base));

  const results = [];
  for (const [pkgName, declaredRange] of Object.entries(rawDeps)) {
    if (!NPM_PACKAGE_NAME_RE.test(pkgName) || pkgName.includes('..') || pkgName.includes('\\')) {
      throw new Error(`Unsafe dependency name "${pkgName}" in package manifest.`);
    }

    let resolvedVersion = null;
    let resolvedLicense = null;
    const segments = pkgName.split('/');

    for (const baseReal of searchBases) {
      const candidateManifestPath = join(baseReal, ...segments, 'package.json');
      if (!existsSync(candidateManifestPath)) continue;
      try {
        const realManifestPath = realpathSync(candidateManifestPath);
        if (!isWithinDirectory(realManifestPath, baseReal)) continue;
        const parsed = JSON.parse(readFileSync(realManifestPath, 'utf8'));
        if (typeof parsed?.version === 'string' && parsed.version.trim()) {
          resolvedVersion = parsed.version.trim();
          resolvedLicense = extractSpdxLicense(parsed);
          break;
        }
      } catch {
        // Fall through to next workspace or manifest range fallback.
      }
    }

    results.push({
      name: pkgName,
      version: resolvedVersion ?? normalizeDeclaredVersionFallback(declaredRange),
      license: resolvedLicense,
    });
  }

  results.sort((a, b) => a.name.localeCompare(b.name, 'en'));
  return results;
}

function buildExternalReferences(manifest) {
  const refs = [];
  const candidates = [
    ['website', manifest?.homepage],
    ['issue-tracker', manifest?.bugs?.url],
    ['vcs', typeof manifest?.repository === 'string' ? manifest.repository : manifest?.repository?.url],
  ];
  for (const [type, rawUrl] of candidates) {
    if (typeof rawUrl !== 'string' || !rawUrl.trim()) continue;
    const trimmed = rawUrl.trim();
    if (/^(?:git\+)?https:\/\//i.test(trimmed)) {
      refs.push({ type, url: trimmed });
    }
  }
  return refs;
}

/**
 * Builds a deterministic CycloneDX 1.5 SBOM document describing the release tarball and runtime dependencies.
 */
export function buildCycloneDxSbom({
  manifest,
  tgzFilename,
  tgzSha256,
  resolvedDependencies = [],
}) {
  const cleanName = typeof manifest?.name === 'string' ? manifest.name.trim() : '';
  const cleanVersion = typeof manifest?.version === 'string' ? manifest.version.trim() : '';
  const digest = typeof tgzSha256 === 'string' ? tgzSha256.trim().toLowerCase() : '';
  if (!cleanName || !cleanVersion) {
    throw new Error('Manifest must specify valid name and version for SBOM generation.');
  }
  if (!SHA256_HEX_RE.test(digest)) {
    throw new Error(`Invalid tarball SHA-256 digest for "${tgzFilename ?? cleanName}".`);
  }

  const rootPurl = encodeNpmPurl(cleanName, cleanVersion);
  const rootLicenses = formatCycloneDxLicenses(extractSpdxLicense(manifest));
  const externalReferences = buildExternalReferences(manifest);

  const sortedDeps = [...resolvedDependencies].sort((a, b) =>
    String(a.name).localeCompare(String(b.name), 'en'),
  );

  const components = sortedDeps.map((dep) => {
    const depPurl = encodeNpmPurl(dep.name, dep.version);
    const depLicenses = formatCycloneDxLicenses(dep.license);
    const component = {
      type: 'library',
      'bom-ref': depPurl,
      name: dep.name,
      version: dep.version,
      purl: depPurl,
    };
    if (depLicenses) {
      component.licenses = depLicenses;
    }
    return component;
  });

  const metadataComponent = {
    type: 'application',
    'bom-ref': rootPurl,
    name: cleanName,
    version: cleanVersion,
    purl: rootPurl,
    ...(rootLicenses ? { licenses: rootLicenses } : {}),
    hashes: [{ alg: 'SHA-256', content: digest }],
    ...(externalReferences.length > 0 ? { externalReferences } : {}),
  };

  return {
    bomFormat: 'CycloneDX',
    specVersion: '1.5',
    version: 1,
    metadata: {
      tools: {
        components: [
          {
            type: 'application',
            name: 'pkgsteward-release-artifacts',
            version: cleanVersion,
          },
        ],
      },
      component: metadataComponent,
    },
    components,
    dependencies: [
      {
        ref: rootPurl,
        dependsOn: components.map((component) => component['bom-ref']),
      },
    ],
  };
}

/**
 * Packs, leak-checks, hashes, and writes release tarball, CycloneDX 1.5 SBOM, and SHA256SUMS.txt into outDir.
 */
export function generateReleaseArtifacts({
  packageDir = join(defaultRootDir, DEFAULT_PACK_OUT_REL),
  outDir = join(defaultRootDir, DEFAULT_RELEASE_ASSETS_OUT_REL),
  rootDir = defaultRootDir,
  releaseTag = '',
  verifyLeaks = true,
  tarCommand,
} = {}) {
  const resolvedPkgDir = resolve(packageDir);
  const resolvedOutDir = resolve(outDir);
  const resolvedRootDir = resolve(rootDir);

  if (
    resolvedOutDir === resolvedRootDir ||
    resolvedOutDir === resolvedPkgDir ||
    isWithinDirectory(resolvedRootDir, resolvedOutDir) ||
    isWithinDirectory(resolvedPkgDir, resolvedOutDir)
  ) {
    throw new Error(
      `Refusing destructive reset of unsafe outDir "${resolvedOutDir}". Choose a dedicated output subdirectory.`,
    );
  }

  const manifestPath = join(resolvedPkgDir, 'package.json');
  if (!existsSync(manifestPath) || lstatSync(manifestPath).isSymbolicLink()) {
    throw new Error(`Missing or unsafe regular package.json at "${manifestPath}".`);
  }

  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const name = typeof manifest?.name === 'string' ? manifest.name.trim() : '';
  const version = typeof manifest?.version === 'string' ? manifest.version.trim() : '';
  if (!NPM_PACKAGE_NAME_RE.test(name)) {
    throw new Error(`Invalid package name "${manifest?.name ?? ''}" in "${manifestPath}".`);
  }
  if (!SEMVER_VERSION_RE.test(version)) {
    throw new Error(`Invalid SemVer version "${manifest?.version ?? ''}" in "${manifestPath}".`);
  }

  validateReleaseTagMatchesVersion(releaseTag, version);

  const tempPackDir = mkdtempSync(join(tmpdir(), 'pkgsteward-pack-rel-'));
  try {
    const check = packAndVerifyTarball({
      outDir: resolvedPkgDir,
      packDir: tempPackDir,
      keepArtifacts: true,
      tarCommand,
      repoRoot: resolvedRootDir,
    });
    if (!check.ok) {
      const details = check.violations.map((v) => `${v.path}: ${v.reason}`).join('; ');
      throw new Error(`Tarball leak scan failed: ${details}`);
    }

    rmSync(resolvedOutDir, { recursive: true, force: true });
    mkdirSync(resolvedOutDir, { recursive: true });

    const tgzFilename = basename(check.tgzPath);
    const outTgzPath = join(resolvedOutDir, tgzFilename);
    copyFileSync(check.tgzPath, outTgzPath);

    const tgzSha256 = computeFileSha256(outTgzPath);
    const safeBaseName = name.replace(/^@/, '').replaceAll('/', '-');
    const sbomFilename = `${safeBaseName}-${version}.cdx.json`;
    const outSbomPath = join(resolvedOutDir, sbomFilename);

    const resolvedDependencies = collectResolvedRuntimeDependencies({
      manifest,
      rootDir: resolvedRootDir,
    });
    const sbom = buildCycloneDxSbom({
      manifest,
      tgzFilename,
      tgzSha256,
      resolvedDependencies,
    });
    writeFileSync(outSbomPath, `${JSON.stringify(sbom, null, 2)}\n`, 'utf8');

    const sbomSha256 = computeFileSha256(outSbomPath);
    const checksumsFilename = 'SHA256SUMS.txt';
    const checksumsContent = formatSha256Sums([
      { filename: tgzFilename, sha256: tgzSha256 },
      { filename: sbomFilename, sha256: sbomSha256 },
    ]);
    writeFileSync(join(resolvedOutDir, checksumsFilename), checksumsContent, 'utf8');

    if (verifyLeaks) {
      const outViolations = scanDirectoryForLeaks(resolvedOutDir, {
        repoRoot: resolvedRootDir,
        allowOwnerHandleFiles: new Set([sbomFilename]),
      });
      if (outViolations.length > 0) {
        const details = outViolations.map((v) => `${v.path}: ${v.reason}`).join('; ');
        throw new Error(`Release artifact leak scan failed: ${details}`);
      }
    }

    return {
      outDir: resolvedOutDir,
      version,
      tgzFilename,
      tgzSha256,
      sbomFilename,
      sbomSha256,
      checksumsFilename,
      componentCount: sbom.components.length,
    };
  } finally {
    rmSync(tempPackDir, { recursive: true, force: true });
  }
}

function runCli(argv = process.argv.slice(2), env = process.env) {
  let packageDir = join(defaultRootDir, DEFAULT_PACK_OUT_REL);
  let outDir = join(defaultRootDir, DEFAULT_RELEASE_ASSETS_OUT_REL);
  let releaseTag = env.PKGSTEWARD_RELEASE_TAG ?? '';
  let verifyLeaks = true;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--') continue;
    if (arg === '--package-dir') {
      if (!argv[i + 1]) throw new Error('Missing value for --package-dir.');
      packageDir = resolve(argv[i + 1]);
      i += 1;
    } else if (arg.startsWith('--package-dir=')) {
      packageDir = resolve(arg.slice('--package-dir='.length));
    } else if (arg === '--out-dir') {
      if (!argv[i + 1]) throw new Error('Missing value for --out-dir.');
      outDir = resolve(argv[i + 1]);
      i += 1;
    } else if (arg.startsWith('--out-dir=')) {
      outDir = resolve(arg.slice('--out-dir='.length));
    } else if (arg === '--release-tag') {
      if (!argv[i + 1]) throw new Error('Missing value for --release-tag.');
      releaseTag = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--release-tag=')) {
      releaseTag = arg.slice('--release-tag='.length);
    } else if (arg === '--skip-leak-scan') {
      verifyLeaks = false;
    } else {
      throw new Error(`Unknown argument "${arg}".`);
    }
  }

  const outcome = generateReleaseArtifacts({
    packageDir,
    outDir,
    rootDir: defaultRootDir,
    releaseTag,
    verifyLeaks,
  });

  console.log(
    `[release-artifacts] Generated ${outcome.tgzFilename}, ${outcome.sbomFilename} (${outcome.componentCount} runtime dependencies), and ${outcome.checksumsFilename} -> ${outcome.outDir}`,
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
      `[release-artifacts] ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exit(1);
  }
}
