import assert from 'node:assert/strict';
import {
  cpSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  checkNodeEngineCompat,
  detectPackageManagers,
  measureDirectoryBytesSafe,
  runCompletionCommand,
  runConfigCommand,
  runDiskCommand,
  runDoctorCommand,
  runInspectCommand,
  runScanCommand,
  runUpdateCommand,
  suggestClosestToken,
} from './cli-commands.mjs';
import { detectTerminalCapabilities, stripFormatting, visibleWidth } from './console-ui.mjs';

const scriptsDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(scriptsDir, '..', '..');

function makeTempDir(t, prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function makeCaptureStream({ isTTY = false, columns = 92 } = {}) {
  let text = '';
  return {
    stream: {
      isTTY,
      columns,
      write(chunk) {
        text += String(chunk);
        return true;
      },
    },
    read: () => text,
  };
}

function makeSyntheticLayout(t, { withBuilds = true } = {}) {
  const root = makeTempDir(t, 'pkgsteward-cmd-layout-');
  mkdirSync(join(root, 'apps', 'api', 'dist'), { recursive: true });
  mkdirSync(join(root, 'apps', 'web', '.next'), { recursive: true });
  mkdirSync(join(root, 'apps', 'plugins', 'lib'), { recursive: true });
  mkdirSync(join(root, 'apps', 'plugins', 'packages', 'wallpaper-engine'), { recursive: true });
  mkdirSync(join(root, 'apps', 'plugins', 'schema'), { recursive: true });
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({
      name: 'pkgsteward',
      version: '0.6.0-beta.2',
      repository: { type: 'git', url: 'git+https://github.com/LienThuan04/PkgSteward.git' },
    }),
  );
  if (withBuilds) {
    writeFileSync(join(root, 'apps', 'api', 'dist', 'main.js'), '// built api');
    writeFileSync(join(root, 'apps', 'web', '.next', 'BUILD_ID'), 'build-1');
  }
  cpSync(join(repoRoot, 'apps', 'plugins', 'catalog.json'), join(root, 'apps', 'plugins', 'catalog.json'));
  cpSync(
    join(repoRoot, 'apps', 'plugins', 'schema', 'plugin-manifest.v1.schema.json'),
    join(root, 'apps', 'plugins', 'schema', 'plugin-manifest.v1.schema.json'),
  );
  cpSync(
    join(repoRoot, 'apps', 'plugins', 'packages', 'wallpaper-engine'),
    join(root, 'apps', 'plugins', 'packages', 'wallpaper-engine'),
    { recursive: true },
  );
  for (const mod of ['data-dir.mjs', 'harness-ops.mjs', 'manifest-validator.mjs', 'tar-pack.mjs']) {
    cpSync(join(repoRoot, 'apps', 'plugins', 'lib', mod), join(root, 'apps', 'plugins', 'lib', mod));
  }
  return {
    kind: 'monorepo',
    pkgRoot: root,
    apiDir: join(root, 'apps', 'api'),
    apiMain: join(root, 'apps', 'api', 'dist', 'main.js'),
    webDir: join(root, 'apps', 'web'),
    webBuildId: join(root, 'apps', 'web', '.next', 'BUILD_ID'),
    pluginsDir: join(root, 'apps', 'plugins'),
    pluginsCli: join(root, 'apps', 'plugins', 'cli', 'index.mjs'),
  };
}

test('suggestClosestToken, checkNodeEngineCompat, and detectPackageManagers behave cleanly', () => {
  assert.equal(suggestClosestToken('doctr', ['doctor', 'inspect', 'scan', 'disk']), 'doctor');
  assert.equal(suggestClosestToken('scna', ['doctor', 'inspect', 'scan', 'disk']), 'scan');
  assert.equal(suggestClosestToken('xyz123', ['doctor', 'inspect', 'scan', 'disk']), null);

  assert.equal(checkNodeEngineCompat('24.1.0', '>=22.12').status, 'compatible');
  assert.equal(checkNodeEngineCompat('20.11.0', '>=22.12').status, 'incompatible');
  assert.equal(checkNodeEngineCompat('22.12.0-rc.1', '>=22.12').status, 'incompatible');
  assert.equal(checkNodeEngineCompat('24.0.0-rc.1', '>=22.12').status, 'compatible');
  assert.equal(checkNodeEngineCompat('24.1.0', 'v24').status, 'compatible');
  assert.equal(checkNodeEngineCompat('22.12.0', '^22.12.0 || ^24.0.0').status, 'compatible');
  assert.equal(checkNodeEngineCompat('23.0.0', '^22.12.0 || ^24.0.0').status, 'incompatible');
  const rcFloor = checkNodeEngineCompat('24.0.0-rc.1', '>=24.0.0');
  assert.equal(rcFloor.status, 'incompatible');
  assert.match(rcFloor.reason, /24\.0\.0-rc\.1/);
  assert.equal(checkNodeEngineCompat('24.0.0-rc.1', '>=24.0.0-rc.0').status, 'compatible');
  assert.equal(checkNodeEngineCompat('24.1.0-rc.1', '>=24.0.0').status, 'compatible');
  assert.equal(checkNodeEngineCompat('24.1.0-rc.1', '^24.0.0').status, 'compatible');
  assert.equal(checkNodeEngineCompat('24.0.1-rc.1', '~24.0.0').status, 'compatible');
  assert.equal(checkNodeEngineCompat('23.0.0-rc.1', '>=24.0.0').status, 'incompatible');
  assert.equal(checkNodeEngineCompat('24.0.0-rc.1', '>=24.0.0-rc.2').status, 'incompatible');
  assert.equal(checkNodeEngineCompat('24.1.0', 'lts/*').status, 'unknown');

  const spawnCalls = [];
  const fakeDetected = detectPackageManagers({
    platform: 'linux',
    env: { PATH: '/usr/local/bin' },
    spawnImpl: (cmd, args, opts) => {
      spawnCalls.push({ cmd, args, opts });
      return { error: null, status: 0, stdout: '10.9.0\n' };
    },
  });
  assert.equal(fakeDetected.length, 3);
  for (const call of spawnCalls) {
    assert.equal(call.opts.cwd, tmpdir());
    assert.equal(call.opts.env.COREPACK_ENABLE_NETWORK, '0');
    assert.equal(call.opts.env.COREPACK_ENABLE_DOWNLOAD_PROMPT, '0');
    assert.equal(call.opts.env.COREPACK_ENABLE_AUTO_PIN, '0');
  }

  const managers = detectPackageManagers();
  assert.ok(Array.isArray(managers));
  for (const m of managers) {
    assert.ok(['npm', 'pnpm', 'yarn'].includes(m.name));
    assert.ok(typeof m.version === 'string' && m.version.length > 0);
  }
});

test('runDoctorCommand validates healthy, corrupt settings, missing build, --check-update, and exit codes', async (t) => {
  const layout = makeSyntheticLayout(t, { withBuilds: true });
  const dataDir = makeTempDir(t, 'pkgsteward-doc-data-');
  writeFileSync(join(dataDir, 'settings.json'), JSON.stringify({ schemaVersion: 1, runtime: { scanRootPaths: '*' } }));

  const out1 = makeCaptureStream({ isTTY: true, columns: 92 });
  const err1 = makeCaptureStream();
  const brandedCaps = detectTerminalCapabilities({ stream: out1.stream, env: { WT_SESSION: '1' }, platform: 'win32' });

  const codeOk = await runDoctorCommand({
    restArgs: ['--data-dir', dataDir, '--check-update', '--json'],
    layout,
    version: '0.6.0-beta.2',
    cliName: 'pstw',
    caps: detectTerminalCapabilities({ stream: { isTTY: false }, env: {} }),
    env: { ...process.env, PNPM_HOME: dataDir },
    stdout: out1.stream,
    stderr: err1.stream,
    deps: {
      nodeVersion: '24.1.0',
      detectManagers: () => [{ name: 'npm', version: '10.9.0' }, { name: 'pnpm', version: '11.0.0' }],
      doctorPlugins: () => ({ ok: true, checks: [{ scope: 'catalog', status: 'ok', message: 'ok' }] }),
      probePort: async () => ({ available: true }),
      checkForUpdates: async () => ({
        status: 'update-available',
        currentVersion: '0.6.0-beta.2',
        latestVersion: '0.6.0-beta.3',
        updateAvailable: true,
        upgradeCommand: 'npx pkgsteward@beta',
      }),
    },
  });
  assert.equal(codeOk, 0, err1.read());
  const docJson = JSON.parse(out1.read());
  assert.equal(docJson.ok, true);
  assert.equal(docJson.layout, undefined);
  assert.equal(docJson.update.latestVersion, '0.6.0-beta.3');
  assert.ok(docJson.checks.some((c) => c.id === 'data-dir' && c.status === 'ok'));
  assert.ok(docJson.checks.some((c) => c.id === 'pnpm-home' && c.status === 'ok'));
  assert.ok(docJson.checks.some((c) => c.id === 'ports' && c.message.includes('Default port 24680 free')));
  assert.ok(docJson.checks.some((c) => c.id === 'runtime' && c.message === 'Local runtime ready'));
  assert.doesNotMatch(out1.read(), /24681|Built monorepo|Packaged/);

  // Branded mode with busy port warning
  const outBranded = makeCaptureStream({ isTTY: true, columns: 92 });
  const codeWarn = await runDoctorCommand({
    restArgs: ['--data-dir', dataDir],
    layout,
    version: '0.6.0-beta.2',
    cliName: 'pstw',
    caps: brandedCaps,
    env: {},
    stdout: outBranded.stream,
    stderr: err1.stream,
    deps: {
      nodeVersion: '24.1.0',
      detectManagers: () => [{ name: 'npm', version: '10.9.0' }],
      doctorPlugins: () => ({ ok: true, checks: [] }),
      probePort: async (port) => ({ available: port !== 24680 }),
    },
  });
  assert.equal(codeWarn, 0);
  const brandedDoctorOut = stripFormatting(outBranded.read());
  assert.match(brandedDoctorOut, /Port 24680 in use/);
  assert.doesNotMatch(brandedDoctorOut, /24681|Built monorepo|Packaged/);

  // Busy internal port omits raw 24681 number from doctor output
  const outInternalBusy = makeCaptureStream();
  assert.equal(
    await runDoctorCommand({
      restArgs: ['--data-dir', dataDir, '--plain'],
      layout,
      version: '0.6.0-beta.2',
      cliName: 'pstw',
      caps: detectTerminalCapabilities({ stream: { isTTY: false }, env: {} }),
      env: {},
      stdout: outInternalBusy.stream,
      stderr: err1.stream,
      deps: {
        nodeVersion: '24.1.0',
        detectManagers: () => [{ name: 'npm', version: '10.9.0' }],
        doctorPlugins: () => ({ ok: true, checks: [] }),
        probePort: async (port) => ({ available: port !== 24681 }),
      },
    }),
    0,
  );
  assert.match(outInternalBusy.read(), /Default loopback port range partially in use/);
  assert.doesNotMatch(outInternalBusy.read(), /24681/);

  // Corrupt settings.json + missing runtime build => fail exit code 1
  const badLayout = makeSyntheticLayout(t, { withBuilds: false });
  writeFileSync(join(dataDir, 'settings.json'), '{broken json');
  const outFail = makeCaptureStream();
  const codeFail = await runDoctorCommand({
    restArgs: ['--data-dir', dataDir, '--json'],
    layout: badLayout,
    version: '0.6.0-beta.2',
    cliName: 'pstw',
    caps: detectTerminalCapabilities({ stream: { isTTY: false }, env: {} }),
    env: {},
    stdout: outFail.stream,
    stderr: err1.stream,
    deps: {
      nodeVersion: '24.1.0',
      detectManagers: () => [],
      doctorPlugins: () => ({ ok: true, checks: [] }),
      probePort: async () => ({ available: true }),
    },
  });
  assert.equal(codeFail, 1);
  const failJson = JSON.parse(outFail.read());
  assert.equal(failJson.ok, false);
  assert.equal(failJson.counts.fail, 2);

  // Unknown flag typo suggestion => exit code 2
  const errTypo = makeCaptureStream();
  const codeBadFlag = await runDoctorCommand({
    restArgs: ['--check-updat'],
    layout,
    version: '0.6.0-beta.2',
    cliName: 'pstw',
    caps: brandedCaps,
    stderr: errTypo.stream,
  });
  assert.equal(codeBadFlag, 2);
  assert.match(errTypo.read(), /Did you mean "--check-update"/);

  // Dangling symlink at dataDir fails cleanly rather than reporting uninitialized
  const danglingParent = makeTempDir(t, 'pkgsteward-doc-dangle-');
  const danglingDataDir = join(danglingParent, 'broken-data-link');
  let danglingCreated = false;
  try {
    symlinkSync(join(danglingParent, 'missing-target'), danglingDataDir, process.platform === 'win32' ? 'junction' : 'dir');
    danglingCreated = true;
  } catch (err) {
    if (err?.code !== 'EPERM') throw err;
  }
  if (danglingCreated) {
    const outDangle = makeCaptureStream();
    const codeDangle = await runDoctorCommand({
      restArgs: ['--json'],
      layout,
      version: '0.6.0-beta.2',
      cliName: 'pstw',
      caps: detectTerminalCapabilities({ stream: { isTTY: false }, env: {} }),
      env: { PKGSTEWARD_DATA_DIR: danglingDataDir },
      stdout: outDangle.stream,
      stderr: err1.stream,
      deps: {
        nodeVersion: '24.1.0',
        detectManagers: () => [{ name: 'npm', version: '10.9.0' }],
        doctorPlugins: () => ({ ok: true, checks: [] }),
        probePort: async () => ({ available: true }),
      },
    });
    assert.equal(codeDangle, 1);
    const dangleJson = JSON.parse(outDangle.read());
    assert.ok(dangleJson.checks.some((c) => c.id === 'data-dir' && c.status === 'fail' && /symlink/i.test(c.message)));
  }
});

test('runInspectCommand summarizes package metadata, workspaces, Node compat, warnings, and disk footprint', (t) => {
  const projDir = makeTempDir(t, 'pkgsteward-inspect-proj-');
  mkdirSync(join(projDir, 'node_modules', 'demo-pkg'), { recursive: true });
  mkdirSync(join(projDir, '.next'), { recursive: true });
  writeFileSync(
    join(projDir, 'package.json'),
    JSON.stringify({
      name: 'sample-app',
      version: '1.2.3',
      type: 'module',
      packageManager: 'pnpm@11.0.0',
      engines: { node: '>=99.0.0' },
      dependencies: { a: '1.0.0', b: '2.0.0' },
      devDependencies: { vitest: '3.0.0' },
      scripts: { dev: 'next dev', build: 'next build' },
    }),
  );
  writeFileSync(join(projDir, 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\n');
  writeFileSync(join(projDir, 'package-lock.json'), '{}');
  writeFileSync(join(projDir, '.nvmrc'), 'v24\n');
  writeFileSync(join(projDir, 'node_modules', 'demo-pkg', 'index.js'), 'x'.repeat(2048));
  writeFileSync(join(projDir, '.next', 'trace'), 'y'.repeat(1024));

  const outJson = makeCaptureStream();
  const errJson = makeCaptureStream();
  const plainCaps = detectTerminalCapabilities({ stream: { isTTY: false }, env: {} });
  const code = runInspectCommand({
    restArgs: [projDir, '--json'],
    version: '0.6.0-beta.2',
    cliName: 'pstw',
    caps: plainCaps,
    stdout: outJson.stream,
    stderr: errJson.stream,
  });
  assert.equal(code, 0, errJson.read());
  const parsed = JSON.parse(outJson.read());
  assert.equal(parsed.name, 'sample-app');
  assert.equal(parsed.inferredManager, 'pnpm');
  assert.deepEqual(parsed.lockfiles, ['pnpm-lock.yaml', 'package-lock.json']);
  assert.equal(parsed.dependencies.total, 3);
  assert.equal(parsed.disk.nodeModulesBytes, 2048);
  assert.equal(parsed.disk.buildCacheBytes, 1024);
  assert.ok(parsed.warnings.some((w) => w.includes('Multiple lockfiles')));
  assert.ok(parsed.warnings.some((w) => w.includes('engines.node')));

  // Branded mode output check + --no-size
  const outBranded = makeCaptureStream({ isTTY: true, columns: 90 });
  const brandedCaps = detectTerminalCapabilities({ stream: outBranded.stream, env: { WT_SESSION: '1' }, platform: 'win32' });
  const codeBranded = runInspectCommand({
    restArgs: [projDir, '--no-size'],
    version: '0.6.0-beta.2',
    cliName: 'pstw',
    caps: brandedCaps,
    stdout: outBranded.stream,
    stderr: errJson.stream,
  });
  assert.equal(codeBranded, 0);
  assert.match(stripFormatting(outBranded.read()), /sample-app/);

  // Missing package.json folder => exit 1
  const emptyDir = makeTempDir(t, 'pkgsteward-inspect-empty-');
  const errEmpty = makeCaptureStream();
  const codeMissing = runInspectCommand({
    restArgs: [emptyDir],
    version: '0.6.0-beta.2',
    cliName: 'pstw',
    caps: plainCaps,
    stderr: errEmpty.stream,
  });
  assert.equal(codeMissing, 1);
  assert.match(errEmpty.read(), /Try "pstw scan"/);
});

test('runScanCommand and runDiskCommand scan read-only, skip symlinks, deduplicate hardlinks, and respect table bounds', (t) => {
  const wsDir = makeTempDir(t, 'pkgsteward-scan-ws-');
  const appA = join(wsDir, 'packages', 'alpha');
  const appB = join(wsDir, 'packages', 'beta');
  const outsideDir = makeTempDir(t, 'pkgsteward-outside-');
  mkdirSync(join(appA, 'node_modules', 'pkg'), { recursive: true });
  mkdirSync(join(appA, '.next'), { recursive: true });
  mkdirSync(join(appA, 'dist'), { recursive: true });
  mkdirSync(join(appB, 'node_modules', 'pkg'), { recursive: true });
  mkdirSync(join(wsDir, 'raw-folder', 'dist'), { recursive: true }); // No sibling package.json -> MUST NOT count as build_output!
  mkdirSync(join(outsideDir, 'secret-app', 'node_modules'), { recursive: true });

  writeFileSync(join(appA, 'package.json'), JSON.stringify({ name: 'alpha', packageManager: 'npm@11.0.0', dependencies: { x: '1.0.0' } }));
  writeFileSync(join(appA, 'package-lock.json'), '{}');
  writeFileSync(join(appA, 'node_modules', 'pkg', 'a.js'), 'a'.repeat(4096));
  try {
    linkSync(join(appA, 'node_modules', 'pkg', 'a.js'), join(appA, 'node_modules', 'pkg', 'a-hardlink.js'));
  } catch {
    // Hardlinks may be unsupported on some exotic virtual filesystems.
  }
  writeFileSync(join(appA, '.next', 'cache.bin'), 'b'.repeat(2048));
  writeFileSync(join(appA, 'dist', 'index.js'), 'c'.repeat(512));

  writeFileSync(join(appB, 'package.json'), JSON.stringify({ name: 'beta', dependencies: {} }));
  writeFileSync(join(appB, 'node_modules', 'pkg', 'b.js'), 'd'.repeat(1024));

  writeFileSync(join(wsDir, 'raw-folder', 'dist', 'ignored.js'), 'z'.repeat(9999));
  writeFileSync(join(outsideDir, 'secret-app', 'package.json'), JSON.stringify({ name: 'symlink-target' }));

  const symPath = join(wsDir, 'packages', 'linked-escape');
  try {
    symlinkSync(outsideDir, symPath, process.platform === 'win32' ? 'junction' : 'dir');
  } catch (err) {
    if (err?.code !== 'EPERM') throw err;
  }

  const plainCaps = detectTerminalCapabilities({ stream: { isTTY: false }, env: {} });
  const scanOut = makeCaptureStream();
  const scanErr = makeCaptureStream();
  const scanCode = runScanCommand({
    restArgs: [wsDir, '--depth', '3', '--sort', 'size', '--json'],
    version: '0.6.0-beta.2',
    cliName: 'pstw',
    caps: plainCaps,
    stdout: scanOut.stream,
    stderr: scanErr.stream,
  });
  assert.equal(scanCode, 0, scanErr.read());
  const scanJson = JSON.parse(scanOut.read());
  assert.equal(scanJson.totalProjects, 2);
  assert.deepEqual(scanJson.projects.map((p) => p.name), ['alpha', 'beta']);
  assert.equal(scanJson.totalNodeModulesBytes, 5120);

  // Branded narrow scan check (width <= 68)
  const narrowScanOut = makeCaptureStream({ isTTY: true, columns: 68 });
  const narrowCaps = detectTerminalCapabilities({ stream: narrowScanOut.stream, env: { WT_SESSION: '1' }, platform: 'win32' });
  assert.equal(
    runScanCommand({
      restArgs: [wsDir],
      version: '0.6.0-beta.2',
      cliName: 'pstw',
      caps: narrowCaps,
      stdout: narrowScanOut.stream,
      stderr: scanErr.stream,
    }),
    0,
  );
  for (const line of narrowScanOut.read().split('\n')) {
    assert.ok(visibleWidth(line) <= 68, `Scan line overflowed 68 cols: ${visibleWidth(line)} (${stripFormatting(line)})`);
  }

  // Disk command (read-only)
  const diskOut = makeCaptureStream();
  const diskCode = runDiskCommand({
    restArgs: [wsDir, '--depth', '4', '--top', '10', '--json'],
    version: '0.6.0-beta.2',
    cliName: 'pstw',
    caps: plainCaps,
    stdout: diskOut.stream,
    stderr: scanErr.stream,
  });
  assert.equal(diskCode, 0, scanErr.read());
  const diskJson = JSON.parse(diskOut.read());
  assert.equal(diskJson.readOnly, true);
  assert.equal(diskJson.summary.nodeModulesBytes, 5120);
  assert.equal(diskJson.summary.buildCacheBytes, 2048);
  assert.equal(diskJson.summary.buildOutputBytes, 512);
  assert.equal(diskJson.summary.totalBytes, 7680);
  assert.equal(diskJson.targets.some((tgt) => tgt.path.includes('raw-folder')), false);
  // Zero files deleted
  assert.equal(existsSync(join(appA, 'node_modules', 'pkg', 'a.js')), true);

  // measureDirectoryBytesSafe skips symlinks directly
  assert.deepEqual(measureDirectoryBytesSafe(symPath), { bytes: 0, files: 0, skipped: true });
});

test('runConfigCommand, runUpdateCommand, and runCompletionCommand behave cleanly across modes', async (t) => {
  const layout = makeSyntheticLayout(t, { withBuilds: true });
  const dataDir = makeTempDir(t, 'pkgsteward-cfg-data-');
  writeFileSync(
    join(dataDir, 'settings.json'),
    JSON.stringify({
      schemaVersion: 1,
      runtime: { scanRootPaths: 'D:\\Projects', maxScanDepth: 5 },
      behavior: { locale: 'en', checkForUpdates: true },
    }),
  );

  const plainCaps = detectTerminalCapabilities({ stream: { isTTY: false }, env: {} });
  const cfgPathOut = makeCaptureStream();
  const cfgErr = makeCaptureStream();
  assert.equal(
    runConfigCommand({
      restArgs: ['path', '--data-dir', dataDir],
      layout,
      version: '0.6.0-beta.2',
      cliName: 'pstw',
      caps: plainCaps,
      stdout: cfgPathOut.stream,
      stderr: cfgErr.stream,
    }),
    0,
  );
  assert.equal(resolve(cfgPathOut.read().trim()), resolve(dataDir));

  const cfgShowOut = makeCaptureStream();
  assert.equal(
    runConfigCommand({
      restArgs: ['show', '--data-dir', dataDir, '--json'],
      layout,
      version: '0.6.0-beta.2',
      cliName: 'pstw',
      caps: plainCaps,
      env: { SCAN_ROOT_PATHS: 'C:\\IgnoredBecauseSettingsWins', NPM_COMMAND_TIMEOUT_MS: '60000' },
      stdout: cfgShowOut.stream,
      stderr: cfgErr.stream,
    }),
    0,
  );
  const cfgJson = JSON.parse(cfgShowOut.read());
  assert.equal(cfgJson.effective.scanRootPaths.value, 'D:\\Projects');
  assert.equal(cfgJson.effective.scanRootPaths.source, 'settings.json');
  assert.equal(cfgJson.effective.npmCommandTimeoutMs.value, '60000');
  assert.equal(cfgJson.effective.npmCommandTimeoutMs.source, 'env:NPM_COMMAND_TIMEOUT_MS');
  assert.equal(cfgJson.effective.checkForUpdates.value, true);
  assert.equal(cfgJson.effective.server.host, '127.0.0.1');
  assert.equal(cfgJson.effective.server.port, 24680);
  assert.equal(cfgJson.effective.server.apiPort, undefined);
  assert.doesNotMatch(cfgShowOut.read(), /24681/);

  const cfgBrandedOut = makeCaptureStream({ isTTY: true, columns: 92 });
  assert.equal(
    runConfigCommand({
      restArgs: ['show', '--data-dir', dataDir],
      layout,
      version: '0.6.0-beta.2',
      cliName: 'pstw',
      caps: detectTerminalCapabilities({ stream: cfgBrandedOut.stream, env: { WT_SESSION: '1' }, platform: 'win32' }),
      stdout: cfgBrandedOut.stream,
      stderr: cfgErr.stream,
    }),
    0,
  );
  const plainCfgBranded = stripFormatting(cfgBrandedOut.read());
  assert.match(plainCfgBranded, /127\.0\.0\.1 \(port 24680; via --port or PORT\)/);
  assert.doesNotMatch(plainCfgBranded, /24681/);

  // CI=false does NOT override enabled update check, whereas PKGSTEWARD_NO_UPDATE_CHECK=true DOES
  const cfgCiFalseOut = makeCaptureStream();
  assert.equal(
    runConfigCommand({
      restArgs: ['show', '--data-dir', dataDir, '--json'],
      layout,
      version: '0.6.0-beta.2',
      cliName: 'pstw',
      caps: plainCaps,
      env: { CI: 'false' },
      stdout: cfgCiFalseOut.stream,
      stderr: cfgErr.stream,
    }),
    0,
  );
  assert.equal(JSON.parse(cfgCiFalseOut.read()).effective.checkForUpdates.value, true);

  const cfgNoUpdTrueOut = makeCaptureStream();
  assert.equal(
    runConfigCommand({
      restArgs: ['show', '--data-dir', dataDir, '--json'],
      layout,
      version: '0.6.0-beta.2',
      cliName: 'pstw',
      caps: plainCaps,
      env: { PKGSTEWARD_NO_UPDATE_CHECK: 'true' },
      stdout: cfgNoUpdTrueOut.stream,
      stderr: cfgErr.stream,
    }),
    0,
  );
  assert.equal(JSON.parse(cfgNoUpdTrueOut.read()).effective.checkForUpdates.value, false);
  assert.equal(JSON.parse(cfgNoUpdTrueOut.read()).effective.checkForUpdates.source, 'env:disabled');

  // Update command (mocked checkForUpdates)
  const updOut = makeCaptureStream();
  const updErr = makeCaptureStream();
  const updCode = await runUpdateCommand({
    restArgs: ['--check', '--data-dir', dataDir, '--json'],
    layout,
    version: '0.6.0-beta.2',
    cliName: 'pstw',
    caps: plainCaps,
    env: {},
    stdout: updOut.stream,
    stderr: updErr.stream,
    deps: {
      checkForUpdates: async () => ({
        status: 'update-available',
        enabled: true,
        disabledByEnv: false,
        currentVersion: '0.6.0-beta.2',
        latestVersion: '0.6.0-beta.3',
        updateAvailable: true,
        source: 'npm',
        channel: 'beta',
        releaseUrl: 'https://www.npmjs.com/package/pkgsteward/v/0.6.0-beta.3',
        upgradeCommand: 'npx pkgsteward@beta',
      }),
    },
  });
  assert.equal(updCode, 0, updErr.read());
  const updJson = JSON.parse(updOut.read());
  assert.equal(updJson.globalUpgradeCommand, 'npm install -g pkgsteward@beta');
  assert.equal(updJson.upgradeCommand, 'npx pkgsteward@beta');

  // Update command disabled by env
  const updDisabledOut = makeCaptureStream();
  assert.equal(
    await runUpdateCommand({
      restArgs: ['--data-dir', dataDir, '--json'],
      layout,
      version: '0.6.0-beta.2',
      cliName: 'pstw',
      caps: plainCaps,
      env: { PKGSTEWARD_NO_UPDATE_CHECK: '1' },
      stdout: updDisabledOut.stream,
      stderr: updErr.stream,
    }),
    0,
  );
  assert.equal(JSON.parse(updDisabledOut.read()).status, 'disabled');

  // Completion command for powershell / bash / zsh / error
  for (const [shell, pattern] of [
    ['powershell', /Register-ArgumentCompleter.*'pkgsteward', 'pstw'/],
    ['pwsh', /Register-ArgumentCompleter/],
    ['bash', /complete -F _pkgsteward_completions pkgsteward pstw/],
    ['zsh', /#compdef pkgsteward pstw/],
  ]) {
    const compOut = makeCaptureStream();
    assert.equal(
      runCompletionCommand({
        restArgs: [shell],
        cliName: 'pstw',
        stdout: compOut.stream,
        stderr: cfgErr.stream,
      }),
      0,
    );
    const completionScript = compOut.read();
    assert.match(completionScript, pattern);
    assert.match(completionScript, /--port/);
    assert.doesNotMatch(completionScript, /--api-port/);
  }

  const badShellErr = makeCaptureStream();
  assert.equal(
    runCompletionCommand({
      restArgs: ['powershel'],
      cliName: 'pstw',
      stdout: cfgPathOut.stream,
      stderr: badShellErr.stream,
    }),
    2,
  );
  assert.match(badShellErr.read(), /Did you mean "powershell"/);
  assert.match(
    (() => {
      const s = makeCaptureStream();
      runCompletionCommand({ restArgs: ['bash'], cliName: 'pstw', stdout: s.stream, stderr: cfgErr.stream });
      return s.read();
    })(),
    /--older-than/,
  );

  // Relative PKGSTEWARD_DATA_DIR in non-git packaged layout returns clean exit 2 (no uncaught throw)
  const relErr = makeCaptureStream();
  const relCode = runConfigCommand({
    restArgs: ['show'],
    layout: { ...layout, kind: 'packaged', pkgRoot: makeTempDir(t, 'pkgsteward-pkg-nogit-') },
    version: '0.6.0-beta.2',
    cliName: 'pstw',
    caps: plainCaps,
    env: { PKGSTEWARD_DATA_DIR: 'relative-data-dir' },
    stdout: makeCaptureStream().stream,
    stderr: relErr.stream,
  });
  assert.equal(relCode, 2);
  assert.match(relErr.read(), /PKGSTEWARD_DATA_DIR/);

  // Plain --plain flag surfaces settingsError in config and disabled note in update
  const badDataDir = makeTempDir(t, 'pkgsteward-cfg-bad-');
  writeFileSync(join(badDataDir, 'settings.json'), '{bad');
  const badCfgOut = makeCaptureStream();
  assert.equal(
    runConfigCommand({
      restArgs: ['show', '--data-dir', badDataDir, '--plain'],
      layout,
      version: '0.6.0-beta.2',
      cliName: 'pstw',
      caps: detectTerminalCapabilities({ stream: { isTTY: true, columns: 90 }, env: { WT_SESSION: '1' }, platform: 'win32' }),
      stdout: badCfgOut.stream,
      stderr: cfgErr.stream,
    }),
    1,
  );
  assert.doesNotMatch(badCfgOut.read(), /\x1b/);
  assert.match(badCfgOut.read(), /settings\.json:\s*ERROR:/);

  const updPlainDisabledOut = makeCaptureStream();
  assert.equal(
    await runUpdateCommand({
      restArgs: ['--data-dir', dataDir, '--plain'],
      layout,
      version: '0.6.0-beta.2',
      cliName: 'pstw',
      caps: detectTerminalCapabilities({ stream: { isTTY: true, columns: 90 }, env: { WT_SESSION: '1' }, platform: 'win32' }),
      env: { PKGSTEWARD_NO_UPDATE_CHECK: '1' },
      stdout: updPlainDisabledOut.stream,
      stderr: updErr.stream,
    }),
    0,
  );
  assert.doesNotMatch(updPlainDisabledOut.read(), /\x1b/);
  assert.match(updPlainDisabledOut.read(), /Disabled by PKGSTEWARD_NO_UPDATE_CHECK/);
});

test('inspect, scan, and disk support age filtering, min-size, exclude, profiles, size units, --full, and --json-stream NDJSON', (t) => {
  const base = makeTempDir(t, 'pkgsteward-adv-cli-');
  const fakeHome = join(base, 'Home');
  const ws = join(fakeHome, 'Projects');
  const staleDir = join(ws, 'old-service');
  const freshDir = join(ws, 'new-web');
  const exclDir = join(ws, 'temp-skip', 'demo');

  mkdirSync(join(staleDir, 'src'), { recursive: true });
  mkdirSync(join(staleDir, 'node_modules', 'pkg'), { recursive: true });
  mkdirSync(join(staleDir, '.next'), { recursive: true });
  mkdirSync(join(freshDir, 'src'), { recursive: true });
  mkdirSync(join(freshDir, 'node_modules', 'pkg'), { recursive: true });
  mkdirSync(join(exclDir, 'node_modules', 'pkg'), { recursive: true });

  writeFileSync(join(staleDir, 'package.json'), JSON.stringify({ name: 'old-service', dependencies: { a: '1.0.0' } }));
  writeFileSync(join(staleDir, 'src', 'index.js'), 'export const old = true;');
  writeFileSync(join(staleDir, 'node_modules', 'pkg', 'big.bin'), 'x'.repeat(10 * 1024));
  writeFileSync(join(staleDir, '.next', 'cache.bin'), 'y'.repeat(3072));

  writeFileSync(join(freshDir, 'package.json'), JSON.stringify({ name: 'new-web', dependencies: {} }));
  writeFileSync(join(freshDir, 'src', 'index.js'), 'export const fresh = true;');
  writeFileSync(join(freshDir, 'node_modules', 'pkg', 'small.bin'), 'z'.repeat(1024));

  writeFileSync(join(exclDir, 'package.json'), JSON.stringify({ name: 'excluded-app' }));
  writeFileSync(join(exclDir, 'node_modules', 'pkg', 'ex.bin'), 'e'.repeat(20 * 1024));

  const nowMs = Date.now();
  const past = new Date(nowMs - 95 * 86_400_000);
  utimesSync(join(staleDir, 'package.json'), past, past);
  utimesSync(join(staleDir, 'src', 'index.js'), past, past);

  const plainCaps = detectTerminalCapabilities({ stream: { isTTY: false }, env: {} });
  const err = makeCaptureStream();

  // inspect: --size-unit mb + ageDays
  const inspOut = makeCaptureStream();
  assert.equal(
    runInspectCommand({
      restArgs: [staleDir, '--size-unit', 'mb'],
      version: '0.6.0-beta.2',
      cliName: 'pstw',
      caps: plainCaps,
      stdout: inspOut.stream,
      stderr: err.stream,
      deps: { nowMs },
    }),
    0,
  );
  assert.match(inspOut.read(), /Active:\s+3mo/);
  assert.match(inspOut.read(), /0\.01 MB/);

  // inspect: --no-stats disables both size & age in JSON
  const inspNoStats = makeCaptureStream();
  assert.equal(
    runInspectCommand({
      restArgs: [staleDir, '--no-stats', '--json'],
      version: '0.6.0-beta.2',
      cliName: 'pstw',
      caps: plainCaps,
      stdout: inspNoStats.stream,
      stderr: err.stream,
      deps: { nowMs },
    }),
    0,
  );
  const parsedNoStats = JSON.parse(inspNoStats.read());
  assert.equal(parsedNoStats.disk, null);
  assert.equal(parsedNoStats.ageDays, null);

  // scan: --full + --exclude + --older-than + --min-size + --json-stream NDJSON
  const scanStreamOut = makeCaptureStream();
  assert.equal(
    runScanCommand({
      restArgs: ['-f', '-E', 'temp-skip', '--older-than', '30d', '--min-size', '5KB', '--sort', 'age', '--json-stream'],
      version: '0.6.0-beta.2',
      cliName: 'pstw',
      caps: plainCaps,
      stdout: scanStreamOut.stream,
      stderr: err.stream,
      deps: { homeDir: fakeHome, nowMs },
    }),
    0,
    err.read(),
  );
  const scanLines = scanStreamOut.read().trim().split('\n').map((line) => JSON.parse(line));
  assert.equal(scanLines.length, 2);
  assert.equal(scanLines[0].type, 'project');
  assert.equal(scanLines[0].project.name, 'old-service');
  assert.ok(scanLines[0].project.ageDays >= 94);
  assert.equal(scanLines[1].type, 'summary');
  assert.equal(scanLines[1].totalProjects, 1);

  // disk: --profile list
  const profOut = makeCaptureStream();
  assert.equal(
    runDiskCommand({
      restArgs: ['--profile', 'list', '--json'],
      version: '0.6.0-beta.2',
      cliName: 'pstw',
      caps: plainCaps,
      stdout: profOut.stream,
      stderr: err.stream,
    }),
    0,
  );
  const profJson = JSON.parse(profOut.read());
  assert.ok(profJson.profiles.some((p) => p.name === 'node' && p.cleanable === true));
  assert.ok(profJson.profiles.some((p) => p.name === 'all' && p.cleanable === false));

  // disk: --profile caches + --json-stream NDJSON
  const diskStreamOut = makeCaptureStream();
  assert.equal(
    runDiskCommand({
      restArgs: ['-d', ws, '-p', 'caches', '-E', 'temp-skip', '--json-stream'],
      version: '0.6.0-beta.2',
      cliName: 'pstw',
      caps: plainCaps,
      stdout: diskStreamOut.stream,
      stderr: err.stream,
      deps: { homeDir: fakeHome, nowMs },
    }),
    0,
    err.read(),
  );
  const diskLines = diskStreamOut.read().trim().split('\n').map((line) => JSON.parse(line));
  assert.equal(diskLines.length, 2);
  assert.equal(diskLines[0].type, 'target');
  assert.equal(diskLines[0].target.name, '.next');
  assert.equal(diskLines[1].type, 'summary');
  assert.equal(diskLines[1].summary.buildCacheBytes, 3072);

  // scan: --full + --include-sensitive surfaces sensitive dot-dir projects cleanly
  const sensDir = join(fakeHome, '.vscode', 'extensions', 'ext-demo');
  mkdirSync(join(sensDir, 'node_modules', 'dep'), { recursive: true });
  writeFileSync(join(sensDir, 'package.json'), JSON.stringify({ name: 'vscode-ext-demo' }));
  writeFileSync(join(sensDir, 'node_modules', 'dep', 'a.js'), 'x'.repeat(1024));

  const scanSensOut = makeCaptureStream();
  assert.equal(
    runScanCommand({
      restArgs: ['-f', '--include-sensitive', '--depth', '5', '--json'],
      version: '0.6.0-beta.2',
      cliName: 'pstw',
      caps: plainCaps,
      stdout: scanSensOut.stream,
      stderr: err.stream,
      deps: { homeDir: fakeHome, nowMs },
    }),
    0,
  );
  const sensHit = JSON.parse(scanSensOut.read()).projects.find((p) => p.name === 'vscode-ext-demo');
  assert.ok(sensHit);
  assert.equal(sensHit.isSensitive, true);

  // Validation error exit codes (2)
  assert.equal(
    runScanCommand({
      restArgs: [ws, '--json', '--json-stream'],
      version: '0.6.0-beta.2',
      cliName: 'pstw',
      caps: plainCaps,
      stdout: makeCaptureStream().stream,
      stderr: makeCaptureStream().stream,
    }),
    2,
  );
  assert.equal(
    runDiskCommand({
      restArgs: [ws, '--directory', ws],
      version: '0.6.0-beta.2',
      cliName: 'pstw',
      caps: plainCaps,
      stdout: makeCaptureStream().stream,
      stderr: makeCaptureStream().stream,
    }),
    2,
  );
  assert.equal(
    runDiskCommand({
      restArgs: [ws, '--size-unit', 'invalid'],
      version: '0.6.0-beta.2',
      cliName: 'pstw',
      caps: plainCaps,
      stdout: makeCaptureStream().stream,
      stderr: makeCaptureStream().stream,
    }),
    2,
  );
  assert.equal(
    runScanCommand({
      restArgs: [ws, '--min-size', '1MB', '--no-size'],
      version: '0.6.0-beta.2',
      cliName: 'pstw',
      caps: plainCaps,
      stdout: makeCaptureStream().stream,
      stderr: makeCaptureStream().stream,
    }),
    2,
  );
  assert.equal(
    runDiskCommand({
      restArgs: [ws, '--older-than', '30d', '--no-age'],
      version: '0.6.0-beta.2',
      cliName: 'pstw',
      caps: plainCaps,
      stdout: makeCaptureStream().stream,
      stderr: makeCaptureStream().stream,
    }),
    2,
  );
});
