import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  WORKSPACE_MANIFESTS,
  checkWorkspaceVersions,
  readRootPackageVersion,
  syncWorkspaceVersions,
} from './sync-version.mjs';

const scriptsDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(scriptsDir, '..', '..');
const syncScriptPath = join(scriptsDir, 'sync-version.mjs');

function createFixtureRoot(t, rootVersion, appVersions) {
  const root = mkdtempSync(join(tmpdir(), 'pkgsteward-version-sync-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, 'package.json'), `${JSON.stringify({ name: 'pkgsteward', version: rootVersion }, null, 2)}\n`);
  for (const relPath of WORKSPACE_MANIFESTS) {
    const absPath = join(root, relPath);
    mkdirSync(dirname(absPath), { recursive: true });
    writeFileSync(
      absPath,
      `${JSON.stringify({ name: relPath, version: appVersions[relPath], private: true }, null, 2)}\n`,
    );
  }
  return root;
}

test('readRootPackageVersion validates SemVer and rejects invalid root versions', (t) => {
  const valid = createFixtureRoot(t, '0.5.0-alpha', {
    'apps/api/package.json': '0.5.0-alpha',
    'apps/web/package.json': '0.5.0-alpha',
    'apps/plugins/package.json': '0.5.0-alpha',
  });
  assert.equal(readRootPackageVersion(valid), '0.5.0-alpha');

  const invalid = createFixtureRoot(t, 'not-semver', {
    'apps/api/package.json': '0.5.0-alpha',
    'apps/web/package.json': '0.5.0-alpha',
    'apps/plugins/package.json': '0.5.0-alpha',
  });
  assert.throws(() => readRootPackageVersion(invalid), /valid SemVer/);
});

test('checkWorkspaceVersions detects drift and syncWorkspaceVersions aligns manifests cleanly', (t) => {
  const root = createFixtureRoot(t, '0.5.0-alpha', {
    'apps/api/package.json': '1.0.0',
    'apps/web/package.json': '0.5.0-alpha',
    'apps/plugins/package.json': '0.4.0-alpha',
  });

  const before = checkWorkspaceVersions(root);
  assert.equal(before.ok, false);
  assert.equal(before.version, '0.5.0-alpha');
  assert.deepEqual(
    before.mismatches.map((m) => m.path),
    ['apps/api/package.json', 'apps/plugins/package.json'],
  );

  const synced = syncWorkspaceVersions(root);
  assert.equal(synced.version, '0.5.0-alpha');
  assert.deepEqual(synced.updated, ['apps/api/package.json', 'apps/plugins/package.json']);

  for (const relPath of WORKSPACE_MANIFESTS) {
    const raw = readFileSync(join(root, relPath), 'utf8');
    assert.ok(raw.endsWith('\n'), `${relPath} must end with trailing newline`);
    const parsed = JSON.parse(raw);
    assert.equal(parsed.version, '0.5.0-alpha');
    assert.equal(parsed.private, true);
  }

  const after = checkWorkspaceVersions(root);
  assert.equal(after.ok, true);
  assert.deepEqual(after.mismatches, []);
});

test('repository workspace manifests all match the root package.json version', () => {
  const result = checkWorkspaceVersions(repoRoot);
  assert.equal(
    result.ok,
    true,
    `Version drift detected (root=${result.version}): ${JSON.stringify(result.mismatches)}`,
  );

  const cliCheck = spawnSync(process.execPath, [syncScriptPath, '--check'], {
    cwd: repoRoot,
    encoding: 'utf8',
    shell: false,
    timeout: 5000,
  });
  assert.equal(cliCheck.status, 0, cliCheck.stderr);
  assert.match(cliCheck.stdout, new RegExp(result.version.replaceAll('.', '\\.')));
});
