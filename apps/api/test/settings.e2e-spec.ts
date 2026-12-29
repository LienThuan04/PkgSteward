import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '@/app.module';
import type { IApiResponse } from '@/common/interceptors/transform.interceptor';
import { loadAppConfig } from '@/config/settings/config-loader';
import { configureApp } from '@/config/bootstrap/configure-app';
import { AppPathsService } from '@/core/app-paths/app-paths.service';
import { PathGuardService } from '@/core/path-guard/path-guard.service';
import { RuntimeConfigService } from '@/core/runtime-config/runtime-config.service';
import { DRIVE_DETECTOR } from '@/platform/interfaces/drive-detector.interface';
import type {
  IBundledCatalogPlugin,
  IPluginsCatalog,
} from '@/core/plugins/plugin-catalog.types';
import type {
  IPluginInstallPreviewResponse,
  IPluginSandboxDocumentResponse,
  IPluginUninstallPreviewResponse,
} from '@/plugins/interfaces/plugins.types';
import { PLUGIN_MANIFEST_FILE_NAME } from '@/plugins/services/plugin-registry.service';
import type {
  ISettingsExportResponse,
  ISettingsPreviewResponse,
  ISettingsSnapshot,
  IUpdateApplyPreviewResponse,
  IUpdateStatusResponse,
} from '@/settings/interfaces/settings.types';
import {
  UPDATE_CHECK_ENV,
  UPDATE_CHECK_FETCH,
} from '@/settings/update-status/update-status.service';
import { createTestAppPaths } from './create-test-app-paths';

function buildStoredZip(entries: { name: string; content: Buffer }[]): Buffer {
  const localChunks: Buffer[] = [];
  const centralChunks: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(entry.content.length, 18);
    local.writeUInt32LE(entry.content.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    localChunks.push(local, nameBuf, entry.content);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE((3 << 8) | 20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(entry.content.length, 20);
    central.writeUInt32LE(entry.content.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    centralChunks.push(central, nameBuf);

    offset += local.length + nameBuf.length + entry.content.length;
  }

  const centralBuf = Buffer.concat(centralChunks);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localChunks, centralBuf, eocd]);
}

describe('SettingsModule (e2e)', () => {
  let app: INestApplication<App>;
  let tmpRoot: string;
  let dataDir: string;
  let allowedProjectDir: string;
  let nextAllowedDir: string;

  beforeAll(async () => {
    tmpRoot = realpathSync(
      mkdtempSync(join(tmpdir(), 'pkgsteward-settings-e2e-')),
    );
    dataDir = join(tmpRoot, 'data');
    allowedProjectDir = join(tmpRoot, 'roots', 'work-a');
    nextAllowedDir = join(tmpRoot, 'roots', 'work-b');
    mkdirSync(allowedProjectDir, { recursive: true });
    mkdirSync(nextAllowedDir, { recursive: true });

    const config = new ConfigService(
      loadAppConfig({
        env: {
          ...process.env,
          PKGSTEWARD_DATA_DIR: dataDir,
          SCAN_ROOT_PATHS: allowedProjectDir,
          MODE: 'development',
          LIST_ORIGIN_CORS: 'http://localhost:24680',
        },
      }),
    );

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(ConfigService)
      .useValue(config)
      .overrideProvider(AppPathsService)
      .useFactory({
        factory: (configService: ConfigService) =>
          createTestAppPaths(configService, join(tmpRoot, 'app-install')),
        inject: [ConfigService],
      })
      .overrideProvider(DRIVE_DETECTOR)
      .useValue({
        listFixedDrives: jest.fn(() =>
          Promise.resolve([allowedProjectDir, nextAllowedDir]),
        ),
      })
      .overrideProvider(UPDATE_CHECK_ENV)
      .useValue({})
      .overrideProvider(UPDATE_CHECK_FETCH)
      .useValue((input: URL | RequestInfo) => {
        const url =
          typeof input === 'string'
            ? input
            : input instanceof URL
              ? input.href
              : input.url;
        if (new URL(url).hostname === 'registry.npmjs.org') {
          return Promise.resolve(
            new Response(
              JSON.stringify({ latest: '0.4.0', beta: '0.9.0-beta.1' }),
              { status: 200, headers: { 'content-type': 'application/json' } },
            ),
          );
        }
        return Promise.resolve(
          new Response(JSON.stringify([]), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
        );
      })
      .compile();

    app = moduleFixture.createNestApplication();
    configureApp(app);
    await app.listen(0, '127.0.0.1');
  });

  afterAll(async () => {
    try {
      if (app) await app.close();
    } finally {
      if (tmpRoot) rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('enforces Host/Origin guard and Cache-Control: no-store on settings endpoints', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/settings')
      .set('Host', 'evil.example:24681')
      .expect(403);

    const res = await request(app.getHttpServer())
      .get('/api/v1/settings')
      .expect(200);
    const body = res.body as IApiResponse<ISettingsSnapshot>;
    expect(res.headers['cache-control']).toBe('no-store');
    expect(body.data?.document.runtime.scanRootPaths).toBe(allowedProjectDir);
    expect(body.data?.sources.runtime.scanRootPaths).toBe('env');
  });

  it('updates UI preferences immediately and rejects runtime changes on /preferences', async () => {
    await request(app.getHttpServer())
      .patch('/api/v1/settings/preferences')
      .send({ runtime: { maxScanDepth: 3 } })
      .expect(400);

    const res = await request(app.getHttpServer())
      .patch('/api/v1/settings/preferences')
      .send({
        appearance: {
          themePreset: 'emerald',
          fontScale: 110,
          navigationLayout: 'sidebar',
        },
        behavior: { defaultConsoleShell: 'powershell' },
      })
      .expect(200);
    const body = res.body as IApiResponse<ISettingsSnapshot>;

    expect(body.data?.document.appearance.themePreset).toBe('emerald');
    expect(body.data?.document.appearance.navigationLayout).toBe('sidebar');
    expect(body.data?.document.behavior.defaultConsoleShell).toBe('powershell');
    expect(existsSync(join(dataDir, 'settings.json'))).toBe(true);
  });

  it('hot-reloads PathGuard SCAN_ROOT_PATHS via preview -> confirm -> audit log', async () => {
    const guard = app.get(PathGuardService);
    expect((await guard.check(nextAllowedDir)).allowed).toBe(false);

    const previewRes = await request(app.getHttpServer())
      .post('/api/v1/settings/preview')
      .send({
        runtime: {
          scanRootPaths: nextAllowedDir,
          maxScanDepth: 4,
          npmCommandTimeoutMs: 25000,
        },
      })
      .expect(200);
    const previewBody =
      previewRes.body as IApiResponse<ISettingsPreviewResponse>;
    const previewData = previewBody.data!;

    const previewId = previewData.previewId;
    expect(previewData.clearsScanCache).toBe(true);
    expect(previewData).not.toHaveProperty('restartRequiredFields');

    // Missing confirm returns 400
    await request(app.getHttpServer())
      .patch('/api/v1/settings')
      .send({ previewId, confirm: false })
      .expect(400);

    const execRes = await request(app.getHttpServer())
      .patch('/api/v1/settings')
      .send({ previewId, confirm: true })
      .expect(200);
    const execBody = execRes.body as IApiResponse<ISettingsSnapshot>;

    expect(execBody.data?.document.runtime.scanRootPaths).toBe(nextAllowedDir);
    expect(execBody.data?.document).not.toHaveProperty('server');
    expect(execBody.data).not.toHaveProperty('restartRequiredFields');
    expect(execBody.data?.runningServer).toMatchObject({
      host: '127.0.0.1',
      mode: 'development',
    });
    expect(execBody.data?.runningServer.address).toMatch(/^127\.0\.0\.1:\d+$/);
    expect(execBody.data?.runningServer.version).toBeTruthy();
    // Live PathGuard now allows nextAllowedDir and blocks old allowedProjectDir
    expect((await guard.check(nextAllowedDir)).allowed).toBe(true);
    expect((await guard.check(allowedProjectDir)).allowed).toBe(false);

    const auditContent = readFileSync(
      join(dataDir, 'logs', 'dangerous-operations.jsonl'),
      'utf8',
    );
    expect(auditContent).toContain('"operation":"settings.update"');
    expect(auditContent).toContain('"phase":"intent"');
    expect(auditContent).toContain('"result":"completed"');
  });

  it('discovers valid and invalid plugin manifests safely on GET /api/v1/settings/plugins', async () => {
    const pluginFolder = join(dataDir, 'plugins', 'demo-plugin');
    mkdirSync(pluginFolder, { recursive: true });
    writeFileSync(
      join(pluginFolder, PLUGIN_MANIFEST_FILE_NAME),
      JSON.stringify({
        id: 'demo.plugin',
        name: 'Demo Plugin',
        version: '1.0.0',
        apiVersion: 1,
        capabilities: ['theme-preset'],
      }),
    );

    const res = await request(app.getHttpServer())
      .get('/api/v1/settings/plugins')
      .expect(200);
    const body = res.body as IApiResponse<IPluginsCatalog>;
    expect(res.headers['cache-control']).toBe('no-store');
    expect(body.data?.runtimeMode).toBe('sandboxed-web');
    const discoveredIds = body.data?.discovered.map((p) => p.id) ?? [];
    expect(discoveredIds).toContain('wallpaper-engine');
    expect(discoveredIds).toContain('demo.plugin');
  });

  it('supports export -> import/preview -> import -> reset/preview -> reset', async () => {
    const exported = await request(app.getHttpServer())
      .get('/api/v1/settings/export')
      .expect(200);
    const exportedBody = exported.body as IApiResponse<ISettingsExportResponse>;
    expect(exported.headers['cache-control']).toBe('no-store');
    const doc = exportedBody.data!.document;

    // Rejects server updates on POST /settings/preview
    await request(app.getHttpServer())
      .post('/api/v1/settings/preview')
      .send({ server: { port: 24999 } })
      .expect(400);

    // Accepts old backup JSON containing a legacy server section and omits it from persistence
    const importPreview = await request(app.getHttpServer())
      .post('/api/v1/settings/import/preview')
      .send({
        document: {
          ...doc,
          server: { host: '0.0.0.0', port: 24999, mode: 'production' },
          appearance: {
            ...doc.appearance,
            themePreset: 'violet',
          },
        },
      })
      .expect(200);
    const importPreviewBody =
      importPreview.body as IApiResponse<ISettingsPreviewResponse>;

    const imported = await request(app.getHttpServer())
      .post('/api/v1/settings/import')
      .send({
        previewId: importPreviewBody.data!.previewId,
        confirm: true,
      })
      .expect(200);
    const importedBody = imported.body as IApiResponse<ISettingsSnapshot>;
    expect(importedBody.data?.document.appearance.themePreset).toBe('violet');

    // Resetting appearance keeps runtime narrowed
    const resetPreview = await request(app.getHttpServer())
      .post('/api/v1/settings/reset/preview')
      .send({ scope: 'appearance' })
      .expect(200);
    const resetPreviewBody =
      resetPreview.body as IApiResponse<ISettingsPreviewResponse>;

    const afterReset = await request(app.getHttpServer())
      .post('/api/v1/settings/reset')
      .send({
        previewId: resetPreviewBody.data!.previewId,
        confirm: true,
      })
      .expect(200);
    const afterResetBody = afterReset.body as IApiResponse<ISettingsSnapshot>;
    expect(afterResetBody.data?.document.appearance.themePreset).toBe(
      'default',
    );
  });

  it('rejects __proto__ payloads on import/preview and protected drive-root plugin directories', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/settings/import/preview')
      .set('Content-Type', 'application/json')
      .send('{"document":{"schemaVersion":1,"__proto__":{"polluted":true}}}')
      .expect(400);

    const driveRoot = process.platform === 'win32' ? 'C:\\' : '/';
    await request(app.getHttpServer())
      .post('/api/v1/settings/preview')
      .send({ plugins: { directory: driveRoot } })
      .expect(400);
  });

  it('exposes availableDrives, uninstalls & restores preinstalled wallpaper plugin, installs ZIP plugin, and serves sandbox/assets safely', async () => {
    const snapRes = await request(app.getHttpServer())
      .get('/api/v1/settings')
      .expect(200);
    const snapBody = snapRes.body as IApiResponse<ISettingsSnapshot>;
    expect(snapBody.data?.availableDrives).toEqual([
      allowedProjectDir,
      nextAllowedDir,
    ]);

    // Uninstall preinstalled wallpaper-engine and restore it
    const uninstallPreview = await request(app.getHttpServer())
      .post('/api/v1/settings/plugins/uninstall/preview')
      .send({ pluginId: 'wallpaper-engine' })
      .expect(200);
    const uninstallBody =
      uninstallPreview.body as IApiResponse<IPluginUninstallPreviewResponse>;
    expect(uninstallBody.data?.preinstalled).toBe(true);

    const afterUninstall = await request(app.getHttpServer())
      .post('/api/v1/settings/plugins/uninstall')
      .send({ previewId: uninstallBody.data!.previewId, confirm: true })
      .expect(200);
    const afterUninstallBody =
      afterUninstall.body as IApiResponse<ISettingsSnapshot>;
    expect(afterUninstallBody.data?.plugins.preinstalledAvailable).toBe(true);
    expect(
      afterUninstallBody.data?.plugins.discovered.some(
        (p) => p.id === 'wallpaper-engine',
      ),
    ).toBe(false);

    const restored = await request(app.getHttpServer())
      .post('/api/v1/settings/plugins/restore-defaults')
      .send({})
      .expect(200);
    const restoredBody = restored.body as IApiResponse<ISettingsSnapshot>;
    expect(restoredBody.data?.plugins.preinstalledAvailable).toBe(false);
    expect(
      restoredBody.data?.plugins.discovered.some(
        (p) => p.id === 'wallpaper-engine',
      ),
    ).toBe(true);

    // Install a web-wallpaper ZIP via octet-stream upload
    const zipBytes = buildStoredZip([
      {
        name: 'neon-bg/project.json',
        content: Buffer.from(
          JSON.stringify({
            title: 'Neon Grid',
            type: 'web',
            file: 'index.html',
          }),
          'utf8',
        ),
      },
      {
        name: 'neon-bg/index.html',
        content: Buffer.from(
          '<!doctype html><html><body><canvas id="c"></canvas></body></html>',
          'utf8',
        ),
      },
      {
        name: 'neon-bg/assets/thumb.png',
        content: Buffer.from([
          0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00,
          0x0d,
        ]),
      },
    ]);

    const installPreview = await request(app.getHttpServer())
      .post('/api/v1/settings/plugins/install/preview')
      .set('Content-Type', 'application/octet-stream')
      .set('x-plugin-filename', 'neon-bg.zip')
      .send(zipBytes)
      .expect(200);
    const installPreviewBody =
      installPreview.body as IApiResponse<IPluginInstallPreviewResponse>;
    expect(installPreviewBody.data?.pluginId).toBe('neon-grid');
    expect(installPreviewBody.data?.entryKind).toBe('web-sandbox');

    const installed = await request(app.getHttpServer())
      .post('/api/v1/settings/plugins/install')
      .send({
        previewId: installPreviewBody.data!.previewId,
        confirm: true,
        acknowledgedRisks: ['PLUGIN_SANDBOX_SCRIPT'],
      })
      .expect(200);
    const installedBody = installed.body as IApiResponse<ISettingsSnapshot>;
    expect(
      installedBody.data?.plugins.discovered.some((p) => p.id === 'neon-grid'),
    ).toBe(true);

    const sandboxDoc = await request(app.getHttpServer())
      .get('/api/v1/settings/plugins/neon-grid/sandbox-document')
      .expect(200);
    const sandboxBody =
      sandboxDoc.body as IApiResponse<IPluginSandboxDocumentResponse>;
    expect(sandboxBody.data?.html).toContain("connect-src 'none'");

    const assetRes = await request(app.getHttpServer())
      .get('/api/v1/settings/plugins/neon-grid/assets/assets/thumb.png')
      .set('Origin', 'http://localhost:24680')
      .expect(200);
    expect(assetRes.headers['x-content-type-options']).toBe('nosniff');
    expect(assetRes.headers['cache-control']).toBe('no-store');
    expect(assetRes.headers['content-type']).toContain('image/png');

    for (const badOrigin of ['null', 'http://127.0.0.1.evil.com']) {
      await request(app.getHttpServer())
        .get('/api/v1/settings/plugins/neon-grid/assets/assets/thumb.png')
        .set('Origin', badOrigin)
        .expect(403);
    }

    await request(app.getHttpServer())
      .get('/api/v1/settings/plugins/neon-grid/assets/..%2F..%2Fsecret.txt')
      .expect(400);

    // Upload valid PNG media to wallpaper-engine
    const pngBytes = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
    ]);
    const mediaRes = await request(app.getHttpServer())
      .post('/api/v1/settings/plugins/wallpaper-media')
      .set('Content-Type', 'application/octet-stream')
      .set('x-plugin-filename', 'custom.png')
      .send(pngBytes)
      .expect(200);
    const mediaBody = mediaRes.body as IApiResponse<ISettingsSnapshot>;
    expect(
      mediaBody.data?.document.plugins.entries['wallpaper-engine']?.config.mode,
    ).toBe('image');

    const savedMediaAsset = String(
      mediaBody.data?.document.plugins.entries['wallpaper-engine']?.config
        .mediaAsset ?? '',
    );
    const streamedMedia = await request(app.getHttpServer())
      .get(
        `/api/v1/settings/plugins/wallpaper-engine/assets/${savedMediaAsset}`,
      )
      .expect(200);
    expect(streamedMedia.headers['x-content-type-options']).toBe('nosniff');
  });

  it('rejects >7 MiB decoded base64 JSON uploads with guidance to use application/octet-stream while allowing >7 MiB octet-stream', async () => {
    const overBase64Limit = Buffer.alloc(7 * 1024 * 1024 + 3, 0x41);
    const jsonRes = await request(app.getHttpServer())
      .post('/api/v1/settings/plugins/install/preview')
      .send({
        fileName: 'large.zip',
        contentBase64: overBase64Limit.toString('base64'),
      })
      .expect(400);
    expect(JSON.stringify(jsonRes.body)).toContain('application/octet-stream');

    // >7 MiB raw octet-stream reaches plugin validation (not rejected at 7 MiB cap)
    const rawRes = await request(app.getHttpServer())
      .post('/api/v1/settings/plugins/install/preview')
      .set('Content-Type', 'application/octet-stream')
      .set('x-plugin-filename', 'large.txt')
      .send(overBase64Limit)
      .expect(400);
    expect(JSON.stringify(rawRes.body)).toContain('Unsupported plugin package');
  });

  it('rejects tampered JSON array request bodies on binary upload endpoints', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/settings/plugins/install/preview')
      .send(['tampered'])
      .expect(400);

    await request(app.getHttpServer())
      .post('/api/v1/settings/plugins/wallpaper-media')
      .send(['tampered'])
      .expect(400);
  });

  it('rejects endpoints on /preferences and invalid endpoint URLs on /preview, while hot-reloading valid endpoint changes and supporting endpoints reset', async () => {
    const runtimeConfig = app.get(RuntimeConfigService);

    const prefReject = await request(app.getHttpServer())
      .patch('/api/v1/settings/preferences')
      .send({ endpoints: { npmRegistryOrigin: 'https://mirror.example' } })
      .expect(400);
    expect(JSON.stringify(prefReject.body)).toContain('VALIDATION_ERROR');
    expect(JSON.stringify(prefReject.body)).toContain(
      'property endpoints should not exist',
    );

    await request(app.getHttpServer())
      .post('/api/v1/settings/preview')
      .send({ endpoints: { npmRegistryOrigin: 'http://insecure.example' } })
      .expect(400);

    await request(app.getHttpServer())
      .post('/api/v1/settings/preview')
      .send({ endpoints: { advisoryAllowedHosts: [] } })
      .expect(400);

    const previewRes = await request(app.getHttpServer())
      .post('/api/v1/settings/preview')
      .send({
        endpoints: {
          npmRegistryOrigin: 'https://npmmirror.example/',
          githubCodeloadOrigin: 'https://codeload.mirror.example',
        },
      })
      .expect(200);
    const previewBody =
      previewRes.body as IApiResponse<ISettingsPreviewResponse>;
    expect(previewBody.data?.risk.level).toBe('high');
    expect(previewBody.data?.risk.reasons.map((r) => r.code)).toContain(
      'EXTERNAL_ENDPOINTS_CHANGED',
    );
    expect(previewBody.data?.hotReloadFields).toEqual([
      'endpoints.githubCodeloadOrigin',
      'endpoints.npmRegistryOrigin',
    ]);
    expect(previewBody.data).not.toHaveProperty('restartRequiredFields');

    await request(app.getHttpServer())
      .patch('/api/v1/settings')
      .send({
        previewId: previewBody.data!.previewId,
        confirm: true,
        acknowledgedRisks: [],
      })
      .expect(400);

    const applyRes = await request(app.getHttpServer())
      .patch('/api/v1/settings')
      .send({
        previewId: previewBody.data!.previewId,
        confirm: true,
        acknowledgedRisks: ['EXTERNAL_ENDPOINTS_CHANGED'],
      })
      .expect(200);
    const applyBody = applyRes.body as IApiResponse<ISettingsSnapshot>;
    expect(applyBody.data?.sources.endpoints.npmRegistryOrigin).toBe(
      'settings',
    );
    expect(applyBody.data?.document.endpoints.npmRegistryOrigin).toBe(
      'https://npmmirror.example',
    );
    expect(runtimeConfig.getExternalEndpoints().npmRegistryOrigin).toBe(
      'https://npmmirror.example',
    );
    expect(runtimeConfig.getExternalEndpoints().githubCodeloadOrigin).toBe(
      'https://codeload.mirror.example',
    );

    const resetPreviewRes = await request(app.getHttpServer())
      .post('/api/v1/settings/reset/preview')
      .send({ scope: 'endpoints' })
      .expect(200);
    const resetPreviewBody =
      resetPreviewRes.body as IApiResponse<ISettingsPreviewResponse>;
    const resetRes = await request(app.getHttpServer())
      .post('/api/v1/settings/reset')
      .send({
        previewId: resetPreviewBody.data!.previewId,
        confirm: true,
        acknowledgedRisks: ['EXTERNAL_ENDPOINTS_CHANGED'],
      })
      .expect(200);
    const resetBody = resetRes.body as IApiResponse<ISettingsSnapshot>;
    expect(resetBody.data?.document.endpoints.npmRegistryOrigin).toBe(
      'https://registry.npmjs.org',
    );
    expect(runtimeConfig.getExternalEndpoints().npmRegistryOrigin).toBe(
      'https://registry.npmjs.org',
    );
  });

  it('lists bundled catalog, installs catalogId and localPath plugins, rejects outside/protected localPath, and isolates core routes when all plugins are removed', async () => {
    const initialSnapRes = await request(app.getHttpServer())
      .get('/api/v1/settings')
      .expect(200);
    const initialSnap = (initialSnapRes.body as IApiResponse<ISettingsSnapshot>)
      .data!;
    if (!initialSnap.document.plugins.enabled) {
      await request(app.getHttpServer())
        .patch('/api/v1/settings/preferences')
        .send({ plugins: { enabled: true } })
        .expect(200);
    }

    const catalogRes = await request(app.getHttpServer())
      .get('/api/v1/settings/plugins/catalog')
      .expect(200);
    const catalogIds =
      (catalogRes.body as IApiResponse<IBundledCatalogPlugin[]>).data?.map(
        (item) => item.id,
      ) ?? [];
    expect(catalogIds).toEqual(
      expect.arrayContaining(['wallpaper-engine', 'nordic-frost-theme']),
    );
    expect(catalogIds).not.toContain('python-ecosystem-kit');

    const themePreviewRes = await request(app.getHttpServer())
      .post('/api/v1/settings/plugins/install/preview')
      .send({ catalogId: 'nordic-frost-theme' })
      .expect(200);
    const themePreview = (
      themePreviewRes.body as IApiResponse<IPluginInstallPreviewResponse>
    ).data!;
    expect(themePreview.sourceKind).toBe('catalog');
    expect(themePreview.pluginId).toBe('nordic-frost-theme');

    const themeInstallRes = await request(app.getHttpServer())
      .post('/api/v1/settings/plugins/install')
      .send({
        previewId: themePreview.previewId,
        confirm: true,
        acknowledgedRisks: themePreview.risk.reasons.map((r) => r.code),
      })
      .expect(200);
    const themeDiscovered = (
      themeInstallRes.body as IApiResponse<ISettingsSnapshot>
    ).data?.plugins.discovered.find((p) => p.id === 'nordic-frost-theme');
    expect(themeDiscovered).toBeDefined();
    expect(themeDiscovered?.category).toBe('appearance');
    expect(themeDiscovered?.entry).toEqual({
      kind: 'css-theme',
      file: 'theme.css',
    });
    expect(themeDiscovered?.capabilities).toContain('theme-preset');

    const configuredRoots = initialSnap.document.runtime.scanRootPaths
      .split(';')
      .map((item) => item.trim())
      .filter(Boolean);
    const activeRoot =
      configuredRoots.find((r) => r !== '*' && existsSync(r)) ??
      allowedProjectDir;

    const protectedDir = process.platform === 'win32' ? 'C:\\Windows' : '/etc';
    const protectedRes = await request(app.getHttpServer())
      .post('/api/v1/settings/plugins/install/preview')
      .send({ localPath: protectedDir });
    expect(protectedRes.status).toBeGreaterThanOrEqual(400);
    expect(protectedRes.status).toBeLessThan(500);

    if (configuredRoots.every((r) => r !== '*')) {
      const outsideDir = join(tmpRoot, 'outside-scan-root');
      mkdirSync(outsideDir, { recursive: true });
      writeFileSync(
        join(outsideDir, 'manifest.json'),
        JSON.stringify({
          id: 'outside-helper',
          name: 'Outside Helper',
          version: '0.1.0',
          apiVersion: 1,
          capabilities: ['dashboard-widget'],
        }),
        'utf8',
      );
      const outsideRes = await request(app.getHttpServer())
        .post('/api/v1/settings/plugins/install/preview')
        .send({ localPath: outsideDir });
      expect(outsideRes.status).toBeGreaterThanOrEqual(400);
      expect(outsideRes.status).toBeLessThan(500);
    }

    const localPluginDir = join(activeRoot, 'local-py-helper');
    mkdirSync(localPluginDir, { recursive: true });
    writeFileSync(
      join(localPluginDir, 'manifest.json'),
      JSON.stringify({
        id: 'local-py-helper',
        name: 'Local Python Helper',
        version: '0.1.0',
        apiVersion: 1,
        category: 'ecosystem',
        ecosystems: ['python'],
        capabilities: ['package-ecosystem'],
      }),
      'utf8',
    );
    const localPreviewRes = await request(app.getHttpServer())
      .post('/api/v1/settings/plugins/install/preview')
      .send({ localPath: localPluginDir })
      .expect(200);
    const localPreview = (
      localPreviewRes.body as IApiResponse<IPluginInstallPreviewResponse>
    ).data!;
    expect(localPreview.sourceKind).toBe('local-dir');
    expect(localPreview.pluginId).toBe('local-py-helper');

    const localInstallRes = await request(app.getHttpServer())
      .post('/api/v1/settings/plugins/install')
      .send({
        previewId: localPreview.previewId,
        confirm: true,
        acknowledgedRisks: localPreview.risk.reasons.map((r) => r.code),
      })
      .expect(200);
    expect(
      (
        localInstallRes.body as IApiResponse<ISettingsSnapshot>
      ).data?.plugins.discovered.some((p) => p.id === 'local-py-helper'),
    ).toBe(true);

    const listBeforeClear = await request(app.getHttpServer())
      .get('/api/v1/settings/plugins')
      .expect(200);
    const discoveredToRemove =
      (listBeforeClear.body as IApiResponse<IPluginsCatalog>).data
        ?.discovered ?? [];
    expect(discoveredToRemove.length).toBeGreaterThan(0);

    for (const plugin of discoveredToRemove) {
      const rmPreview = await request(app.getHttpServer())
        .post('/api/v1/settings/plugins/uninstall/preview')
        .send({ pluginId: plugin.id })
        .expect(200);
      const rmPreviewId = (
        rmPreview.body as IApiResponse<IPluginUninstallPreviewResponse>
      ).data!.previewId;
      await request(app.getHttpServer())
        .post('/api/v1/settings/plugins/uninstall')
        .send({ previewId: rmPreviewId, confirm: true })
        .expect(200);
    }

    const afterClearRes = await request(app.getHttpServer())
      .get('/api/v1/settings/plugins')
      .expect(200);
    expect(
      (afterClearRes.body as IApiResponse<IPluginsCatalog>).data?.discovered,
    ).toEqual([]);

    await request(app.getHttpServer()).get('/api/v1').expect(200);
    await request(app.getHttpServer()).get('/api/v1/settings').expect(200);
    await request(app.getHttpServer()).get('/api/v1/node-runtime').expect(200);
  });

  it('supports shortcuts PATCH preferences, prototype guard, export/import round-trip, and shortcuts reset scope', async () => {
    const prefRes = await request(app.getHttpServer())
      .patch('/api/v1/settings/preferences')
      .send({
        shortcuts: {
          enabled: true,
          bindings: {
            'nav.projects': 'Alt+P',
            'view.toggleTheme': null,
          },
        },
      })
      .expect(200);
    const prefBody = prefRes.body as IApiResponse<ISettingsSnapshot>;
    expect(prefBody.data?.document.shortcuts).toEqual({
      enabled: true,
      bindings: {
        'nav.projects': 'alt+p',
        'view.toggleTheme': null,
      },
    });

    // Reject duplicate binding via preferences PATCH
    await request(app.getHttpServer())
      .patch('/api/v1/settings/preferences')
      .send({
        shortcuts: {
          bindings: {
            'nav.projects': 'alt+p',
            'view.toggleTheme': 'Alt+P',
          },
        },
      })
      .expect(400);

    // Reject __proto__ inside shortcuts.bindings
    await request(app.getHttpServer())
      .patch('/api/v1/settings/preferences')
      .set('Content-Type', 'application/json')
      .send('{"shortcuts":{"bindings":{"__proto__":"ctrl+k"}}}')
      .expect(400);

    // Reject reserved OS/browser combos (including Ctrl+Z reserved for W4 undo)
    for (const reservedPayload of [
      { 'nav.projects': 'ctrl+z' },
      { 'app.openSettings': 'ctrl+w' },
    ]) {
      await request(app.getHttpServer())
        .patch('/api/v1/settings/preferences')
        .send({ shortcuts: { bindings: reservedPayload } })
        .expect(400);
    }

    // Export includes shortcuts
    const exported = await request(app.getHttpServer())
      .get('/api/v1/settings/export')
      .expect(200);
    const exportedBody = exported.body as IApiResponse<ISettingsExportResponse>;
    expect(exportedBody.data?.document.shortcuts).toEqual({
      enabled: true,
      bindings: {
        'nav.projects': 'alt+p',
        'view.toggleTheme': null,
      },
    });

    // Reset scope "shortcuts" restores defaults cleanly
    const resetPreview = await request(app.getHttpServer())
      .post('/api/v1/settings/reset/preview')
      .send({ scope: 'shortcuts' })
      .expect(200);
    const resetPreviewBody =
      resetPreview.body as IApiResponse<ISettingsPreviewResponse>;

    const resetDone = await request(app.getHttpServer())
      .post('/api/v1/settings/reset')
      .send({
        previewId: resetPreviewBody.data!.previewId,
        confirm: true,
      })
      .expect(200);
    const resetDoneBody = resetDone.body as IApiResponse<ISettingsSnapshot>;
    expect(resetDoneBody.data?.document.shortcuts).toEqual({
      enabled: true,
      bindings: {},
    });
  });

  it('supports settings undo/redo with hash guard, plugin trash listing, and audit-log reads', async () => {
    const initial = await request(app.getHttpServer())
      .get('/api/v1/settings')
      .expect(200);
    const initialBody = initial.body as IApiResponse<ISettingsSnapshot>;
    const initialLocale = initialBody.data!.document.behavior.locale;
    const nextLocale = initialLocale === 'vi' ? 'en' : 'vi';

    const patched = await request(app.getHttpServer())
      .patch('/api/v1/settings/preferences')
      .send({ behavior: { locale: nextLocale } })
      .expect(200);
    const patchedBody = patched.body as IApiResponse<ISettingsSnapshot>;
    expect(patchedBody.data?.document.behavior.locale).toBe(nextLocale);
    expect(patchedBody.data?.history?.canUndo).toBe(true);
    const patchedHash = patchedBody.data!.history.currentHash;

    // Stale hash is rejected with 409 INPUT_CHANGED
    const staleRes = await request(app.getHttpServer())
      .post('/api/v1/settings/undo')
      .send({ expectedCurrentHash: '0'.repeat(64) })
      .expect(409);
    expect((staleRes.body as { code?: string }).code).toBe('INPUT_CHANGED');

    const undone = await request(app.getHttpServer())
      .post('/api/v1/settings/undo')
      .send({ expectedCurrentHash: patchedHash })
      .expect(200);
    const undoneBody = undone.body as IApiResponse<ISettingsSnapshot>;
    expect(undoneBody.data?.document.behavior.locale).toBe(initialLocale);
    expect(undoneBody.data?.history?.canRedo).toBe(true);

    const redone = await request(app.getHttpServer())
      .post('/api/v1/settings/redo')
      .send({ expectedCurrentHash: undoneBody.data!.history.currentHash })
      .expect(200);
    const redoneBody = redone.body as IApiResponse<ISettingsSnapshot>;
    expect(redoneBody.data?.document.behavior.locale).toBe(nextLocale);

    // Trash listing endpoint returns an array with Cache-Control: no-store
    const trashRes = await request(app.getHttpServer())
      .get('/api/v1/settings/plugins/trash')
      .expect(200);
    expect(trashRes.headers['cache-control']).toBe('no-store');
    expect(Array.isArray((trashRes.body as { data?: unknown }).data)).toBe(
      true,
    );

    // Audit log returns sanitized undo/redo entries with Cache-Control: no-store
    const auditRes = await request(app.getHttpServer())
      .get('/api/v1/audit-log?operation=settings.&limit=10')
      .expect(200);
    expect(auditRes.headers['cache-control']).toBe('no-store');
    const auditBody = auditRes.body as IApiResponse<{
      entries: Array<{ operation: string }>;
      hasMore: boolean;
      truncated: boolean;
    }>;
    const ops = auditBody.data!.entries.map((entry) => entry.operation);
    expect(ops).toContain('settings.undo');
    expect(ops).toContain('settings.redo');
  });

  it('manages recovery limits via preview->execute hot-reload, rejects preferences & cross-field errors, and resets cleanly', async () => {
    // Reject recovery inside non-privileged preferences PATCH
    await request(app.getHttpServer())
      .patch('/api/v1/settings/preferences')
      .send({ recovery: { settingsHistoryMaxEntries: 10 } })
      .expect(400);

    // Reject cross-field invalid auditLogDefaultLimit > auditLogMaxLimit
    await request(app.getHttpServer())
      .post('/api/v1/settings/preview')
      .send({
        recovery: {
          auditLogDefaultLimit: 120,
          auditLogMaxLimit: 60,
        },
      })
      .expect(400);

    // Preview valid recovery update (hot-reload)
    const previewRes = await request(app.getHttpServer())
      .post('/api/v1/settings/preview')
      .send({
        recovery: {
          settingsHistoryMaxEntries: 35,
          auditLogDefaultLimit: 15,
          auditLogMaxLimit: 40,
          explorerLaunchTimeoutMs: 9000,
        },
      })
      .expect(200);
    const previewBody =
      previewRes.body as IApiResponse<ISettingsPreviewResponse>;
    expect(previewBody.data!.hotReloadFields).toEqual(
      expect.arrayContaining([
        'recovery.settingsHistoryMaxEntries',
        'recovery.auditLogDefaultLimit',
        'recovery.auditLogMaxLimit',
        'recovery.explorerLaunchTimeoutMs',
      ]),
    );

    const execRes = await request(app.getHttpServer())
      .patch('/api/v1/settings')
      .send({
        previewId: previewBody.data!.previewId,
        confirm: true,
      })
      .expect(200);
    const execBody = execRes.body as IApiResponse<ISettingsSnapshot>;
    expect(execBody.data?.document.recovery.settingsHistoryMaxEntries).toBe(35);
    expect(execBody.data?.document.recovery.auditLogMaxLimit).toBe(40);
    expect(execBody.data?.sources.recovery.auditLogMaxLimit).toBe('settings');

    // Audit log enforces the live auditLogMaxLimit (40)
    await request(app.getHttpServer())
      .get('/api/v1/audit-log?limit=41')
      .expect(400);
    await request(app.getHttpServer())
      .get('/api/v1/audit-log?limit=40')
      .expect(200);

    // Undo reverts live recovery limits
    const undoRes = await request(app.getHttpServer())
      .post('/api/v1/settings/undo')
      .send({ expectedCurrentHash: execBody.data!.history.currentHash })
      .expect(200);
    const undoBody = undoRes.body as IApiResponse<ISettingsSnapshot>;
    expect(undoBody.data?.document.recovery.auditLogMaxLimit).toBe(200);

    // Redo then reset scope "recovery"
    const redoRes = await request(app.getHttpServer())
      .post('/api/v1/settings/redo')
      .send({ expectedCurrentHash: undoBody.data!.history.currentHash })
      .expect(200);
    const redoBody = redoRes.body as IApiResponse<ISettingsSnapshot>;
    expect(redoBody.data?.document.recovery.auditLogMaxLimit).toBe(40);

    const resetPreviewRes = await request(app.getHttpServer())
      .post('/api/v1/settings/reset/preview')
      .send({ scope: 'recovery' })
      .expect(200);
    const resetPreviewBody =
      resetPreviewRes.body as IApiResponse<ISettingsPreviewResponse>;
    expect(resetPreviewBody.data?.risk.level).toBe('medium');

    const resetExecRes = await request(app.getHttpServer())
      .post('/api/v1/settings/reset')
      .send({
        previewId: resetPreviewBody.data!.previewId,
        confirm: true,
      })
      .expect(200);
    const resetExecBody = resetExecRes.body as IApiResponse<ISettingsSnapshot>;
    expect(resetExecBody.data?.document.recovery.auditLogMaxLimit).toBe(200);
    expect(resetExecBody.data?.sources.recovery.auditLogMaxLimit).toBe(
      'default',
    );
  });

  it('silently ignores legacy server keys when importing a backup and omits them from settings.json', async () => {
    const legacyBackup = {
      schemaVersion: 1,
      server: {
        host: '0.0.0.0',
        port: 80,
        mode: 'production',
        listOriginCors: '*',
      },
      appearance: {
        fontScale: 105,
      },
    };

    const previewRes = await request(app.getHttpServer())
      .post('/api/v1/settings/import/preview')
      .send({ document: legacyBackup })
      .expect(200);
    const previewBody =
      previewRes.body as IApiResponse<ISettingsPreviewResponse>;

    const execRes = await request(app.getHttpServer())
      .post('/api/v1/settings/import')
      .send({
        previewId: previewBody.data!.previewId,
        confirm: true,
        acknowledgedRisks: previewBody
          .data!.risk.reasons.filter((r) => r.level === 'high')
          .map((r) => r.code),
      })
      .expect(200);
    const execBody = execRes.body as IApiResponse<ISettingsSnapshot>;
    expect(execBody.data?.document.appearance.fontScale).toBe(105);
    expect(
      Object.prototype.hasOwnProperty.call(
        execBody.data?.document ?? {},
        'server',
      ),
    ).toBe(false);

    const saved = JSON.parse(
      readFileSync(join(dataDir, 'settings.json'), 'utf8'),
    ) as Record<string, unknown>;
    expect(Object.prototype.hasOwnProperty.call(saved, 'server')).toBe(false);
  });

  it('enables update checks by default with 24h cache, supports manual refresh, opt-out, and self-update preview/validation with Cache-Control: no-store', async () => {
    const initialStatus = await request(app.getHttpServer())
      .get('/api/v1/settings/update-status')
      .expect(200);
    expect(initialStatus.headers['cache-control']).toBe('no-store');
    const initialBody =
      initialStatus.body as IApiResponse<IUpdateStatusResponse>;
    expect(initialBody.data?.status).toBe('update-available');
    expect(initialBody.data?.enabled).toBe(true);
    expect(initialBody.data?.latestVersion).toBe('0.9.0-beta.1');
    expect(initialBody.data?.installMode).toBe('dev');
    expect(initialBody.data?.canSelfUpdate).toBe(false);
    expect(initialBody.data?.selfUpdateUnavailableReason).toBe('dev_mode');

    const refreshed = await request(app.getHttpServer())
      .post('/api/v1/settings/update-status/refresh')
      .expect(200);
    expect(refreshed.headers['cache-control']).toBe('no-store');
    const refreshedBody = refreshed.body as IApiResponse<IUpdateStatusResponse>;
    expect(refreshedBody.data?.status).toBe('update-available');
    expect(refreshedBody.data?.latestVersion).toBe('0.9.0-beta.1');
    expect(refreshedBody.data?.upgradeCommand).toBe('npx pkgsteward@beta');
    expect(refreshedBody.data?.fromCache).toBe(false);

    const previewRes = await request(app.getHttpServer())
      .post('/api/v1/settings/update-status/apply/preview')
      .expect(200);
    expect(previewRes.headers['cache-control']).toBe('no-store');
    const previewBody =
      previewRes.body as IApiResponse<IUpdateApplyPreviewResponse>;
    expect(previewBody.data?.targetVersion).toBe('0.9.0-beta.1');
    expect(previewBody.data?.installMode).toBe('dev');
    expect(previewBody.data?.canExecute).toBe(false);
    expect(previewBody.data?.unavailableReason).toBe('dev_mode');
    expect(previewBody.data?.previewId).toBeNull();

    await request(app.getHttpServer())
      .post('/api/v1/settings/update-status/apply')
      .send({
        previewId: '00000000-0000-4000-8000-000000000000',
        confirm: true,
      })
      .expect(404);

    const optOutRes = await request(app.getHttpServer())
      .patch('/api/v1/settings/preferences')
      .send({ behavior: { checkForUpdates: false } })
      .expect(200);
    const optOutBody = optOutRes.body as IApiResponse<ISettingsSnapshot>;
    expect(optOutBody.data?.document.behavior.checkForUpdates).toBe(false);

    const disabledStatus = await request(app.getHttpServer())
      .get('/api/v1/settings/update-status')
      .expect(200);
    const disabledBody =
      disabledStatus.body as IApiResponse<IUpdateStatusResponse>;
    expect(disabledBody.data?.status).toBe('disabled');
    expect(disabledBody.data?.enabled).toBe(false);
    expect(disabledBody.data?.latestVersion).toBe('0.9.0-beta.1');

    await request(app.getHttpServer())
      .patch('/api/v1/settings/preferences')
      .send({ behavior: { checkForUpdates: true } })
      .expect(200);
  });
});
