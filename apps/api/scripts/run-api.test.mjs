import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { stripFormatting } from '../../../scripts/cli/console-ui.mjs';

function createRunApiFixture(t, { nestCliSource, distMainSource, includeSharedUi = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'pkgsteward-run-api-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const apiDir = join(root, 'apps', 'api');
  mkdirSync(join(apiDir, 'scripts'), { recursive: true });
  mkdirSync(join(apiDir, 'src', 'config'), { recursive: true });
  copyFileSync(new URL('./run-api.mjs', import.meta.url), join(apiDir, 'scripts', 'run-api.mjs'));
  copyFileSync(
    new URL('../src/config/pkgsteward.defaults.json', import.meta.url),
    join(apiDir, 'src', 'config', 'pkgsteward.defaults.json'),
  );
  writeFileSync(join(apiDir, 'package.json'), JSON.stringify({ name: '@pkgsteward/api', version: '1.0.0' }));

  if (includeSharedUi) {
    mkdirSync(join(root, 'scripts', 'runtime'), { recursive: true });
    mkdirSync(join(root, 'scripts', 'cli'), { recursive: true });
    copyFileSync(
      new URL('../../../scripts/runtime/defaults-loader.mjs', import.meta.url),
      join(root, 'scripts', 'runtime', 'defaults-loader.mjs'),
    );
    copyFileSync(
      new URL('../../../scripts/cli/console-ui.mjs', import.meta.url),
      join(root, 'scripts', 'cli', 'console-ui.mjs'),
    );
    copyFileSync(
      new URL('../../../scripts/runtime/package-manager.mjs', import.meta.url),
      join(root, 'scripts', 'runtime', 'package-manager.mjs'),
    );
  }

  if (nestCliSource !== undefined) {
    const nestPkgDir = join(apiDir, 'node_modules', '@nestjs', 'cli');
    mkdirSync(join(nestPkgDir, 'bin'), { recursive: true });
    writeFileSync(
      join(nestPkgDir, 'package.json'),
      JSON.stringify({ name: '@nestjs/cli', version: '0.0.0-fixture', main: './bin/nest.js' }),
    );
    writeFileSync(join(nestPkgDir, 'bin', 'nest.js'), nestCliSource);
  }

  if (distMainSource !== undefined) {
    mkdirSync(join(apiDir, 'dist'), { recursive: true });
    writeFileSync(join(apiDir, 'dist', 'main.js'), distMainSource);
  }

  const runApi = (modeArgs, extraEnv = {}, nodeArgs = []) => {
    const args = Array.isArray(modeArgs) ? modeArgs : [modeArgs];
    return spawnSync(process.execPath, [...nodeArgs, join(apiDir, 'scripts', 'run-api.mjs'), ...args], {
      cwd: apiDir,
      env: { ...process.env, ...extraEnv },
      encoding: 'utf8',
      shell: false,
      timeout: 6000,
    });
  };

  return { root, apiDir, runApi };
}

test('run-api rejects unsupported modes and missing start:prod build before emitting any UI', (t) => {
  const { runApi } = createRunApiFixture(t, { nestCliSource: "console.log('should-not-run');" });

  for (const args of [[], ['unknown'], ['toString']]) {
    const res = runApi(args, { PKGSTEWARD_CONSOLE_UI: 'branded', WT_SESSION: '1' });
    assert.equal(res.status, 1);
    assert.equal(res.stdout, '');
    assert.match(res.stderr, /\[run-api\] Mode must be one of:/);
  }

  const missingProd = runApi('start:prod', { PKGSTEWARD_CONSOLE_UI: 'branded', WT_SESSION: '1' });
  assert.equal(missingProd.status, 1);
  assert.equal(missingProd.stdout, '');
  assert.match(missingProd.stderr, /dist[\\/]main\.js/);
});

test('run-api postinstall renders standalone Style C setup card, supports ASCII fallback, and stays silent when root-managed or plain', (t) => {
  const { runApi } = createRunApiFixture(t, { nestCliSource: '' });

  const branded = runApi('postinstall', {
    PKGSTEWARD_CONSOLE_UI: 'branded',
    WT_SESSION: '1',
    COLUMNS: '96',
  });
  assert.equal(branded.status, 0, branded.stderr);
  const plainBranded = stripFormatting(branded.stdout);
  assert.ok(plainBranded.includes('SETUP'));
  assert.ok(plainBranded.includes('Backend API Ready'));
  assert.ok(plainBranded.includes('dev'));
  assert.ok(plainBranded.includes('build'));

  const ascii = runApi('postinstall', {
    PKGSTEWARD_CONSOLE_UI: 'branded',
    NO_COLOR: '1',
    TERM: 'dumb',
    COLUMNS: '96',
    WT_SESSION: '',
    TERM_PROGRAM: '',
    ConEmuPID: '',
    ALACRITTY_LOG: '',
    WEZTERM_EXECUTABLE: '',
  });
  assert.equal(ascii.status, 0, ascii.stderr);
  assert.doesNotMatch(ascii.stdout, /[^\x00-\x7F]/);
  assert.ok(ascii.stdout.includes('Backend API Ready'));

  const managed = runApi('postinstall', {
    PKGSTEWARD_CONSOLE_UI: 'branded',
    PKGSTEWARD_ROOT_MANAGED: '1',
    WT_SESSION: '1',
  });
  assert.equal(managed.status, 0);
  assert.equal(managed.stdout, '');

  const plain = runApi('postinstall', { PKGSTEWARD_CONSOLE_UI: 'plain' });
  assert.equal(plain.status, 0);
  assert.equal(plain.stdout, '');
});

test('run-api build forwards args to Nest CLI cleanly and adapts between branded standalone and root-managed modes', (t) => {
  const { root, runApi } = createRunApiFixture(t, {
    nestCliSource: [
      "const { writeFileSync } = require('node:fs');",
      "const { join } = require('node:path');",
      "console.log('NEST_STDOUT:' + JSON.stringify(process.argv.slice(2)));",
      "if (process.env.TEST_OUT) writeFileSync(process.env.TEST_OUT, JSON.stringify(process.argv.slice(2)));",
      "if (process.env.TEST_FAIL === '1') process.exit(17);",
    ].join('\n'),
  });
  const outFile = join(root, 'nest-args.json');

  const managed = runApi(['build', '--path', 'tsconfig.build.json'], {
    PKGSTEWARD_CONSOLE_UI: 'branded',
    PKGSTEWARD_ROOT_MANAGED: '1',
    WT_SESSION: '1',
    TEST_OUT: outFile,
  });
  assert.equal(managed.status, 0, managed.stderr);
  assert.deepEqual(JSON.parse(readFileSync(outFile, 'utf8')), ['build', '--path', 'tsconfig.build.json']);
  assert.doesNotMatch(stripFormatting(managed.stdout), /API Build Ready/);

  const standalone = runApi('build', {
    PKGSTEWARD_CONSOLE_UI: 'branded',
    WT_SESSION: '1',
    COLUMNS: '96',
  });
  assert.equal(standalone.status, 0, standalone.stderr);
  const plainStandalone = stripFormatting(standalone.stdout);
  assert.ok(plainStandalone.includes('BUILD'));
  assert.ok(plainStandalone.includes('API Build Ready'));
  assert.ok(plainStandalone.includes('start:prod'));

  const failed = runApi('build', {
    PKGSTEWARD_CONSOLE_UI: 'branded',
    WT_SESSION: '1',
    TEST_FAIL: '1',
  });
  assert.equal(failed.status, 17);
  assert.match(failed.stderr, /build failed \(exit code 17\)/);
});

test('run-api dev and start:prod render branded live cards, strip clear-screen, compact boot, and clean up on SIGINT', (t) => {
  const { apiDir, runApi } = createRunApiFixture(t, {
    nestCliSource: [
      "const { appendFileSync } = require('node:fs');",
      "if (process.env.TEST_EVENTS_FILE) appendFileSync(process.env.TEST_EVENTS_FILE, 'nest:' + process.pid + ':' + process.argv.slice(2).join(',') + '\\n');",
      "if (process.env.TEST_CRASH_PRE_READY === '1') {",
      "  console.log('Early TS compilation context');",
      "  setTimeout(() => process.exit(14), 20);",
      "} else {",
      "  console.log('\\x1b[2J\\x1b[3J\\x1b[H');",
      "  console.log('[Nest] 101 LOG [RouterExplorer] Mapped {/api/v1/health, GET} route');",
      "  console.log('Application is running on: ' + (process.env.TEST_API_URL || 'http://127.0.0.1:37771/api/v1'));",
      "  setTimeout(() => console.log('GET /api/v1/health 200'), 20);",
      "  setTimeout(() => console.log('Application is running on: ' + (process.env.TEST_API_URL || 'http://127.0.0.1:37771/api/v1')), 40);",
      "  if (process.env.TEST_SWAGGER_URL) console.log('Swagger is running on: ' + process.env.TEST_SWAGGER_URL);",
      "  setTimeout(() => process.exit(0), Number(process.env.TEST_EXIT_MS || 5000));",
      "}",
    ].join('\n'),
    distMainSource: [
      "console.log('Application is running on: http://127.0.0.1:37781/api/v1');",
      "setTimeout(() => console.log('LOG [HTTP] GET /api/v1/settings -> 200'), 15);",
      "setTimeout(() => console.error('ERR [Bootstrap] Prod stderr marker'), 25);",
      "if (process.env.TEST_PROD_CRASH === '1') {",
      "  setTimeout(() => { console.log('POST_READY_PROD_CRASH_CONTEXT'); process.exit(9); }, 45);",
      "} else {",
      "  setTimeout(() => process.exit(0), 80);",
      "}",
    ].join('\n'),
  });

  const eventsFile = join(apiDir, 'events.log');
  const preload = join(apiDir, 'interrupt.cjs');
  writeFileSync(preload, [
    "const { stripVTControlCharacters } = require('node:util');",
    "const write = process.stdout.write.bind(process.stdout);",
    "let interrupted = false;",
    "let captured = '';",
    "process.stdout.write = function (chunk, ...args) {",
    "  const res = write(chunk, ...args);",
    "  captured += stripVTControlCharacters(String(chunk));",
    "  if (!interrupted && captured.includes('Backend API Live') && captured.includes('GET /api/v1/health 200')) {",
    "    interrupted = true;",
    "    setTimeout(() => process.emit('SIGINT'), 30);",
    "  }",
    "  return res;",
    "};",
  ].join('\n'));

  // Standalone dev mode passes --preserveWatchOutput, suppresses boot chatter, streams runtime logs, and cleans up on SIGINT
  writeFileSync(eventsFile, '');
  const devRes = runApi(
    'dev',
    {
      PKGSTEWARD_CONSOLE_UI: 'branded',
      WT_SESSION: '1',
      COLUMNS: '96',
      TEST_EVENTS_FILE: eventsFile,
    },
    ['--require', preload],
  );
  assert.equal(devRes.status, 0, devRes.stderr);
  assert.doesNotMatch(devRes.stdout, /\x1b\[2J|\x1b\[3J|\x1b\[H|\x1bc/);
  const plainDev = stripFormatting(devRes.stdout);
  assert.ok(plainDev.includes('DEV'));
  assert.doesNotMatch(plainDev, /Mapped \{\/api\/v1\/health/);
  assert.ok(plainDev.includes('API ▕'));
  assert.ok(plainDev.includes('GET /api/v1/health 200'));
  assert.ok(plainDev.includes('http://127.0.0.1:37771/api/v1'));
  assert.ok(plainDev.includes('http://127.0.0.1:37771/swagger'));
  assert.equal(plainDev.match(/Backend API Live/g)?.length, 1);
  assert.ok(plainDev.includes('Backend API stopped cleanly'));
  const pidMatch = readFileSync(eventsFile, 'utf8').match(/nest:(\d+):start,--watch,--preserveWatchOutput/);
  assert.ok(pidMatch, 'dev must pass --preserveWatchOutput to nest start --watch');
  assert.throws(() => process.kill(Number(pidMatch[1]), 0), { code: 'ESRCH' });

  // Pre-ready failure flushes buffered startup logs
  const crashRes = runApi('dev', {
    PKGSTEWARD_CONSOLE_UI: 'branded',
    WT_SESSION: '1',
    COLUMNS: '96',
    TEST_CRASH_PRE_READY: '1',
  });
  assert.equal(crashRes.status, 14);
  assert.ok(stripFormatting(crashRes.stdout).includes('Early TS compilation context'));

  // PKGSTEWARD_VERBOSE=1 streams startup chatter immediately while still stripping clear-screen codes
  const verboseRes = runApi('dev', {
    PKGSTEWARD_CONSOLE_UI: 'branded',
    PKGSTEWARD_VERBOSE: '1',
    WT_SESSION: '1',
    COLUMNS: '96',
    TEST_EXIT_MS: '80',
  });
  assert.equal(verboseRes.status, 0, verboseRes.stderr);
  assert.doesNotMatch(verboseRes.stdout, /\x1b\[2J|\x1b\[3J|\x1b\[H|\x1bc/);
  assert.ok(stripFormatting(verboseRes.stdout).includes('Mapped {/api/v1/health, GET}'));

  // start:prod renders PROD hero, omits /swagger, suppresses routine post-ready stdout, and forwards stderr
  const prodRes = runApi('start:prod', {
    PKGSTEWARD_CONSOLE_UI: 'branded',
    WT_SESSION: '1',
    COLUMNS: '96',
  });
  assert.equal(prodRes.status, 0, prodRes.stderr);
  const plainProd = stripFormatting(prodRes.stdout);
  assert.ok(plainProd.includes('PROD'));
  assert.ok(plainProd.includes('http://127.0.0.1:37781/api/v1'));
  assert.doesNotMatch(plainProd, /\/swagger/);
  assert.doesNotMatch(plainProd, /GET \/api\/v1\/settings/);
  assert.match(stripFormatting(prodRes.stderr), /Prod stderr marker/);

  // start:prod with PKGSTEWARD_VERBOSE=1 streams post-ready runtime stdout
  const prodVerboseRes = runApi('start:prod', {
    PKGSTEWARD_CONSOLE_UI: 'branded',
    PKGSTEWARD_VERBOSE: '1',
    WT_SESSION: '1',
    COLUMNS: '96',
  });
  assert.equal(prodVerboseRes.status, 0, prodVerboseRes.stderr);
  assert.match(stripFormatting(prodVerboseRes.stdout), /GET \/api\/v1\/settings/);

  // start:prod flushes buffered post-ready lines when the server crashes unexpectedly
  const prodCrashRes = runApi('start:prod', {
    PKGSTEWARD_CONSOLE_UI: 'branded',
    WT_SESSION: '1',
    COLUMNS: '96',
    TEST_PROD_CRASH: '1',
  });
  assert.equal(prodCrashRes.status, 9);
  assert.match(stripFormatting(prodCrashRes.stdout), /POST_READY_PROD_CRASH_CONTEXT/);

  // dev --mode production omits unmounted /swagger link on Backend API Live card
  const devProdModeRes = runApi(['dev', '--mode', 'production'], {
    PKGSTEWARD_CONSOLE_UI: 'branded',
    WT_SESSION: '1',
    COLUMNS: '96',
    TEST_EXIT_MS: '80',
  });
  assert.equal(devProdModeRes.status, 0, devProdModeRes.stderr);
  assert.doesNotMatch(stripFormatting(devProdModeRes.stdout), /\/swagger/);

  // Non-loopback URLs never wrap in OSC-8 hyperlinks
  const evilRes = runApi('dev', {
    PKGSTEWARD_CONSOLE_UI: 'branded',
    WT_SESSION: '1',
    COLUMNS: '96',
    TEST_API_URL: 'https://evil.example.com/api/v1',
    TEST_EXIT_MS: '80',
  });
  assert.equal(evilRes.status, 0, evilRes.stderr);
  assert.ok(evilRes.stdout.includes('Backend API Live'));
  assert.doesNotMatch(evilRes.stdout, /\x1b\]8;;/);
});

test('run-api operates cleanly when shared console-ui module is unavailable', (t) => {
  const { runApi } = createRunApiFixture(t, {
    nestCliSource: "console.log('FALLBACK_OK');",
    includeSharedUi: false,
  });

  const devRes = runApi('dev', { PKGSTEWARD_CONSOLE_UI: 'branded', WT_SESSION: '1' });
  assert.equal(devRes.status, 0, devRes.stderr);
  assert.ok(devRes.stdout.includes('FALLBACK_OK'));

  const postRes = runApi('postinstall', { PKGSTEWARD_CONSOLE_UI: 'branded', WT_SESSION: '1' });
  assert.equal(postRes.status, 0);
  assert.equal(postRes.stdout, '');
});

test('run-api validates --port/-p/--mode, strips them from Nest args, and injects env', (t) => {
  const { root, runApi } = createRunApiFixture(t, {
    nestCliSource: [
      "const { writeFileSync } = require('node:fs');",
      "writeFileSync(process.env.TEST_OUT, JSON.stringify({ argv: process.argv.slice(2), PORT: process.env.PORT, MODE: process.env.MODE }));",
      'process.exit(0);',
    ].join('\n'),
  });
  const outFile = join(root, 'api-cli.json');

  for (const args of [
    ['dev', '--port', '80'],
    ['dev', '--port', '70000'],
    ['dev', '--port', 'abc'],
    ['dev', '--port'],
    ['start:prod', '--mode', 'staging'],
  ]) {
    const bad = runApi(args, { PKGSTEWARD_CONSOLE_UI: 'plain' });
    assert.equal(bad.status, 1, JSON.stringify(args));
    assert.equal(bad.stdout, '', JSON.stringify(args));
    assert.match(bad.stderr, /\[run-api\].*(--port|--mode)/, JSON.stringify(args));
  }

  const ok = runApi(['dev', '--', '--port', '24700', '--mode', 'production'], {
    PKGSTEWARD_CONSOLE_UI: 'plain',
    TEST_OUT: outFile,
  });
  assert.equal(ok.status, 0, ok.stderr);
  const payload = JSON.parse(readFileSync(outFile, 'utf8'));
  assert.equal(payload.PORT, '24700');
  assert.equal(payload.MODE, 'production');
  assert.ok(!payload.argv.includes('--port'));
  assert.ok(!payload.argv.includes('24700'));
  assert.ok(!payload.argv.includes('--mode'));
});
