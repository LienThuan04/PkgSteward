#!/usr/bin/env node
// Wraps @pkgsteward/api CLI scripts (`dev`, `build`, `start`, `start:prod`, `postinstall`) with
// PkgSteward Branded Console UI when run standalone inside apps/api, while staying 100% transparent
// when managed by the root launcher (`PKGSTEWARD_ROOT_MANAGED=1`) or in plain/CI terminals.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { stripVTControlCharacters } from 'node:util';

const scriptsDir = dirname(fileURLToPath(import.meta.url));
const apiDirectory = join(scriptsDir, '..');
const repoRoot = join(apiDirectory, '..', '..');

const MODES = {
  build: {
    kind: 'build',
    badge: 'BUILD',
    subtitle: 'Backend API Build',
    deriveSwaggerFallback: false,
  },
  dev: {
    kind: 'service',
    badge: 'DEV',
    subtitle: 'Backend API (Development)',
    nestArgs: ['start', '--watch', '--preserveWatchOutput'],
    deriveSwaggerFallback: true,
  },
  start: {
    kind: 'service',
    badge: 'DEV',
    subtitle: 'Backend API',
    nestArgs: ['start'],
    deriveSwaggerFallback: true,
  },
  'start:dev': {
    kind: 'service',
    badge: 'DEV',
    subtitle: 'Backend API (Development)',
    nestArgs: ['start', '--watch', '--preserveWatchOutput'],
    deriveSwaggerFallback: true,
  },
  'start:debug': {
    kind: 'service',
    badge: 'DEV',
    subtitle: 'Backend API (Debug)',
    nestArgs: ['start', '--debug', '--watch', '--preserveWatchOutput'],
    deriveSwaggerFallback: true,
  },
  'start:prod': {
    kind: 'prod',
    badge: 'PROD',
    subtitle: 'Backend API (Production)',
    deriveSwaggerFallback: false,
  },
  postinstall: {
    kind: 'postinstall',
    badge: 'SETUP',
    subtitle: 'Backend API Bootstrap',
    deriveSwaggerFallback: false,
  },
};

const mode = process.argv[2];
const extraArgs = process.argv.slice(3);

if (!Object.hasOwn(MODES, mode)) {
  console.error(
    `[run-api] Mode must be one of: ${Object.keys(MODES).join(', ')} (got ${JSON.stringify(mode)}).`,
  );
  process.exit(1);
}

function loadServerDefaults() {
  const candidates = [
    join(apiDirectory, 'src', 'config', 'pkgsteward.defaults.json'),
    join(apiDirectory, 'dist', 'config', 'pkgsteward.defaults.json'),
  ];
  for (const filePath of candidates) {
    let st;
    try {
      st = lstatSync(filePath);
    } catch (err) {
      if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) continue;
      throw err;
    }
    if (st.isSymbolicLink() || !st.isFile()) {
      throw new Error(`Refusing symlinked or non-regular config file at "${filePath}"`);
    }
    const parsed = JSON.parse(readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
    if (parsed?.server) {
      return {
        minPort: Number(parsed.server.minPort),
        maxPort: Number(parsed.server.maxPort),
        loopbackHostnames: parsed.server.loopbackHostnames,
      };
    }
  }
  throw new Error(`Could not locate pkgsteward.defaults.json under ${apiDirectory}`);
}

const spec = MODES[mode];
const {
  minPort: MIN_PORT,
  maxPort: MAX_PORT,
  loopbackHostnames: LOOPBACK_HOSTNAMES,
} = loadServerDefaults();
const VALID_APP_MODES = new Set(['development', 'production']);

function parsePortOption(raw) {
  const normalized = String(raw).trim();
  const port = Number(normalized);
  if (!/^\d+$/.test(normalized) || !Number.isInteger(port) || port < MIN_PORT || port > MAX_PORT) {
    throw new Error(`--port must be an integer from ${MIN_PORT} to ${MAX_PORT} (got ${JSON.stringify(raw)}).`);
  }
  return port;
}

function extractApiCliOverrides(args) {
  const forwarded = [];
  const envOverrides = {};
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--') continue;
    if (arg === '--port' || arg === '-p') {
      const next = args[i + 1];
      if (next === undefined || next.startsWith('-')) {
        throw new Error(`${arg} requires an integer from ${MIN_PORT} to ${MAX_PORT}.`);
      }
      envOverrides.PORT = String(parsePortOption(next));
      i += 1;
      continue;
    }
    if (arg.startsWith('--port=') || arg.startsWith('-p=')) {
      envOverrides.PORT = String(parsePortOption(arg.slice(arg.indexOf('=') + 1)));
      continue;
    }
    if (arg === '--mode') {
      const next = args[i + 1];
      const normalized = next?.trim().toLowerCase();
      if (!normalized || !VALID_APP_MODES.has(normalized)) {
        throw new Error(`--mode must be either "development" or "production" (got ${JSON.stringify(next)}).`);
      }
      envOverrides.MODE = normalized;
      i += 1;
      continue;
    }
    if (arg.startsWith('--mode=')) {
      const rawVal = arg.slice('--mode='.length);
      const normalized = rawVal.trim().toLowerCase();
      if (!VALID_APP_MODES.has(normalized)) {
        throw new Error(`--mode must be either "development" or "production" (got ${JSON.stringify(rawVal)}).`);
      }
      envOverrides.MODE = normalized;
      continue;
    }
    forwarded.push(arg);
  }
  return { forwarded, envOverrides };
}

let forwardedArgs = extraArgs;
let cliEnvOverrides = {};
if (spec.kind === 'service' || spec.kind === 'prod') {
  try {
    const parsed = extractApiCliOverrides(extraArgs);
    forwardedArgs = parsed.forwarded;
    cliEnvOverrides = parsed.envOverrides;
  } catch (error) {
    console.error(`[run-api] ${error.message}`);
    process.exit(1);
  }
}

const childEnv = { ...process.env, ...cliEnvOverrides };
if (spec.kind === 'prod') {
  if (!String(childEnv.MODE ?? '').trim()) childEnv.MODE = 'production';
  if (!String(childEnv.NODE_ENV ?? '').trim()) childEnv.NODE_ENV = 'production';
}
const require = createRequire(import.meta.url);

let targetArgs;
if (spec.kind === 'prod') {
  const distMain = join(apiDirectory, 'dist', 'main.js');
  if (!existsSync(distMain)) {
    console.error('[run-api] Missing apps/api/dist/main.js. Run "pnpm build" inside apps/api first.');
    process.exit(1);
  }
  targetArgs = [distMain, ...forwardedArgs];
} else if (spec.kind === 'build') {
  targetArgs = [resolveNestCli(), 'build', ...forwardedArgs];
} else if (spec.kind === 'service') {
  const filteredExtra = spec.nestArgs.includes('--preserveWatchOutput')
    ? forwardedArgs.filter((arg) => arg !== '--preserveWatchOutput')
    : forwardedArgs;
  targetArgs = [resolveNestCli(), ...spec.nestArgs, ...filteredExtra];
}

const isRootManaged = process.env.PKGSTEWARD_ROOT_MANAGED === '1';
const ui = isRootManaged ? null : await loadOptional('../../../scripts/cli/console-ui.mjs');
const pmModule = isRootManaged ? null : await loadOptional('../../../scripts/runtime/package-manager.mjs');
const caps = ui ? ui.detectTerminalCapabilities() : null;
const errCaps = ui ? ui.detectTerminalCapabilities({ stream: process.stderr }) : null;
const useBranded = Boolean(!isRootManaged && ui && caps?.mode === 'branded');

if (spec.kind === 'postinstall') {
  if (useBranded) runPostinstallBranded();
  process.exit(0);
}

if (spec.kind === 'build') {
  if (!useBranded) {
    const res = spawnSync(process.execPath, targetArgs, {
      cwd: apiDirectory,
      stdio: 'inherit',
      shell: false,
    });
    if (res.error) console.error(`[run-api] ${res.error.message}`);
    process.exit(res.status ?? 1);
  }
  runBuildBranded();
} else {
  if (!useBranded) {
    const child = spawn(process.execPath, targetArgs, {
      cwd: apiDirectory,
      env: childEnv,
      stdio: 'inherit',
      shell: false,
    });
    const sigHandlers = [];
    const forwardSignal = (sig) => {
      if (child.exitCode === null && child.signalCode === null && child.pid !== undefined) {
        try {
          child.kill(sig);
        } catch {
          // Child already exited.
        }
      }
    };
    for (const sig of ['SIGTERM', 'SIGHUP']) {
      const handler = () => forwardSignal(sig);
      sigHandlers.push([sig, handler]);
      process.on(sig, handler);
    }
    const cleanup = () => {
      for (const [sig, handler] of sigHandlers) process.off(sig, handler);
    };
    child.once('error', (error) => {
      cleanup();
      console.error(`[run-api] ${error.message}`);
      process.exit(1);
    });
    child.once('exit', (code) => {
      cleanup();
      process.exit(code ?? 1);
    });
  } else {
    runServiceBranded();
  }
}

function resolveNestCli() {
  try {
    return require.resolve('@nestjs/cli/bin/nest.js');
  } catch (error) {
    console.error(`[run-api] Could not resolve @nestjs/cli/bin/nest.js: ${error.message}`);
    process.exit(1);
  }
}

async function loadOptional(relPath) {
  try {
    return await import(relPath);
  } catch {
    return null;
  }
}

function detectPackageManagerLabel() {
  const firstToken = String(process.env.npm_config_user_agent ?? '').trim().split(/\s+/)[0] ?? '';
  const [name, version = ''] = firstToken.split('/');
  if (name === 'npm' || name === 'pnpm' || name === 'yarn') {
    return {
      name,
      display: ui?.parseManagerDisplay(name, version) ?? name,
    };
  }
  return { name: 'pnpm', display: 'pnpm' };
}

function readPackageVersion() {
  if (ui) {
    const rootVer = ui.readRootVersion(repoRoot);
    if (rootVer && rootVer !== '0.0.0-dev') return rootVer;
  }
  for (const candidate of [join(repoRoot, 'package.json'), join(apiDirectory, 'package.json')]) {
    try {
      const pkg = JSON.parse(readFileSync(candidate, 'utf8'));
      if (typeof pkg?.version === 'string' && pkg.version.trim()) return pkg.version.trim();
    } catch {
      // Fallback to next candidate or neutral dev placeholder.
    }
  }
  return '0.0.0-dev';
}

function commandFor(scriptName) {
  const { name } = detectPackageManagerLabel();
  if (name === 'npm') return scriptName === 'start' ? 'npm start' : `npm run ${scriptName}`;
  return `${name} ${scriptName}`;
}

function printHero(metaDetail) {
  const pm = detectPackageManagerLabel();
  const osLabel = process.platform === 'win32' ? 'Windows' : process.platform;
  console.log('');
  console.log(
    ui.renderHeroBanner({
      modeBadge: spec.badge,
      subtitle: spec.subtitle,
      version: readPackageVersion(),
      meta: `Node ${process.version} · ${pm.display} · ${metaDetail ?? osLabel}`,
      caps,
    }),
  );
  console.log('');
  console.log(ui.renderDivider(caps));
  console.log('');
}

function runPostinstallBranded() {
  printHero('apps/api');
  const devCmd = commandFor('dev');
  const buildCmd = commandFor('build');
  const startProdCmd = commandFor('start:prod');
  const testCmd = commandFor('test');
  const cmdWidth = Math.max(devCmd.length, buildCmd.length, startProdCmd.length, testCmd.length) + 2;

  console.log(
    ui.renderCard({
      title: 'Backend API Ready',
      rightText: 'apps/api',
      tone: 'success',
      prefixFirst: '  ',
      prefixRest: '  ',
      rows: [
        ui.formatCommandHint(devCmd, 'Start NestJS API server (watch mode)', cmdWidth, caps),
        ui.formatCommandHint(buildCmd, 'Compile TypeScript production bundle', cmdWidth, caps),
        ui.formatCommandHint(startProdCmd, 'Run compiled production server', cmdWidth, caps),
        ui.formatCommandHint(testCmd, 'Execute backend Jest unit tests', cmdWidth, caps),
      ],
      footer: 'Run from the repository root to launch API + Web together',
      caps,
    }),
  );
  console.log('');
}

function runBuildBranded() {
  printHero('apps/api · NestJS Compiler');
  console.log(ui.renderRailStart('Building Backend API (apps/api)', caps));
  console.log(ui.renderRailGap(caps));
  console.log(ui.renderProgressLine(0, 1, '0ms', caps));
  console.log(ui.renderRailStep('active', 'Compiling TypeScript (nest build)...', '', caps));

  const startMs = performance.now();
  const result = spawnSync(process.execPath, targetArgs, {
    cwd: apiDirectory,
    stdio: 'inherit',
    shell: false,
  });
  const elapsedText = ui.formatDuration(performance.now() - startMs);

  if (result.status !== 0) {
    const reason = result.error ? `: ${result.error.message}` : ` (exit code ${result.status})`;
    console.log(ui.renderRailStep('error', 'Backend API   apps/api', elapsedText, caps));
    if (errCaps?.mode === 'branded') {
      console.error(ui.renderErrorLine('apps/api', `build failed${reason}`, errCaps));
    }
    console.error(`[run-api] build failed${reason}`);
    process.exit(result.status || 1);
  }

  console.log(ui.renderRailStep('success', 'Backend API   apps/api', elapsedText, caps));
  console.log(ui.renderRailGap(caps));
  console.log(ui.renderProgressLine(1, 1, elapsedText, caps));
  console.log(ui.renderRailGap(caps));

  const prodCmd = commandFor('start:prod');
  const devCmd = commandFor('dev');
  const cmdWidth = Math.max(prodCmd.length, devCmd.length) + 2;
  console.log(
    ui.renderCard({
      title: 'API Build Ready',
      rightText: elapsedText,
      tone: 'success',
      prefixFirst: caps.unicode ? '  ╰─ ' : '  +- ',
      prefixRest: '     ',
      rows: [
        ui.formatCommandHint(prodCmd, 'Start compiled backend server (apps/api)', cmdWidth, caps),
        ui.formatCommandHint(devCmd, 'Return to watch development mode', cmdWidth, caps),
      ],
      caps,
    }),
  );
  console.log('');
  process.exit(0);
}

function runServiceBranded() {
  const bootStart = performance.now();
  const compactBoot = process.env.PKGSTEWARD_VERBOSE !== '1';
  const effectiveMode =
    String(childEnv.MODE ?? '').trim().toLowerCase() || (spec.kind === 'prod' ? 'production' : 'development');
  const streamRuntimeLogs = effectiveMode === 'development' || process.env.PKGSTEWARD_VERBOSE === '1';
  const sanitizeLine = ui.sanitizeChildOutputLine ?? ((s) => s);
  const isDiagLine = ui.isBootDiagnosticLine ?? (() => false);
  const bootBuffer = (compactBoot || !streamRuntimeLogs) && ui.createLogRingBuffer ? ui.createLogRingBuffer() : null;
  const spinner = compactBoot && process.stdout.isTTY && ui.createSpinner
    ? ui.createSpinner(process.stdout, caps)
    : null;

  printHero(`apps/api · ${mode}`);
  console.log(ui.renderRailStart(`Booting Backend API (${mode})`, caps));
  if (spinner) {
    spinner.start('Starting NestJS runtime (apps/api)...');
  } else {
    console.log(ui.renderRailStep('info', 'Starting NestJS runtime (apps/api)...', '', caps));
  }

  const env = { ...childEnv };
  if (process.stdout.isTTY && env.FORCE_COLOR === undefined && env.NO_COLOR === undefined) {
    env.FORCE_COLOR = '1';
  }

  const child = spawn(process.execPath, targetArgs, {
    cwd: apiDirectory,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
    shell: false,
  });

  let apiUrl;
  let swaggerUrl;
  let dashboardPrinted = false;
  let streamingLive = !compactBoot;
  let stoppedByUser = false;
  let stoppingPrinted = false;
  let settled = false;
  let exitCode;

  const stopChild = () => {
    if (pmModule?.stopProcessTree) {
      pmModule.stopProcessTree(child);
      return;
    }
    if (child.exitCode !== null || child.signalCode !== null || child.pid === undefined) return;
    if (process.platform === 'win32') {
      spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
        shell: false,
      });
    } else {
      child.kill('SIGTERM');
    }
  };

  const prefix = ui.formatServicePrefix('api', caps);

  const writePrefixed = (target, content) => {
    if (spinner && !streamingLive) spinner.pause();
    target.write(`${prefix}  ${content}\n`);
    if (spinner && !streamingLive && !stoppedByUser) spinner.resume();
  };

  const flushBootBuffer = () => {
    if (!bootBuffer) return;
    const unprinted = bootBuffer.getEntries().filter((entry) => !entry.printed);
    if (unprinted.length === 0) return;
    console.log(ui.renderRailGap(caps));
    if (bootBuffer.isTruncated()) {
      process.stderr.write(`  ${prefix}  ... earlier log lines omitted (run with PKGSTEWARD_VERBOSE=1 for full output)\n`);
    }
    for (const entry of unprinted) {
      const target = entry.stream === 'stderr' ? process.stderr : process.stdout;
      target.write(`${prefix}  ${entry.line}\n`);
    }
    bootBuffer.clear();
  };

  const handleStdoutLine = (rawLine) => {
    const sanitized = sanitizeLine(rawLine);
    if (rawLine.length > 0 && sanitized.length === 0) return;

    if (streamingLive) {
      process.stdout.write(`${prefix}  ${sanitized}\n`);
    }

    if (stoppedByUser) return;
    const text = stripVTControlCharacters(sanitized);
    if (!apiUrl) apiUrl = text.match(/Application is running on:\s+(\S+)/)?.[1];
    if (!swaggerUrl) swaggerUrl = text.match(/Swagger is running on:\s+(\S+)/)?.[1];

    if (/Application is running on:/.test(text) && !dashboardPrinted) {
      dashboardPrinted = true;
      streamingLive = streamRuntimeLogs;
      spinner?.stop();
      bootBuffer?.clear();
      const elapsed = ui.formatDuration(performance.now() - bootStart);
      console.log(ui.renderRailStep('success', 'Backend API ready', elapsed, caps));
      printApiLiveCard({ apiUrl, swaggerUrl, bootElapsed: elapsed, effectiveMode });
      return;
    }

    if (!streamingLive) {
      const entry = bootBuffer?.push('stdout', sanitized);
      if (!dashboardPrinted && isDiagLine(text)) {
        if (entry) entry.printed = true;
        writePrefixed(process.stdout, sanitized);
      } else if (spinner) {
        if (/Starting compilation in watch mode/i.test(text)) {
          spinner.update('Compiling TypeScript (apps/api)...');
        } else if (/Starting Nest application/i.test(text)) {
          spinner.update('Initializing NestJS modules (apps/api)...');
        } else if (/\[Nest\].*\bMapped\b/.test(text) || /RoutesResolver/i.test(text)) {
          spinner.update('Mapping API routes (apps/api)...');
        }
      }
    }
  };

  const handleStderrLine = (rawLine) => {
    const sanitized = sanitizeLine(rawLine);
    if (rawLine.length > 0 && sanitized.length === 0) return;
    if (streamingLive) {
      process.stderr.write(`${prefix}  ${sanitized}\n`);
      return;
    }
    const entry = bootBuffer?.push('stderr', sanitized);
    if (entry) entry.printed = true;
    writePrefixed(process.stderr, sanitized);
  };

  const stdoutRl = child.stdout
    ? createInterface({ input: child.stdout, crlfDelay: Infinity }).on('line', handleStdoutLine)
    : null;
  const stderrRl = child.stderr
    ? createInterface({ input: child.stderr, crlfDelay: Infinity }).on('line', handleStderrLine)
    : null;

  const finish = (code) => {
    if (settled) return;
    settled = true;
    spinner?.stop();
    stdoutRl?.close();
    stderrRl?.close();
    exitCode = stoppedByUser ? 0 : (code ?? 1);
    if (stoppedByUser && exitCode === 0) {
      console.log(ui.renderShutdownLine('success', 'Backend API stopped cleanly — port released.', caps));
    } else if (!stoppedByUser && exitCode !== 0) {
      if (!dashboardPrinted) {
        const elapsed = ui.formatDuration(performance.now() - bootStart);
        console.log(ui.renderRailStep('error', 'Backend API   apps/api', elapsed, caps));
      }
      if (!streamingLive) {
        flushBootBuffer();
      }
      if (errCaps?.mode === 'branded') {
        console.error(ui.renderErrorLine('apps/api', `${mode} exited (exit code ${exitCode})`, errCaps));
      }
    }
    process.exit(exitCode);
  };

  child.once('error', (error) => {
    console.error(`[run-api] ${error.message}`);
    if (child.pid === undefined) finish(1);
  });
  child.once('close', (code) => finish(code));

  for (const signal of ['SIGINT', 'SIGTERM', 'SIGBREAK', 'SIGHUP']) {
    process.on(signal, () => {
      stoppedByUser = true;
      spinner?.stop();
      if (!stoppingPrinted) {
        stoppingPrinted = true;
        console.log('');
        console.log(ui.renderShutdownLine('info', 'Stopping Backend API (apps/api)...', caps));
      }
      stopChild();
    });
  }
}

function isLoopbackHttpUrl(rawUrl) {
  if (!rawUrl) return undefined;
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return undefined;
  }
  if (
    parsed.protocol !== 'http:' ||
    parsed.username ||
    parsed.password ||
    !LOOPBACK_HOSTNAMES.includes(parsed.hostname)
  ) {
    return undefined;
  }
  return parsed;
}

function printApiLiveCard({ apiUrl, swaggerUrl, bootElapsed, effectiveMode }) {
  const rows = [];
  if (apiUrl) {
    const validApi = isLoopbackHttpUrl(apiUrl);
    rows.push(`${ui.formatCardTag('API', 'api', caps)} ${validApi ? ui.hyperlink(validApi.href, apiUrl, caps) : apiUrl}`);
    const validSwagger = isLoopbackHttpUrl(swaggerUrl)?.href
      ?? (spec.deriveSwaggerFallback && effectiveMode === 'development' && validApi ? new URL('/swagger', validApi).href : undefined);
    if (validSwagger) {
      rows.push(`${ui.formatCardTag('DOCS', 'docs', caps)} ${ui.hyperlink(validSwagger, validSwagger, caps)}`);
    }
  } else {
    rows.push(`${ui.formatCardTag('API', 'api', caps)} Listening cleanly (see API output above)`);
  }

  console.log(ui.renderRailGap(caps));
  console.log(
    ui.renderCard({
      title: 'Backend API Live',
      rightText: `ready in ${bootElapsed}`,
      tone: 'success',
      prefixFirst: caps.unicode ? '  ╰─ ' : '  +- ',
      prefixRest: '     ',
      rows,
      footer: 'Ctrl+Click URL to open · Press Ctrl+C to stop cleanly',
      caps,
    }),
  );
  console.log('');
}
