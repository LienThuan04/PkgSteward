import { execa } from 'execa';
import * as semver from 'semver';
import { PKGSTEWARD_DEFAULTS } from '@/config/pkgsteward-defaults';
import type {
  INodeManagerInfo,
  NodeManagerId,
} from '@/node-runtime/interfaces/node-runtime.types';
import {
  parseFnmList,
  parseNvmWindowsList,
  parseVoltaListNode,
  type IParsedManagerVersions,
} from '@/node-runtime/parsers/node-version.parser';
import {
  POSIX_CLI_MANAGER_PROBES,
  probePosixNvm,
  type IPosixNvmFs,
} from '@/node-runtime/probes/posix-node-managers.probe';

export const NODE_MANAGER_PROBE_RUNNER = Symbol('NODE_MANAGER_PROBE_RUNNER');
export const NODE_RUNTIME_PROBE_OPTIONS = Symbol('NODE_RUNTIME_PROBE_OPTIONS');

export const PROBE_TIMEOUT_MS =
  PKGSTEWARD_DEFAULTS.posixPlatform.nodeManagerProbeTimeoutMs;

export interface IProbeNodeManagersOptions {
  platform?: NodeJS.Platform;
  env?: Readonly<NodeJS.ProcessEnv>;
  execPath?: string;
  homeDir?: string;
  nvmFs?: IPosixNvmFs;
  timeoutMs?: number;
}

export interface IProbeExecResult {
  exitCode?: number;
  stdout?: string;
  failed?: boolean;
  timedOut?: boolean;
}

export interface IProbeExecOptions {
  shell: false;
  windowsHide: true;
  timeout: number;
  reject: false;
}

export type ProbeExecRunner = (
  file: string,
  args: readonly string[],
  options: IProbeExecOptions,
) => Promise<IProbeExecResult>;

export const defaultProbeExecRunner: ProbeExecRunner = async (
  file,
  args,
  options,
) => {
  const result = await execa(file, [...args], {
    shell: options.shell,
    windowsHide: options.windowsHide,
    timeout: options.timeout,
    reject: options.reject,
  });
  return {
    exitCode: result.exitCode,
    stdout: typeof result.stdout === 'string' ? result.stdout : '',
    failed: result.failed,
    timedOut: result.timedOut,
  };
};

interface IManagerProbeSpec {
  id: NodeManagerId;
  label: string;
  file: string;
  args: readonly string[];
  parse: (stdout: string) => IParsedManagerVersions;
}

const WINDOWS_MANAGER_PROBES: readonly IManagerProbeSpec[] = [
  {
    id: 'nvm-windows',
    label: 'nvm-windows',
    file: 'nvm',
    args: ['list'],
    parse: parseNvmWindowsList,
  },
  {
    id: 'fnm',
    label: 'fnm',
    file: 'fnm',
    args: ['list'],
    parse: parseFnmList,
  },
  {
    id: 'volta',
    label: 'Volta',
    file: 'volta',
    args: ['list', 'node'],
    parse: parseVoltaListNode,
  },
];

async function probeSingleManager(
  spec: IManagerProbeSpec,
  runner: ProbeExecRunner,
  timeoutMs: number = PROBE_TIMEOUT_MS,
): Promise<INodeManagerInfo> {
  try {
    const result = await runner(spec.file, spec.args, {
      shell: false,
      windowsHide: true,
      timeout: timeoutMs,
      reject: false,
    });
    if (result.failed || result.timedOut || result.exitCode !== 0) {
      return {
        id: spec.id,
        label: spec.label,
        detected: false,
        activeVersion: null,
        installedVersions: [],
      };
    }

    const parsed = spec.parse(result.stdout ?? '');
    return {
      id: spec.id,
      label: spec.label,
      detected: true,
      activeVersion: parsed.activeVersion,
      installedVersions: parsed.installedVersions,
    };
  } catch {
    return {
      id: spec.id,
      label: spec.label,
      detected: false,
      activeVersion: null,
      installedVersions: [],
    };
  }
}

export async function probeAllNodeManagers(
  runner: ProbeExecRunner = defaultProbeExecRunner,
  options?: IProbeNodeManagersOptions,
): Promise<INodeManagerInfo[]> {
  const platform = options?.platform ?? process.platform;
  const timeoutMs = options?.timeoutMs ?? PROBE_TIMEOUT_MS;
  if (platform === 'win32') {
    return Promise.all(
      WINDOWS_MANAGER_PROBES.map((spec) =>
        probeSingleManager(spec, runner, timeoutMs),
      ),
    );
  }
  const nvmInfo = probePosixNvm({
    env: options?.env ?? process.env,
    execPath: options?.execPath ?? process.execPath,
    homeDir: options?.homeDir,
    fs: options?.nvmFs,
  });
  const cliInfos = POSIX_CLI_MANAGER_PROBES.map((spec) =>
    probeSingleManager(spec, runner, timeoutMs),
  );
  const [nvm, ...cli] = await Promise.all([nvmInfo, ...cliInfos]);
  return [nvm, ...cli];
}

export async function probeShellNodeVersion(
  runner: ProbeExecRunner = defaultProbeExecRunner,
  timeoutMs: number = PROBE_TIMEOUT_MS,
): Promise<string | null> {
  try {
    const result = await runner('node', ['-v'], {
      shell: false,
      windowsHide: true,
      timeout: timeoutMs,
      reject: false,
    });
    if (result.failed || result.timedOut || result.exitCode !== 0) {
      return null;
    }
    const clean = (result.stdout ?? '')
      .replace(/^\uFEFF/, '')
      .replaceAll('\u0000', '')
      .trim()
      .replace(/^v/i, '');
    return semver.valid(clean);
  } catch {
    return null;
  }
}
