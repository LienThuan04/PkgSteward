#!/usr/bin/env node
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const WORKSPACE_MANIFESTS = [
  'apps/api/package.json',
  'apps/web/package.json',
  'apps/plugins/package.json',
];

const SEMVER_REGEX = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const ROOT_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

function readJsonObject(filePath) {
  const parsed = JSON.parse(readFileSync(filePath, 'utf8'));
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`Expected a JSON object in ${filePath}`);
  }
  return parsed;
}

/**
 * Reads and validates the single-source-of-truth version from the root package.json.
 */
export function readRootPackageVersion(rootDir = ROOT_DIR) {
  const manifestPath = join(rootDir, 'package.json');
  const manifest = readJsonObject(manifestPath);
  const raw = typeof manifest.version === 'string' ? manifest.version.trim() : '';
  if (!raw || !SEMVER_REGEX.test(raw)) {
    throw new Error(
      `Root package.json must declare a valid SemVer "version" (got ${JSON.stringify(manifest.version)}).`,
    );
  }
  return raw;
}

/**
 * Compares all workspace manifests against the root package.json version.
 */
export function checkWorkspaceVersions(rootDir = ROOT_DIR, manifests = WORKSPACE_MANIFESTS) {
  const version = readRootPackageVersion(rootDir);
  const mismatches = [];

  for (const relPath of manifests) {
    const absPath = join(rootDir, relPath);
    const manifest = readJsonObject(absPath);
    const actual = typeof manifest.version === 'string' ? manifest.version.trim() : undefined;
    if (actual !== version) {
      mismatches.push({ path: relPath, actual: manifest.version ?? null, expected: version });
    }
  }

  return { ok: mismatches.length === 0, version, mismatches };
}

/**
 * Synchronizes every mismatched workspace manifest's "version" to match the root package.json.
 */
export function syncWorkspaceVersions(rootDir = ROOT_DIR, manifests = WORKSPACE_MANIFESTS) {
  const version = readRootPackageVersion(rootDir);
  const updated = [];

  for (const relPath of manifests) {
    const absPath = join(rootDir, relPath);
    const manifest = readJsonObject(absPath);
    if (manifest.version !== version) {
      manifest.version = version;
      writeFileSync(absPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
      updated.push(relPath);
    }
  }

  return { version, updated };
}

function runCli(argv = process.argv.slice(2)) {
  const checkOnly = argv.includes('--check');
  const unknown = argv.filter((arg) => arg !== '--check');
  if (unknown.length > 0) {
    console.error(`[sync-version] Unknown option(s): ${unknown.join(', ')}. Supported: --check`);
    process.exit(1);
  }

  if (checkOnly) {
    const result = checkWorkspaceVersions(ROOT_DIR);
    if (!result.ok) {
      console.error(`[sync-version] Version drift detected (root package.json = ${result.version}):`);
      for (const item of result.mismatches) {
        console.error(`  - ${item.path}: ${JSON.stringify(item.actual)} (expected ${JSON.stringify(item.expected)})`);
      }
      console.error('Run "pnpm version:sync" (or "node scripts/release/sync-version.mjs") to align all workspace manifests.');
      process.exit(1);
    }
    console.log(`[sync-version] All workspace manifests match root version ${result.version}.`);
    return;
  }

  const result = syncWorkspaceVersions(ROOT_DIR);
  if (result.updated.length === 0) {
    console.log(`[sync-version] All workspace manifests already match ${result.version}.`);
    return;
  }
  console.log(`[sync-version] Synced version ${result.version} to:`);
  for (const relPath of result.updated) {
    console.log(`  - ${relPath}`);
  }
}

function normalizeEntryPath(filePath) {
  try {
    return realpathSync(filePath);
  } catch {
    return resolve(filePath);
  }
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  (process.platform === 'win32'
    ? normalizeEntryPath(process.argv[1]).toLowerCase() === normalizeEntryPath(fileURLToPath(import.meta.url)).toLowerCase()
    : normalizeEntryPath(process.argv[1]) === normalizeEntryPath(fileURLToPath(import.meta.url)));

if (isEntrypoint) {
  try {
    runCli();
  } catch (error) {
    console.error(`[sync-version] ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}
