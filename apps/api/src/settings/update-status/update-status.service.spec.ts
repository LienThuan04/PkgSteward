import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AppPathsService } from '@/core/app-paths/app-paths.service';
import { UpdateStatusService } from '@/settings/update-status/update-status.service';

describe('UpdateStatusService', () => {
  let root: string;
  let appPaths: AppPathsService;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'pkgsteward-upd-svc-'));
    const dataDir = join(root, 'data');
    const appInstallDir = join(root, 'apps', 'api');
    mkdirSync(dataDir, { recursive: true });
    mkdirSync(appInstallDir, { recursive: true });
    writeFileSync(
      join(root, 'package.json'),
      JSON.stringify({
        name: 'pkgsteward',
        version: '0.5.0-alpha',
        repository: { type: 'git', url: 'git+https://github.com/Acme/App.git' },
      }),
    );
    appPaths = {
      dataDir,
      logsDir: join(dataDir, 'logs'),
      cacheDir: join(dataDir, 'cache'),
      pluginsDir: join(dataDir, 'plugins'),
      trashDir: join(dataDir, 'trash'),
      settingsFilePath: join(dataDir, 'settings.json'),
      auditLogFilePath: join(dataDir, 'logs', 'dangerous-operations.jsonl'),
      appInstallDir,
      appRootDir: root,
      sourceCheckoutDir: root,
      portableBaseDir: null,
    } as AppPathsService;
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('stays idle when opt-in is false or disabled by env without making network requests', async () => {
    const fetchSpy = jest.fn();
    const service = new UpdateStatusService(appPaths, fetchSpy, {});

    const disabledDefault = await service.getStatus({
      currentVersion: '0.5.0-alpha',
      enabledBySettings: false,
    });
    expect(disabledDefault.status).toBe('disabled');
    expect(disabledDefault.enabled).toBe(false);
    expect(disabledDefault.disabledByEnv).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();

    const envKilled = new UpdateStatusService(appPaths, fetchSpy, {
      PKGSTEWARD_NO_UPDATE_CHECK: '1',
    });
    const killedStatus = await envKilled.refreshStatus({
      currentVersion: '0.5.0-alpha',
      enabledBySettings: true,
    });
    expect(killedStatus.status).toBe('disabled');
    expect(killedStatus.disabledByEnv).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('caches live responses, falls back from npm 404 to GitHub Releases, and deduplicates concurrent refreshes', async () => {
    let ghCalls = 0;
    const fetchMock = jest.fn(
      async (input: URL | RequestInfo, init?: RequestInit) => {
        const url =
          typeof input === 'string'
            ? input
            : input instanceof URL
              ? input.href
              : input.url;
        expect(init?.redirect).toBe('error');
        if (new URL(url).hostname === 'registry.npmjs.org') {
          return new Response(JSON.stringify({ error: 'Not found' }), {
            status: 404,
          });
        }
        ghCalls += 1;
        await new Promise((r) => setTimeout(r, 25));
        return new Response(
          JSON.stringify([
            {
              tag_name: 'v0.6.0-beta.1',
              draft: false,
              prerelease: true,
              html_url:
                'https://github.com/Acme/App/releases/tag/v0.6.0-beta.1',
            },
          ]),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      },
    );

    const service = new UpdateStatusService(appPaths, fetchMock, {});

    const [a, b] = await Promise.all([
      service.refreshStatus({
        currentVersion: '0.5.0-alpha',
        enabledBySettings: false,
      }),
      service.refreshStatus({
        currentVersion: '0.5.0-alpha',
        enabledBySettings: false,
      }),
    ]);

    expect(ghCalls).toBe(1);
    expect(a.status).toBe('update-available');
    expect(b.status).toBe('update-available');
    expect(a.latestVersion).toBe('0.6.0-beta.1');
    expect(a.upgradeCommand).toBe('npx pkgsteward@beta');
    expect(a.enabled).toBe(false);
    expect(existsSync(join(appPaths.cacheDir, 'update-check.json'))).toBe(true);

    // Subsequent enabled getStatus uses cache cleanly without hitting network again
    const cached = await service.getStatus({
      currentVersion: '0.5.0-alpha',
      enabledBySettings: true,
    });
    expect(cached.fromCache).toBe(true);
    expect(cached.latestVersion).toBe('0.6.0-beta.1');
    expect(ghCalls).toBe(1);

    // Disabled getStatus still preserves last cached release metadata without network calls
    const disabledWithMeta = await service.getStatus({
      currentVersion: '0.5.0-alpha',
      enabledBySettings: false,
    });
    expect(disabledWithMeta.status).toBe('disabled');
    expect(disabledWithMeta.latestVersion).toBe('0.6.0-beta.1');
    expect(
      readFileSync(join(appPaths.cacheDir, 'update-check.json'), 'utf8'),
    ).toContain('0.6.0-beta.1');
  });

  it('returns error status safely on oversized payload, network error, or symlinked cache file', async () => {
    const oversizedFetch = jest.fn(() =>
      Promise.resolve(new Response('x'.repeat(300_000), { status: 200 })),
    );
    const oversizedService = new UpdateStatusService(
      appPaths,
      oversizedFetch,
      {},
    );
    const oversizedRes = await oversizedService.refreshStatus({
      currentVersion: '0.5.0-alpha',
      enabledBySettings: true,
    });
    expect(oversizedRes.status).toBe('error');
    expect(oversizedRes.error).toMatch(/size limit/i);

    mkdirSync(appPaths.cacheDir, { recursive: true });
    const outside = join(root, 'outside.json');
    writeFileSync(outside, '{}');
    const cacheFile = join(appPaths.cacheDir, 'update-check.json');
    let symlinkCreated = false;
    try {
      symlinkSync(outside, cacheFile);
      symlinkCreated = true;
    } catch {
      // Standard Windows accounts without Developer Mode cannot create file symlinks.
    }
    if (symlinkCreated) {
      const symlinkService = new UpdateStatusService(
        appPaths,
        () =>
          Promise.resolve(
            new Response(JSON.stringify({ latest: '0.6.0' }), {
              status: 200,
            }),
          ),
        {},
      );
      const symRes = await symlinkService.getStatus({
        currentVersion: '0.5.0-alpha',
        enabledBySettings: true,
      });
      expect(symRes.status).toBe('error');
      expect(symRes.error).toMatch(/symlink/i);
    }
  });

  it('reports runtime capability modes cleanly across dev, github_only, and launcher-managed global/npx', async () => {
    const fetchNpmBeta = jest.fn(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({ latest: '0.5.0', beta: '0.6.0-beta.3' }),
          {
            status: 200,
            headers: { 'content-type': 'application/json' },
          },
        ),
      ),
    );

    // 1. Source checkout -> dev_mode
    const devService = new UpdateStatusService(appPaths, fetchNpmBeta, {});
    const devStatus = await devService.getStatus({
      currentVersion: '0.6.0-beta.2',
      enabledBySettings: true,
    });
    expect(devStatus.installMode).toBe('dev');
    expect(devStatus.canSelfUpdate).toBe(false);
    expect(devStatus.selfUpdateUnavailableReason).toBe('dev_mode');

    // 2. Packaged without launcher env -> not_launcher_managed
    const packagedPaths = {
      ...appPaths,
      appInstallDir: root,
      sourceCheckoutDir: null,
    } as AppPathsService;
    const unManagedService = new UpdateStatusService(
      packagedPaths,
      fetchNpmBeta,
      {},
    );
    const unManagedStatus = await unManagedService.refreshStatus({
      currentVersion: '0.6.0-beta.2',
      enabledBySettings: true,
    });
    expect(unManagedStatus.installMode).toBe('global');
    expect(unManagedStatus.upgradeCommand).toBe(
      'npm install -g pkgsteward@0.6.0-beta.3',
    );
    expect(unManagedStatus.canSelfUpdate).toBe(false);
    expect(unManagedStatus.selfUpdateUnavailableReason).toBe(
      'not_launcher_managed',
    );

    // 3. GitHub Releases only -> github_only
    const ghOnlyFetch = jest.fn((input: URL | RequestInfo) => {
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.href
            : input.url;
      if (new URL(url).hostname === 'registry.npmjs.org') {
        return Promise.resolve(
          new Response(JSON.stringify({ error: 'Not found' }), {
            status: 404,
          }),
        );
      }
      return Promise.resolve(
        new Response(
          JSON.stringify([
            {
              tag_name: 'v0.6.0-beta.3',
              draft: false,
              prerelease: true,
              html_url:
                'https://github.com/Acme/App/releases/tag/v0.6.0-beta.3',
            },
          ]),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      );
    });
    const controlFilePath = join(appPaths.cacheDir, 'restart-req.json');
    const managedEnv = {
      PKGSTEWARD_LAUNCHER_MANAGED: '1',
      PKGSTEWARD_INSTALL_MODE: 'npx',
      PKGSTEWARD_LAUNCHER_CONTROL_FILE: controlFilePath,
      PKGSTEWARD_LAUNCHER_TOKEN: 'launcher-secret-token',
      PKGSTEWARD_LAUNCHER_WEB_PORT: '24690',
      PKGSTEWARD_LAUNCHER_API_PORT: '24691',
    };
    const ghService = new UpdateStatusService(
      packagedPaths,
      ghOnlyFetch,
      managedEnv,
    );
    const ghStatus = await ghService.refreshStatus({
      currentVersion: '0.6.0-beta.2',
      enabledBySettings: true,
    });
    expect(ghStatus.source).toBe('github');
    expect(ghStatus.installMode).toBe('npx');
    expect(ghStatus.canSelfUpdate).toBe(false);
    expect(ghStatus.selfUpdateUnavailableReason).toBe('github_only');
  });

  it('previews, audits, writes atomic control file, enforces single-use + busy gate, and schedules exit 75', async () => {
    const packagedPaths = {
      ...appPaths,
      appInstallDir: root,
      sourceCheckoutDir: null,
    } as AppPathsService;
    const controlFilePath = join(appPaths.cacheDir, 'restart-request.json');
    const exitHook = jest.fn();
    const fetchNpm = jest.fn(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({ latest: '0.5.0', beta: '0.6.0-beta.3' }),
          {
            status: 200,
            headers: { 'content-type': 'application/json' },
          },
        ),
      ),
    );

    const service = new UpdateStatusService(
      packagedPaths,
      fetchNpm,
      {
        PKGSTEWARD_LAUNCHER_MANAGED: '1',
        PKGSTEWARD_INSTALL_MODE: 'global',
        PKGSTEWARD_LAUNCHER_CONTROL_FILE: controlFilePath,
        PKGSTEWARD_LAUNCHER_TOKEN: 'ctrl-token-abc',
        PKGSTEWARD_LAUNCHER_WEB_PORT: '24690',
        PKGSTEWARD_LAUNCHER_API_PORT: '24691',
      },
      exitHook,
    );

    const preview = await service.previewSelfUpdate({
      currentVersion: '0.6.0-beta.2',
      enabledBySettings: true,
      activeOperationsBusy: false,
    });
    expect(preview.canExecute).toBe(true);
    expect(preview.previewId).toBeTruthy();
    expect(preview.installMode).toBe('global');
    expect(preview.command).toBe('npm install -g pkgsteward@0.6.0-beta.3');
    expect(preview.risk.codes).toEqual(['APP_SELF_UPDATE', 'SERVER_RESTART']);

    // confirm: false rejected before consuming preview
    await expect(
      service.executeSelfUpdate({
        previewId: preview.previewId!,
        confirm: false,
        assertGateIdle: () => {},
        writeAudit: async (_opId, _targets, task) => task(),
      }),
    ).rejects.toThrow(/confirm: true/);

    // Busy gate rejects before consuming preview
    await expect(
      service.executeSelfUpdate({
        previewId: preview.previewId!,
        confirm: true,
        assertGateIdle: () => {
          throw new Error('BUSY_GATE');
        },
        writeAudit: async (_opId, _targets, task) => task(),
      }),
    ).rejects.toThrow(/BUSY_GATE/);

    const auditOps: string[] = [];
    const executed = await service.executeSelfUpdate({
      previewId: preview.previewId!,
      confirm: true,
      assertGateIdle: () => {},
      writeAudit: async (opId, targets, task) => {
        auditOps.push(`${opId}:${targets.join(',')}`);
        await task();
      },
    });
    expect(executed.status).toBe('restarting');
    expect(executed.targetVersion).toBe('0.6.0-beta.3');
    expect(exitHook).toHaveBeenCalledWith(75);
    expect(auditOps).toHaveLength(1);

    const ctrlJson = JSON.parse(readFileSync(controlFilePath, 'utf8')) as {
      token: string;
      action: string;
      installMode: string;
      packageName: string;
      targetVersion: string;
      webPort: number;
      apiPort: number;
    };
    expect(ctrlJson.token).toBe('ctrl-token-abc');
    expect(ctrlJson.action).toBe('self-update');
    expect(ctrlJson.installMode).toBe('global');
    expect(ctrlJson.packageName).toBe('pkgsteward');
    expect(ctrlJson.targetVersion).toBe('0.6.0-beta.3');
    expect(ctrlJson.webPort).toBe(24690);
    expect(ctrlJson.apiPort).toBe(24691);

    // Replay with the same previewId is rejected as missing
    await expect(
      service.executeSelfUpdate({
        previewId: preview.previewId!,
        confirm: true,
        assertGateIdle: () => {},
        writeAudit: async (_opId, _targets, task) => task(),
      }),
    ).rejects.toThrow(/Update preview/);

    // Subsequent preview/execute once restart is scheduled returns Conflict
    await expect(
      service.previewSelfUpdate({
        currentVersion: '0.6.0-beta.2',
        enabledBySettings: true,
        activeOperationsBusy: false,
      }),
    ).rejects.toThrow(/already scheduled/);
  });

  it('strips UTF-8 BOM from package.json and refuses dangling symlinks on control file write', async () => {
    const bomDir = mkdtempSync(join(tmpdir(), 'pkgsteward-upd-bom-'));
    try {
      const dataDir = join(bomDir, 'data');
      mkdirSync(join(bomDir, 'data', 'cache'), { recursive: true });
      writeFileSync(
        join(bomDir, 'package.json'),
        `\uFEFF${JSON.stringify({
          name: 'pkgsteward',
          version: '0.6.0-beta.2',
          repository: {
            type: 'git',
            url: 'git+https://github.com/Acme/BomRepo.git',
          },
        })}`,
        'utf8',
      );
      const packagedBomPaths = {
        ...appPaths,
        dataDir,
        cacheDir: join(dataDir, 'cache'),
        appInstallDir: bomDir,
        appRootDir: bomDir,
        sourceCheckoutDir: null,
      } as AppPathsService;

      const ghFetch = jest.fn((input: URL | RequestInfo) => {
        const url =
          typeof input === 'string'
            ? input
            : input instanceof URL
              ? input.href
              : input.url;
        if (new URL(url).hostname === 'registry.npmjs.org') {
          return Promise.resolve(new Response('{}', { status: 404 }));
        }
        return Promise.resolve(
          new Response(
            JSON.stringify([
              {
                tag_name: 'v0.6.0-beta.3',
                draft: false,
                prerelease: true,
                html_url:
                  'https://github.com/Acme/BomRepo/releases/tag/v0.6.0-beta.3',
              },
            ]),
            { status: 200, headers: { 'content-type': 'application/json' } },
          ),
        );
      });

      const controlFilePath = join(dataDir, 'cache', 'ctrl.json');
      const svc = new UpdateStatusService(
        packagedBomPaths,
        ghFetch,
        {
          PKGSTEWARD_LAUNCHER_MANAGED: '1',
          PKGSTEWARD_INSTALL_MODE: 'npx',
          PKGSTEWARD_LAUNCHER_CONTROL_FILE: controlFilePath,
          PKGSTEWARD_LAUNCHER_TOKEN: 'tok',
          PKGSTEWARD_LAUNCHER_WEB_PORT: '24690',
          PKGSTEWARD_LAUNCHER_API_PORT: '24691',
        },
        () => {},
      );
      const status = await svc.refreshStatus({
        currentVersion: '0.6.0-beta.2',
        enabledBySettings: true,
      });
      expect(status.source).toBe('github');
      expect(status.upgradeCommand).toBe(
        'npx --yes --prefer-online pkgsteward@0.6.0-beta.3',
      );

      // Now verify dangling symlink control file is refused when OS supports symlinks
      const npmDataDir = join(bomDir, 'data-npm');
      const npmCacheDir = join(npmDataDir, 'cache');
      mkdirSync(npmCacheDir, { recursive: true });
      const npmControlFilePath = join(npmCacheDir, 'ctrl.json');
      const packagedNpmPaths = {
        ...packagedBomPaths,
        dataDir: npmDataDir,
        cacheDir: npmCacheDir,
      } as AppPathsService;

      const npmFetch = jest.fn(() =>
        Promise.resolve(
          new Response(JSON.stringify({ beta: '0.6.0-beta.3' }), {
            status: 200,
          }),
        ),
      );
      const svcNpm = new UpdateStatusService(
        packagedNpmPaths,
        npmFetch,
        {
          PKGSTEWARD_LAUNCHER_MANAGED: '1',
          PKGSTEWARD_INSTALL_MODE: 'npx',
          PKGSTEWARD_LAUNCHER_CONTROL_FILE: npmControlFilePath,
          PKGSTEWARD_LAUNCHER_TOKEN: 'tok',
          PKGSTEWARD_LAUNCHER_WEB_PORT: '24690',
          PKGSTEWARD_LAUNCHER_API_PORT: '24691',
        },
        () => {},
      );
      const preview = await svcNpm.previewSelfUpdate({
        currentVersion: '0.6.0-beta.2',
        enabledBySettings: true,
        activeOperationsBusy: false,
      });
      expect(preview.canExecute).toBe(true);
      expect(preview.previewId).toBeTruthy();

      let danglingCreated = false;
      try {
        symlinkSync(
          join(bomDir, 'non-existent-target.json'),
          npmControlFilePath,
        );
        danglingCreated = true;
      } catch {
        // Unprivileged Windows host may disallow symlinks.
      }
      if (danglingCreated) {
        await expect(
          svcNpm.executeSelfUpdate({
            previewId: preview.previewId!,
            confirm: true,
            assertGateIdle: () => {},
            writeAudit: async (_opId, _targets, task) => task(),
          }),
        ).rejects.toThrow(/symlink/i);
      }
    } finally {
      rmSync(bomDir, { recursive: true, force: true });
    }
  });
});
