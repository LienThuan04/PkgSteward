import assert from 'node:assert/strict';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  parseSetupArgs,
  parseYesNoAnswer,
  resolveSetupDefaultDataDir,
  runSetupWizard,
  upsertEnvVarInFile,
  validateCustomDataDirForSetup,
  validateScanRootsForSetup,
} from './setup-wizard.mjs';

const scriptsDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(scriptsDir, '..', '..');

function makeTempDir(t, prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

function makeFakeWorkspace(t, { withGit = true } = {}) {
  const dir = makeTempDir(t, 'pkgsteward-wiz-root-');
  mkdirSync(join(dir, 'apps', 'plugins', 'packages', 'wallpaper-engine'), { recursive: true });
  mkdirSync(join(dir, 'apps', 'plugins', 'packages', 'nordic-frost-theme'), { recursive: true });
  mkdirSync(join(dir, 'apps', 'plugins', 'lib'), { recursive: true });
  mkdirSync(join(dir, 'apps', 'plugins', 'cli'), { recursive: true });
  mkdirSync(join(dir, 'apps', 'api'), { recursive: true });
  if (withGit) mkdirSync(join(dir, '.git'), { recursive: true });

  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'pkgsteward', version: '0.5.0-alpha' }));
  cpSync(join(repoRoot, 'apps', 'plugins', 'catalog.json'), join(dir, 'apps', 'plugins', 'catalog.json'));
  for (const pkg of ['wallpaper-engine', 'nordic-frost-theme']) {
    cpSync(
      join(repoRoot, 'apps', 'plugins', 'packages', pkg),
      join(dir, 'apps', 'plugins', 'packages', pkg),
      { recursive: true },
    );
  }
  return dir;
}

function makeMockIo(answers = [], { isTTY = true } = {}) {
  const stdin = new PassThrough();
  stdin.isTTY = isTTY;
  let out = '';
  let err = '';
  const stdout = {
    isTTY: false,
    write(chunk) {
      out += String(chunk);
      return true;
    },
  };
  const stderr = {
    isTTY: false,
    write(chunk) {
      err += String(chunk);
      return true;
    },
  };
  queueMicrotask(() => {
    for (const line of answers) {
      stdin.write(`${line}\n`);
    }
    stdin.end();
  });
  return { stdin, stdout, stderr, getStdout: () => out, getStderr: () => err };
}

test('parseSetupArgs and parseYesNoAnswer validate flags and Enter defaults strictly', () => {
  assert.equal(parseYesNoAnswer('', true), true);
  assert.equal(parseYesNoAnswer('', false), false);
  assert.equal(parseYesNoAnswer('y', false), true);
  assert.equal(parseYesNoAnswer('YES', false), true);
  assert.equal(parseYesNoAnswer('n', true), false);
  assert.equal(parseYesNoAnswer('no', true), false);
  assert.equal(parseYesNoAnswer('maybe', true), null);

  assert.equal(parseSetupArgs(['--data-dir']).ok, false);
  assert.match(parseSetupArgs(['--data-dir']).message, /--data-dir requires a directory path/);
  assert.equal(parseSetupArgs(['--bogus']).ok, false);

  const parsed = parseSetupArgs(['--yes', '--dry-run', '--data-dir=D:\\Work\\Data', '--restore-all', '--plain', '--json']);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.yes, true);
  assert.equal(parsed.dryRun, true);
  assert.equal(parsed.dataDir, 'D:\\Work\\Data');
  assert.equal(parsed.restoreAll, true);
  assert.equal(parsed.plain, true);
  assert.equal(parsed.json, true);
});

test('resolveSetupDefaultDataDir and scan-root/data-dir validators work across win32, darwin, and linux', (t) => {
  const pkgRoot = makeFakeWorkspace(t, { withGit: false });

  assert.equal(
    resolveSetupDefaultDataDir({
      platform: 'win32',
      homeDir: 'C:\\Users\\Alice',
      env: { LOCALAPPDATA: 'C:\\Users\\Alice\\AppData\\Local' },
      pkgRoot,
    }).dataDir,
    'C:\\Users\\Alice\\AppData\\Local\\PkgSteward',
  );
  assert.equal(
    resolveSetupDefaultDataDir({
      platform: 'darwin',
      homeDir: '/Users/alice',
      env: {},
      pkgRoot,
    }).dataDir,
    '/Users/alice/Library/Application Support/PkgSteward',
  );
  assert.equal(
    resolveSetupDefaultDataDir({
      platform: 'linux',
      homeDir: '/home/alice',
      env: { XDG_DATA_HOME: '/home/alice/.xdg-share' },
      pkgRoot,
    }).dataDir,
    '/home/alice/.xdg-share/PkgSteward',
  );

  // Accepted scan roots
  assert.equal(
    validateScanRootsForSetup('*', { platform: 'win32', homeDir: 'C:\\Users\\Alice', env: {} }).ok,
    true,
  );
  assert.equal(
    validateScanRootsForSetup('D:\\Projects', { platform: 'win32', homeDir: 'C:\\Users\\Alice', env: {} }).ok,
    true,
  );
  assert.equal(
    validateScanRootsForSetup('/home/dev/code', { platform: 'linux', homeDir: '/home/dev', env: {} }).ok,
    true,
  );
  assert.equal(
    validateScanRootsForSetup('/Users/dev/code', { platform: 'darwin', homeDir: '/Users/dev', env: {} }).ok,
    true,
  );
  assert.equal(
    validateScanRootsForSetup('/opt/homebrew/projects', { platform: 'darwin', homeDir: '/Users/dev', env: {} }).ok,
    true,
  );
  assert.equal(
    validateScanRootsForSetup('/var/www/app', { platform: 'linux', homeDir: '/home/dev', env: {} }).ok,
    true,
  );
  assert.equal(
    validateScanRootsForSetup('/private/var/folders/ab/T/work', { platform: 'darwin', homeDir: '/Users/dev', env: {} }).ok,
    true,
  );
  assert.equal(
    validateScanRootsForSetup('/home/dev/Desktop/my-app', { platform: 'linux', homeDir: '/home/dev', env: {} }).ok,
    true,
  );

  // Rejected scan roots
  for (const [raw, platform, homeDir] of [
    ['C:\\Windows', 'win32', 'C:\\Users\\Alice'],
    ['C:\\', 'win32', 'C:\\Users\\Alice'],
    ['*,D:\\Work', 'win32', 'C:\\Users\\Alice'],
    ['D:\\Projects\\*', 'win32', 'C:\\Users\\Alice'],
    ['C:\\Users\\Alice\\AppData', 'win32', 'C:\\Users\\Alice'],
    ['D:\\Users', 'win32', 'C:\\Users\\Alice'],
    ['C:\\Users\\Alice\\Desktop', 'win32', 'C:\\Users\\Alice'],
    ['../escape', 'win32', 'C:\\Users\\Alice'],
    ['/etc', 'linux', '/home/dev'],
    ['/var', 'linux', '/home/dev'],
    ['/private/var', 'darwin', '/Users/dev'],
    ['/', 'linux', '/home/dev'],
    ['/Users', 'darwin', '/Users/dev'],
    ['/Volumes', 'darwin', '/Users/dev'],
    ['/root', 'linux', '/home/dev'],
    ['/run', 'linux', '/home/dev'],
    ['/snap', 'linux', '/home/dev'],
    ['/Applications', 'darwin', '/Users/dev'],
    ['/Users/dev/.ssh', 'darwin', '/Users/dev'],
    ['/home/dev/.docker', 'linux', '/home/dev'],
    ['/home/dev/.config/gcloud', 'linux', '/home/dev'],
    ['/home/dev/.config', 'linux', '/home/dev'],
    ['/home/dev/.local/share/Trash', 'linux', '/home/dev'],
    ['/home/dev/.local/share', 'linux', '/home/dev'],
    ['/Users/dev/.Trash', 'darwin', '/Users/dev'],
    ['/home/dev/Desktop', 'linux', '/home/dev'],
  ]) {
    const res = validateScanRootsForSetup(raw, { platform, homeDir, pkgRoot, env: {} });
    assert.equal(res.ok, false, `Expected rejection for ${raw} on ${platform}`);
  }
  assert.equal(
    validateCustomDataDirForSetup('/Users/dev/Library/Application Support/PkgStewardCustom', {
      platform: 'darwin',
      homeDir: '/Users/dev',
      env: {},
    }).ok,
    true,
  );
  assert.equal(
    validateCustomDataDirForSetup('/Users/dev/Library/Application Support', {
      platform: 'darwin',
      homeDir: '/Users/dev',
      env: {},
    }).ok,
    false,
  );

  assert.equal(
    validateScanRootsForSetup('C:\\Users\\Alice\\Desktop\\my-project', {
      platform: 'win32',
      homeDir: 'C:\\Users\\Alice',
      env: {},
    }).ok,
    true,
  );
  assert.equal(
    validateCustomDataDirForSetup('D:\\Users', { platform: 'win32', homeDir: 'C:\\Users\\Alice', env: {} }).ok,
    false,
  );
  assert.equal(
    validateCustomDataDirForSetup('C:\\Users\\Alice\\Desktop', {
      platform: 'win32',
      homeDir: 'C:\\Users\\Alice',
      env: {},
    }).ok,
    false,
  );

  assert.equal(
    validateScanRootsForSetup(join(pkgRoot, 'apps'), { platform: process.platform, pkgRoot, env: {} }).ok,
    false,
  );
  assert.equal(
    validateCustomDataDirForSetup('/etc/pkgsteward', { platform: 'linux', homeDir: '/home/dev', env: {} }).ok,
    false,
  );
  assert.equal(
    validateCustomDataDirForSetup('/var', { platform: 'linux', homeDir: '/home/dev', env: {} }).ok,
    false,
  );
  assert.equal(
    validateCustomDataDirForSetup('/var/www/pkgsteward-data', { platform: 'linux', homeDir: '/home/dev', env: {} }).ok,
    true,
  );
  assert.equal(
    validateCustomDataDirForSetup('C:\\Users\\Alice\\AppData\\Local', {
      platform: 'win32',
      homeDir: 'C:\\Users\\Alice',
      env: { LOCALAPPDATA: 'C:\\Users\\Alice\\AppData\\Local' },
    }).ok,
    false,
  );
  assert.equal(
    validateCustomDataDirForSetup('C:\\Users\\Alice\\AppData\\Local\\PkgStewardCustom', {
      platform: 'win32',
      homeDir: 'C:\\Users\\Alice',
      env: { LOCALAPPDATA: 'C:\\Users\\Alice\\AppData\\Local' },
    }).ok,
    true,
  );
  assert.equal(
    validateCustomDataDirForSetup('D:\\PkgStewardCustomData', { platform: 'win32', homeDir: 'C:\\Users\\Alice', env: {} }).ok,
    true,
  );

  // Symlink / junction escape into protected system tree must be blocked.
  const linkDir = makeTempDir(t, 'pkgsteward-wiz-link-');
  const junctionPath = join(linkDir, 'escape-link');
  const protectedTarget = process.platform === 'win32' ? (process.env.SystemRoot || 'C:\\Windows') : '/etc';
  try {
    symlinkSync(protectedTarget, junctionPath, process.platform === 'win32' ? 'junction' : 'dir');
    assert.equal(
      validateScanRootsForSetup(junctionPath, { platform: process.platform, env: process.env }).ok,
      false,
    );
  } catch (err) {
    if (err?.code !== 'EPERM') throw err;
  }
});

test('interactive Enter defaults preserve existing settings.json keys, never write PKGSTEWARD_DATA_DIR, and enable update check by default', async (t) => {
  const pkgRoot = makeFakeWorkspace(t);
  const dataDir = makeTempDir(t, 'pkgsteward-wiz-data-enter-');
  const settingsPath = join(dataDir, 'settings.json');
  writeFileSync(
    settingsPath,
    JSON.stringify({
      schemaVersion: 1,
      appearance: { themePreset: 'emerald', fontScale: 110 },
      shortcuts: { enabled: true, bindings: { 'nav.projects': 'alt+p' } },
      behavior: { showDesignSystemInNav: false },
    }),
  );

  const pluginCalls = [];
  // Answers for 7 interactive prompts (all Enter defaults):
  // 1: locale (Enter -> vi)
  // 2: scan roots (Enter -> *)
  // 3: custom dataDir y/N (Enter -> no)
  // 4: wallpaper-engine Y/n (Enter -> yes)
  // 5: nordic-frost-theme y/N (Enter -> no)
  // 6: checkForUpdates Y/n (Enter -> yes, defaultEnabled)
  // 7: apply setup Y/n (Enter -> yes)
  const io = makeMockIo(['', '', '', '', '', '', ''], { isTTY: true });

  const result = await runSetupWizard({
    argv: ['--data-dir', dataDir],
    stdin: io.stdin,
    stdout: io.stdout,
    stderr: io.stderr,
    env: {},
    pkgRoot,
    detectTools: () => ['npm 10', 'pnpm 11'],
    runPluginAction: (action) => {
      pluginCalls.push(action);
      return { ok: true, installed: ['wallpaper-engine'] };
    },
  });

  assert.equal(result.ok, true);
  assert.equal(result.exitCode, 0);
  assert.equal(result.locale, 'vi');
  assert.equal(result.scanRootPaths, '*');
  assert.equal(result.checkForUpdates, true);
  assert.deepEqual(result.selectedPlugins, ['wallpaper-engine']);
  assert.deepEqual(pluginCalls, [{ command: 'setup', dataDir: resolve(dataDir), restoreAll: false }]);

  const saved = JSON.parse(readFileSync(settingsPath, 'utf8'));
  assert.equal(saved.schemaVersion, 1);
  assert.equal('PKGSTEWARD_DATA_DIR' in saved, false);
  assert.deepEqual(saved.appearance, { themePreset: 'emerald', fontScale: 110 });
  assert.deepEqual(saved.shortcuts, { enabled: true, bindings: { 'nav.projects': 'alt+p' } });
  assert.equal(saved.runtime.scanRootPaths, '*');
  assert.equal(saved.behavior.locale, 'vi');
  assert.equal(saved.behavior.checkForUpdates, true);
  assert.equal(saved.behavior.showDesignSystemInNav, false);
});

test('interactive custom choices support re-prompting on denylisted root, opt-out update check, and .env hint without polluting settings.json', async (t) => {
  const pkgRoot = makeFakeWorkspace(t);
  const initialDataDir = makeTempDir(t, 'pkgsteward-wiz-data-orig-');
  const customDataDir = join(makeTempDir(t, 'pkgsteward-wiz-custom-base-'), 'MyData');
  const scanTarget = makeTempDir(t, 'pkgsteward-wiz-scan-target-');

  const isWin = process.platform === 'win32';
  const denylistedRoot = isWin ? 'C:\\Windows' : '/etc';
  const mockHomeDir = isWin ? 'C:\\Users\\Tester' : '/home/tester';

  const pluginCalls = [];
  const io = makeMockIo(
    [
      'en', // locale
      denylistedRoot, // invalid -> re-prompt!
      scanTarget, // valid scan root
      'y', // custom dataDir? yes
      customDataDir, // path
      'y', // write PKGSTEWARD_DATA_DIR to apps/api/.env? yes
      'n', // disable wallpaper-engine
      'y', // install nordic-frost-theme
      'n', // opt out of startup checkForUpdates
      'y', // confirm apply
    ],
    { isTTY: true },
  );

  const result = await runSetupWizard({
    argv: ['--data-dir', initialDataDir],
    stdin: io.stdin,
    stdout: io.stdout,
    stderr: io.stderr,
    env: {},
    platform: process.platform,
    homeDir: mockHomeDir,
    pkgRoot,
    detectTools: () => ['npm 10'],
    runPluginAction: (action) => {
      pluginCalls.push(action);
      return { ok: true };
    },
  });

  assert.equal(result.ok, true);
  assert.equal(result.exitCode, 0);
  assert.equal(result.locale, 'en');
  assert.equal(result.scanRootPaths, scanTarget);
  assert.equal(result.checkForUpdates, false);
  assert.equal(resolve(result.dataDir), resolve(customDataDir));
  assert.match(io.getStdout(), /not allowed|protected|try again/i);

  const saved = JSON.parse(readFileSync(join(customDataDir, 'settings.json'), 'utf8'));
  assert.equal('PKGSTEWARD_DATA_DIR' in saved, false);
  assert.equal(saved.runtime.scanRootPaths, scanTarget);
  assert.equal(saved.behavior.locale, 'en');
  assert.equal(saved.behavior.checkForUpdates, false);
  assert.deepEqual(saved.plugins.removedPreinstalled, ['wallpaper-engine']);

  const apiEnvContent = readFileSync(join(pkgRoot, 'apps', 'api', '.env'), 'utf8');
  assert.match(apiEnvContent, /PKGSTEWARD_DATA_DIR=/);

  assert.deepEqual(pluginCalls, [
    { command: 'setup', dataDir: resolve(customDataDir), restoreAll: false },
    { command: 'install', target: 'catalog:nordic-frost-theme', dataDir: resolve(customDataDir) },
  ]);
});

test('setup wizard handles --dry-run (zero writes) and non-TTY / CI / --yes without hanging', async (t) => {
  const pkgRoot = makeFakeWorkspace(t);
  const dryDataDir = join(makeTempDir(t, 'pkgsteward-wiz-dry-'), 'never-created');
  const dryIo = makeMockIo([], { isTTY: false });

  const dryRes = await runSetupWizard({
    argv: ['--yes', '--dry-run', '--data-dir', dryDataDir],
    stdin: dryIo.stdin,
    stdout: dryIo.stdout,
    stderr: dryIo.stderr,
    env: {},
    pkgRoot,
    runPluginAction: () => {
      throw new Error('plugin CLI must not run during --dry-run');
    },
  });
  assert.equal(dryRes.ok, true);
  assert.equal(dryRes.dryRun, true);
  assert.equal(dryRes.nonInteractive, true);
  assert.equal(existsSync(dryDataDir), false);

  const ciDataDir = makeTempDir(t, 'pkgsteward-wiz-ci-');
  const ciIo = makeMockIo([], { isTTY: false });
  const ciRes = await runSetupWizard({
    argv: ['--data-dir', ciDataDir, '--json'],
    stdin: ciIo.stdin,
    stdout: ciIo.stdout,
    stderr: ciIo.stderr,
    env: { CI: 'true' },
    pkgRoot,
    runPluginAction: () => ({ ok: true, installed: ['wallpaper-engine'] }),
  });
  assert.equal(ciRes.ok, true);
  assert.equal(ciRes.nonInteractive, true);
  assert.equal(ciRes.checkForUpdates, true);
  const parsedOut = JSON.parse(ciIo.getStdout());
  assert.equal(parsedOut.ok, true);

  // Non-TTY without --yes/--dry-run/--json/CI must refuse to mutate disk
  const blockedDataDir = join(makeTempDir(t, 'pkgsteward-wiz-nontty-blocked-'), 'data');
  const blockedIo = makeMockIo([], { isTTY: false });
  const blockedRes = await runSetupWizard({
    argv: ['--data-dir', blockedDataDir],
    stdin: blockedIo.stdin,
    stdout: blockedIo.stdout,
    stderr: blockedIo.stderr,
    env: {},
    pkgRoot,
    runPluginAction: () => {
      throw new Error('plugin CLI must not run when non-TTY refuses');
    },
  });
  assert.equal(blockedRes.ok, false);
  assert.equal(blockedRes.exitCode, 1);
  assert.equal(existsSync(blockedDataDir), false);
  assert.match(blockedIo.getStderr(), /--yes.*--dry-run/i);

  // Legacy flat settings.json migrates cleanly to schemaVersion: 1 without stray flat keys
  const legacyDir = makeTempDir(t, 'pkgsteward-wiz-legacy-');
  const legacyPath = join(legacyDir, 'settings.json');
  writeFileSync(
    legacyPath,
    JSON.stringify({
      SCAN_ROOT_PATHS: 'D:\\LegacyWork',
      HOST: '0.0.0.0',
      NPM_REGISTRY_URL: 'https://registry.npmjs.org',
      PKGSTEWARD_SETTINGS_HISTORY_MAX: 42,
      PKGSTEWARD_PLUGIN_TRASH_MAX_BYTES: 10485760,
      PKGSTEWARD_AUDIT_LOG_DEFAULT_LIMIT: 50,
      PKGSTEWARD_AUDIT_LOG_TAIL_BYTES: 65536,
      PKGSTEWARD_EXPLORER_TIMEOUT_MS: 4500,
    }),
  );
  const legacyIo = makeMockIo(['', '', '', '', '', '', ''], { isTTY: true });
  const legacyRes = await runSetupWizard({
    argv: ['--data-dir', legacyDir],
    stdin: legacyIo.stdin,
    stdout: legacyIo.stdout,
    stderr: legacyIo.stderr,
    env: {},
    pkgRoot,
    detectTools: () => ['npm 10'],
    runPluginAction: () => ({ ok: true }),
  });
  assert.equal(legacyRes.ok, true);
  assert.equal(legacyRes.scanRootPaths, 'D:\\LegacyWork');
  const migratedSaved = JSON.parse(readFileSync(legacyPath, 'utf8'));
  assert.equal(migratedSaved.schemaVersion, 1);
  assert.equal('SCAN_ROOT_PATHS' in migratedSaved, false);
  assert.equal('HOST' in migratedSaved, false);
  assert.equal(migratedSaved.runtime.scanRootPaths, 'D:\\LegacyWork');
  assert.equal(migratedSaved.endpoints.npmRegistryOrigin, 'https://registry.npmjs.org');
  assert.deepEqual(migratedSaved.recovery, {
    settingsHistoryMaxEntries: 42,
    pluginTrashMaxBytes: 10485760,
    auditLogDefaultLimit: 50,
    auditLogTailReadBytes: 65536,
    explorerLaunchTimeoutMs: 4500,
  });

  // Unsupported schemaVersion must be rejected explicitly
  const badVerDir = makeTempDir(t, 'pkgsteward-wiz-badver-');
  writeFileSync(join(badVerDir, 'settings.json'), JSON.stringify({ schemaVersion: 99 }));
  await assert.rejects(
    () =>
      runSetupWizard({
        argv: ['--yes', '--data-dir', badVerDir],
        stdin: makeMockIo([], { isTTY: false }).stdin,
        stdout: makeMockIo([], { isTTY: false }).stdout,
        stderr: makeMockIo([], { isTTY: false }).stderr,
        env: {},
        pkgRoot,
        runPluginAction: () => ({ ok: true }),
      }),
    /Unsupported settings schemaVersion/,
  );

  // Symlinked targetDataDir and symlinked .env files must be refused cleanly
  const symBase = makeTempDir(t, 'pkgsteward-wiz-sym-');
  const realDataTarget = makeTempDir(t, 'pkgsteward-wiz-real-data-');
  const linkedDataDir = join(symBase, 'linked-data');
  try {
    symlinkSync(realDataTarget, linkedDataDir, process.platform === 'win32' ? 'junction' : 'dir');
    assert.equal(
      validateCustomDataDirForSetup(linkedDataDir, { platform: process.platform, env: process.env }).ok,
      false,
    );
  } catch (err) {
    if (err?.code !== 'EPERM') throw err;
  }

  const realEnvTarget = join(symBase, 'target.env');
  const symEnvPath = join(symBase, 'symlink.env');
  writeFileSync(realEnvTarget, 'PORT=24681\n');
  try {
    symlinkSync(realEnvTarget, symEnvPath, 'file');
    assert.throws(
      () => upsertEnvVarInFile(symEnvPath, 'PKGSTEWARD_DATA_DIR', 'D:\\Hijack'),
      /symlink/i,
    );
  } catch (err) {
    if (err?.code !== 'EPERM') throw err;
  }

  // upsertEnvVarInFile preserves existing lines and writes cleanly
  const envFile = join(ciDataDir, '.env');
  writeFileSync(envFile, '# header\nPORT=24681\nPKGSTEWARD_DATA_DIR="old"\n');
  upsertEnvVarInFile(envFile, 'PKGSTEWARD_DATA_DIR', 'D:\\NewData');
  const updatedEnv = readFileSync(envFile, 'utf8');
  assert.match(updatedEnv, /^# header/m);
  assert.match(updatedEnv, /^PORT=24681/m);
  assert.match(updatedEnv, /PKGSTEWARD_DATA_DIR="D:\\\\NewData"|PKGSTEWARD_DATA_DIR="D:\\NewData"/);
});
