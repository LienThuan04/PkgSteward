#!/usr/bin/env node
// Runs after `npm install`, `pnpm install` or `yarn install` at the repository root and installs
// apps/api and apps/web with that same package manager, so one command sets up both apps.
import { spawn, spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { StringDecoder } from 'node:string_decoder';
import { fileURLToPath } from 'node:url';
import {
  createSpinner,
  detectTerminalCapabilities,
  formatCommandHint,
  formatDuration,
  parseManagerDisplay,
  readRootVersion,
  renderCard,
  renderDivider,
  renderErrorLine,
  renderProgressLine,
  renderRailGap,
  renderRailStart,
  renderRailStep,
  renderHeroBanner,
  renderShutdownLine,
  stripFormatting,
} from '../cli/console-ui.mjs';
import {
  buildInstallArgs,
  resolvePackageManagerContext,
  stopProcessTree,
} from './package-manager.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const apps = [
  { dir: 'apps/api', label: 'Backend API' },
  { dir: 'apps/web', label: 'Web Studio' },
];
const MAX_BUFFERED_LINES = 200;
const MAX_BUFFERED_BYTES = 64 * 1024;
const MAX_REMAINDER_CHARS = 4096;
const PROMPT_DEBOUNCE_MS = 60;
const PROMPT_TAIL_PATTERN = /(?:\([yYnN]\/[yYnN]\)|\[[yYnN]\/[yYnN]\]|(?:Proceed|Continue)\??\s*\([^)]*\)|(?:Proceed|Continue)\?|Press Enter[^\r\n]*)\s*$/i;

// Every supported package manager sets these for lifecycle scripts:
// npm_config_user_agent = "<name>/<version> ..." and npm_execpath = the CLI file that is running.
const context = resolvePackageManagerContext({
  scriptLabel: 'install-apps',
  commandForManager: (pm) => `${pm} install`,
});
if (!context.ok) {
  console.error(context.message);
  process.exit(1);
}

const { manager, managerVersion, cli, isScript, command } = context;
const args = buildInstallArgs(manager, isScript, cli);
const caps = detectTerminalCapabilities();
const errCaps = detectTerminalCapabilities({ stream: process.stderr });

if (caps.mode === 'plain') {
  runPlainInstall();
} else {
  await runBrandedInstall();
}

function runPlainInstall() {
  const childEnv = { ...process.env, PKGSTEWARD_ROOT_MANAGED: '1' };
  for (const { dir } of apps) {
    console.log(`\n[install-apps] ${manager} install in ${dir}`);
    const result = spawnSync(command, args, { cwd: join(root, dir), env: childEnv, stdio: 'inherit' });
    if (result.status !== 0) {
      const reason = result.error ? `: ${result.error.message}` : ` (exit code ${result.status})`;
      console.error(`[install-apps] ${manager} install failed in ${dir}${reason}`);
      process.exit(result.status || 1);
    }
  }
}

async function runBrandedInstall() {
  const version = readRootVersion(root);
  const pmLabel = parseManagerDisplay(manager, managerVersion);
  const osLabel = process.platform === 'win32' ? 'Windows' : process.platform;
  const verbose = process.env.PKGSTEWARD_VERBOSE === '1';

  console.log('');
  console.log(
    renderHeroBanner({
      modeBadge: 'SETUP',
      subtitle: 'Workspace Bootstrap',
      version,
      meta: `Node ${process.version} · ${pmLabel} · ${osLabel}`,
      caps,
    }),
  );
  console.log('');
  console.log(renderDivider(caps));
  console.log('');
  console.log(renderRailStart(`Installing workspace dependencies (${apps.length} apps)`, caps));
  console.log(renderRailGap(caps));

  const totalStart = performance.now();

  for (let i = 0; i < apps.length; i += 1) {
    const target = apps[i];
    const stepName = `${target.label}   ${target.dir}`;
    const stepStart = performance.now();

    if (verbose) {
      console.log(renderProgressLine(i, apps.length, formatDuration(performance.now() - totalStart), caps));
      console.log(renderRailStep('active', `Installing ${target.label} (${target.dir})...`, '', caps));
      const result = spawnSync(command, args, {
        cwd: join(root, target.dir),
        env: { ...process.env, PKGSTEWARD_ROOT_MANAGED: '1' },
        stdio: 'inherit',
      });
      const elapsedText = formatDuration(performance.now() - stepStart);
      if (result.status !== 0) {
        const reason = result.error ? `: ${result.error.message}` : ` (exit code ${result.status})`;
        console.log(renderRailStep('error', stepName, elapsedText, caps));
        if (errCaps.mode === 'branded') console.error(renderErrorLine(target.dir, `${manager} install failed${reason}`, errCaps));
        console.error(`[install-apps] ${manager} install failed in ${target.dir}${reason}`);
        process.exit(result.status || 1);
      }
      console.log(renderRailStep('success', stepName, elapsedText, caps));
      continue;
    }

    const stepResult = await runCompactStep({
      command,
      args,
      cwd: join(root, target.dir),
      dir: target.dir,
      label: target.label,
      index: i,
      total: apps.length,
      caps,
    });
    const elapsedText = formatDuration(performance.now() - stepStart);

    if (stepResult.cancelled) {
      console.log('');
      console.log(renderShutdownLine('warn', `Install cancelled while installing ${target.dir}.`, caps));
      process.exit(stepResult.status || 130);
    }

    if (stepResult.status !== 0) {
      console.log(renderRailStep('error', stepName, elapsedText, caps));
      console.log(renderRailGap(caps));
      flushCapturedLogs(stepResult.logs, stepResult.truncated);
      const reason = stepResult.error
        ? `: ${stepResult.error.message}`
        : ` (exit code ${stepResult.status})`;
      if (errCaps.mode === 'branded') console.error(renderErrorLine(target.dir, `${manager} install failed${reason}`, errCaps));
      console.error(`[install-apps] ${manager} install failed in ${target.dir}${reason}`);
      process.exit(stepResult.status || 1);
    }

    console.log(renderRailStep('success', stepName, elapsedText, caps));
  }

  const totalElapsed = formatDuration(performance.now() - totalStart);
  console.log(renderRailGap(caps));
  console.log(renderProgressLine(apps.length, apps.length, totalElapsed, caps));
  console.log(renderRailGap(caps));

  const devCmd = manager === 'npm' ? 'npm run dev' : `${manager} dev`;
  const buildCmd = manager === 'npm' ? 'npm run build' : `${manager} build`;
  const pluginsCmd = manager === 'npm' ? 'npm run plugins:setup' : `${manager} plugins:setup`;
  const cmdWidth = Math.max(devCmd.length, buildCmd.length, pluginsCmd.length) + 2;

  console.log(
    renderCard({
      title: 'Workspace Ready',
      rightText: totalElapsed,
      tone: 'success',
      prefixFirst: caps.unicode ? '  ╰─ ' : '  +- ',
      prefixRest: '     ',
      rows: [
        formatCommandHint(devCmd, 'Start API + Web in development mode', cmdWidth, caps),
        formatCommandHint(buildCmd, 'Build both apps for production', cmdWidth, caps),
        formatCommandHint(pluginsCmd, 'Sync default bundled plugins', cmdWidth, caps),
      ],
      caps,
    }),
  );
  console.log('');
}

function flushCapturedLogs(logs, truncated) {
  if (truncated) {
    process.stderr.write('     ... earlier log lines omitted (run with PKGSTEWARD_VERBOSE=1 for full output)\n');
  }
  for (const entry of logs) {
    const line = `     ${entry.line}\n`;
    if (entry.stream === 'stderr') process.stderr.write(line);
    else process.stdout.write(line);
  }
}

function runCompactStep({ command: cmd, args: cmdArgs, cwd, dir, label, index, total, caps: stepCaps }) {
  return new Promise((resolveStep) => {
    const spinner = createSpinner(process.stdout, stepCaps);
    const logs = [];
    let bufferedBytes = 0;
    let truncated = false;
    let settled = false;
    let cancelled = false;
    let lastError;
    let prompted = false;

    const pushLog = (streamName, line) => {
      const byteLen = Buffer.byteLength(line, 'utf8');
      logs.push({ stream: streamName, line });
      bufferedBytes += byteLen;
      while (logs.length > MAX_BUFFERED_LINES || bufferedBytes > MAX_BUFFERED_BYTES) {
        const removed = logs.shift();
        if (!removed) break;
        bufferedBytes -= Buffer.byteLength(removed.line, 'utf8');
        truncated = true;
      }
    };

    spinner.start(`[${index + 1}/${total}] Installing ${label} (${dir})...`);

    const child = spawn(cmd, cmdArgs, {
      cwd,
      env: { ...process.env, PKGSTEWARD_ROOT_MANAGED: '1' },
      stdio: ['inherit', 'pipe', 'pipe'],
      windowsHide: true,
    });

    const signalHandlers = new Map();
    const promptTimers = new Set();
    let killEscalationTimer = null;

    const cleanupSignals = () => {
      for (const [sig, handler] of signalHandlers) {
        process.off(sig, handler);
      }
      signalHandlers.clear();
    };

    const finish = (status) => {
      if (settled) return;
      settled = true;
      if (killEscalationTimer) {
        clearTimeout(killEscalationTimer);
        killEscalationTimer = null;
      }
      for (const t of promptTimers) clearTimeout(t);
      promptTimers.clear();
      spinner.stop();
      cleanupSignals();
      resolveStep({ status: status ?? 1, error: lastError, cancelled, logs, truncated });
    };

    for (const signal of ['SIGINT', 'SIGTERM', 'SIGBREAK', 'SIGHUP']) {
      const handler = () => {
        if (cancelled) return;
        cancelled = true;
        spinner.stop();
        stopProcessTree(child);
        if (child.exitCode !== null || child.signalCode !== null || child.pid === undefined) {
          finish(130);
          return;
        }
        killEscalationTimer = setTimeout(() => {
          try {
            if (process.platform !== 'win32' && child.exitCode === null && child.signalCode === null) {
              child.kill('SIGKILL');
            }
          } catch {
            // Child already terminated.
          }
          finish(130);
        }, 1500);
        killEscalationTimer.unref?.();
      };
      signalHandlers.set(signal, handler);
      process.on(signal, handler);
    }

    const attachStream = (stream, streamName) => {
      const decoder = new StringDecoder('utf8');
      let remainder = '';
      let promptTimer = null;

      const clearPendingPrompt = () => {
        if (!promptTimer) return;
        clearTimeout(promptTimer);
        promptTimers.delete(promptTimer);
        promptTimer = null;
      };

      const flushPromptRemainder = () => {
        clearPendingPrompt();
        const cleanTail = stripFormatting(remainder);
        if (!cleanTail || !PROMPT_TAIL_PATTERN.test(cleanTail)) return;
        prompted = true;
        spinner.pause();
        const targetStream = streamName === 'stderr' ? process.stderr : process.stdout;
        targetStream.write(`\n     ${remainder} `);
        pushLog(streamName, remainder);
        remainder = '';
      };

      const processText = (decoded) => {
        clearPendingPrompt();
        const text = remainder + decoded;
        const lines = text.split(/\r\n|\n|\r/);
        remainder = lines.pop() ?? '';

        for (const rawLine of lines) {
          pushLog(streamName, rawLine);
          const clean = stripFormatting(rawLine).trim();
          if (clean) {
            if (prompted) {
              prompted = false;
              spinner.resume();
            }
            spinner.update(`[${index + 1}/${total}] ${label} (${dir}) · ${clean}`);
          }
        }

        if (remainder.length > MAX_REMAINDER_CHARS) {
          pushLog(streamName, remainder);
          remainder = '';
          return;
        }

        const cleanTail = stripFormatting(remainder);
        if (cleanTail && PROMPT_TAIL_PATTERN.test(cleanTail)) {
          promptTimer = setTimeout(flushPromptRemainder, PROMPT_DEBOUNCE_MS);
          promptTimer.unref?.();
          promptTimers.add(promptTimer);
        }
      };

      stream.on('data', (chunk) => processText(decoder.write(chunk)));
      stream.on('end', () => {
        const trailing = decoder.end();
        if (trailing) processText(trailing);
        if (promptTimer) flushPromptRemainder();
        else if (remainder) {
          const cleanTail = stripFormatting(remainder);
          if (cleanTail && PROMPT_TAIL_PATTERN.test(cleanTail)) flushPromptRemainder();
          else {
            pushLog(streamName, remainder);
            remainder = '';
          }
        }
      });
    };

    if (child.stdout) attachStream(child.stdout, 'stdout');
    if (child.stderr) attachStream(child.stderr, 'stderr');

    child.once('error', (error) => {
      lastError = error;
      if (child.pid === undefined) finish(1);
    });
    child.once('close', (code) => finish(cancelled ? 130 : (code ?? 1)));
  });
}
