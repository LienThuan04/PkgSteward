import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  buildSelfUpdateInvocation,
  detectGlobalPrefixFromPkgRoot,
  detectInstallMode,
  executeSelfUpdateAndRespawn,
  isValidPackageName,
  isValidStrictSemver,
  readAndConsumeRestartRequest,
  resolveBundledNpmCli,
  validateSelfUpdateRegistry,
} from './self-update.mjs';

function makeTempDir(t, prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

test('detectInstallMode distinguishes dev, npx/dlx, and global packaged layouts', (t) => {
  assert.equal(detectInstallMode(null), 'dev');
  assert.equal(detectInstallMode({ kind: 'monorepo', pkgRoot: tmpdir() }), 'dev');

  const base = makeTempDir(t, 'pkgsteward-mode-');
  const npxRoot = join(base, '_npx', '12345', 'node_modules', 'pkgsteward');
  const dlxRoot = join(base, 'pnpm-dlx', 'abc', 'node_modules', 'pkgsteward');
  const bunxCacheRoot = join(base, '.bun', 'install', 'cache', 'pkgsteward@0.6.0-beta.4');
  const bunxDirRoot = join(base, 'bunx-1000-pkgsteward', 'node_modules', 'pkgsteward');
  const globalRoot = join(base, 'global-prefix', 'node_modules', 'pkgsteward');
  for (const dir of [npxRoot, dlxRoot, bunxCacheRoot, bunxDirRoot, globalRoot]) mkdirSync(dir, { recursive: true });

  assert.equal(detectInstallMode({ kind: 'packaged', pkgRoot: npxRoot }), 'npx');
  assert.equal(detectInstallMode({ kind: 'packaged', pkgRoot: dlxRoot }), 'npx');
  assert.equal(detectInstallMode({ kind: 'packaged', pkgRoot: bunxCacheRoot }), 'npx');
  assert.equal(detectInstallMode({ kind: 'packaged', pkgRoot: bunxDirRoot }), 'npx');
  assert.equal(detectInstallMode({ kind: 'packaged', pkgRoot: globalRoot }), 'global');
});

test('detectGlobalPrefixFromPkgRoot extracts Windows and POSIX global prefixes cleanly', () => {
  assert.equal(
    detectGlobalPrefixFromPkgRoot('C:\\Users\\dev\\AppData\\Roaming\\npm\\node_modules\\pkgsteward', 'pkgsteward', 'win32'),
    'C:\\Users\\dev\\AppData\\Roaming\\npm',
  );
  assert.equal(
    detectGlobalPrefixFromPkgRoot('D:\\prefix\\node_modules\\@scope\\pkgsteward', '@scope/pkgsteward', 'win32'),
    'D:\\prefix',
  );
  assert.equal(
    detectGlobalPrefixFromPkgRoot('/home/dev/.nvm/versions/node/v24.0.0/lib/node_modules/pkgsteward', 'pkgsteward', 'linux'),
    '/home/dev/.nvm/versions/node/v24.0.0',
  );
  assert.equal(
    detectGlobalPrefixFromPkgRoot('/home/dev/custom/node_modules/@scope/pkgsteward', '@scope/pkgsteward', 'linux'),
    '/home/dev/custom',
  );
  assert.equal(
    detectGlobalPrefixFromPkgRoot('/some/random/dir/pkgsteward', 'pkgsteward', 'linux'),
    null,
  );
  assert.equal(
    detectGlobalPrefixFromPkgRoot(
      '/home/dev/.local/share/pnpm/global/5/node_modules/.pnpm/pkgsteward@0.6.0/node_modules/pkgsteward',
      'pkgsteward',
      'linux',
    ),
    null,
  );
});

test('validators enforce strict package names, SemVer, and trusted registries', () => {
  assert.equal(isValidPackageName('pkgsteward'), true);
  assert.equal(isValidPackageName('@lienthuan04/pkgsteward'), true);
  assert.equal(isValidPackageName('pkgsteward;rm -rf /'), false);
  assert.equal(isValidPackageName('../pkg'), false);

  assert.equal(isValidStrictSemver('0.6.0-beta.3'), true);
  assert.equal(isValidStrictSemver('1.2.3'), true);
  assert.equal(isValidStrictSemver('0.6.0-beta.3 && calc'), false);
  assert.equal(isValidStrictSemver('file:./evil.tgz'), false);

  assert.equal(validateSelfUpdateRegistry(undefined), null);
  assert.equal(validateSelfUpdateRegistry('https://registry.npmjs.org/'), 'https://registry.npmjs.org');
  assert.equal(validateSelfUpdateRegistry('http://127.0.0.1:4873/'), 'http://127.0.0.1:4873');
  assert.throws(() => validateSelfUpdateRegistry('https://registry.npmjs.org/subpath'), /clean origin/);
  assert.throws(() => validateSelfUpdateRegistry('http://127.0.0.1:4873/prefix'), /clean origin/);
  assert.throws(() => validateSelfUpdateRegistry('https://npmjs.com'), /Untrusted/);
  assert.throws(() => validateSelfUpdateRegistry('https://github.com'), /Untrusted/);
  assert.throws(() => validateSelfUpdateRegistry('http://evil.example:4873'), /loopback/);
  assert.throws(() => validateSelfUpdateRegistry('https://evil.example'), /Untrusted/);
  assert.throws(() => validateSelfUpdateRegistry('https://user:pass@registry.npmjs.org'), /credentials/);
});

test('resolveBundledNpmCli and buildSelfUpdateInvocation construct non-shell args cleanly', (t) => {
  // 1. Native host filesystem test (exercises real lstatSync on Linux, macOS, and Windows)
  const root = makeTempDir(t, 'pkgsteward-npmcli-');
  const hostNode = join(root, 'host', process.platform === 'win32' ? 'node.exe' : 'node');
  const hostNpmCli = join(root, 'host', 'node_modules', 'npm', 'bin', 'npm-cli.js');
  mkdirSync(join(root, 'host', 'node_modules', 'npm', 'bin'), { recursive: true });
  writeFileSync(hostNpmCli, '');

  const resolvedHost = resolveBundledNpmCli(hostNode, 'npm');
  assert.equal(resolvedHost.command, hostNode);
  assert.deepEqual(resolvedHost.prefixArgs, [hostNpmCli]);
  assert.equal(resolvedHost.usesNodeScript, true);

  // 2. Cross-platform win32 simulation (works identically on Linux/macOS/Windows CI runners)
  const winNode = 'C:\\node\\node.exe';
  const winNpmCli = 'C:\\node\\node_modules\\npm\\bin\\npm-cli.js';
  const winPkgRoot = 'C:\\prefix\\node_modules\\pkgsteward';
  const pathNpxCli = 'C:\\volta-node\\node_modules\\npm\\bin\\npx-cli.js';
  const execNpmCli = 'C:\\alt-npm\\node_modules\\npm\\bin\\npm-cli.js';
  const virtualFiles = new Set([winNpmCli, pathNpxCli, execNpmCli].map((p) => p.toLowerCase()));
  const existsWin = (candidate) => virtualFiles.has(candidate.toLowerCase());

  const resolvedWin = resolveBundledNpmCli(winNode, 'npm', 'win32', existsWin, {});
  assert.equal(resolvedWin.command, winNode);
  assert.deepEqual(resolvedWin.prefixArgs, [winNpmCli]);
  assert.equal(resolvedWin.usesNodeScript, true);

  const resolvedExecPath = resolveBundledNpmCli(
    'C:\\missing-node\\node.exe',
    'npm',
    'win32',
    existsWin,
    { npm_execpath: execNpmCli },
  );
  assert.deepEqual(resolvedExecPath.prefixArgs, [execNpmCli]);

  const invGlobal = buildSelfUpdateInvocation({
    installMode: 'global',
    packageName: 'pkgsteward',
    targetVersion: '0.6.0-beta.3',
    pkgRoot: winPkgRoot,
    webPort: 24690,
    apiPort: 24691,
    env: {},
    platform: 'win32',
    nodeExecPath: winNode,
    exists: existsWin,
  });
  assert.equal(invGlobal.command, winNode);
  assert.deepEqual(invGlobal.args, [
    winNpmCli,
    'install',
    '-g',
    '--prefix',
    'C:\\prefix',
    'pkgsteward@0.6.0-beta.3',
  ]);
  assert.equal(
    invGlobal.respawnCandidates[0],
    'C:\\prefix\\node_modules\\pkgsteward\\bin\\pkgsteward.mjs',
  );
  assert.deepEqual(invGlobal.respawnArgs, ['--port', '24690', '--api-port', '24691', '--no-open']);

  // Windows PATH resolution runs via node.exe (never shell .cmd)
  const invWinPathNpx = buildSelfUpdateInvocation({
    installMode: 'npx',
    packageName: '@lienthuan04/pkgsteward',
    targetVersion: '0.6.0-beta.3',
    pkgRoot: winPkgRoot,
    webPort: 24680,
    apiPort: 24681,
    env: {
      PATH: 'C:\\volta-node',
      PKGSTEWARD_SELF_UPDATE_REGISTRY: 'http://127.0.0.1:4873',
    },
    platform: 'win32',
    nodeExecPath: 'C:\\missing-node\\node.exe',
    exists: existsWin,
  });
  assert.equal(invWinPathNpx.command, 'C:\\missing-node\\node.exe');
  assert.deepEqual(invWinPathNpx.args, [
    pathNpxCli,
    '--yes',
    '--prefer-online',
    '--registry',
    'http://127.0.0.1:4873',
    '--package=@lienthuan04/pkgsteward@0.6.0-beta.3',
    '--',
    'pkgsteward',
    '--port',
    '24680',
    '--api-port',
    '24681',
    '--no-open',
  ]);

  // Missing JS entrypoint on Windows fails fast instead of spawning .cmd with shell: false
  assert.throws(
    () =>
      buildSelfUpdateInvocation({
        installMode: 'npx',
        packageName: 'pkgsteward',
        targetVersion: '0.6.0-beta.3',
        pkgRoot: winPkgRoot,
        webPort: 24680,
        apiPort: 24681,
        env: {},
        platform: 'win32',
        nodeExecPath: winNode,
        exists: () => false,
      }),
    /Could not locate Node-based npx-cli\.js/,
  );

  // POSIX falls back cleanly to npx with scoped --package forwarding
  const invPosixNpx = buildSelfUpdateInvocation({
    installMode: 'npx',
    packageName: 'pkgsteward',
    targetVersion: '0.6.0-beta.3',
    pkgRoot: '/opt/prefix/node_modules/pkgsteward',
    webPort: 24680,
    apiPort: 24681,
    env: { PKGSTEWARD_SELF_UPDATE_REGISTRY: 'http://127.0.0.1:4873' },
    platform: 'linux',
    nodeExecPath: '/usr/local/bin/node',
    exists: () => false,
  });
  assert.equal(invPosixNpx.command, 'npx');
  assert.deepEqual(invPosixNpx.args, [
    '--yes',
    '--prefer-online',
    '--registry',
    'http://127.0.0.1:4873',
    '--package=pkgsteward@0.6.0-beta.3',
    '--',
    'pkgsteward',
    '--port',
    '24680',
    '--api-port',
    '24681',
    '--no-open',
  ]);

  // Global installs owned by pnpm or yarn instruct the owning package manager instead of calling npm install -g
  assert.throws(
    () =>
      buildSelfUpdateInvocation({
        installMode: 'global',
        packageName: 'pkgsteward',
        targetVersion: '0.6.0-beta.5',
        pkgRoot: '/home/dev/.local/share/pnpm/global/5/node_modules/.pnpm/pkgsteward@0.6.0/node_modules/pkgsteward',
        webPort: 24680,
        apiPort: 24681,
        env: {},
        platform: 'linux',
        nodeExecPath: '/usr/local/bin/node',
        exists: () => false,
      }),
    /pnpm add -g pkgsteward@0\.6\.0-beta\.5/,
  );

  assert.throws(
    () =>
      buildSelfUpdateInvocation({
        installMode: 'global',
        packageName: 'pkgsteward',
        targetVersion: '0.6.0-beta.5',
        pkgRoot: '/home/dev/.config/yarn/global/node_modules/pkgsteward',
        webPort: 24680,
        apiPort: 24681,
        env: {},
        platform: 'linux',
        nodeExecPath: '/usr/local/bin/node',
        exists: () => false,
      }),
    /yarn global add pkgsteward@0\.6\.0-beta\.5/,
  );
});

test('readAndConsumeRestartRequest verifies token, validates payload, unlinks once, and rejects symlinks/tampering', (t) => {
  const dir = makeTempDir(t, 'pkgsteward-ctrl-');
  const controlFilePath = join(dir, 'restart.json');

  assert.equal(readAndConsumeRestartRequest({ controlFilePath, expectedToken: 'tok' }).ok, false);

  writeFileSync(
    controlFilePath,
    JSON.stringify({
      token: 'secret-token-123',
      action: 'self-update',
      installMode: 'global',
      packageName: 'pkgsteward',
      currentVersion: '0.6.0-beta.2',
      targetVersion: '0.6.0-beta.3',
      channel: 'beta',
      webPort: 24690,
      apiPort: 24691,
    }),
  );

  // Wrong token consumes & rejects cleanly
  const badTok = readAndConsumeRestartRequest({ controlFilePath, expectedToken: 'wrong' });
  assert.equal(badTok.ok, false);
  assert.equal(badTok.reason, 'invalid-token');

  // Re-write and consume validly
  writeFileSync(
    controlFilePath,
    JSON.stringify({
      token: 'secret-token-123',
      action: 'self-update',
      installMode: 'global',
      packageName: 'pkgsteward',
      currentVersion: '0.6.0-beta.2',
      targetVersion: '0.6.0-beta.3',
      channel: 'beta',
      webPort: 24690,
      apiPort: 24691,
    }),
  );
  const okRes = readAndConsumeRestartRequest({ controlFilePath, expectedToken: 'secret-token-123' });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.request.targetVersion, '0.6.0-beta.3');
  assert.equal(readAndConsumeRestartRequest({ controlFilePath, expectedToken: 'secret-token-123' }).ok, false);

  // Reject unsafe semver
  writeFileSync(
    controlFilePath,
    JSON.stringify({
      token: 'secret-token-123',
      action: 'self-update',
      installMode: 'global',
      packageName: 'pkgsteward',
      targetVersion: 'file:./bad.tgz',
      webPort: 24690,
      apiPort: 24691,
    }),
  );
  assert.equal(readAndConsumeRestartRequest({ controlFilePath, expectedToken: 'secret-token-123' }).ok, false);

  // Reject symlinks (including dangling) & symlinked parent dir if OS allows creation
  const realTarget = join(dir, 'outside.json');
  writeFileSync(realTarget, '{}');
  let symOk = false;
  try {
    symlinkSync(realTarget, controlFilePath);
    symOk = true;
  } catch {
    // Unprivileged Windows host may disallow symlinks.
  }
  if (symOk) {
    const symRes = readAndConsumeRestartRequest({ controlFilePath, expectedToken: 'secret-token-123' });
    assert.equal(symRes.ok, false);
    assert.equal(symRes.reason, 'symlink-or-nonfile');

    const danglingTarget = join(dir, 'missing-target.json');
    symlinkSync(danglingTarget, controlFilePath);
    const danglingRes = readAndConsumeRestartRequest({ controlFilePath, expectedToken: 'secret-token-123' });
    assert.equal(danglingRes.ok, false);
    assert.equal(danglingRes.reason, 'symlink-or-nonfile');

    const symParentDir = join(dir, 'sym-cache');
    symlinkSync(dir, symParentDir, 'junction');
    const parentSymRes = readAndConsumeRestartRequest({
      controlFilePath: join(symParentDir, 'restart.json'),
      expectedToken: 'secret-token-123',
    });
    assert.equal(parentSymRes.ok, false);
    assert.equal(parentSymRes.reason, 'parent-symlink-or-nondir');
  }
});

test('executeSelfUpdateAndRespawn updates global install, strips internal env, and preserves child exit code', async (t) => {
  const root = makeTempDir(t, 'pkgsteward-exec-upd-');
  const pkgRoot = join(root, 'prefix', 'node_modules', 'pkgsteward');
  const newBin = join(pkgRoot, 'bin', 'pkgsteward.mjs');
  mkdirSync(join(pkgRoot, 'bin'), { recursive: true });
  writeFileSync(newBin, '// updated');

  const syncCalls = [];
  const spawnCalls = [];
  const exitCode = await executeSelfUpdateAndRespawn({
    request: {
      installMode: 'global',
      packageName: 'pkgsteward',
      targetVersion: '0.6.0-beta.3',
      webPort: 24690,
      apiPort: 24691,
    },
    layout: { kind: 'packaged', pkgRoot },
    caps: { mode: 'plain', colorLevel: 'none', unicode: false },
    cliName: 'pstw',
    env: {
      PATH: process.env.PATH,
      PKGSTEWARD_LAUNCHER_MANAGED: '1',
      PKGSTEWARD_LAUNCHER_TOKEN: 'secret',
      PKGSTEWARD_LAUNCHER_CONTROL_FILE: join(root, 'ctrl.json'),
    },
    spawnSyncImpl: (cmd, args, opts) => {
      syncCalls.push({ cmd, args, opts });
      return { status: 0 };
    },
    spawnImpl: (cmd, args, opts) => {
      spawnCalls.push({ cmd, args, opts });
      const child = new EventEmitter();
      setTimeout(() => child.emit('close', 0, null), 10);
      return child;
    },
  });

  assert.equal(exitCode, 0);
  assert.equal(syncCalls.length, 1);
  assert.equal(syncCalls[0].opts.shell, false);
  assert.equal(syncCalls[0].opts.env.PKGSTEWARD_LAUNCHER_TOKEN, undefined);
  assert.equal(syncCalls[0].opts.env.PKGSTEWARD_CLI_NAME, 'pstw');
  assert.equal(spawnCalls.length, 1);
  assert.equal(spawnCalls[0].args[0], realpathSync(newBin));
  assert.equal(spawnCalls[0].opts.env.PKGSTEWARD_LAUNCHER_MANAGED, undefined);

  // Install failure returns non-zero without spawning
  const failedCode = await executeSelfUpdateAndRespawn({
    request: {
      installMode: 'global',
      packageName: 'pkgsteward',
      targetVersion: '0.6.0-beta.3',
      webPort: 24690,
      apiPort: 24691,
    },
    layout: { kind: 'packaged', pkgRoot },
    caps: { mode: 'plain', colorLevel: 'none', unicode: false },
    spawnSyncImpl: () => ({ status: 2 }),
    spawnImpl: () => {
      throw new Error('should not respawn when install failed');
    },
  });
  assert.equal(failedCode, 2);
});
