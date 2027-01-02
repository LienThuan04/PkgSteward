import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import * as http from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  assertLoopbackApiUrl,
  callLoopbackApi,
  doctorPlugins,
  initPluginTemplate,
  installPlugin,
  listPlugins,
  loadHarnessCatalog,
  packPluginDirectory,
  setPluginEnabled,
  setupPlugins,
  uninstallPlugin,
} from '../lib/harness-ops.mjs';
import {
  compareSemver,
  normalizeStandardPluginManifest,
  sanitizeRelativeAssetRef,
  validateStrictManifest,
} from '../lib/manifest-validator.mjs';
import {
  extractTgzBuffer,
  packDirectoryToTgzBuffer,
  sanitizeArchiveEntryPath,
} from '../lib/tar-pack.mjs';

const testsDir = dirname(fileURLToPath(import.meta.url));
const harnessDir = dirname(testsDir);
const cliPath = join(harnessDir, 'cli', 'index.mjs');

function makeTempDir(prefix) {
  return mkdtempSync(join(tmpdir(), prefix));
}

test('bundled catalog, JSON schema, and all 2 first-party packages pass strict validation', () => {
  const schema = JSON.parse(
    readFileSync(join(harnessDir, 'schema', 'plugin-manifest.v1.schema.json'), 'utf8'),
  );
  assert.equal(schema.$schema, 'https://json-schema.org/draft/2020-12/schema');
  assert.ok(schema.properties.capabilities.items.enum.includes('package-ecosystem'));
  assert.ok(schema.properties.permissions.items.enum.includes('filesystem-read'));

  const catalog = loadHarnessCatalog(harnessDir);
  assert.equal(catalog.packages.length, 2);

  const byId = new Map(catalog.packages.map((p) => [p.id, p]));
  const wallpaper = byId.get('wallpaper-engine');
  assert.ok(wallpaper);
  assert.equal(wallpaper.defaultPreinstalled, true);
  assert.equal(wallpaper.manifest.entry.kind, 'web-sandbox');
  assert.equal(wallpaper.manifest.entry.file, 'index.html');
  assert.equal(wallpaper.manifest.settingsSchema.find((f) => f.key === 'blurPx')?.defaultValue, 0);

  const frost = byId.get('nordic-frost-theme');
  assert.ok(frost);
  assert.equal(frost.defaultPreinstalled, false);
  assert.equal(frost.manifest.category, 'appearance');
  assert.equal(frost.manifest.entry.kind, 'css-theme');
  assert.equal(frost.manifest.entry.file, 'theme.css');

  const doctor = doctorPlugins({ harnessDir, dataDir: null });
  assert.equal(doctor.ok, true);
});

test('manifest validator enforces security guards, numeric bounds, options, and formats', () => {
  const craftedProto = JSON.parse(
    '{"id":"py.ext","name":"Py Ext","version":"1.0.0","apiVersion":1,"capabilities":["package-ecosystem"],"__proto__":{"polluted":true}}',
  );
  assert.throws(() => validateStrictManifest(craftedProto), /Forbidden key "__proto__"/);

  assert.throws(
    () =>
      validateStrictManifest({
        id: 'bad-range',
        name: 'Bad Range',
        version: '1.0.0',
        apiVersion: 1,
        capabilities: ['project-analyzer'],
        settingsSchema: [
          { key: 'limit', label: 'Limit', type: 'number', defaultValue: 50, min: 0, max: 10 },
        ],
      }),
    /exceeds max/,
  );

  assert.throws(
    () =>
      validateStrictManifest({
        id: 'bad-url',
        name: 'Bad URL',
        version: '1.0.0',
        apiVersion: 1,
        capabilities: ['package-ecosystem'],
        settingsSchema: [
          { key: 'index', label: 'Index', type: 'string', defaultValue: 'http://insecure.example.com', format: 'https-url' },
        ],
      }),
    /https:\/\//,
  );

  assert.throws(() => sanitizeRelativeAssetRef('../secret.txt'), /traversal/);
  assert.throws(() => sanitizeArchiveEntryPath('C:\\Windows\\win.ini'), /Unsafe/);
  assert.throws(() => sanitizeArchiveEntryPath('sub/CON.txt'), /Forbidden path segment/);
  assert.throws(
    () =>
      validateStrictManifest({
        id: 'bad-option-url',
        name: 'Bad Option URL',
        version: '1.0.0',
        apiVersion: 1,
        capabilities: ['package-ecosystem'],
        settingsSchema: [
          {
            key: 'index',
            label: 'Index',
            type: 'string',
            format: 'https-url',
            options: [{ value: 'http://insecure.example.com', label: 'Insecure' }],
          },
        ],
      }),
    /https:\/\//,
  );
  assert.throws(
    () =>
      validateStrictManifest({
        id: 'bad-creds-home',
        name: 'Bad Creds',
        version: '1.0.0',
        apiVersion: 1,
        homepage: 'https://token:secret@example.com',
        capabilities: ['dashboard-widget'],
      }),
    /embedded credentials/,
  );
  assert.equal(compareSemver('1.0.0', '1.1.0'), -1);
  assert.equal(compareSemver('1.1.0', '1.1.0'), 0);

  const normalized = normalizeStandardPluginManifest('package.json', {
    name: '@pkg/python-bridge',
    version: '0.2.0',
    pkgsteward: {
      category: 'ecosystem',
      ecosystems: ['python'],
      capabilities: ['package-ecosystem', 'command-runner'],
      permissions: ['process-spawn', 'network-registry'],
    },
  });
  assert.equal(normalized.id, 'pkg.python-bridge');
  assert.deepEqual(normalized.ecosystems, ['python']);
  assert.deepEqual(normalized.permissions, ['process-spawn', 'network-registry']);

  const strictWithWidgets = validateStrictManifest({
    id: 'widget-kit',
    name: 'Widget Kit',
    version: '1.0.0',
    apiVersion: 1,
    capabilities: ['dashboard-widget', 'project-analyzer'],
    permissions: ['filesystem-read'],
    contributes: {
      projectDetectors: [
        { ecosystem: 'python', label: 'Python', manifestFiles: ['pyproject.toml'], envDirs: ['.venv'] },
      ],
      dashboardWidgets: [
        {
          id: 'py-summary',
          title: 'Python Projects',
          metric: 'detected_ecosystem_projects',
          ecosystem: 'python',
          href: '/cleanup',
          ctaLabel: 'Open cleanup',
        },
      ],
    },
  });
  assert.equal(strictWithWidgets.contributes.dashboardWidgets[0].metric, 'detected_ecosystem_projects');

  assert.throws(
    () =>
      validateStrictManifest({
        id: 'bad-cleanup-dotgit',
        name: 'Bad Cleanup',
        version: '1.0.0',
        apiVersion: 1,
        capabilities: ['cleanup-rule'],
        permissions: ['cleanup-targets'],
        contributes: {
          cleanupTargets: [{ id: 'g', label: 'Git', folderNames: ['.git'], category: 'cache' }],
        },
      }),
    /protected|unsafe|folderNames/i,
  );
  assert.throws(
    () =>
      validateStrictManifest({
        id: 'bad-widget-href',
        name: 'Bad Widget',
        version: '1.0.0',
        apiVersion: 1,
        capabilities: ['dashboard-widget'],
        contributes: {
          dashboardWidgets: [{ id: 'w1', title: 'Bad', metric: 'active_plugins', href: '//evil.test' }],
        },
      }),
    /href/i,
  );
});

test('tar-pack packs and extracts plugin packages cleanly and rejects symlinks', async () => {
  const root = makeTempDir('pkgsteward-pack-');
  try {
    const src = join(root, 'sample');
    initPluginTemplate({
      targetDir: src,
      template: 'ecosystem',
      id: 'rust-ecosystem-kit',
      name: 'Rust Ecosystem Kit',
    });

    const packed = packDirectoryToTgzBuffer(src);
    const extracted = extractTgzBuffer(packed.buffer);
    assert.ok(extracted.some((f) => f.relativePath === 'manifest.json'));
    assert.ok(extracted.some((f) => f.relativePath === 'ecosystem.json'));

    const tgzOut = join(root, 'out', 'rust-kit.tgz');
    const packSummary = packPluginDirectory({ sourceDir: src, outFile: tgzOut });
    assert.equal(packSummary.pluginId, 'rust-ecosystem-kit');
    assert.ok(existsSync(tgzOut));

    const archiveDataDir = join(root, 'archive-data');
    const tgzInstalled = await installPlugin({
      target: tgzOut,
      harnessDir,
      dataDir: archiveDataDir,
    });
    assert.equal(tgzInstalled.sourceKind, 'file');
    assert.equal(tgzInstalled.pluginId, 'rust-ecosystem-kit');
    assert.ok(existsSync(join(archiveDataDir, 'plugins', 'rust-ecosystem-kit', 'ecosystem.json')));

    // Symlink guard test (best-effort if platform permits symlinks without admin)
    const linkDir = join(root, 'with-link');
    mkdirSync(linkDir, { recursive: true });
    writeFileSync(join(linkDir, 'manifest.json'), '{"id":"a","name":"A","version":"1.0.0","apiVersion":1,"capabilities":["cleanup-rule"]}\n');
    let symlinkCreated = false;
    try {
      symlinkSync(join(src, 'README.md'), join(linkDir, 'evil-link.md'));
      symlinkCreated = true;
    } catch {
      symlinkCreated = false;
    }
    if (symlinkCreated) {
      assert.throws(() => packDirectoryToTgzBuffer(linkDir), /symbolic link/i);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('assertLoopbackApiUrl rejects embedded credentials or missing ports and callLoopbackApi bounds response size', async () => {
  assert.throws(
    () => assertLoopbackApiUrl('http://user:pass@127.0.0.1:24681/api/v1'),
    /credentials/i,
  );
  assert.throws(
    () => assertLoopbackApiUrl('http://127.0.0.1/api/v1'),
    /explicit port/i,
  );

  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(Buffer.alloc(6 * 1024 * 1024, 97));
  });
  await new Promise((resolvePromise) => server.listen(0, '127.0.0.1', resolvePromise));
  const { port } = server.address();
  try {
    await assert.rejects(
      callLoopbackApi(`http://127.0.0.1:${port}/api/v1`, 'GET', '/oversized'),
      /exceeded maximum response size/i,
    );
  } finally {
    await new Promise((resolvePromise) => server.close(resolvePromise));
  }
});

test('setup, catalog install, local-dir install, tgz install, toggle, uninstall, and restore work end-to-end offline with audit logs', async () => {
  const root = makeTempDir('pkgsteward-ops-');
  try {
    const dataDir = join(root, 'data');

    // 1. Setup installs defaultPreinstalled wallpaper-engine (and does not force-install optional plugins)
    const setup1 = await setupPlugins({ harnessDir, dataDir });
    assert.deepEqual(setup1.installed, ['wallpaper-engine']);
    assert.ok(existsSync(join(dataDir, 'plugins', 'wallpaper-engine', 'index.html')));

    // Simulate user custom wallpaper asset + older preinstalled v1.0.0 manifest -> setup upgrades and preserves assets
    const assetsDir = join(dataDir, 'plugins', 'wallpaper-engine', 'assets');
    mkdirSync(assetsDir, { recursive: true });
    writeFileSync(join(assetsDir, 'custom-wallpaper.png'), Buffer.from('png-stub'));
    const oldManifestPath = join(dataDir, 'plugins', 'wallpaper-engine', 'manifest.json');
    const oldManifest = JSON.parse(readFileSync(oldManifestPath, 'utf8'));
    oldManifest.version = '1.0.0';
    writeFileSync(oldManifestPath, JSON.stringify(oldManifest, null, 2));

    const setupUpgrade = await setupPlugins({ harnessDir, dataDir });
    assert.deepEqual(setupUpgrade.upgraded, ['wallpaper-engine']);
    assert.equal(readFileSync(join(assetsDir, 'custom-wallpaper.png'), 'utf8'), 'png-stub');

    // 2. Install nordic-frost-theme from catalog
    const themeInstall = await installPlugin({
      target: 'nordic-frost-theme',
      harnessDir,
      dataDir,
    });
    assert.equal(themeInstall.pluginId, 'nordic-frost-theme');
    assert.equal(themeInstall.sourceKind, 'catalog');

    // Disable & enable
    await setPluginEnabled({ pluginId: 'nordic-frost-theme', enabled: false, harnessDir, dataDir });
    let listed = await listPlugins({ harnessDir, dataDir });
    assert.equal(listed.discovered.find((p) => p.id === 'nordic-frost-theme')?.enabled, false);

    await setPluginEnabled({ pluginId: 'nordic-frost-theme', enabled: true, harnessDir, dataDir });
    listed = await listPlugins({ harnessDir, dataDir });
    assert.equal(listed.discovered.find((p) => p.id === 'nordic-frost-theme')?.enabled, true);

    // 3. Local-dir plugin with high-risk permission requires ackHighRisk
    const customDir = join(root, 'custom-eco-worker');
    mkdirSync(customDir, { recursive: true });
    writeFileSync(
      join(customDir, 'manifest.json'),
      JSON.stringify({
        id: 'sample-eco-runner',
        name: 'Sample Ecosystem Runner',
        version: '0.1.0',
        apiVersion: 1,
        category: 'ecosystem',
        ecosystems: ['custom'],
        capabilities: ['package-ecosystem', 'command-runner'],
        permissions: ['process-spawn', 'network-registry'],
        entry: { kind: 'isolated-worker', file: 'worker.mjs' },
      }),
    );
    writeFileSync(join(customDir, 'worker.mjs'), 'export default {};\n');

    await assert.rejects(
      () => installPlugin({ target: customDir, harnessDir, dataDir }),
      /PLUGIN_HOST_CAPABILITY/,
    );

    const previewOnly = await installPlugin({
      target: customDir,
      harnessDir,
      dataDir,
      dryRun: true,
    });
    assert.equal(previewOnly.dryRun, true);
    assert.equal(previewOnly.risk.level, 'high');

    const localInstall = await installPlugin({
      target: customDir,
      harnessDir,
      dataDir,
      ackHighRisk: ['PLUGIN_HOST_CAPABILITY'],
    });
    assert.equal(localInstall.pluginId, 'sample-eco-runner');

    // 4. Uninstall all plugins leaves zero plugins installed without affecting settings validity; setup respects removedPreinstalled
    await uninstallPlugin({ pluginId: 'sample-eco-runner', dataDir });
    await uninstallPlugin({ pluginId: 'nordic-frost-theme', dataDir });
    await uninstallPlugin({ pluginId: 'wallpaper-engine', dataDir });

    listed = await listPlugins({ harnessDir, dataDir });
    assert.equal(listed.discovered.length, 0);

    const setupSkipped = await setupPlugins({ harnessDir, dataDir });
    assert.deepEqual(setupSkipped.skippedRemoved, ['wallpaper-engine']);
    assert.deepEqual(setupSkipped.installed, []);

    const setupRestored = await setupPlugins({ harnessDir, dataDir, restoreAll: true });
    assert.deepEqual(setupRestored.installed, ['wallpaper-engine']);

    // Verify audit log recorded intent and result lines
    const auditLines = readFileSync(join(dataDir, 'logs', 'dangerous-operations.jsonl'), 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    assert.ok(auditLines.some((r) => r.operation === 'plugins.install' && r.result === 'completed'));
    assert.ok(auditLines.some((r) => r.operation === 'plugins.uninstall' && r.result === 'completed'));

    // 5. CLI smoke execution (--json)
    const stdout = execFileSync(
      process.execPath,
      [cliPath, 'doctor', '--data-dir', dataDir, '--json'],
      { encoding: 'utf8' },
    );
    const cliDoctor = JSON.parse(stdout);
    assert.equal(cliDoctor.ok, true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('installPlugin and uninstallPlugin delegate to loopback API when --api-url is provided and reject non-loopback hosts', async () => {
  const root = makeTempDir('pkgsteward-api-cli-');
  const calls = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const bodyText = Buffer.concat(chunks).toString('utf8');
      calls.push({ method: req.method, url: req.url, body: bodyText ? JSON.parse(bodyText) : null });
      res.setHeader('Content-Type', 'application/json');
      if (req.url === '/api/v1/settings') {
        res.end(
          JSON.stringify({
            statusCode: 200,
            message: 'ok',
            data: {
              document: {
                plugins: {
                  entries: {
                    'nordic-frost-theme': {
                      enabled: true,
                      source: 'catalog',
                      config: { accentPreset: 'arctic', contrastBoost: true },
                    },
                  },
                },
              },
              plugins: {
                discovered: [
                  {
                    id: 'nordic-frost-theme',
                    preinstalled: false,
                    config: { accentPreset: 'default', contrastBoost: false },
                  },
                ],
              },
            },
          }),
        );
        return;
      }
      if (req.url === '/api/v1/settings/plugins/install/preview') {
        res.end(JSON.stringify({ statusCode: 200, message: 'ok', data: { previewId: '11111111-1111-4111-8111-111111111111', pluginId: 'nordic-frost-theme', risk: { level: 'low', reasons: [] } } }));
        return;
      }
      res.end(JSON.stringify({ statusCode: 200, message: 'ok', data: { ok: true } }));
    });
  });

  await new Promise((resolvePromise) => server.listen(0, '127.0.0.1', resolvePromise));
  const address = server.address();
  const apiUrl = `http://127.0.0.1:${address.port}/api/v1`;

  try {
    await assert.rejects(
      () => listPlugins({ harnessDir, dataDir: root, apiUrl: 'https://example.com/api/v1' }),
      /loopback/i,
    );

    const installed = await installPlugin({
      target: 'nordic-frost-theme',
      harnessDir,
      dataDir: root,
      apiUrl,
    });
    assert.equal(installed.mode, 'api');
    assert.equal(installed.pluginId, 'nordic-frost-theme');
    assert.equal(calls.length, 2);
    assert.deepEqual(calls[0].body, { catalogId: 'nordic-frost-theme' });
    assert.equal(calls[1].body.confirm, true);

    await setPluginEnabled({
      pluginId: 'nordic-frost-theme',
      enabled: false,
      harnessDir,
      dataDir: root,
      apiUrl,
    });
    assert.equal(calls.length, 4);
    assert.deepEqual(calls[3].body, {
      plugins: {
        entries: {
          'nordic-frost-theme': {
            enabled: false,
            source: 'catalog',
            config: { accentPreset: 'arctic', contrastBoost: true },
          },
        },
      },
    });
  } finally {
    await new Promise((resolvePromise) => server.close(resolvePromise));
    rmSync(root, { recursive: true, force: true });
  }
});

test('plugin CLI renders branded Style C output when PKGSTEWARD_CONSOLE_UI=branded and preserves pure --json', async () => {
  const root = makeTempDir('pkgsteward-cli-ui-');
  const dataDir = join(root, 'data');
  try {
    await setupPlugins({ harnessDir, dataDir });

    const brandedEnv = {
      ...process.env,
      PKGSTEWARD_CONSOLE_UI: 'branded',
      WT_SESSION: '1',
      COLUMNS: '100',
    };

    for (const [cmd, expectedText] of [
      [['help'], 'Plugin Harness CLI'],
      [['catalog'], 'nordic-frost-theme'],
      [['list', '--data-dir', dataDir], 'wallpaper-engine'],
      [['doctor', '--data-dir', dataDir], 'Plugin Doctor'],
      [['setup', '--data-dir', dataDir], 'Plugins Setup'],
    ]) {
      const res = spawnSync(process.execPath, [cliPath, ...cmd], {
        env: brandedEnv,
        encoding: 'utf8',
        timeout: 5000,
      });
      assert.equal(res.error, undefined, cmd.join(' '));
      assert.equal(res.status, 0, `${cmd.join(' ')}: ${res.stderr}`);
      assert.ok(res.stdout.includes('PLUGINS'), cmd.join(' '));
      assert.ok(res.stdout.includes(expectedText), `${cmd.join(' ')} missing "${expectedText}"`);
    }

    // Dry-run install on local directory with process-spawn risk shows explicit risk codes and preview card.
    const riskDir = join(root, 'risky-plugin');
    mkdirSync(riskDir, { recursive: true });
    writeFileSync(
      join(riskDir, 'manifest.json'),
      JSON.stringify({
        id: 'risk-demo',
        name: 'Risk Demo',
        version: '0.1.0',
        apiVersion: 1,
        capabilities: ['command-runner'],
        permissions: ['process-spawn'],
      }),
    );
    const dryRunRes = spawnSync(process.execPath, [cliPath, 'install', riskDir, '--dry-run', '--data-dir', dataDir], {
      env: brandedEnv,
      encoding: 'utf8',
      timeout: 5000,
    });
    assert.equal(dryRunRes.status, 0, dryRunRes.stderr);
    assert.ok(dryRunRes.stdout.includes('Plugin Install Preview'));
    assert.ok(dryRunRes.stdout.includes('PLUGIN_HOST_CAPABILITY'));

    for (const cmd of [
      ['catalog', '--json'],
      ['list', '--data-dir', dataDir, '--json'],
      ['doctor', '--data-dir', dataDir, '--json'],
    ]) {
      const res = spawnSync(process.execPath, [cliPath, ...cmd], {
        env: brandedEnv,
        encoding: 'utf8',
        timeout: 5000,
      });
      assert.equal(res.error, undefined, cmd.join(' '));
      assert.equal(res.status, 0, `${cmd.join(' ')}: ${res.stderr}`);
      assert.doesNotMatch(res.stdout, /\x1b\[/, '--json output must contain zero ANSI codes');
      const parsed = JSON.parse(res.stdout);
      assert.equal(typeof parsed, 'object');
      assert.notEqual(parsed, null);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('public production plugin CLI hides internal API ports, routes, and monorepo paths while sharing SSOT limits', async () => {
  const root = makeTempDir('pkgsteward-cli-prod-hide-');
  const dataDir = join(root, 'data');
  try {
    const prodPlainEnv = {
      ...process.env,
      PKGSTEWARD_CLI_NAME: 'pstw',
      PKGSTEWARD_CONSOLE_UI: 'plain',
      NODE_ENV: 'production',
    };
    delete prodPlainEnv.PKGSTEWARD_VERBOSE;

    const helpPlain = spawnSync(process.execPath, [cliPath, '--help'], {
      env: prodPlainEnv,
      encoding: 'utf8',
      timeout: 5000,
    });
    assert.equal(helpPlain.status, 0, helpPlain.stderr);
    assert.doesNotMatch(helpPlain.stdout, /24681/);
    assert.doesNotMatch(helpPlain.stdout, /\/api\/v1/);
    assert.doesNotMatch(helpPlain.stdout, /apps\/plugins/);
    assert.doesNotMatch(helpPlain.stdout, /--api-url/);

    const remoteFail = spawnSync(
      process.execPath,
      [cliPath, 'install', 'https://example.com/plugin.tgz', '--data-dir', dataDir],
      {
        env: prodPlainEnv,
        encoding: 'utf8',
        timeout: 5000,
      },
    );
    assert.equal(remoteFail.status, 1);
    assert.doesNotMatch(remoteFail.stderr, /24681/);
    assert.doesNotMatch(remoteFail.stderr, /\/api\/v1/);
    assert.doesNotMatch(remoteFail.stderr, /--api-url/);
    assert.match(remoteFail.stderr, /Settings -> Plugins/);

    const devHelp = spawnSync(process.execPath, [cliPath, '--help'], {
      env: { ...process.env, PKGSTEWARD_CLI_NAME: 'pnpm', PKGSTEWARD_CONSOLE_UI: 'plain' },
      encoding: 'utf8',
      timeout: 5000,
    });
    assert.equal(devHelp.status, 0);
    assert.match(devHelp.stdout, /--api-url/);

    const defaults = JSON.parse(
      readFileSync(join(dirname(harnessDir), 'api', 'src', 'config', 'pkgsteward.defaults.json'), 'utf8'),
    );
    const dataDirMod = await import('../lib/data-dir.mjs');
    const validatorMod = await import('../lib/manifest-validator.mjs');
    const tarPackMod = await import('../lib/tar-pack.mjs');

    assert.equal(dataDirMod.CATALOG_FILE_NAME, defaults.pluginsHarness.catalogFileName);
    assert.equal(dataDirMod.SCHEMA_RELATIVE_PATH, defaults.pluginsHarness.schemaRelativePath);
    assert.equal(dataDirMod.PLUGINS_HARNESS_ENV_KEY, defaults.pluginsHarness.envKey);
    assert.equal(dataDirMod.INSTALL_MARKER_FILE_NAME, defaults.pluginsHarness.installMarkerFileName);
    assert.equal(dataDirMod.SETTINGS_SCHEMA_VERSION, defaults.settingsLimits.schemaVersion);
    assert.equal(validatorMod.PLUGIN_API_VERSION, defaults.pluginsHarness.pluginApiVersion);
    assert.equal(validatorMod.MAX_PLUGIN_MANIFEST_BYTES, defaults.pluginsHarness.maxManifestBytes);
    assert.equal(validatorMod.MAX_SCHEMA_FIELDS, defaults.pluginsHarness.maxSchemaFields);
    assert.equal(tarPackMod.MAX_PLUGIN_ARCHIVE_BYTES, defaults.pluginsHarness.maxArchiveCompressedBytes);
    assert.equal(tarPackMod.MAX_PLUGIN_UNCOMPRESSED_BYTES, defaults.pluginsHarness.maxArchiveExtractedBytes);
    assert.equal(tarPackMod.MAX_PLUGIN_FILES, defaults.pluginsHarness.maxArchiveEntries);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
