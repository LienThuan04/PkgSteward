import 'reflect-metadata';
import { ConfigService } from '@nestjs/config';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import {
  ConflictException,
  ValidationException,
} from '@/common/exceptions/app.exception';
import { DEFAULT_PLUGINS_SETTINGS } from '@/config/settings/settings-schema';
import type { AppPathsService } from '@/core/app-paths/app-paths.service';
import type { AuditLogService } from '@/core/audit-log/audit-log.service';
import { DomainEventsService } from '@/core/events/domain-events.service';
import { MutationGateService } from '@/core/mutation-gate/mutation-gate.service';
import type { PathGuardService } from '@/core/path-guard/path-guard.service';
import { PluginCatalogRegistry } from '@/core/plugins/plugin-catalog.registry';
import { RuntimeConfigService } from '@/core/runtime-config/runtime-config.service';
import type { IDriveDetector } from '@/platform/interfaces/drive-detector.interface';
import { PluginInstallerService } from '@/plugins/services/plugin-installer.service';
import {
  createDefaultPluginRegistryFs,
  PluginRegistryService,
  type IPluginRegistryFs,
} from '@/plugins/services/plugin-registry.service';
import { PluginsModule } from '@/plugins/plugins.module';
import { PluginsService } from '@/plugins/plugins.service';
import { SettingsService } from '@/settings/settings.service';

describe('PluginsService & PluginsModule', () => {
  let root: string;

  const createFixture = (fsOverride?: IPluginRegistryFs) => {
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

    const runtimeConfig = new RuntimeConfigService(new ConfigService({}));
    const pathGuard = {
      reloadScanRoots: jest.fn(),
      isInsideProtectedTree: jest.fn(() => Promise.resolve(false)),
      findDenyReason: jest.fn(() => Promise.resolve(null)),
      assertAllowed: jest.fn((p: string) =>
        Promise.resolve({ resolvedPath: p, canonicalPath: p }),
      ),
    };
    const auditLog = {
      append: jest.fn((record: unknown) => {
        void record;
        return Promise.resolve();
      }),
    };
    const gate = new MutationGateService();
    const events = new DomainEventsService();
    const catalogRegistry = new PluginCatalogRegistry();
    const driveDetector: IDriveDetector = {
      listFixedDrives: jest.fn(() => Promise.resolve(['C:\\', 'D:\\'])),
    };

    const settingsService = new SettingsService(
      appPaths,
      runtimeConfig,
      pathGuard as unknown as PathGuardService,
      auditLog as unknown as AuditLogService,
      gate,
      events,
      catalogRegistry,
      driveDetector,
    );

    const registryFs = fsOverride ?? createDefaultPluginRegistryFs();
    const pluginRegistry = new PluginRegistryService(
      appPaths,
      pathGuard as unknown as PathGuardService,
      registryFs,
    );
    const pluginInstaller = new PluginInstallerService(
      pluginRegistry,
      pathGuard as unknown as PathGuardService,
      auditLog as unknown as AuditLogService,
      gate,
      appPaths,
      runtimeConfig,
    );
    const pluginsService = new PluginsService(
      settingsService,
      pluginRegistry,
      pluginInstaller,
      gate,
      auditLog as unknown as AuditLogService,
      registryFs,
    );
    const moduleLifecycle = new PluginsModule(
      catalogRegistry,
      pluginRegistry,
      pluginInstaller,
      pluginsService,
      events,
    );

    return {
      root,
      appPaths,
      auditLog,
      gate,
      events,
      catalogRegistry,
      settingsService,
      pluginRegistry,
      pluginInstaller,
      pluginsService,
      moduleLifecycle,
    };
  };

  beforeEach(() => {
    root = realpathSync.native(
      mkdtempSync(join(tmpdir(), 'pkgsteward-plugins-svc-')),
    );
  });

  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('registers catalog provider on init, installs preinstalled wallpaper, handles uninstall/restore & plugins reset event, and unregisters on destroy', async () => {
    const f = createFixture();
    expect(f.catalogRegistry.hasProvider()).toBe(false);

    await f.moduleLifecycle.onModuleInit();
    expect(f.catalogRegistry.hasProvider()).toBe(true);

    const initial = await f.settingsService.getSnapshot();
    expect(
      initial.plugins.discovered.some((p) => p.id === 'wallpaper-engine'),
    ).toBe(true);
    expect(initial.plugins.preinstalledAvailable).toBe(false);

    const uninstallPreview =
      await f.pluginsService.previewPluginUninstall('wallpaper-engine');
    expect(uninstallPreview.preinstalled).toBe(true);

    const afterUninstall = await f.pluginsService.executePluginUninstall({
      previewId: uninstallPreview.previewId,
      confirm: true,
    });
    expect(
      afterUninstall.plugins.discovered.some(
        (p) => p.id === 'wallpaper-engine',
      ),
    ).toBe(false);
    expect(afterUninstall.plugins.preinstalledAvailable).toBe(true);
    expect(afterUninstall.document.plugins.removedPreinstalled).toContain(
      'wallpaper-engine',
    );

    // Calling initializePreinstalledPlugins again respects removedPreinstalled
    await f.pluginsService.initializePreinstalledPlugins();
    const stillRemoved = await f.pluginsService.getPluginsCatalog();
    expect(stillRemoved.discovered).toHaveLength(0);

    // Resetting plugins scope via SettingsService emits settings.plugins-reset and re-provisions wallpaper-engine
    const resetPreview = await f.settingsService.previewReset('plugins');
    const afterReset = await f.settingsService.executePreviewedAction('reset', {
      previewId: resetPreview.previewId,
      confirm: true,
    });
    expect(
      afterReset.plugins.discovered.some((p) => p.id === 'wallpaper-engine'),
    ).toBe(true);

    const restored = await f.pluginsService.restoreDefaultPlugins();
    expect(
      restored.plugins.discovered.some((p) => p.id === 'wallpaper-engine'),
    ).toBe(true);
    expect(restored.plugins.preinstalledAvailable).toBe(false);

    f.moduleLifecycle.onModuleDestroy();
    expect(f.catalogRegistry.hasProvider()).toBe(false);
    const degraded = await f.settingsService.getSnapshot();
    expect(degraded.plugins.discovered).toEqual([]);
  });

  it('enforces MutationGate, reader exclusion, and intent+result audit logs on restoreDefaultPlugins and uploadWallpaperMedia', async () => {
    const f = createFixture();
    await f.moduleLifecycle.onModuleInit();

    const validPng = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);

    const token = f.gate.tryEnter()!;
    await expect(f.pluginsService.restoreDefaultPlugins()).rejects.toThrow(
      ConflictException,
    );
    await expect(
      f.pluginsService.uploadWallpaperMedia('bg.png', validPng),
    ).rejects.toThrow(ConflictException);
    f.gate.leave(token);

    const readLease = f.gate.enterRead();
    await expect(f.pluginsService.restoreDefaultPlugins()).rejects.toThrow(
      ConflictException,
    );
    expect(f.gate.isBusy()).toBe(false);

    await expect(
      f.pluginsService.uploadWallpaperMedia('bg.png', validPng),
    ).rejects.toThrow(ConflictException);
    expect(f.gate.isBusy()).toBe(false);
    f.gate.leaveRead(readLease);

    f.auditLog.append.mockClear();
    await f.pluginsService.restoreDefaultPlugins();
    expect(f.auditLog.append).toHaveBeenCalledTimes(2);
    expect(f.auditLog.append.mock.calls[0][0]).toMatchObject({
      operation: 'plugins.restore-defaults',
      phase: 'intent',
    });
    expect(f.auditLog.append.mock.calls[1][0]).toMatchObject({
      operation: 'plugins.restore-defaults',
      phase: 'result',
      result: 'completed',
    });

    f.auditLog.append.mockClear();
    await f.pluginsService.uploadWallpaperMedia('bg.png', validPng);
    expect(f.auditLog.append).toHaveBeenCalledTimes(2);
    expect(f.auditLog.append.mock.calls[0][0]).toMatchObject({
      operation: 'plugins.wallpaper-media',
      phase: 'intent',
    });
    expect(f.auditLog.append.mock.calls[1][0]).toMatchObject({
      operation: 'plugins.wallpaper-media',
      phase: 'result',
      result: 'completed',
    });

    f.auditLog.append.mockClear();
    await expect(
      f.pluginsService.uploadWallpaperMedia(
        'spoof.png',
        Buffer.from('not-a-png'),
      ),
    ).rejects.toThrow(ValidationException);
    expect(f.gate.isBusy()).toBe(false);
    expect(f.auditLog.append).toHaveBeenLastCalledWith(
      expect.objectContaining({
        operation: 'plugins.wallpaper-media',
        phase: 'result',
        result: 'failed',
      }),
    );

    f.moduleLifecycle.onModuleDestroy();
  });

  it('uses injected PLUGIN_REGISTRY_FS port for plugin asset streaming', async () => {
    const fakeStream = Readable.from([Buffer.from('fake-png-bytes')]);
    const createReadStreamMock = jest.fn<
      ReturnType<IPluginRegistryFs['createReadStream']>,
      Parameters<IPluginRegistryFs['createReadStream']>
    >(() => fakeStream);
    const customFs: IPluginRegistryFs = {
      ...createDefaultPluginRegistryFs(),
      createReadStream: createReadStreamMock,
    };
    const f = createFixture(customFs);
    await f.settingsService.updatePluginsOverrides(() => ({
      ...DEFAULT_PLUGINS_SETTINGS,
      enabled: true,
    }));
    const resolveAssetSpy = jest
      .spyOn(f.pluginRegistry, 'resolveSafeAssetPath')
      .mockResolvedValue({
        absolutePath: join(root, 'data', 'plugins', 'demo', 'bg.png'),
        contentType: 'image/png',
      });

    const asset = await f.pluginsService.getPluginAsset('demo', 'bg.png');
    expect(asset.contentType).toBe('image/png');
    expect(asset.stream).toBe(fakeStream);
    expect(createReadStreamMock).toHaveBeenCalledWith(
      join(root, 'data', 'plugins', 'demo', 'bg.png'),
    );
    expect(resolveAssetSpy).toHaveBeenCalled();
  });

  it('discovers bundled catalog entries, installs sample-ecosystem-kit from catalogId, and restores catalog defaults', async () => {
    const harnessDir = join(root, 'custom-harness');
    const wpDir = join(harnessDir, 'packages', 'wallpaper-engine');
    const ecoDir = join(harnessDir, 'packages', 'sample-ecosystem-kit');
    mkdirSync(wpDir, { recursive: true });
    mkdirSync(ecoDir, { recursive: true });
    writeFileSync(join(wpDir, 'index.html'), '<html>wallpaper</html>', 'utf8');
    writeFileSync(
      join(wpDir, 'manifest.json'),
      JSON.stringify({
        id: 'wallpaper-engine',
        name: 'Wallpaper Engine',
        version: '1.1.0',
        apiVersion: 1,
        author: 'PkgSteward',
        entry: { kind: 'web-sandbox', file: 'index.html' },
        capabilities: ['live-wallpaper'],
      }),
      'utf8',
    );
    writeFileSync(
      join(ecoDir, 'ecosystem.json'),
      '{"ecosystem":"python"}',
      'utf8',
    );
    writeFileSync(
      join(ecoDir, 'manifest.json'),
      JSON.stringify({
        id: 'sample-ecosystem-kit',
        name: 'Sample Ecosystem Kit',
        version: '0.1.0',
        apiVersion: 1,
        category: 'ecosystem',
        ecosystems: ['python'],
        entry: { kind: 'declarative', file: 'ecosystem.json' },
        capabilities: ['package-ecosystem'],
        permissions: ['filesystem-read'],
        settingsSchema: [
          {
            key: 'preferredTool',
            label: 'Tool',
            type: 'string',
            defaultValue: 'uv',
          },
        ],
      }),
      'utf8',
    );
    writeFileSync(
      join(harnessDir, 'catalog.json'),
      JSON.stringify({
        schemaVersion: 1,
        packages: [
          {
            id: 'wallpaper-engine',
            packageDir: 'packages/wallpaper-engine',
            defaultPreinstalled: true,
            featured: true,
          },
          {
            id: 'sample-ecosystem-kit',
            packageDir: 'packages/sample-ecosystem-kit',
            defaultPreinstalled: false,
            featured: true,
          },
        ],
      }),
      'utf8',
    );

    const f = createFixture();
    await f.moduleLifecycle.onModuleInit();
    try {
      await f.settingsService.updatePluginsOverrides(() => ({
        ...DEFAULT_PLUGINS_SETTINGS,
        enabled: true,
        harnessDirectory: harnessDir,
      }));

      const bundled = await f.pluginsService.getBundledCatalog();
      expect(bundled.map((b) => b.id)).toEqual([
        'wallpaper-engine',
        'sample-ecosystem-kit',
      ]);
      expect(bundled[1]?.installed).toBe(false);

      const ecoPreview = await f.pluginsService.previewPluginInstallFromCatalog(
        'sample-ecosystem-kit',
      );
      expect(ecoPreview.sourceKind).toBe('catalog');
      expect(ecoPreview).toMatchObject({
        pluginId: 'sample-ecosystem-kit',
        entryKind: 'declarative',
        version: '0.1.0',
      });

      const afterInstall = await f.pluginsService.executePluginInstall({
        previewId: ecoPreview.previewId,
        confirm: true,
      });
      expect(
        afterInstall.document.plugins.entries['sample-ecosystem-kit'],
      ).toMatchObject({
        enabled: true,
        version: '0.1.0',
        config: { preferredTool: 'uv' },
      });
      expect(
        afterInstall.plugins.discovered.find(
          (p) => p.id === 'sample-ecosystem-kit',
        )?.ecosystems,
      ).toEqual(['python']);

      const restored = await f.pluginsService.restoreDefaultPlugins();
      expect(
        restored.plugins.discovered.some((p) => p.id === 'wallpaper-engine'),
      ).toBe(true);
      expect(
        restored.plugins.discovered.find((p) => p.id === 'wallpaper-engine')
          ?.version,
      ).toBe('1.1.0');
    } finally {
      f.moduleLifecycle.onModuleDestroy();
    }
  });

  it('blocks custom harnessDirectory whose realpath resolves inside a protected tree across readBundledCatalog, restoreDefaultPlugins, and ensurePreinstalled', async () => {
    const safeLookingAlias = join(root, 'safe-alias-harness');
    const resolvedProtectedTarget = 'C:\\Windows\\ProtectedHarness';
    mkdirSync(safeLookingAlias, { recursive: true });

    const baseFs = createDefaultPluginRegistryFs();
    const realpathSpy = jest.fn((target: string) =>
      target === safeLookingAlias
        ? Promise.resolve(resolvedProtectedTarget)
        : baseFs.realpath(target),
    );
    const f = createFixture({
      ...baseFs,
      realpath: realpathSpy,
    });

    const isProtected = (target: string) =>
      target.toLowerCase().includes('windows');
    (
      f.pluginRegistry as unknown as { pathGuard: PathGuardService }
    ).pathGuard.findDenyReason = jest.fn((p: string) =>
      Promise.resolve(isProtected(p) ? 'protected system tree' : null),
    );
    (
      f.pluginRegistry as unknown as { pathGuard: PathGuardService }
    ).pathGuard.isInsideProtectedTree = jest.fn((p: string) =>
      Promise.resolve(isProtected(p)),
    );

    await f.settingsService.updatePluginsOverrides(() => ({
      ...DEFAULT_PLUGINS_SETTINGS,
      enabled: true,
      harnessDirectory: safeLookingAlias,
    }));

    const loadedCatalog = await f.pluginRegistry.readBundledCatalog({
      ...DEFAULT_PLUGINS_SETTINGS,
      enabled: true,
      harnessDirectory: safeLookingAlias,
    });
    expect(loadedCatalog.packages).toEqual([]);
    expect(loadedCatalog.errors[0]?.error).toMatch(
      /resolves inside a protected tree/,
    );

    await expect(f.pluginsService.restoreDefaultPlugins()).rejects.toThrow(
      ValidationException,
    );

    // Startup ensurePreinstalled skips blocked custom harness safely without throwing or reading it
    await expect(
      f.pluginInstaller.ensurePreinstalled({
        ...DEFAULT_PLUGINS_SETTINGS,
        enabled: true,
        harnessDirectory: safeLookingAlias,
      }),
    ).resolves.toBeUndefined();
    expect(realpathSpy).toHaveBeenCalledWith(safeLookingAlias);
  });

  it('archives uninstall, overwrite, and wallpaper-media changes and enforces INPUT_CHANGED on rollback', async () => {
    const f = createFixture();
    f.catalogRegistry.register(f.pluginRegistry);
    try {
      await f.settingsService.updatePluginsOverrides(() => ({
        ...DEFAULT_PLUGINS_SETTINGS,
        enabled: true,
        allowLocalPlugins: true,
      }));

      const localDirV1 = join(root, 'local-plug-v1');
      mkdirSync(localDirV1, { recursive: true });
      writeFileSync(
        join(localDirV1, 'manifest.json'),
        JSON.stringify({
          id: 'sample-tool',
          name: 'Sample Tool',
          version: '1.0.0',
          apiVersion: 1,
          capabilities: ['project-analyzer'],
          settingsSchema: [],
        }),
      );

      const localDirV2 = join(root, 'local-plug-v2');
      mkdirSync(localDirV2, { recursive: true });
      writeFileSync(
        join(localDirV2, 'manifest.json'),
        JSON.stringify({
          id: 'sample-tool',
          name: 'Sample Tool',
          version: '2.0.0',
          apiVersion: 1,
          capabilities: ['project-analyzer'],
          settingsSchema: [],
        }),
      );

      // Install v1
      const prev1 =
        await f.pluginsService.previewPluginInstallFromLocalDir(localDirV1);
      await f.pluginsService.executePluginInstall({
        previewId: prev1.previewId,
        confirm: true,
        acknowledgedRisks: [],
      });

      // Overwrite with v2 -> v1 goes to trash
      const prev2 =
        await f.pluginsService.previewPluginInstallFromLocalDir(localDirV2);
      const afterV2 = await f.pluginsService.executePluginInstall({
        previewId: prev2.previewId,
        confirm: true,
        acknowledgedRisks: [],
      });
      expect(
        afterV2.plugins.discovered.find((p) => p.id === 'sample-tool')?.version,
      ).toBe('2.0.0');

      const trashAfterOverwrite = await f.pluginsService.listPluginTrash();
      expect(trashAfterOverwrite).toHaveLength(1);
      expect(trashAfterOverwrite[0]).toMatchObject({
        pluginId: 'sample-tool',
        version: '1.0.0',
        reason: 'overwrite',
        available: true,
      });

      // Rollback v2 -> v1
      const rbPrev1 = await f.pluginsService.previewPluginRollback(
        trashAfterOverwrite[0].opId,
      );
      expect(rbPrev1.willReplaceCurrent).toBe(true);
      const afterRb1 = await f.pluginsService.executePluginRollback({
        previewId: rbPrev1.previewId,
        confirm: true,
      });
      expect(
        afterRb1.plugins.discovered.find((p) => p.id === 'sample-tool')
          ?.version,
      ).toBe('1.0.0');
      expect(await f.pluginsService.listPluginTrash()).toEqual([]);

      // Uninstall v1 -> goes to trash
      const unPrev =
        await f.pluginsService.previewPluginUninstall('sample-tool');
      const afterUn = await f.pluginsService.executePluginUninstall({
        previewId: unPrev.previewId,
        confirm: true,
      });
      expect(
        afterUn.plugins.discovered.some((p) => p.id === 'sample-tool'),
      ).toBe(false);
      const trashAfterUn = await f.pluginsService.listPluginTrash();
      expect(trashAfterUn[0]).toMatchObject({
        pluginId: 'sample-tool',
        version: '1.0.0',
        reason: 'uninstall',
      });

      // External tamper at target folder causes INPUT_CHANGED (409)
      const tamperedTarget = join(f.appPaths.pluginsDir, 'sample-tool');
      mkdirSync(tamperedTarget, { recursive: true });
      writeFileSync(join(tamperedTarget, 'unexpected.txt'), 'tampered');
      await expect(
        f.pluginsService.previewPluginRollback(trashAfterUn[0].opId),
      ).rejects.toMatchObject({ statusCode: 409, code: 'INPUT_CHANGED' });

      // Remove tamper and restore cleanly
      rmSync(tamperedTarget, { recursive: true, force: true });
      const rbPrev2 = await f.pluginsService.previewPluginRollback(
        trashAfterUn[0].opId,
      );
      const afterRb2 = await f.pluginsService.executePluginRollback({
        previewId: rbPrev2.previewId,
        confirm: true,
      });
      expect(
        afterRb2.plugins.discovered.some((p) => p.id === 'sample-tool'),
      ).toBe(true);

      // Wallpaper media upload -> rollback removes new file & restores prior config
      const png1 = Buffer.from([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02, 0x03, 0x04,
      ]);
      await f.pluginsService.uploadWallpaperMedia('first.png', png1);
      const png2 = Buffer.from([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x09, 0x08, 0x07, 0x06,
      ]);
      await f.pluginsService.uploadWallpaperMedia('second.png', png2);
      const mediaTrash = await f.pluginsService.listPluginTrash();
      expect(mediaTrash[0].reason).toBe('wallpaper-media');
      const mediaRbPrev = await f.pluginsService.previewPluginRollback(
        mediaTrash[0].opId,
      );
      await f.pluginsService.executePluginRollback({
        previewId: mediaRbPrev.previewId,
        confirm: true,
      });
      const customFile = join(
        f.appPaths.pluginsDir,
        'wallpaper-engine',
        'assets',
        'custom-wallpaper.png',
      );
      expect(realpathSync.native(customFile)).toBeDefined();
      expect(Buffer.compare(readFileSync(customFile), png1)).toBe(0);
    } finally {
      f.catalogRegistry.unregister(f.pluginRegistry);
    }
  });

  it('filters active plugin projectDetectors and cleanupTargets by global toggle, entry enablement, capabilities, and permissions', async () => {
    const f = createFixture();
    await f.settingsService.updatePluginsOverrides(() => ({
      ...DEFAULT_PLUGINS_SETTINGS,
      enabled: true,
      allowLocalPlugins: true,
      entries: {
        'full-kit': { enabled: true, config: {} },
        'no-perm-kit': { enabled: true, config: {} },
        'disabled-kit': { enabled: false, config: {} },
      },
    }));

    mkdirSync(join(f.appPaths.pluginsDir, 'full-kit'), { recursive: true });
    writeFileSync(
      join(f.appPaths.pluginsDir, 'full-kit', 'manifest.json'),
      JSON.stringify({
        id: 'full-kit',
        name: 'Full Kit',
        version: '1.0.0',
        apiVersion: 1,
        capabilities: ['project-analyzer', 'cleanup-rule'],
        permissions: ['filesystem-read', 'cleanup-targets'],
        contributes: {
          projectDetectors: [
            {
              ecosystem: 'python',
              label: 'Python Project',
              manifestFiles: ['pyproject.toml'],
              envDirs: ['.venv'],
            },
          ],
          cleanupTargets: [
            {
              id: 'py-cache',
              label: 'Pytest Cache',
              folderNames: ['.pytest_cache'],
              category: 'cache',
              ecosystems: ['python'],
            },
          ],
        },
      }),
    );

    mkdirSync(join(f.appPaths.pluginsDir, 'no-perm-kit'), { recursive: true });
    writeFileSync(
      join(f.appPaths.pluginsDir, 'no-perm-kit', 'manifest.json'),
      JSON.stringify({
        id: 'no-perm-kit',
        name: 'Missing Permission Kit',
        version: '1.0.0',
        apiVersion: 1,
        capabilities: ['project-analyzer', 'cleanup-rule'],
        permissions: [],
        contributes: {
          projectDetectors: [
            {
              ecosystem: 'rust',
              label: 'Rust',
              manifestFiles: ['Cargo.toml'],
            },
          ],
          cleanupTargets: [
            {
              id: 'target-dir',
              label: 'Rust Target',
              folderNames: ['target'],
              category: 'build_output',
            },
          ],
        },
      }),
    );

    mkdirSync(join(f.appPaths.pluginsDir, 'disabled-kit'), { recursive: true });
    writeFileSync(
      join(f.appPaths.pluginsDir, 'disabled-kit', 'manifest.json'),
      JSON.stringify({
        id: 'disabled-kit',
        name: 'Disabled Kit',
        version: '1.0.0',
        apiVersion: 1,
        capabilities: ['project-analyzer', 'cleanup-rule'],
        permissions: ['filesystem-read', 'cleanup-targets'],
        contributes: {
          projectDetectors: [
            { ecosystem: 'go', label: 'Go', manifestFiles: ['go.mod'] },
          ],
        },
      }),
    );

    const active = await f.pluginsService.getActiveContributions();
    expect(active.projectDetectors).toEqual([
      {
        pluginId: 'full-kit',
        pluginName: 'Full Kit',
        ecosystem: 'python',
        label: 'Python Project',
        manifestFiles: ['pyproject.toml'],
        envDirs: ['.venv'],
      },
    ]);
    expect(active.cleanupTargets).toEqual([
      {
        pluginId: 'full-kit',
        pluginName: 'Full Kit',
        id: 'py-cache',
        label: 'Pytest Cache',
        folderNames: ['.pytest_cache'],
        category: 'cache',
        ecosystems: ['python'],
      },
    ]);

    await f.settingsService.updatePluginsOverrides((cur) => ({
      ...cur,
      allowLocalPlugins: false,
    }));
    await expect(f.pluginsService.getActiveContributions()).resolves.toEqual({
      projectDetectors: [],
      cleanupTargets: [],
    });
  });
});
