import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  buildCliHelpText,
  checkNodeRuntimeNotice,
  parsePkgStewardCliArgs,
  resolvePkgStewardLayout,
} from '../bin/pkgsteward.mjs';
import {
  FIXED_LOOPBACK_HOST,
  probePortAvailable,
} from './port-resolver.mjs';

const scriptsDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(scriptsDir, '..');
const binPath = join(repoRoot, 'bin', 'pkgsteward.mjs');

function makeTempDir(t, prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

test('parsePkgStewardCliArgs parses subcommands, launch flags, and rejects invalid arguments', () => {
  assert.deepEqual(parsePkgStewardCliArgs([]), {
    ok: true,
    command: 'start',
    port: undefined,
    apiPort: undefined,
    mode: undefined,
    noOpen: false,
  });
  assert.deepEqual(parsePkgStewardCliArgs(['--', '--port', '25000', '--api-port=25001', '--no-open']), {
    ok: true,
    command: 'start',
    port: 25000,
    apiPort: 25001,
    mode: undefined,
    noOpen: true,
  });
  assert.deepEqual(parsePkgStewardCliArgs(['start', '-p', '26000', '--mode', 'development']), {
    ok: true,
    command: 'start',
    port: 26000,
    apiPort: undefined,
    mode: 'development',
    noOpen: false,
  });
  assert.deepEqual(parsePkgStewardCliArgs(['--version']), { ok: true, command: 'version' });
  assert.deepEqual(parsePkgStewardCliArgs(['-v']), { ok: true, command: 'version' });
  assert.deepEqual(parsePkgStewardCliArgs(['--help']), { ok: true, command: 'help' });
  assert.deepEqual(parsePkgStewardCliArgs(['help']), { ok: true, command: 'help' });
  assert.deepEqual(parsePkgStewardCliArgs(['setup', '--yes', '--data-dir', 'D:\\Data']), {
    ok: true,
    command: 'setup',
    rest: ['--yes', '--data-dir', 'D:\\Data'],
  });
  assert.deepEqual(parsePkgStewardCliArgs(['plugin', 'list', '--json']), {
    ok: true,
    command: 'plugin',
    rest: ['list', '--json'],
  });

  for (const bad of [['--port', '80'], ['--port', '70000'], ['--port', 'abc'], ['--api-port', '70000'], ['--unknown']]) {
    const res = parsePkgStewardCliArgs(bad);
    assert.equal(res.ok, false, JSON.stringify(bad));
  }
});

test('checkNodeRuntimeNotice enforces 22.18.0 floor and buildCliHelpText documents CLI flags', () => {
  assert.equal(checkNodeRuntimeNotice('22.18.0'), null);
  assert.equal(checkNodeRuntimeNotice('24.0.0'), null);
  assert.match(checkNodeRuntimeNotice('20.11.0'), /22\.18\.0/);
  assert.match(checkNodeRuntimeNotice('22.18.0-rc.1'), /22\.18\.0/);

  const help = buildCliHelpText('0.6.0-beta.1');
  assert.match(help, /PkgSteward v0\.6\.0-beta\.1/);
  assert.match(help, /--port/);
  assert.match(help, /--api-port/);
  assert.match(help, /--no-open/);
  assert.match(help, /npx pkgsteward/);
});

test('resolvePkgStewardLayout detects packaged layout vs monorepo checkout', (t) => {
  const pkgRoot = makeTempDir(t, 'pkgsteward-layout-pkg-');
  mkdirSync(join(pkgRoot, 'api', 'dist'), { recursive: true });
  mkdirSync(join(pkgRoot, 'web', '.next'), { recursive: true });
  writeFileSync(join(pkgRoot, 'api', 'dist', 'main.js'), '// api');
  writeFileSync(join(pkgRoot, 'web', '.next', 'BUILD_ID'), 'build-1');

  const packaged = resolvePkgStewardLayout(pkgRoot);
  assert.equal(packaged.kind, 'packaged');
  assert.equal(packaged.apiMain, join(pkgRoot, 'api', 'dist', 'main.js'));
  assert.equal(packaged.webDir, join(pkgRoot, 'web'));
  assert.equal(packaged.pluginsDir, join(pkgRoot, 'plugins'));

  const monorepo = resolvePkgStewardLayout(repoRoot);
  assert.equal(monorepo.kind, 'monorepo');
  assert.equal(monorepo.apiDir, join(repoRoot, 'apps', 'api'));
  assert.equal(monorepo.pluginsDir, join(repoRoot, 'apps', 'plugins'));
});

test('bin/pkgsteward.mjs prints exact root version, help, setup, and delegates plugin CLI cleanly', (t) => {
  const rootPkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8'));

  const ver = spawnSync(process.execPath, [binPath, '--version'], {
    cwd: repoRoot,
    encoding: 'utf8',
    shell: false,
  });
  assert.equal(ver.status, 0, ver.stderr);
  assert.equal(ver.stdout.trim(), rootPkg.version);

  const help = spawnSync(process.execPath, [binPath, '--help'], {
    cwd: repoRoot,
    env: { ...process.env, PKGSTEWARD_CONSOLE_UI: 'plain' },
    encoding: 'utf8',
    shell: false,
  });
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /--port <n>/);
  assert.match(help.stdout, /setup/);
  assert.match(help.stdout, /plugin <command>/);

  const badPort = spawnSync(process.execPath, [binPath, '--port', '80'], {
    cwd: repoRoot,
    encoding: 'utf8',
    shell: false,
  });
  assert.notEqual(badPort.status, 0);
  assert.match(badPort.stderr, /1024.*65535/);

  const pluginCat = spawnSync(process.execPath, [binPath, 'plugin', 'catalog', '--json'], {
    cwd: repoRoot,
    encoding: 'utf8',
    shell: false,
  });
  assert.equal(pluginCat.status, 0, pluginCat.stderr);
  const parsedCat = JSON.parse(pluginCat.stdout);
  assert.ok(Array.isArray(parsedCat.packages));
  assert.ok(parsedCat.packages.some((p) => p.id === 'wallpaper-engine'));

  const callerWorkspace = makeTempDir(t, 'pkgsteward-plugin-caller-');
  const pluginInit = spawnSync(
    process.execPath,
    [binPath, 'plugin', 'init', './rel-plugin', '--template', 'ecosystem', '--id', 'rel.plugin', '--name', 'Rel Plugin', '--json'],
    {
      cwd: callerWorkspace,
      encoding: 'utf8',
      shell: false,
    },
  );
  assert.equal(pluginInit.status, 0, pluginInit.stderr);
  assert.ok(existsSync(join(callerWorkspace, 'rel-plugin', 'manifest.json')));
  assert.equal(existsSync(join(repoRoot, 'rel-plugin')), false);

  const missingDataDir = spawnSync(process.execPath, [binPath, 'setup', '--data-dir'], {
    cwd: repoRoot,
    encoding: 'utf8',
    shell: false,
  });
  assert.notEqual(missingDataDir.status, 0);
  assert.match(missingDataDir.stderr, /--data-dir requires a directory path/);

  const dataDir = makeTempDir(t, 'pkgsteward-setup-data-');
  const setupRun = spawnSync(process.execPath, [binPath, 'setup', '--yes', '--data-dir', dataDir, '--json'], {
    cwd: tmpdir(),
    encoding: 'utf8',
    shell: false,
  });
  assert.equal(setupRun.status, 0, setupRun.stderr);
  const setupJson = JSON.parse(setupRun.stdout);
  assert.equal(setupJson.ok, true);
  assert.equal(resolve(setupJson.dataDir), resolve(dataDir));
  assert.ok(existsSync(join(dataDir, 'plugins', 'wallpaper-engine', 'manifest.json')));
});

test('bin/pkgsteward.mjs boots packaged stub API -> Web sequentially with synced loopback env', async (t) => {
  const fixture = makeTempDir(t, 'pkgsteward-cli-launch-');
  mkdirSync(join(fixture, 'bin'), { recursive: true });
  mkdirSync(join(fixture, 'scripts'), { recursive: true });
  mkdirSync(join(fixture, 'api', 'dist'), { recursive: true });
  mkdirSync(join(fixture, 'web', '.next'), { recursive: true });
  mkdirSync(join(fixture, 'plugins'), { recursive: true });
  mkdirSync(join(fixture, 'node_modules', 'next', 'dist', 'bin'), { recursive: true });

  cpSync(binPath, join(fixture, 'bin', 'pkgsteward.mjs'));
  for (const file of ['console-ui.mjs', 'port-resolver.mjs', 'package-manager.mjs', 'setup-wizard.mjs', 'update-check.mjs']) {
    cpSync(join(scriptsDir, file), join(fixture, 'scripts', file));
  }
  mkdirSync(join(fixture, 'api', 'dist', 'config'), { recursive: true });
  mkdirSync(join(fixture, 'plugins', 'lib'), { recursive: true });
  cpSync(join(repoRoot, 'apps', 'api', 'src', 'config', 'external-endpoints.config.json'), join(fixture, 'api', 'dist', 'config', 'external-endpoints.config.json'));
  cpSync(join(repoRoot, 'apps', 'api', 'src', 'config', 'update-check.config.json'), join(fixture, 'api', 'dist', 'config', 'update-check.config.json'));
  cpSync(join(repoRoot, 'apps', 'plugins', 'lib', 'data-dir.mjs'), join(fixture, 'plugins', 'lib', 'data-dir.mjs'));
  cpSync(join(repoRoot, 'apps', 'plugins', 'lib', 'manifest-validator.mjs'), join(fixture, 'plugins', 'lib', 'manifest-validator.mjs'));

  const dataDir = makeTempDir(t, 'pkgsteward-cli-launch-data-');
  mkdirSync(join(dataDir, 'cache'), { recursive: true });
  writeFileSync(join(dataDir, 'settings.json'), JSON.stringify({ schemaVersion: 1, behavior: { checkForUpdates: true } }));
  writeFileSync(
    join(dataDir, 'cache', 'update-check.json'),
    JSON.stringify({
      schemaVersion: 1,
      checkedAtMs: Date.now(),
      checkedAt: new Date().toISOString(),
      currentVersion: '0.6.0-beta.1',
      packageName: 'pkgsteward',
      latestVersion: '0.6.0-beta.2',
      updateAvailable: true,
      source: 'npm',
      channel: 'beta',
      releaseUrl: 'https://www.npmjs.com/package/pkgsteward/v/0.6.0-beta.2',
      upgradeCommand: 'npx pkgsteward@beta',
    }),
  );
  writeFileSync(join(fixture, 'package.json'), JSON.stringify({ name: 'pkgsteward', version: '0.6.0-beta.1' }));
  writeFileSync(join(fixture, 'web', '.next', 'BUILD_ID'), 'stub-build');

  const apiCapturePath = join(fixture, 'api-env.json');
  const webCapturePath = join(fixture, 'web-env.json');

  writeFileSync(
    join(fixture, 'api', 'dist', 'main.js'),
    `'use strict';
const { writeFileSync } = require('node:fs');
writeFileSync(${JSON.stringify(apiCapturePath)}, JSON.stringify({
  host: process.env.HOST,
  port: process.env.PORT,
  frontendPort: process.env.FRONTEND_PORT,
  origins: process.env.LIST_ORIGIN_CORS,
  mode: process.env.MODE,
  pluginsHarnessDir: process.env.PKGSTEWARD_PLUGINS_HARNESS_DIR ?? null
}));
console.log('Application is running on: http://127.0.0.1:' + process.env.PORT + '/api/v1');
setInterval(() => {}, 1000);
`,
  );

  // Stub next binary that verifies Next.js CLI args and env sync, prints Ready, then exits cleanly after marker.
  writeFileSync(
    join(fixture, 'node_modules', 'next', 'dist', 'bin', 'next'),
    `#!/usr/bin/env node
'use strict';
const { writeFileSync } = require('node:fs');
writeFileSync(${JSON.stringify(webCapturePath)}, JSON.stringify({
  argv: process.argv.slice(2),
  host: process.env.HOST,
  port: process.env.PORT,
  apiBaseUrl: process.env.API_BASE_URL,
  nodeEnv: process.env.NODE_ENV
}));
console.log('Local: http://127.0.0.1:' + process.env.PORT);
console.log('Ready in 120ms');
setTimeout(() => process.exit(0), 150);
`,
  );

  let webPort;
  let apiPort;
  for (let base = 43210; base < 44000; base += 2) {
    const a = await probePortAvailable(base);
    const b = await probePortAvailable(base + 1);
    if (a.available && b.available) {
      webPort = base;
      apiPort = base + 1;
      break;
    }
  }
  assert.ok(webPort && apiPort, 'Expected a free adjacent loopback port pair');

  const spawnEnv = {
    ...process.env,
    PKGSTEWARD_CONSOLE_UI: 'plain',
    PKGSTEWARD_STARTUP_TIMEOUT_MS: '10000',
    PKGSTEWARD_DATA_DIR: dataDir,
  };
  delete spawnEnv.PKGSTEWARD_PLUGINS_HARNESS_DIR;
  delete spawnEnv.PKGSTEWARD_NO_UPDATE_CHECK;
  delete spawnEnv.CI;
  const child = spawn(
    process.execPath,
    [join(fixture, 'bin', 'pkgsteward.mjs'), '--port', String(webPort), '--api-port', String(apiPort), '--no-open'],
    {
      cwd: tmpdir(),
      env: spawnEnv,
      encoding: 'utf8',
      shell: false,
    },
  );

  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => {
    stdout += chunk.toString();
  });
  child.stderr.on('data', (chunk) => {
    stderr += chunk.toString();
  });

  const code = await new Promise((resolvePromise) => {
    child.once('close', resolvePromise);
  });
  assert.notEqual(code, null);
  assert.ok(existsSync(apiCapturePath), `API stub did not run. stdout=${stdout}\nstderr=${stderr}`);
  assert.ok(existsSync(webCapturePath), `Web stub did not run. stdout=${stdout}\nstderr=${stderr}`);

  const apiEnv = JSON.parse(readFileSync(apiCapturePath, 'utf8'));
  const webEnv = JSON.parse(readFileSync(webCapturePath, 'utf8'));
  assert.equal(apiEnv.host, FIXED_LOOPBACK_HOST);
  assert.equal(apiEnv.port, String(apiPort));
  assert.equal(apiEnv.frontendPort, String(webPort));
  assert.equal(apiEnv.origins, `http://localhost:${webPort},http://127.0.0.1:${webPort},http://[::1]:${webPort}`);
  assert.equal(apiEnv.mode, 'production');
  assert.equal(apiEnv.pluginsHarnessDir, null);

  assert.deepEqual(webEnv.argv, ['start', '-p', String(webPort), '-H', FIXED_LOOPBACK_HOST]);
  assert.equal(webEnv.host, FIXED_LOOPBACK_HOST);
  assert.equal(webEnv.port, String(webPort));
  assert.equal(webEnv.apiBaseUrl, `http://${FIXED_LOOPBACK_HOST}:${apiPort}/api/v1`);
  assert.equal(webEnv.nodeEnv, 'production');
  assert.match(stdout, new RegExp(`Ready: http://127\\.0\\.0\\.1:${webPort}`));
  assert.match(stdout, /Update available: v0\.6\.0-beta\.1 -> v0\.6\.0-beta\.2/);
  assert.match(stdout, /npx pkgsteward@beta/);
});
