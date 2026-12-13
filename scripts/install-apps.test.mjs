import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

function createInstallerFixture(t, cliSource) {
  const root = mkdtempSync(join(tmpdir(), 'pkgsteward-install-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const folder of ['scripts', 'apps/api', 'apps/web']) {
    mkdirSync(join(root, folder), { recursive: true });
  }
  const installer = join(root, 'scripts', 'install-apps.mjs');
  const cli = join(root, 'cli.cjs');
  copyFileSync(new URL('./package-manager.mjs', import.meta.url), join(root, 'scripts', 'package-manager.mjs'));
  copyFileSync(new URL('./install-apps.mjs', import.meta.url), installer);
  writeFileSync(cli, cliSource);
  return (manager, argv) => {
    const result = spawnSync(process.execPath, [installer], {
      env: { ...process.env, npm_config_user_agent: `${manager}/1`, npm_execpath: cli, npm_config_argv: argv },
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
  mkdirSync(join(root, 'scripts'), { recursive: true });
  copyFileSync(new URL('./package-manager.mjs', import.meta.url), join(root, 'scripts', 'package-manager.mjs'));
  const installer = join(root, 'scripts', 'install-apps.mjs');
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
