import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  DEFAULT_API_BASE_URL,
  DEFAULT_CORS_ORIGIN,
  PKGSTEWARD_DEFAULTS,
  readRegularJsonFileStrict,
} from '@/config/pkgsteward-defaults';

describe('pkgsteward-defaults', () => {
  it('loads and deeply freezes every unified SSOT configuration section', () => {
    expect(Object.isFrozen(PKGSTEWARD_DEFAULTS)).toBe(true);
    expect(Object.isFrozen(PKGSTEWARD_DEFAULTS.runtime)).toBe(true);
    expect(Object.isFrozen(PKGSTEWARD_DEFAULTS.server)).toBe(true);
    expect(Object.isFrozen(PKGSTEWARD_DEFAULTS.paths)).toBe(true);
    expect(Object.isFrozen(PKGSTEWARD_DEFAULTS.endpoints)).toBe(true);
    expect(Object.isFrozen(PKGSTEWARD_DEFAULTS.updateCheck)).toBe(true);
    expect(Object.isFrozen(PKGSTEWARD_DEFAULTS.recovery)).toBe(true);
    expect(Object.isFrozen(PKGSTEWARD_DEFAULTS.settingsLimits)).toBe(true);
    expect(Object.isFrozen(PKGSTEWARD_DEFAULTS.pluginsHarness)).toBe(true);
    expect(Object.isFrozen(PKGSTEWARD_DEFAULTS.shortcuts)).toBe(true);
    expect(Object.isFrozen(PKGSTEWARD_DEFAULTS.protectedPaths)).toBe(true);
    expect(Object.isFrozen(PKGSTEWARD_DEFAULTS.posixPlatform)).toBe(true);
    expect(
      Object.isFrozen(
        PKGSTEWARD_DEFAULTS.protectedPaths.posixSensitiveProfileDirs,
      ),
    ).toBe(true);
    expect(
      Object.isFrozen(PKGSTEWARD_DEFAULTS.protectedPaths.posixUserSelfDirs),
    ).toBe(true);
    expect(
      PKGSTEWARD_DEFAULTS.protectedPaths.posixProtectedSubtrees,
    ).not.toContain('/opt');
    expect(
      PKGSTEWARD_DEFAULTS.protectedPaths.posixProtectedSubtrees,
    ).not.toContain('/var');
    expect(
      PKGSTEWARD_DEFAULTS.protectedPaths.posixProtectedSubtrees,
    ).not.toContain('/private/var');
    expect(PKGSTEWARD_DEFAULTS.posixPlatform.driveDetectTimeoutMs).toBe(10000);
    expect(PKGSTEWARD_DEFAULTS.posixPlatform.nodeManagerProbeTimeoutMs).toBe(
      5000,
    );
    expect(PKGSTEWARD_DEFAULTS.posixPlatform.readOnlyGlobalPrefixes).toContain(
      '/usr/local',
    );
    expect(PKGSTEWARD_DEFAULTS.posixPlatform.linuxIgnoredFsTypes).toContain(
      'overlay',
    );
    expect(
      PKGSTEWARD_DEFAULTS.posixPlatform.darwinIgnoredVolumeNames,
    ).toContain('Recovery');
    expect(Object.isFrozen(PKGSTEWARD_DEFAULTS.legacySettings)).toBe(true);
    expect(Object.isFrozen(PKGSTEWARD_DEFAULTS.cli)).toBe(true);
    expect(Object.isFrozen(PKGSTEWARD_DEFAULTS.cli.profiles)).toBe(true);
    expect(PKGSTEWARD_DEFAULTS.cli.profiles.node.cleanable).toBe(true);
    expect(PKGSTEWARD_DEFAULTS.cli.profiles.caches.cleanable).toBe(true);
    expect(PKGSTEWARD_DEFAULTS.cli.profiles.all.cleanable).toBe(false);

    expect(PKGSTEWARD_DEFAULTS.runtime.packageName).toBe('pkgsteward');
    expect(PKGSTEWARD_DEFAULTS.runtime.targetOs).toEqual([
      'win32',
      'darwin',
      'linux',
    ]);
    expect(PKGSTEWARD_DEFAULTS.runtime.supportedNodeMinimum).toBe('22.12.0');
    expect(PKGSTEWARD_DEFAULTS.runtime.supportedNodeRange).toBe('>=22.12');
    expect(Object.isFrozen(PKGSTEWARD_DEFAULTS.toolchain)).toBe(true);
    expect(PKGSTEWARD_DEFAULTS.toolchain.supportedManagers).toEqual([
      'npm',
      'pnpm',
      'yarn',
    ]);
    expect(PKGSTEWARD_DEFAULTS.toolchain.runnerMajors).toEqual({
      npm: [9, 10, 11, 12],
      pnpm: [9, 10, 11, 12],
    });
    expect(PKGSTEWARD_DEFAULTS.toolchain.runnerPrereleaseMajors).toEqual({
      npm: [11, 12],
      pnpm: [11, 12],
    });
    expect(PKGSTEWARD_DEFAULTS.toolchain.globalMajors).toEqual({
      npm: [9, 10, 11, 12],
      pnpm: [10, 11, 12],
      yarn: [1],
    });
    expect(PKGSTEWARD_DEFAULTS.toolchain.globalPrereleaseMajors).toEqual({
      pnpm: [11, 12],
    });
    expect(PKGSTEWARD_DEFAULTS.updateCheck.defaultEnabled).toBe(true);
    expect(PKGSTEWARD_DEFAULTS.updateCheck.restartExitCode).toBe(75);
    expect(PKGSTEWARD_DEFAULTS.updateCheck.selfUpdateTimeoutMs).toBe(180000);
    expect(PKGSTEWARD_DEFAULTS.updateCheck.controlFilePrefix).toBe(
      'restart-request',
    );
    expect(PKGSTEWARD_DEFAULTS.updateCheck.envKeys.launcherManaged).toBe(
      'PKGSTEWARD_LAUNCHER_MANAGED',
    );
    expect(PKGSTEWARD_DEFAULTS.server.loopbackHost).toBe('127.0.0.1');
    expect(PKGSTEWARD_DEFAULTS.server.webPort).toBe(24680);
    expect(PKGSTEWARD_DEFAULTS.server.apiPort).toBe(24681);
    expect(DEFAULT_CORS_ORIGIN).toBe('http://localhost:24680');
    expect(DEFAULT_API_BASE_URL).toBe('http://127.0.0.1:24681/api/v1');
    expect(PKGSTEWARD_DEFAULTS.paths.appDataDirName).toBe('PkgSteward');
    expect(PKGSTEWARD_DEFAULTS.paths.coLocatedDataDirName).toBe(
      'PkgStewardLog',
    );
    expect(PKGSTEWARD_DEFAULTS.paths.updateCacheFileName).toBe(
      'update-check.json',
    );
    expect(PKGSTEWARD_DEFAULTS.endpoints.homepageUrl).toBe(
      'https://pkgsteward.vercel.app/',
    );
    expect(PKGSTEWARD_DEFAULTS.endpoints.githubPackagesRegistryOrigin).toBe(
      'https://npm.pkg.github.com',
    );
    expect(Object.keys(PKGSTEWARD_DEFAULTS.shortcuts.defaults)).toHaveLength(
      14,
    );
    expect(
      Object.keys(PKGSTEWARD_DEFAULTS.shortcuts.reservedCombos).length,
    ).toBeGreaterThanOrEqual(40);
  });

  it('reads regular UTF-8/BOM JSON files strictly and rejects directories or symlinks', () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'pkgsteward-strict-json-'));
    try {
      const bomFile = join(tempDir, 'with-bom.json');
      writeFileSync(bomFile, '\uFEFF{"ok":true}', 'utf8');
      expect(readRegularJsonFileStrict(bomFile)).toEqual({ ok: true });
      expect(() => readRegularJsonFileStrict(tempDir)).toThrow(/non-regular/);

      const linkPath = join(tempDir, 'sym.json');
      let linkCreated = false;
      try {
        symlinkSync(bomFile, linkPath, 'file');
        linkCreated = true;
      } catch (err) {
        if ((err as NodeJS.ErrnoException)?.code !== 'EPERM') throw err;
      }
      if (linkCreated) {
        expect(() => readRegularJsonFileStrict(linkPath)).toThrow(/symlinked/);
      }
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
