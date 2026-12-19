import assert from 'node:assert/strict';
import net from 'node:net';
import { test } from 'node:test';
import {
  DEFAULT_API_PORT,
  DEFAULT_WEB_PORT,
  FIXED_LOOPBACK_HOST,
  MAX_PORT_PROBE_ATTEMPTS,
  buildLoopbackOrigins,
  parseLauncherCliArgs,
  parsePortValue,
  resolveAvailablePort,
  resolveLauncherPorts,
} from './port-resolver.mjs';

function occupyLoopbackPort(t, port = 0) {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen({ host: FIXED_LOOPBACK_HOST, port, exclusive: true }, () => {
      const address = server.address();
      t.after(
        () =>
          new Promise((closeResolve) => {
            server.close(() => closeResolve());
          }),
      );
      resolve({ server, port: address.port });
    });
  });
}

test('parsePortValue accepts 1024..65535 and rejects invalid/privileged values', () => {
  for (const [input, expected] of [
    ['1024', 1024],
    ['24680', 24680],
    [' 65535 ', 65535],
    [3000, 3000],
  ]) {
    assert.deepEqual(parsePortValue(input, '--port'), { ok: true, value: expected });
  }

  for (const invalid of ['80', '0', '1023', '65536', '70000', 'abc', '3000.5', '-1', '+3000', '1e4', '0x1000', '']) {
    const res = parsePortValue(invalid, '--port');
    assert.equal(res.ok, false, String(invalid));
    assert.match(res.message, /--port.*1024.*65535/);
  }
});

test('parseLauncherCliArgs parses --port/-p/--mode with bare -- separator and rejects invalid flags', () => {
  assert.deepEqual(parseLauncherCliArgs(['--port', '3000']), { ok: true, port: 3000, mode: undefined });
  assert.deepEqual(parseLauncherCliArgs(['--port=3100']), { ok: true, port: 3100, mode: undefined });
  assert.deepEqual(parseLauncherCliArgs(['-p', '3200']), { ok: true, port: 3200, mode: undefined });
  assert.deepEqual(parseLauncherCliArgs(['-p=3300']), { ok: true, port: 3300, mode: undefined });
  assert.deepEqual(parseLauncherCliArgs(['--', '--port', '3400', '--mode', 'production']), {
    ok: true,
    port: 3400,
    mode: 'production',
  });
  assert.deepEqual(parseLauncherCliArgs(['--mode=development']), {
    ok: true,
    port: undefined,
    mode: 'development',
  });

  for (const bad of [
    ['--port', '80'],
    ['--port', '70000'],
    ['--port', 'abc'],
    ['--port'],
    ['--port', '--mode'],
    ['--mode', 'staging'],
    ['--mode'],
    ['--unknown'],
    ['extra'],
  ]) {
    const res = parseLauncherCliArgs(bad);
    assert.equal(res.ok, false, JSON.stringify(bad));
  }
});

test('resolveLauncherPorts follows CLI --port > PORT env > default precedence', async () => {
  const alwaysFree = async () => ({ available: true });

  const fromCli = await resolveLauncherPorts({
    cliPort: 31000,
    env: { PORT: '32000' },
    probe: alwaysFree,
  });
  assert.equal(fromCli.ok, true);
  assert.equal(fromCli.webPort, 31000);
  assert.equal(fromCli.webExplicit, true);
  assert.equal(fromCli.apiPort, 31001);
  assert.equal(fromCli.allowedOrigins, buildLoopbackOrigins(31000));

  const fromEnv = await resolveLauncherPorts({
    env: { PORT: '32000' },
    probe: alwaysFree,
  });
  assert.equal(fromEnv.ok, true);
  assert.equal(fromEnv.webPort, 32000);
  assert.equal(fromEnv.apiPort, 32001);

  const fromDefault = await resolveLauncherPorts({
    env: {},
    probe: alwaysFree,
  });
  assert.equal(fromDefault.ok, true);
  assert.equal(fromDefault.webPort, DEFAULT_WEB_PORT);
  assert.equal(fromDefault.webExplicit, false);
  assert.equal(fromDefault.apiPort, DEFAULT_API_PORT);
  assert.equal(fromDefault.apiExplicit, false);

  const edgeMax = await resolveLauncherPorts({
    cliPort: 65535,
    env: {},
    probe: alwaysFree,
  });
  assert.equal(edgeMax.ok, true);
  assert.equal(edgeMax.webPort, 65535);
  assert.notEqual(edgeMax.apiPort, 65535);
  assert.ok(edgeMax.apiPort >= 1024 && edgeMax.apiPort <= 65535);
});

test('resolveLauncherPorts fails fast on occupied explicit port and auto-probes occupied default port', async (t) => {
  const occupied = await occupyLoopbackPort(t);

  const explicitCliBusy = await resolveLauncherPorts({
    cliPort: occupied.port,
    env: {},
  });
  assert.equal(explicitCliBusy.ok, false);
  assert.match(explicitCliBusy.message, new RegExp(`Port ${occupied.port}.*--port.*already in use`));

  const explicitEnvBusy = await resolveLauncherPorts({
    env: { PORT: String(occupied.port) },
  });
  assert.equal(explicitEnvBusy.ok, false);
  assert.match(explicitEnvBusy.message, new RegExp(`Port ${occupied.port}.*PORT.*already in use`));

  const defaultBusy = await resolveLauncherPorts({
    env: {},
    defaultWebPort: occupied.port,
    defaultApiPort: occupied.port,
  });
  assert.equal(defaultBusy.ok, true, defaultBusy.message);
  assert.ok(defaultBusy.webPort > occupied.port);
  assert.equal(defaultBusy.webShifted, true);
  assert.notEqual(defaultBusy.apiPort, occupied.port);
  assert.notEqual(defaultBusy.apiPort, defaultBusy.webPort);
  assert.equal(defaultBusy.allowedOrigins, buildLoopbackOrigins(defaultBusy.webPort));
});

test('resolveAvailablePort stops after maxAttempts (20) consecutive EADDRINUSE errors', async () => {
  const tried = [];
  const res = await resolveAvailablePort({
    port: 30000,
    explicit: false,
    source: 'default',
    probe: async (p) => {
      tried.push(p);
      return { available: false, code: 'EADDRINUSE', message: 'in use' };
    },
  });
  assert.equal(res.ok, false);
  assert.equal(tried.length, MAX_PORT_PROBE_ATTEMPTS);
  assert.match(res.message, /after 20 attempts/);
});
