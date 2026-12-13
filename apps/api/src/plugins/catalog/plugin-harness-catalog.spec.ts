import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import * as fsPromises from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { ValidationException } from '@/common/exceptions/app.exception';
import { toComparable, toPathPlatform } from '@/common/utils/path.util';
import {
  collectPluginDirectoryFiles,
  loadBundledHarnessCatalog,
  PLUGIN_INSTALL_MARKER_FILE,
  syncPreinstalledCatalogPlugins,
} from '@/plugins/catalog/plugin-harness-catalog';

jest.mock('node:fs/promises', () => {
  const actual =
    jest.requireActual<typeof import('node:fs/promises')>('node:fs/promises');
  return {
    ...actual,
    lstat: jest.fn(actual.lstat),
  };
});

describe('plugin-harness-catalog', () => {
  let root: string;
  const workspaceHarnessDir = resolve(__dirname, '../../../../plugins');

  beforeEach(() => {
    root = realpathSync.native(
      mkdtempSync(join(tmpdir(), 'pkgsteward-harness-cat-')),
    );
  });

  afterEach(() => {
    const actual =
      jest.requireActual<typeof import('node:fs/promises')>('node:fs/promises');
    (
      fsPromises.lstat as jest.MockedFunction<typeof fsPromises.lstat>
    ).mockImplementation(actual.lstat);
    rmSync(root, { recursive: true, force: true });
  });

  it('loads the real workspace apps/plugins harness with all 3 first-party plugins and zero errors', async () => {
    const loaded = await loadBundledHarnessCatalog(workspaceHarnessDir);
    expect(loaded.errors).toEqual([]);
    expect(loaded.packages.map((pkg) => pkg.id)).toEqual([
      'wallpaper-engine',
      'nordic-frost-theme',
      'python-ecosystem-kit',
    ]);

    const wallpaper = loaded.packages.find((p) => p.id === 'wallpaper-engine')!;
    expect(wallpaper.defaultPreinstalled).toBe(true);
    expect(wallpaper.manifest.entry).toEqual({
      kind: 'web-sandbox',
      file: 'index.html',
    });

    const pythonKit = loaded.packages.find(
      (p) => p.id === 'python-ecosystem-kit',
    )!;
    expect(pythonKit.defaultPreinstalled).toBe(false);
    expect(pythonKit.manifest.category).toBe('ecosystem');
    expect(pythonKit.manifest.ecosystems).toEqual(['python']);
    expect(pythonKit.manifest.contributes?.projectDetectors?.[0]).toMatchObject(
      {
        ecosystem: 'python',
      },
    );
    expect(
      pythonKit.manifest.contributes?.cleanupTargets?.length,
    ).toBeGreaterThanOrEqual(2);
    expect(pythonKit.manifest.contributes?.registries?.[0]).toMatchObject({
      id: 'pypi',
      defaultUrl: 'https://pypi.org',
    });
  });

  it('handles null or missing harness directories gracefully and reports invalid/symlink catalogs', async () => {
    expect(await loadBundledHarnessCatalog(null)).toEqual({
      harnessDir: null,
      packages: [],
      errors: [],
    });

    const missingDir = join(root, 'does-not-exist');
    expect(await loadBundledHarnessCatalog(missingDir)).toEqual({
      harnessDir: missingDir,
      packages: [],
      errors: [],
    });

    const emptyDir = join(root, 'empty-harness');
    mkdirSync(emptyDir, { recursive: true });
    const noCatalog = await loadBundledHarnessCatalog(emptyDir);
    expect(noCatalog.packages).toEqual([]);
    expect(noCatalog.errors).toEqual([]);

    const actual =
      jest.requireActual<typeof import('node:fs/promises')>('node:fs/promises');
    const lstatMock = fsPromises.lstat as jest.MockedFunction<
      typeof fsPromises.lstat
    >;
    const symlinkHarness = join(root, 'symlink-harness');
    mkdirSync(symlinkHarness, { recursive: true });
    lstatMock.mockImplementation(async (p, ...rest) => {
      if (String(p) === symlinkHarness) {
        return {
          isSymbolicLink: () => true,
          isDirectory: () => false,
          isFile: () => false,
        } as Awaited<ReturnType<typeof fsPromises.lstat>>;
      }
      return actual.lstat(p, ...rest);
    });
    const symResult = await loadBundledHarnessCatalog(symlinkHarness);
    expect(symResult.packages).toEqual([]);
    expect(symResult.errors[0]?.error).toMatch(/non-symlink directory/);
  });

  it('reports duplicate ids, escaping packageDir, mismatched ids, and missing entry files per catalog item', async () => {
    const badHarness = join(root, 'bad-harness');
    mkdirSync(join(badHarness, 'packages', 'good'), { recursive: true });
    mkdirSync(join(badHarness, 'packages', 'missing-entry'), {
      recursive: true,
    });
    writeFileSync(
      join(badHarness, 'packages', 'good', 'manifest.json'),
      JSON.stringify({
        id: 'wrong-id',
        name: 'Good',
        version: '1.0.0',
        apiVersion: 1,
        capabilities: ['dashboard-widget'],
      }),
      'utf8',
    );
    writeFileSync(
      join(badHarness, 'packages', 'missing-entry', 'manifest.json'),
      JSON.stringify({
        id: 'missing-entry',
        name: 'Missing Entry',
        version: '1.0.0',
        apiVersion: 1,
        entry: { kind: 'css-theme', file: 'missing.css' },
        capabilities: ['theme-preset'],
      }),
      'utf8',
    );
    writeFileSync(
      join(badHarness, 'catalog.json'),
      JSON.stringify({
        schemaVersion: 1,
        packages: [
          { id: 'good', packageDir: 'packages/good' },
          { id: 'good', packageDir: 'packages/good' },
          { id: 'escape-pkg', packageDir: '../outside' },
          { id: 'missing-entry', packageDir: 'packages/missing-entry' },
        ],
      }),
      'utf8',
    );

    const loaded = await loadBundledHarnessCatalog(badHarness);
    expect(loaded.packages).toEqual([]);
    expect(loaded.errors.map((e) => e.error)).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/mismatches manifest id/),
        expect.stringMatching(/Duplicate package id/),
        expect.stringMatching(/traversal/),
        expect.stringMatching(/missing entry file/),
      ]),
    );
  });

  it('collectPluginDirectoryFiles skips VCS/node_modules/install markers and blocks symlinks and excessive file counts', async () => {
    const pkgDir = join(root, 'local-plugin');
    mkdirSync(join(pkgDir, '.git'), { recursive: true });
    mkdirSync(join(pkgDir, 'node_modules', 'dep'), { recursive: true });
    mkdirSync(join(pkgDir, 'assets'), { recursive: true });
    writeFileSync(join(pkgDir, '.git', 'HEAD'), 'ref: refs/heads/main', 'utf8');
    writeFileSync(
      join(pkgDir, 'node_modules', 'dep', 'index.js'),
      'module.exports = 1;',
      'utf8',
    );
    writeFileSync(
      join(pkgDir, PLUGIN_INSTALL_MARKER_FILE),
      '{"preinstalled":true}',
      'utf8',
    );
    writeFileSync(join(pkgDir, 'manifest.json'), '{"id":"a"}', 'utf8');
    writeFileSync(join(pkgDir, 'assets', 'style.css'), 'body{}', 'utf8');

    const platform = toPathPlatform();
    const collected = await collectPluginDirectoryFiles(pkgDir, platform);
    expect(collected.files.map((f) => f.relativePath)).toEqual([
      'assets/style.css',
      'manifest.json',
    ]);

    await expect(
      collectPluginDirectoryFiles(pkgDir, platform, 1),
    ).rejects.toThrow(ValidationException);

    const actual =
      jest.requireActual<typeof import('node:fs/promises')>('node:fs/promises');
    const lstatMock = fsPromises.lstat as jest.MockedFunction<
      typeof fsPromises.lstat
    >;
    const cssPath = await actual.realpath(join(pkgDir, 'assets', 'style.css'));
    const cssCmp = toComparable(cssPath, platform);
    lstatMock.mockImplementation(async (p, ...rest) => {
      if (toComparable(String(p), platform) === cssCmp) {
        return {
          isSymbolicLink: () => true,
          isFile: () => false,
          isDirectory: () => false,
        } as Awaited<ReturnType<typeof fsPromises.lstat>>;
      }
      return actual.lstat(p, ...rest);
    });
    await expect(collectPluginDirectoryFiles(pkgDir, platform)).rejects.toThrow(
      ValidationException,
    );
  });

  it('syncPreinstalledCatalogPlugins provisions defaults, upgrades preserving assets, and respects removedPreinstalled and manual plugins', async () => {
    const harnessDir = join(root, 'harness');
    const wpDir = join(harnessDir, 'packages', 'wallpaper-engine');
    const optDir = join(harnessDir, 'packages', 'python-ecosystem-kit');
    mkdirSync(wpDir, { recursive: true });
    mkdirSync(optDir, { recursive: true });
    writeFileSync(join(wpDir, 'index.html'), '<html>v1.1.0</html>', 'utf8');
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
      join(optDir, 'manifest.json'),
      JSON.stringify({
        id: 'python-ecosystem-kit',
        name: 'Python Kit',
        version: '0.1.0',
        apiVersion: 1,
        author: 'PkgSteward',
        capabilities: ['package-ecosystem'],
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
          },
          {
            id: 'python-ecosystem-kit',
            packageDir: 'packages/python-ecosystem-kit',
            defaultPreinstalled: false,
          },
        ],
      }),
      'utf8',
    );

    // 1. Fresh install provisions only defaultPreinstalled package
    const pluginsDir1 = join(root, 'runtime-plugins-1');
    const res1 = await syncPreinstalledCatalogPlugins({
      harnessDir,
      pluginsDir: pluginsDir1,
      removedPreinstalled: [],
    });
    expect(res1).toEqual({
      installed: ['wallpaper-engine'],
      upgraded: [],
      catalogLoaded: true,
    });
    expect(
      existsSync(join(pluginsDir1, 'wallpaper-engine', 'index.html')),
    ).toBe(true);
    expect(existsSync(join(pluginsDir1, 'python-ecosystem-kit'))).toBe(false);

    // 2. Upgrades v1.0.0 preinstalled PkgSteward wallpaper while preserving assets/custom-wallpaper.png
    const pluginsDir2 = join(root, 'runtime-plugins-2');
    const existingWp = join(pluginsDir2, 'wallpaper-engine');
    mkdirSync(join(existingWp, 'assets'), { recursive: true });
    writeFileSync(
      join(existingWp, 'assets', 'custom-wallpaper.png'),
      'png-bytes',
      'utf8',
    );
    writeFileSync(
      join(existingWp, 'manifest.json'),
      JSON.stringify({
        id: 'wallpaper-engine',
        name: 'Wallpaper Engine',
        version: '1.0.0',
        apiVersion: 1,
        author: 'PkgSteward',
        entry: { kind: 'web-sandbox', file: 'index.html' },
        capabilities: ['live-wallpaper'],
      }),
      'utf8',
    );
    writeFileSync(
      join(existingWp, PLUGIN_INSTALL_MARKER_FILE),
      JSON.stringify({ preinstalled: true, sourceKind: 'preinstalled' }),
      'utf8',
    );

    const res2 = await syncPreinstalledCatalogPlugins({
      harnessDir,
      pluginsDir: pluginsDir2,
      removedPreinstalled: [],
    });
    expect(res2).toEqual({
      installed: [],
      upgraded: ['wallpaper-engine'],
      catalogLoaded: true,
    });
    expect(readFileSync(join(existingWp, 'index.html'), 'utf8')).toBe(
      '<html>v1.1.0</html>',
    );
    expect(
      readFileSync(join(existingWp, 'assets', 'custom-wallpaper.png'), 'utf8'),
    ).toBe('png-bytes');

    // 3. Respects removedPreinstalled list
    const pluginsDir3 = join(root, 'runtime-plugins-3');
    const res3 = await syncPreinstalledCatalogPlugins({
      harnessDir,
      pluginsDir: pluginsDir3,
      removedPreinstalled: ['wallpaper-engine'],
    });
    expect(res3).toEqual({
      installed: [],
      upgraded: [],
      catalogLoaded: true,
    });
    expect(existsSync(join(pluginsDir3, 'wallpaper-engine'))).toBe(false);

    // 4. Never overwrites a non-preinstalled plugin folder with matching id
    const pluginsDir4 = join(root, 'runtime-plugins-4');
    const manualWp = join(pluginsDir4, 'wallpaper-engine');
    mkdirSync(manualWp, { recursive: true });
    writeFileSync(join(manualWp, 'index.html'), '<html>custom</html>', 'utf8');
    writeFileSync(
      join(manualWp, 'manifest.json'),
      JSON.stringify({
        id: 'wallpaper-engine',
        name: 'Custom Fork',
        version: '1.0.0',
        apiVersion: 1,
        author: 'PkgSteward',
        capabilities: ['live-wallpaper'],
      }),
      'utf8',
    );
    writeFileSync(
      join(manualWp, PLUGIN_INSTALL_MARKER_FILE),
      JSON.stringify({ preinstalled: false, sourceKind: 'local-dir' }),
      'utf8',
    );
    const res4 = await syncPreinstalledCatalogPlugins({
      harnessDir,
      pluginsDir: pluginsDir4,
      removedPreinstalled: [],
    });
    expect(res4).toEqual({
      installed: [],
      upgraded: [],
      catalogLoaded: true,
    });
    expect(readFileSync(join(manualWp, 'index.html'), 'utf8')).toBe(
      '<html>custom</html>',
    );
  });
});
