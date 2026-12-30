#!/usr/bin/env node
// Runs `dev`, `build` or `start` for apps/api and apps/web with the package manager that started the
// root script (`npm run dev`, `pnpm dev`, `yarn dev`, ...). `dev` and `start` always launch apps/api
// first and start apps/web only after the backend reports ready; `build` builds them sequentially.
// `start` also opens the web UI in the default browser once both apps are ready.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import * as nodeUtil from 'node:util';
import { PKGSTEWARD_DEFAULTS } from './defaults-loader.mjs';

const stripVTControlCharacters =
  typeof nodeUtil.stripVTControlCharacters === 'function'
    ? nodeUtil.stripVTControlCharacters
    : (text) => String(text ?? '').replace(/\x1b\[[0-9;]*[A-Za-z]/g, '');
import {
  FIXED_LOOPBACK_HOST,
  parseLauncherCliArgs,
  resolveLauncherPorts,
} from './port-resolver.mjs';
import {
  createLogRingBuffer,
  createSpinner,
  detectTerminalCapabilities,
  formatCardTag,
  formatCommandHint,
  formatDuration,
  formatServicePrefix,
  hasGraphicalSession,
  hyperlink,
  isBootDiagnosticLine,
  parseEnvSafe,
  parseManagerDisplay,
  readRootVersion,
  renderCard,
  renderDivider,
  renderErrorLine,
  renderHeroBanner,
  renderProgressLine,
  renderRailGap,
  renderRailStart,
  renderRailStep,
  renderShutdownLine,
  sanitizeChildOutputLine,
} from '../cli/console-ui.mjs';
import {
  buildInstallArgs,
  buildRunArgs,
  resolvePackageManagerContext,
  stopProcessTree,
} from './package-manager.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

const APP_META = {
  api: { label: 'Backend API', displayUrlLabel: 'API' },
  web: { label: 'Web Studio', displayUrlLabel: 'WEB' },
};

// Script to run inside each app for every root command.
const tasks = {
  dev: {
    sequential: false,
    badge: 'DEV',
    subtitle: 'Local Package & Workspace Steward',
    metaDetail: 'Sequential Boot (API -> Web)',
    apps: [['api', 'dev'], ['web', 'dev']],
  },
  build: {
    sequential: true,
    badge: 'BUILD',
    subtitle: 'Production Build',
    metaDetail: 'Sequential Build (api -> web)',
    apps: [['api', 'build'], ['web', 'build']],
  },
  start: {
    sequential: false,
    openBrowser: true,
    badge: 'PROD',
    subtitle: 'Production Server',
    metaDetail: 'Sequential Boot (API -> Web)',
    apps: [['api', 'start:prod'], ['web', 'start']],
  },
};

// Log line each app prints once it accepts requests (apps/api main.ts, Next.js).
const readyLines = { api: /Application is running on:/, web: /\bReady in\b/ };

const taskName = process.argv[2];
if (!Object.hasOwn(tasks, taskName)) {
  console.error(`[run-apps] Task must be one of: ${Object.keys(tasks).join(', ')} (got ${JSON.stringify(taskName)}).`);
  process.exit(1);
}
const task = tasks[taskName];

const cliOptions = parseLauncherCliArgs(process.argv.slice(3));
if (!cliOptions.ok) {
  console.error(`[run-apps] ${cliOptions.message}`);
  process.exit(1);
}

// Every supported package manager sets these for scripts:
// npm_config_user_agent = "<name>/<version> ..." and npm_execpath = the CLI file that is running.
const context = resolvePackageManagerContext({
  scriptLabel: 'run-apps',
  commandForManager: (pm) => (pm === 'npm' ? `npm run ${taskName}` : `${pm} ${taskName}`),
});
if (!context.ok) {
  console.error(context.message);
  process.exit(1);
}

const { manager, managerVersion, cli, isScript, command } = context;
const installArgs = buildInstallArgs(manager, isScript, cli);
const runArgs = (script) => buildRunArgs(script, isScript, cli);

let startupTimeoutMs = 120_000;
if (!task.sequential) {
  startupTimeoutMs = Number(process.env.PKGSTEWARD_STARTUP_TIMEOUT_MS ?? 120_000);
  if (!Number.isInteger(startupTimeoutMs) || startupTimeoutMs < 1 || startupTimeoutMs > 2_147_483_647) {
    console.error('[run-apps] PKGSTEWARD_STARTUP_TIMEOUT_MS must be an integer from 1 to 2147483647.');
    process.exit(1);
  }
  if (taskName === 'start') ensureProductionBuilds();
}

// Validate manifests before printing any branded banner so validation errors keep stdout empty.
const depChecks = inspectAppDependencies(task.apps);
let portPlan;
let apiBaseUrl;
if (!task.sequential) {
  portPlan = await resolveLauncherPorts({ cliPort: cliOptions.port, cliApiPort: cliOptions.apiPort, env: process.env });
  if (!portPlan.ok) {
    console.error(`[run-apps] ${portPlan.message}`);
    process.exit(1);
  }
  apiBaseUrl = buildApiBaseUrl(portPlan.apiPort);
}

const caps = detectTerminalCapabilities();
const errCaps = detectTerminalCapabilities({ stream: process.stderr });
const effectiveMode = cliOptions.mode ?? (taskName === 'start' ? 'production' : 'development');
const verboseLogs = process.env.PKGSTEWARD_VERBOSE === '1';
const exposeInternalServices = task.sequential || effectiveMode === 'development' || verboseLogs;

if (caps.mode === 'branded') {
  printHero();
}

ensureInstalled(depChecks);

if (task.sequential) {
  runSequential(task.apps);
} else {
  runServices(task.apps, task.openBrowser === true && !process.env.PKGSTEWARD_NO_BROWSER, startupTimeoutMs, portPlan, apiBaseUrl);
}

function readApiEnvFile() {
  try {
    return parseEnvSafe(readFileSync(join(root, 'apps', 'api', '.env'), 'utf8'));
  } catch {
    return {};
  }
}

function buildApiBaseUrl(apiPort) {
  const s = PKGSTEWARD_DEFAULTS.server;
  const apiEnvFile = readApiEnvFile();
  const rawPrefix = process.env.GLOBAL_PREFIX ?? apiEnvFile.GLOBAL_PREFIX ?? s.apiPrefix;
  const rawVersion = process.env.VERSION ?? apiEnvFile.VERSION ?? s.apiVersion;
  const prefix = String(rawPrefix).trim().replace(/^\/+|\/+$/g, '') || s.apiPrefix;
  const version = String(rawVersion).trim().replace(/^v+/i, '') || s.apiVersion;
  return `http://${FIXED_LOOPBACK_HOST}:${apiPort}/${prefix}/v${version}`;
}

function printPortShiftNotices(plan) {
  const shifts = [];
  if (plan.webShifted) {
    shifts.push([exposeInternalServices ? 'Web Studio' : 'workspace', plan.webRequestedPort, `http://${FIXED_LOOPBACK_HOST}:${plan.webPort}`]);
  }
  if (plan.apiShifted && exposeInternalServices) {
    shifts.push(['Backend API', plan.apiRequestedPort, `http://${FIXED_LOOPBACK_HOST}:${plan.apiPort}`]);
  }
  for (const [label, requested, actualUrl] of shifts) {
    if (caps.mode === 'branded') {
      console.log(renderRailStep('warn', `Default ${label} port ${requested} in use — using ${actualUrl}`, '', caps));
    } else {
      console.log(`[run-apps] Port ${requested} is in use on ${FIXED_LOOPBACK_HOST}; using ${actualUrl} instead.`);
    }
  }
}

function printHero() {
  const version = readRootVersion(root);
  const pmLabel = parseManagerDisplay(manager, managerVersion);
  const metaDetail = exposeInternalServices ? task.metaDetail : `Loopback (${FIXED_LOOPBACK_HOST})`;
  console.log('');
  console.log(
    renderHeroBanner({
      modeBadge: task.badge,
      subtitle: task.subtitle,
      version,
      meta: `Node ${process.version} · ${pmLabel} · ${metaDetail}`,
      caps,
    }),
  );
  console.log('');
  console.log(renderDivider(caps));
  console.log('');
}

function ensureProductionBuilds() {
  const expected = ['apps/api/dist/main.js', 'apps/web/.next/BUILD_ID'];
  const missing = expected.filter((file) => !existsSync(join(root, file)));
  if (missing.length === 0) return;

  const buildCommand = manager === 'npm' ? 'npm run build' : `${manager} build`;
  console.error(`[run-apps] Missing production build: ${missing.join(', ')}. Run "${buildCommand}" at the repository root first.`);
  process.exit(1);
}

function findMissingDependency(app, appDir) {
  const manifestPath = join(appDir, 'package.json');
  if (!existsSync(manifestPath)) return undefined;
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    if (manifest === null || typeof manifest !== 'object' || Array.isArray(manifest)) {
      throw new TypeError('Expected a JSON object.');
    }
    for (const field of ['dependencies', 'devDependencies']) {
      if (Object.hasOwn(manifest, field) &&
        (manifest[field] === null || typeof manifest[field] !== 'object' || Array.isArray(manifest[field]))) {
        throw new TypeError(`${field} must be a JSON object.`);
      }
    }
  } catch (error) {
    console.error(`[run-apps] Invalid apps/${app}/package.json: ${error.message}`);
    process.exit(1);
  }
  const packages = [
    ...Object.keys(manifest.dependencies ?? {}),
    ...Object.keys(manifest.devDependencies ?? {}),
  ];
  return packages.find(
    (pkg) => !existsSync(join(appDir, 'node_modules', ...pkg.split('/'), 'package.json')),
  );
}

function inspectAppDependencies(apps) {
  return apps.map(([app]) => {
    const appDir = join(root, 'apps', app);
    return { app, appDir, missing: findMissingDependency(app, appDir) };
  });
}

function ensureInstalled(checks) {
  const needsInstall = checks.some((item) => Boolean(item.missing));
  if (needsInstall && caps.mode === 'branded') {
    console.log(renderRailStart('Repairing missing workspace dependencies', caps));
  }
  for (const { app, appDir, missing: initialMissing } of checks) {
    if (!initialMissing) continue;
    const stepStart = performance.now();
    if (caps.mode === 'branded') {
      console.log(renderRailStep('warn', `Missing ${initialMissing} in apps/${app} — running ${manager} install`, '', caps));
    } else {
      console.log(`\n[run-apps] ${manager} install in apps/${app}`);
    }
    const result = spawnSync(command, installArgs, {
      cwd: appDir,
      env: { ...process.env, PKGSTEWARD_ROOT_MANAGED: '1' },
      stdio: 'inherit',
    });
    const elapsedText = formatDuration(performance.now() - stepStart);
    if (result.status !== 0) {
      const reason = result.error ? `: ${result.error.message}` : ` (exit code ${result.status})`;
      if (caps.mode === 'branded') {
        console.log(renderRailStep('error', `Install failed in apps/${app}`, elapsedText, caps));
        if (errCaps.mode === 'branded') console.error(renderErrorLine(`apps/${app}`, `${manager} install failed${reason}`, errCaps));
      }
      console.error(`[run-apps] ${manager} install failed in apps/${app}${reason}`);
      process.exit(result.status || 1);
    }
    const missing = findMissingDependency(app, appDir);
    if (missing) {
      console.error(`[run-apps] apps/${app}: ${missing} is still missing after ${manager} install.`);
      process.exit(1);
    }
    if (caps.mode === 'branded') {
      console.log(renderRailStep('success', `Dependencies ready in apps/${app}`, elapsedText, caps));
    }
  }
  if (needsInstall && caps.mode === 'branded') {
    console.log('');
  }
}

function runSequential(apps) {
  const buildStart = performance.now();
  if (caps.mode === 'branded') {
    console.log(renderRailStart(`Building production bundles (${apps.length} apps)`, caps));
    console.log(renderRailGap(caps));
  }

  for (let index = 0; index < apps.length; index += 1) {
    const [app, script] = apps[index];
    const label = APP_META[app]?.label ?? app;
    const stepStart = performance.now();

    if (caps.mode === 'branded') {
      console.log(renderProgressLine(index, apps.length, formatDuration(performance.now() - buildStart), caps));
      console.log(renderRailStep('active', `Building ${label} (apps/${app})...`, '', caps));
    } else {
      console.log(`\n[run-apps] ${manager} run ${script} in apps/${app}`);
    }

    const result = spawnSync(command, runArgs(script), {
      cwd: join(root, 'apps', app),
      env: { ...process.env, PKGSTEWARD_ROOT_MANAGED: '1' },
      stdio: 'inherit',
    });
    const elapsedText = formatDuration(performance.now() - stepStart);
    if (result.status !== 0) {
      const reason = result.error ? `: ${result.error.message}` : ` (exit code ${result.status})`;
      if (caps.mode === 'branded') {
        console.log(renderRailStep('error', `${label}   apps/${app}`, elapsedText, caps));
        if (errCaps.mode === 'branded') console.error(renderErrorLine(`apps/${app}`, `${manager} run ${script} failed${reason}`, errCaps));
      }
      console.error(`[run-apps] ${manager} run ${script} failed in apps/${app}${reason}`);
      process.exit(result.status || 1);
    }

    if (caps.mode === 'branded') {
      console.log(renderRailStep('success', `${label}   apps/${app}`, elapsedText, caps));
    }
  }

  if (caps.mode === 'branded') {
    const totalElapsed = formatDuration(performance.now() - buildStart);
    const startCmd = manager === 'npm' ? 'npm run start' : `${manager} start`;
    const devCmd = manager === 'npm' ? 'npm run dev' : `${manager} dev`;
    const cmdWidth = Math.max(startCmd.length, devCmd.length) + 2;
    console.log(renderRailGap(caps));
    console.log(renderProgressLine(apps.length, apps.length, totalElapsed, caps));
    console.log(renderRailGap(caps));
    console.log(
      renderCard({
        title: 'Production Build Ready',
        rightText: totalElapsed,
        tone: 'success',
        prefixFirst: caps.unicode ? '  ╰─ ' : '  +- ',
        prefixRest: '     ',
        rows: [
          formatCommandHint(startCmd, 'Launch production API + Web server', cmdWidth, caps),
          formatCommandHint(devCmd, 'Switch back to development watch mode', cmdWidth, caps),
        ],
        caps,
      }),
    );
    console.log('');
  }
}

function runServices(apps, openBrowser, startupTimeoutMs, portPlan, resolvedApiBaseUrl) {
  // Output is piped for the prefix, so children would drop colors; keep them when the terminal has colors.
  const baseEnv = { ...process.env, PKGSTEWARD_ROOT_MANAGED: '1' };
  if (process.stdout.isTTY && baseEnv.FORCE_COLOR === undefined && baseEnv.NO_COLOR === undefined) baseEnv.FORCE_COLOR = '1';
  const resolvedWebUrl = `http://${FIXED_LOOPBACK_HOST}:${portPlan.webPort}`;
  const streamRuntimeLogs = effectiveMode === 'development' || verboseLogs;

  const envForApp = (app) => {
    if (app === 'api') {
      return {
        ...baseEnv,
        HOST: FIXED_LOOPBACK_HOST,
        PORT: String(portPlan.apiPort),
        FRONTEND_PORT: String(portPlan.webPort),
        LIST_ORIGIN_CORS: portPlan.allowedOrigins,
        MODE: effectiveMode,
        NODE_ENV: effectiveMode,
      };
    }
    if (app === 'web') {
      return {
        ...baseEnv,
        HOST: FIXED_LOOPBACK_HOST,
        PORT: String(portPlan.webPort),
        API_BASE_URL: resolvedApiBaseUrl,
        ...(cliOptions.mode ? { NODE_ENV: cliOptions.mode } : {}),
      };
    }
    return baseEnv;
  };

  const compactBoot = caps.mode === 'branded' && !verboseLogs;
  const spinner = compactBoot && process.stdout.isTTY ? createSpinner(process.stdout, caps) : null;
  const bootBuffers = new Map();
  const streamSeparator = caps.mode === 'branded' ? '  ' : ' ';

  const bootStart = performance.now();
  const appStartTimes = new Map();
  let exitCode;
  let stoppedByUser = false;
  let stoppingPrinted = false;
  let browserOpened = false;
  let dashboardPrinted = false;
  let streamingLive = exposeInternalServices && !compactBoot;
  let apiUrl;
  let swaggerUrl;
  let webUrl;
  const started = new Set();
  const ready = new Set();
  const running = new Set();

  if (caps.mode === 'branded') {
    console.log(renderRailStart(exposeInternalServices ? 'Booting local workspace (API -> Web)' : 'Starting PkgSteward', caps));
  }
  printPortShiftNotices(portPlan);

  const stopAll = () => {
    for (const child of running) stopProcessTree(child);
  };

  const flushBootBuffer = (app) => {
    const buffer = bootBuffers.get(app);
    if (!buffer) return;
    const unprinted = buffer.getEntries().filter((entry) => !entry.printed);
    if (unprinted.length === 0) return;
    const prefix = exposeInternalServices ? formatServicePrefix(app, caps) : '[run-apps]';
    if (caps.mode === 'branded') console.log(renderRailGap(caps));
    if (buffer.isTruncated()) {
      process.stderr.write(`${prefix}${streamSeparator}... earlier log lines omitted (run with PKGSTEWARD_VERBOSE=1 for full output)\n`);
    }
    for (const entry of unprinted) {
      const target = entry.stream === 'stderr' ? process.stderr : process.stdout;
      target.write(`${prefix}${streamSeparator}${entry.line}\n`);
    }
    buffer.clear();
  };

  const startApp = (index) => {
    const [app, script] = apps[index];
    if (stoppedByUser || exitCode !== undefined || started.has(app)) return;
    started.add(app);
    appStartTimes.set(app, performance.now());
    if (compactBoot || !exposeInternalServices) bootBuffers.set(app, createLogRingBuffer());

    const label = APP_META[app]?.label ?? app;
    const startMsg = exposeInternalServices ? `Starting ${label} (apps/${app})...` : 'Starting PkgSteward...';
    if (exposeInternalServices || index === 0) {
      if (compactBoot && spinner) {
        spinner.start(startMsg);
      } else if (caps.mode === 'branded') {
        console.log(renderRailStep('info', startMsg, '', caps));
      } else {
        console.log(exposeInternalServices ? `[run-apps] ${manager} run ${script} in apps/${app}` : `[run-apps] ${startMsg}`);
      }
    } else if (compactBoot && spinner) {
      spinner.start(startMsg);
    }

    const child = spawn(command, runArgs(script), {
      cwd: join(root, 'apps', app),
      env: envForApp(app),
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
      windowsHide: true,
    });
    running.add(child);
    const readyTimer = setTimeout(() => {
      if (stoppedByUser || exitCode !== undefined) return;
      exitCode = 1;
      spinner?.stop();
      if (caps.mode === 'branded' && !streamingLive) {
        const appElapsed = formatDuration(performance.now() - (appStartTimes.get(app) ?? bootStart));
        console.log(
          renderRailStep('error', exposeInternalServices ? `${label} timed out` : 'PkgSteward timed out', appElapsed, caps),
        );
        flushBootBuffer(app);
      }
      console.error(
        exposeInternalServices
          ? `[run-apps] apps/${app} did not become ready within ${startupTimeoutMs} ms. Stopping startup.`
          : `[run-apps] PkgSteward did not become ready within ${startupTimeoutMs} ms. Run with PKGSTEWARD_VERBOSE=1 for diagnostics.`,
      );
      stopAll();
    }, startupTimeoutMs);

    const watchLine = (line) => {
      if (stoppedByUser || exitCode !== undefined || child.exitCode !== null || child.signalCode !== null) return;
      const text = stripVTControlCharacters(line);
      if (app === 'api') {
        if (!apiUrl) apiUrl = text.match(/Application is running on:\s+(\S+)/)?.[1];
        if (!swaggerUrl) swaggerUrl = text.match(/Swagger is running on:\s+(\S+)/)?.[1];
      }
      if (app === 'web' && !ready.has('web')) {
        webUrl ??= text.match(/\bLocal:\s+(\S+)/)?.[1];
      }
      if (!ready.has(app) && readyLines[app]?.test(text)) {
        clearTimeout(readyTimer);
        ready.add(app);
        spinner?.stop();

        if (caps.mode === 'branded' && exposeInternalServices) {
          const appElapsed = formatDuration(performance.now() - (appStartTimes.get(app) ?? bootStart));
          console.log(renderRailStep('success', `${label} ready`, appElapsed, caps));
        }

        if (index + 1 < apps.length) startApp(index + 1);

        if (ready.size === apps.length && !dashboardPrinted) {
          dashboardPrinted = true;
          const totalElapsed = formatDuration(performance.now() - bootStart);
          if (caps.mode === 'branded') {
            if (!exposeInternalServices) {
              console.log(renderRailStep('success', 'Workspace ready', totalElapsed, caps));
            }
            printLiveDashboard({
              apiUrl: apiUrl ?? resolvedApiBaseUrl,
              swaggerUrl,
              webUrl: webUrl ?? resolvedWebUrl,
              bootElapsed: totalElapsed,
              openBrowser,
              showSwagger: effectiveMode === 'development',
              exposeServices: exposeInternalServices,
            });
          } else if (!exposeInternalServices) {
            console.log(`[run-apps] Ready: ${webUrl ?? resolvedWebUrl}`);
          }
          bootBuffers.clear();
          if (!streamRuntimeLogs) {
            for (const [appName] of apps) {
              bootBuffers.set(appName, createLogRingBuffer());
            }
          }
          streamingLive = streamRuntimeLogs;
        }

        if (openBrowser && !browserOpened && ready.size === apps.length) {
          browserOpened = true;
          openInBrowser(webUrl);
        }
      }
    };

    const stdoutPrefix = exposeInternalServices ? formatServicePrefix(app, caps) : '[run-apps]';
    const stderrPrefix = exposeInternalServices ? formatServicePrefix(app, caps) : '[run-apps]';

    const writeAppLine = (target, labelPrefix, line) => {
      if (spinner && !streamingLive) spinner.pause();
      target.write(`${labelPrefix}${streamSeparator}${line}\n`);
      if (spinner && !streamingLive && !stoppedByUser) spinner.resume();
    };

    const handleStdoutLine = (rawLine) => {
      const sanitized = sanitizeChildOutputLine(rawLine);
      if (rawLine.length > 0 && sanitized.length === 0) return;

      if (streamingLive) {
        process.stdout.write(`${stdoutPrefix}${streamSeparator}${sanitized}\n`);
        watchLine(sanitized);
        return;
      }

      const buffer = bootBuffers.get(app);
      const entry = buffer?.push('stdout', sanitized);
      const plain = stripVTControlCharacters(sanitized);
      if (!dashboardPrinted && isBootDiagnosticLine(plain)) {
        if (entry) entry.printed = true;
        writeAppLine(process.stdout, stdoutPrefix, sanitized);
      } else if (spinner && ready.size === index && exposeInternalServices) {
        if (app === 'api') {
          if (/Starting compilation in watch mode/i.test(plain)) {
            spinner.update('Compiling TypeScript (apps/api)...');
          } else if (/Starting Nest application/i.test(plain)) {
            spinner.update('Initializing NestJS modules (apps/api)...');
          } else if (/\[Nest\].*\bMapped\b/.test(plain) || /RoutesResolver/i.test(plain)) {
            spinner.update('Mapping API routes (apps/api)...');
          }
        } else if (app === 'web') {
          if (/Next\.js/i.test(plain)) {
            spinner.update('Initializing Next.js server (apps/web)...');
          } else if (/Starting|Compiling/i.test(plain)) {
            spinner.update('Compiling Next.js routes (apps/web)...');
          }
        }
      }
      watchLine(sanitized);
    };

    const handleStderrLine = (rawLine) => {
      const sanitized = sanitizeChildOutputLine(rawLine);
      if (rawLine.length > 0 && sanitized.length === 0) return;

      if (streamingLive) {
        process.stderr.write(`${stderrPrefix}${streamSeparator}${sanitized}\n`);
        return;
      }

      const buffer = bootBuffers.get(app);
      const entry = buffer?.push('stderr', sanitized);
      if (entry) entry.printed = true;
      writeAppLine(process.stderr, stderrPrefix, sanitized);
    };

    const stdoutRl = createInterface({ input: child.stdout, crlfDelay: Infinity }).on('line', handleStdoutLine);
    const stderrRl = createInterface({ input: child.stderr, crlfDelay: Infinity }).on('line', handleStderrLine);

    let settled = false;
    const finish = (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(readyTimer);
      stdoutRl.close();
      stderrRl.close();
      running.delete(child);
      if (exitCode === undefined) {
        exitCode = stoppedByUser ? 0 : (code || 1);
        spinner?.stop();
        if (!stoppedByUser && !streamingLive) {
          if (caps.mode === 'branded' && !dashboardPrinted) {
            const appElapsed = formatDuration(performance.now() - (appStartTimes.get(app) ?? bootStart));
            console.log(
              renderRailStep(
                'error',
                exposeInternalServices ? `${label}   apps/${app}` : 'PkgSteward startup failed',
                appElapsed,
                caps,
              ),
            );
          }
          flushBootBuffer(app);
        }
        const suffix = running.size > 0 ? '; stopping the other app.' : '.';
        if (!stoppedByUser) {
          console.error(
            exposeInternalServices
              ? `[run-apps] apps/${app} stopped (exit code ${code})${suffix}`
              : `[run-apps] PkgSteward stopped unexpectedly (exit code ${code}). Run with PKGSTEWARD_VERBOSE=1 for details.`,
          );
        }
        stopAll();
      }
      if (running.size === 0) {
        spinner?.stop();
        if (caps.mode === 'branded' && stoppedByUser && exitCode === 0) {
          console.log(
            renderShutdownLine(
              'success',
              exposeInternalServices ? 'All services stopped cleanly — local ports released.' : 'PkgSteward stopped cleanly.',
              caps,
            ),
          );
        }
        process.exit(exitCode);
      }
    };

    child.once('error', (error) => {
      console.error(
        exposeInternalServices ? `[run-apps] apps/${app}: ${error.message}` : `[run-apps] ${error.message}`,
      );
      if (child.pid === undefined) finish(1);
    });
    // An app that exits right after its ready line must not get a browser tab: its output can still
    // arrive between 'exit' and 'close'.
    child.once('exit', () => {
      clearTimeout(readyTimer);
      browserOpened = true;
    });
    child.once('close', (code) => finish(code));
  };

  startApp(0);

  // Ctrl+C, closing the window or a kill: stop all running apps so neither keeps its port.
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGBREAK', 'SIGHUP']) {
    process.on(signal, () => {
      stoppedByUser = true;
      spinner?.stop();
      if (caps.mode === 'branded' && !stoppingPrinted) {
        stoppingPrinted = true;
        console.log('');
        console.log(
          renderShutdownLine(
            'info',
            exposeInternalServices ? 'Stopping PkgSteward services (api, web)...' : 'Stopping PkgSteward...',
            caps,
          ),
        );
      }
      stopAll();
    });
  }
}

function formatLoopbackDisplay(rawUrl, capsRef) {
  const valid = isLoopbackHttpUrl(rawUrl);
  if (!valid) return rawUrl;
  return hyperlink(valid.href, rawUrl, capsRef);
}

function printLiveDashboard({ apiUrl, swaggerUrl, webUrl, bootElapsed, openBrowser, showSwagger = false, exposeServices = true }) {
  const rows = [];
  if (!exposeServices) {
    rows.push(
      `${formatCardTag('APP', 'web', caps)} ${webUrl ? formatLoopbackDisplay(webUrl, caps) : 'Open the local URL in your browser'}`,
    );
  } else {
    if (webUrl) {
      rows.push(`${formatCardTag('WEB', 'web', caps)} ${formatLoopbackDisplay(webUrl, caps)}`);
    } else {
      rows.push(`${formatCardTag('WEB', 'web', caps)} Open the local URL shown in Web Studio output`);
    }
    if (apiUrl) {
      rows.push(`${formatCardTag('API', 'api', caps)} ${formatLoopbackDisplay(apiUrl, caps)}`);
      const effectiveSwagger = isLoopbackHttpUrl(swaggerUrl)?.href
        ?? (showSwagger ? deriveLoopbackSwaggerUrl(apiUrl) : undefined);
      if (effectiveSwagger) {
        rows.push(`${formatCardTag('DOCS', 'docs', caps)} ${hyperlink(effectiveSwagger, effectiveSwagger, caps)}`);
      }
    }
  }

  const footer = openBrowser
    ? 'Ctrl+Click URL to open · Browser auto-open enabled · Ctrl+C to stop'
    : 'Ctrl+Click URL to open · Press Ctrl+C to stop cleanly';

  console.log(renderRailGap(caps));
  console.log(
    renderCard({
      title: 'PkgSteward Live',
      rightText: `ready in ${bootElapsed}`,
      tone: 'success',
      prefixFirst: caps.unicode ? '  ╰─ ' : '  +- ',
      prefixRest: '     ',
      rows,
      footer,
      caps,
    }),
  );
  console.log('');
}

function isLoopbackHttpUrl(rawUrl) {
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    return undefined;
  }
  if (url.protocol !== 'http:' || !PKGSTEWARD_DEFAULTS.server.loopbackHostnames.includes(url.hostname)) {
    return undefined;
  }
  return url;
}

function deriveLoopbackSwaggerUrl(apiUrl) {
  const parsed = isLoopbackHttpUrl(apiUrl);
  if (!parsed) return undefined;
  return new URL('/swagger', parsed).href;
}

// Opens only the loopback http URL that Next.js printed, without a shell.
function openInBrowser(rawUrl) {
  const url = isLoopbackHttpUrl(rawUrl);
  if (!url) {
    const readyCopy = exposeInternalServices
      ? 'Both apps are ready; open the web UI in your browser.'
      : 'PkgSteward is ready; open the workspace in your browser.';
    if (caps.mode === 'branded') {
      console.log(renderShutdownLine('info', readyCopy, caps));
    } else {
      console.log(`[run-apps] ${readyCopy}`);
    }
    return;
  }
  if (!hasGraphicalSession()) {
    const headlessCopy = `Headless Linux session detected — open ${url.href} in your browser.`;
    if (caps.mode === 'branded') {
      console.log(renderShutdownLine('info', headlessCopy, caps));
    } else {
      console.log(`[run-apps] ${headlessCopy}`);
    }
    return;
  }
  const [opener, args] =
    process.platform === 'win32'
      ? ['explorer.exe', [url.href]]
      : [process.platform === 'darwin' ? 'open' : 'xdg-open', [url.href]];
  if (caps.mode === 'branded') {
    console.log(renderShutdownLine('info', `Opening ${url.href} in your browser (PKGSTEWARD_NO_BROWSER=1 to skip).`, caps));
  } else {
    console.log(`[run-apps] Opening ${url.href} in your browser (set PKGSTEWARD_NO_BROWSER=1 to skip this).`);
  }
  const child = spawn(opener, args, { detached: true, stdio: 'ignore', windowsHide: true });
  child.once('error', () => {
    if (caps.mode === 'branded') {
      console.log(renderShutdownLine('warn', `Could not open a browser; open ${url.href} yourself.`, caps));
    } else {
      console.log(`[run-apps] Could not open a browser; open ${url.href} yourself.`);
    }
  });
  child.unref();
}
