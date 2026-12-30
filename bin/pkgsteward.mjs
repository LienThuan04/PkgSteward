#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, realpathSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, join, resolve } from 'node:path';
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
} from '../scripts/runtime/port-resolver.mjs';
import { PKGSTEWARD_DEFAULTS } from '../scripts/runtime/defaults-loader.mjs';
import {
  runCompletionCommand,
  runConfigCommand,
  runDiskCommand,
  runDoctorCommand,
  runInspectCommand,
  runScanCommand,
  runUpdateCommand,
  suggestClosestToken,
  TOP_LEVEL_COMMANDS,
} from '../scripts/cli/cli-commands.mjs';
import { runCleanCommand } from '../scripts/cli/cli-clean.mjs';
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
} from '../scripts/cli/console-ui.mjs';
import { stopProcessTree } from '../scripts/runtime/package-manager.mjs';
import {
  detectInstallMode,
  executeSelfUpdateAndRespawn,
  readAndConsumeRestartRequest,
} from '../scripts/runtime/self-update.mjs';
import { checkForUpdates, formatStartupUpdateNotice } from '../scripts/runtime/update-check.mjs';

export const CLI_NAME_DEFAULT = PKGSTEWARD_DEFAULTS.runtime.packageName;
export const CLI_ALIAS = PKGSTEWARD_DEFAULTS.runtime.cliAlias;
const HOMEPAGE_URL = PKGSTEWARD_DEFAULTS.endpoints.homepageUrl;
const SUPPORTED_NODE_MINIMUM = PKGSTEWARD_DEFAULTS.runtime.supportedNodeMinimum;
const FLOOR_PARTS = SUPPORTED_NODE_MINIMUM.split('.').map(Number);
const START_FLAGS = Object.freeze([
  '--port',
  '--no-open',
  '--mode',
  '--plain',
  '--version',
  '--help',
]);

/**
 * Resolves the user-facing CLI command name (`pstw` or `pkgsteward`) from invocation path or env.
 */
export function resolveCliInvocationName(argv1 = process.argv[1], env = process.env) {
  const override = String(env?.PKGSTEWARD_CLI_NAME ?? '').trim().toLowerCase();
  if (override === CLI_ALIAS || override === CLI_NAME_DEFAULT) {
    return override;
  }
  const base = basename(String(argv1 ?? '').replaceAll('\\', '/')).toLowerCase();
  const stem = base.replace(/\.(?:mjs|cjs|js|cmd|bat|ps1|exe)$/i, '');
  return stem === CLI_ALIAS ? CLI_ALIAS : CLI_NAME_DEFAULT;
}

/**
 * Suggests the closest valid command or flag when a user makes a minor typo.
 */
export function suggestClosestCommand(input, candidates = TOP_LEVEL_COMMANDS) {
  return suggestClosestToken(input, candidates);
}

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
      setupWizard: join(root, 'scripts', 'cli', 'setup-wizard.mjs'),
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
    setupWizard: join(root, 'scripts', 'cli', 'setup-wizard.mjs'),
  };
}

const DIRECT_SUBCOMMANDS = Object.freeze({
  plugin: 'plugin',
  setup: 'setup',
  doctor: 'doctor',
  inspect: 'inspect',
  info: 'inspect',
  scan: 'scan',
  disk: 'disk',
  clean: 'clean',
  config: 'config',
  update: 'update',
  completion: 'completion',
});

/**
 * Parses `pkgsteward` / `pstw` CLI subcommands and flags cleanly before booting services.
 */
export function parsePkgStewardCliArgs(argv = []) {
  const args = Array.isArray(argv) ? [...argv] : [];
  if (args[0] === '--') args.shift();

  const head = args[0];
  if (head && head in DIRECT_SUBCOMMANDS) {
    return { ok: true, command: DIRECT_SUBCOMMANDS[head], rest: args.slice(1) };
  }

  if (head === 'help') {
    const sub = args[1];
    if (sub && sub in DIRECT_SUBCOMMANDS) {
      return { ok: true, command: DIRECT_SUBCOMMANDS[sub], rest: ['--help'] };
    }
    return { ok: true, command: 'help' };
  }

  if (args.length === 0) {
    return { ok: true, command: 'start', port: undefined, apiPort: undefined, mode: undefined, noOpen: false };
  }

  if (args.includes('--help') || args.includes('-h')) {
    return { ok: true, command: 'help' };
  }

  if (args.includes('--version') || args.includes('-v')) {
    return args.includes('--json') ? { ok: true, command: 'version', json: true } : { ok: true, command: 'version' };
  }

  const tail = head === 'start' ? args.slice(1) : args;
  let noOpen = false;
  let plain = false;
  const launcherArgs = [];
  for (const token of tail) {
    if (token === '--no-open') {
      noOpen = true;
      continue;
    }
    if (token === '--plain') {
      plain = true;
      continue;
    }
    launcherArgs.push(token);
  }

  const firstLaunchToken = launcherArgs[0];
  if (firstLaunchToken && !firstLaunchToken.startsWith('-')) {
    const suggestion = suggestClosestCommand(firstLaunchToken, TOP_LEVEL_COMMANDS);
    const hint = suggestion ? ` Did you mean "${suggestion}"?` : '';
    return {
      ok: false,
      exitCode: 2,
      message: `Unknown command ${JSON.stringify(firstLaunchToken)}.${hint} Run "--help" to list commands.`,
    };
  }

  const parsed = parseLauncherCliArgs(launcherArgs);
  if (!parsed.ok) {
    let message = parsed.message;
    if (firstLaunchToken && firstLaunchToken.startsWith('-')) {
      const flagBase = firstLaunchToken.split('=')[0];
      const suggestion = suggestClosestCommand(flagBase, START_FLAGS);
      if (suggestion && !message.includes('Did you mean')) {
        message = `${message} Did you mean "${suggestion}"?`;
      }
    }
    return { ...parsed, message, exitCode: 2 };
  }
  return {
    ok: true,
    command: 'start',
    port: parsed.port,
    apiPort: parsed.apiPort,
    mode: parsed.mode,
    noOpen,
    ...(plain ? { plain: true } : {}),
  };
}

/**
 * Returns plain-text CLI usage and flag reference.
 */
export function buildCliHelpText(version, cliName = CLI_NAME_DEFAULT) {
  return `PkgSteward v${version} — Local Node.js project, package, and workspace manager

Usage:
  npx pkgsteward [command] [options]
  ${cliName} [command] [options]

Global install exposes both "${CLI_NAME_DEFAULT}" and "${CLI_ALIAS}" directly:
  npm install -g ${CLI_NAME_DEFAULT}

Workspace commands:
  start                 Start local workspace and open browser (default)
  setup                 Interactive first-run setup for data dir, plugins & updates
  config [show|path]    Inspect effective config precedence and data folder path
  update [--check]      Check npm registry & GitHub Releases for newer versions

Instant terminal commands (no web server boot):
  doctor                Check Node.js, package managers, data dir, plugins & ports
  inspect [path]        Inspect package.json, lockfiles, Node compat & size (alias: info)
  scan [path]           Discover Node.js projects cleanly across a workspace
  disk [path]           Measure node_modules & cache bytes (strictly read-only)
  clean [path]          Preview and safely prune node_modules & framework caches

Extensions & shell tools:
  plugin <command>      Manage bundled or custom plugins (catalog, list, install, doctor)
  completion <shell>    Print tab-completion script (powershell, pwsh, bash, zsh)
  help [command]        Show general or command-specific usage help

Examples:
  ${cliName} doctor
  ${cliName} inspect .
  ${cliName} scan . --depth 3
  ${cliName} disk . --top 10
  ${cliName} clean . --older-than 90d --dry-run
  ${cliName} --port 3000 --no-open

Options:
  -p, --port <n>        Local workspace port (${MIN_PORT}-${MAX_PORT}, default: ${DEFAULT_WEB_PORT})
  --no-open             Start workspace without opening a browser tab
  --mode <mode>         Runtime mode: "production" (default) or "development"
  --plain               Force plain ASCII/text output without ANSI animations
  --json                Emit machine-readable JSON (where supported)
  -v, --version         Print installed PkgSteward version and exit
  -h, --help            Show this help message and exit

Environment variables:
  PORT                         Web UI port override (${MIN_PORT}-${MAX_PORT})
  SCAN_ROOT_PATHS              Comma-separated scan roots or "*" (default)
  PKGSTEWARD_DATA_DIR          Runtime data folder for settings, cache, logs, and plugins
  PKGSTEWARD_NO_BROWSER=1      Skip automatic browser launch
  PKGSTEWARD_NO_UPDATE_CHECK=1 Disable automatic startup & workspace update checks
  PKGSTEWARD_CONSOLE_UI        "branded" or "plain"
  PKGSTEWARD_VERBOSE=1         Stream full raw startup and runtime logs

Exit codes:
  0  Success
  1  Check failed or runtime error
  2  Invalid CLI command or flag syntax

Website & docs:
  ${HOMEPAGE_URL}
`;
}

function printHelp(version, caps, cliName = CLI_NAME_DEFAULT) {
  if (caps.mode !== 'branded') {
    console.log(buildCliHelpText(version, cliName));
    return;
  }

  console.log('');
  console.log(
    renderHeroBanner({
      modeBadge: 'CLI',
      subtitle: 'Local Package & Workspace Steward CLI',
      version,
      meta: `Commands: ${CLI_NAME_DEFAULT}, ${CLI_ALIAS} · Node ${process.version} · ${FIXED_LOOPBACK_HOST}`,
      caps,
    }),
  );
  console.log('');
  console.log(renderDivider(caps));
  console.log('');
  console.log(
    renderCard({
      title: `PkgSteward CLI (${cliName})`,
      rightText: `v${version}`,
      tone: 'success',
      prefixFirst: '  ',
      prefixRest: '  ',
      rows: [
        formatCommandHint(`${cliName}`, 'Launch local server & open Web UI', 23, caps),
        formatCommandHint(`${cliName} --port 3000`, 'Start on explicit loopback port 3000', 23, caps),
        formatCommandHint(`${cliName} --no-open`, 'Start without launching a browser tab', 23, caps),
        formatCommandHint(`${cliName} doctor`, 'Check Node, PMs, data, plugins & ports', 23, caps),
        formatCommandHint(`${cliName} inspect [path]`, 'Project metadata, lockfile & footprint', 23, caps),
        formatCommandHint(`${cliName} scan [path]`, 'Discover Node.js projects cleanly', 23, caps),
        formatCommandHint(`${cliName} disk [path]`, 'Measure node_modules & caches (read-only)', 23, caps),
        formatCommandHint(`${cliName} clean [path]`, 'Prune node_modules & caches safely (TUI)', 23, caps),
        formatCommandHint(`${cliName} config [show|path]`, 'Show effective config & data directory', 23, caps),
        formatCommandHint(`${cliName} update`, 'Check npm & GitHub Releases for updates', 23, caps),
        formatCommandHint(`${cliName} setup`, 'Interactive first-run setup wizard', 23, caps),
        formatCommandHint(`${cliName} plugin <cmd>`, 'Manage catalog & custom plugins', 23, caps),
        formatCommandHint(`${cliName} completion <sh>`, 'Print PowerShell / Bash / Zsh completion', 23, caps),
        '',
        `${formatCardTag('DOCS', 'docs', caps)} ${hyperlink(HOMEPAGE_URL, HOMEPAGE_URL, caps)}`,
      ],
      footer: `Install "npm i -g pkgsteward" -> use "${CLI_ALIAS}" · "<cmd> --help"`,
      caps,
    }),
  );
  console.log('');
}

async function runSetupCommand(layout, restArgs, caps, cliName = CLI_NAME_DEFAULT, envOverrides = {}) {
  if (existsSync(layout.setupWizard)) {
    const res = spawnSync(process.execPath, [layout.setupWizard, ...restArgs], {
      env: { ...process.env, PKGSTEWARD_PKG_ROOT: layout.pkgRoot, PKGSTEWARD_CLI_NAME: cliName, ...envOverrides },
      stdio: 'inherit',
      shell: false,
    });
    if (res.error) {
      console.error(`[${cliName}] ${res.error.message}`);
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
    else if (arg === '--plain') continue;
    else if (arg === '--yes' || arg === '-y') yes = true;
    else if (arg === '--restore-all') restoreAll = true;
    else if (arg === '--data-dir') {
      const next = restArgs[++i];
      if (!next || next.startsWith('-')) {
        console.error(`[${cliName}] --data-dir requires a directory path.`);
        return 1;
      }
      dataDirArg = next;
    } else if (arg.startsWith('--data-dir=')) {
      const rawVal = arg.slice('--data-dir='.length);
      if (!rawVal.trim()) {
        console.error(`[${cliName}] --data-dir requires a directory path.`);
        return 1;
      }
      dataDirArg = rawVal;
    } else if (arg === '--help' || arg === '-h') {
      console.log(`Usage: ${cliName} setup [--yes] [--data-dir <dir>] [--restore-all] [--json]`);
      return 0;
    } else {
      console.error(`[${cliName}] Unknown option for setup: ${JSON.stringify(arg)}.`);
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
      console.error(`[${cliName}] ${errText}`);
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
          formatCommandHint(cliName, 'Start PkgSteward on 127.0.0.1', 20, caps),
        ],
        caps,
      }),
    );
    console.log('');
  } else {
    console.log(`[${cliName}] Runtime data directory ready: ${payload.dataDir}`);
    if (pluginsResult?.installed?.length) {
      console.log(`[${cliName}] Installed default plugins: ${pluginsResult.installed.join(', ')}`);
    }
    console.log(`[${cliName}] Run "${cliName}" to start.`);
  }
  return 0;
}

function runPluginCommand(layout, restArgs, cliName = CLI_NAME_DEFAULT, envOverrides = {}) {
  if (!existsSync(layout.pluginsCli)) {
    console.error(`[${cliName}] Plugin CLI runtime files were not found in this installation.`);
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
      PKGSTEWARD_CLI_NAME: cliName,
      ...envOverrides,
    },
    stdio: 'inherit',
    shell: false,
  });
  if (res.error) {
    console.error(`[${cliName}] ${res.error.message}`);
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
  if (!hasGraphicalSession()) {
    if (caps.mode === 'branded') {
      console.log(renderShutdownLine('info', `Headless Linux session detected — open ${url.href} in your browser.`, caps));
    } else {
      console.log(`[pkgsteward] Headless Linux session detected — open ${url.href} in your browser.`);
    }
    return;
  }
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

async function runServices(
  layout,
  options,
  caps,
  errCaps,
  cliName = resolveCliInvocationName(process.argv[1], process.env),
) {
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

  const verboseLogs = process.env.PKGSTEWARD_VERBOSE === '1';
  const mode = options.mode ?? 'production';
  const exposeInternalServices = mode === 'development' || verboseLogs;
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
    console.log(renderRailStart(exposeInternalServices ? 'Starting PkgSteward services' : 'Starting PkgSteward', caps));
  }

  if (portPlan.webShifted) {
    const msg = exposeInternalServices
      ? `Default UI port ${portPlan.webRequestedPort} in use — using ${resolvedWebUrl}`
      : `Default port ${portPlan.webRequestedPort} in use — using ${resolvedWebUrl}`;
    console.log(caps.mode === 'branded' ? renderRailStep('warn', msg, '', caps) : `[pkgsteward] ${msg}`);
  }
  if (portPlan.apiShifted && exposeInternalServices) {
    const msg = `Default API port ${portPlan.apiRequestedPort} in use — using http://${FIXED_LOOPBACK_HOST}:${portPlan.apiPort}`;
    console.log(caps.mode === 'branded' ? renderRailStep('warn', msg, '', caps) : `[pkgsteward] ${msg}`);
  }

  const streamRuntimeLogs = exposeInternalServices;
  const compactBoot = caps.mode === 'branded' && !verboseLogs;
  const spinner = compactBoot && process.stdout.isTTY ? createSpinner(process.stdout, caps) : null;
  const bootBuffers = new Map();
  const streamSeparator = caps.mode === 'branded' ? '  ' : ' ';
  const baseEnv = { ...process.env, PKGSTEWARD_ROOT_MANAGED: '1' };
  if (process.stdout.isTTY && baseEnv.FORCE_COLOR === undefined && baseEnv.NO_COLOR === undefined) {
    baseEnv.FORCE_COLOR = '1';
  }

  const updateEnvKeys = PKGSTEWARD_DEFAULTS.updateCheck.envKeys;
  const restartExitCode = PKGSTEWARD_DEFAULTS.updateCheck.restartExitCode;
  const installMode = detectInstallMode(layout);
  const launcherToken = randomUUID();
  const controlFile = runtimeDataDir
    ? join(
        runtimeDataDir,
        'cache',
        `${PKGSTEWARD_DEFAULTS.updateCheck.controlFilePrefix}-${process.pid}-${randomUUID()}.json`,
      )
    : null;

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
        [updateEnvKeys.installMode]: installMode,
        ...(controlFile
          ? {
              [updateEnvKeys.launcherManaged]: '1',
              [updateEnvKeys.controlFile]: controlFile,
              [updateEnvKeys.controlToken]: launcherToken,
              [updateEnvKeys.launcherWebPort]: String(portPlan.webPort),
              [updateEnvKeys.launcherApiPort]: String(portPlan.apiPort),
            }
          : {}),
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

  const bootOutcome = await new Promise((resolveBoot) => {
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
    let pendingRestartRequest = null;
    let streamingLive = verboseLogs || (mode === 'development' && !compactBoot);
    let webUrl;
    let apiUrl;

    const signalHandlers = new Map();
    const cleanupSignals = () => {
      for (const [sig, fn] of signalHandlers) process.off(sig, fn);
      signalHandlers.clear();
    };
    const cleanupControlFile = () => {
      if (!controlFile) return;
      try {
        rmSync(controlFile, { force: true });
      } catch {
        // Best-effort cleanup of single-use restart request file.
      }
    };

    const stopAll = () => {
      for (const child of running) stopProcessTree(child);
    };

    const flushBootBuffer = (appId) => {
      const buf = bootBuffers.get(appId);
      if (!buf) return;
      const unprinted = buf.getEntries().filter((e) => !e.printed);
      if (unprinted.length === 0) return;
      const prefix = exposeInternalServices ? formatServicePrefix(appId, caps) : `[${cliName}]`;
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

      const startMessage = exposeInternalServices ? `Starting ${spec.label}...` : 'Starting PkgSteward...';
      if (exposeInternalServices || index === 0) {
        if (compactBoot && spinner) {
          spinner.start(startMessage);
        } else if (caps.mode === 'branded') {
          console.log(renderRailStep('info', startMessage, '', caps));
        } else {
          console.log(`[pkgsteward] ${startMessage}`);
        }
      } else if (compactBoot && spinner) {
        spinner.start(startMessage);
      }

      const child = spawn(spec.cmd, spec.args, {
        cwd: spec.cwd,
        env: spec.env,
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: process.platform !== 'win32',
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
        console.error(
          exposeInternalServices
            ? `[pkgsteward] ${spec.label} did not become ready within ${startupTimeoutMs} ms.`
            : `[pkgsteward] PkgSteward did not become ready within ${startupTimeoutMs} ms. Run with PKGSTEWARD_VERBOSE=1 for diagnostics.`,
        );
        stopAll();
      }, startupTimeoutMs);

      const prefix = exposeInternalServices ? formatServicePrefix(spec.id, caps) : `[${cliName}]`;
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
          if (caps.mode === 'branded' && exposeInternalServices) {
            const elapsed = formatDuration(performance.now() - (startTimes.get(spec.id) ?? bootStart));
            console.log(renderRailStep('success', `${spec.label} ready`, elapsed, caps));
          }
          if (index + 1 < steps.length) startStep(index + 1);

          if (ready.size === steps.length) {
            const totalElapsed = formatDuration(performance.now() - bootStart);
            const displayWeb = webUrl ?? resolvedWebUrl;
            const displayApi = apiUrl ?? apiBaseUrl;
            if (!dashboardPrinted) {
              if (caps.mode === 'branded') {
                dashboardPrinted = true;
                if (!exposeInternalServices) {
                  console.log(renderRailStep('success', 'Workspace ready', totalElapsed, caps));
                }
                const webValid = isLoopbackHttpUrl(displayWeb);
                const apiValid = isLoopbackHttpUrl(displayApi);
                const rows = exposeInternalServices
                  ? [
                      `${formatCardTag('WEB', 'web', caps)} ${webValid ? hyperlink(webValid.href, displayWeb, caps) : displayWeb}`,
                      `${formatCardTag('API', 'api', caps)} ${apiValid ? hyperlink(apiValid.href, displayApi, caps) : displayApi}`,
                    ]
                  : [
                      `${formatCardTag('APP', 'web', caps)} ${webValid ? hyperlink(webValid.href, displayWeb, caps) : displayWeb}`,
                    ];
                console.log(renderRailGap(caps));
                console.log(
                  renderCard({
                    title: 'PkgSteward Live',
                    rightText: `ready in ${totalElapsed}`,
                    tone: 'success',
                    prefixFirst: caps.unicode ? '  ╰─ ' : '  +- ',
                    prefixRest: '     ',
                    rows,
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
        if (
          spec.id === 'api' &&
          !stoppedByUser &&
          exitCode === undefined &&
          code === restartExitCode &&
          controlFile
        ) {
          const consumed = readAndConsumeRestartRequest({
            controlFilePath: controlFile,
            expectedToken: launcherToken,
          });
          if (consumed.ok) {
            pendingRestartRequest = consumed.request;
            stoppedByUser = true;
            exitCode = 0;
            spinner?.stop();
            if (caps.mode === 'branded') {
              console.log('');
              console.log(
                renderShutdownLine(
                  'info',
                  exposeInternalServices
                    ? `Stopping PkgSteward services to apply v${consumed.request.targetVersion}...`
                    : `Stopping PkgSteward to apply v${consumed.request.targetVersion}...`,
                  caps,
                ),
              );
            } else {
              console.log(
                exposeInternalServices
                  ? `[pkgsteward] Stopping services to apply update v${consumed.request.targetVersion}...`
                  : `[pkgsteward] Stopping PkgSteward to apply update v${consumed.request.targetVersion}...`,
              );
            }
            stopAll();
          }
        }
        if (exitCode === undefined) {
          exitCode = stoppedByUser ? 0 : (code || 1);
          spinner?.stop();
          if (!stoppedByUser && !streamingLive) {
            if (caps.mode === 'branded' && !dashboardPrinted) {
              const elapsed = formatDuration(performance.now() - (startTimes.get(spec.id) ?? bootStart));
              console.log(
                renderRailStep('error', exposeInternalServices ? spec.label : 'PkgSteward startup failed', elapsed, caps),
              );
            }
            flushBootBuffer(spec.id);
            if (caps.mode === 'branded' && errCaps.mode === 'branded') {
              console.error(
                renderErrorLine(
                  exposeInternalServices ? spec.id : cliName,
                  `stopped unexpectedly (exit code ${code})`,
                  errCaps,
                ),
              );
            }
          }
          if (!stoppedByUser) {
            console.error(
              exposeInternalServices
                ? `[pkgsteward] ${spec.label} stopped (exit code ${code}).`
                : `[pkgsteward] PkgSteward stopped unexpectedly (exit code ${code}). Run with PKGSTEWARD_VERBOSE=1 for details.`,
            );
          }
          stopAll();
        }
        if (running.size === 0) {
          spinner?.stop();
          cleanupSignals();
          cleanupControlFile();
          if (caps.mode === 'branded' && stoppedByUser && exitCode === 0 && !pendingRestartRequest) {
            console.log(
              renderShutdownLine(
                'success',
                exposeInternalServices ? 'All services stopped cleanly — local ports released.' : 'PkgSteward stopped cleanly.',
                caps,
              ),
            );
          }
          resolveBoot({ exitCode, restartRequest: pendingRestartRequest });
        }
      };

      child.once('error', (error) => {
        console.error(
          exposeInternalServices ? `[pkgsteward] ${spec.label}: ${error.message}` : `[pkgsteward] ${error.message}`,
        );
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
        pendingRestartRequest = null;
        exitCode = 0;
        spinner?.stop();
        if (caps.mode === 'branded' && !stoppingPrinted) {
          stoppingPrinted = true;
          console.log('');
          console.log(
            renderShutdownLine(
              'info',
              exposeInternalServices ? 'Stopping PkgSteward services...' : 'Stopping PkgSteward...',
              caps,
            ),
          );
        }
        stopAll();
      };
      signalHandlers.set(signal, handler);
      process.on(signal, handler);
    }

    startStep(0);
  });

  if (bootOutcome?.restartRequest) {
    return executeSelfUpdateAndRespawn({
      request: bootOutcome.restartRequest,
      layout,
      caps,
      cliName,
    });
  }
  return bootOutcome?.exitCode ?? 1;
}

export async function main(argv = process.argv.slice(2), pkgRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')) {
  const cliName = resolveCliInvocationName(process.argv[1], process.env);
  const notice = checkNodeRuntimeNotice();
  if (notice && !argv.includes('--json')) {
    console.warn(`[PkgSteward] ${notice}`);
  }

  const parsed = parsePkgStewardCliArgs(argv);
  if (!parsed.ok) {
    console.error(`[${cliName}] ${parsed.message}`);
    return parsed.exitCode ?? 2;
  }

  const version = readRootVersion(pkgRoot);
  if (parsed.command === 'version') {
    if (parsed.json) {
      console.log(
        JSON.stringify(
          {
            name: CLI_NAME_DEFAULT,
            alias: CLI_ALIAS,
            version,
            node: process.versions.node,
            platform: process.platform,
          },
          null,
          2,
        ),
      );
    } else {
      console.log(version);
    }
    return 0;
  }

  const forcePlain = Boolean(parsed.plain || argv.includes('--plain'));
  const capsEnv = forcePlain ? { ...process.env, PKGSTEWARD_CONSOLE_UI: 'plain' } : process.env;
  const caps = detectTerminalCapabilities({ env: capsEnv });
  const errCaps = detectTerminalCapabilities({ stream: process.stderr, env: capsEnv });

  if (parsed.command === 'help') {
    printHelp(version, caps, cliName);
    return 0;
  }

  const layout = resolvePkgStewardLayout(pkgRoot);
  const childUiEnv = forcePlain ? { PKGSTEWARD_CONSOLE_UI: 'plain' } : {};

  if (parsed.command === 'plugin') {
    return runPluginCommand(layout, parsed.rest, cliName, childUiEnv);
  }

  if (parsed.command === 'setup') {
    return runSetupCommand(layout, parsed.rest, caps, cliName, childUiEnv);
  }

  if (parsed.command === 'doctor') {
    return runDoctorCommand({ restArgs: parsed.rest, layout, version, cliName, caps });
  }
  if (parsed.command === 'inspect') {
    return runInspectCommand({ restArgs: parsed.rest, version, cliName, caps });
  }
  if (parsed.command === 'scan') {
    return runScanCommand({ restArgs: parsed.rest, version, cliName, caps });
  }
  if (parsed.command === 'disk') {
    return runDiskCommand({ restArgs: parsed.rest, version, cliName, caps });
  }
  if (parsed.command === 'clean') {
    return runCleanCommand({ restArgs: parsed.rest, layout, version, cliName, caps });
  }
  if (parsed.command === 'config') {
    return runConfigCommand({ restArgs: parsed.rest, layout, version, cliName, caps });
  }
  if (parsed.command === 'update') {
    return runUpdateCommand({ restArgs: parsed.rest, layout, version, cliName, caps });
  }
  if (parsed.command === 'completion') {
    return runCompletionCommand({ restArgs: parsed.rest, cliName });
  }

  return runServices(layout, parsed, caps, errCaps, cliName);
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
