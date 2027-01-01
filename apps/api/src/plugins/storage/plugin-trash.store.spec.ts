import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Logger } from '@nestjs/common';
import { ValidationException } from '@/common/exceptions/app.exception';
import { toPathPlatform } from '@/common/utils/path.util';
import {
  computeDirectoryFingerprint,
  computeFileSha256,
  PluginTrashStore,
} from '@/plugins/storage/plugin-trash.store';
import { resolveSafeWallpaperAssetsDir } from '@/plugins/storage/plugin-media';
import { DEFAULT_WALLPAPER_PLUGIN_ID } from '@/plugins/catalog/preinstalled-wallpaper';

describe('PluginTrashStore', () => {
  let root: string;
  let trashRoot: string;
  let pluginsDir: string;
  let store: PluginTrashStore;
  const platform = toPathPlatform();

  const makePluginFolder = (name: string, payload: string): string => {
    const dir = join(pluginsDir, `.backup-${name}`);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ id: name }));
    writeFileSync(join(dir, 'data.txt'), payload, 'utf8');
    return dir;
  };

  beforeEach(() => {
    root = realpathSync.native(
      mkdtempSync(join(tmpdir(), 'pkgsteward-plugin-trash-')),
    );
    trashRoot = join(root, 'data', 'trash', 'plugins');
    pluginsDir = join(root, 'data', 'plugins');
    mkdirSync(pluginsDir, { recursive: true });
    store = new PluginTrashStore({
      trashDir: trashRoot,
      platform,
      logger: new Logger('PluginTrashStoreTest'),
      maxEntries: 5,
      maxBytes: 1024,
    });
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('computes deterministic directory fingerprints and rejects missing/changed contents', async () => {
    const dir = makePluginFolder('alpha', 'hello');
    const fp1 = await computeDirectoryFingerprint(dir, platform, 1024);
    expect(fp1).not.toBeNull();
    expect(fp1?.hash).toMatch(/^[a-f0-9]{64}$/);

    const fp2 = await computeDirectoryFingerprint(dir, platform, 1024);
    expect(fp2?.hash).toBe(fp1?.hash);

    writeFileSync(join(dir, 'data.txt'), 'world', 'utf8');
    const fp3 = await computeDirectoryFingerprint(dir, platform, 1024);
    expect(fp3?.hash).not.toBe(fp1?.hash);

    expect(
      await computeDirectoryFingerprint(
        join(root, 'does-not-exist'),
        platform,
        1024,
      ),
    ).toBeNull();
    expect(await computeFileSha256(join(root, 'missing-file.png'))).toBeNull();
  });

  it('archives removed plugins, strips private fields in list(), and enforces maxEntries FIFO eviction', async () => {
    const createdIds: string[] = [];
    for (let i = 1; i <= 7; i += 1) {
      const src = makePluginFolder(`plug-${i}`, `p${i}`);
      const rec = await store.archiveDirectory({
        sourceDir: src,
        pluginsDir,
        folderName: `plug-${i}`,
        pluginId: `plug-${i}`,
        pluginName: `Plugin ${i}`,
        version: `1.0.${i}`,
        preinstalled: false,
        reason: 'uninstall',
        postDirHash: null,
        previousEntry: { enabled: true, source: 'local', config: {} },
        previousRemovedPreinstalled: [],
      });
      expect(rec).not.toBeNull();
      expect(existsSync(src)).toBe(false);
      createdIds.push(rec!.opId);
    }

    const items = await store.list();
    expect(items).toHaveLength(5);
    expect(items.map((item) => item.pluginId)).toEqual([
      'plug-7',
      'plug-6',
      'plug-5',
      'plug-4',
      'plug-3',
    ]);
    // Ensure internal hash/path fields are excluded from list output
    expect('trashDirHash' in items[0]).toBe(false);
    expect('pluginsDir' in items[0]).toBe(false);
    expect('folderName' in items[0]).toBe(false);
    // Evicted folders deleted from disk
    expect(existsSync(join(trashRoot, createdIds[0]))).toBe(false);
    expect(existsSync(join(trashRoot, createdIds[1]))).toBe(false);
  });

  it('enforces maxBytes FIFO eviction and skips archiving single items larger than maxBytes without deleting sourceDir', async () => {
    const big = makePluginFolder('oversized', 'x'.repeat(2048));
    const skipped = await store.archiveDirectory({
      sourceDir: big,
      pluginsDir,
      folderName: 'oversized',
      pluginId: 'oversized',
      pluginName: 'Oversized',
      version: '1.0.0',
      preinstalled: false,
      reason: 'uninstall',
      postDirHash: null,
      previousEntry: null,
      previousRemovedPreinstalled: [],
    });
    expect(skipped).toBeNull();
    expect(existsSync(big)).toBe(true);
    rmSync(big, { recursive: true, force: true });

    const a = makePluginFolder('a', 'a'.repeat(550));
    const b = makePluginFolder('b', 'b'.repeat(550));
    const recA = await store.archiveDirectory({
      sourceDir: a,
      pluginsDir,
      folderName: 'a',
      pluginId: 'a',
      pluginName: 'A',
      version: '1.0.0',
      preinstalled: false,
      reason: 'uninstall',
      postDirHash: null,
      previousEntry: null,
      previousRemovedPreinstalled: [],
    });
    const recB = await store.archiveDirectory({
      sourceDir: b,
      pluginsDir,
      folderName: 'b',
      pluginId: 'b',
      pluginName: 'B',
      version: '1.0.0',
      preinstalled: false,
      reason: 'uninstall',
      postDirHash: null,
      previousEntry: null,
      previousRemovedPreinstalled: [],
    });
    expect(recA).not.toBeNull();
    expect(recB).not.toBeNull();
    const list = await store.list();
    expect(list.map((x) => x.pluginId)).toEqual(['b']);
    expect(existsSync(join(trashRoot, recA!.opId))).toBe(false);
  });

  it('archives wallpaper media replacements and recovers cleanly from corrupt index.json', async () => {
    const rec = await store.archiveWallpaperMedia({
      pluginsDir,
      pluginId: 'wallpaper-engine',
      pluginName: 'Wallpaper Engine',
      version: '1.1.0',
      previousFiles: [
        { fileName: 'custom-wallpaper.png', bytes: Buffer.from('old-png') },
      ],
      postWallpaperFile: 'custom-wallpaper.jpg',
      postDirHash: 'a'.repeat(64),
      previousEntry: {
        enabled: true,
        source: 'builtin',
        config: { mode: 'image', mediaAsset: 'assets/custom-wallpaper.png' },
      },
      previousRemovedPreinstalled: [],
    });
    expect(rec).not.toBeNull();
    expect(
      readFileSync(
        join(store.getPayloadDir(rec!.opId), 'custom-wallpaper.png'),
        'utf8',
      ),
    ).toBe('old-png');

    await store.remove(rec!.opId);
    expect(await store.list()).toEqual([]);

    mkdirSync(trashRoot, { recursive: true });
    writeFileSync(join(trashRoot, 'index.json'), '{broken', 'utf8');
    expect(await store.list()).toEqual([]);
  });

  it('skips trash index records with a corrupt previousEntry payload', async () => {
    mkdirSync(trashRoot, { recursive: true });
    const badIndex = {
      schemaVersion: 1,
      entries: [
        {
          opId: '00000000-0000-4000-8000-000000000009',
          pluginId: 'bad-entry',
          pluginName: 'Bad Entry',
          version: '1.0.0',
          folderName: 'bad-entry',
          preinstalled: false,
          pluginsDir,
          reason: 'uninstall',
          createdAt: '2026-12-18T10:00:00.000Z',
          sizeBytes: 10,
          trashDirHash: 'a'.repeat(64),
          postDirHash: null,
          previousWallpaperFiles: [],
          postWallpaperFile: null,
          previousEntry: { enabled: 'yes', config: { nested: {} } },
          previousRemovedPreinstalled: [],
        },
      ],
    };
    writeFileSync(
      join(trashRoot, 'index.json'),
      JSON.stringify(badIndex),
      'utf8',
    );
    expect(await store.list()).toEqual([]);
  });

  it('rejects a symlinked or junctioned wallpaper-engine parent directory', async () => {
    const outsideDir = join(root, 'outside-wp');
    mkdirSync(join(outsideDir, 'assets'), { recursive: true });
    const linkPath = join(pluginsDir, DEFAULT_WALLPAPER_PLUGIN_ID);
    try {
      symlinkSync(
        outsideDir,
        linkPath,
        process.platform === 'win32' ? 'junction' : 'dir',
      );
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EPERM') return;
      throw error;
    }
    await expect(
      resolveSafeWallpaperAssetsDir(pluginsDir, platform, false),
    ).rejects.toThrow();
  });

  it('reads maxEntries and maxBytes dynamically from resolver functions', async () => {
    let maxEntries = 1;
    let maxBytes = 256;
    const liveStore = new PluginTrashStore({
      trashDir: trashRoot,
      platform,
      logger: new Logger('PluginTrashStoreLiveTest'),
      maxEntries: () => maxEntries,
      maxBytes: () => maxBytes,
    });

    expect(liveStore.getMaxBytes()).toBe(256);
    const p1 = makePluginFolder('live-1', '1234');
    const p2 = makePluginFolder('live-2', '5678');
    await liveStore.archiveDirectory({
      sourceDir: p1,
      pluginsDir,
      folderName: 'live-1',
      pluginId: 'live-1',
      pluginName: 'Live 1',
      version: '1.0.0',
      preinstalled: false,
      reason: 'uninstall',
      postDirHash: null,
      previousEntry: null,
      previousRemovedPreinstalled: [],
    });
    await liveStore.archiveDirectory({
      sourceDir: p2,
      pluginsDir,
      folderName: 'live-2',
      pluginId: 'live-2',
      pluginName: 'Live 2',
      version: '1.0.0',
      preinstalled: false,
      reason: 'uninstall',
      postDirHash: null,
      previousEntry: null,
      previousRemovedPreinstalled: [],
    });
    expect((await liveStore.list()).map((x) => x.pluginId)).toEqual(['live-2']);

    maxEntries = 2;
    maxBytes = 512;
    expect(liveStore.getMaxBytes()).toBe(512);
    const p3 = makePluginFolder('live-3', 'abcd');
    await liveStore.archiveDirectory({
      sourceDir: p3,
      pluginsDir,
      folderName: 'live-3',
      pluginId: 'live-3',
      pluginName: 'Live 3',
      version: '1.0.0',
      preinstalled: false,
      reason: 'uninstall',
      postDirHash: null,
      previousEntry: null,
      previousRemovedPreinstalled: [],
    });
    expect((await liveStore.list()).map((x) => x.pluginId)).toEqual([
      'live-3',
      'live-2',
    ]);
  });

  it('rejects archiveDirectory calls when sourceDir is outside pluginsDir or equals pluginsDir without modifying outside files', async () => {
    const outsideDir = join(root, 'outside', 'external-plugin');
    mkdirSync(outsideDir, { recursive: true });
    writeFileSync(join(outsideDir, 'keep.txt'), 'preserve', 'utf8');

    await expect(
      store.archiveDirectory({
        sourceDir: outsideDir,
        pluginsDir,
        folderName: 'external-plugin',
        pluginId: 'external-plugin',
        pluginName: 'External',
        version: '1.0.0',
        preinstalled: false,
        reason: 'uninstall',
        postDirHash: null,
        previousEntry: null,
        previousRemovedPreinstalled: [],
      }),
    ).rejects.toThrow(ValidationException);
    expect(existsSync(join(outsideDir, 'keep.txt'))).toBe(true);

    await expect(
      store.archiveDirectory({
        sourceDir: pluginsDir,
        pluginsDir,
        folderName: 'plugins',
        pluginId: 'plugins',
        pluginName: 'Plugins Root',
        version: '1.0.0',
        preinstalled: false,
        reason: 'uninstall',
        postDirHash: null,
        previousEntry: null,
        previousRemovedPreinstalled: [],
      }),
    ).rejects.toThrow(ValidationException);
  });
});
