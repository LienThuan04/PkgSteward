import { execa } from 'execa';
import { AppException } from '@/common/exceptions/app.exception';
import { DEFAULT_RECOVERY_CONFIG } from '@/config/recovery-config';
import type { IExplorerLauncher } from '@/file-ops/interfaces/file-ops.types';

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
