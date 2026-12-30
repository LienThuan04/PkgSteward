import { execa } from 'execa';
import type { Stats } from 'node:fs';
import { lstat } from 'node:fs/promises';
import { homedir } from 'node:os';
import * as path from 'node:path';
import {
  AppException,
  ValidationException,
} from '@/common/exceptions/app.exception';
import {
  hasTraversalSegment,
  isFullyQualifiedPath,
} from '@/common/utils/path.util';
import { DEFAULT_RECOVERY_CONFIG } from '@/config/settings/recovery-config';
import type { IExplorerLauncher } from '@/file-ops/interfaces/file-ops.types';

export type SupportedExplorerPlatform = 'win32' | 'darwin' | 'linux';

export const isSupportedExplorerPlatform = (
  platform: NodeJS.Platform,
): platform is SupportedExplorerPlatform =>
  platform === 'win32' || platform === 'darwin' || platform === 'linux';

export class WindowsExplorerLauncher implements IExplorerLauncher {
  constructor(
    readonly platform: NodeJS.Platform = process.platform,
    private readonly getTimeoutMs: () => number = () =>
      DEFAULT_RECOVERY_CONFIG.explorerLaunchTimeoutMs,
  ) {}

  async openDirectory(realPath: string): Promise<void> {
    await this.launchExplorer(
      [realPath],
      'Opening folders in File Explorer is only supported on Windows',
      'Could not open folder in File Explorer',
    );
  }

  async openRecycleBin(): Promise<void> {
    await this.launchExplorer(
      ['shell:RecycleBinFolder'],
      'Opening the Recycle Bin is only supported on Windows',
      'Could not open the Recycle Bin',
    );
  }

  private async launchExplorer(
    args: string[],
    unsupportedMessage: string,
    errorMessage: string,
  ): Promise<void> {
    if (this.platform !== 'win32') {
      throw new AppException(400, unsupportedMessage, 'UNSUPPORTED_PLATFORM');
    }

    let result: {
      exitCode?: number;
      failed?: boolean;
      timedOut?: boolean;
      signal?: string;
    };
    try {
      result = await execa('explorer.exe', args, {
        shell: false,
        windowsHide: false,
        timeout: this.getTimeoutMs(),
        reject: false,
      });
    } catch {
      throw new AppException(500, errorMessage, 'EXPLORER_LAUNCH_FAILED');
    }

    // Windows explorer.exe commonly returns exit code 1 on success when handing off to an existing shell host.
    const succeeded =
      !result.timedOut &&
      result.signal === undefined &&
      (result.exitCode === 0 || result.exitCode === 1);
    if (!succeeded) {
      throw new AppException(500, errorMessage, 'EXPLORER_LAUNCH_FAILED');
    }
  }
}

export class PosixExplorerLauncher implements IExplorerLauncher {
  constructor(
    readonly platform: 'darwin' | 'linux' = process.platform === 'darwin'
      ? 'darwin'
      : 'linux',
    private readonly getTimeoutMs: () => number = () =>
      DEFAULT_RECOVERY_CONFIG.explorerLaunchTimeoutMs,
    private readonly env: Readonly<
      Record<string, string | undefined>
    > = process.env,
    private readonly homeDir: string = homedir(),
    private readonly statFn: (
      targetPath: string,
    ) => Promise<Pick<Stats, 'isDirectory' | 'isSymbolicLink'>> = (
      targetPath,
    ) => lstat(targetPath),
  ) {}

  async openDirectory(realPath: string): Promise<void> {
    if (
      typeof realPath !== 'string' ||
      !isFullyQualifiedPath(realPath, 'posix') ||
      hasTraversalSegment(realPath) ||
      realPath.includes('\0')
    ) {
      throw new ValidationException('Path must be an absolute POSIX directory');
    }
    const target = path.posix.resolve(realPath);
    if (this.platform === 'darwin') {
      await this.launch('open', [target], 'Could not open folder in Finder');
      return;
    }
    this.assertLinuxDisplayAvailable();
    await this.launch(
      'xdg-open',
      [target],
      'Could not open folder in the Linux file manager',
    );
  }

  async openRecycleBin(): Promise<void> {
    if (this.platform === 'darwin') {
      if (
        !isFullyQualifiedPath(this.homeDir, 'posix') ||
        hasTraversalSegment(this.homeDir)
      ) {
        throw new AppException(
          500,
          'Could not locate user home directory for macOS Trash',
          'EXPLORER_LAUNCH_FAILED',
        );
      }
      const trashDir = path.posix.join(
        path.posix.resolve(this.homeDir),
        '.Trash',
      );
      try {
        const stats = await this.statFn(trashDir);
        if (stats.isSymbolicLink() || !stats.isDirectory()) {
          throw new ValidationException(
            'macOS Trash directory cannot be a symbolic link or non-directory',
            { reason: 'IS_LINK' },
          );
        }
      } catch (error) {
        if (error instanceof AppException) throw error;
        const code = (error as NodeJS.ErrnoException).code;
        if (code !== 'ENOENT') {
          throw new AppException(
            500,
            'Could not inspect macOS Trash directory',
            'EXPLORER_LAUNCH_FAILED',
          );
        }
      }
      await this.launch('open', [trashDir], 'Could not open Trash in Finder');
      return;
    }

    this.assertLinuxDisplayAvailable();
    await this.launch(
      'xdg-open',
      ['trash:///'],
      'Could not open Trash in the Linux file manager',
    );
  }

  private assertLinuxDisplayAvailable(): void {
    const hasDisplay = Boolean(
      this.env.DISPLAY?.trim() || this.env.WAYLAND_DISPLAY?.trim(),
    );
    if (!hasDisplay) {
      throw new AppException(
        400,
        'Cannot open file manager in a headless Linux environment (DISPLAY and WAYLAND_DISPLAY are not set)',
        'HEADLESS_ENVIRONMENT',
      );
    }
  }

  private async launch(
    command: string,
    args: string[],
    errorMessage: string,
  ): Promise<void> {
    let result: {
      exitCode?: number;
      failed?: boolean;
      timedOut?: boolean;
      signal?: string;
    };
    try {
      result = await execa(command, args, {
        shell: false,
        stdin: 'ignore',
        timeout: this.getTimeoutMs(),
        reject: false,
      });
    } catch {
      throw new AppException(500, errorMessage, 'EXPLORER_LAUNCH_FAILED');
    }

    const succeeded =
      !result.timedOut && result.signal === undefined && result.exitCode === 0;
    if (!succeeded) {
      throw new AppException(500, errorMessage, 'EXPLORER_LAUNCH_FAILED');
    }
  }
}

export function createExplorerLauncher(
  platform: NodeJS.Platform = process.platform,
  getTimeoutMs: () => number = () =>
    DEFAULT_RECOVERY_CONFIG.explorerLaunchTimeoutMs,
  env: Readonly<Record<string, string | undefined>> = process.env,
  homeDir: string = homedir(),
): IExplorerLauncher {
  if (platform === 'win32') {
    return new WindowsExplorerLauncher('win32', getTimeoutMs);
  }
  if (platform === 'darwin' || platform === 'linux') {
    return new PosixExplorerLauncher(platform, getTimeoutMs, env, homeDir);
  }
  return new UnsupportedExplorerLauncher(platform);
}

/** Rejects explorer and Trash/Recycle Bin requests cleanly on unsupported host platforms. */
export class UnsupportedExplorerLauncher implements IExplorerLauncher {
  constructor(readonly platform: NodeJS.Platform) {}

  openDirectory(realPath: string): Promise<void> {
    void realPath;
    return Promise.reject(
      new AppException(
        400,
        `Opening folders in the system file manager is only supported on Windows, macOS, and Linux (current platform: ${this.platform})`,
        'UNSUPPORTED_PLATFORM',
      ),
    );
  }

  openRecycleBin(): Promise<void> {
    return Promise.reject(
      new AppException(
        400,
        `Opening the system Trash / Recycle Bin is only supported on Windows, macOS, and Linux (current platform: ${this.platform})`,
        'UNSUPPORTED_PLATFORM',
      ),
    );
  }
}
