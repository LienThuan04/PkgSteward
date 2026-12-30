import { spawnSync } from 'node:child_process';
import { extname } from 'node:path';

const SUPPORTED_MANAGERS = new Set(['npm', 'pnpm', 'yarn']);
const SCRIPT_EXTENSIONS = new Set(['.js', '.cjs', '.mjs']);
const SUPPORTED_YARN_INSTALL_FLAGS = ['--non-interactive', '--offline'];

/**
 * Resolves and validates the invoking root package manager context (`npm`, `pnpm`, or `yarn`)
 * from lifecycle environment variables (`npm_config_user_agent` and `npm_execpath`).
 */
export function resolvePackageManagerContext({ scriptLabel, commandForManager, env = process.env }) {
  const firstToken = (env.npm_config_user_agent ?? '').trim().split(/\s+/)[0] ?? '';
  const [manager, managerVersion = ''] = firstToken.split('/');
  const cli = env.npm_execpath;
  if (!SUPPORTED_MANAGERS.has(manager) || !cli?.trim()) {
    return {
      ok: false,
      message: `[${scriptLabel}] Run "${commandForManager('npm')}", "${commandForManager('pnpm')}" or "${commandForManager('yarn')}" at the repository root.`,
    };
  }
  const isScript = SCRIPT_EXTENSIONS.has(extname(cli).toLowerCase());
  return {
    ok: true,
    manager,
    managerVersion,
    cli,
    isScript,
    command: isScript ? process.execPath : cli,
  };
}

/**
 * Extracts supported explicit install flags (`--non-interactive`, `--offline`) forwarded from
 * Yarn Classic lifecycle metadata (`npm_config_argv`).
 */
export function getYarnInstallFlags(manager, env = process.env) {
  if (manager !== 'yarn') return [];
  try {
    const original = JSON.parse(env.npm_config_argv ?? '{}')?.original;
    if (Array.isArray(original)) {
      return SUPPORTED_YARN_INSTALL_FLAGS.filter((flag) => original.includes(flag));
    }
  } catch {
    // The optional metadata is unavailable or malformed.
  }
  return [];
}

/**
 * Builds the argument array for installing an app's dependencies via the active package manager.
 */
export function buildInstallArgs(manager, isScript, cli, env = process.env) {
  const flags = getYarnInstallFlags(manager, env);
  return isScript ? [cli, 'install', ...flags] : ['install', ...flags];
}

/**
 * Builds the argument array for executing a package script via the active package manager.
 */
export function buildRunArgs(script, isScript, cli) {
  return isScript ? [cli, 'run', script] : ['run', script];
}

/**
 * Terminates a spawned package-manager child and any nested wrapper subtree.
 */
export function stopProcessTree(
  child,
  {
    platform = process.platform,
    killImpl = process.kill,
    spawnSyncImpl = spawnSync,
  } = {},
) {
  if (
    !child ||
    child.exitCode !== null ||
    child.signalCode !== null ||
    !Number.isSafeInteger(child.pid) ||
    child.pid <= 0
  ) {
    return;
  }
  if (platform === 'win32') {
    spawnSyncImpl('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    return;
  }
  try {
    killImpl(-child.pid, 'SIGTERM');
  } catch {
    try {
      child.kill('SIGTERM');
    } catch {
      // Child process already exited.
    }
  }
}
