#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { stripVTControlCharacters } from 'node:util';
import {
  DEFAULT_API_PORT,
  DEFAULT_WEB_PORT,
  FIXED_LOOPBACK_HOST,
  MAX_PORT,
  MIN_PORT,
  parseLauncherCliArgs,
  resolveLauncherPorts,
} from '../scripts/port-resolver.mjs';
import { PKGSTEWARD_DEFAULTS } from '../scripts/defaults-loader.mjs';
import {
  createLogRingBuffer,
  createSpinner,
  detectTerminalCapabilities,
  formatCardTag,
  formatCommandHint,
  formatDuration,
  formatServicePrefix,
  hyperlink,
  isBootDiagnosticLine,
  readRootVersion,
  renderCard,
  renderDivider,
  renderErrorLine,
  renderHeroBanner,
  renderRailGap,
  renderRailStart,
  renderRailStep,
  renderShutdownLine,
  sanitizeChildOutputLine,
} from '../scripts/console-ui.mjs';
import { stopProcessTree } from '../scripts/package-manager.mjs';
import { checkForUpdates, formatStartupUpdateNotice } from '../scripts/update-check.mjs';

const SUPPORTED_NODE_MINIMUM = PKGSTEWARD_DEFAULTS.runtime.supportedNodeMinimum;
const FLOOR_PARTS = SUPPORTED_NODE_MINIMUM.split('.').map(Number);

/**
 * Returns an English warning if the current Node.js runtime is older than the supported minimum.
 */
export function checkNodeRuntimeNotice(version = process.versions.node) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z.-]+)?$/.exec(String(version ?? ''));
  if (match) {
    const parts = match.slice(1, 4).map(Number);
    const index = parts.findIndex((part, i) => part !== FLOOR_PARTS[i]);
    if (index === -1 ? !match[4] : parts[index] > FLOOR_PARTS[index]) {
      return null;
    }
  }
  return `Node.js ${version} is older than supported ${SUPPORTED_NODE_MINIMUM}. PkgSteward may fail to start or behave incorrectly.`;
}

/**
 * Resolves package runtime directories for either the published tarball layout or monorepo checkout.
 */
export function resolvePkgStewardLayout(pkgRoot) {
  const root = resolve(pkgRoot);
  const packagedApiMain = join(root, 'api', 'dist', 'main.js');
  const packagedWebBuild = join(root, 'web', '.next', 'BUILD_ID');
  if (existsSync(packagedApiMain) && existsSync(packagedWebBuild)) {
    return {
      kind: 'packaged',
      pkgRoot: root,
      apiDir: join(root, 'api'),
      apiMain: packagedApiMain,
      webDir: join(root, 'web'),
      webBuildId: packagedWebBuild,
      pluginsDir: join(root, 'plugins'),
      pluginsCli: join(root, 'plugins', 'cli', 'index.mjs'),
      setupWizard: join(root, 'scripts', 'setup-wizard.mjs'),
    };
  }

  const monoApiDir = join(root, 'apps', 'api');
  const monoWebDir = join(root, 'apps', 'web');
  return {
    kind: 'monorepo',
    pkgRoot: root,
    apiDir: monoApiDir,
    apiMain: join(monoApiDir, 'dist', 'main.js'),
    webDir: monoWebDir,
    webBuildId: join(monoWebDir, '.next', 'BUILD_ID'),
    pluginsDir: join(root, 'apps', 'plugins'),
    pluginsCli: join(root, 'apps', 'plugins', 'cli', 'index.mjs'),
    setupWizard: join(root, 'scripts', 'setup-wizard.mjs'),
  };
}

/**
 * Parses `pkgsteward` CLI subcommands and flags cleanly before booting services.
 */
export function parsePkgStewardCliArgs(argv = []) {
  const args = Array.isArray(argv) ? [...argv] : [];
  if (args[0] === '--') args.shift();

  if (args[0] === 'plugin') {
    return { ok: true, command: 'plugin', rest: args.slice(1) };
  }
  if (args[0] === 'setup') {
    return { ok: true, command: 'setup', rest: args.slice(1) };
  }

  if (args.length === 1 && (args[0] === '--version' || args[0] === '-v')) {
    return { ok: true, command: 'version' };
  }
  if (args.length === 0) {
    return { ok: true, command: 'start', port: undefined, apiPort: undefined, mode: undefined, noOpen: false };
  }
  if (args[0] === 'help' || args.includes('--help') || args.includes('-h')) {
    return { ok: true, command: 'help' };
  }
  if (args.includes('--version') || args.includes('-v')) {
    return { ok: true, command: 'version' };
  }

  const tail = args[0] === 'start' ? args.slice(1) : args;
  let noOpen = false;
  const launcherArgs = [];
  for (const token of tail) {
    if (token === '--no-open') {
      noOpen = true;
      continue;
    }
    launcherArgs.push(token);
  }

  const parsed = parseLauncherCliArgs(launcherArgs);
  if (!parsed.ok) return parsed;
  return {
    ok: true,
    command: 'start',
    port: parsed.port,
    apiPort: parsed.apiPort,
    mode: parsed.mode,
    noOpen,
  };
}

/**
 * Returns plain-text CLI usage and flag reference.
 */
export function buildCliHelpText(version) {
  return `PkgSteward v${version} — Local Node.js project, package, and workspace manager

Usage:
  npx pkgsteward [options]
  pkgsteward [options]
  pkgsteward setup [options]
  pkgsteward plugin <command> [options]

Options:
  -p, --port <n>       Web UI loopback port (${MIN_PORT}-${MAX_PORT}, default: ${DEFAULT_WEB_PORT})
  --api-port <n>       Backend loopback port (${MIN_PORT}-${MAX_PORT}, default: webPort + 1 or ${DEFAULT_API_PORT})
  --no-open            Start services without opening a browser tab
  --mode <mode>        Server mode: "production" (default) or "development"
  -v, --version        Print installed PkgSteward version and exit
  -h, --help           Show this help message and exit

Subcommands:
  setup                Initialize runtime data directory and default bundled plugins
  plugin <command>     Run the offline/loopback plugin manager CLI (catalog, list, install, doctor)

Environment variables:
  PORT                         Web UI port override (${MIN_PORT}-${MAX_PORT})
  SCAN_ROOT_PATHS              Comma-separated scan roots or "*" (default)
  PKGSTEWARD_DATA_DIR          Runtime data folder for settings, cache, logs, and plugins
  PKGSTEWARD_NO_BROWSER=1      Skip automatic browser launch
  PKGSTEWARD_NO_UPDATE_CHECK=1 Disable opt-in startup update check
  PKGSTEWARD_CONSOLE_UI        "branded" or "plain"
  PKGSTEWARD_VERBOSE=1         Stream full raw startup and runtime logs
`;
}

function printHelp(version, caps) {
  if (caps.mode !== 'branded') {
    console.log(buildCliHelpText(version));
    return;
  }

  console.log('');
  console.log(
    renderHeroBanner({
      modeBadge: 'SETUP',
      subtitle: 'Local Package & Workspace Steward CLI',
      version,
      meta: `Node ${process.version} · Loopback (${FIXED_LOOPBACK_HOST})`,
      caps,
    }),
  );
  console.log('');
  console.log(renderDivider(caps));
  console.log('');
  console.log(
    renderCard({
      title: 'PkgSteward CLI',
      rightText: `v${version}`,
      tone: 'success',
      prefixFirst: '  ',
      prefixRest: '  ',
      rows: [
        formatCommandHint('npx pkgsteward', 'Start local server and open Web UI', 28, caps),
        formatCommandHint('npx pkgsteward --port 3000', 'Start on explicit loopback port 3000', 28, caps),
        formatCommandHint('npx pkgsteward --no-open', 'Start without launching a browser tab', 28, caps),
        formatCommandHint('npx pkgsteward setup --yes', 'Initialize data folder and default plugins', 28, caps),
        formatCommandHint('npx pkgsteward plugin list', 'Manage extensions via plugin CLI', 28, caps),
        formatCommandHint('npx pkgsteward --version', 'Show current version and exit', 28, caps),
      ],
      footer: 'Always binds to 127.0.0.1 · Local-only single-user workspace',
      caps,
    }),
  );
  console.log('');
}

async function runSetupCommand(layout, restArgs, caps) {
  if (existsSync(layout.setupWizard)) {
    const res = spawnSync(process.execPath, [layout.setupWizard, ...restArgs], {
      env: { ...process.env, PKGSTEWARD_PKG_ROOT: layout.pkgRoot },
      stdio: 'inherit',
      shell: false,
    });
    if (res.error) {
      console.error(`[pkgsteward] ${res.error.message}`);
      return 1;
    }
    return res.status ?? 1;
  }

  let dataDirArg;
  let jsonOut = false;
  let yes = false;
  let restoreAll = false;
  for (let i = 0; i < restArgs.length; i += 1) {
    const arg = restArgs[i];
    if (arg === '--json') jsonOut = true;
    else if (arg === '--yes' || arg === '-y') yes = true;
    else if (arg === '--restore-all') restoreAll = true;
    else if (arg === '--data-dir') {
      const next = restArgs[++i];
      if (!next || next.startsWith('-')) {
        console.error('[pkgsteward] --data-dir requires a directory path.');
        return 1;
      }
      dataDirArg = next;
    } else if (arg.startsWith('--data-dir=')) {
      const rawVal = arg.slice('--data-dir='.length);
      if (!rawVal.trim()) {
        console.error('[pkgsteward] --data-dir requires a directory path.');
        return 1;
      }
      dataDirArg = rawVal;
    } else if (arg === '--help' || arg === '-h') {
      console.log('Usage: pkgsteward setup [--yes] [--data-dir <dir>] [--restore-all] [--json]');
      return 0;
    } else {
      console.error(`[pkgsteward] Unknown option for setup: ${JSON.stringify(arg)}.`);
      return 1;
    }
  }

  const dataDirMod = await import(new URL(
    layout.kind === 'packaged' ? '../plugins/lib/data-dir.mjs' : '../apps/plugins/lib/data-dir.mjs',
    import.meta.url,
  ));
  const resolved = dataDirMod.resolveRuntimeDataDir({
    explicitDataDir: dataDirArg,
    harnessDir: layout.pluginsDir,
  });
  mkdirSync(resolved.dataDir, { recursive: true });

  let pluginsResult = null;
  if (existsSync(layout.pluginsCli)) {
    const pluginArgs = [
      layout.pluginsCli,
      'setup',
      '--data-dir',
      resolved.dataDir,
      '--harness-dir',
      layout.pluginsDir,
      '--json',
      ...(restoreAll ? ['--restore-all'] : []),
    ];
    const pluginRun = spawnSync(process.execPath, pluginArgs, {
      encoding: 'utf8',
      shell: false,
    });
    if (pluginRun.status !== 0) {
      const errText = (pluginRun.stderr || pluginRun.stdout || 'Plugin setup failed').trim();
      console.error(`[pkgsteward] ${errText}`);
      return pluginRun.status ?? 1;
    }
    try {
      pluginsResult = JSON.parse(pluginRun.stdout);
    } catch {
      pluginsResult = { raw: pluginRun.stdout.trim() };
    }
  }

  const payload = {
    ok: true,
    version: readRootVersion(layout.pkgRoot),
    dataDir: resolved.dataDir,
    tier: resolved.tier,
    nonInteractive: yes,
    plugins: pluginsResult,
  };

  if (jsonOut) {
    console.log(JSON.stringify(payload, null, 2));
    return 0;
  }

  if (caps.mode === 'branded') {
    console.log('');
    console.log(
      renderCard({
        title: 'PkgSteward Setup Complete',
        rightText: `v${payload.version}`,
        tone: 'success',
        prefixFirst: '  ',
        prefixRest: '  ',
        rows: [
          `${formatCardTag('DATA', 'docs', caps)} ${payload.dataDir}`,
          `${formatCardTag('PLUG', 'web', caps)} installed: ${pluginsResult?.installed?.join(', ') || 'up to date'}`,
          formatCommandHint('npx pkgsteward', 'Start PkgSteward on 127.0.0.1', 20, caps),
        ],
        caps,
      }),
    );
    console.log('');
  } else {
    console.log(`[pkgsteward] Runtime data directory ready: ${payload.dataDir}`);
    if (pluginsResult?.installed?.length) {
      console.log(`[pkgsteward] Installed default plugins: ${pluginsResult.installed.join(', ')}`);
    }
    console.log('[pkgsteward] Run "npx pkgsteward" to start.');
  }
  return 0;
}

function runPluginCommand(layout, restArgs) {
  if (!existsSync(layout.pluginsCli)) {
    console.error('[pkgsteward] Plugin CLI runtime files were not found in this installation.');
    return 1;
  }
  const hasHarnessFlag = restArgs.some((a) => a === '--harness-dir' || a.startsWith('--harness-dir='));
  const hasHelp = restArgs.includes('--help') || restArgs.includes('-h') || restArgs[0] === 'help';
  const forwarded =
    hasHarnessFlag || hasHelp || restArgs.length === 0
      ? restArgs
      : [...restArgs, '--harness-dir', layout.pluginsDir];

  const res = spawnSync(process.execPath, [layout.pluginsCli, ...forwarded], {
    env: {
      ...process.env,
      PKGSTEWARD_PLUGINS_HARNESS_DIR: process.env.PKGSTEWARD_PLUGINS_HARNESS_DIR || layout.pluginsDir,
    },
    stdio: 'inherit',
    shell: false,
  });
  if (res.error) {
    console.error(`[pkgsteward] ${res.error.message}`);
    return 1;
  }
  return res.status ?? 0;
}

function resolveNextBin(layout) {
  for (const baseDir of [layout.webDir, layout.pkgRoot]) {
    try {
      const req = createRequire(join(baseDir, '__pkgsteward_resolve__.cjs'));
      return req.resolve('next/dist/bin/next');
    } catch {
      // Try next parent scope.
    }
  }
  return null;
}

function isLoopbackHttpUrl(rawUrl) {
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    return undefined;
  }
  if (
    url.protocol !== 'http:' ||
    url.username ||
    url.password ||
    !PKGSTEWARD_DEFAULTS.server.loopbackHostnames.includes(url.hostname)
  ) {
    return undefined;
  }
  return url;
}

function openInBrowser(rawUrl, caps) {
  const url = isLoopbackHttpUrl(rawUrl);
  if (!url) return;
  const [opener, args] =
    process.platform === 'win32'
      ? ['explorer.exe', [url.href]]
      : [process.platform === 'darwin' ? 'open' : 'xdg-open', [url.href]];
  if (caps.mode === 'branded') {
    console.log(renderShutdownLine('info', `Opening ${url.href} in your browser (--no-open to skip).`, caps));
  } else {
    console.log(`[pkgsteward] Opening ${url.href} in your browser (pass --no-open or PKGSTEWARD_NO_BROWSER=1 to skip).`);
  }
  const child = spawn(opener, args, { detached: true, stdio: 'ignore', windowsHide: true, shell: false });
  child.once('error', () => {
    console.log(`[pkgsteward] Could not open a browser automatically; open ${url.href} manually.`);
  });
  child.unref();
}

async function resolveCliRuntimeDataDir(layout) {
  try {
    const modPath =
      layout.kind === 'packaged' ? '../plugins/lib/data-dir.mjs' : '../apps/plugins/lib/data-dir.mjs';
    const dataDirMod = await import(new URL(modPath, import.meta.url));
    return dataDirMod.resolveRuntimeDataDir({ harnessDir: layout.pluginsDir }).dataDir;
  } catch {
    return undefined;
  }
}

async function runServices(layout, options, caps, errCaps) {
  const startupTimeoutMs = Number(process.env.PKGSTEWARD_STARTUP_TIMEOUT_MS ?? 120_000);
  if (!Number.isInteger(startupTimeoutMs) || startupTimeoutMs < 1 || startupTimeoutMs > 2_147_483_647) {
    console.error('[pkgsteward] PKGSTEWARD_STARTUP_TIMEOUT_MS must be an integer from 1 to 2147483647.');
    return 1;
  }

  const missing = [];
  if (!existsSync(layout.apiMain)) missing.push(layout.apiMain);
  if (!existsSync(layout.webBuildId)) missing.push(layout.webBuildId);
  if (missing.length > 0) {
    console.error(
      `[pkgsteward] Production build artifacts are missing (${missing.join(', ')}). If running from a source checkout, run "pnpm build" first.`,
    );
    return 1;
  }

  const nextBin = resolveNextBin(layout);
  if (!nextBin) {
    console.error('[pkgsteward] Could not resolve "next/dist/bin/next" in runtime dependencies.');
    return 1;
  }

  const portPlan = await resolveLauncherPorts({
    cliPort: options.port,
    cliApiPort: options.apiPort,
    env: process.env,
  });
  if (!portPlan.ok) {
    console.error(`[pkgsteward] ${portPlan.message}`);
    return 1;
  }

  const mode = options.mode ?? 'production';
  const apiBaseUrl = `http://${FIXED_LOOPBACK_HOST}:${portPlan.apiPort}/${PKGSTEWARD_DEFAULTS.server.apiPrefix}/v${PKGSTEWARD_DEFAULTS.server.apiVersion}`;
  const resolvedWebUrl = `http://${FIXED_LOOPBACK_HOST}:${portPlan.webPort}`;
  const openBrowser = !options.noOpen && process.env.PKGSTEWARD_NO_BROWSER !== '1';
  const version = readRootVersion(layout.pkgRoot);
  const runtimeDataDir = await resolveCliRuntimeDataDir(layout);
  let updateResult = null;
  let updateNoticePrinted = false;
  const updateCheckPromise = runtimeDataDir
    ? checkForUpdates({
        pkgRoot: layout.pkgRoot,
        dataDir: runtimeDataDir,
        env: process.env,
      })
        .then((res) => {
          updateResult = res;
          return res;
        })
        .catch(() => null)
    : Promise.resolve(null);

  if (caps.mode === 'branded') {
    console.log('');
    console.log(
      renderHeroBanner({
        modeBadge: mode === 'development' ? 'DEV' : 'PROD',
        subtitle: 'Local Package & Workspace Steward',
        version,
        meta: `Node ${process.version} · Loopback (${FIXED_LOOPBACK_HOST})`,
        caps,
      }),
    );
    console.log('');
    console.log(renderDivider(caps));
    console.log('');
    console.log(renderRailStart('Starting PkgSteward services', caps));
  }

  if (portPlan.webShifted) {
    const msg = `Default UI port ${portPlan.webRequestedPort} in use — using ${resolvedWebUrl}`;
    console.log(caps.mode === 'branded' ? renderRailStep('warn', msg, '', caps) : `[pkgsteward] ${msg}`);
  }
  if (portPlan.apiShifted) {
    const msg = `Default API port ${portPlan.apiRequestedPort} in use — using http://${FIXED_LOOPBACK_HOST}:${portPlan.apiPort}`;
    console.log(caps.mode === 'branded' ? renderRailStep('warn', msg, '', caps) : `[pkgsteward] ${msg}`);
  }

  const verboseLogs = process.env.PKGSTEWARD_VERBOSE === '1';
  const streamRuntimeLogs = mode === 'development' || verboseLogs;
  const compactBoot = caps.mode === 'branded' && !verboseLogs;
  const spinner = compactBoot && process.stdout.isTTY ? createSpinner(process.stdout, caps) : null;
  const bootBuffers = new Map();
  const streamSeparator = caps.mode === 'branded' ? '  ' : ' ';
  const baseEnv = { ...process.env, PKGSTEWARD_ROOT_MANAGED: '1' };
  if (process.stdout.isTTY && baseEnv.FORCE_COLOR === undefined && baseEnv.NO_COLOR === undefined) {
    baseEnv.FORCE_COLOR = '1';
  }

  const steps = [
    {
      id: 'api',
      label: 'Backend service',
      cmd: process.execPath,
      args: [layout.apiMain],
      cwd: layout.apiDir,
      readyPattern: /Application is running on:/,
      env: {
        ...baseEnv,
        HOST: FIXED_LOOPBACK_HOST,
        PORT: String(portPlan.apiPort),
        FRONTEND_PORT: String(portPlan.webPort),
        LIST_ORIGIN_CORS: portPlan.allowedOrigins,
        GLOBAL_PREFIX: PKGSTEWARD_DEFAULTS.server.apiPrefix,
        VERSION: PKGSTEWARD_DEFAULTS.server.apiVersion,
        MODE: mode,
        NODE_ENV: mode,
      },
    },
    {
      id: 'web',
      label: 'Web interface',
      cmd: process.execPath,
      args: [nextBin, 'start', '-p', String(portPlan.webPort), '-H', FIXED_LOOPBACK_HOST],
      cwd: layout.webDir,
      readyPattern: /\bReady in\b/,
      env: {
        ...baseEnv,
        HOST: FIXED_LOOPBACK_HOST,
        PORT: String(portPlan.webPort),
        API_BASE_URL: apiBaseUrl,
        NODE_ENV: 'production',
      },
    },
  ];

  return new Promise((resolveExit) => {
    const bootStart = performance.now();
    const startTimes = new Map();
    const running = new Set();
    const started = new Set();
    const ready = new Set();
    let exitCode;
    let stoppedByUser = false;
    let stoppingPrinted = false;
    let browserOpened = false;
    let dashboardPrinted = false;
    let streamingLive = verboseLogs || (mode === 'development' && !compactBoot);
    let webUrl;
    let apiUrl;

    const signalHandlers = new Map();
    const cleanupSignals = () => {
      for (const [sig, fn] of signalHandlers) process.off(sig, fn);
      signalHandlers.clear();
    };

    const stopAll = () => {
      for (const child of running) stopProcessTree(child);
    };

    const flushBootBuffer = (appId) => {
      const buf = bootBuffers.get(appId);
      if (!buf) return;
      const unprinted = buf.getEntries().filter((e) => !e.printed);
      if (unprinted.length === 0) return;
      const prefix = formatServicePrefix(appId, caps);
      if (caps.mode === 'branded') console.log(renderRailGap(caps));
      for (const entry of unprinted) {
        const target = entry.stream === 'stderr' ? process.stderr : process.stdout;
        target.write(`${prefix}${streamSeparator}${entry.line}\n`);
      }
      buf.clear();
    };

    const startStep = (index) => {
      const spec = steps[index];
      if (!spec || stoppedByUser || exitCode !== undefined || started.has(spec.id)) return;
      started.add(spec.id);
      startTimes.set(spec.id, performance.now());
      if (compactBoot || !streamRuntimeLogs) bootBuffers.set(spec.id, createLogRingBuffer());

      if (compactBoot && spinner) {
        spinner.start(`Starting ${spec.label}...`);
      } else if (caps.mode === 'branded') {
        console.log(renderRailStep('info', `Starting ${spec.label}...`, '', caps));
      } else {
        console.log(`[pkgsteward] Starting ${spec.label}...`);
      }

      const child = spawn(spec.cmd, spec.args, {
        cwd: spec.cwd,
        env: spec.env,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
        shell: false,
      });
      running.add(child);

      const readyTimer = setTimeout(() => {
        if (stoppedByUser || exitCode !== undefined) return;
        exitCode = 1;
        spinner?.stop();
        if (caps.mode === 'branded' && !streamingLive) {
          flushBootBuffer(spec.id);
        }
        console.error(`[pkgsteward] ${spec.label} did not become ready within ${startupTimeoutMs} ms.`);
        stopAll();
      }, startupTimeoutMs);

      const prefix = formatServicePrefix(spec.id, caps);
      const watchLine = (line) => {
        if (stoppedByUser || exitCode !== undefined || child.exitCode !== null || child.signalCode !== null) return;
        const text = stripVTControlCharacters(line);
        if (spec.id === 'api' && !apiUrl) {
          apiUrl = text.match(/Application is running on:\s+(\S+)/)?.[1];
        }
        if (spec.id === 'web' && !ready.has('web')) {
          webUrl ??= text.match(/\bLocal:\s+(\S+)/)?.[1];
        }
        if (!ready.has(spec.id) && spec.readyPattern.test(text)) {
          clearTimeout(readyTimer);
          ready.add(spec.id);
          spinner?.stop();
          if (caps.mode === 'branded') {
            const elapsed = formatDuration(performance.now() - (startTimes.get(spec.id) ?? bootStart));
            console.log(renderRailStep('success', `${spec.label} ready`, elapsed, caps));
          }
          if (index + 1 < steps.length) startStep(index + 1);

          if (ready.size === steps.length) {
            const displayWeb = webUrl ?? resolvedWebUrl;
            const displayApi = apiUrl ?? apiBaseUrl;
            if (!dashboardPrinted) {
              if (caps.mode === 'branded') {
                dashboardPrinted = true;
                const webValid = isLoopbackHttpUrl(displayWeb);
                const apiValid = isLoopbackHttpUrl(displayApi);
                console.log(renderRailGap(caps));
                console.log(
                  renderCard({
                    title: 'PkgSteward Live',
                    rightText: `ready in ${formatDuration(performance.now() - bootStart)}`,
                    tone: 'success',
                    prefixFirst: caps.unicode ? '  ╰─ ' : '  +- ',
                    prefixRest: '     ',
                    rows: [
                      `${formatCardTag('WEB', 'web', caps)} ${webValid ? hyperlink(webValid.href, displayWeb, caps) : displayWeb}`,
                      `${formatCardTag('API', 'api', caps)} ${apiValid ? hyperlink(apiValid.href, displayApi, caps) : displayApi}`,
                    ],
                    footer: openBrowser
                      ? 'Ctrl+Click URL to open · Browser auto-open enabled · Ctrl+C to stop'
                      : 'Ctrl+Click URL to open · Press Ctrl+C to stop cleanly',
                    caps,
                  }),
                );
                console.log('');
              } else {
                dashboardPrinted = true;
                console.log(`[pkgsteward] Ready: ${displayWeb}`);
              }
              bootBuffers.clear();
              if (!streamRuntimeLogs) {
                for (const stepSpec of steps) {
                  bootBuffers.set(stepSpec.id, createLogRingBuffer());
                }
              }
              streamingLive = streamRuntimeLogs;
            }

            if (openBrowser && !browserOpened) {
              browserOpened = true;
              openInBrowser(displayWeb, caps);
            }

            const maybePrintUpdateNotice = (res) => {
              if (updateNoticePrinted || stoppedByUser || !res?.updateAvailable) return;
              const line = formatStartupUpdateNotice(res, caps);
              if (line) {
                updateNoticePrinted = true;
                console.log(line);
              }
            };
            if (updateResult) {
              maybePrintUpdateNotice(updateResult);
            } else {
              void updateCheckPromise.then((res) => {
                if (dashboardPrinted) maybePrintUpdateNotice(res);
              });
            }
          }
        }
      };

      const handleOut = (rawLine, streamName) => {
        const sanitized = sanitizeChildOutputLine(rawLine);
        if (rawLine.length > 0 && sanitized.length === 0) return;
        const target = streamName === 'stderr' ? process.stderr : process.stdout;
        if (streamingLive) {
          target.write(`${prefix}${streamSeparator}${sanitized}\n`);
          if (streamName === 'stdout') watchLine(sanitized);
          return;
        }
        const entry = bootBuffers.get(spec.id)?.push(streamName, sanitized);
        const plain = stripVTControlCharacters(sanitized);
        if (streamName === 'stderr' || (!dashboardPrinted && isBootDiagnosticLine(plain))) {
          if (entry) entry.printed = true;
          if (spinner) spinner.pause();
          target.write(`${prefix}${streamSeparator}${sanitized}\n`);
          if (spinner && !stoppedByUser) spinner.resume();
        }
        if (streamName === 'stdout') watchLine(sanitized);
      };

      const outRl = createInterface({ input: child.stdout, crlfDelay: Infinity }).on('line', (l) => handleOut(l, 'stdout'));
      const errRl = createInterface({ input: child.stderr, crlfDelay: Infinity }).on('line', (l) => handleOut(l, 'stderr'));

      let settled = false;
      const finish = (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(readyTimer);
        outRl.close();
        errRl.close();
        running.delete(child);
        if (exitCode === undefined) {
          exitCode = stoppedByUser ? 0 : (code || 1);
          spinner?.stop();
          if (!stoppedByUser && !streamingLive) {
            if (caps.mode === 'branded' && !dashboardPrinted) {
              const elapsed = formatDuration(performance.now() - (startTimes.get(spec.id) ?? bootStart));
              console.log(renderRailStep('error', spec.label, elapsed, caps));
            }
            flushBootBuffer(spec.id);
            if (caps.mode === 'branded' && errCaps.mode === 'branded') {
              console.error(renderErrorLine(spec.id, `stopped unexpectedly (exit code ${code})`, errCaps));
            }
          }
          if (!stoppedByUser) {
            console.error(`[pkgsteward] ${spec.label} stopped (exit code ${code}).`);
          }
          stopAll();
        }
        if (running.size === 0) {
          spinner?.stop();
          cleanupSignals();
          if (caps.mode === 'branded' && stoppedByUser && exitCode === 0) {
            console.log(renderShutdownLine('success', 'All services stopped cleanly — local ports released.', caps));
          }
          resolveExit(exitCode);
        }
      };

      child.once('error', (error) => {
        console.error(`[pkgsteward] ${spec.label}: ${error.message}`);
        if (child.pid === undefined) finish(1);
      });
      child.once('exit', () => {
        clearTimeout(readyTimer);
        browserOpened = true;
      });
      child.once('close', (code) => finish(code));
    };

    for (const signal of ['SIGINT', 'SIGTERM', 'SIGBREAK', 'SIGHUP']) {
      const handler = () => {
        stoppedByUser = true;
        spinner?.stop();
        if (caps.mode === 'branded' && !stoppingPrinted) {
          stoppingPrinted = true;
          console.log('');
          console.log(renderShutdownLine('info', 'Stopping PkgSteward services...', caps));
        }
        stopAll();
      };
      signalHandlers.set(signal, handler);
      process.on(signal, handler);
    }

    startStep(0);
  });
}

export async function main(argv = process.argv.slice(2), pkgRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')) {
  const notice = checkNodeRuntimeNotice();
  if (notice && !argv.includes('--json')) {
    console.warn(`[PkgSteward] ${notice}`);
  }

  const parsed = parsePkgStewardCliArgs(argv);
  if (!parsed.ok) {
    console.error(`[pkgsteward] ${parsed.message}`);
    return 1;
  }

  const version = readRootVersion(pkgRoot);
  if (parsed.command === 'version') {
    console.log(version);
    return 0;
  }

  const caps = detectTerminalCapabilities();
  const errCaps = detectTerminalCapabilities({ stream: process.stderr });

  if (parsed.command === 'help') {
    printHelp(version, caps);
    return 0;
  }

  const layout = resolvePkgStewardLayout(pkgRoot);

  if (parsed.command === 'plugin') {
    return runPluginCommand(layout, parsed.rest);
  }

  if (parsed.command === 'setup') {
    return runSetupCommand(layout, parsed.rest, caps);
  }

  return runServices(layout, parsed, caps, errCaps);
}

function normalizeEntryPath(p) {
  try {
    return realpathSync(p);
  } catch {
    return resolve(p);
  }
}

const isMainModule = (() => {
  if (!process.argv[1]) return false;
  const actual = normalizeEntryPath(process.argv[1]);
  const self = normalizeEntryPath(fileURLToPath(import.meta.url));
  return process.platform === 'win32' ? actual.toLowerCase() === self.toLowerCase() : actual === self;
})();

if (isMainModule) {
  const code = await main(process.argv.slice(2));
  process.exit(code);
}
