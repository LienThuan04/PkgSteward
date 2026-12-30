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
  CLI_ALIAS,
  CLI_NAME_DEFAULT,
  buildCliHelpText,
  checkNodeRuntimeNotice,
  parsePkgStewardCliArgs,
  resolveCliInvocationName,
  resolvePkgStewardLayout,
  suggestClosestCommand,
} from '../../bin/pkgsteward.mjs';
import { PKGSTEWARD_DEFAULTS } from '../runtime/defaults-loader.mjs';
import {
  FIXED_LOOPBACK_HOST,
  probePortAvailable,
} from '../runtime/port-resolver.mjs';

const scriptsDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(scriptsDir, '..', '..');
const binPath = join(repoRoot, 'bin', 'pkgsteward.mjs');
const pstwBinPath = join(repoRoot, 'bin', 'pstw.mjs');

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

  assert.equal(CLI_NAME_DEFAULT, 'pkgsteward');
  assert.equal(CLI_ALIAS, 'pstw');
  assert.equal(resolveCliInvocationName('pstw', {}), 'pstw');
  assert.equal(resolveCliInvocationName('C:\\Users\\dev\\AppData\\Roaming\\npm\\pstw.cmd', {}), 'pstw');
  assert.equal(resolveCliInvocationName('/usr/local/bin/pstw', {}), 'pstw');
  assert.equal(resolveCliInvocationName('pkgsteward.mjs', {}), 'pkgsteward');
  assert.equal(resolveCliInvocationName('pkgsteward.mjs', { PKGSTEWARD_CLI_NAME: 'pstw' }), 'pstw');

  assert.equal(suggestClosestCommand('doctr'), 'doctor');
  assert.equal(suggestClosestCommand('scna'), 'scan');
  assert.equal(suggestClosestCommand('inspec'), 'inspect');
  assert.equal(suggestClosestCommand('dsk'), 'disk');
  assert.equal(suggestClosestCommand('updt'), 'update');

  assert.deepEqual(parsePkgStewardCliArgs(['doctor', '--check-update', '--json']), {
    ok: true,
    command: 'doctor',
    rest: ['--check-update', '--json'],
  });
  assert.deepEqual(parsePkgStewardCliArgs(['info', './apps/api']), {
    ok: true,
    command: 'inspect',
    rest: ['./apps/api'],
  });
  assert.deepEqual(parsePkgStewardCliArgs(['scan', '--depth', '2']), {
    ok: true,
    command: 'scan',
    rest: ['--depth', '2'],
  });
  assert.deepEqual(parsePkgStewardCliArgs(['disk', '--top', '5']), {
    ok: true,
    command: 'disk',
    rest: ['--top', '5'],
  });
  assert.deepEqual(parsePkgStewardCliArgs(['clean', '.', '--dry-run']), {
    ok: true,
    command: 'clean',
    rest: ['.', '--dry-run'],
  });
  assert.deepEqual(parsePkgStewardCliArgs(['help', 'clean']), {
    ok: true,
    command: 'clean',
    rest: ['--help'],
  });
  assert.deepEqual(parsePkgStewardCliArgs(['config', 'path']), {
    ok: true,
    command: 'config',
    rest: ['path'],
  });
  assert.deepEqual(parsePkgStewardCliArgs(['update', '--check']), {
    ok: true,
    command: 'update',
    rest: ['--check'],
  });
  assert.deepEqual(parsePkgStewardCliArgs(['completion', 'powershell']), {
    ok: true,
    command: 'completion',
    rest: ['powershell'],
  });
  assert.deepEqual(parsePkgStewardCliArgs(['help', 'scan']), {
    ok: true,
    command: 'scan',
    rest: ['--help'],
  });
  assert.deepEqual(parsePkgStewardCliArgs(['--version', '--json']), {
    ok: true,
    command: 'version',
    json: true,
  });
  assert.deepEqual(parsePkgStewardCliArgs(['--plain', '--port', '26000']), {
    ok: true,
    command: 'start',
    port: 26000,
    apiPort: undefined,
    mode: undefined,
    noOpen: false,
    plain: true,
  });

  const typoCmd = parsePkgStewardCliArgs(['doctr']);
  assert.equal(typoCmd.ok, false);
  assert.equal(typoCmd.exitCode, 2);
  assert.match(typoCmd.message, /Did you mean "doctor"/);
});

test('checkNodeRuntimeNotice enforces 22.12.0 floor and buildCliHelpText documents CLI flags', () => {
  assert.equal(checkNodeRuntimeNotice('22.12.0'), null);
  assert.equal(checkNodeRuntimeNotice('24.0.0'), null);
  assert.match(checkNodeRuntimeNotice('20.11.0'), /22\.12\.0/);
  assert.match(checkNodeRuntimeNotice('22.11.9'), /22\.12\.0/);
  assert.match(checkNodeRuntimeNotice('22.12.0-rc.1'), /22\.12\.0/);

  for (const rel of [
    join('scripts', 'cli', 'console-ui.mjs'),
    join('scripts', 'runtime', 'run-apps.mjs'),
    join('apps', 'web', 'scripts', 'run-next.mjs'),
  ]) {
    const src = readFileSync(join(repoRoot, rel), 'utf8');
    assert.doesNotMatch(src, /import\s*\{[^}]*\bparseEnv\b[^}]*\}\s*from\s*['"]node:util['"]/, rel);
  }

  const help = buildCliHelpText('0.6.0-beta.1');
  assert.match(help, /PkgSteward v0\.6\.0-beta\.1/);
  assert.match(help, /--port/);
  assert.doesNotMatch(help, /--api-port/);
  assert.doesNotMatch(help, /Backend loopback|web \+ API services/);
  assert.doesNotMatch(help, /opt-in startup update check/i);
  assert.match(help, /--no-open/);
  assert.match(help, /npx pkgsteward/);
  assert.ok(help.includes(PKGSTEWARD_DEFAULTS.endpoints.homepageUrl));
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

  // New CLI ergonomics & zero-boot subcommands via bin/pkgsteward.mjs
  const verJsonRun = spawnSync(process.execPath, [binPath, '--version', '--json'], {
    cwd: repoRoot,
    encoding: 'utf8',
    shell: false,
  });
  assert.equal(verJsonRun.status, 0, verJsonRun.stderr);
  const verJson = JSON.parse(verJsonRun.stdout);
  assert.equal(verJson.name, 'pkgsteward');
  assert.equal(verJson.alias, 'pstw');
  assert.equal(verJson.version, rootPkg.version);

  const aliasHelpRun = spawnSync(process.execPath, [binPath, '--help'], {
    cwd: repoRoot,
    env: { ...process.env, PKGSTEWARD_CLI_NAME: 'pstw', PKGSTEWARD_CONSOLE_UI: 'plain' },
    encoding: 'utf8',
    shell: false,
  });
  assert.equal(aliasHelpRun.status, 0, aliasHelpRun.stderr);
  assert.match(aliasHelpRun.stdout, /pstw doctor/);
  assert.match(aliasHelpRun.stdout, /pstw scan/);

  const scanHelpRun = spawnSync(process.execPath, [binPath, 'scan', '--help'], {
    cwd: repoRoot,
    encoding: 'utf8',
    shell: false,
  });
  assert.equal(scanHelpRun.status, 0, scanHelpRun.stderr);
  assert.match(scanHelpRun.stdout, /--depth/);

  const inspectSelfRun = spawnSync(process.execPath, [binPath, 'inspect', '.', '--no-size', '--json'], {
    cwd: repoRoot,
    encoding: 'utf8',
    shell: false,
  });
  assert.equal(inspectSelfRun.status, 0, inspectSelfRun.stderr);
  assert.equal(JSON.parse(inspectSelfRun.stdout).name, 'pkgsteward');

  const scanSelfRun = spawnSync(process.execPath, [binPath, 'scan', 'apps', '--depth', '1', '--no-size', '--json'], {
    cwd: repoRoot,
    encoding: 'utf8',
    shell: false,
  });
  assert.equal(scanSelfRun.status, 0, scanSelfRun.stderr);
  const scannedNames = JSON.parse(scanSelfRun.stdout).projects.map((p) => p.name);
  assert.ok(scannedNames.includes('@pkgsteward/api'));
  assert.ok(scannedNames.includes('@pkgsteward/web'));

  const diskPluginsRun = spawnSync(process.execPath, [binPath, 'disk', 'apps/plugins', '--depth', '2', '--json'], {
    cwd: repoRoot,
    encoding: 'utf8',
    shell: false,
  });
  assert.equal(diskPluginsRun.status, 0, diskPluginsRun.stderr);
  assert.equal(JSON.parse(diskPluginsRun.stdout).readOnly, true);

  const cfgPathRun = spawnSync(process.execPath, [binPath, 'config', 'path', '--data-dir', dataDir], {
    cwd: repoRoot,
    encoding: 'utf8',
    shell: false,
  });
  assert.equal(cfgPathRun.status, 0, cfgPathRun.stderr);
  assert.equal(resolve(cfgPathRun.stdout.trim()), resolve(dataDir));

  const compRun = spawnSync(process.execPath, [binPath, 'completion', 'powershell'], {
    cwd: repoRoot,
    encoding: 'utf8',
    shell: false,
  });
  assert.equal(compRun.status, 0, compRun.stderr);
  assert.match(compRun.stdout, /Register-ArgumentCompleter/);

  const badCmdRun = spawnSync(process.execPath, [binPath, 'doctr'], {
    cwd: repoRoot,
    encoding: 'utf8',
    shell: false,
  });
  assert.equal(badCmdRun.status, 2);
  assert.match(badCmdRun.stderr, /Did you mean "doctor"/);

  const pstwHelpRun = spawnSync(process.execPath, [pstwBinPath, '--help'], {
    cwd: tmpdir(),
    env: { ...process.env, PKGSTEWARD_CONSOLE_UI: 'plain' },
    encoding: 'utf8',
    shell: false,
  });
  assert.equal(pstwHelpRun.status, 0, pstwHelpRun.stderr);
  assert.match(pstwHelpRun.stdout, /pstw clean/);

  const pstwCleanHelpRun = spawnSync(process.execPath, [pstwBinPath, 'clean', '--help'], {
    cwd: tmpdir(),
    encoding: 'utf8',
    shell: false,
  });
  assert.equal(pstwCleanHelpRun.status, 0, pstwCleanHelpRun.stderr);
  assert.match(pstwCleanHelpRun.stdout, /--dry-run/);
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
  cpSync(pstwBinPath, join(fixture, 'bin', 'pstw.mjs'));
  for (const relPath of ['runtime/defaults-loader.mjs', 'runtime/port-resolver.mjs', 'runtime/loopback-browser.mjs', 'runtime/package-manager.mjs', 'runtime/update-check.mjs', 'runtime/self-update.mjs', 'cli/console-ui.mjs', 'cli/setup-wizard.mjs', 'cli/cli-workspace.mjs', 'cli/cli-commands.mjs', 'cli/cli-clean.mjs']) {
    const dst = join(fixture, 'scripts', relPath);
    mkdirSync(dirname(dst), { recursive: true });
    cpSync(join(repoRoot, 'scripts', relPath), dst);
  }
  mkdirSync(join(fixture, 'api', 'dist', 'config'), { recursive: true });
  mkdirSync(join(fixture, 'plugins', 'lib'), { recursive: true });
  cpSync(join(repoRoot, 'apps', 'api', 'src', 'config', 'pkgsteward.defaults.json'), join(fixture, 'api', 'dist', 'config', 'pkgsteward.defaults.json'));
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
  pluginsHarnessDir: process.env.PKGSTEWARD_PLUGINS_HARNESS_DIR ?? null,
  launcherManaged: process.env.PKGSTEWARD_LAUNCHER_MANAGED ?? null,
  installMode: process.env.PKGSTEWARD_INSTALL_MODE ?? null,
  hasControlFile: Boolean(process.env.PKGSTEWARD_LAUNCHER_CONTROL_FILE),
  hasLauncherToken: Boolean(process.env.PKGSTEWARD_LAUNCHER_TOKEN)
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
  nodeEnv: process.env.NODE_ENV,
  hasLauncherToken: Boolean(process.env.PKGSTEWARD_LAUNCHER_TOKEN)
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
  assert.equal(apiEnv.launcherManaged, '1');
  assert.equal(apiEnv.installMode, 'global');
  assert.equal(apiEnv.hasControlFile, true);
  assert.equal(apiEnv.hasLauncherToken, true);

  assert.deepEqual(webEnv.argv, ['start', '-p', String(webPort), '-H', FIXED_LOOPBACK_HOST]);
  assert.equal(webEnv.host, FIXED_LOOPBACK_HOST);
  assert.equal(webEnv.port, String(webPort));
  assert.equal(webEnv.apiBaseUrl, `http://${FIXED_LOOPBACK_HOST}:${apiPort}/api/v1`);
  assert.equal(webEnv.nodeEnv, 'production');
  assert.equal(webEnv.hasLauncherToken, false);
  assert.match(stdout, new RegExp(`Ready: http://127\\.0\\.0\\.1:${webPort}`));
  assert.match(stdout, /Update available: v0\.6\.0-beta\.1 -> v0\.6\.0-beta\.2/);
  assert.match(stdout, /npx pkgsteward@beta/);
});

test('bin/pkgsteward.mjs suppresses routine post-ready stdout in production while forwarding stderr, crash flush, dev mode, and verbose runs', async (t) => {
  const createPackagedFixture = (name) => {
    const fixture = makeTempDir(t, `pkgsteward-quiet-${name}-`);
    mkdirSync(join(fixture, 'bin'), { recursive: true });
    mkdirSync(join(fixture, 'scripts'), { recursive: true });
    mkdirSync(join(fixture, 'api', 'dist', 'config'), { recursive: true });
    mkdirSync(join(fixture, 'web', '.next'), { recursive: true });
    mkdirSync(join(fixture, 'plugins', 'lib'), { recursive: true });
    mkdirSync(join(fixture, 'node_modules', 'next', 'dist', 'bin'), { recursive: true });

    cpSync(binPath, join(fixture, 'bin', 'pkgsteward.mjs'));
    cpSync(pstwBinPath, join(fixture, 'bin', 'pstw.mjs'));
    for (const relPath of ['runtime/defaults-loader.mjs', 'runtime/port-resolver.mjs', 'runtime/loopback-browser.mjs', 'runtime/package-manager.mjs', 'runtime/update-check.mjs', 'runtime/self-update.mjs', 'cli/console-ui.mjs', 'cli/setup-wizard.mjs', 'cli/cli-workspace.mjs', 'cli/cli-commands.mjs', 'cli/cli-clean.mjs']) {
      const dst = join(fixture, 'scripts', relPath);
      mkdirSync(dirname(dst), { recursive: true });
      cpSync(join(repoRoot, 'scripts', relPath), dst);
    }
    cpSync(join(repoRoot, 'apps', 'api', 'src', 'config', 'pkgsteward.defaults.json'), join(fixture, 'api', 'dist', 'config', 'pkgsteward.defaults.json'));
    cpSync(join(repoRoot, 'apps', 'plugins', 'lib', 'data-dir.mjs'), join(fixture, 'plugins', 'lib', 'data-dir.mjs'));
    cpSync(join(repoRoot, 'apps', 'plugins', 'lib', 'manifest-validator.mjs'), join(fixture, 'plugins', 'lib', 'manifest-validator.mjs'));
    writeFileSync(join(fixture, 'package.json'), JSON.stringify({ name: 'pkgsteward', version: '0.6.0-beta.1' }));
    writeFileSync(join(fixture, 'web', '.next', 'BUILD_ID'), 'stub-build');

    writeFileSync(
      join(fixture, 'api', 'dist', 'main.js'),
      `'use strict';
console.log('Application is running on: http://127.0.0.1:' + process.env.PORT + '/api/v1');
const t1 = setInterval(() => console.log('[Nest] LOG [HTTP] GET /api/v1/settings -> 200 | 1ms'), 25);
t1.unref();
if (process.env.TEST_EMIT_STDERR === '1') {
  setTimeout(() => console.error('ERR_CRITICAL_BACKEND_STDERR'), 40);
}
setInterval(() => {}, 1000);
`,
    );

    writeFileSync(
      join(fixture, 'node_modules', 'next', 'dist', 'bin', 'next'),
      `'use strict';
console.log('Local: http://127.0.0.1:' + process.env.PORT);
console.log('Ready in 10ms');
setTimeout(() => console.log('Running next.config.ts took 905ms'), 20);
if (process.env.TEST_CRASH_AFTER_READY === '1') {
  setTimeout(() => {
    console.log('BUFFERED_CRASH_CONTEXT');
    process.exit(9);
  }, 60);
} else {
  setInterval(() => {}, 1000);
}
`,
    );

    const interruptPreload = join(fixture, 'interrupt.cjs');
    writeFileSync(
      interruptPreload,
      `const { stripVTControlCharacters } = require('node:util');
const write = process.stdout.write.bind(process.stdout);
let captured = '';
let sent = false;
const marker = process.env.TEST_READY_MARKER || 'PkgSteward Live';
const delayMs = Number(process.env.TEST_INTERRUPT_DELAY_MS || '140');
process.stdout.write = function (chunk, ...args) {
  const ok = write(chunk, ...args);
  captured += stripVTControlCharacters(String(chunk));
  if (!sent && captured.includes(marker)) {
    sent = true;
    setTimeout(() => process.emit('SIGINT'), delayMs);
  }
  return ok;
};
`,
    );
    return { fixture, interruptPreload };
  };

  const findPair = async () => {
    for (let base = 44200; base < 45000; base += 2) {
      const a = await probePortAvailable(base);
      const b = await probePortAvailable(base + 1);
      if (a.available && b.available) return { webPort: base, apiPort: base + 1 };
    }
    throw new Error('Expected free loopback port pair');
  };

  // 1. Branded production: suppresses internal service split/ports and routine runtime stdout while forwarding stderr
  {
    const { fixture, interruptPreload } = createPackagedFixture('branded-prod');
    const dataDir = makeTempDir(t, 'pkgsteward-quiet-data-1-');
    const { webPort, apiPort } = await findPair();
    const res = spawnSync(
      process.execPath,
      ['--require', interruptPreload, join(fixture, 'bin', 'pkgsteward.mjs'), '--port', String(webPort), '--api-port', String(apiPort), '--no-open'],
      {
        cwd: tmpdir(),
        env: {
          ...process.env,
          PKGSTEWARD_CONSOLE_UI: 'branded',
          PKGSTEWARD_NO_UPDATE_CHECK: '1',
          PKGSTEWARD_STARTUP_TIMEOUT_MS: '10000',
          PKGSTEWARD_DATA_DIR: dataDir,
          WT_SESSION: '1',
          COLUMNS: '96',
          TEST_EMIT_STDERR: '1',
        },
        encoding: 'utf8',
        timeout: 10000,
      },
    );
    assert.equal(res.status, 0, res.stderr);
    assert.ok(res.stdout.includes('PkgSteward Live'));
    assert.ok(res.stdout.includes('Workspace ready'));
    assert.ok(res.stdout.includes('APP'));
    assert.ok(res.stdout.includes(`http://127.0.0.1:${webPort}`));
    assert.doesNotMatch(res.stdout, new RegExp(String(apiPort)));
    assert.doesNotMatch(res.stdout, /\/api\/v1/);
    assert.doesNotMatch(res.stdout, /Backend service|Web interface/i);
    assert.doesNotMatch(res.stdout, /LOG \[HTTP\]/);
    assert.doesNotMatch(res.stdout, /Running next\.config\.ts/);
    assert.match(res.stderr, /ERR_CRITICAL_BACKEND_STDERR/);
  }

  // 2. Plain production: hides internal service split/ports AND flushes post-ready buffer on unexpected crash
  {
    const { fixture, interruptPreload } = createPackagedFixture('plain-prod');
    const dataDir = makeTempDir(t, 'pkgsteward-quiet-data-2-');
    const pair1 = await findPair();
    const plainOk = spawnSync(
      process.execPath,
      ['--require', interruptPreload, join(fixture, 'bin', 'pkgsteward.mjs'), '--port', String(pair1.webPort), '--api-port', String(pair1.apiPort), '--no-open'],
      {
        cwd: tmpdir(),
        env: {
          ...process.env,
          PKGSTEWARD_CONSOLE_UI: 'plain',
          PKGSTEWARD_NO_UPDATE_CHECK: '1',
          PKGSTEWARD_STARTUP_TIMEOUT_MS: '10000',
          PKGSTEWARD_DATA_DIR: dataDir,
          TEST_READY_MARKER: '[pkgsteward] Ready:',
        },
        encoding: 'utf8',
        timeout: 10000,
      },
    );
    assert.equal(plainOk.status, 0, plainOk.stderr);
    assert.match(plainOk.stdout, /\[pkgsteward\] Ready:/);
    assert.doesNotMatch(plainOk.stdout, new RegExp(String(pair1.apiPort)));
    assert.doesNotMatch(plainOk.stdout, /Backend service|Web interface|\/api\/v1/);
    assert.doesNotMatch(plainOk.stdout, /LOG \[HTTP\]/);
    assert.doesNotMatch(plainOk.stdout, /Running next\.config\.ts/);

    const pair2 = await findPair();
    const crashRes = spawnSync(
      process.execPath,
      [join(fixture, 'bin', 'pkgsteward.mjs'), '--port', String(pair2.webPort), '--api-port', String(pair2.apiPort), '--no-open'],
      {
        cwd: tmpdir(),
        env: {
          ...process.env,
          PKGSTEWARD_CONSOLE_UI: 'plain',
          PKGSTEWARD_NO_UPDATE_CHECK: '1',
          PKGSTEWARD_STARTUP_TIMEOUT_MS: '10000',
          PKGSTEWARD_DATA_DIR: dataDir,
          TEST_CRASH_AFTER_READY: '1',
        },
        encoding: 'utf8',
        timeout: 10000,
      },
    );
    assert.equal(crashRes.status, 9);
    assert.match(crashRes.stdout, /BUFFERED_CRASH_CONTEXT/);
    assert.match(crashRes.stderr, /PkgSteward stopped unexpectedly \(exit code 9\)/);
    assert.doesNotMatch(crashRes.stderr, /Backend service|Web interface/);
  }

  // 2b. Headless Linux skips xdg-open automatically when --no-open is omitted
  {
    const { fixture, interruptPreload } = createPackagedFixture('headless-linux');
    const dataDir = makeTempDir(t, 'pkgsteward-quiet-data-2b-');
    const openerPreload = join(fixture, 'headless-opener.cjs');
    const openerLog = join(fixture, 'opener.log');
    writeFileSync(
      openerPreload,
      `const cp = require('node:child_process');
const fs = require('node:fs');
const { syncBuiltinESMExports } = require('node:module');
Object.defineProperty(process, 'platform', { value: 'linux', configurable: true });
const origSpawn = cp.spawn;
cp.spawn = function (cmd, args, opts) {
  if (['explorer.exe', 'open', 'xdg-open'].includes(cmd)) {
    fs.appendFileSync(${JSON.stringify(openerLog)}, JSON.stringify({ cmd, args }) + '\\n');
  }
  return origSpawn.call(this, cmd, args, opts);
};
syncBuiltinESMExports();
`,
    );
    writeFileSync(openerLog, '');
    const pair2b = await findPair();
    const headlessRes = spawnSync(
      process.execPath,
      ['--require', openerPreload, '--require', interruptPreload, join(fixture, 'bin', 'pkgsteward.mjs'), '--port', String(pair2b.webPort), '--api-port', String(pair2b.apiPort)],
      {
        cwd: tmpdir(),
        env: {
          ...process.env,
          PKGSTEWARD_CONSOLE_UI: 'plain',
          PKGSTEWARD_NO_UPDATE_CHECK: '1',
          PKGSTEWARD_STARTUP_TIMEOUT_MS: '10000',
          PKGSTEWARD_DATA_DIR: dataDir,
          DISPLAY: '',
          WAYLAND_DISPLAY: '',
          TEST_READY_MARKER: '[pkgsteward] Ready:',
        },
        encoding: 'utf8',
        timeout: 10000,
      },
    );
    assert.equal(headlessRes.status, 0, headlessRes.stderr);
    assert.equal(readFileSync(openerLog, 'utf8'), '');
    assert.match(headlessRes.stdout, new RegExp(`Headless Linux session detected — open http://127\\.0\\.0\\.1:${pair2b.webPort}/ in your browser\\.`));
  }

  // 3. --mode development and PKGSTEWARD_VERBOSE=1 both stream runtime stdout and expose internal service URLs
  for (const [label, extraArgs, extraEnv] of [
    ['dev-mode', ['--mode', 'development'], {}],
    ['verbose-env', [], { PKGSTEWARD_VERBOSE: '1' }],
  ]) {
    const { fixture, interruptPreload } = createPackagedFixture(label);
    const dataDir = makeTempDir(t, `pkgsteward-quiet-data-${label}-`);
    const { webPort, apiPort } = await findPair();
    const res = spawnSync(
      process.execPath,
      ['--require', interruptPreload, join(fixture, 'bin', 'pkgsteward.mjs'), '--port', String(webPort), '--api-port', String(apiPort), '--no-open', ...extraArgs],
      {
        cwd: tmpdir(),
        env: {
          ...process.env,
          PKGSTEWARD_CONSOLE_UI: 'branded',
          PKGSTEWARD_NO_UPDATE_CHECK: '1',
          PKGSTEWARD_STARTUP_TIMEOUT_MS: '10000',
          PKGSTEWARD_DATA_DIR: dataDir,
          WT_SESSION: '1',
          COLUMNS: '96',
          ...extraEnv,
        },
        encoding: 'utf8',
        timeout: 10000,
      },
    );
    assert.equal(res.status, 0, `${label}: ${res.stderr}`);
    assert.match(res.stdout, new RegExp(`http://127\\.0\\.0\\.1:${apiPort}/api/v1`), label);
    assert.match(res.stdout, /LOG \[HTTP\]/, label);
    assert.match(res.stdout, /Running next\.config\.ts/, label);
  }
});

test('bin/pkgsteward.mjs handles exit code 75 control requests securely and rejects tampered tokens', async (t) => {
  const createRestartFixture = (name, mode) => {
    const fixture = makeTempDir(t, `pkgsteward-r75-${name}-`);
    mkdirSync(join(fixture, 'bin'), { recursive: true });
    mkdirSync(join(fixture, 'scripts'), { recursive: true });
    mkdirSync(join(fixture, 'api', 'dist', 'config'), { recursive: true });
    mkdirSync(join(fixture, 'web', '.next'), { recursive: true });
    mkdirSync(join(fixture, 'plugins', 'lib'), { recursive: true });
    mkdirSync(join(fixture, 'node_modules', 'next', 'dist', 'bin'), { recursive: true });

    cpSync(binPath, join(fixture, 'bin', 'pkgsteward.mjs'));
    cpSync(pstwBinPath, join(fixture, 'bin', 'pstw.mjs'));
    for (const relPath of ['runtime/defaults-loader.mjs', 'runtime/port-resolver.mjs', 'runtime/loopback-browser.mjs', 'runtime/package-manager.mjs', 'runtime/update-check.mjs', 'runtime/self-update.mjs', 'cli/console-ui.mjs', 'cli/setup-wizard.mjs', 'cli/cli-workspace.mjs', 'cli/cli-commands.mjs', 'cli/cli-clean.mjs']) {
      const dst = join(fixture, 'scripts', relPath);
      mkdirSync(dirname(dst), { recursive: true });
      cpSync(join(repoRoot, 'scripts', relPath), dst);
    }
    cpSync(join(repoRoot, 'apps', 'api', 'src', 'config', 'pkgsteward.defaults.json'), join(fixture, 'api', 'dist', 'config', 'pkgsteward.defaults.json'));
    cpSync(join(repoRoot, 'apps', 'plugins', 'lib', 'data-dir.mjs'), join(fixture, 'plugins', 'lib', 'data-dir.mjs'));
    cpSync(join(repoRoot, 'apps', 'plugins', 'lib', 'manifest-validator.mjs'), join(fixture, 'plugins', 'lib', 'manifest-validator.mjs'));
    writeFileSync(join(fixture, 'package.json'), JSON.stringify({ name: 'pkgsteward', version: '0.6.0-beta.2' }));
    writeFileSync(join(fixture, 'web', '.next', 'BUILD_ID'), 'stub-build');

    writeFileSync(
      join(fixture, 'api', 'dist', 'main.js'),
      `'use strict';
const { mkdirSync, writeFileSync } = require('node:fs');
const { dirname } = require('node:path');
console.log('Application is running on: http://127.0.0.1:' + process.env.PORT + '/api/v1');
setTimeout(() => {
  const ctrl = process.env.PKGSTEWARD_LAUNCHER_CONTROL_FILE;
  mkdirSync(dirname(ctrl), { recursive: true });
  writeFileSync(ctrl, JSON.stringify({
    token: ${mode === 'valid' ? 'process.env.PKGSTEWARD_LAUNCHER_TOKEN' : "'tampered-token'"},
    action: 'self-update',
    installMode: process.env.PKGSTEWARD_INSTALL_MODE || 'global',
    packageName: 'pkgsteward',
    currentVersion: '0.6.0-beta.2',
    targetVersion: '0.6.0-beta.3',
    channel: 'beta',
    webPort: Number(process.env.PKGSTEWARD_LAUNCHER_WEB_PORT),
    apiPort: Number(process.env.PKGSTEWARD_LAUNCHER_API_PORT),
  }));
  process.exit(75);
}, 120);
`,
    );

    writeFileSync(
      join(fixture, 'node_modules', 'next', 'dist', 'bin', 'next'),
      `'use strict';
console.log('Local: http://127.0.0.1:' + process.env.PORT);
console.log('Ready in 10ms');
setInterval(() => {}, 1000);
`,
    );
    return fixture;
  };

  const findPair = async () => {
    for (let base = 44600; base < 45200; base += 2) {
      const a = await probePortAvailable(base);
      const b = await probePortAvailable(base + 1);
      if (a.available && b.available) return { webPort: base, apiPort: base + 1 };
    }
    throw new Error('Expected free loopback port pair');
  };

  // Valid token stops web cleanly without crash banner and enters self-update path (blocked before network by untrusted registry check)
  {
    const fixture = createRestartFixture('valid', 'valid');
    const dataDir = makeTempDir(t, 'pkgsteward-r75-data-v-');
    const { webPort, apiPort } = await findPair();
    const res = spawnSync(
      process.execPath,
      [join(fixture, 'bin', 'pkgsteward.mjs'), '--port', String(webPort), '--api-port', String(apiPort), '--no-open'],
      {
        cwd: tmpdir(),
        env: {
          ...process.env,
          PKGSTEWARD_CONSOLE_UI: 'plain',
          PKGSTEWARD_NO_UPDATE_CHECK: '1',
          PKGSTEWARD_STARTUP_TIMEOUT_MS: '10000',
          PKGSTEWARD_DATA_DIR: dataDir,
          PKGSTEWARD_SELF_UPDATE_REGISTRY: 'https://untrusted.invalid.test',
        },
        encoding: 'utf8',
        timeout: 10000,
      },
    );
    assert.equal(res.status, 1, res.stderr);
    assert.match(res.stdout, /Stopping PkgSteward to apply update v0\.6\.0-beta\.3/);
    assert.doesNotMatch(res.stderr, /stopped unexpectedly \(exit code 75\)/);
    assert.match(res.stderr, /Untrusted registry host/);
    assert.equal(existsSync(join(dataDir, 'cache')), true);
  }

  // Tampered token rejects exit 75 as an unexpected stop and unlinks control file
  {
    const fixture = createRestartFixture('tamper', 'tampered');
    const dataDir = makeTempDir(t, 'pkgsteward-r75-data-t-');
    const { webPort, apiPort } = await findPair();
    const res = spawnSync(
      process.execPath,
      [join(fixture, 'bin', 'pkgsteward.mjs'), '--port', String(webPort), '--api-port', String(apiPort), '--no-open'],
      {
        cwd: tmpdir(),
        env: {
          ...process.env,
          PKGSTEWARD_CONSOLE_UI: 'plain',
          PKGSTEWARD_NO_UPDATE_CHECK: '1',
          PKGSTEWARD_STARTUP_TIMEOUT_MS: '10000',
          PKGSTEWARD_DATA_DIR: dataDir,
        },
        encoding: 'utf8',
        timeout: 10000,
      },
    );
    assert.equal(res.status, 75, res.stderr);
    assert.match(res.stderr, /PkgSteward stopped unexpectedly \(exit code 75\)/);
    assert.doesNotMatch(res.stdout, /Stopping PkgSteward to apply update/);
  }
});
