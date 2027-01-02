import {
  DEFAULT_API_BASE_URL,
  DEFAULT_CORS_ORIGIN,
  isLoopbackHostname,
  PKGSTEWARD_DEFAULTS,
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
    expect(Object.isFrozen(PKGSTEWARD_DEFAULTS.releasePolicy)).toBe(true);
    expect(Object.isFrozen(PKGSTEWARD_DEFAULTS.releasePolicy.npmDistTags)).toBe(
      true,
    );
    expect(
      Object.isFrozen(PKGSTEWARD_DEFAULTS.releasePolicy.prereleaseChannels),
    ).toBe(true);
    expect(PKGSTEWARD_DEFAULTS.releasePolicy.batchFixThreshold).toBe(3);
    expect(PKGSTEWARD_DEFAULTS.releasePolicy.releaseTrainDays).toBe(7);
    expect(PKGSTEWARD_DEFAULTS.releasePolicy.rcSoakDays).toBe(7);
    expect(PKGSTEWARD_DEFAULTS.releasePolicy.prereleaseChannels).toEqual([
      'alpha',
      'beta',
      'rc',
    ]);
    expect(PKGSTEWARD_DEFAULTS.releasePolicy.npmDistTags).toEqual({
      alpha: 'alpha',
      beta: 'beta',
      rc: 'rc',
      stable: 'latest',
    });
    expect(
      Object.isFrozen(PKGSTEWARD_DEFAULTS.releasePolicy.userFacingTypes),
    ).toBe(true);
    expect(
      Object.isFrozen(PKGSTEWARD_DEFAULTS.releasePolicy.internalOnlyTypes),
    ).toBe(true);
    expect(
      Object.isFrozen(PKGSTEWARD_DEFAULTS.releasePolicy.internalOnlyScopes),
    ).toBe(true);
    expect(
      Object.isFrozen(PKGSTEWARD_DEFAULTS.releasePolicy.securityPatterns),
    ).toBe(true);
    expect(
      Object.isFrozen(
        PKGSTEWARD_DEFAULTS.releasePolicy.expeditedSecurityImpactLevels,
      ),
    ).toBe(true);
    expect(PKGSTEWARD_DEFAULTS.releasePolicy.userFacingTypes).toEqual([
      'feat',
      'fix',
      'perf',
      'revert',
    ]);
    expect(PKGSTEWARD_DEFAULTS.releasePolicy.internalOnlyTypes).toContain(
      'docs',
    );
    expect(PKGSTEWARD_DEFAULTS.releasePolicy.internalOnlyScopes).toContain(
      'deps-dev',
    );
    expect(
      PKGSTEWARD_DEFAULTS.releasePolicy.securityPatterns.length,
    ).toBeGreaterThanOrEqual(2);
    expect(
      PKGSTEWARD_DEFAULTS.releasePolicy.expeditedSecurityImpactLevels,
    ).toEqual(['high', 'critical']);
    expect(PKGSTEWARD_DEFAULTS.cli.profiles.node.cleanable).toBe(true);
    expect(PKGSTEWARD_DEFAULTS.cli.profiles.caches.cleanable).toBe(true);
    expect(PKGSTEWARD_DEFAULTS.cli.profiles.all.cleanable).toBe(false);

    expect(PKGSTEWARD_DEFAULTS.runtime.packageName).toBe('pkgsteward');
    expect(PKGSTEWARD_DEFAULTS.runtime.defaultScanRootPaths).toBe('*');
    expect(PKGSTEWARD_DEFAULTS.runtime.defaultMaxScanDepth).toBe(0);
    expect(PKGSTEWARD_DEFAULTS.runtime.defaultLocale).toBe('vi');
    expect(PKGSTEWARD_DEFAULTS.runtime.envKeys.scanRootPaths).toBe(
      'SCAN_ROOT_PATHS',
    );
    expect(PKGSTEWARD_DEFAULTS.server.startupTimeoutMs).toBe(120000);
    expect(PKGSTEWARD_DEFAULTS.server.jsonBodyLimit).toBe('10mb');
    expect(PKGSTEWARD_DEFAULTS.paths.lastScanCacheFileName).toBe(
      'last-scan.json',
    );
    expect(PKGSTEWARD_DEFAULTS.recovery.defaults.auditLogMaxBytes).toBe(
      10 * 1024 * 1024,
    );
    expect(PKGSTEWARD_DEFAULTS.recovery.defaults.auditLogMaxArchives).toBe(5);
    expect(PKGSTEWARD_DEFAULTS.pluginsHarness.installMarkerFileName).toBe(
      '.pkgsteward-install.json',
    );
    expect(PKGSTEWARD_DEFAULTS.pluginsHarness.maxManifestBytes).toBe(64 * 1024);
    expect(PKGSTEWARD_DEFAULTS.pluginsHarness.maxArchiveEntries).toBe(200);
    expect(PKGSTEWARD_DEFAULTS.platform.driveDetectTimeoutMs).toBe(10000);
    expect(PKGSTEWARD_DEFAULTS.platform.recycleTimeoutMs).toBe(60000);
    expect(PKGSTEWARD_DEFAULTS.platform.processSnapshotTimeoutMs).toBe(10000);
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
      'https://pkgsteward.js.org/',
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
    expect(Object.isFrozen(PKGSTEWARD_DEFAULTS.ui)).toBe(true);
    expect(Object.isFrozen(PKGSTEWARD_DEFAULTS.ui.bootSplash)).toBe(true);
    expect(PKGSTEWARD_DEFAULTS.ui.bootSplash).toEqual({
      minVisibleMs: 260,
      fadeOutMs: 220,
      mediaWaitMs: 2800,
      maxWaitMs: 4500,
      skipActionDelayMs: 1400,
    });
    expect(PKGSTEWARD_DEFAULTS.ui.bootSplash.minVisibleMs).toBeLessThan(
      PKGSTEWARD_DEFAULTS.ui.bootSplash.skipActionDelayMs,
    );
    expect(PKGSTEWARD_DEFAULTS.ui.bootSplash.skipActionDelayMs).toBeLessThan(
      PKGSTEWARD_DEFAULTS.ui.bootSplash.mediaWaitMs,
    );
    expect(PKGSTEWARD_DEFAULTS.ui.bootSplash.mediaWaitMs).toBeLessThan(
      PKGSTEWARD_DEFAULTS.ui.bootSplash.maxWaitMs,
    );
  });

  it('recognizes configured loopback hostnames and bare IPv6 loopback', () => {
    expect(isLoopbackHostname('localhost')).toBe(true);
    expect(isLoopbackHostname('LOCALHOST')).toBe(true);
    expect(isLoopbackHostname('127.0.0.1')).toBe(true);
    expect(isLoopbackHostname('[::1]')).toBe(true);
    expect(isLoopbackHostname('::1')).toBe(true);
    expect(isLoopbackHostname('example.com')).toBe(false);
    expect(isLoopbackHostname('')).toBe(false);
  });
});
