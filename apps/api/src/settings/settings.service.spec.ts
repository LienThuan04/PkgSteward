import 'reflect-metadata';
import { ConfigService } from '@nestjs/config';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ISettingsFs } from '@/settings/storage/settings-fs';
import {
  ConflictException,
  NotFoundException,
  ValidationException,
} from '@/common/exceptions/app.exception';
import { STARTUP_CORRUPT_SETTINGS_BACKUP_KEY } from '@/config/settings/config-loader';
import { SETTINGS_SCHEMA_VERSION } from '@/config/settings/settings-schema';
import type { AppPathsService } from '@/core/app-paths/app-paths.service';
import type { AuditLogService } from '@/core/audit-log/audit-log.service';
import { DomainEventsService } from '@/core/events/domain-events.service';
import { MutationGateService } from '@/core/mutation-gate/mutation-gate.service';
import type { PathGuardService } from '@/core/path-guard/path-guard.service';
import { PluginCatalogRegistry } from '@/core/plugins/plugin-catalog.registry';
import { RuntimeConfigService } from '@/core/runtime-config/runtime-config.service';
import type { IDriveDetector } from '@/platform/interfaces/drive-detector.interface';
import { SettingsService } from '@/settings/settings.service';

describe('SettingsService', () => {
  let root: string;

  const createFixture = (
    env: Record<string, string | undefined> = {},
    fsOverride?: ISettingsFs,
    hostPlatform?: NodeJS.Platform,
  ) => {
    const dataDir = join(root, 'data');
    const appPaths = {
      dataDir,
      logsDir: join(dataDir, 'logs'),
      cacheDir: join(dataDir, 'cache'),
      pluginsDir: join(dataDir, 'plugins'),
      settingsFilePath: join(dataDir, 'settings.json'),
      auditLogFilePath: join(dataDir, 'logs', 'dangerous-operations.jsonl'),
      appInstallDir: join(root, 'app'),
      sourceCheckoutDir: root,
    } as AppPathsService;

    const runtimeConfig = new RuntimeConfigService(
      new ConfigService({
        SCAN_ROOT_PATHS: env.SCAN_ROOT_PATHS ?? '*',
        MAX_SCAN_DEPTH: env.MAX_SCAN_DEPTH ? Number(env.MAX_SCAN_DEPTH) : 0,
        HOST: env.HOST ?? '127.0.0.1',
        PORT: env.PORT ? Number(env.PORT) : 24681,
        ...(env.PKGSTEWARD_PLUGINS_HARNESS_DIR !== undefined
          ? {
              PKGSTEWARD_PLUGINS_HARNESS_DIR:
                env.PKGSTEWARD_PLUGINS_HARNESS_DIR,
            }
          : {}),
      }),
    );
    const pathGuard = {
      reloadScanRoots: jest.fn(),
      isInsideProtectedTree: jest.fn((p: string) =>
        Promise.resolve(p.toLowerCase().includes('windows')),
      ),
      findDenyReason: jest.fn((p: string) => {
        const lower = p.trim().toLowerCase();
        if (
          lower.includes('windows') ||
          /^[a-z]:\\?$/.test(lower) ||
          lower === '/'
        ) {
          return Promise.resolve('protected system location');
        }
        return Promise.resolve(null);
      }),
    };
    const auditLog = {
      append: jest.fn((record: unknown) => {
        void record;
        return Promise.resolve();
      }),
    };
    const gate = new MutationGateService();
    const events = new DomainEventsService();
    const scanner = {
      invalidateForConfigChange: jest.fn(() => Promise.resolve()),
    };
    const diskUsage = {
      clearCache: jest.fn(),
    };
    const projects = {
      invalidateAllAfterMutation: jest.fn(),
    };
    events.on('settings.scan-scope-changed', () =>
      scanner.invalidateForConfigChange(),
    );
    events.on('settings.scan-scope-changed', () => {
      diskUsage.clearCache();
    });
    events.on('settings.scan-scope-changed', () => {
      projects.invalidateAllAfterMutation();
    });
    const catalogRegistry = new PluginCatalogRegistry();
    const driveDetector: IDriveDetector = {
      listFixedDrives: jest.fn(() => Promise.resolve(['C:\\', 'D:\\'])),
    };

    const service = new SettingsService(
      appPaths,
      runtimeConfig,
      pathGuard as unknown as PathGuardService,
      auditLog as unknown as AuditLogService,
      gate,
      events,
      catalogRegistry,
      driveDetector,
      env,
      undefined,
      fsOverride,
      undefined,
      hostPlatform,
    );

    return {
      service,
      appPaths,
      runtimeConfig,
      pathGuard,
      auditLog,
      gate,
      events,
      scanner,
      diskUsage,
      projects,
      catalogRegistry,
      driveDetector,
    };
  };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'pkgsteward-settings-unit-'));
  });

  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('tracks accurate value sources (env vs default vs settings) and preserves env when saving UI preferences', async () => {
    const f = createFixture({ SCAN_ROOT_PATHS: join(root, 'Projects') });
    const initial = await f.service.getSnapshot();
    expect(initial.document.runtime.scanRootPaths).toBe(join(root, 'Projects'));
    expect(initial.sources.runtime.scanRootPaths).toBe('env');
    expect(initial.sources.runtime.maxScanDepth).toBe('default');

    const updated = await f.service.updatePreferences({
      appearance: {
        themePreset: 'ocean',
        fontFamily: 'be-vietnam-pro',
        navigationLayout: 'sidebar',
      },
      behavior: { defaultPageSize: 50 },
    });

    expect(updated.document.appearance.themePreset).toBe('ocean');
    expect(updated.document.appearance.navigationLayout).toBe('sidebar');
    expect(updated.document.behavior.defaultPageSize).toBe(50);
    // Env override must still be preserved because runtime was untouched
    expect(updated.document.runtime.scanRootPaths).toBe(join(root, 'Projects'));
    expect(updated.sources.runtime.scanRootPaths).toBe('env');

    const rawOnDisk = JSON.parse(
      readFileSync(f.appPaths.settingsFilePath, 'utf8'),
    ) as Record<string, unknown>;
    expect(rawOnDisk).not.toHaveProperty('runtime');
  });

  it('rejects privileged runtime/server/plugin-dir fields on PATCH /settings/preferences', async () => {
    const f = createFixture();
    await expect(
      f.service.updatePreferences({ runtime: { scanRootPaths: 'D:\\x' } }),
    ).rejects.toThrow(ValidationException);
    await expect(
      f.service.updatePreferences({ server: { port: 9999 } }),
    ).rejects.toThrow(ValidationException);
    await expect(
      f.service.updatePreferences({ plugins: { allowLocalPlugins: true } }),
    ).rejects.toThrow(ValidationException);
  });

  it('enforces Tier B preview -> confirm -> risk ack, reloads PathGuard & RuntimeConfig, invalidates caches, and writes intent+result audit log', async () => {
    const f = createFixture({ SCAN_ROOT_PATHS: join(root, 'Work') });

    // Expanding back to "*" carries BROAD_SCAN_ROOTS high risk
    const preview = await f.service.previewUpdate({
      runtime: { scanRootPaths: '*', npmCommandTimeoutMs: 15000 },
    });
    expect(preview.clearsScanCache).toBe(true);
    expect(preview.risk.level).toBe('high');
    expect(preview.risk.reasons.map((r) => r.code)).toContain(
      'BROAD_SCAN_ROOTS',
    );
    expect(preview).not.toHaveProperty('restartRequiredFields');

    // Missing confirm or missing risk ack fails cleanly
    await expect(
      f.service.executePreviewedAction('update', {
        previewId: preview.previewId,
        confirm: false,
      }),
    ).rejects.toThrow(ValidationException);
    await expect(
      f.service.executePreviewedAction('update', {
        previewId: preview.previewId,
        confirm: true,
        acknowledgedRisks: [],
      }),
    ).rejects.toThrow(ValidationException);

    const applied = await f.service.executePreviewedAction('update', {
      previewId: preview.previewId,
      confirm: true,
      acknowledgedRisks: ['BROAD_SCAN_ROOTS'],
    });

    expect(applied.document.runtime.scanRootPaths).toBe('*');
    expect(applied.sources.runtime.scanRootPaths).toBe('settings');
    expect(applied.runningServer).toMatchObject({
      host: '127.0.0.1',
      port: 24681,
      address: '127.0.0.1:24681',
      mode: 'development',
    });
    expect(applied.runningServer.version).toBeTruthy();
    expect(applied.document).not.toHaveProperty('server');
    expect(applied).not.toHaveProperty('restartRequiredFields');
    expect(f.runtimeConfig.getNpmCommandTimeoutMs()).toBe(15000);
    expect(f.pathGuard.reloadScanRoots).toHaveBeenCalledWith('*');
    expect(f.scanner.invalidateForConfigChange).toHaveBeenCalledTimes(1);
    expect(f.diskUsage.clearCache).toHaveBeenCalledTimes(1);
    expect(f.projects.invalidateAllAfterMutation).toHaveBeenCalledTimes(1);
    expect(f.auditLog.append).toHaveBeenCalledTimes(2);
    expect(f.auditLog.append.mock.calls[0][0]).toMatchObject({
      operation: 'settings.update',
      phase: 'intent',
    });
    expect(f.auditLog.append.mock.calls[1][0]).toMatchObject({
      operation: 'settings.update',
      phase: 'result',
      result: 'completed',
    });

    // Replay of consumed preview fails
    await expect(
      f.service.executePreviewedAction('update', {
        previewId: preview.previewId,
        confirm: true,
        acknowledgedRisks: ['BROAD_SCAN_ROOTS'],
      }),
    ).rejects.toThrow(NotFoundException);
  });

  it('blocks Tier B execute with 409 CONFLICT when MutationGate or a running job is active', async () => {
    const f = createFixture({ SCAN_ROOT_PATHS: join(root, 'Initial') });
    const preview = await f.service.previewUpdate({
      runtime: { maxScanDepth: 2 },
    });

    const readLease = f.gate.enterRead();
    await expect(
      f.service.executePreviewedAction('update', {
        previewId: preview.previewId,
        confirm: true,
      }),
    ).rejects.toThrow(ConflictException);
    f.gate.leaveRead(readLease);
    expect(f.gate.isBusy()).toBe(false);

    const token = f.gate.tryEnter()!;
    await expect(
      f.service.executePreviewedAction('update', {
        previewId: preview.previewId,
        confirm: true,
      }),
    ).rejects.toThrow(ConflictException);
    f.gate.leave(token);
  });

  it('blocks protected plugin directories and supports export/import (including legacy flat) & reset flows', async () => {
    const f = createFixture();
    const protectedDir =
      process.platform === 'win32'
        ? 'C:\\Windows\\Plugins'
        : join(root, 'fake-windows-dir', 'plugins');
    await expect(
      f.service.previewUpdate({ plugins: { directory: protectedDir } }),
    ).rejects.toThrow(
      'plugins.directory cannot point inside a protected system or application directory',
    );

    // Legacy flat import preview + execute silently drops server keys
    const importPreview = await f.service.previewImport({
      SCAN_ROOT_PATHS: join(root, 'LegacyRoot'),
      MAX_SCAN_DEPTH: 3,
      HOST: '0.0.0.0',
      PORT: 24700,
      MODE: 'production',
    });
    expect(importPreview.action).toBe('import');
    expect(importPreview.clearsScanCache).toBe(true);
    const imported = await f.service.executePreviewedAction('import', {
      previewId: importPreview.previewId,
      confirm: true,
    });
    expect(imported.document.runtime.scanRootPaths).toBe(
      join(root, 'LegacyRoot'),
    );
    expect(imported.document).not.toHaveProperty('server');
    const savedAfterImport = JSON.parse(
      readFileSync(f.appPaths.settingsFilePath, 'utf8'),
    ) as Record<string, unknown>;
    expect(savedAfterImport).not.toHaveProperty('server');
    expect(savedAfterImport).not.toHaveProperty('HOST');
    expect(savedAfterImport).not.toHaveProperty('PORT');
    expect(savedAfterImport).not.toHaveProperty('MODE');

    // Structured backup import with legacy server section silently drops server
    const structuredImportPreview = await f.service.previewImport({
      schemaVersion: 1,
      server: { host: '0.0.0.0', port: 24999, mode: 'production' },
      runtime: { scanRootPaths: join(root, 'LegacyRoot') },
      appearance: { themePreset: 'ocean' },
    });
    const structuredImported = await f.service.executePreviewedAction(
      'import',
      {
        previewId: structuredImportPreview.previewId,
        confirm: true,
      },
    );
    expect(structuredImported.document.appearance.themePreset).toBe('ocean');
    expect(structuredImported.document).not.toHaveProperty('server');
    const savedAfterStructuredImport = JSON.parse(
      readFileSync(f.appPaths.settingsFilePath, 'utf8'),
    ) as Record<string, unknown>;
    expect(savedAfterStructuredImport).not.toHaveProperty('server');

    // Reset appearance + runtime
    await f.service.updatePreferences({ appearance: { themePreset: 'slate' } });
    const resetPreview = await f.service.previewReset('all');
    expect(resetPreview.action).toBe('reset');
    const afterReset = await f.service.executePreviewedAction('reset', {
      previewId: resetPreview.previewId,
      confirm: true,
      acknowledgedRisks: ['BROAD_SCAN_ROOTS'],
    });
    expect(afterReset.document.appearance.themePreset).toBe('default');
    expect(afterReset.document.runtime.scanRootPaths).toBe('*');
  });

  it('migrates legacy flat settings.json on disk cleanly during updatePreferences', async () => {
    const f = createFixture();
    const fs = await import('node:fs');
    fs.mkdirSync(f.appPaths.dataDir, { recursive: true });
    writeFileSync(
      f.appPaths.settingsFilePath,
      JSON.stringify({ MAX_SCAN_DEPTH: 5 }),
    );
    const snap = await f.service.updatePreferences({
      appearance: { fontScale: 110 },
    });
    expect(snap.document.runtime.maxScanDepth).toBe(5);
    expect(snap.document.appearance.fontScale).toBe(110);
  });

  it('normalizes comma-only scanRootPaths to "*" with BROAD_SCAN_ROOTS risk and blocks junctions targeting protected dirs', async () => {
    const f = createFixture({ SCAN_ROOT_PATHS: join(root, 'Work') });
    const preview = await f.service.previewUpdate({
      runtime: { scanRootPaths: ' , , ' },
    });
    expect(preview.targetDocument.runtime.scanRootPaths).toBe('*');
    expect(preview.risk.level).toBe('high');
    expect(preview.risk.reasons.map((r) => r.code)).toContain(
      'BROAD_SCAN_ROOTS',
    );

    const protectedTarget = join(root, 'fake-windows-dir');
    const junctionPath = join(root, 'safe-plugin-link');
    mkdirSync(protectedTarget, { recursive: true });
    symlinkSync(
      protectedTarget,
      junctionPath,
      process.platform === 'win32' ? 'junction' : 'dir',
    );

    await expect(
      f.service.previewUpdate({
        plugins: { directory: join(junctionPath, 'nested') },
      }),
    ).rejects.toThrow(
      'plugins.directory cannot resolve inside a protected system or application directory',
    );

    // Drive/filesystem root is blocked by findDenyReason
    await expect(
      f.service.previewUpdate({
        plugins: { directory: process.platform === 'win32' ? 'C:\\' : '/' },
      }),
    ).rejects.toThrow(ValidationException);

    // Merged key limit check returns ValidationException (400) rather than raw Error (500)
    const firstBatch = Object.fromEntries(
      Array.from({ length: 40 }, (_, i) => [`k${i}`, i]),
    );
    const secondBatch = Object.fromEntries(
      Array.from({ length: 15 }, (_, i) => [`m${i}`, i]),
    );
    await f.service.updatePreferences({ desktop: firstBatch });
    await expect(
      f.service.updatePreferences({ desktop: secondBatch }),
    ).rejects.toThrow(ValidationException);
  });

  it('returns an empty fallback plugin catalog when no provider is registered and emits settings.plugins-reset on plugins reset', async () => {
    const f = createFixture();
    const initial = await f.service.getSnapshot();
    expect(initial.availableDrives).toEqual(['C:\\', 'D:\\']);
    expect(initial.plugins.discovered).toEqual([]);
    expect(initial.plugins.extensionPoints).toEqual([]);
    expect(initial.plugins.pluginsDir).toBe(f.appPaths.pluginsDir);

    const resetEvents: unknown[] = [];
    f.events.on('settings.plugins-reset', (payload) => {
      resetEvents.push(payload);
    });

    const resetPreview = await f.service.previewReset('plugins');
    await f.service.executePreviewedAction('reset', {
      previewId: resetPreview.previewId,
      confirm: true,
    });
    expect(resetEvents).toHaveLength(1);
  });

  it('caches availableDrives across preference updates, refreshes on getSnapshot, deduplicates concurrent probes, and recovers after probe failure', async () => {
    const f = createFixture();
    const listMock = jest.spyOn(f.driveDetector, 'listFixedDrives');

    // 1. Initial getSnapshot populates availableDrives via listFixedDrives
    const snap1 = await f.service.getSnapshot();
    expect(snap1.availableDrives).toEqual(['C:\\', 'D:\\']);
    expect(listMock).toHaveBeenCalledTimes(1);

    // 2. Repeated preference PATCHes reuse cached availableDrives without re-spawning PowerShell
    const pref1 = await f.service.updatePreferences({
      appearance: { surfaceOpacity: 60 },
    });
    const pref2 = await f.service.updatePreferences({
      appearance: { textCustomColor: '#22d3ee', textColorMode: 'custom' },
    });
    expect(pref1.availableDrives).toEqual(['C:\\', 'D:\\']);
    expect(pref2.availableDrives).toEqual(['C:\\', 'D:\\']);
    expect(listMock).toHaveBeenCalledTimes(1);

    // 3. Explicit getSnapshot refreshes availableDrives
    listMock.mockResolvedValueOnce(['C:\\', 'D:\\', 'E:\\']);
    const snap2 = await f.service.getSnapshot();
    expect(snap2.availableDrives).toEqual(['C:\\', 'D:\\', 'E:\\']);
    expect(listMock).toHaveBeenCalledTimes(2);

    // 4. Concurrent getSnapshot calls share one in-flight probe
    let resolvePending!: (value: string[]) => void;
    listMock.mockImplementationOnce(
      () =>
        new Promise<string[]>((resolve) => {
          resolvePending = resolve;
        }),
    );
    const pA = f.service.getSnapshot();
    const pB = f.service.getSnapshot();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(listMock).toHaveBeenCalledTimes(3);
    resolvePending(['C:\\', 'F:\\']);
    const [concurrentA, concurrentB] = await Promise.all([pA, pB]);
    expect(concurrentA.availableDrives).toEqual(['C:\\', 'F:\\']);
    expect(concurrentB.availableDrives).toEqual(['C:\\', 'F:\\']);

    // 5. Probe failure falls back to previous cache without poisoning later probes
    listMock.mockRejectedValueOnce(new Error('WMI timeout'));
    const failedRefresh = await f.service.getSnapshot();
    expect(failedRefresh.availableDrives).toEqual(['C:\\', 'F:\\']);
    expect(listMock).toHaveBeenCalledTimes(4);

    listMock.mockResolvedValueOnce(['C:\\', 'G:\\']);
    const recovered = await f.service.getSnapshot();
    expect(recovered.availableDrives).toEqual(['C:\\', 'G:\\']);
    expect(listMock).toHaveBeenCalledTimes(5);

    // 6. Expired cache TTL triggers a fresh probe even on updatePreferences
    const baseNow = Date.now();
    const nowSpy = jest.spyOn(Date, 'now');
    try {
      nowSpy.mockReturnValue(baseNow + 31_000);
      listMock.mockResolvedValueOnce(['C:\\', 'H:\\']);
      const expiredPref = await f.service.updatePreferences({
        appearance: { surfaceOpacity: 65 },
      });
      expect(expiredPref.availableDrives).toEqual(['C:\\', 'H:\\']);
      expect(listMock).toHaveBeenCalledTimes(6);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it('enforces MutationGate, reader exclusion, and intent+result audit logs on updatePreferences', async () => {
    const f = createFixture();

    // 1. Busy MutationGate blocks with 409 CONFLICT
    const token = f.gate.tryEnter()!;
    await expect(
      f.service.updatePreferences({ appearance: { fontScale: 105 } }),
    ).rejects.toThrow(ConflictException);
    f.gate.leave(token);

    // 2. Active reader leases block and always release the gate
    const readLease = f.gate.enterRead();
    await expect(
      f.service.updatePreferences({ appearance: { fontScale: 105 } }),
    ).rejects.toThrow(ConflictException);
    expect(f.gate.isBusy()).toBe(false);
    f.gate.leaveRead(readLease);

    // 3. Success path emits intent + completed result audit records
    f.auditLog.append.mockClear();
    await f.service.updatePreferences({ appearance: { fontScale: 105 } });
    expect(f.auditLog.append).toHaveBeenCalledTimes(2);
    expect(f.auditLog.append.mock.calls[0][0]).toMatchObject({
      operation: 'settings.preferences',
      phase: 'intent',
      targets: ['appearance'],
    });
    expect(f.auditLog.append.mock.calls[1][0]).toMatchObject({
      operation: 'settings.preferences',
      phase: 'result',
      result: 'completed',
    });
  });

  it('round-trips accessibility preferences via updatePreferences and resets cleanly via previewReset', async () => {
    const f = createFixture();
    const updated = await f.service.updatePreferences({
      appearance: {
        reducedMotion: 'reduce',
        reduceTransparency: 'reduce',
        highContrastBorders: true,
        focusRingStyle: 'enhanced',
        underlineLinks: true,
        largeTargets: true,
        readableSpacing: true,
        showBreadcrumbs: true,
      },
    });

    expect(updated.document.appearance).toMatchObject({
      reducedMotion: 'reduce',
      reduceTransparency: 'reduce',
      highContrastBorders: true,
      focusRingStyle: 'enhanced',
      underlineLinks: true,
      largeTargets: true,
      readableSpacing: true,
      showBreadcrumbs: true,
    });

    const resetPreview = await f.service.previewReset('appearance');
    expect(resetPreview.changes.length).toBeGreaterThanOrEqual(8);
    const afterReset = await f.service.executePreviewedAction('reset', {
      previewId: resetPreview.previewId,
      confirm: true,
    });

    expect(afterReset.document.appearance).toMatchObject({
      reducedMotion: 'system',
      reduceTransparency: 'system',
      highContrastBorders: false,
      focusRingStyle: 'default',
      underlineLinks: false,
      largeTargets: false,
      readableSpacing: false,
      showBreadcrumbs: false,
    });
  });

  it('round-trips Wave 1B headerStyle, pill radius, and region density overrides and resets cleanly via previewReset', async () => {
    const f = createFixture();
    const updated = await f.service.updatePreferences({
      appearance: {
        radius: 'pill',
        headerStyle: 'floating-pill',
        headerDensity: 'compact',
        dockDensity: 'spacious',
      },
    });

    expect(updated.document.appearance).toMatchObject({
      radius: 'pill',
      headerStyle: 'floating-pill',
      headerDensity: 'compact',
      dockDensity: 'spacious',
    });

    const resetPreview = await f.service.previewReset('appearance');
    expect(resetPreview.changes.length).toBeGreaterThanOrEqual(4);
    const afterReset = await f.service.executePreviewedAction('reset', {
      previewId: resetPreview.previewId,
      confirm: true,
    });

    expect(afterReset.document.appearance).toMatchObject({
      radius: 'default',
      headerStyle: 'standard',
      headerDensity: 'inherit',
      dockDensity: 'inherit',
    });
  });

  it('persists 4-edge navigationLayout (bottombar and sidebar-right) with floating-pill headerStyle and resets to topbar', async () => {
    const f = createFixture();
    const bottomSnap = await f.service.updatePreferences({
      appearance: {
        navigationLayout: 'bottombar',
        headerStyle: 'floating-pill',
      },
    });
    expect(bottomSnap.document.appearance).toMatchObject({
      navigationLayout: 'bottombar',
      headerStyle: 'floating-pill',
    });

    const rightSnap = await f.service.updatePreferences({
      appearance: {
        navigationLayout: 'sidebar-right',
        headerStyle: 'floating-pill',
        sidebarCollapsed: true,
      },
    });
    expect(rightSnap.document.appearance).toMatchObject({
      navigationLayout: 'sidebar-right',
      headerStyle: 'floating-pill',
      sidebarCollapsed: true,
    });

    const resetPreview = await f.service.previewReset('appearance');
    expect(resetPreview.changes.length).toBeGreaterThanOrEqual(3);
    const afterReset = await f.service.executePreviewedAction('reset', {
      previewId: resetPreview.previewId,
      confirm: true,
    });
    expect(afterReset.document.appearance).toMatchObject({
      navigationLayout: 'topbar',
      headerStyle: 'standard',
      sidebarCollapsed: false,
    });
  });

  it('surfaces startup/runtime corrupt settings backup path and clears it after writing clean settings', async () => {
    const fHealthy = createFixture();
    const healthySnap = await fHealthy.service.getSnapshot();
    expect(healthySnap.corruptBackupPath).toBeNull();

    // Runtime corrupt settings.json on disk is quarantined rather than throwing 500
    mkdirSync(fHealthy.appPaths.dataDir, { recursive: true });
    writeFileSync(fHealthy.appPaths.settingsFilePath, '{bad-json', 'utf8');
    const degradedSnap = await fHealthy.service.getSnapshot();
    expect(degradedSnap.corruptBackupPath).toBeTruthy();
    expect(
      degradedSnap.corruptBackupPath!.startsWith(fHealthy.appPaths.dataDir),
    ).toBe(true);
    expect(existsSync(degradedSnap.corruptBackupPath!)).toBe(true);
    expect(existsSync(fHealthy.appPaths.settingsFilePath)).toBe(false);

    // Reset preview + execute succeeds and clears corruptBackupPath to null
    const resetPreview = await fHealthy.service.previewReset('all');
    const afterReset = await fHealthy.service.executePreviewedAction('reset', {
      previewId: resetPreview.previewId,
      confirm: true,
    });
    expect(afterReset.corruptBackupPath).toBeNull();
    expect(existsSync(fHealthy.appPaths.settingsFilePath)).toBe(true);

    // Startup backup path from ConfigService is also surfaced until clean write
    const startupBackup = join(
      fHealthy.appPaths.dataDir,
      'settings.json.corrupt.1733550000000.bak',
    );
    const startupService = new SettingsService(
      fHealthy.appPaths,
      fHealthy.runtimeConfig,
      fHealthy.pathGuard as unknown as PathGuardService,
      fHealthy.auditLog as unknown as AuditLogService,
      fHealthy.gate,
      fHealthy.events,
      fHealthy.catalogRegistry,
      fHealthy.driveDetector,
      {},
      new ConfigService({
        [STARTUP_CORRUPT_SETTINGS_BACKUP_KEY]: startupBackup,
      }),
    );
    const startupSnap = await startupService.getSnapshot();
    expect(startupSnap.corruptBackupPath).toBe(startupBackup);
    const afterPref = await startupService.updatePreferences({
      appearance: { fontScale: 105 },
    });
    expect(afterPref.corruptBackupPath).toBeNull();
    await expect(startupService.onModuleDestroy()).resolves.toBeUndefined();
    expect(readdirSync(fHealthy.appPaths.dataDir).length).toBeGreaterThan(0);
  });

  it('ignores startup corrupt backup paths equal to or outside dataDir and drains in-flight writes on onModuleDestroy', async () => {
    const f = createFixture();
    const invalidStartupService = new SettingsService(
      f.appPaths,
      f.runtimeConfig,
      f.pathGuard as unknown as PathGuardService,
      f.auditLog as unknown as AuditLogService,
      f.gate,
      f.events,
      f.catalogRegistry,
      f.driveDetector,
      {},
      new ConfigService({
        [STARTUP_CORRUPT_SETTINGS_BACKUP_KEY]: f.appPaths.dataDir,
      }),
    );
    expect(
      (await invalidStartupService.getSnapshot()).corruptBackupPath,
    ).toBeNull();

    // onModuleDestroy awaits an in-flight write gated by a deferred promise
    let releaseWrite!: () => void;
    const writeGate = new Promise<void>((resolve) => {
      releaseWrite = resolve;
    });
    let enteredWrite!: () => void;
    const writeEntered = new Promise<void>((resolve) => {
      enteredWrite = resolve;
    });
    const storeAny = (
      f.service as unknown as {
        store: { writeOverridesAtomic: (overrides: unknown) => Promise<void> };
      }
    ).store;
    const writeSpy = jest
      .spyOn(storeAny, 'writeOverridesAtomic')
      .mockImplementationOnce(async (overrides) => {
        enteredWrite();
        await writeGate;
        writeSpy.mockRestore();
        return storeAny.writeOverridesAtomic(overrides);
      });

    const updatePromise = f.service.updatePreferences({
      appearance: { fontScale: 110 },
    });
    await writeEntered;

    let destroyed = false;
    const destroyPromise = f.service.onModuleDestroy().then(() => {
      destroyed = true;
    });
    await new Promise<void>((done) => setImmediate(done));
    expect(destroyed).toBe(false);

    releaseWrite();
    await Promise.all([updatePromise, destroyPromise]);
    expect(destroyed).toBe(true);
  });

  it('tracks endpoints sources, rejects endpoints on /preferences, hot-reloads RuntimeConfig on preview -> execute, and supports endpoints reset', async () => {
    const f = createFixture({
      NPM_REGISTRY_URL: 'https://env-registry.example',
      NPM_WEB_HOSTS: 'npmjs.com,npm.example',
    });

    const initial = await f.service.getSnapshot();
    expect(initial.sources.endpoints).toEqual({
      npmRegistryOrigin: 'env',
      yarnRegistryOrigin: 'default',
      npmWebHosts: 'env',
      githubOrigin: 'default',
      githubCodeloadOrigin: 'default',
      advisoryAllowedHosts: 'default',
    });
    expect(initial.document.endpoints.npmRegistryOrigin).toBe(
      'https://env-registry.example',
    );
    expect(initial.document.endpoints.npmWebHosts).toEqual([
      'npmjs.com',
      'npm.example',
    ]);

    await expect(
      f.service.updatePreferences({
        endpoints: { npmRegistryOrigin: 'https://mirror.example' },
      }),
    ).rejects.toThrow(ValidationException);

    const preview = await f.service.previewUpdate({
      endpoints: {
        npmRegistryOrigin: 'https://mirror.example/',
        advisoryAllowedHosts: ['GitHub.com', 'advisory.example'],
      },
    });
    expect(preview.hotReloadFields).toEqual([
      'endpoints.advisoryAllowedHosts',
      'endpoints.npmRegistryOrigin',
    ]);
    expect(preview).not.toHaveProperty('restartRequiredFields');
    expect(preview.risk.level).toBe('high');
    expect(preview.risk.reasons).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'EXTERNAL_ENDPOINTS_CHANGED',
          level: 'high',
        }),
      ]),
    );

    await expect(
      f.service.executePreviewedAction('update', {
        previewId: preview.previewId,
        confirm: true,
        acknowledgedRisks: [],
      }),
    ).rejects.toThrow(ValidationException);

    const applied = await f.service.executePreviewedAction('update', {
      previewId: preview.previewId,
      confirm: true,
      acknowledgedRisks: ['EXTERNAL_ENDPOINTS_CHANGED'],
    });
    expect(applied.sources.endpoints.npmRegistryOrigin).toBe('settings');
    expect(applied.sources.endpoints.advisoryAllowedHosts).toBe('settings');
    expect(applied.document.endpoints.npmRegistryOrigin).toBe(
      'https://mirror.example',
    );
    expect(applied.document.endpoints.advisoryAllowedHosts).toEqual([
      'github.com',
      'advisory.example',
    ]);
    expect(f.runtimeConfig.getExternalEndpoints().npmRegistryOrigin).toBe(
      'https://mirror.example',
    );
    expect(f.runtimeConfig.getExternalEndpoints().advisoryAllowedHosts).toEqual(
      ['github.com', 'advisory.example'],
    );
    expect(f.auditLog.append).toHaveBeenCalledWith(
      expect.objectContaining({ operation: 'settings.update' }),
    );

    const resetPreview = await f.service.previewReset('endpoints');
    expect(resetPreview.risk.level).toBe('high');
    expect(resetPreview.hotReloadFields).toEqual([
      'endpoints.advisoryAllowedHosts',
      'endpoints.npmRegistryOrigin',
    ]);
    const resetSnap = await f.service.executePreviewedAction('reset', {
      previewId: resetPreview.previewId,
      confirm: true,
      acknowledgedRisks: ['EXTERNAL_ENDPOINTS_CHANGED'],
    });
    expect(resetSnap.sources.endpoints.npmRegistryOrigin).toBe('env');
    expect(resetSnap.document.endpoints.npmRegistryOrigin).toBe(
      'https://env-registry.example',
    );
    expect(f.runtimeConfig.getExternalEndpoints().npmRegistryOrigin).toBe(
      'https://env-registry.example',
    );
  });

  it('uses an injected SETTINGS_FS port for settings reads and writes', async () => {
    const readFileMock = jest.fn<
      ReturnType<ISettingsFs['readFile']>,
      Parameters<ISettingsFs['readFile']>
    >(() =>
      Promise.resolve(
        JSON.stringify({
          schemaVersion: SETTINGS_SCHEMA_VERSION,
          plugins: { enabled: true },
        }),
      ),
    );
    const customFs: ISettingsFs = {
      readFile: readFileMock,
      writeFile: jest.fn(() => Promise.resolve()),
      mkdir: jest.fn(() => Promise.resolve()),
      rename: jest.fn(() => Promise.resolve()),
      unlink: jest.fn(() => Promise.resolve()),
      lstat: jest.fn(() => Promise.resolve({ isSymbolicLink: () => false })),
      realpath: jest.fn((target) => Promise.resolve(target)),
    };
    const f = createFixture({}, customFs);

    const snap = await f.service.getSnapshot();
    expect(snap.document.plugins.enabled).toBe(true);
    expect(readFileMock).toHaveBeenCalledWith(
      join(root, 'data', 'settings.json'),
    );
  });

  it('validates plugins.harnessDirectory, emits PLUGINS_LOCAL_ENABLED high risk, persists via preview -> confirm, and respects PKGSTEWARD_PLUGINS_HARNESS_DIR precedence', async () => {
    const envHarnessDir = join(root, 'env-harness');
    const customHarnessDir = join(root, 'custom-harness');
    mkdirSync(envHarnessDir, { recursive: true });
    mkdirSync(customHarnessDir, { recursive: true });

    const f = createFixture({
      PKGSTEWARD_PLUGINS_HARNESS_DIR: envHarnessDir,
    });

    const initial = await f.service.getSnapshot();
    expect(initial.document.plugins.harnessDirectory).toBe(envHarnessDir);

    await expect(
      f.service.previewUpdate({
        plugins: { harnessDirectory: '../relative-harness' },
      }),
    ).rejects.toThrow(ValidationException);

    await expect(
      f.service.previewUpdate({
        plugins: {
          harnessDirectory:
            process.platform === 'win32'
              ? 'C:\\Windows\\Plugins'
              : '/etc/windows-protected',
        },
      }),
    ).rejects.toThrow(ValidationException);

    const preview = await f.service.previewUpdate({
      plugins: { harnessDirectory: customHarnessDir },
    });
    expect(preview.risk.level).toBe('high');
    expect(preview.risk.reasons).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'PLUGINS_LOCAL_ENABLED',
          level: 'high',
        }),
      ]),
    );

    const applied = await f.service.executePreviewedAction('update', {
      previewId: preview.previewId,
      confirm: true,
      acknowledgedRisks: ['PLUGINS_LOCAL_ENABLED'],
    });
    expect(applied.document.plugins.harnessDirectory).toBe(customHarnessDir);

    // Explicit null override preserves PKGSTEWARD_PLUGINS_HARNESS_DIR fallback consistently with runtime resolution
    const nullPreview = await f.service.previewUpdate({
      plugins: { harnessDirectory: null },
    });
    const afterNull = await f.service.executePreviewedAction('update', {
      previewId: nullPreview.previewId,
      confirm: true,
      acknowledgedRisks: nullPreview.risk.reasons.map((r) => r.code),
    });
    expect(afterNull.document.plugins.harnessDirectory).toBe(envHarnessDir);

    // TOCTOU: if customHarnessDir becomes denied/symlinked between preview and execute, executePreviewedAction rejects
    const toctouDir = join(root, 'toctou-harness');
    mkdirSync(toctouDir, { recursive: true });
    const toctouPreview = await f.service.previewUpdate({
      plugins: { harnessDirectory: toctouDir },
    });
    f.pathGuard.findDenyReason.mockResolvedValueOnce(
      'junction created after preview',
    );
    await expect(
      f.service.executePreviewedAction('update', {
        previewId: toctouPreview.previewId,
        confirm: true,
        acknowledgedRisks: ['PLUGINS_LOCAL_ENABLED'],
      }),
    ).rejects.toThrow(ValidationException);
    expect(
      (await f.service.getSnapshot()).document.plugins.harnessDirectory,
    ).toBe(envHarnessDir);

    const resetPreview = await f.service.previewReset('plugins');
    const afterReset = await f.service.executePreviewedAction('reset', {
      previewId: resetPreview.previewId,
      confirm: true,
      acknowledgedRisks: resetPreview.risk.reasons.map((r) => r.code),
    });
    expect(afterReset.document.plugins.harnessDirectory).toBe(envHarnessDir);
  });

  it('persists shortcuts via updatePreferences, replaces bindings cleanly, rejects invalid bindings, and resets scope "shortcuts"', async () => {
    const f = createFixture();
    const initial = await f.service.getSnapshot();
    expect(initial.document.shortcuts).toEqual({ enabled: true, bindings: {} });

    const step1 = await f.service.updatePreferences({
      shortcuts: {
        enabled: true,
        bindings: {
          'app.openSettings': 'Alt+O',
          'view.toggleTheme': null,
        },
      },
    });
    expect(step1.document.shortcuts).toEqual({
      enabled: true,
      bindings: {
        'app.openSettings': 'alt+o',
        'view.toggleTheme': null,
      },
    });

    // Toggling enabled alone preserves custom bindings
    const step2 = await f.service.updatePreferences({
      shortcuts: { enabled: false },
    });
    expect(step2.document.shortcuts).toEqual({
      enabled: false,
      bindings: {
        'app.openSettings': 'alt+o',
        'view.toggleTheme': null,
      },
    });

    // Replacing bindings map removes old keys rather than shallow-merging stale keys back
    const step3 = await f.service.updatePreferences({
      shortcuts: {
        bindings: {
          'app.openSettings': 'alt+o',
        },
      },
    });
    expect(step3.document.shortcuts).toEqual({
      enabled: false,
      bindings: {
        'app.openSettings': 'alt+o',
      },
    });

    await expect(
      f.service.updatePreferences({
        shortcuts: { bindings: { 'app.openSettings': 'badkey' } },
      }),
    ).rejects.toThrow(ValidationException);

    const exported = await f.service.exportSettings();
    expect(exported.document.shortcuts).toEqual({
      enabled: false,
      bindings: { 'app.openSettings': 'alt+o' },
    });

    const resetPreview = await f.service.previewReset('shortcuts');
    expect(resetPreview.changes.map((c) => c.path)).toEqual([
      'shortcuts.bindings',
      'shortcuts.enabled',
    ]);
    const afterReset = await f.service.executePreviewedAction('reset', {
      previewId: resetPreview.previewId,
      confirm: true,
    });
    expect(afterReset.document.shortcuts).toEqual({
      enabled: true,
      bindings: {},
    });
  });

  it('supports hash-verified undo/redo with hot-reload, audit logs, external edit refusal, and plugin reset invalidation', async () => {
    const f = createFixture();
    const initial = await f.service.getSnapshot();
    expect(initial.history.canUndo).toBe(false);
    expect(initial.history.canRedo).toBe(false);

    const afterPref = await f.service.updatePreferences({
      appearance: { themeMode: 'dark' },
    });
    expect(afterPref.history.canUndo).toBe(true);
    expect(afterPref.history.undoLabel).toBe('preferences.appearance');

    // Update runtime setting via preview -> execute to test hot-reload replay on undo/redo
    const runtimePreview = await f.service.previewUpdate({
      runtime: { maxScanDepth: 4 },
    });
    const afterRuntime = await f.service.executePreviewedAction('update', {
      previewId: runtimePreview.previewId,
      confirm: true,
      acknowledgedRisks: runtimePreview.risk.reasons
        .filter((r) => r.level === 'high')
        .map((r) => r.code),
    });
    expect(afterRuntime.document.runtime.maxScanDepth).toBe(4);
    expect(afterRuntime.history.canUndo).toBe(true);
    expect(afterRuntime.history.undoLabel).toBe('update');

    // Undo runtime update -> hot-reloads runtimeConfig back to 0 and writes audit log
    const afterUndoRuntime = await f.service.undo(
      afterRuntime.history.currentHash,
    );
    expect(afterUndoRuntime.document.runtime.maxScanDepth).toBe(0);
    expect(f.runtimeConfig.getRuntimeSnapshot().maxScanDepth).toBe(0);
    expect(afterUndoRuntime.history.canUndo).toBe(true);
    expect(afterUndoRuntime.history.canRedo).toBe(true);
    expect(afterUndoRuntime.history.redoLabel).toBe('update');
    expect(f.auditLog.append).toHaveBeenCalledWith(
      expect.objectContaining({
        operation: 'settings.undo',
        phase: 'intent',
      }),
    );
    expect(f.auditLog.append).toHaveBeenCalledWith(
      expect.objectContaining({
        operation: 'settings.undo',
        phase: 'result',
        result: 'completed',
      }),
    );

    // Stale hash is refused with INPUT_CHANGED (409)
    await expect(
      f.service.redo(afterRuntime.history.currentHash),
    ).rejects.toMatchObject({
      statusCode: 409,
      code: 'INPUT_CHANGED',
    });

    // Redo with current hash reapplies runtime setting
    const afterRedo = await f.service.redo(
      afterUndoRuntime.history.currentHash,
    );
    expect(afterRedo.document.runtime.maxScanDepth).toBe(4);
    expect(f.runtimeConfig.getRuntimeSnapshot().maxScanDepth).toBe(4);
    expect(afterRedo.history.canRedo).toBe(false);

    // Nothing to redo returns 400 NOTHING_TO_REDO
    await expect(
      f.service.redo(afterRedo.history.currentHash),
    ).rejects.toMatchObject({
      statusCode: 400,
      details: { reason: 'NOTHING_TO_REDO' },
    });

    // Saving UI preferences after loading an old settings.json strips legacy server keys on disk
    writeFileSync(
      f.appPaths.settingsFilePath,
      JSON.stringify({
        schemaVersion: 1,
        server: { host: '0.0.0.0', port: 24999, mode: 'production' },
        appearance: { themePreset: 'default' },
      }),
    );
    await f.service.updatePreferences({
      appearance: { themePreset: 'emerald' },
    });
    const cleanedOnDisk = JSON.parse(
      readFileSync(f.appPaths.settingsFilePath, 'utf8'),
    ) as Record<string, unknown>;
    expect(cleanedOnDisk).not.toHaveProperty('server');
    expect(cleanedOnDisk).not.toHaveProperty('host');
    expect(cleanedOnDisk).not.toHaveProperty('port');
    expect(cleanedOnDisk).not.toHaveProperty('mode');
    expect(
      (cleanedOnDisk.appearance as { themePreset?: string }).themePreset,
    ).toBe('emerald');

    // Disk plugin mutation clears history so settings cannot desync from plugin folders
    await f.service.updatePluginsOverrides((cur) => ({
      ...cur,
      entries: {
        ...(cur.entries ?? {}),
        'test-plugin': { enabled: true, source: 'local', config: {} },
      },
    }));
    const afterPluginWrite = await f.service.getSnapshot();
    expect(afterPluginWrite.history.canUndo).toBe(false);

    // External manual edit to settings.json invalidates undo with INPUT_CHANGED
    const afterNewEdit = await f.service.updatePreferences({
      appearance: { fontScale: 105 },
    });
    expect(afterNewEdit.history.canUndo).toBe(true);
    const settingsDisk = JSON.parse(
      readFileSync(f.appPaths.settingsFilePath, 'utf8'),
    ) as Record<string, unknown>;
    writeFileSync(
      f.appPaths.settingsFilePath,
      JSON.stringify(
        {
          ...settingsDisk,
          appearance: { themeMode: 'light', fontScale: 110 },
        },
        null,
        2,
      ),
      'utf8',
    );
    const externalSnap = await f.service.getSnapshot();
    expect(externalSnap.history.canUndo).toBe(false);
    await expect(
      f.service.undo(externalSnap.history.currentHash),
    ).rejects.toMatchObject({
      statusCode: 409,
      code: 'INPUT_CHANGED',
    });
  });

  it('tracks recovery sources, validates cross-field limits against env, hot-reloads RuntimeConfig, and supports recovery reset', async () => {
    const f = createFixture({
      PKGSTEWARD_SETTINGS_HISTORY_MAX: '2',
      PKGSTEWARD_AUDIT_LOG_MAX_LIMIT: '60',
    });

    const initial = await f.service.getSnapshot();
    expect(initial.sources.recovery.settingsHistoryMaxEntries).toBe('env');
    expect(initial.sources.recovery.auditLogMaxLimit).toBe('env');
    expect(initial.sources.recovery.explorerLaunchTimeoutMs).toBe('default');
    expect(initial.document.recovery.settingsHistoryMaxEntries).toBe(2);
    expect(initial.document.recovery.auditLogMaxLimit).toBe(60);

    // Reject recovery inside non-privileged preferences patch
    await expect(
      f.service.updatePreferences({
        recovery: { settingsHistoryMaxEntries: 10 },
      }),
    ).rejects.toThrow(ValidationException);

    // Reject cross-field conflict against env auditLogMaxLimit (60)
    await expect(
      f.service.previewUpdate({
        recovery: { auditLogDefaultLimit: 61 },
      }),
    ).rejects.toThrow(ValidationException);

    // Hot-reload recovery settings via preview -> execute
    const preview = await f.service.previewUpdate({
      recovery: {
        settingsHistoryMaxEntries: 10,
        auditLogDefaultLimit: 25,
        auditLogMaxLimit: 100,
        explorerLaunchTimeoutMs: 12_000,
      },
    });
    expect(preview.hotReloadFields).toEqual([
      'recovery.auditLogDefaultLimit',
      'recovery.auditLogMaxLimit',
      'recovery.explorerLaunchTimeoutMs',
      'recovery.settingsHistoryMaxEntries',
    ]);

    const applied = await f.service.executePreviewedAction('update', {
      previewId: preview.previewId,
      confirm: true,
    });
    expect(applied.sources.recovery.settingsHistoryMaxEntries).toBe('settings');
    expect(f.runtimeConfig.getRecoveryConfig()).toMatchObject({
      settingsHistoryMaxEntries: 10,
      auditLogDefaultLimit: 25,
      auditLogMaxLimit: 100,
      explorerLaunchTimeoutMs: 12_000,
    });

    // Reset recovery scope restores env/default precedence cleanly
    const resetPreview = await f.service.previewReset('recovery');
    expect(resetPreview.risk.level).toBe('medium');
    const resetDone = await f.service.executePreviewedAction('reset', {
      previewId: resetPreview.previewId,
      confirm: true,
    });
    expect(resetDone.document.recovery.settingsHistoryMaxEntries).toBe(2);
    expect(resetDone.sources.recovery.settingsHistoryMaxEntries).toBe('env');
    expect(resetDone.document.recovery.explorerLaunchTimeoutMs).toBe(5_000);
    expect(resetDone.sources.recovery.explorerLaunchTimeoutMs).toBe('default');

    // Manual partial conflict on disk clamps on read to stay aligned with RuntimeConfigService
    writeFileSync(
      f.appPaths.settingsFilePath,
      JSON.stringify({
        schemaVersion: 1,
        recovery: { auditLogDefaultLimit: 300 },
      }),
      'utf8',
    );
    const clampedSnap = await f.service.getSnapshot();
    expect(clampedSnap.document.recovery.auditLogMaxLimit).toBe(60);
    expect(clampedSnap.document.recovery.auditLogDefaultLimit).toBe(60);
  });

  it('exposes OS platform capabilities inside systemPaths across win32, headless linux, and darwin', async () => {
    const win = createFixture({}, undefined, 'win32');
    const winSnap = await win.service.getSnapshot();
    expect(winSnap.systemPaths.platform).toBe('win32');
    expect(winSnap.systemPaths.capabilities).toEqual({
      os: 'win32',
      isWindows: true,
      isMacOs: false,
      isLinux: false,
      hasDesktopSession: true,
      fileManager: { kind: 'explorer', openSupported: true, reason: null },
      trash: { kind: 'recycle-bin', supported: true, openSupported: true },
      nativeConsole: { supported: true, shells: ['cmd', 'powershell'] },
      runner: {
        supported: true,
        mode: 'native_console',
        showShellSelector: true,
        showStreamedLogs: false,
      },
    });

    const headlessLinux = createFixture(
      { DISPLAY: '', WAYLAND_DISPLAY: '' },
      undefined,
      'linux',
    );
    const linuxSnap = await headlessLinux.service.getSnapshot();
    expect(linuxSnap.systemPaths.platform).toBe('linux');
    expect(linuxSnap.systemPaths.capabilities).toEqual({
      os: 'linux',
      isWindows: false,
      isMacOs: false,
      isLinux: true,
      hasDesktopSession: false,
      fileManager: {
        kind: 'files',
        openSupported: false,
        reason: 'HEADLESS_ENVIRONMENT',
      },
      trash: { kind: 'trash', supported: true, openSupported: false },
      nativeConsole: { supported: false, shells: [] },
      runner: {
        supported: true,
        mode: 'streamed',
        showShellSelector: false,
        showStreamedLogs: true,
      },
    });

    const mac = createFixture({}, undefined, 'darwin');
    const macSnap = await mac.service.getSnapshot();
    expect(macSnap.systemPaths.platform).toBe('darwin');
    expect(macSnap.systemPaths.capabilities.fileManager.kind).toBe('finder');
    expect(macSnap.systemPaths.capabilities.runner.mode).toBe('streamed');
  });
});
