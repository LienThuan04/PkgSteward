import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { stripFormatting } from '../cli/console-ui.mjs';

function createInstallerFixture(t, cliSource) {
  const root = mkdtempSync(join(tmpdir(), 'pkgsteward-install-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const folder of ['scripts/runtime', 'scripts/cli', 'apps/api/src/config', 'apps/web']) {
    mkdirSync(join(root, folder), { recursive: true });
  }
  const installer = join(root, 'scripts', 'runtime', 'install-apps.mjs');
  const cli = join(root, 'cli.cjs');
  copyFileSync(new URL('./defaults-loader.mjs', import.meta.url), join(root, 'scripts', 'runtime', 'defaults-loader.mjs'));
  copyFileSync(
    new URL('../../apps/api/src/config/pkgsteward.defaults.json', import.meta.url),
    join(root, 'apps', 'api', 'src', 'config', 'pkgsteward.defaults.json'),
  );
  copyFileSync(new URL('./package-manager.mjs', import.meta.url), join(root, 'scripts', 'runtime', 'package-manager.mjs'));
  copyFileSync(new URL('../cli/console-ui.mjs', import.meta.url), join(root, 'scripts', 'cli', 'console-ui.mjs'));
  copyFileSync(new URL('./install-apps.mjs', import.meta.url), installer);
  writeFileSync(cli, cliSource);
  return (manager, argv, extraEnv = {}) => {
    const result = spawnSync(process.execPath, [installer], {
      env: {
        ...process.env,
        npm_config_user_agent: `${manager}/11`,
        npm_execpath: cli,
        npm_config_argv: argv,
        ...extraEnv,
      },
      encoding: 'utf8',
      timeout: 5000,
    });
    assert.equal(result.error, undefined);
    return result;
  };
}

test('the root installer forwards supported explicit install flags only to Yarn', (t) => {
  const install = createInstallerFixture(t, 'console.log(JSON.stringify(process.argv.slice(2)));');

  const cases = [
    ['yarn', '{"original":["install","--non-interactive"]}', ['install', '--non-interactive']],
    ['yarn', '{"original":["install","--offline"]}', ['install', '--offline']],
    [
      'yarn',
      '{"original":["install","--offline","--non-interactive","--ignore-scripts"]}',
      ['install', '--non-interactive', '--offline'],
    ],
    ['yarn', '{"original":["install","--offline=false"]}', ['install']],
    ['yarn', '{"original":["install"]}', ['install']],
    ['yarn', 'invalid JSON', ['install']],
    ['npm', '{"original":["install","--non-interactive","--offline"]}', ['install']],
    ['pnpm', '{"original":["install","--non-interactive","--offline"]}', ['install']],
  ];
  for (const [manager, argv, expected] of cases) {
    const result = install(manager, argv);
    assert.equal(result.status, 0, result.stderr);
    const commands = result.stdout.split(/\r?\n/).filter((line) => line.startsWith('["')).map((line) => JSON.parse(line));
    assert.deepEqual(commands, [expected, expected], `${manager}: ${argv}`);
  }
});

test('the root installer reports the failing app and preserves its exit code', (t) => {
  for (const [failingApp, exitCode, expectedApps] of [
    ['api', 23, ['api']],
    ['web', 42, ['api', 'web']],
  ]) {
    const install = createInstallerFixture(t, `
      const app = require('node:path').basename(process.cwd());
      console.log('fixture install: ' + app);
      if (app === ${JSON.stringify(failingApp)}) process.exitCode = ${exitCode};
    `);

    for (const manager of ['npm', 'pnpm', 'yarn']) {
      const result = install(manager, '{"original":["install"]}');
      const invokedApps = [...result.stdout.matchAll(/^fixture install: (\w+)$/gm)]
        .map((match) => match[1]);
      assert.deepEqual(invokedApps, expectedApps, manager);
      assert.equal(result.status, exitCode, result.stderr);
      assert.ok(
        result.stderr.includes(`${manager} install failed in apps/${failingApp} (exit code ${exitCode})`),
        result.stderr,
      );
    }
  }
});

test('the root installer rejects missing or unsupported package manager context before invoking any CLI', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'pkgsteward-install-ctx-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'scripts', 'runtime'), { recursive: true });
  mkdirSync(join(root, 'scripts', 'cli'), { recursive: true });
  mkdirSync(join(root, 'apps', 'api', 'src', 'config'), { recursive: true });
  copyFileSync(new URL('./defaults-loader.mjs', import.meta.url), join(root, 'scripts', 'runtime', 'defaults-loader.mjs'));
  copyFileSync(
    new URL('../../apps/api/src/config/pkgsteward.defaults.json', import.meta.url),
    join(root, 'apps', 'api', 'src', 'config', 'pkgsteward.defaults.json'),
  );
  copyFileSync(new URL('./package-manager.mjs', import.meta.url), join(root, 'scripts', 'runtime', 'package-manager.mjs'));
  copyFileSync(new URL('../cli/console-ui.mjs', import.meta.url), join(root, 'scripts', 'cli', 'console-ui.mjs'));
  const installer = join(root, 'scripts', 'runtime', 'install-apps.mjs');
  copyFileSync(new URL('./install-apps.mjs', import.meta.url), installer);
  const marker = join(root, 'cli-invoked.txt');
  const cli = join(root, 'cli.cjs');
  writeFileSync(cli, `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'invoked'); process.exit(99);`);

  const cases = [
    { label: 'missing npm_execpath', npm_config_user_agent: 'pnpm/11.0.0', npm_execpath: undefined },
    { label: 'empty npm_execpath', npm_config_user_agent: 'npm/11.0.0', npm_execpath: '' },
    { label: 'missing npm_config_user_agent', npm_config_user_agent: undefined, npm_execpath: cli },
    { label: 'empty npm_config_user_agent', npm_config_user_agent: '', npm_execpath: cli },
    { label: 'unsupported manager bun', npm_config_user_agent: 'bun/1.2.0', npm_execpath: cli },
  ];

  for (const item of cases) {
    const env = { ...process.env };
    if (item.npm_config_user_agent === undefined) delete env.npm_config_user_agent;
    else env.npm_config_user_agent = item.npm_config_user_agent;
    if (item.npm_execpath === undefined) delete env.npm_execpath;
    else env.npm_execpath = item.npm_execpath;

    const result = spawnSync(process.execPath, [installer], { env, encoding: 'utf8', timeout: 5000 });
    assert.equal(result.error, undefined, item.label);
    assert.equal(result.status, 1, item.label);
    assert.equal(
      result.stderr.trim(),
      '[install-apps] Run "npm install", "pnpm install" or "yarn install" at the repository root.',
      item.label,
    );
    assert.equal(result.stdout, '', item.label);
    assert.equal(existsSync(marker), false, item.label);
  }
});

test('the root installer renders Style C Hero, progress, and Workspace Ready Card in branded mode while preserving Yarn flags', (t) => {
  const install = createInstallerFixture(
    t,
    'console.log("NOISY_INSTALL_LINE:" + JSON.stringify(process.argv.slice(2)));',
  );

  const pnpmRes = install('pnpm', '{"original":["install"]}', {
    PKGSTEWARD_CONSOLE_UI: 'branded',
    WT_SESSION: '1',
    COLUMNS: '96',
  });
  assert.equal(pnpmRes.status, 0, pnpmRes.stderr);
  const plainPnpm = stripFormatting(pnpmRes.stdout);
  assert.ok(plainPnpm.includes('Workspace Bootstrap'));
  assert.ok(plainPnpm.includes('Workspace Ready'));
  assert.ok(plainPnpm.includes('pnpm dev'));
  assert.ok(plainPnpm.includes('100%'));
  // In compact 1A mode, noisy child lines stay collapsed on success unless PKGSTEWARD_VERBOSE=1.
  assert.doesNotMatch(plainPnpm, /NOISY_INSTALL_LINE/);

  const yarnRes = install('yarn', '{"original":["install","--offline"]}', {
    PKGSTEWARD_CONSOLE_UI: 'branded',
    WT_SESSION: '1',
    COLUMNS: '96',
    PKGSTEWARD_VERBOSE: '1',
  });
  assert.equal(yarnRes.status, 0, yarnRes.stderr);
  const plainYarn = stripFormatting(yarnRes.stdout);
  assert.ok(plainYarn.includes('NOISY_INSTALL_LINE:["install","--offline"]'));
  assert.ok(plainYarn.includes('yarn dev'));
});

test('the root installer expands buffered child logs on failure and preserves failing exit code in branded mode', (t) => {
  const install = createInstallerFixture(
    t,
    [
      "const app = require('node:path').basename(process.cwd());",
      "console.log('DIAGNOSTIC_STDOUT_' + app);",
      "console.error('DIAGNOSTIC_STDERR_' + app);",
      "if (app === 'web') process.exit(37);",
    ].join('\n'),
  );

  const result = install('pnpm', '{"original":["install"]}', {
    PKGSTEWARD_CONSOLE_UI: 'branded',
    WT_SESSION: '1',
    COLUMNS: '96',
  });
  assert.equal(result.status, 37);
  const plainOut = stripFormatting(result.stdout);
  const plainErr = stripFormatting(result.stderr);
  assert.doesNotMatch(plainOut, /DIAGNOSTIC_STDOUT_api/);
  assert.ok(plainOut.includes('DIAGNOSTIC_STDOUT_web'));
  assert.ok(plainErr.includes('DIAGNOSTIC_STDERR_web'));
  assert.ok(plainErr.includes('pnpm install failed in apps/web (exit code 37)'));
});

test('the root installer falls back to pure 7-bit ASCII cards on legacy consoles', (t) => {
  const install = createInstallerFixture(t, "console.log('ok');");
  const legacyRes = install('npm', '{"original":["install"]}', {
    PKGSTEWARD_CONSOLE_UI: 'branded',
    NO_COLOR: '1',
    TERM: 'dumb',
    COLUMNS: '90',
    WT_SESSION: '',
    TERM_PROGRAM: '',
    ConEmuPID: '',
    ALACRITTY_LOG: '',
    WEZTERM_EXECUTABLE: '',
  });
  assert.equal(legacyRes.status, 0, legacyRes.stderr);
  assert.doesNotMatch(legacyRes.stdout, /[^\x00-\x7F]/);
  assert.ok(legacyRes.stdout.includes('Workspace Ready'));
  assert.ok(legacyRes.stdout.includes('npm run dev'));
});

test('the root installer flushes debounced interactive prompts, skips split chunks, and reports spawn errors in branded mode', (t) => {
  const promptInstall = createInstallerFixture(
    t,
    [
      "process.stdout.write('Proceed? ');",
      "setTimeout(() => { process.stdout.write('yes (cached)\\n'); }, 5);",
      "setTimeout(() => { process.stdout.write('Purge node_modules? (Y/n)'); }, 20);",
      'setTimeout(() => process.exit(0), 110);',
    ].join('\n'),
  );
  const promptRes = promptInstall('pnpm', '{"original":["install"]}', {
    PKGSTEWARD_CONSOLE_UI: 'branded',
    WT_SESSION: '1',
    COLUMNS: '96',
  });
  assert.equal(promptRes.status, 0, promptRes.stderr);
  assert.ok(promptRes.stdout.includes('Purge node_modules? (Y/n)'));
  assert.doesNotMatch(promptRes.stdout, /Proceed\?\s*\n/);

  const missingCliRes = promptInstall('pnpm', '{"original":["install"]}', {
    PKGSTEWARD_CONSOLE_UI: 'branded',
    WT_SESSION: '1',
    COLUMNS: '96',
    npm_execpath: join(tmpdir(), 'pkgsteward-nonexistent-pm-binary-12345.exe'),
  });
  assert.notEqual(missingCliRes.status, 0);
  assert.match(missingCliRes.stderr, /pnpm install failed in apps\/api/);
});

test('the root installer sets PKGSTEWARD_ROOT_MANAGED=1 for child processes in plain, verbose, and compact modes', (t) => {
  const envCaptureInstall = createInstallerFixture(
    t,
    "console.log('ROOT_MANAGED=' + String(process.env.PKGSTEWARD_ROOT_MANAGED));",
  );

  const plainRes = envCaptureInstall('pnpm', '{"original":["install"]}');
  assert.equal(plainRes.status, 0, plainRes.stderr);
  assert.equal(plainRes.stdout.match(/ROOT_MANAGED=1/g)?.length, 2);

  const verboseRes = envCaptureInstall('pnpm', '{"original":["install"]}', {
    PKGSTEWARD_CONSOLE_UI: 'branded',
    PKGSTEWARD_VERBOSE: '1',
    WT_SESSION: '1',
  });
  assert.equal(verboseRes.status, 0, verboseRes.stderr);
  assert.equal(verboseRes.stdout.match(/ROOT_MANAGED=1/g)?.length, 2);

  const failCompactInstall = createInstallerFixture(
    t,
    "console.log('ROOT_MANAGED=' + String(process.env.PKGSTEWARD_ROOT_MANAGED)); process.exit(5);",
  );
  const compactFailRes = failCompactInstall('pnpm', '{"original":["install"]}', {
    PKGSTEWARD_CONSOLE_UI: 'branded',
    WT_SESSION: '1',
  });
  assert.equal(compactFailRes.status, 5);
  assert.ok(compactFailRes.stdout.includes('ROOT_MANAGED=1'));
});
