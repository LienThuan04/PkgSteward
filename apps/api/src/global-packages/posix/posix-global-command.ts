import * as semver from 'semver';
import { AppException } from '@/common/exceptions/app.exception';
import { isFullyQualifiedPath, isSameOrInside } from '@/common/utils/path.util';
import {
  IGNORED_LEGACY_SERVER_ENV_KEYS,
  SETTINGS_FILE_KEYS,
} from '@/config/environment/env.validation';
import { EXTERNAL_ENDPOINTS } from '@/config/settings/external-endpoints';
import { buildRunnerEnvironment } from '@/core/toolchain/environment/runner-environment';
import type { IRunnerTool } from '@/core/toolchain/interfaces/toolchain.types';
import {
  isGlobalExactVersion,
  isNpmGlobalVersion,
  isPnpmGlobalVersion,
  UNSAFE_CHILD_ENVIRONMENT,
  type IGlobalMutationInput,
} from '@/global-packages/execution/global-command';
import { isYarnGlobalVersion } from '@/global-packages/execution/yarn-global-command';
import type {
  IGlobalCommand,
  IGlobalTool,
} from '@/global-packages/interfaces/global-packages.runtime';
import type {
  GlobalManager,
  GlobalReasonCode,
} from '@/global-packages/interfaces/global-packages.types';
import {
  isGlobalPackageName,
  isGlobalWriteAction,
} from '@/global-packages/policy/global-policy';

const commandFail = (reason: GlobalReasonCode): never => {
  throw new AppException(
    409,
    'Global command construction refused',
    'CONFLICT',
    {
      reason,
    },
  );
};

const isNodeBinary = (name: string): boolean =>
  name === 'node' || name === 'nodejs';

/** Validates that a POSIX global manager tool binary and entrypoint follow safe layout invariants. */
export function assertPosixLauncher(
  manager: GlobalManager,
  tool: IGlobalTool,
): void {
  if (tool.manager !== manager) commandFail('TOOL_LAYOUT_UNSUPPORTED');
  if (!isFullyQualifiedPath(tool.file, 'posix')) {
    commandFail('TOOL_LAYOUT_UNSUPPORTED');
  }
  const baseFile = tool.file.slice(tool.file.lastIndexOf('/') + 1);

  if (manager === 'pnpm') {
    if (!isPnpmGlobalVersion(tool.version))
      commandFail('TOOL_VERSION_MISMATCH');
    const nativePnpm12 =
      semver.parse(tool.version)?.major === 12 &&
      tool.entry === null &&
      baseFile === 'pnpm';
    if (nativePnpm12) {
      if (!isSameOrInside(tool.file, tool.packageDir, 'posix')) {
        commandFail('TOOL_LAYOUT_UNSUPPORTED');
      }
      return;
    }
    if (
      !isNodeBinary(baseFile) ||
      !tool.entry ||
      !isSameOrInside(tool.entry, tool.packageDir, 'posix') ||
      !/\/pnpm\.(?:mjs|cjs|js)$/i.test(tool.entry)
    ) {
      commandFail('TOOL_LAYOUT_UNSUPPORTED');
    }
    return;
  }

  if (manager === 'yarn') {
    if (!isYarnGlobalVersion(tool.version))
      commandFail('TOOL_VERSION_MISMATCH');
    if (
      !isNodeBinary(baseFile) ||
      !tool.entry ||
      !isSameOrInside(tool.entry, tool.packageDir, 'posix') ||
      !/\/(?:yarn|cli)\.(?:cjs|mjs|js)$/i.test(tool.entry)
    ) {
      commandFail('TOOL_LAYOUT_UNSUPPORTED');
    }
    return;
  }

  if (!isNpmGlobalVersion(tool.version)) {
    commandFail('TOOL_VERSION_MISMATCH');
  }
  if (
    !isNodeBinary(baseFile) ||
    !tool.entry ||
    !isSameOrInside(tool.entry, tool.packageDir, 'posix') ||
    !/\/npm-cli\.js$/i.test(tool.entry)
  ) {
    commandFail('TOOL_LAYOUT_UNSUPPORTED');
  }
}

function stripManagerEnv(
  snapshot: Readonly<NodeJS.ProcessEnv>,
): NodeJS.ProcessEnv {
  const clean: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(snapshot)) {
    if (value === undefined) continue;
    if (
      /^(?:PNPM_|YARN_|NODE_AUTH_TOKEN$|COREPACK_NPM_TOKEN$|NPM_TOKEN$)/i.test(
        key,
      ) ||
      UNSAFE_CHILD_ENVIRONMENT.has(key.toUpperCase())
    ) {
      continue;
    }
    clean[key] = value;
  }
  return clean;
}

function buildYarnPosixEnv(
  snapshot: Readonly<NodeJS.ProcessEnv>,
  yarnGlobalDir: string,
  cacheDir: string | null,
  prefixDir: string | null,
): NodeJS.ProcessEnv {
  const denied = new Set<string>([
    ...SETTINGS_FILE_KEYS,
    ...IGNORED_LEGACY_SERVER_ENV_KEYS,
    ...UNSAFE_CHILD_ENVIRONMENT,
    'FRONTEND_PORT',
    'NODE_ENV',
    'NODE_OPTIONS',
    'CI',
    'NO_COLOR',
    'FORCE_COLOR',
    'INIT_CWD',
    'PNPM_SCRIPT_SRC_DIR',
    'PREFIX',
    '__PROTO__',
    'CONSTRUCTOR',
    'PROTOTYPE',
  ]);
  const hasUnsafeControl = (text: string) =>
    text.includes('\0') || text.includes('\r') || text.includes('\n');
  const env: NodeJS.ProcessEnv = Object.create(null) as NodeJS.ProcessEnv;
  for (const [key, value] of Object.entries(stripManagerEnv(snapshot))) {
    if (
      value === undefined ||
      hasUnsafeControl(key) ||
      hasUnsafeControl(value)
    ) {
      continue;
    }
    const upper = key.toUpperCase();
    if (denied.has(upper) || upper.startsWith('NPM_')) continue;
    if (upper === 'PATH') {
      env.PATH = value
        .split(':')
        .filter((entry) => isFullyQualifiedPath(entry, 'posix'))
        .join(':');
    } else {
      env[key] = value;
    }
  }
  env.CI = '1';
  env.NO_COLOR = '1';
  env.FORCE_COLOR = '0';
  env.YARN_IGNORE_PATH = '1';
  env.YARN_ENABLE_TELEMETRY = '0';
  env.YARN_GLOBAL_FOLDER = yarnGlobalDir;
  if (cacheDir && isFullyQualifiedPath(cacheDir, 'posix')) {
    env.YARN_CACHE_FOLDER = cacheDir;
  }
  if (prefixDir && isFullyQualifiedPath(prefixDir, 'posix')) {
    env.PREFIX = prefixDir;
  }
  env.NO_UPDATE_NOTIFIER = '1';
  return env;
}

/**
 * Constructs non-shell `execa` mutation commands for writable POSIX global prefixes.
 * Refuses `SYSTEM_PREFIX_READ_ONLY` locations before creating any child command.
 */
export function buildPosixGlobalCommand(
  input: IGlobalMutationInput,
): IGlobalCommand {
  const { location, action, packageName, exactVersion } = input;
  const posixMeta = location.posix;
  if (!posixMeta) return commandFail('CONFIG_UNSUPPORTED');
  if (posixMeta.readOnly) return commandFail('SYSTEM_PREFIX_READ_ONLY');
  if (action === 'repair') return commandFail('INVALID_PACKAGE_SPEC');

  const isWrite = isGlobalWriteAction(action);
  if (
    !isGlobalPackageName(packageName) ||
    (isWrite ? !isGlobalExactVersion(exactVersion) : exactVersion !== null)
  ) {
    return commandFail('INVALID_PACKAGE_SPEC');
  }
  if (isWrite && !input.publicRegistry) {
    return commandFail('REGISTRY_CONFIG_UNSUPPORTED');
  }
  if (!isFullyQualifiedPath(location.cwd, 'posix')) {
    return commandFail('CONFIG_UNSUPPORTED');
  }

  assertPosixLauncher(location.manager, location.tool);
  const npmRegistryOrigin = (input.endpoints ?? EXTERNAL_ENDPOINTS)
    .npmRegistryOrigin;
  const spec = isWrite ? `${packageName}@${exactVersion}` : packageName;

  if (location.manager === 'npm') {
    const prefix = location.prefix;
    const entry = location.tool.entry;
    if (
      !entry ||
      !prefix ||
      !isFullyQualifiedPath(prefix, 'posix') ||
      !isFullyQualifiedPath(location.userConfig, 'posix') ||
      !isFullyQualifiedPath(location.globalConfig, 'posix') ||
      (location.cacheDir && !isFullyQualifiedPath(location.cacheDir, 'posix'))
    ) {
      return commandFail('LOCATION_AMBIGUOUS');
    }
    const runnerTool: IRunnerTool = { ...location.tool, manager: 'npm' };
    const env = buildRunnerEnvironment(
      stripManagerEnv(input.environment),
      runnerTool,
      'npm',
      action === 'remove' ? 'uninstall_one' : 'install_one',
      'posix',
    );
    return {
      file: location.tool.file,
      cwd: location.cwd,
      args: [
        entry,
        '--prefix',
        prefix,
        '--userconfig',
        location.userConfig,
        '--globalconfig',
        location.globalConfig,
        ...(location.cacheDir ? ['--cache', location.cacheDir] : []),
        ...(isWrite ? ['--registry', npmRegistryOrigin] : []),
        '--no-audit',
        '--no-fund',
        '--no-progress',
        '--update-notifier=false',
        action === 'remove' ? 'uninstall' : 'install',
        '--global',
        '--',
        spec,
      ],
      env,
      shell: false,
      extendEnv: false,
      stdin: 'ignore',
    };
  }

  if (location.manager === 'pnpm') {
    const globalDir = location.globalDir;
    if (
      !globalDir ||
      !isFullyQualifiedPath(globalDir, 'posix') ||
      !isFullyQualifiedPath(location.binDir, 'posix')
    ) {
      return commandFail('LOCATION_AMBIGUOUS');
    }
    const runnerTool: IRunnerTool = { ...location.tool, manager: 'pnpm' };
    const env = buildRunnerEnvironment(
      stripManagerEnv(input.environment),
      runnerTool,
      'pnpm',
      action === 'remove' ? 'uninstall_one' : 'install_one',
      'posix',
    );
    env.PNPM_HOME = location.binDir;
    env.pnpm_config_global_dir = globalDir;
    env.pnpm_config_global_bin_dir = location.binDir;
    env.pnpm_config_manage_package_manager_versions = 'false';
    if (location.cacheDir) env.pnpm_config_cache_dir = location.cacheDir;
    if (location.storeDir) env.pnpm_config_store_dir = location.storeDir;

    const verb = isWrite ? 'add' : 'remove';
    const major = semver.parse(location.tool.version)?.major ?? 11;
    const isPnpm10 = major === 10;
    const isPnpm12 = major === 12;
    return {
      file: location.tool.file,
      cwd: location.cwd,
      args: [
        ...(location.tool.entry ? [location.tool.entry] : []),
        '--dir',
        location.cwd,
        isPnpm10
          ? '--config.manage-package-manager-versions=false'
          : '--pm-on-fail=warn',
        ...(isPnpm12
          ? [
              `--config.global-dir=${globalDir}`,
              ...(isWrite
                ? [`--config.global-bin-dir=${location.binDir}`]
                : []),
              ...(location.storeDir ? ['--store-dir', location.storeDir] : []),
              verb,
              '--global',
            ]
          : [
              verb,
              '--global',
              '--global-dir',
              globalDir,
              ...(isWrite ? ['--global-bin-dir', location.binDir] : []),
              ...(location.storeDir ? ['--store-dir', location.storeDir] : []),
            ]),
        ...(isWrite ? ['--registry', npmRegistryOrigin] : []),
        '--reporter=append-only',
        '--',
        spec,
      ],
      env,
      shell: false,
      extendEnv: false,
      stdin: 'ignore',
    };
  }

  const yarnGlobalDir = posixMeta.yarnGlobalDir ?? location.globalDir;
  const yarnEntry = location.tool.entry;
  if (!yarnEntry) return commandFail('TOOL_LAYOUT_UNSUPPORTED');
  if (!yarnGlobalDir || !isFullyQualifiedPath(yarnGlobalDir, 'posix')) {
    return commandFail('YARN_GLOBAL_NOT_CONFIGURED');
  }
  return {
    file: location.tool.file,
    cwd: location.cwd,
    args: [
      yarnEntry,
      'global',
      isWrite ? 'add' : 'remove',
      '--global-folder',
      yarnGlobalDir,
      ...(location.prefix && isFullyQualifiedPath(location.prefix, 'posix')
        ? ['--prefix', location.prefix]
        : []),
      ...(location.cacheDir && isFullyQualifiedPath(location.cacheDir, 'posix')
        ? ['--cache-folder', location.cacheDir]
        : []),
      '--non-interactive',
      ...(isWrite ? ['--registry', npmRegistryOrigin] : []),
      '--',
      spec,
    ],
    env: buildYarnPosixEnv(
      input.environment,
      yarnGlobalDir,
      location.cacheDir,
      location.prefix,
    ),
    shell: false,
    extendEnv: false,
    stdin: 'ignore',
  };
}
