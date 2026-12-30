import assert from 'node:assert/strict';
import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  analyzeTargetSensitivity,
  computeWorkspaceLastModified,
  discoverWorkspaceTargets,
  isExcludedByPatterns,
  isProtectedTargetPath,
  measureDirectoryBytesSafe,
  normalizePathKey,
  parseDurationDays,
  parseExcludePatterns,
  parseSizeThresholdBytes,
  parseSizeUnit,
  resolveTargetRules,
  stripTrailingSlashes,
  validateSafeInspectDir,
} from './cli-workspace.mjs';

function makeTempDir(t, prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('CLI option parsers validate durations, size thresholds, units, excludes, and target rules', () => {
  assert.deepEqual(parseDurationDays(undefined), { ok: true, value: null });
  assert.deepEqual(parseDurationDays('30'), { ok: true, value: 30 });
  assert.deepEqual(parseDurationDays('90d'), { ok: true, value: 90 });
  assert.deepEqual(parseDurationDays('4w'), { ok: true, value: 28 });
  assert.deepEqual(parseDurationDays('3m'), { ok: true, value: 90 });
  assert.deepEqual(parseDurationDays('3mo'), { ok: true, value: 90 });
  assert.deepEqual(parseDurationDays('1y'), { ok: true, value: 365 });
  assert.equal(parseDurationDays('0').ok, false);
  assert.equal(parseDurationDays('-5d').ok, false);
  assert.equal(parseDurationDays('bad').ok, false);

  assert.deepEqual(parseSizeThresholdBytes(undefined), { ok: true, value: null });
  assert.deepEqual(parseSizeThresholdBytes('1024'), { ok: true, value: 1024 });
  assert.deepEqual(parseSizeThresholdBytes('50MB'), { ok: true, value: 50 * 1024 * 1024 });
  assert.deepEqual(parseSizeThresholdBytes('1.5GB'), { ok: true, value: Math.round(1.5 * 1024 ** 3) });
  assert.equal(parseSizeThresholdBytes('-10MB').ok, false);
  assert.equal(parseSizeThresholdBytes('nanMB').ok, false);

  assert.deepEqual(parseSizeUnit(undefined), { ok: true, value: 'auto' });
  assert.deepEqual(parseSizeUnit('MB'), { ok: true, value: 'mb' });
  assert.deepEqual(parseSizeUnit('gb'), { ok: true, value: 'gb' });
  assert.equal(parseSizeUnit('pb').ok, false);

  const excl = parseExcludePatterns(['progress, temp\\sub/', './ignore-this,progress']);
  assert.equal(excl.ok, true);
  assert.deepEqual(excl.patterns, ['progress', 'temp/sub', 'ignore-this']);
  assert.equal(parseExcludePatterns(['..']).ok, false);

  assert.equal(isExcludedByPatterns('progress', 'apps/progress', excl.patterns, 'win32'), true);
  assert.equal(isExcludedByPatterns('node_modules', 'temp/sub/node_modules', excl.patterns, 'win32'), true);
  assert.equal(isExcludedByPatterns('api', 'apps/api', excl.patterns, 'win32'), false);

  // Target rules in disk vs clean modes
  const listRes = resolveTargetRules({ profileRaw: 'list', mode: 'disk' });
  assert.equal(listRes.ok, true);
  assert.equal(listRes.listProfiles, true);

  assert.equal(resolveTargetRules({ profileRaw: 'node', targetRaw: 'dist', mode: 'disk' }).ok, false);
  const diskAll = resolveTargetRules({ profileRaw: 'all', mode: 'disk' });
  assert.equal(diskAll.ok, true);
  assert.ok(diskAll.rules.some((r) => r.name === 'node_modules'));
  assert.ok(diskAll.rules.some((r) => r.name === '.next'));
  assert.ok(diskAll.rules.some((r) => r.name === 'dist'));

  const cleanAllRejected = resolveTargetRules({ profileRaw: 'all', mode: 'clean' });
  assert.equal(cleanAllRejected.ok, false);
  assert.equal(cleanAllRejected.exitCode, 2);

  const cleanDistRejected = resolveTargetRules({ targetRaw: 'dist', mode: 'clean' });
  assert.equal(cleanDistRejected.ok, false);
  assert.equal(cleanDistRejected.exitCode, 2);

  const cleanBoth = resolveTargetRules({ profileRaw: 'node,caches', mode: 'clean' });
  assert.equal(cleanBoth.ok, true);
  assert.ok(cleanBoth.rules.some((r) => r.name === 'node_modules'));
  assert.ok(cleanBoth.rules.some((r) => r.name === '.next'));
});

test('path guards and sensitivity checks handle trailing-slash HOME, AppData, hidden folders, and UNC shares', () => {
  assert.equal(stripTrailingSlashes('/home/dev/', 'posix'), '/home/dev');
  assert.equal(stripTrailingSlashes('/', 'posix'), '/');
  assert.equal(stripTrailingSlashes('D:\\Users\\Dev\\', 'win32'), 'D:\\Users\\Dev');
  assert.equal(stripTrailingSlashes('D:\\', 'win32'), 'D:\\');

  assert.equal(
    normalizePathKey('/Users/Alice/App/', 'darwin'),
    normalizePathKey('/users/alice/app', 'darwin'),
  );
  assert.notEqual(
    normalizePathKey('/Users/Alice/App', 'linux'),
    normalizePathKey('/users/alice/app', 'linux'),
  );
  assert.notEqual(
    isProtectedTargetPath('/users/alice/.ssh', { platform: 'darwin', homeDir: '/Users/alice' }),
    null,
  );
  assert.notEqual(
    isProtectedTargetPath('/system/library', { platform: 'darwin', homeDir: '/Users/alice' }),
    null,
  );

  assert.notEqual(
    isProtectedTargetPath('/home', { platform: 'posix', homeDir: '/home/dev/' }),
    null,
  );
  assert.notEqual(
    isProtectedTargetPath('/etc/nginx', { platform: 'posix', homeDir: '/home/dev/' }),
    null,
  );
  assert.notEqual(
    isProtectedTargetPath('/home/dev/.docker/data', { platform: 'posix', homeDir: '/home/dev/' }),
    null,
  );
  assert.notEqual(
    isProtectedTargetPath('/home/dev/.local/share/Trash/files/app', {
      platform: 'posix',
      homeDir: '/home/dev/',
    }),
    null,
  );
  assert.equal(
    isProtectedTargetPath('/opt/homebrew/projects/app', { platform: 'darwin', homeDir: '/Users/dev/' }),
    null,
  );
  assert.equal(
    isProtectedTargetPath('/var/www/app', { platform: 'linux', homeDir: '/home/dev/' }),
    null,
  );
  assert.equal(
    isProtectedTargetPath('/private/var/folders/ab/cd/T/work', {
      platform: 'darwin',
      homeDir: '/Users/dev/',
    }),
    null,
  );
  assert.notEqual(
    isProtectedTargetPath('D:\\Users', { platform: 'win32', homeDir: 'C:\\Users\\Dev\\' }),
    null,
  );

  // Trailing slash HOME still detects ~/.config, ~/.vscode, AppData, macOS .app, UNC hidden
  assert.equal(
    analyzeTargetSensitivity('/home/dev/.config/app/node_modules', {
      platform: 'posix',
      homeDir: '/home/dev/',
    }).isSensitive,
    true,
  );
  assert.equal(
    analyzeTargetSensitivity('/home/dev/Library/Caches/node_modules', {
      platform: 'posix',
      homeDir: '/home/dev/',
    }).isSensitive,
    true,
  );
  assert.equal(
    analyzeTargetSensitivity('/home/dev/.npm/_npx/node_modules', {
      platform: 'posix',
      homeDir: '/home/dev/',
    }).isSensitive,
    false,
  );
  assert.equal(
    analyzeTargetSensitivity('C:\\Users\\dev\\AppData\\Roaming\\Code\\node_modules', {
      platform: 'win32',
      homeDir: 'C:\\Users\\dev\\',
      tmpRoot: 'C:\\Users\\dev\\AppData\\Local\\Temp',
    }).isSensitive,
    true,
  );
  assert.equal(
    analyzeTargetSensitivity('/Applications/Demo.app/Contents/node_modules', {
      platform: 'posix',
      homeDir: '/Users/dev/',
    }).isSensitive,
    true,
  );
  assert.equal(
    analyzeTargetSensitivity('\\\\fileserver\\share\\.vscode\\node_modules', {
      platform: 'win32',
      homeDir: 'C:\\Users\\dev',
    }).isSensitive,
    true,
  );
});

test('discoverWorkspaceTargets handles Unicode paths, hardlinks, junctions, markers, age filtering, sensitivity, and streaming', (t) => {
  const base = makeTempDir(t, 'pkgsteward-ws-');
  const fakeHome = join(base, 'FakeHome');
  const ws = join(fakeHome, 'Workspace');
  const outside = makeTempDir(t, 'pkgsteward-ws-outside-');

  const staleProj = join(ws, 'Dự án cũ (v1)');
  const freshProj = join(ws, 'active-app');
  const excludedProj = join(ws, 'ignored-dir', 'app');
  const orphanCacheParent = join(ws, 'notes');
  const hiddenApp = join(fakeHome, '.vscode', 'extensions', 'ext-1');

  mkdirSync(join(staleProj, 'src'), { recursive: true });
  mkdirSync(join(staleProj, 'node_modules', 'pkg'), { recursive: true });
  mkdirSync(join(staleProj, '.next'), { recursive: true });
  mkdirSync(join(freshProj, 'src'), { recursive: true });
  mkdirSync(join(freshProj, 'node_modules', 'pkg'), { recursive: true });
  mkdirSync(join(freshProj, 'dist'), { recursive: true });
  mkdirSync(join(excludedProj, 'node_modules', 'pkg'), { recursive: true });
  mkdirSync(join(orphanCacheParent, '.next'), { recursive: true }); // No sibling package.json -> marker skips!
  mkdirSync(join(hiddenApp, 'node_modules', 'pkg'), { recursive: true });
  mkdirSync(join(outside, 'decoy'), { recursive: true });

  writeFileSync(join(staleProj, 'package.json'), '{"name":"stale"}');
  writeFileSync(join(staleProj, 'src', 'index.ts'), 'export const a = 1;');
  writeFileSync(join(staleProj, 'node_modules', 'pkg', 'index.js'), 'x'.repeat(4096));
  try {
    linkSync(join(staleProj, 'node_modules', 'pkg', 'index.js'), join(staleProj, 'node_modules', 'pkg', 'hard.js'));
  } catch {
    // Hardlinks optional on exotic filesystems.
  }
  writeFileSync(join(staleProj, '.next', 'trace'), 'y'.repeat(1024));

  writeFileSync(join(freshProj, 'package.json'), '{"name":"fresh"}');
  writeFileSync(join(freshProj, 'src', 'index.ts'), 'export const b = 2;');
  writeFileSync(join(freshProj, 'node_modules', 'pkg', 'index.js'), 'z'.repeat(2048));
  writeFileSync(join(freshProj, 'dist', 'out.js'), 'w'.repeat(512));

  writeFileSync(join(excludedProj, 'package.json'), '{"name":"excluded"}');
  writeFileSync(join(excludedProj, 'node_modules', 'pkg', 'index.js'), 'q'.repeat(4096));

  writeFileSync(join(orphanCacheParent, '.next', 'fake.bin'), 'k'.repeat(9999));
  writeFileSync(join(hiddenApp, 'package.json'), '{"name":"ext"}');
  writeFileSync(join(hiddenApp, 'node_modules', 'pkg', 'index.js'), 'm'.repeat(1024));

  // Backdate staleProj source & package.json by 120 days; keep freshProj current
  const now = Date.now();
  const past = new Date(now - 120 * 86_400_000);
  utimesSync(join(staleProj, 'package.json'), past, past);
  utimesSync(join(staleProj, 'src', 'index.ts'), past, past);

  // Symlink / junction escape MUST be ignored completely
  try {
    symlinkSync(outside, join(ws, 'linked-escape'), process.platform === 'win32' ? 'junction' : 'dir');
    symlinkSync(join(outside, 'decoy'), join(freshProj, 'linked_nm'), process.platform === 'win32' ? 'junction' : 'dir');
    const juncProj = join(ws, 'junction-app');
    mkdirSync(juncProj, { recursive: true });
    writeFileSync(join(juncProj, 'package.json'), '{"name":"junction-app"}');
    writeFileSync(join(outside, 'decoy', 'keep.js'), 'k'.repeat(8192));
    symlinkSync(join(outside, 'decoy'), join(juncProj, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
  } catch {
    // Permission may prevent symlinks on locked-down hosts.
  }

  // Hardlink dedup sanity
  assert.equal(measureDirectoryBytesSafe(join(staleProj, 'node_modules')).bytes, 4096);

  // Workspace age calculation ignores node_modules/.next/dist
  const staleAge = computeWorkspaceLastModified(staleProj, { nowMs: now });
  assert.ok(staleAge && staleAge.ageDays >= 119);
  const freshAge = computeWorkspaceLastModified(freshProj, { nowMs: now });
  assert.ok(freshAge && freshAge.ageDays < 1);

  const ruleSet = resolveTargetRules({ profileRaw: 'all', mode: 'disk' }).rules;
  const streamed = [];
  const res = discoverWorkspaceTargets({
    rootDir: ws,
    depth: 4,
    rules: ruleSet,
    excludes: ['ignored-dir'],
    includeSensitive: false,
    olderThanDays: 60,
    minSizeBytes: 2048,
    homeDir: fakeHome,
    nowMs: now,
    onTarget: (item) => streamed.push(item),
  });

  // Only staleProj node_modules (4096B >= 2048B and age >= 60d) matches! Junction node_modules MUST be skipped.
  assert.equal(res.targets.length, 1);
  assert.equal(streamed.length, 1);
  assert.equal(res.targets[0].relativePath, 'Dự án cũ (v1)/node_modules');
  assert.equal(res.targets[0].bytes, 4096);
  const allUnfiltered = discoverWorkspaceTargets({
    rootDir: ws,
    depth: 4,
    rules: resolveTargetRules({ profileRaw: 'node', mode: 'disk' }).rules,
    homeDir: fakeHome,
    nowMs: now,
  });
  assert.equal(allUnfiltered.targets.some((item) => item.relativePath.includes('junction-app')), false);

  // Scanning fakeHome WITHOUT includeSensitive skips .vscode, WITH includeSensitive surfaces & marks it
  const safeHome = discoverWorkspaceTargets({
    rootDir: fakeHome,
    depth: 5,
    rules: resolveTargetRules({ profileRaw: 'node', mode: 'disk' }).rules,
    homeDir: fakeHome,
    nowMs: now,
  });
  assert.equal(safeHome.targets.some((item) => item.path.includes('.vscode')), false);
  assert.ok(safeHome.skippedSensitive >= 1);

  const withSens = discoverWorkspaceTargets({
    rootDir: fakeHome,
    depth: 5,
    rules: resolveTargetRules({ profileRaw: 'node', mode: 'disk' }).rules,
    includeSensitive: true,
    homeDir: fakeHome,
    nowMs: now,
  });
  const sensHit = withSens.targets.find((item) => item.path.includes('.vscode'));
  assert.ok(sensHit);
  assert.equal(sensHit.isSensitive, true);
  assert.match(sensHit.sensitivityReason, /hidden home|sensitive/i);

  // validateSafeInspectDir --full vs positional conflict
  assert.equal(validateSafeInspectDir(ws, { useHome: true, homeDir: fakeHome }).ok, false);
  assert.equal(validateSafeInspectDir(undefined, { useHome: true, homeDir: fakeHome }).dir, realpathSync(fakeHome));
});
