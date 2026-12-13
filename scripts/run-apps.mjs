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
import { stripVTControlCharacters } from 'node:util';
import {
  detectTerminalCapabilities,
  formatCardTag,
  formatCommandHint,
  formatDuration,
  formatServicePrefix,
  hyperlink,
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
} from './console-ui.mjs';
import {
  buildInstallArgs,
  buildRunArgs,
  resolvePackageManagerContext,
  stopProcessTree,
} from './package-manager.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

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
const caps = detectTerminalCapabilities();
const errCaps = detectTerminalCapabilities({ stream: process.stderr });

if (caps.mode === 'branded') {
  printHero();
}

ensureInstalled(depChecks);

if (task.sequential) {
  runSequential(task.apps);
} else {
  runServices(task.apps, task.openBrowser === true && !process.env.PKGSTEWARD_NO_BROWSER, startupTimeoutMs);
}

function printHero() {
  const version = readRootVersion(root);
  const pmLabel = parseManagerDisplay(manager, managerVersion);
  console.log('');
  console.log(
    renderHeroBanner({
      modeBadge: task.badge,
      subtitle: task.subtitle,
      version,
      meta: `Node ${process.version} · ${pmLabel} · ${task.metaDetail}`,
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

function runServices(apps, openBrowser, startupTimeoutMs) {
  // Output is piped for the prefix, so children would drop colors; keep them when the terminal has colors.
  const env = { ...process.env, PKGSTEWARD_ROOT_MANAGED: '1' };
  if (process.stdout.isTTY && env.FORCE_COLOR === undefined && env.NO_COLOR === undefined) env.FORCE_COLOR = '1';

  const bootStart = performance.now();
  const appStartTimes = new Map();
  let exitCode;
  let stoppedByUser = false;
  let stoppingPrinted = false;
  let browserOpened = false;
  let dashboardPrinted = false;
  let apiUrl;
  let swaggerUrl;
  let webUrl;
  const started = new Set();
  const ready = new Set();
  const running = new Set();

  if (caps.mode === 'branded') {
    console.log(renderRailStart('Booting local workspace (API -> Web)', caps));
  }

  const stopAll = () => {
    for (const child of running) stopProcessTree(child);
  };

  const startApp = (index) => {
    const [app, script] = apps[index];
    if (stoppedByUser || exitCode !== undefined || started.has(app)) return;
    started.add(app);
    appStartTimes.set(app, performance.now());

    const label = APP_META[app]?.label ?? app;
    if (caps.mode === 'branded') {
      console.log(renderRailStep('info', `Starting ${label} (apps/${app})...`, '', caps));
    } else {
      console.log(`[run-apps] ${manager} run ${script} in apps/${app}`);
    }

    const child = spawn(command, runArgs(script), {
      cwd: join(root, 'apps', app),
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    running.add(child);
    const readyTimer = setTimeout(() => {
      if (stoppedByUser || exitCode !== undefined) return;
      exitCode = 1;
      console.error(`[run-apps] apps/${app} did not become ready within ${startupTimeoutMs} ms. Stopping startup.`);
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

        if (caps.mode === 'branded') {
          const appElapsed = formatDuration(performance.now() - (appStartTimes.get(app) ?? bootStart));
          console.log(renderRailStep('success', `${label} ready`, appElapsed, caps));
        }

        if (index + 1 < apps.length) startApp(index + 1);

        if (ready.size === apps.length && caps.mode === 'branded' && !dashboardPrinted) {
          dashboardPrinted = true;
          printLiveDashboard({
            apiUrl,
            swaggerUrl,
            webUrl,
            bootElapsed: formatDuration(performance.now() - bootStart),
            openBrowser,
          });
        }

        if (openBrowser && !browserOpened && ready.size === apps.length) {
          browserOpened = true;
          openInBrowser(webUrl);
        }
      }
    };

    let settled = false;
    const finish = (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(readyTimer);
      running.delete(child);
      if (exitCode === undefined) {
        exitCode = stoppedByUser ? 0 : (code || 1);
        const suffix = running.size > 0 ? '; stopping the other app.' : '.';
        if (!stoppedByUser) console.error(`[run-apps] apps/${app} stopped (exit code ${code})${suffix}`);
        stopAll();
      }
      if (running.size === 0) {
        if (caps.mode === 'branded' && stoppedByUser && exitCode === 0) {
          console.log(renderShutdownLine('success', 'All services stopped cleanly — local ports released.', caps));
        }
        process.exit(exitCode);
      }
    };

    const stdoutPrefix = formatServicePrefix(app, caps);
    const stderrPrefix = formatServicePrefix(app, caps);
    const streamSeparator = caps.mode === 'branded' ? '  ' : ' ';
    prefixLines(child.stdout, process.stdout, stdoutPrefix, streamSeparator, watchLine);
    prefixLines(child.stderr, process.stderr, stderrPrefix, streamSeparator);

    child.once('error', (error) => {
      console.error(`[run-apps] apps/${app}: ${error.message}`);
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
      if (caps.mode === 'branded' && !stoppingPrinted) {
        stoppingPrinted = true;
        console.log('');
        console.log(renderShutdownLine('info', 'Stopping PkgSteward services (api, web)...', caps));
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

function printLiveDashboard({ apiUrl, swaggerUrl, webUrl, bootElapsed, openBrowser }) {
  const rows = [];
  if (webUrl) {
    rows.push(`${formatCardTag('WEB', 'web', caps)} ${formatLoopbackDisplay(webUrl, caps)}`);
  } else {
    rows.push(`${formatCardTag('WEB', 'web', caps)} Open the local URL shown in Web Studio output`);
  }
  if (apiUrl) {
    rows.push(`${formatCardTag('API', 'api', caps)} ${formatLoopbackDisplay(apiUrl, caps)}`);
    const effectiveSwagger = isLoopbackHttpUrl(swaggerUrl)?.href
      ?? (taskName === 'dev' ? deriveLoopbackSwaggerUrl(apiUrl) : undefined);
    if (effectiveSwagger) {
      rows.push(`${formatCardTag('DOCS', 'docs', caps)} ${hyperlink(effectiveSwagger, effectiveSwagger, caps)}`);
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
  if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) {
    return undefined;
  }
  return url;
}

function deriveLoopbackSwaggerUrl(apiUrl) {
  const parsed = isLoopbackHttpUrl(apiUrl);
  if (!parsed) return undefined;
  return new URL('/swagger', parsed).href;
}

function prefixLines(stream, target, label, separator, onLine) {
  createInterface({ input: stream, crlfDelay: Infinity }).on('line', (line) => {
    target.write(`${label}${separator}${line}\n`);
    onLine?.(line);
  });
}

// Opens only the loopback http URL that Next.js printed, without a shell.
function openInBrowser(rawUrl) {
  const url = isLoopbackHttpUrl(rawUrl);
  if (!url) {
    if (caps.mode === 'branded') {
      console.log(renderShutdownLine('info', 'Both apps are ready; open the web UI in your browser.', caps));
    } else {
      console.log('[run-apps] Both apps are ready; open the web UI in your browser.');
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
