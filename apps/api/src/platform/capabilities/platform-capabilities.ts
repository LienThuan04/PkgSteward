import {
  CONSOLE_SHELLS,
  type ConsoleShell,
} from '@/core/toolchain/interfaces/toolchain.types';

export const PLATFORM_CAPABILITY_OSES = [
  'win32',
  'darwin',
  'linux',
  'unsupported',
] as const;
export type PlatformCapabilityOs = (typeof PLATFORM_CAPABILITY_OSES)[number];

export const FILE_MANAGER_KINDS = [
  'explorer',
  'finder',
  'files',
  'unavailable',
] as const;
export type FileManagerKind = (typeof FILE_MANAGER_KINDS)[number];

export const FILE_MANAGER_UNAVAILABLE_REASONS = [
  'HEADLESS_ENVIRONMENT',
  'UNSUPPORTED_PLATFORM',
] as const;
export type FileManagerUnavailableReason =
  (typeof FILE_MANAGER_UNAVAILABLE_REASONS)[number];

export const TRASH_KINDS = ['recycle-bin', 'trash', 'unavailable'] as const;
export type TrashKind = (typeof TRASH_KINDS)[number];

export const RUNNER_CAPABILITY_MODES = [
  'native_console',
  'streamed',
  'unsupported',
] as const;
export type RunnerCapabilityMode = (typeof RUNNER_CAPABILITY_MODES)[number];

export interface IFileManagerCapability {
  readonly kind: FileManagerKind;
  readonly openSupported: boolean;
  readonly reason: FileManagerUnavailableReason | null;
}

export interface ITrashCapability {
  readonly kind: TrashKind;
  readonly supported: boolean;
  readonly openSupported: boolean;
}

export interface INativeConsoleCapability {
  readonly supported: boolean;
  readonly shells: readonly ConsoleShell[];
}

export interface IRunnerCapability {
  readonly supported: boolean;
  readonly mode: RunnerCapabilityMode;
  readonly showShellSelector: boolean;
  readonly showStreamedLogs: boolean;
}

export interface IPlatformCapabilities {
  readonly os: PlatformCapabilityOs;
  readonly isWindows: boolean;
  readonly isMacOs: boolean;
  readonly isLinux: boolean;
  readonly hasDesktopSession: boolean;
  readonly fileManager: IFileManagerCapability;
  readonly trash: ITrashCapability;
  readonly nativeConsole: INativeConsoleCapability;
  readonly runner: IRunnerCapability;
}

const WINDOWS_SHELLS: readonly ConsoleShell[] = Object.freeze([
  ...CONSOLE_SHELLS,
]);
const NO_SHELLS: readonly ConsoleShell[] = Object.freeze([]);

function freezeCapabilities(
  caps: IPlatformCapabilities,
): IPlatformCapabilities {
  return Object.freeze({
    ...caps,
    fileManager: Object.freeze({ ...caps.fileManager }),
    trash: Object.freeze({ ...caps.trash }),
    nativeConsole: Object.freeze({
      supported: caps.nativeConsole.supported,
      shells: caps.nativeConsole.shells,
    }),
    runner: Object.freeze({ ...caps.runner }),
  });
}

function hasLinuxDisplaySession(
  env: Readonly<Record<string, string | undefined>>,
): boolean {
  return Boolean(env.DISPLAY?.trim() || env.WAYLAND_DISPLAY?.trim());
}

/**
 * Resolves host OS capabilities for file manager integration, trash semantics,
 * and NpmRunner execution mode without probing OS binaries.
 */
export function resolvePlatformCapabilities(
  platform: NodeJS.Platform | (string & {}),
  env: Readonly<Record<string, string | undefined>> = process.env,
): IPlatformCapabilities {
  if (platform === 'win32') {
    return freezeCapabilities({
      os: 'win32',
      isWindows: true,
      isMacOs: false,
      isLinux: false,
      hasDesktopSession: true,
      fileManager: { kind: 'explorer', openSupported: true, reason: null },
      trash: { kind: 'recycle-bin', supported: true, openSupported: true },
      nativeConsole: { supported: true, shells: WINDOWS_SHELLS },
      runner: {
        supported: true,
        mode: 'native_console',
        showShellSelector: true,
        showStreamedLogs: false,
      },
    });
  }

  if (platform === 'darwin') {
    return freezeCapabilities({
      os: 'darwin',
      isWindows: false,
      isMacOs: true,
      isLinux: false,
      hasDesktopSession: true,
      fileManager: { kind: 'finder', openSupported: true, reason: null },
      trash: { kind: 'trash', supported: true, openSupported: true },
      nativeConsole: { supported: false, shells: NO_SHELLS },
      runner: {
        supported: true,
        mode: 'streamed',
        showShellSelector: false,
        showStreamedLogs: true,
      },
    });
  }

  if (platform === 'linux') {
    const hasDesktopSession = hasLinuxDisplaySession(env);
    return freezeCapabilities({
      os: 'linux',
      isWindows: false,
      isMacOs: false,
      isLinux: true,
      hasDesktopSession,
      fileManager: {
        kind: 'files',
        openSupported: hasDesktopSession,
        reason: hasDesktopSession ? null : 'HEADLESS_ENVIRONMENT',
      },
      trash: {
        kind: 'trash',
        supported: true,
        openSupported: hasDesktopSession,
      },
      nativeConsole: { supported: false, shells: NO_SHELLS },
      runner: {
        supported: true,
        mode: 'streamed',
        showShellSelector: false,
        showStreamedLogs: true,
      },
    });
  }

  return freezeCapabilities({
    os: 'unsupported',
    isWindows: false,
    isMacOs: false,
    isLinux: false,
    hasDesktopSession: false,
    fileManager: {
      kind: 'unavailable',
      openSupported: false,
      reason: 'UNSUPPORTED_PLATFORM',
    },
    trash: { kind: 'unavailable', supported: false, openSupported: false },
    nativeConsole: { supported: false, shells: NO_SHELLS },
    runner: {
      supported: false,
      mode: 'unsupported',
      showShellSelector: false,
      showStreamedLogs: false,
    },
  });
}
