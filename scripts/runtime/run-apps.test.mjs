import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { stripFormatting } from '../cli/console-ui.mjs';

const startupTimeoutMs = 3000;

function setupFakeLauncher(t, cliSource) {
  const root = mkdtempSync(join(tmpdir(), 'pkgsteward-run-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const folder of ['scripts/runtime', 'scripts/cli', 'apps/api/dist', 'apps/api/src/config', 'apps/web/.next']) {
    mkdirSync(join(root, folder), { recursive: true });
  }
  writeFileSync(join(root, 'apps/api/dist/main.js'), '');
  writeFileSync(join(root, 'apps/web/.next/BUILD_ID'), 'fixture');
  const launcher = join(root, 'scripts', 'runtime', 'run-apps.mjs');
  const cli = join(root, 'cli.cjs');
  const eventsFile = join(root, 'events.log');
  copyFileSync(new URL('./defaults-loader.mjs', import.meta.url), join(root, 'scripts', 'runtime', 'defaults-loader.mjs'));
  copyFileSync(
    new URL('../../apps/api/src/config/pkgsteward.defaults.json', import.meta.url),
    join(root, 'apps', 'api', 'src', 'config', 'pkgsteward.defaults.json'),
  );
  copyFileSync(new URL('./package-manager.mjs', import.meta.url), join(root, 'scripts', 'runtime', 'package-manager.mjs'));
  copyFileSync(new URL('../cli/console-ui.mjs', import.meta.url), join(root, 'scripts', 'cli', 'console-ui.mjs'));
  copyFileSync(new URL('./port-resolver.mjs', import.meta.url), join(root, 'scripts', 'runtime', 'port-resolver.mjs'));
  copyFileSync(new URL('./loopback-browser.mjs', import.meta.url), join(root, 'scripts', 'runtime', 'loopback-browser.mjs'));
  copyFileSync(new URL('./run-apps.mjs', import.meta.url), launcher);
  writeFileSync(cli, cliSource);
  return { launcher, cli, eventsFile };
}

test('user interruption events stop the root launcher and its app processes', (t) => {
  const { launcher, cli, eventsFile } = setupFakeLauncher(t, [
    "const { appendFileSync } = require('node:fs');",
    "const { basename } = require('node:path');",
    'const app = basename(process.cwd());',
    "appendFileSync(process.env.TEST_EVENTS_FILE, app + ':' + process.pid + '\\n');",
    "if (app === 'api') {",
    "  console.log(process.env.TEST_PHASE === 'waiting' ? 'TEST waiting for readiness' : 'Application is running on: http://127.0.0.1:24681/api/v1');",
    '} else {',
    "  console.log('Ready in 10 ms');",
    '}',
    "setTimeout(() => { console.log('TEST fallback exit'); process.exit(99); }, 10000);",
  ].join('\n'));
  const preload = join(dirname(launcher), 'interrupt.cjs');
  // Inject the registered event after observed output, without OS signal-delivery differences.
  writeFileSync(preload, [
    'const write = process.stdout.write.bind(process.stdout);',
    "const marker = process.env.TEST_PHASE === 'waiting' ? '[api] TEST waiting for readiness' : '[web] Ready in 10 ms';",
    'let interrupted = false;',
    'process.stdout.write = function (chunk, ...args) {',
    '  const result = write(chunk, ...args);',
    '  if (!interrupted && String(chunk).includes(marker)) {',
    '    interrupted = true;',
    '    queueMicrotask(() => process.emit(process.env.TEST_SIGNAL));',
    '  }',
    '  return result;',
    '};',
  ].join('\n'));

  for (const mode of ['dev', 'start']) {
    for (const phase of ['waiting', 'ready']) {
      for (const signal of ['SIGINT', 'SIGTERM', 'SIGBREAK', 'SIGHUP']) {
        writeFileSync(eventsFile, '');
        const result = spawnSync(process.execPath, ['--require', preload, launcher, mode], {
          env: {
            ...process.env,
            npm_execpath: cli,
            npm_config_user_agent: 'yarn/1',
            PKGSTEWARD_NO_BROWSER: '1',
            PKGSTEWARD_STARTUP_TIMEOUT_MS: String(startupTimeoutMs),
            ...(mode === 'start' ? { PKGSTEWARD_VERBOSE: '1' } : {}),
            TEST_EVENTS_FILE: eventsFile,
            TEST_PHASE: phase,
            TEST_SIGNAL: signal,
          },
          encoding: 'utf8',
          timeout: 15000,
        });
        const context = `${mode}/${phase}/${signal}`;
        assert.equal(result.error, undefined, context);
        assert.equal(result.status, 0, context + result.stderr);
        assert.doesNotMatch(result.stdout, /TEST fallback exit/, context);
        assert.doesNotMatch(result.stderr, /did not become ready|stopped \(exit code/, context);
        const children = readFileSync(eventsFile, 'utf8').trim().split(/\r?\n/).map(line => line.split(':'));
        assert.deepEqual(children.map(([app]) => app), phase === 'waiting' ? ['api'] : ['api', 'web'], context);
        for (const [, pid] of children) {
          assert.throws(() => process.kill(Number(pid), 0), { code: 'ESRCH' }, context);
        }
      }
    }
  }
});

test('root launcher rejects unknown commands before starting an app', (t) => {
  const { launcher, cli } = setupFakeLauncher(t, "console.log('unexpected app launch'); process.exit(17);");
  for (const args of [[], ['deploy'], ['toString'], ['constructor'], ['__proto__']]) {
    const result = spawnSync(process.execPath, [launcher, ...args], {
      env: { ...process.env, npm_execpath: cli, npm_config_user_agent: 'yarn/1' },
      encoding: 'utf8',
      timeout: 5000,
    });
    assert.equal(result.error, undefined);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /^\[run-apps\] Task must be one of: dev, build, start/);
    assert.equal(result.stdout, '');
  }
});

test('root start tells the user to build when a production output is missing', (t) => {
  const { launcher, cli } = setupFakeLauncher(t, "console.log('unexpected command');");
  const apps = join(dirname(launcher), '..', '..', 'apps');
  rmSync(join(apps, 'web', '.next', 'BUILD_ID'));
  writeFileSync(join(apps, 'api', 'package.json'), JSON.stringify({ dependencies: { 'fixture-package': '1.0.0' } }));

  for (const [manager, buildCommand] of [['npm', 'npm run build'], ['pnpm', 'pnpm build'], ['yarn', 'yarn build']]) {
    const result = spawnSync(process.execPath, [launcher, 'start'], {
      env: { ...process.env, npm_execpath: cli, npm_config_user_agent: manager + '/1' },
      encoding: 'utf8',
      timeout: 5000,
    });
    assert.equal(result.error, undefined);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Missing production build.*apps\/web\/\.next\/BUILD_ID/);
    assert.ok(result.stderr.includes(buildCommand));
    assert.equal(result.stdout, '');
  }
});

test('root dev and start never launch web if api exits before becoming ready', (t) => {
  const { launcher, cli, eventsFile } = setupFakeLauncher(
    t,
    [
      "const { appendFileSync } = require('node:fs');",
      "const { basename } = require('node:path');",
      "const app = basename(process.cwd());",
      "appendFileSync(process.env.TEST_EVENTS_FILE, `start:${app}\\n`);",
      "if (app === 'api') process.exit(Number(process.env.TEST_APP_EXIT));",
      'setTimeout(() => process.exit(98), 2000);',
    ].join('\n'),
  );

  for (const mode of ['dev', 'start']) {
    for (const [child, expected] of [
      [0, 1],
      [7, 7],
    ]) {
      writeFileSync(eventsFile, '');
      const result = spawnSync(process.execPath, [launcher, mode], {
        env: {
          ...process.env,
          npm_execpath: cli,
          npm_config_user_agent: 'yarn/1',
          PKGSTEWARD_NO_BROWSER: '1',
          PKGSTEWARD_STARTUP_TIMEOUT_MS: String(startupTimeoutMs),
          TEST_APP_EXIT: String(child),
          TEST_EVENTS_FILE: eventsFile,
        },
        encoding: 'utf8',
        timeout: 5000,
      });
      assert.equal(result.error, undefined);
      assert.equal(result.status, expected, `${mode}: app exited ${child}`);
      assert.deepEqual(
        readFileSync(eventsFile, 'utf8').trim().split(/\r?\n/),
        ['start:api'],
        `${mode}: web must not start when api exits early`,
      );
    }
  }
});

test('root dev and start launch web once only after api prints its ready line, and stop api when web exits', (t) => {
  const { launcher, cli, eventsFile } = setupFakeLauncher(
    t,
    [
      "const { appendFileSync } = require('node:fs');",
      "const { basename } = require('node:path');",
      "const app = basename(process.cwd());",
      "appendFileSync(process.env.TEST_EVENTS_FILE, `start:${app}\\n`);",
      "if (app === 'api') {",
      "  appendFileSync(process.env.TEST_EVENTS_FILE, 'ready:api\\n');",
      "  console.log('\\x1b[32mApplication is running on: http://127.0.0.1:24681/api/v1\\x1b[39m\\nApplication is running on: http://127.0.0.1:24681/api/v1');",
      '  setTimeout(() => process.exit(99), 10000);',
      '} else {',
      "  console.log('Local: http://127.0.0.1:24680');",
      "  console.log('Ready in 42 ms');",
      '  setTimeout(() => process.exit(Number(process.env.TEST_WEB_EXIT)), Number(process.env.TEST_WEB_EXIT_DELAY_MS));',
      '}',
    ].join('\n'),
  );

  for (const mode of ['dev', 'start']) {
    for (const [webExit, expected] of [
      [0, 1],
      [7, 7],
    ]) {
      writeFileSync(eventsFile, '');
      const result = spawnSync(process.execPath, [launcher, mode], {
        env: {
          ...process.env,
          npm_execpath: cli,
          npm_config_user_agent: 'yarn/1',
          PKGSTEWARD_NO_BROWSER: '1',
          PKGSTEWARD_STARTUP_TIMEOUT_MS: String(startupTimeoutMs),
          ...(mode === 'start' ? { PKGSTEWARD_VERBOSE: '1' } : {}),
          TEST_WEB_EXIT: String(webExit),
          // Exercise clearing both readiness timers when the apps stay up past the deadline.
          TEST_WEB_EXIT_DELAY_MS: String(mode === 'dev' && webExit === 7 ? startupTimeoutMs + 250 : 250),
          TEST_EVENTS_FILE: eventsFile,
        },
        encoding: 'utf8',
        timeout: 12000,
      });
      assert.equal(result.error, undefined);
      assert.match(result.stderr, /stopping the other app/);
      assert.equal(result.status, expected, `${mode}: web exited ${webExit}`);
      const events = readFileSync(eventsFile, 'utf8').trim().split(/\r?\n/);
      assert.deepEqual(events, ['start:api', 'ready:api', 'start:web']);
      const output = result.stdout.split(/\r?\n/);
      const apiReady = (line) => line.startsWith('[api]') && line.includes('Application is running on:');
      const webLaunch = output.findIndex((line) => line.startsWith('[run-apps]') && line.endsWith('in apps/web'));
      assert.equal(output.filter(apiReady).length, 2);
      assert.ok(webLaunch > output.findIndex(apiReady), 'the launcher must receive API readiness before starting Web');
    }
  }
});

test('startup times out a stalled app and stops each process it launched', (t) => {
  const { launcher, cli, eventsFile } = setupFakeLauncher(
    t,
    [
      "const { appendFileSync } = require('node:fs');",
      "const { basename } = require('node:path');",
      "const app = basename(process.cwd());",
      "appendFileSync(process.env.TEST_EVENTS_FILE, `${app}:${process.pid}\\n`);",
      "if (app === 'api' && process.env.TEST_STALLED_APP === 'web') {",
      "  console.log('Application is running on: http://127.0.0.1:24681/api/v1');",
      '}',
      // Let the fixture exit on its own if the launcher never terminates it.
      'setTimeout(() => process.exit(99), 10000);',
    ].join('\n'),
  );

  for (const mode of ['dev', 'start']) {
    for (const stalled of ['api', 'web']) {
      writeFileSync(eventsFile, '');
      const result = spawnSync(process.execPath, [launcher, mode], {
        env: {
          ...process.env,
          npm_execpath: cli,
          npm_config_user_agent: 'yarn/1',
          PKGSTEWARD_NO_BROWSER: '1',
          PKGSTEWARD_STARTUP_TIMEOUT_MS: String(startupTimeoutMs),
          TEST_EVENTS_FILE: eventsFile,
          TEST_STALLED_APP: stalled,
        },
        encoding: 'utf8',
        timeout: 12000,
      });
      assert.equal(result.error, undefined);
      assert.equal(result.status, 1, `${mode}: ${stalled} stalled`);
      if (mode === 'dev') {
        assert.match(result.stderr, new RegExp(`apps/${stalled} did not become ready within ${startupTimeoutMs} ms`));
      } else {
        assert.match(result.stderr, new RegExp(`PkgSteward did not become ready within ${startupTimeoutMs} ms`));
        assert.doesNotMatch(result.stderr, /apps\/(?:api|web)/);
      }
      const children = readFileSync(eventsFile, 'utf8').trim().split(/\r?\n/).map((line) => line.split(':'));
      assert.deepEqual(children.map(([app]) => app), stalled === 'api' ? ['api'] : ['api', 'web']);
      for (const [, pid] of children) {
        assert.throws(() => process.kill(Number(pid), 0), { code: 'ESRCH' });
      }
    }
  }
});

test('root build finishes API before web and propagates either app failure', (t) => {
  const { launcher, cli, eventsFile } = setupFakeLauncher(t, [
    "const { appendFileSync } = require('node:fs');",
    "const { basename } = require('node:path');",
    'const app = basename(process.cwd());',
    "appendFileSync(process.env.TEST_EVENTS_FILE, 'start:' + app + '\\n');",
    "console.log('TEST args ' + JSON.stringify(process.argv.slice(2)));",
    "process.on('exit', () => appendFileSync(process.env.TEST_EVENTS_FILE, 'finish:' + app + '\\n'));",
    "if (process.env.TEST_FAIL_APP === app) process.exit(Number(process.env.TEST_EXIT_CODE));",
  ].join('\n'));

  for (const manager of ['npm', 'pnpm', 'yarn']) {
    for (const [failingApp, exitCode, expectedEvents] of [
      ['', 0, ['start:api', 'finish:api', 'start:web', 'finish:web']],
      ['api', 23, ['start:api', 'finish:api']],
      ['web', 42, ['start:api', 'finish:api', 'start:web', 'finish:web']],
    ]) {
      writeFileSync(eventsFile, '');
      const result = spawnSync(process.execPath, [launcher, 'build'], {
        env: {
          ...process.env,
          npm_execpath: cli,
          npm_config_user_agent: manager + '/1',
          TEST_EVENTS_FILE: eventsFile,
          TEST_FAIL_APP: failingApp,
          TEST_EXIT_CODE: String(exitCode),
        },
        encoding: 'utf8',
        timeout: 5000,
      });
      const context = manager + '/' + (failingApp || 'success');
      assert.equal(result.error, undefined, context);
      assert.equal(result.status, exitCode, context + result.stderr);
      assert.deepEqual(readFileSync(eventsFile, 'utf8').trim().split(/\r?\n/), expectedEvents, context);
      const args = [...result.stdout.matchAll(/^TEST args (.+)$/gm)].map(match => JSON.parse(match[1]));
      assert.deepEqual(args, Array(expectedEvents.length / 2).fill(['run', 'build']), context);
      if (failingApp) {
        assert.ok(result.stderr.includes(`${manager} run build failed in apps/${failingApp} (exit code ${exitCode})`), result.stderr);
      } else {
        assert.equal(result.stderr, '');
      }
    }
  }
});

test('an invalid startup timeout fails before any app launches', (t) => {
  const { launcher, cli } = setupFakeLauncher(t, "console.log('unexpected app launch'); process.exit(17);");
  for (const timeout of ['0', '-1', '1.5', 'invalid', '2147483648']) {
    const result = spawnSync(process.execPath, [launcher, 'dev'], {
      env: {
        ...process.env,
        npm_execpath: cli,
        npm_config_user_agent: 'yarn/1',
        PKGSTEWARD_STARTUP_TIMEOUT_MS: timeout,
      },
      encoding: 'utf8',
      timeout: 5000,
    });
    assert.equal(result.error, undefined);
    assert.equal(result.status, 1, timeout);
    assert.match(result.stderr, /PKGSTEWARD_STARTUP_TIMEOUT_MS/);
    assert.doesNotMatch(result.stdout, /unexpected app launch/);
  }
});

test('root start reports browser readiness only when browser opening is enabled', (t) => {
  const { launcher, cli, eventsFile } = setupFakeLauncher(
    t,
    [
      "const { writeFileSync } = require('node:fs');",
      "const { basename } = require('node:path');",
      "const app = basename(process.cwd());",
      "if (app === 'api') {",
      "  if (process.env.TEST_EVENTS_FILE) writeFileSync(process.env.TEST_EVENTS_FILE, String(process.pid));",
      "  setTimeout(() => console.log('Application is running on: http://127.0.0.1:24681/api/v1'), 80);",
      "  setTimeout(() => { console.log('TEST API fallback exit'); process.exit(99); }, 4000);",
      '} else {',
      "  console.log('Local: invalid-not-loopback-so-no-browser-tab');",
      "  console.log('Ready in 10 ms');",
      '  setTimeout(() => process.exit(5), 150);',
      '}',
    ].join('\n'),
  );

  const env = {
    ...process.env,
    npm_execpath: cli,
    npm_config_user_agent: 'yarn/1',
    PKGSTEWARD_STARTUP_TIMEOUT_MS: String(startupTimeoutMs),
    TEST_EVENTS_FILE: eventsFile,
  };
  delete env.PKGSTEWARD_NO_BROWSER;

  const devResult = spawnSync(process.execPath, [launcher, 'dev'], {
    env,
    encoding: 'utf8',
    timeout: 5000,
  });
  assert.equal(devResult.status, 5);
  assert.doesNotMatch(devResult.stdout, /Both apps are ready|PkgSteward is ready|Opening /);

  const startResult = spawnSync(process.execPath, [launcher, 'start'], {
    env,
    encoding: 'utf8',
    timeout: 5000,
  });
  assert.equal(startResult.status, 5);
  assert.match(startResult.stdout, /PkgSteward is ready; open the workspace in your browser\./);

  const optOutResult = spawnSync(process.execPath, [launcher, 'start'], {
    env: { ...env, PKGSTEWARD_NO_BROWSER: '1' },
    encoding: 'utf8',
    timeout: 5000,
  });
  assert.equal(optOutResult.error, undefined);
  assert.equal(optOutResult.status, 5);
  assert.match(optOutResult.stdout, /\[run-apps\] Starting PkgSteward\.\.\./);
  assert.match(optOutResult.stdout, /\[run-apps\] Ready:/);
  assert.doesNotMatch(optOutResult.stdout, /\[api\]|\[web\]|\/api\/v1|24681|PkgSteward is ready|Opening |Could not open a browser/);
  assert.match(optOutResult.stderr, /PkgSteward stopped unexpectedly \(exit code 5\)/);
  assert.doesNotMatch(optOutResult.stderr, /apps\/(?:api|web)/);
  assert.doesNotMatch(optOutResult.stdout, /TEST API fallback exit/);
  const apiPid = readFileSync(eventsFile, 'utf8').trim();
  assert.ok(/^\d+$/.test(apiPid), 'the fake API process must record its PID');
  assert.throws(() => process.kill(Number(apiPid), 0), { code: 'ESRCH' });
});

test('root launcher installs missing app dependencies before running tasks and aborts if install fails', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'pkgsteward-run-install-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const folder of ['scripts/runtime', 'scripts/cli', 'apps/api/src/config', 'apps/web']) {
    mkdirSync(join(root, folder), { recursive: true });
  }
  const launcher = join(root, 'scripts', 'runtime', 'run-apps.mjs');
  const cli = join(root, 'cli.cjs');
  const eventsFile = join(root, 'events.log');
  copyFileSync(new URL('./defaults-loader.mjs', import.meta.url), join(root, 'scripts', 'runtime', 'defaults-loader.mjs'));
  copyFileSync(
    new URL('../../apps/api/src/config/pkgsteward.defaults.json', import.meta.url),
    join(root, 'apps', 'api', 'src', 'config', 'pkgsteward.defaults.json'),
  );
  copyFileSync(new URL('./package-manager.mjs', import.meta.url), join(root, 'scripts', 'runtime', 'package-manager.mjs'));
  copyFileSync(new URL('../cli/console-ui.mjs', import.meta.url), join(root, 'scripts', 'cli', 'console-ui.mjs'));
  copyFileSync(new URL('./port-resolver.mjs', import.meta.url), join(root, 'scripts', 'runtime', 'port-resolver.mjs'));
  copyFileSync(new URL('./loopback-browser.mjs', import.meta.url), join(root, 'scripts', 'runtime', 'loopback-browser.mjs'));
  copyFileSync(new URL('./run-apps.mjs', import.meta.url), launcher);
  writeFileSync(
    cli,
    [
      "const { appendFileSync, mkdirSync, writeFileSync } = require('node:fs');",
      "const { basename, join } = require('node:path');",
      'const app = basename(process.cwd());',
      'const args = process.argv.slice(2);',
      'appendFileSync(process.env.TEST_EVENTS_FILE, `${app}:${args.join(" ")}\\n`);',
      "if (args[0] === 'install') {",
      "  if (process.env.TEST_FAIL_INSTALL === app) process.exit(9);",
      "  mkdirSync(join(process.cwd(), 'node_modules', 'node-pty'), { recursive: true });",
      "  writeFileSync(join(process.cwd(), 'node_modules', 'node-pty', 'package.json'), '{}');",
      "  mkdirSync(join(process.cwd(), 'node_modules', '@xterm', 'xterm'), { recursive: true });",
      "  writeFileSync(join(process.cwd(), 'node_modules', '@xterm', 'xterm', 'package.json'), '{}');",
      '  process.exit(0);',
      '}',
      'process.exit(0);',
    ].join('\n'),
  );

  writeFileSync(
    join(root, 'apps', 'api', 'package.json'),
    JSON.stringify({ dependencies: { 'node-pty': '1.1.0' } }),
  );
  writeFileSync(
    join(root, 'apps', 'web', 'package.json'),
    JSON.stringify({ dependencies: { '@xterm/xterm': '5.5.0' } }),
  );

  writeFileSync(eventsFile, '');
  const firstRun = spawnSync(process.execPath, [launcher, 'build'], {
    env: {
      ...process.env,
      npm_execpath: cli,
      npm_config_user_agent: 'pnpm/11.0.0',
      TEST_EVENTS_FILE: eventsFile,
    },
    encoding: 'utf8',
    timeout: 5000,
  });
  assert.equal(firstRun.error, undefined);
  assert.equal(firstRun.status, 0, firstRun.stderr);
  assert.deepEqual(readFileSync(eventsFile, 'utf8').trim().split(/\r?\n/), [
    'api:install',
    'web:install',
    'api:run build',
    'web:run build',
  ]);

  // Second run has node_modules/<pkg>/package.json already on disk: no install runs.
  writeFileSync(eventsFile, '');
  const secondRun = spawnSync(process.execPath, [launcher, 'build'], {
    env: {
      ...process.env,
      npm_execpath: cli,
      npm_config_user_agent: 'pnpm/11.0.0',
      TEST_EVENTS_FILE: eventsFile,
    },
    encoding: 'utf8',
    timeout: 5000,
  });
  assert.equal(secondRun.error, undefined);
  assert.equal(secondRun.status, 0, secondRun.stderr);
  assert.deepEqual(readFileSync(eventsFile, 'utf8').trim().split(/\r?\n/), [
    'api:run build',
    'web:run build',
  ]);

  // Missing dependency whose install fails must stop before launching any app.
  rmSync(join(root, 'apps', 'api', 'node_modules'), { recursive: true, force: true });
  writeFileSync(eventsFile, '');
  const failedRun = spawnSync(process.execPath, [launcher, 'dev'], {
    env: {
      ...process.env,
      npm_execpath: cli,
      npm_config_user_agent: 'npm/10.0.0',
      TEST_EVENTS_FILE: eventsFile,
      TEST_FAIL_INSTALL: 'api',
    },
    encoding: 'utf8',
    timeout: 5000,
  });
  assert.equal(failedRun.error, undefined);
  assert.equal(failedRun.status, 9);
  assert.match(failedRun.stderr, /npm install failed in apps\/api/);
  assert.deepEqual(readFileSync(eventsFile, 'utf8').trim().split(/\r?\n/), ['api:install']);
});

test('root launcher stops if a successful install leaves a dependency missing', (t) => {
  const { launcher, cli, eventsFile } = setupFakeLauncher(t, [
    "const { appendFileSync } = require('node:fs');",
    "appendFileSync(process.env.TEST_EVENTS_FILE, process.argv.slice(2).join(' ') + '\\n');",
  ].join('\n'));
  const apiManifest = join(dirname(launcher), '..', '..', 'apps', 'api', 'package.json');
  writeFileSync(apiManifest, JSON.stringify({ devDependencies: { '@fixture/compiler': '1.0.0' } }));

  const result = spawnSync(process.execPath, [launcher, 'build'], {
    env: {
      ...process.env,
      npm_execpath: cli,
      npm_config_user_agent: 'npm/10',
      TEST_EVENTS_FILE: eventsFile,
    },
    encoding: 'utf8',
    timeout: 5000,
  });
  assert.equal(result.error, undefined);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /apps\/api.*@fixture\/compiler.*still missing/);
  assert.equal(readFileSync(eventsFile, 'utf8').trim(), 'install');
});

test('root launcher rejects invalid dependency maps before any install or task', (t) => {
  const { launcher, cli } = setupFakeLauncher(t, "console.log('unexpected command');");
  const apps = join(dirname(launcher), '..', '..', 'apps');
  for (const app of ['api', 'web']) {
    for (const field of ['dependencies', 'devDependencies']) {
      for (const value of [null, [], ['fixture'], 'fixture', 1, true]) {
        writeFileSync(join(apps, 'api', 'package.json'), JSON.stringify({ dependencies: { missing: '1.0.0' } }));
        writeFileSync(join(apps, 'web', 'package.json'), '{}');
        writeFileSync(join(apps, app, 'package.json'), JSON.stringify({ [field]: value }));
        for (const mode of ['build', 'dev', 'start']) {
          const result = spawnSync(process.execPath, [launcher, mode], {
            env: { ...process.env, npm_execpath: cli, npm_config_user_agent: 'pnpm/11', PKGSTEWARD_NO_BROWSER: '1' },
            encoding: 'utf8',
            timeout: 5000,
          });
          assert.equal(result.error, undefined);
          assert.equal(result.status, 1);
          assert.ok(result.stderr.includes(`Invalid apps/${app}/package.json: ${field} must be a JSON object.`), result.stderr);
          assert.equal(result.stdout, '');
        }
      }
    }
  }
});

test('root launcher accepts omitted and object dependency maps', (t) => {
  const { launcher, cli } = setupFakeLauncher(t, "console.log('fixture build');");
  const apps = join(dirname(launcher), '..', '..', 'apps');
  for (const app of ['api', 'web']) {
    const dependency = join(apps, app, 'node_modules', '@fixture', 'installed');
    mkdirSync(dependency, { recursive: true });
    writeFileSync(join(dependency, 'package.json'), '{}');
  }
  for (const manifest of [{}, { dependencies: {}, devDependencies: {} }, {
    dependencies: { '@fixture/installed': '1.0.0' },
    devDependencies: { '@fixture/installed': '1.0.0' },
  }]) {
    for (const app of ['api', 'web']) writeFileSync(join(apps, app, 'package.json'), JSON.stringify(manifest));
    const result = spawnSync(process.execPath, [launcher, 'build'], {
      env: { ...process.env, npm_execpath: cli, npm_config_user_agent: 'pnpm/11' },
      encoding: 'utf8',
      timeout: 5000,
    });
    assert.equal(result.error, undefined);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.match(/fixture build/g)?.length, 2);
    assert.doesNotMatch(result.stdout, /install in/);
  }
});

test('root launcher identifies an invalid app manifest before running a task', (t) => {
  const { launcher, cli } = setupFakeLauncher(t, "console.log('unexpected command');");
  const manifest = join(dirname(launcher), '..', '..', 'apps', 'web', 'package.json');

  for (const contents of ['{"dependencies":', 'null', '[]']) {
    writeFileSync(manifest, contents);
    const result = spawnSync(process.execPath, [launcher, 'build'], {
      env: { ...process.env, npm_execpath: cli, npm_config_user_agent: 'npm/10' },
      encoding: 'utf8',
      timeout: 5000,
    });
    assert.equal(result.error, undefined);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /^\[run-apps\] Invalid apps\/web\/package\.json:/);
    assert.doesNotMatch(result.stdout, /unexpected command/);
  }
});

test('root launcher rejects missing or unsupported package manager context before invoking any CLI', (t) => {
  const { launcher, cli, eventsFile } = setupFakeLauncher(
    t,
    "require('node:fs').appendFileSync(process.env.TEST_EVENTS_FILE, 'invoked\\n'); process.exit(99);",
  );
  const cases = [
    { label: 'missing npm_execpath', npm_config_user_agent: 'pnpm/11.0.0', npm_execpath: undefined },
    { label: 'empty npm_execpath', npm_config_user_agent: 'npm/11.0.0', npm_execpath: '' },
    { label: 'missing npm_config_user_agent', npm_config_user_agent: undefined, npm_execpath: cli },
    { label: 'empty npm_config_user_agent', npm_config_user_agent: '', npm_execpath: cli },
    { label: 'unsupported manager bun', npm_config_user_agent: 'bun/1.2.0', npm_execpath: cli },
  ];

  for (const mode of ['dev', 'build', 'start']) {
    for (const item of cases) {
      writeFileSync(eventsFile, '');
      const env = { ...process.env, TEST_EVENTS_FILE: eventsFile };
      if (item.npm_config_user_agent === undefined) delete env.npm_config_user_agent;
      else env.npm_config_user_agent = item.npm_config_user_agent;
      if (item.npm_execpath === undefined) delete env.npm_execpath;
      else env.npm_execpath = item.npm_execpath;

      const result = spawnSync(process.execPath, [launcher, mode], { env, encoding: 'utf8', timeout: 5000 });
      assert.equal(result.error, undefined, `${mode}/${item.label}`);
      assert.equal(result.status, 1, `${mode}/${item.label}`);
      const expectedNpm = `npm run ${mode}`;
      assert.equal(
        result.stderr.trim(),
        `[run-apps] Run "${expectedNpm}", "pnpm ${mode}" or "yarn ${mode}" at the repository root.`,
        `${mode}/${item.label}`,
      );
      assert.equal(result.stdout, '', `${mode}/${item.label}`);
      assert.equal(readFileSync(eventsFile, 'utf8'), '', `${mode}/${item.label}`);
    }
  }
});

test('root dependency repair preserves supported explicit Yarn flags and ignores invalid metadata', (t) => {
  const createRepairFixture = (failInstallApp, leaveMissing) => {
    const root = mkdtempSync(join(tmpdir(), 'pkgsteward-run-repair-flags-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    for (const folder of ['scripts/runtime', 'scripts/cli', 'apps/api/src/config', 'apps/web']) {
      mkdirSync(join(root, folder), { recursive: true });
    }
    const launcher = join(root, 'scripts', 'runtime', 'run-apps.mjs');
    const cli = join(root, 'cli.cjs');
    const eventsFile = join(root, 'events.log');
    copyFileSync(new URL('./defaults-loader.mjs', import.meta.url), join(root, 'scripts', 'runtime', 'defaults-loader.mjs'));
    copyFileSync(
      new URL('../../apps/api/src/config/pkgsteward.defaults.json', import.meta.url),
      join(root, 'apps', 'api', 'src', 'config', 'pkgsteward.defaults.json'),
    );
    copyFileSync(new URL('./package-manager.mjs', import.meta.url), join(root, 'scripts', 'runtime', 'package-manager.mjs'));
    copyFileSync(new URL('../cli/console-ui.mjs', import.meta.url), join(root, 'scripts', 'cli', 'console-ui.mjs'));
    copyFileSync(new URL('./port-resolver.mjs', import.meta.url), join(root, 'scripts', 'runtime', 'port-resolver.mjs'));
    copyFileSync(new URL('./loopback-browser.mjs', import.meta.url), join(root, 'scripts', 'runtime', 'loopback-browser.mjs'));
    copyFileSync(new URL('./run-apps.mjs', import.meta.url), launcher);
    writeFileSync(
      join(root, 'apps', 'api', 'package.json'),
      JSON.stringify({ dependencies: { 'fixture-api': '1.0.0' } }),
    );
    writeFileSync(
      join(root, 'apps', 'web', 'package.json'),
      JSON.stringify({ dependencies: { 'fixture-web': '1.0.0' } }),
    );
    writeFileSync(
      cli,
      [
        "const { appendFileSync, mkdirSync, writeFileSync } = require('node:fs');",
        "const { basename, join } = require('node:path');",
        'const app = basename(process.cwd());',
        'const args = process.argv.slice(2);',
        'appendFileSync(process.env.TEST_EVENTS_FILE, JSON.stringify({ app, args }) + "\\n");',
        "if (args[0] === 'install') {",
        `  if (${JSON.stringify(failInstallApp)} === app) process.exit(8);`,
        `  if (!${JSON.stringify(leaveMissing)}) {`,
        "    const dep = app === 'api' ? 'fixture-api' : 'fixture-web';",
        "    mkdirSync(join(process.cwd(), 'node_modules', dep), { recursive: true });",
        "    writeFileSync(join(process.cwd(), 'node_modules', dep, 'package.json'), '{}');",
        '  }',
        '}',
      ].join('\n'),
    );
    return { root, launcher, cli, eventsFile };
  };

  const cases = [
    ['yarn', '{"original":["install","--non-interactive"]}', ['install', '--non-interactive']],
    ['yarn', '{"original":["install","--offline"]}', ['install', '--offline']],
    [
      'yarn',
      '{"original":["build","--offline","--non-interactive","--ignore-scripts"]}',
      ['install', '--non-interactive', '--offline'],
    ],
    ['yarn', '{"original":["install","--offline=false"]}', ['install']],
    ['yarn', 'invalid JSON', ['install']],
    ['npm', '{"original":["install","--offline","--non-interactive"]}', ['install']],
    ['pnpm', '{"original":["install","--offline","--non-interactive"]}', ['install']],
  ];

  for (const [manager, argv, expectedInstallArgs] of cases) {
    const { launcher, cli, eventsFile } = createRepairFixture('', false);
    writeFileSync(eventsFile, '');
    const result = spawnSync(process.execPath, [launcher, 'build'], {
      env: {
        ...process.env,
        npm_execpath: cli,
        npm_config_user_agent: `${manager}/1.22.0`,
        npm_config_argv: argv,
        TEST_EVENTS_FILE: eventsFile,
      },
      encoding: 'utf8',
      timeout: 5000,
    });
    assert.equal(result.error, undefined, `${manager}: ${argv}`);
    assert.equal(result.status, 0, result.stderr);
    const events = readFileSync(eventsFile, 'utf8')
      .trim()
      .split(/\r?\n/)
      .map((line) => JSON.parse(line));
    assert.deepEqual(
      events,
      [
        { app: 'api', args: expectedInstallArgs },
        { app: 'web', args: expectedInstallArgs },
        { app: 'api', args: ['run', 'build'] },
        { app: 'web', args: ['run', 'build'] },
      ],
      `${manager}: ${argv}`,
    );
  }

  // Flagged Yarn repair still fails cleanly if dependency stays missing after install.
  {
    const { launcher, cli, eventsFile } = createRepairFixture('', true);
    writeFileSync(eventsFile, '');
    const result = spawnSync(process.execPath, [launcher, 'build'], {
      env: {
        ...process.env,
        npm_execpath: cli,
        npm_config_user_agent: 'yarn/1',
        npm_config_argv: '{"original":["build","--offline"]}',
        TEST_EVENTS_FILE: eventsFile,
      },
      encoding: 'utf8',
      timeout: 5000,
    });
    assert.equal(result.error, undefined);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /apps\/api: fixture-api is still missing after yarn install/);
    const events = readFileSync(eventsFile, 'utf8')
      .trim()
      .split(/\r?\n/)
      .map((line) => JSON.parse(line));
    assert.deepEqual(events, [{ app: 'api', args: ['install', '--offline'] }]);
  }

  // Flagged Yarn repair still propagates install failures before invoking web or tasks.
  {
    const { launcher, cli, eventsFile } = createRepairFixture('api', false);
    writeFileSync(eventsFile, '');
    const result = spawnSync(process.execPath, [launcher, 'build'], {
      env: {
        ...process.env,
        npm_execpath: cli,
        npm_config_user_agent: 'yarn/1',
        npm_config_argv: '{"original":["build","--non-interactive","--offline"]}',
        TEST_EVENTS_FILE: eventsFile,
      },
      encoding: 'utf8',
      timeout: 5000,
    });
    assert.equal(result.error, undefined);
    assert.equal(result.status, 8);
    assert.match(result.stderr, /yarn install failed in apps\/api \(exit code 8\)/);
    const events = readFileSync(eventsFile, 'utf8')
      .trim()
      .split(/\r?\n/)
      .map((line) => JSON.parse(line));
    assert.deepEqual(events, [{ app: 'api', args: ['install', '--non-interactive', '--offline'] }]);
  }
});

test('root launcher reports child spawn errors without launching web or hanging startup timer', (t) => {
  const { launcher, eventsFile } = setupFakeLauncher(t, "console.log('should never execute');");
  const missingCliBinary = join(dirname(launcher), '..', '..', 'missing-cli-binary');
  assert.equal(existsSync(missingCliBinary), false);

  for (const mode of ['dev', 'start']) {
    writeFileSync(eventsFile, '');
    const startMs = Date.now();
    const result = spawnSync(process.execPath, [launcher, mode], {
      env: {
        ...process.env,
        npm_execpath: missingCliBinary,
        npm_config_user_agent: 'pnpm/11',
        PKGSTEWARD_NO_BROWSER: '1',
        PKGSTEWARD_STARTUP_TIMEOUT_MS: '5000',
        TEST_EVENTS_FILE: eventsFile,
      },
      encoding: 'utf8',
      timeout: 4500,
    });
    const elapsedMs = Date.now() - startMs;
    assert.equal(result.error, undefined, mode);
    assert.equal(result.signal, null, mode);
    assert.equal(result.status, 1, mode);
    if (mode === 'dev') {
      assert.match(result.stderr, /\[run-apps\] apps\/api:/, mode);
      assert.match(result.stderr, /\[run-apps\] apps\/api stopped \(exit code 1\)\./, mode);
    } else {
      assert.doesNotMatch(result.stderr, /apps\/(?:api|web)/, mode);
      assert.match(result.stderr, /\[run-apps\] PkgSteward stopped unexpectedly \(exit code 1\)/, mode);
    }
    assert.doesNotMatch(result.stderr, /did not become ready/, mode);
    assert.doesNotMatch(result.stdout, /in apps\/web/, mode);
    assert.ok(elapsedMs < 3500, `${mode} took ${elapsedMs}ms, readyTimer should not linger`);
  }
});

test('root start selects OS browser opener once after both apps are ready and validates loopback URLs', (t) => {
  const { launcher, cli, eventsFile } = setupFakeLauncher(
    t,
    [
      "const { writeFileSync } = require('node:fs');",
      "const { basename } = require('node:path');",
      "const app = basename(process.cwd());",
      "if (app === 'api') {",
      "  if (process.env.TEST_EVENTS_FILE) writeFileSync(process.env.TEST_EVENTS_FILE, String(process.pid));",
      "  console.log('Application is running on: http://127.0.0.1:24681/api/v1');",
      "  setTimeout(() => { process.exit(99); }, 5000);",
      '} else {',
      "  console.log('Local: ' + process.env.TEST_WEB_URL);",
      "  console.log('Ready in 10 ms');",
      "  console.log('Ready in 15 ms');",
      '  setTimeout(() => process.exit(4), 120);',
      '}',
    ].join('\n'),
  );
  const preload = join(dirname(launcher), 'mock-browser-opener.cjs');
  const openerLog = join(dirname(launcher), 'opener.log');
  writeFileSync(
    preload,
    [
      "const cp = require('node:child_process');",
      "const { EventEmitter } = require('node:events');",
      "const fs = require('node:fs');",
      "const { syncBuiltinESMExports } = require('node:module');",
      'const realPlatform = process.platform;',
      'if (process.env.TEST_OPENER_PLATFORM) {',
      "  Object.defineProperty(process, 'platform', { value: process.env.TEST_OPENER_PLATFORM, configurable: true });",
      '}',
      'const origSpawn = cp.spawn;',
      'const origSpawnSync = cp.spawnSync;',
      'cp.spawn = function (cmd, args, opts) {',
      "  if (['explorer.exe', 'open', 'xdg-open'].includes(cmd)) {",
      '    fs.appendFileSync(',
      '      process.env.TEST_OPENER_LOG,',
      "      JSON.stringify({ cmd, args, platform: process.platform, detached: opts?.detached, windowsHide: opts?.windowsHide }) + '\\n',",
      '    );',
      '    const child = new EventEmitter();',
      '    child.unref = () => {};',
      "    if (process.env.TEST_OPENER_FAIL === '1') {",
      "      queueMicrotask(() => child.emit('error', new Error('mock opener failed')));",
      '    }',
      '    return child;',
      '  }',
      '  return origSpawn.call(this, cmd, args, opts);',
      '};',
      'cp.spawnSync = function (cmd, args, opts) {',
      "  if (cmd === 'taskkill' && realPlatform !== 'win32') {",
      "    const pidIdx = Array.isArray(args) ? args.indexOf('/PID') : -1;",
      '    const pid = pidIdx >= 0 ? Number(args[pidIdx + 1]) : NaN;',
      '    if (Number.isInteger(pid) && pid > 0) {',
      "      try { process.kill(pid, 'SIGTERM'); } catch {}",
      '    }',
      '    return { status: 0, error: undefined };',
      '  }',
      '  return origSpawnSync.call(this, cmd, args, opts);',
      '};',
      'syncBuiltinESMExports();',
    ].join('\n'),
  );

  const validPlatformCases = [
    ['win32', 'http://127.0.0.1:24680', 'explorer.exe', 'http://127.0.0.1:24680/', {}],
    ['darwin', 'http://localhost:24680', 'open', 'http://localhost:24680/', {}],
    ['linux', 'http://[::1]:24680', 'xdg-open', 'http://[::1]:24680/', { DISPLAY: ':0' }],
  ];

  for (const [platform, rawUrl, expectedCmd, expectedHref, extraEnv] of validPlatformCases) {
    writeFileSync(openerLog, '');
    writeFileSync(eventsFile, '');
    const env = {
      ...process.env,
      npm_execpath: cli,
      npm_config_user_agent: 'pnpm/11',
      PKGSTEWARD_STARTUP_TIMEOUT_MS: String(startupTimeoutMs),
      TEST_EVENTS_FILE: eventsFile,
      TEST_OPENER_LOG: openerLog,
      TEST_OPENER_PLATFORM: platform,
      TEST_WEB_URL: rawUrl,
      ...extraEnv,
    };
    delete env.PKGSTEWARD_NO_BROWSER;
    delete env.TEST_OPENER_FAIL;

    const result = spawnSync(process.execPath, ['--require', preload, launcher, 'start'], {
      env,
      encoding: 'utf8',
      timeout: 6000,
    });
    assert.equal(result.error, undefined, platform);
    assert.equal(result.status, 4, `${platform}: ${result.stderr}`);
    const entries = readFileSync(openerLog, 'utf8')
      .trim()
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => JSON.parse(line));
    assert.deepEqual(entries, [
      { cmd: expectedCmd, args: [expectedHref], platform, detached: true, windowsHide: true },
    ]);
    assert.ok(result.stdout.includes(`[run-apps] Opening ${expectedHref} in your browser`));
    const apiPid = readFileSync(eventsFile, 'utf8').trim();
    assert.ok(/^\d+$/.test(apiPid));
    assert.throws(() => process.kill(Number(apiPid), 0), { code: 'ESRCH' });
  }

  // Headless Linux skips xdg-open and tells the user how to open the URL.
  {
    writeFileSync(openerLog, '');
    writeFileSync(eventsFile, '');
    const env = {
      ...process.env,
      npm_execpath: cli,
      npm_config_user_agent: 'pnpm/11',
      PKGSTEWARD_STARTUP_TIMEOUT_MS: String(startupTimeoutMs),
      TEST_EVENTS_FILE: eventsFile,
      TEST_OPENER_LOG: openerLog,
      TEST_OPENER_PLATFORM: 'linux',
      TEST_WEB_URL: 'http://[::1]:24680',
      DISPLAY: '',
      WAYLAND_DISPLAY: '',
    };
    delete env.PKGSTEWARD_NO_BROWSER;
    delete env.TEST_OPENER_FAIL;

    const result = spawnSync(process.execPath, ['--require', preload, launcher, 'start'], {
      env,
      encoding: 'utf8',
      timeout: 6000,
    });
    assert.equal(result.error, undefined);
    assert.equal(result.status, 4, result.stderr);
    assert.equal(readFileSync(openerLog, 'utf8'), '');
    assert.match(result.stdout, /Headless Linux session detected — open http:\/\/\[::1\]:24680\/ in your browser\./);
  }

  for (const invalidUrl of [
    'https://127.0.0.1:24680',
    'http://0.0.0.0:24680',
    'http://example.com:24680',
    'file:///C:/index.html',
    'not-a-valid-url',
  ]) {
    writeFileSync(openerLog, '');
    const env = {
      ...process.env,
      npm_execpath: cli,
      npm_config_user_agent: 'pnpm/11',
      PKGSTEWARD_STARTUP_TIMEOUT_MS: String(startupTimeoutMs),
      TEST_OPENER_LOG: openerLog,
      TEST_WEB_URL: invalidUrl,
    };
    delete env.PKGSTEWARD_NO_BROWSER;
    delete env.TEST_OPENER_FAIL;

    const result = spawnSync(process.execPath, ['--require', preload, launcher, 'start'], {
      env,
      encoding: 'utf8',
      timeout: 6000,
    });
    assert.equal(result.error, undefined, invalidUrl);
    assert.equal(result.status, 4, invalidUrl);
    assert.equal(readFileSync(openerLog, 'utf8'), '', `${invalidUrl} must not invoke opener`);
    assert.match(result.stdout, /PkgSteward is ready; open the workspace in your browser\./, invalidUrl);
  }

  // Opener spawn error logs user-friendly fallback URL cleanly.
  {
    writeFileSync(openerLog, '');
    const env = {
      ...process.env,
      npm_execpath: cli,
      npm_config_user_agent: 'pnpm/11',
      PKGSTEWARD_STARTUP_TIMEOUT_MS: String(startupTimeoutMs),
      TEST_OPENER_LOG: openerLog,
      TEST_OPENER_PLATFORM: 'linux',
      DISPLAY: ':0',
      TEST_OPENER_FAIL: '1',
      TEST_WEB_URL: 'http://127.0.0.1:24680',
    };
    delete env.PKGSTEWARD_NO_BROWSER;

    const result = spawnSync(process.execPath, ['--require', preload, launcher, 'start'], {
      env,
      encoding: 'utf8',
      timeout: 6000,
    });
    assert.equal(result.error, undefined);
    assert.equal(result.status, 4);
    assert.match(result.stdout, /\[run-apps\] Could not open a browser; open http:\/\/127\.0\.0\.1:24680\/ yourself\./);
  }
});

test('branded mode renders Live Dashboard Card with dynamic URLs, strips clear-screen, compacts boot, and cleans shutdown', (t) => {
  const { launcher, cli, eventsFile } = setupFakeLauncher(t, [
    "const { appendFileSync } = require('node:fs');",
    "const { basename } = require('node:path');",
    "const app = basename(process.cwd());",
    "appendFileSync(process.env.TEST_EVENTS_FILE, `${app}:${process.pid}\\n`);",
    "if (app === 'api') {",
    "  if (process.env.TEST_FAIL_BOOT === 'api') {",
    "    console.log('Boot diagnostic context before crash');",
    "    setTimeout(() => process.exit(12), 20);",
    "  } else {",
    "    console.log('\\x1b[2J\\x1b[3J\\x1b[H');",
    "    console.log('[Nest] 101 LOG [RouterExplorer] Mapped {/api/v1/health, GET} route');",
    "    console.log('Application is running on: http://127.0.0.1:38881/api/v1');",
    "    const ping = setInterval(() => console.log('GET /api/v1/health 200'), 25);",
    "    ping.unref();",
    "    if (process.env.TEST_EMIT_STDERR === '1') setTimeout(() => console.error('RUNTIME_STDERR_MARKER'), 40);",
    "    setTimeout(() => process.exit(99), 10000);",
    "  }",
    '} else {',
    "  console.log('\\x1b[2J\\x1b[H');",
    "  console.log('  ▲ Next.js 16.5.0');",
    "  console.log('Local:   http://127.0.0.1:38880');",
    "  console.log('Ready in 25 ms');",
    "  const ping = setInterval(() => console.log('GET / 200 in 12ms'), 25);",
    "  ping.unref();",
    '  setTimeout(() => process.exit(99), 10000);',
    '}',
  ].join('\n'));
  const preload = join(dirname(launcher), 'branded-interrupt.cjs');
  writeFileSync(preload, [
    "const { stripVTControlCharacters } = require('node:util');",
    "const write = process.stdout.write.bind(process.stdout);",
    "let interrupted = false;",
    "let captured = '';",
    "process.stdout.write = function (chunk, ...args) {",
    "  const result = write(chunk, ...args);",
    "  captured += stripVTControlCharacters(String(chunk));",
    "  const waitQuiet = process.env.TEST_WAIT_QUIET === '1';",
    "  if (!interrupted && captured.includes('PkgSteward Live')) {",
    "    if (waitQuiet) {",
    "      interrupted = true;",
    "      setTimeout(() => process.emit('SIGINT'), 140);",
    "    } else if (captured.includes('GET /api/v1/health 200') && captured.includes('GET / 200 in 12ms')) {",
    "      interrupted = true;",
    "      setTimeout(() => process.emit('SIGINT'), 10);",
    "    }",
    "  }",
    "  return result;",
    "};",
  ].join('\n'));

  for (const mode of ['dev', 'start']) {
    writeFileSync(eventsFile, '');
    const result = spawnSync(process.execPath, ['--require', preload, launcher, mode], {
      env: {
        ...process.env,
        npm_execpath: cli,
        npm_config_user_agent: 'pnpm/11',
        PKGSTEWARD_CONSOLE_UI: 'branded',
        PKGSTEWARD_NO_BROWSER: '1',
        PKGSTEWARD_STARTUP_TIMEOUT_MS: String(startupTimeoutMs),
        WT_SESSION: '1',
        COLUMNS: '96',
        TEST_EVENTS_FILE: eventsFile,
        ...(mode === 'start' ? { TEST_WAIT_QUIET: '1', TEST_EMIT_STDERR: '1' } : {}),
      },
      encoding: 'utf8',
      timeout: 8000,
    });
    assert.equal(result.error, undefined, mode);
    assert.equal(result.status, 0, `${mode}: ${result.stderr}`);
    assert.doesNotMatch(result.stdout, /\x1b\[2J|\x1b\[3J|\x1b\[H|\x1bc/, `${mode} must strip screen clears`);
    const plain = stripFormatting(result.stdout);
    assert.ok(plain.includes(mode === 'dev' ? 'DEV' : 'PROD'), plain);
    assert.doesNotMatch(plain, /Mapped \{\/api\/v1\/health/, `${mode} compact boot must suppress route chatter`);
    assert.doesNotMatch(plain, /Next\.js 16\.5\.0/, `${mode} compact boot must suppress Next banner chatter`);
    if (mode === 'dev') {
      assert.ok(plain.includes('API ▕'), plain);
      assert.ok(plain.includes('WEB ▕'), plain);
      assert.ok(plain.includes('GET /api/v1/health 200'), plain);
      assert.ok(plain.includes('GET / 200 in 12ms'), plain);
      assert.ok(plain.includes('http://127.0.0.1:38881/api/v1'), 'Must show dynamic API URL in dev mode');
      assert.ok(plain.includes('http://127.0.0.1:38881/swagger'), 'Must derive Swagger URL dynamically in dev mode');
      assert.ok(plain.includes('All services stopped cleanly'), plain);
    } else {
      assert.ok(plain.includes('Starting PkgSteward'), plain);
      assert.ok(plain.includes('Workspace ready'), plain);
      assert.ok(plain.includes('APP'), plain);
      assert.doesNotMatch(plain, /Sequential Boot \(API -> Web\)/, 'PROD mode must hide sequential boot wiring');
      assert.doesNotMatch(plain, /Backend API|Web Studio|API ▕|WEB ▕|38881|\/api\/v1|\/swagger/, 'PROD mode must hide internal services, ports, and Swagger');
      assert.doesNotMatch(plain, /GET \/api\/v1\/health 200/, 'PROD mode must keep routine runtime API stdout quiet');
      assert.doesNotMatch(plain, /GET \/ 200 in 12ms/, 'PROD mode must keep routine runtime Web stdout quiet');
      assert.match(stripFormatting(result.stderr), /RUNTIME_STDERR_MARKER/, 'PROD mode must still forward stderr');
      assert.ok(plain.includes('PkgSteward stopped cleanly.'), plain);
    }
    assert.ok(plain.includes('http://127.0.0.1:38880'), 'Must show dynamic Web UI URL');
    assert.equal(plain.match(/PkgSteward Live/g)?.length, 1, 'Dashboard card must never duplicate on watch reload');
    const children = readFileSync(eventsFile, 'utf8').trim().split(/\r?\n/).map((line) => line.split(':'));
    assert.equal(children.length, 2);
    for (const [, pid] of children) {
      assert.throws(() => process.kill(Number(pid), 0), { code: 'ESRCH' });
    }
  }

  // Pre-ready failure flushes buffered startup logs so diagnostics are never hidden.
  const crashRes = spawnSync(process.execPath, [launcher, 'dev'], {
    env: {
      ...process.env,
      npm_execpath: cli,
      npm_config_user_agent: 'pnpm/11',
      PKGSTEWARD_CONSOLE_UI: 'branded',
      PKGSTEWARD_NO_BROWSER: '1',
      PKGSTEWARD_STARTUP_TIMEOUT_MS: String(startupTimeoutMs),
      WT_SESSION: '1',
      COLUMNS: '96',
      TEST_EVENTS_FILE: eventsFile,
      TEST_FAIL_BOOT: 'api',
    },
    encoding: 'utf8',
    timeout: 6000,
  });
  assert.equal(crashRes.status, 12);
  assert.ok(stripFormatting(crashRes.stdout).includes('Boot diagnostic context before crash'));

  // PKGSTEWARD_VERBOSE=1 streams startup chatter immediately while still stripping clear-screen codes.
  const verboseRes = spawnSync(process.execPath, ['--require', preload, launcher, 'dev'], {
    env: {
      ...process.env,
      npm_execpath: cli,
      npm_config_user_agent: 'pnpm/11',
      PKGSTEWARD_CONSOLE_UI: 'branded',
      PKGSTEWARD_VERBOSE: '1',
      PKGSTEWARD_NO_BROWSER: '1',
      PKGSTEWARD_STARTUP_TIMEOUT_MS: String(startupTimeoutMs),
      WT_SESSION: '1',
      COLUMNS: '96',
      TEST_EVENTS_FILE: eventsFile,
    },
    encoding: 'utf8',
    timeout: 8000,
  });
  assert.equal(verboseRes.status, 0, verboseRes.stderr);
  assert.doesNotMatch(verboseRes.stdout, /\x1b\[2J|\x1b\[3J|\x1b\[H|\x1bc/);
  const plainVerbose = stripFormatting(verboseRes.stdout);
  assert.ok(plainVerbose.includes('Mapped {/api/v1/health, GET}'));
  assert.ok(plainVerbose.includes('Next.js 16.5.0'));

  // start mode with PKGSTEWARD_VERBOSE=1 also streams runtime stdout lines
  const startVerboseRes = spawnSync(process.execPath, ['--require', preload, launcher, 'start'], {
    env: {
      ...process.env,
      npm_execpath: cli,
      npm_config_user_agent: 'pnpm/11',
      PKGSTEWARD_CONSOLE_UI: 'branded',
      PKGSTEWARD_VERBOSE: '1',
      PKGSTEWARD_NO_BROWSER: '1',
      PKGSTEWARD_STARTUP_TIMEOUT_MS: String(startupTimeoutMs),
      WT_SESSION: '1',
      COLUMNS: '96',
      TEST_EVENTS_FILE: eventsFile,
    },
    encoding: 'utf8',
    timeout: 8000,
  });
  assert.equal(startVerboseRes.status, 0, startVerboseRes.stderr);
  const plainStartVerbose = stripFormatting(startVerboseRes.stdout);
  assert.ok(plainStartVerbose.includes('GET /api/v1/health 200'));
  assert.ok(plainStartVerbose.includes('GET / 200 in 12ms'));

  // dev --mode production omits /swagger from Live card and hides internal service rows in production mode
  const devProdRes = spawnSync(process.execPath, ['--require', preload, launcher, 'dev', '--mode', 'production'], {
    env: {
      ...process.env,
      npm_execpath: cli,
      npm_config_user_agent: 'pnpm/11',
      PKGSTEWARD_CONSOLE_UI: 'branded',
      PKGSTEWARD_NO_BROWSER: '1',
      PKGSTEWARD_STARTUP_TIMEOUT_MS: String(startupTimeoutMs),
      WT_SESSION: '1',
      COLUMNS: '96',
      TEST_EVENTS_FILE: eventsFile,
      TEST_WAIT_QUIET: '1',
    },
    encoding: 'utf8',
    timeout: 8000,
  });
  assert.equal(devProdRes.status, 0, devProdRes.stderr);
  const plainDevProd = stripFormatting(devProdRes.stdout);
  assert.ok(plainDevProd.includes('PkgSteward Live'));
  assert.ok(plainDevProd.includes('APP'));
  assert.doesNotMatch(plainDevProd, /\/swagger|38881|\/api\/v1/);
  assert.doesNotMatch(plainDevProd, /GET \/api\/v1\/health 200/);
  assert.doesNotMatch(plainDevProd, /GET \/ 200 in 12ms/);
});

test('plain start mode suppresses routine post-ready stdout while forwarding stderr and flushing crash context', (t) => {
  const { launcher, cli } = setupFakeLauncher(t, [
    "const { existsSync } = require('node:fs');",
    "const { basename } = require('node:path');",
    "const app = basename(process.cwd());",
    "if (app === 'api') {",
    "  console.log('Application is running on: http://127.0.0.1:38891/api/v1');",
    "  const ping = setInterval(() => { if (!process.env.TEST_READY_FLAG || existsSync(process.env.TEST_READY_FLAG)) console.log('GET /api/v1/health 200'); }, 20);",
    "  ping.unref();",
    "  if (process.env.TEST_PLAIN_ERR === '1') {",
    "    const errTimer = setInterval(() => { if (existsSync(process.env.TEST_READY_FLAG)) { clearInterval(errTimer); console.error('PLAIN_STDERR_MARKER'); } }, 20);",
    "    errTimer.unref();",
    "  }",
    "  setTimeout(() => process.exit(99), 10000);",
    '} else {',
    "  console.log('Local: http://127.0.0.1:38890');",
    "  console.log('Ready in 15 ms');",
    "  const ping = setInterval(() => { if (!process.env.TEST_READY_FLAG || existsSync(process.env.TEST_READY_FLAG)) console.log('GET / 200 in 12ms'); }, 20);",
    "  ping.unref();",
    "  if (process.env.TEST_PLAIN_CRASH === '1') {",
    "    setTimeout(() => { console.log('PLAIN_CRASH_BUFFERED_LINE'); process.exit(8); }, 60);",
    "  } else {",
    "    setTimeout(() => process.exit(99), 10000);",
    "  }",
    '}',
  ].join('\n'));
  const readyFlag = join(dirname(launcher), 'plain-ready.flag');
  const preload = join(dirname(launcher), 'plain-interrupt.cjs');
  writeFileSync(preload, [
    "const { writeFileSync } = require('node:fs');",
    "const write = process.stdout.write.bind(process.stdout);",
    "let captured = '';",
    "let sent = false;",
    "process.stdout.write = function (chunk, ...args) {",
    "  const res = write(chunk, ...args);",
    "  captured += String(chunk);",
    "  if (!sent && captured.includes('[run-apps] Ready: http://127.0.0.1:38890')) {",
    "    sent = true;",
    "    if (process.env.TEST_READY_FLAG) writeFileSync(process.env.TEST_READY_FLAG, '1');",
    "    setTimeout(() => process.emit('SIGINT'), 180);",
    "  }",
    "  return res;",
    "};",
  ].join('\n'));

  const okRes = spawnSync(process.execPath, ['--require', preload, launcher, 'start'], {
    env: {
      ...process.env,
      npm_execpath: cli,
      npm_config_user_agent: 'pnpm/11',
      PKGSTEWARD_CONSOLE_UI: 'plain',
      PKGSTEWARD_NO_BROWSER: '1',
      PKGSTEWARD_STARTUP_TIMEOUT_MS: String(startupTimeoutMs),
      TEST_PLAIN_ERR: '1',
      TEST_READY_FLAG: readyFlag,
    },
    encoding: 'utf8',
    timeout: 8000,
  });
  assert.equal(okRes.status, 0, okRes.stderr);
  assert.match(okRes.stdout, /\[run-apps\] Starting PkgSteward\.\.\./);
  assert.match(okRes.stdout, /\[run-apps\] Ready: http:\/\/127\.0\.0\.1:38890/);
  assert.doesNotMatch(okRes.stdout, /38891|\/api\/v1|\[api\]|\[web\]|GET \/api\/v1\/health 200|GET \/ 200 in 12ms/);
  assert.match(okRes.stderr, /PLAIN_STDERR_MARKER/);

  const crashRes = spawnSync(process.execPath, [launcher, 'start'], {
    env: {
      ...process.env,
      npm_execpath: cli,
      npm_config_user_agent: 'pnpm/11',
      PKGSTEWARD_CONSOLE_UI: 'plain',
      PKGSTEWARD_NO_BROWSER: '1',
      PKGSTEWARD_STARTUP_TIMEOUT_MS: String(startupTimeoutMs),
      TEST_PLAIN_CRASH: '1',
    },
    encoding: 'utf8',
    timeout: 8000,
  });
  assert.equal(crashRes.status, 8);
  assert.match(crashRes.stdout, /PLAIN_CRASH_BUFFERED_LINE/);
  assert.match(crashRes.stderr, /PkgSteward stopped unexpectedly \(exit code 8\)/);
  assert.doesNotMatch(crashRes.stderr, /apps\/web/);
});

test('branded Live Dashboard Card never wraps non-loopback URLs in OSC-8 hyperlinks', (t) => {
  const { launcher, cli } = setupFakeLauncher(t, [
    "const { basename } = require('node:path');",
    "const app = basename(process.cwd());",
    "if (app === 'api') {",
    "  console.log('Application is running on: https://evil.example.com/api/v1');",
    "  setTimeout(() => process.exit(99), 5000);",
    '} else {',
    "  console.log('Local:   http://0.0.0.0:38880');",
    "  console.log('Ready in 10 ms');",
    '  setTimeout(() => process.exit(0), 60);',
    '}',
  ].join('\n'));

  const result = spawnSync(process.execPath, [launcher, 'dev'], {
    env: {
      ...process.env,
      npm_execpath: cli,
      npm_config_user_agent: 'pnpm/11',
      PKGSTEWARD_CONSOLE_UI: 'branded',
      PKGSTEWARD_NO_BROWSER: '1',
      PKGSTEWARD_STARTUP_TIMEOUT_MS: String(startupTimeoutMs),
      WT_SESSION: '1',
      COLUMNS: '96',
    },
    encoding: 'utf8',
    timeout: 6000,
  });
  assert.equal(result.error, undefined);
  assert.equal(result.status, 1);
  assert.ok(result.stdout.includes('PkgSteward Live'));
  assert.doesNotMatch(result.stdout, /\x1b\]8;;/, 'Non-loopback URLs must never emit OSC-8 hyperlinks');
});

test('branded build renders BUILD hero, step timings, Production Build Ready Card, and ASCII fallback', (t) => {
  const { launcher, cli } = setupFakeLauncher(t, "console.log('compiled fixture');");

  const unicodeRes = spawnSync(process.execPath, [launcher, 'build'], {
    env: {
      ...process.env,
      npm_execpath: cli,
      npm_config_user_agent: 'npm/10',
      PKGSTEWARD_CONSOLE_UI: 'branded',
      WT_SESSION: '1',
      COLUMNS: '96',
    },
    encoding: 'utf8',
    timeout: 5000,
  });
  assert.equal(unicodeRes.status, 0, unicodeRes.stderr);
  const plainUnicode = stripFormatting(unicodeRes.stdout);
  assert.ok(plainUnicode.includes('BUILD'));
  assert.ok(plainUnicode.includes('Production Build Ready'));
  assert.ok(plainUnicode.includes('npm run start'));

  const asciiRes = spawnSync(process.execPath, [launcher, 'build'], {
    env: {
      ...process.env,
      npm_execpath: cli,
      npm_config_user_agent: 'pnpm/11',
      PKGSTEWARD_CONSOLE_UI: 'branded',
      NO_COLOR: '1',
      TERM: 'dumb',
      COLUMNS: '96',
      WT_SESSION: '',
      TERM_PROGRAM: '',
      ConEmuPID: '',
      ALACRITTY_LOG: '',
      WEZTERM_EXECUTABLE: '',
    },
    encoding: 'utf8',
    timeout: 5000,
  });
  assert.equal(asciiRes.status, 0, asciiRes.stderr);
  assert.doesNotMatch(asciiRes.stdout, /[^\x00-\x7F]/);
  assert.ok(asciiRes.stdout.includes('Production Build Ready'));
  assert.ok(asciiRes.stdout.includes('pnpm start'));
});

test('root launcher sets PKGSTEWARD_ROOT_MANAGED=1 across dependency repair, sequential build, and live services', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'pkgsteward-root-managed-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const folder of ['scripts/runtime', 'scripts/cli', 'apps/api/dist', 'apps/web/.next']) {
    mkdirSync(join(root, folder), { recursive: true });
  }
  writeFileSync(join(root, 'apps/api/dist/main.js'), '');
  writeFileSync(join(root, 'apps/web/.next/BUILD_ID'), 'fixture');
  mkdirSync(join(root, 'apps', 'api', 'src', 'config'), { recursive: true });
  const launcher = join(root, 'scripts', 'runtime', 'run-apps.mjs');
  const cli = join(root, 'cli.cjs');
  const eventsFile = join(root, 'events.log');
  copyFileSync(new URL('./defaults-loader.mjs', import.meta.url), join(root, 'scripts', 'runtime', 'defaults-loader.mjs'));
  copyFileSync(
    new URL('../../apps/api/src/config/pkgsteward.defaults.json', import.meta.url),
    join(root, 'apps', 'api', 'src', 'config', 'pkgsteward.defaults.json'),
  );
  copyFileSync(new URL('./package-manager.mjs', import.meta.url), join(root, 'scripts', 'runtime', 'package-manager.mjs'));
  copyFileSync(new URL('../cli/console-ui.mjs', import.meta.url), join(root, 'scripts', 'cli', 'console-ui.mjs'));
  copyFileSync(new URL('./port-resolver.mjs', import.meta.url), join(root, 'scripts', 'runtime', 'port-resolver.mjs'));
  copyFileSync(new URL('./loopback-browser.mjs', import.meta.url), join(root, 'scripts', 'runtime', 'loopback-browser.mjs'));
  copyFileSync(new URL('./run-apps.mjs', import.meta.url), launcher);
  writeFileSync(join(root, 'apps/api/package.json'), JSON.stringify({ dependencies: { depA: '1.0.0' } }));
  writeFileSync(join(root, 'apps/web/package.json'), '{}');
  writeFileSync(
    cli,
    [
      "const { appendFileSync, mkdirSync, writeFileSync } = require('node:fs');",
      "const { basename, join } = require('node:path');",
      "const app = basename(process.cwd());",
      "const args = process.argv.slice(2);",
      "appendFileSync(process.env.TEST_EVENTS_FILE, JSON.stringify({ app, args, rootManaged: process.env.PKGSTEWARD_ROOT_MANAGED }) + '\\n');",
      "if (args[0] === 'install') {",
      "  mkdirSync(join(process.cwd(), 'node_modules', 'depA'), { recursive: true });",
      "  writeFileSync(join(process.cwd(), 'node_modules', 'depA', 'package.json'), '{}');",
      "  process.exit(0);",
      "}",
      "if (app === 'api' && args[1] === 'dev') {",
      "  console.log('Application is running on: http://127.0.0.1:38991/api/v1');",
      "  setTimeout(() => process.exit(0), 2000);",
      "} else if (app === 'web' && args[1] === 'dev') {",
      "  console.log('Local: http://127.0.0.1:38990');",
      "  console.log('Ready in 5 ms');",
      "  process.exit(0);",
      "}",
    ].join('\n'),
  );

  writeFileSync(eventsFile, '');
  const buildRes = spawnSync(process.execPath, [launcher, 'build'], {
    env: { ...process.env, npm_execpath: cli, npm_config_user_agent: 'pnpm/11', TEST_EVENTS_FILE: eventsFile },
    encoding: 'utf8',
    timeout: 5000,
  });
  assert.equal(buildRes.status, 0, buildRes.stderr);
  const buildEvents = readFileSync(eventsFile, 'utf8').trim().split(/\r?\n/).map((line) => JSON.parse(line));
  assert.deepEqual(buildEvents.map((e) => e.rootManaged), ['1', '1', '1']);

  writeFileSync(eventsFile, '');
  const devRes = spawnSync(process.execPath, [launcher, 'dev'], {
    env: {
      ...process.env,
      npm_execpath: cli,
      npm_config_user_agent: 'pnpm/11',
      PKGSTEWARD_NO_BROWSER: '1',
      PKGSTEWARD_STARTUP_TIMEOUT_MS: String(startupTimeoutMs),
      TEST_EVENTS_FILE: eventsFile,
    },
    encoding: 'utf8',
    timeout: 5000,
  });
  assert.equal(devRes.status, 1, devRes.stderr);
  const devEvents = readFileSync(eventsFile, 'utf8').trim().split(/\r?\n/).map((line) => JSON.parse(line));
  assert.deepEqual(devEvents.map((e) => e.rootManaged), ['1', '1']);
});

test('root launcher validates --port and PORT strictly (1024..65535) before launching any app', (t) => {
  const { launcher, cli } = setupFakeLauncher(t, "console.log('unexpected launch'); process.exit(17);");
  for (const args of [['dev', '--port', '80'], ['dev', '--port', '70000'], ['dev', '--port', 'abc'], ['dev', '--port']]) {
    const res = spawnSync(process.execPath, [launcher, ...args], {
      env: { ...process.env, npm_execpath: cli, npm_config_user_agent: 'pnpm/11' },
      encoding: 'utf8',
      timeout: 5000,
    });
    assert.equal(res.status, 1, JSON.stringify(args));
    assert.equal(res.stdout, '', JSON.stringify(args));
    assert.match(res.stderr, /--port.*1024.*65535/, JSON.stringify(args));
  }
  for (const badPort of ['80', '70000', 'abc']) {
    const res = spawnSync(process.execPath, [launcher, 'dev'], {
      env: { ...process.env, npm_execpath: cli, npm_config_user_agent: 'pnpm/11', PORT: badPort },
      encoding: 'utf8',
      timeout: 5000,
    });
    assert.equal(res.status, 1, badPort);
    assert.equal(res.stdout, '', badPort);
    assert.match(res.stderr, /PORT.*1024.*65535/, badPort);
  }
});

test('root launcher synchronizes ports across api/web, follows CLI > env precedence, and runs from outside monorepo', async (t) => {
  const { launcher, cli, eventsFile } = setupFakeLauncher(t, [
    "const { appendFileSync } = require('node:fs');",
    "const { basename } = require('node:path');",
    "const app = basename(process.cwd());",
    "appendFileSync(process.env.TEST_EVENTS_FILE, JSON.stringify({ app, HOST: process.env.HOST, PORT: process.env.PORT, FRONTEND_PORT: process.env.FRONTEND_PORT, LIST_ORIGIN_CORS: process.env.LIST_ORIGIN_CORS, API_BASE_URL: process.env.API_BASE_URL }) + '\\n');",
    "if (app === 'api') {",
    "  console.log('Application is running on: http://127.0.0.1:' + process.env.PORT + '/api/v1');",
    "  setTimeout(() => process.exit(0), 2000);",
    "} else {",
    "  console.log('Local: http://127.0.0.1:' + process.env.PORT);",
    "  console.log('Ready in 5 ms');",
    "  process.exit(0);",
    "}",
  ].join('\n'));

  const findFreePair = () =>
    new Promise((resolve, reject) => {
      const s1 = net.createServer();
      s1.once('error', reject);
      s1.listen({ host: '127.0.0.1', port: 0, exclusive: true }, () => {
        const p1 = s1.address().port;
        s1.close(() => resolve(p1 < 65535 ? p1 : p1 - 2));
      });
    });

  const cliPort = await findFreePair();
  const envPort = cliPort === 40000 ? 40002 : 40000;
  const outsideDir = mkdtempSync(join(tmpdir(), 'pkgsteward-outside-cwd-'));
  t.after(() => rmSync(outsideDir, { recursive: true, force: true }));

  writeFileSync(eventsFile, '');
  const res = spawnSync(process.execPath, [launcher, 'dev', '--port', String(cliPort)], {
    cwd: outsideDir,
    env: {
      ...process.env,
      npm_execpath: cli,
      npm_config_user_agent: 'pnpm/11',
      PORT: String(envPort),
      PKGSTEWARD_NO_BROWSER: '1',
      PKGSTEWARD_STARTUP_TIMEOUT_MS: String(startupTimeoutMs),
      TEST_EVENTS_FILE: eventsFile,
    },
    encoding: 'utf8',
    timeout: 8000,
  });
  assert.equal(res.error, undefined);
  assert.equal(res.status, 1, res.stderr);
  const events = readFileSync(eventsFile, 'utf8').trim().split(/\r?\n/).map((line) => JSON.parse(line));
  assert.equal(events.length, 2);
  const apiEvt = events.find((e) => e.app === 'api');
  const webEvt = events.find((e) => e.app === 'web');
  assert.equal(webEvt.HOST, '127.0.0.1');
  assert.equal(webEvt.PORT, String(cliPort));
  assert.equal(apiEvt.HOST, '127.0.0.1');
  assert.equal(apiEvt.PORT, String(cliPort + 1));
  assert.equal(apiEvt.FRONTEND_PORT, String(cliPort));
  assert.equal(
    apiEvt.LIST_ORIGIN_CORS,
    `http://localhost:${cliPort},http://127.0.0.1:${cliPort},http://[::1]:${cliPort}`,
  );
  assert.equal(webEvt.API_BASE_URL, `http://127.0.0.1:${cliPort + 1}/api/v1`);

  const badOutside = spawnSync(process.execPath, [launcher, 'dev', '--port', '80'], {
    cwd: outsideDir,
    env: { ...process.env, npm_execpath: cli, npm_config_user_agent: 'pnpm/11' },
    encoding: 'utf8',
    timeout: 5000,
  });
  assert.equal(badOutside.status, 1);
  assert.match(badOutside.stderr, /--port.*1024.*65535/);
});

test('root launcher rejects busy explicit ports and auto-probes busy default ports deterministically', async (t) => {
  const { launcher, cli, eventsFile } = setupFakeLauncher(t, [
    "const { appendFileSync } = require('node:fs');",
    "const { basename } = require('node:path');",
    "const app = basename(process.cwd());",
    "appendFileSync(process.env.TEST_EVENTS_FILE, JSON.stringify({ app, PORT: process.env.PORT, FRONTEND_PORT: process.env.FRONTEND_PORT, LIST_ORIGIN_CORS: process.env.LIST_ORIGIN_CORS, API_BASE_URL: process.env.API_BASE_URL }) + '\\n');",
    "if (app === 'api') {",
    "  console.log('Application is running on: http://127.0.0.1:' + process.env.PORT + '/api/v1');",
    "  setTimeout(() => process.exit(0), 2000);",
    "} else {",
    "  console.log('Local: http://127.0.0.1:' + process.env.PORT);",
    "  console.log('Ready in 5 ms');",
    "  process.exit(0);",
    "}",
  ].join('\n'));

  const server = net.createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen({ host: '127.0.0.1', port: 0, exclusive: true }, resolve);
  });
  t.after(() => new Promise((resolve) => server.close(() => resolve())));
  const busyPort = server.address().port;

  for (const [args, extraEnv, expectedSource] of [
    [['dev', '--port', String(busyPort)], {}, '--port'],
    [['dev'], { PORT: String(busyPort) }, 'PORT'],
  ]) {
    writeFileSync(eventsFile, '');
    const res = spawnSync(process.execPath, [launcher, ...args], {
      env: { ...process.env, npm_execpath: cli, npm_config_user_agent: 'pnpm/11', ...extraEnv, TEST_EVENTS_FILE: eventsFile },
      encoding: 'utf8',
      timeout: 5000,
    });
    assert.equal(res.status, 1);
    assert.match(res.stderr, new RegExp(`Port ${busyPort}.*${expectedSource}.*already in use`));
    assert.equal(readFileSync(eventsFile, 'utf8'), '');
  }

  // Simulate EADDRINUSE on default 24680 and 24681 deterministically without touching user's ports.
  const preload = join(dirname(launcher), 'mock-busy-defaults.cjs');
  writeFileSync(
    preload,
    [
      "const net = require('node:net');",
      "const { EventEmitter } = require('node:events');",
      "const { syncBuiltinESMExports } = require('node:module');",
      "const origCreateServer = net.createServer;",
      "const busy = new Set([24680, 24681, 24682]);",
      "net.createServer = function (...args) {",
      "  const s = new EventEmitter();",
      "  s.unref = () => s;",
      "  s.listen = (opts, cb) => {",
      "    const port = typeof opts === 'object' ? opts.port : opts;",
      "    if (busy.has(port)) {",
      "      const err = new Error('listen EADDRINUSE');",
      "      err.code = 'EADDRINUSE';",
      "      queueMicrotask(() => s.emit('error', err));",
      "    } else {",
      "      queueMicrotask(() => cb && cb());",
      "    }",
      "    return s;",
      "  };",
      "  s.close = (cb) => { queueMicrotask(() => cb && cb()); return s; };",
      "  return s;",
      "};",
      "syncBuiltinESMExports();",
      "void origCreateServer;",
    ].join('\n'),
  );
  writeFileSync(eventsFile, '');
  const env = {
    ...process.env,
    npm_execpath: cli,
    npm_config_user_agent: 'pnpm/11',
    PKGSTEWARD_NO_BROWSER: '1',
    PKGSTEWARD_STARTUP_TIMEOUT_MS: String(startupTimeoutMs),
    TEST_EVENTS_FILE: eventsFile,
  };
  delete env.PORT;
  delete env.API_PORT;
  const shiftedRes = spawnSync(process.execPath, ['--require', preload, launcher, 'dev'], {
    env,
    encoding: 'utf8',
    timeout: 8000,
  });
  assert.equal(shiftedRes.error, undefined);
  assert.equal(shiftedRes.status, 1, shiftedRes.stderr);
  assert.match(shiftedRes.stdout, /24680.*http:\/\/127\.0\.0\.1:24683/);
  const events = readFileSync(eventsFile, 'utf8').trim().split(/\r?\n/).map((line) => JSON.parse(line));
  const apiEvt = events.find((e) => e.app === 'api');
  const webEvt = events.find((e) => e.app === 'web');
  assert.equal(webEvt.PORT, '24683');
  assert.equal(apiEvt.PORT, '24684');
  assert.equal(apiEvt.FRONTEND_PORT, '24683');
  assert.equal(webEvt.API_BASE_URL, 'http://127.0.0.1:24684/api/v1');
});
