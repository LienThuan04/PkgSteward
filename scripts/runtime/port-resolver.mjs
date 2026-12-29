import net from 'node:net';
import { PKGSTEWARD_DEFAULTS } from './defaults-loader.mjs';

export const FIXED_LOOPBACK_HOST = PKGSTEWARD_DEFAULTS.server.loopbackHost;
export const MIN_PORT = PKGSTEWARD_DEFAULTS.server.minPort;
export const MAX_PORT = PKGSTEWARD_DEFAULTS.server.maxPort;
export const DEFAULT_WEB_PORT = PKGSTEWARD_DEFAULTS.server.webPort;
export const DEFAULT_API_PORT = PKGSTEWARD_DEFAULTS.server.apiPort;
export const MAX_PORT_PROBE_ATTEMPTS = PKGSTEWARD_DEFAULTS.server.maxPortProbeAttempts;

const VALID_MODES = new Set(['development', 'production']);

/**
 * Validates a TCP port string or number strictly within 1024..65535.
 */
export function parsePortValue(raw, label = 'PORT') {
  const normalized =
    typeof raw === 'number'
      ? String(raw)
      : typeof raw === 'string'
        ? raw.trim()
        : '';
  const port = Number(normalized);
  if (!/^\d+$/.test(normalized) || !Number.isInteger(port) || port < MIN_PORT || port > MAX_PORT) {
    return {
      ok: false,
      message: `${label} must be an integer from ${MIN_PORT} to ${MAX_PORT} (got ${JSON.stringify(raw)}).`,
    };
  }
  return { ok: true, value: port };
}

/**
 * Parses launcher CLI options (`--port`/`-p`, `--mode`, skipping a bare `--`).
 */
export function parseLauncherCliArgs(argv = []) {
  let port;
  let apiPort;
  let mode;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--') continue;

    if (arg === '--port' || arg === '-p') {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('-')) {
        return { ok: false, message: `${arg} requires an integer from ${MIN_PORT} to ${MAX_PORT}.` };
      }
      const parsed = parsePortValue(next, '--port');
      if (!parsed.ok) return parsed;
      port = parsed.value;
      i += 1;
      continue;
    }

    if (arg.startsWith('--port=') || arg.startsWith('-p=')) {
      const rawVal = arg.slice(arg.indexOf('=') + 1);
      const parsed = parsePortValue(rawVal, '--port');
      if (!parsed.ok) return parsed;
      port = parsed.value;
      continue;
    }

    if (arg === '--api-port') {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('-')) {
        return { ok: false, message: `--api-port requires an integer from ${MIN_PORT} to ${MAX_PORT}.` };
      }
      const parsed = parsePortValue(next, '--api-port');
      if (!parsed.ok) return parsed;
      apiPort = parsed.value;
      i += 1;
      continue;
    }

    if (arg.startsWith('--api-port=')) {
      const rawVal = arg.slice('--api-port='.length);
      const parsed = parsePortValue(rawVal, '--api-port');
      if (!parsed.ok) return parsed;
      apiPort = parsed.value;
      continue;
    }

    if (arg === '--mode') {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('-')) {
        return { ok: false, message: '--mode must be either "development" or "production".' };
      }
      const normalized = next.trim().toLowerCase();
      if (!VALID_MODES.has(normalized)) {
        return { ok: false, message: `--mode must be either "development" or "production" (got ${JSON.stringify(next)}).` };
      }
      mode = normalized;
      i += 1;
      continue;
    }

    if (arg.startsWith('--mode=')) {
      const rawVal = arg.slice('--mode='.length);
      const normalized = rawVal.trim().toLowerCase();
      if (!VALID_MODES.has(normalized)) {
        return { ok: false, message: `--mode must be either "development" or "production" (got ${JSON.stringify(rawVal)}).` };
      }
      mode = normalized;
      continue;
    }

    return { ok: false, message: `Unknown option or argument: ${JSON.stringify(arg)}.` };
  }

  return { ok: true, port, apiPort, mode };
}

/**
 * Returns the exact loopback origins corresponding to a frontend port.
 */
export function buildLoopbackOrigins(port) {
  return PKGSTEWARD_DEFAULTS.server.loopbackHostnames
    .map((host) => `http://${host}:${port}`)
    .join(',');
}

/**
 * Checks whether `host:port` can be bound exclusively on the loopback interface.
 */
export function probePortAvailable(port, host = FIXED_LOOPBACK_HOST) {
  return new Promise((resolve) => {
    const server = net.createServer();
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    server.unref();
    server.once('error', (error) => {
      finish({ available: false, code: error?.code, message: error?.message ?? String(error) });
    });
    server.listen({ host, port, exclusive: true }, () => {
      server.close((closeErr) => {
        if (closeErr) {
          finish({ available: false, code: closeErr?.code, message: closeErr?.message ?? String(closeErr) });
          return;
        }
        finish({ available: true });
      });
    });
  });
}

/**
 * Returns true when an error code on a default candidate port permits advancing
 * to the next sequential port (`EADDRINUSE` everywhere, plus Windows `EACCES` on
 * non-privileged ports caused by Hyper-V / WinNAT excluded port ranges).
 */
export function isRetryableDefaultPortError(code, candidatePort, platform = process.platform) {
  if (code === 'EADDRINUSE') return true;
  return platform === 'win32' && code === 'EACCES' && candidatePort >= MIN_PORT;
}

/**
 * Resolves a bindable port. Explicit ports fail fast without auto-switching;
 * default ports probe sequentially up to `maxAttempts` times on EADDRINUSE
 * (plus non-privileged Windows EACCES reserved ranges).
 */
export async function resolveAvailablePort({
  port,
  explicit,
  source,
  host = FIXED_LOOPBACK_HOST,
  maxAttempts = MAX_PORT_PROBE_ATTEMPTS,
  exclude = new Set(),
  probe = probePortAvailable,
  platform = process.platform,
}) {
  if (explicit) {
    const result = await probe(port, host);
    if (result.available) {
      return { ok: true, port, requestedPort: port, shifted: false, attempts: 1 };
    }
    if (result.code === 'EADDRINUSE') {
      return {
        ok: false,
        code: 'EADDRINUSE',
        message: `Port ${port} (from ${source}) is already in use on ${host}. Stop the process using it or choose a different port.`,
      };
    }
    return {
      ok: false,
      code: result.code,
      message: `Could not bind port ${port} (from ${source}) on ${host}: ${result.message}`,
    };
  }

  let candidate = port;
  let attempts = 0;
  let lastCode = 'EADDRINUSE';

  while (attempts < maxAttempts && candidate <= MAX_PORT) {
    if (exclude.has(candidate)) {
      candidate += 1;
      continue;
    }
    attempts += 1;
    const result = await probe(candidate, host);
    if (result.available) {
      return { ok: true, port: candidate, requestedPort: port, shifted: candidate !== port, attempts };
    }
    if (!isRetryableDefaultPortError(result.code, candidate, platform)) {
      return {
        ok: false,
        code: result.code,
        message: `Could not bind default port ${candidate} on ${host}: ${result.message}`,
      };
    }
    lastCode = result.code ?? 'EADDRINUSE';
    candidate += 1;
  }

  return {
    ok: false,
    code: lastCode,
    message: `Could not find an available port on ${host} starting from ${port} after ${attempts} attempts.`,
  };
}

function readOptionalEnvPort(env, key) {
  const raw = env?.[key];
  if (raw === undefined || raw === null) return { present: false };
  const trimmed = String(raw).trim();
  if (trimmed === '') return { present: false };
  const parsed = parsePortValue(trimmed, key);
  if (!parsed.ok) return { present: true, ok: false, message: parsed.message };
  return { present: true, ok: true, value: parsed.value };
}

/**
 * Coordinates Web and API ports from a single launcher source of truth.
 */
export async function resolveLauncherPorts({
  cliPort,
  cliApiPort,
  env = process.env,
  defaultWebPort = DEFAULT_WEB_PORT,
  defaultApiPort = DEFAULT_API_PORT,
  maxAttempts = MAX_PORT_PROBE_ATTEMPTS,
  probe = probePortAvailable,
  platform = process.platform,
} = {}) {
  let webRequestedPort = defaultWebPort;
  let webExplicit = false;
  let webSource = 'default';

  if (cliPort !== undefined) {
    const parsed = parsePortValue(cliPort, '--port');
    if (!parsed.ok) return parsed;
    webRequestedPort = parsed.value;
    webExplicit = true;
    webSource = '--port';
  } else {
    const envPort = readOptionalEnvPort(env, 'PORT');
    if (envPort.present) {
      if (!envPort.ok) return { ok: false, message: envPort.message };
      webRequestedPort = envPort.value;
      webExplicit = true;
      webSource = 'PORT';
    }
  }

  let apiRequestedPort = webExplicit
    ? webRequestedPort < MAX_PORT
      ? webRequestedPort + 1
      : defaultApiPort
    : defaultApiPort;
  let apiExplicit = false;
  let apiSource = 'default';

  if (cliApiPort !== undefined) {
    const parsed = parsePortValue(cliApiPort, '--api-port');
    if (!parsed.ok) return parsed;
    apiRequestedPort = parsed.value;
    apiExplicit = true;
    apiSource = '--api-port';
  } else {
    const envApiPort = readOptionalEnvPort(env, 'API_PORT');
    if (envApiPort.present) {
      if (!envApiPort.ok) return { ok: false, message: envApiPort.message };
      apiRequestedPort = envApiPort.value;
      apiExplicit = true;
      apiSource = 'API_PORT';
    }
  }

  if (webExplicit && apiExplicit && webRequestedPort === apiRequestedPort) {
    return {
      ok: false,
      message: `${apiSource} and ${webSource} cannot use the same port (${webRequestedPort}).`,
    };
  }

  const webResolved = await resolveAvailablePort({
    port: webRequestedPort,
    explicit: webExplicit,
    source: webSource,
    maxAttempts,
    exclude: !webExplicit && apiExplicit ? new Set([apiRequestedPort]) : new Set(),
    probe,
    platform,
  });
  if (!webResolved.ok) return webResolved;

  const exclude = new Set([webResolved.port]);
  if (apiExplicit && exclude.has(apiRequestedPort)) {
    return {
      ok: false,
      message: `${apiSource} (${apiRequestedPort}) conflicts with the resolved frontend port (${webResolved.port}).`,
    };
  }

  const apiResolved = await resolveAvailablePort({
    port: apiRequestedPort,
    explicit: apiExplicit,
    source: apiSource,
    maxAttempts,
    exclude,
    probe,
    platform,
  });
  if (!apiResolved.ok) return apiResolved;

  return {
    ok: true,
    webPort: webResolved.port,
    webRequestedPort,
    webShifted: webResolved.shifted,
    webExplicit,
    apiPort: apiResolved.port,
    apiRequestedPort,
    apiShifted: apiResolved.shifted,
    apiExplicit,
    allowedOrigins: buildLoopbackOrigins(webResolved.port),
  };
}
