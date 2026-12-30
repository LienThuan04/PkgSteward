import assert from 'node:assert/strict';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  isLoopbackHostname,
  loadPkgStewardDefaults,
  PKGSTEWARD_DEFAULTS,
  resolveDefaultApiBaseUrl,
  resolveDefaultCorsOrigin,
} from './defaults-loader.mjs';

const scriptsDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(scriptsDir, '..', '..');

function makeTempDir(t, prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('PKGSTEWARD_DEFAULTS loads frozen SSOT sections and derives loopback helpers', () => {
  assert.equal(Object.isFrozen(PKGSTEWARD_DEFAULTS), true);
  assert.equal(Object.isFrozen(PKGSTEWARD_DEFAULTS.server), true);
  assert.equal(Object.isFrozen(PKGSTEWARD_DEFAULTS.endpoints), true);
  assert.equal(Object.isFrozen(PKGSTEWARD_DEFAULTS.recovery.bounds), true);
  assert.equal(Object.isFrozen(PKGSTEWARD_DEFAULTS.protectedPaths), true);
  assert.equal(Object.isFrozen(PKGSTEWARD_DEFAULTS.posixPlatform), true);
  assert.equal(PKGSTEWARD_DEFAULTS.posixPlatform.nodeManagerProbeTimeoutMs, 5000);
  assert.ok(PKGSTEWARD_DEFAULTS.posixPlatform.readOnlyGlobalPrefixes.includes('/usr/local'));
  assert.ok(PKGSTEWARD_DEFAULTS.protectedPaths.posixSensitiveProfileDirs.includes('.docker'));
  assert.ok(PKGSTEWARD_DEFAULTS.protectedPaths.posixUserSelfDirs.includes('Desktop'));
  assert.equal(Object.isFrozen(PKGSTEWARD_DEFAULTS.cli), true);
  assert.equal(Object.isFrozen(PKGSTEWARD_DEFAULTS.cli.profiles), true);
  assert.equal(PKGSTEWARD_DEFAULTS.cli.defaultCleanProfile, 'node');
  assert.equal(PKGSTEWARD_DEFAULTS.cli.defaultDiskProfile, 'all');
  assert.equal(PKGSTEWARD_DEFAULTS.cli.profiles.node.cleanable, true);
  assert.equal(PKGSTEWARD_DEFAULTS.cli.profiles.caches.cleanable, true);
  assert.equal(PKGSTEWARD_DEFAULTS.cli.profiles.all.cleanable, false);
  assert.equal(PKGSTEWARD_DEFAULTS.runtime.packageName, 'pkgsteward');
  assert.equal(PKGSTEWARD_DEFAULTS.runtime.supportedNodeMinimum, '22.12.0');
  assert.equal(PKGSTEWARD_DEFAULTS.runtime.supportedNodeRange, '>=22.12');
  assert.equal(Object.isFrozen(PKGSTEWARD_DEFAULTS.toolchain), true);
  assert.deepEqual(PKGSTEWARD_DEFAULTS.toolchain.runnerMajors, {
    npm: [9, 10, 11, 12],
    pnpm: [9, 10, 11, 12],
  });
  assert.deepEqual(PKGSTEWARD_DEFAULTS.runtime.targetOs, ['win32', 'darwin', 'linux']);
  assert.equal(PKGSTEWARD_DEFAULTS.runtime.cliAlias, 'pstw');
  assert.equal(PKGSTEWARD_DEFAULTS.updateCheck.defaultEnabled, true);
  assert.equal(PKGSTEWARD_DEFAULTS.updateCheck.restartExitCode, 75);
  assert.equal(PKGSTEWARD_DEFAULTS.updateCheck.selfUpdateTimeoutMs, 180000);
  assert.equal(PKGSTEWARD_DEFAULTS.updateCheck.controlFilePrefix, 'restart-request');
  assert.equal(PKGSTEWARD_DEFAULTS.updateCheck.envKeys.launcherManaged, 'PKGSTEWARD_LAUNCHER_MANAGED');
  assert.equal(PKGSTEWARD_DEFAULTS.server.webPort, 24680);
  assert.equal(PKGSTEWARD_DEFAULTS.server.apiPort, 24681);
  assert.equal(
    PKGSTEWARD_DEFAULTS.endpoints.homepageUrl,
    'https://pkgsteward.vercel.app/',
  );
  assert.equal(
    PKGSTEWARD_DEFAULTS.endpoints.githubPackagesRegistryOrigin,
    'https://npm.pkg.github.com',
  );
  assert.equal(resolveDefaultCorsOrigin(), 'http://localhost:24680');
  assert.equal(resolveDefaultApiBaseUrl(), 'http://127.0.0.1:24681/api/v1');
  assert.equal(isLoopbackHostname('localhost'), true);
  assert.equal(isLoopbackHostname('LOCALHOST'), true);
  assert.equal(isLoopbackHostname('127.0.0.1'), true);
  assert.equal(isLoopbackHostname('[::1]'), true);
  assert.equal(isLoopbackHostname('::1'), true);
  assert.equal(isLoopbackHostname('example.com'), false);
  assert.equal(isLoopbackHostname(''), false);
});

test('loadPkgStewardDefaults resolves both monorepo and packaged layouts strictly and rejects symlinks', (t) => {
  const packagedRoot = makeTempDir(t, 'pkgsteward-defaults-pkg-');
  mkdirSync(join(packagedRoot, 'api', 'dist', 'config'), { recursive: true });
  copyFileSync(
    join(repoRoot, 'apps', 'api', 'src', 'config', 'pkgsteward.defaults.json'),
    join(packagedRoot, 'api', 'dist', 'config', 'pkgsteward.defaults.json'),
  );
  const loadedPackaged = loadPkgStewardDefaults(packagedRoot, { strictRoot: true });
  assert.equal(loadedPackaged.paths.appDataDirName, 'PkgSteward');

  const missingRoot = makeTempDir(t, 'pkgsteward-defaults-missing-');
  assert.throws(
    () => loadPkgStewardDefaults(missingRoot, { strictRoot: true }),
    /Could not locate pkgsteward\.defaults\.json/,
  );

  if (process.platform !== 'win32' || existsSync(join(packagedRoot, 'api', 'dist', 'config', 'pkgsteward.defaults.json'))) {
    const symRoot = makeTempDir(t, 'pkgsteward-defaults-sym-');
    const targetJson = join(symRoot, 'target.json');
    writeFileSync(targetJson, JSON.stringify({ server: { webPort: 24680 } }));
    mkdirSync(join(symRoot, 'api', 'dist', 'config'), { recursive: true });
    const linkPath = join(symRoot, 'api', 'dist', 'config', 'pkgsteward.defaults.json');
    let symlinkCreated = false;
    try {
      symlinkSync(targetJson, linkPath);
      symlinkCreated = true;
    } catch {
      // Unprivileged Windows hosts may disallow file symlinks without Developer Mode.
    }
    if (symlinkCreated) {
      assert.throws(
        () => loadPkgStewardDefaults(symRoot, { strictRoot: true }),
        /Refusing symlinked/,
      );
    }
  }
});
