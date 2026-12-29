#!/usr/bin/env node
// Verifies that tracked repository paths stay within the approved public layout
// and do not include local environment files, archives, keys, or private notes.
import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptsDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(scriptsDir, '..', '..');

export const ALLOWED_ROOT_DIRS = new Set(['.github', 'apps', 'bin', 'scripts']);

export const ALLOWED_ROOT_FILES = new Set([
  '.editorconfig',
  '.gitattributes',
  '.gitignore',
  '.nvmrc',
  'CHANGELOG.md',
  'CODE_OF_CONDUCT.md',
  'CONTRIBUTING.md',
  'LICENSE',
  'package.json',
  'pnpm-workspace.yaml',
  'README.md',
  'README.vi.md',
  'SECURITY.md',
  'THIRD_PARTY_NOTICES.md',
]);

export const ALLOWED_NESTED_DOT_DIRS = new Set(['.vscode']);

export const ALLOWED_NESTED_DOT_FILES = new Set([
  '.env.example',
  '.gitignore',
  '.prettierrc',
]);

export const ALLOWED_NESTED_MARKDOWN_NAMES = new Set([
  'README.md',
  'README.vi.md',
  'PULL_REQUEST_TEMPLATE.md',
  'CHANGELOG.md',
  'LICENSE.md',
  'SECURITY.md',
  'CONTRIBUTING.md',
]);

const DISALLOWED_ARTIFACT_EXT_RE = /\.(?:tgz|pem|key|p12|pfx)$/i;
const DISALLOWED_LOCAL_FILE_RE = /\.local(?:\.[^/]+)?$/i;
const DISALLOWED_NOTE_MD_RE = /\.(?:instructions|prompt)\.md$/i;

function normalizePath(rawPath) {
  return String(rawPath).replaceAll('\\', '/').replace(/^\.\//, '');
}

/**
 * Checks a list of repository-relative tracked paths and returns disallowed entries.
 * @param {readonly string[]} trackedPaths
 * @returns {{ path: string, reason: string }[]}
 */
export function findDisallowedTrackedFiles(trackedPaths) {
  const violations = [];

  for (const rawPath of trackedPaths) {
    const filePath = normalizePath(rawPath);
    if (!filePath) continue;

    const segments = filePath.split('/');
    const basename = segments[segments.length - 1];

    if (segments.length > 1 && !ALLOWED_ROOT_DIRS.has(segments[0])) {
      violations.push({ path: filePath, reason: 'unapproved top-level directory' });
      continue;
    }

    if (segments.length === 1 && !ALLOWED_ROOT_FILES.has(basename)) {
      violations.push({ path: filePath, reason: 'unapproved top-level file' });
      continue;
    }

    if (DISALLOWED_ARTIFACT_EXT_RE.test(basename)) {
      violations.push({ path: filePath, reason: 'disallowed archive or key artifact' });
      continue;
    }

    const lowerBase = basename.toLowerCase();
    if (
      (lowerBase === '.env' || lowerBase.startsWith('.env.')) &&
      lowerBase !== '.env.example'
    ) {
      violations.push({ path: filePath, reason: 'disallowed environment file' });
      continue;
    }

    if (
      DISALLOWED_LOCAL_FILE_RE.test(basename) ||
      DISALLOWED_NOTE_MD_RE.test(basename)
    ) {
      violations.push({ path: filePath, reason: 'disallowed local working file' });
      continue;
    }

    if (segments.length > 2) {
      const hiddenDir = segments
        .slice(1, -1)
        .find((segment) => segment.startsWith('.') && !ALLOWED_NESTED_DOT_DIRS.has(segment));
      if (hiddenDir) {
        violations.push({ path: filePath, reason: 'disallowed hidden directory' });
        continue;
      }
    }

    if (
      segments.length > 1 &&
      basename.startsWith('.') &&
      !ALLOWED_NESTED_DOT_FILES.has(basename)
    ) {
      violations.push({ path: filePath, reason: 'disallowed hidden file' });
      continue;
    }

    if (
      lowerBase.endsWith('.ps1') &&
      !filePath.startsWith('.github/scripts/')
    ) {
      violations.push({
        path: filePath,
        reason: 'disallowed PowerShell script outside .github/scripts',
      });
      continue;
    }

    if (
      segments.length > 1 &&
      lowerBase.endsWith('.md') &&
      !ALLOWED_NESTED_MARKDOWN_NAMES.has(basename)
    ) {
      violations.push({ path: filePath, reason: 'unapproved nested Markdown file' });
    }
  }

  return violations;
}

/**
 * Lists tracked paths from Git index using NUL-delimited output.
 * @param {string} [cwd]
 * @returns {string[]}
 */
export function listTrackedFiles(cwd = repoRoot) {
  const result = spawnSync('git', ['ls-files', '-z'], {
    cwd,
    encoding: 'utf8',
    shell: false,
    maxBuffer: 16 * 1024 * 1024,
  });

  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(
      `git ls-files failed (exit ${result.status}): ${(result.stderr || '').trim()}`,
    );
  }

  return result.stdout.split('\0').filter(Boolean);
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
    const tracked = listTrackedFiles(repoRoot);
    const violations = findDisallowedTrackedFiles(tracked);
    if (violations.length > 0) {
      console.error(
        `[check-tracked-files] Found ${violations.length} disallowed tracked file(s):`,
      );
      for (const violation of violations) {
        console.error(`  - ${violation.path} (${violation.reason})`);
      }
      process.exit(1);
    }
    console.log(`[check-tracked-files] OK (${tracked.length} tracked files checked).`);
  } catch (error) {
    console.error(
      `[check-tracked-files] Error: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exit(1);
  }
}
