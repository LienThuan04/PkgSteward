import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  findDisallowedTrackedFiles,
  listTrackedFiles,
} from './check-tracked-files.mjs';

const scriptsDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(scriptsDir, '..', '..');
const scriptPath = join(scriptsDir, 'check-tracked-files.mjs');

test('findDisallowedTrackedFiles accepts valid public layout paths', () => {
  const valid = [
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
    '.github/workflows/ci.yml',
    '.github/PULL_REQUEST_TEMPLATE.md',
    '.github/scripts/test-yarn-root-startup.ps1',
    'apps/api/README.md',
    'apps/api/.env.example',
    'apps/api/.gitignore',
    'apps/api/.prettierrc',
    'apps/api/.vscode/launch.json',
    'apps/web/src/index.ts',
    'apps/plugins/packages/wallpaper-engine/README.md',
    'bin/pkgsteward.mjs',
    'scripts/ci/check-tracked-files.mjs',
  ];

  assert.deepEqual(findDisallowedTrackedFiles(valid), []);
});

test('findDisallowedTrackedFiles rejects disallowed paths and artifacts', () => {
  const invalid = [
    ['INTERNAL_NOTES.md', 'unapproved top-level file'],
    ['scratch.json', 'unapproved top-level file'],
    ['.secret-config', 'unapproved top-level file'],
    ['docs/notes.md', 'unapproved top-level directory'],
    ['.hidden-tool/config.json', 'unapproved top-level directory'],
    ['cache-out/index.json', 'unapproved top-level directory'],
    ['apps/api/.env', 'disallowed environment file'],
    ['apps/web/.env.production', 'disallowed environment file'],
    ['apps/api/release.tgz', 'disallowed archive or key artifact'],
    ['apps/api/private.pem', 'disallowed archive or key artifact'],
    ['scripts/cert.key', 'disallowed archive or key artifact'],
    ['apps/api/config.local.json', 'disallowed local working file'],
    ['apps/web/notes.instructions.md', 'disallowed local working file'],
    ['apps/web/draft.prompt.md', 'disallowed local working file'],
    ['apps/api/.cache/state.json', 'disallowed hidden directory'],
    ['apps/web/.hidden-file', 'disallowed hidden file'],
    ['scripts/helper.ps1', 'disallowed PowerShell script outside .github/scripts'],
    ['apps/web/NOTES.md', 'unapproved nested Markdown file'],
  ];

  const results = findDisallowedTrackedFiles(invalid.map(([filePath]) => filePath));
  assert.deepEqual(
    results,
    invalid.map(([filePath, reason]) => ({ path: filePath, reason })),
  );
});

test('findDisallowedTrackedFiles normalizes Windows separators and leading ./', () => {
  const results = findDisallowedTrackedFiles(['.\\docs\\internal.md', 'apps\\api\\.env']);
  assert.deepEqual(results, [
    { path: 'docs/internal.md', reason: 'unapproved top-level directory' },
    { path: 'apps/api/.env', reason: 'disallowed environment file' },
  ]);
});

test('repository tracked files all pass check-tracked-files guard', () => {
  const tracked = listTrackedFiles(repoRoot);
  assert.ok(tracked.length > 0, 'Expected non-empty git ls-files output');
  assert.deepEqual(findDisallowedTrackedFiles(tracked), []);

  const cli = spawnSync(process.execPath, [scriptPath], {
    cwd: repoRoot,
    encoding: 'utf8',
    shell: false,
    timeout: 10000,
  });
  assert.equal(cli.status, 0, cli.stderr);
  assert.match(cli.stdout, /\[check-tracked-files\] OK \(\d+ tracked files checked\)\./);
});
