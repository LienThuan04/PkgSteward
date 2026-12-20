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

function probeLoopbackPortFree(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    let settled = false;
    const finish = (free) => {
      if (settled) return;
      settled = true;
      resolve(free);
    };
    server.unref();
    server.once('error', () => finish(false));
    server.listen({ host: FIXED_LOOPBACK_HOST, port, exclusive: true }, () => {
      server.close((closeErr) => finish(!closeErr));
    });
  });
}

async function occupyPortWithFreeFollowers(
  t,
  { startPort = 39100, endPort = 42000, followers = 2 } = {},
) {
  for (let base = startPort; base <= endPort - followers; base += 1) {
    let allFree = true;
    for (let offset = 0; offset <= followers; offset += 1) {
      if (!(await probeLoopbackPortFree(base + offset))) {
        allFree = false;
        break;
      }
    }
    if (!allFree) continue;
    try {
      return await occupyLoopbackPort(t, base);
    } catch {
      // Another local process bound this candidate between probing and occupying; continue scanning.
    }
  }
  throw new Error(
    `Could not find an unoccupied loopback window of ${followers + 1} ports between ${startPort} and ${endPort}.`,
  );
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

test('parseLauncherCliArgs parses --port/-p/--api-port/--mode with bare -- separator and rejects invalid flags', () => {
  assert.deepEqual(parseLauncherCliArgs(['--port', '3000']), { ok: true, port: 3000, apiPort: undefined, mode: undefined });
  assert.deepEqual(parseLauncherCliArgs(['--port=3100']), { ok: true, port: 3100, apiPort: undefined, mode: undefined });
  assert.deepEqual(parseLauncherCliArgs(['-p', '3200']), { ok: true, port: 3200, apiPort: undefined, mode: undefined });
  assert.deepEqual(parseLauncherCliArgs(['-p=3300']), { ok: true, port: 3300, apiPort: undefined, mode: undefined });
  assert.deepEqual(parseLauncherCliArgs(['--api-port', '3500']), { ok: true, port: undefined, apiPort: 3500, mode: undefined });
  assert.deepEqual(parseLauncherCliArgs(['--api-port=3600']), { ok: true, port: undefined, apiPort: 3600, mode: undefined });
  assert.deepEqual(parseLauncherCliArgs(['--', '--port', '3400', '--api-port', '3401', '--mode', 'production']), {
    ok: true,
    port: 3400,
    apiPort: 3401,
    mode: 'production',
  });
  assert.deepEqual(parseLauncherCliArgs(['--mode=development']), {
    ok: true,
    port: undefined,
    apiPort: undefined,
    mode: 'development',
  });

  for (const bad of [
    ['--port', '80'],
    ['--port', '70000'],
    ['--port', 'abc'],
    ['--port'],
    ['--port', '--mode'],
    ['--api-port', '80'],
    ['--api-port', '70000'],
    ['--api-port', 'abc'],
    ['--api-port'],
    ['--api-port='],
    ['--mode', 'staging'],
    ['--mode'],
    ['--unknown'],
    ['extra'],
  ]) {
    const res = parseLauncherCliArgs(bad);
    assert.equal(res.ok, false, JSON.stringify(bad));
  }
});

test('resolveLauncherPorts follows CLI --port > PORT env > default precedence and CLI --api-port > API_PORT > default', async () => {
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

  const fromCliApi = await resolveLauncherPorts({
    cliPort: 31000,
    cliApiPort: 31555,
    env: { API_PORT: '32555' },
    probe: alwaysFree,
  });
  assert.equal(fromCliApi.ok, true);
  assert.equal(fromCliApi.webPort, 31000);
  assert.equal(fromCliApi.apiPort, 31555);
  assert.equal(fromCliApi.apiExplicit, true);

  const samePortConflict = await resolveLauncherPorts({
    cliPort: 31000,
    cliApiPort: 31000,
    env: {},
    probe: alwaysFree,
  });
  assert.equal(samePortConflict.ok, false);
  assert.match(samePortConflict.message, /--api-port.*--port.*31000/);

  const explicitApiSkipsDefaultWeb = await resolveLauncherPorts({
    cliApiPort: DEFAULT_WEB_PORT,
    env: {},
    probe: alwaysFree,
  });
  assert.equal(explicitApiSkipsDefaultWeb.ok, true, explicitApiSkipsDefaultWeb.message);
  assert.equal(explicitApiSkipsDefaultWeb.apiPort, DEFAULT_WEB_PORT);
  assert.equal(explicitApiSkipsDefaultWeb.webPort, DEFAULT_WEB_PORT + 1);
  assert.equal(explicitApiSkipsDefaultWeb.webShifted, true);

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
  const occupied = await occupyPortWithFreeFollowers(t);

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

  const explicitApiBusy = await resolveLauncherPorts({
    cliApiPort: occupied.port,
    env: {},
  });
  assert.equal(explicitApiBusy.ok, false);
  assert.match(explicitApiBusy.message, new RegExp(`Port ${occupied.port}.*--api-port.*already in use`));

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

test('resolveAvailablePort skips win32 EACCES on default auto-probe but fails fast on explicit port or POSIX', async () => {
  const winDefaultTried = [];
  const winDefaultRes = await resolveAvailablePort({
    port: 24680,
    explicit: false,
    source: 'default',
    platform: 'win32',
    probe: async (p) => {
      winDefaultTried.push(p);
      if (p === 24680) return { available: false, code: 'EACCES', message: 'permission denied' };
      if (p === 24681) return { available: false, code: 'EADDRINUSE', message: 'in use' };
      return { available: true };
    },
  });
  assert.deepEqual(winDefaultTried, [24680, 24681, 24682]);
  assert.equal(winDefaultRes.ok, true);
  assert.equal(winDefaultRes.port, 24682);
  assert.equal(winDefaultRes.shifted, true);
  assert.equal(winDefaultRes.attempts, 3);

  const winExplicitTried = [];
  const winExplicitRes = await resolveAvailablePort({
    port: 24680,
    explicit: true,
    source: '--port',
    platform: 'win32',
    probe: async (p) => {
      winExplicitTried.push(p);
      return { available: false, code: 'EACCES', message: 'permission denied' };
    },
  });
  assert.deepEqual(winExplicitTried, [24680]);
  assert.equal(winExplicitRes.ok, false);
  assert.equal(winExplicitRes.code, 'EACCES');
  assert.match(winExplicitRes.message, /port 24680.*--port/);

  const posixDefaultTried = [];
  const posixDefaultRes = await resolveAvailablePort({
    port: 24680,
    explicit: false,
    source: 'default',
    platform: 'linux',
    probe: async (p) => {
      posixDefaultTried.push(p);
      return { available: false, code: 'EACCES', message: 'permission denied' };
    },
  });
  assert.deepEqual(posixDefaultTried, [24680]);
  assert.equal(posixDefaultRes.ok, false);
  assert.equal(posixDefaultRes.code, 'EACCES');

  const privTried = [];
  const privRes = await resolveAvailablePort({
    port: 80,
    explicit: false,
    source: 'default',
    platform: 'win32',
    probe: async (p) => {
      privTried.push(p);
      return { available: false, code: 'EACCES', message: 'permission denied' };
    },
  });
  assert.deepEqual(privTried, [80]);
  assert.equal(privRes.ok, false);
  assert.equal(privRes.code, 'EACCES');

  const exhaustedTried = [];
  const exhaustedRes = await resolveAvailablePort({
    port: 24680,
    explicit: false,
    source: 'default',
    platform: 'win32',
    probe: async (p) => {
      exhaustedTried.push(p);
      return { available: false, code: 'EACCES', message: 'permission denied' };
    },
  });
  assert.equal(exhaustedTried.length, MAX_PORT_PROBE_ATTEMPTS);
  assert.equal(exhaustedRes.ok, false);
  assert.equal(exhaustedRes.code, 'EACCES');
  assert.match(exhaustedRes.message, /after 20 attempts/);
});

test('resolveLauncherPorts skips win32 EACCES on default web and api ports cleanly', async () => {
  const res = await resolveLauncherPorts({
    env: {},
    platform: 'win32',
    probe: async (p) => {
      if (p === 24680 || p === 24682) {
        return { available: false, code: 'EACCES', message: 'permission denied' };
      }
      return { available: true };
    },
  });
  assert.equal(res.ok, true, res.message);
  assert.equal(res.webPort, 24681);
  assert.equal(res.webShifted, true);
  assert.equal(res.apiPort, 24683);
  assert.equal(res.apiShifted, true);
  assert.equal(res.allowedOrigins, buildLoopbackOrigins(24681));
});
