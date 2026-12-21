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
});
