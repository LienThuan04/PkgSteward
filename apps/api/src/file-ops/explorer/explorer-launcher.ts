import { execa } from 'execa';
import { AppException } from '@/common/exceptions/app.exception';
import type { IExplorerLauncher } from '@/file-ops/interfaces/file-ops.types';

const EXPLORER_LAUNCH_TIMEOUT_MS = 5_000;

export class WindowsExplorerLauncher implements IExplorerLauncher {
  constructor(readonly platform: NodeJS.Platform = process.platform) {}

  async openDirectory(realPath: string): Promise<void> {
    if (this.platform !== 'win32') {
      throw new AppException(
        400,
        'Opening folders in File Explorer is only supported on Windows',
        'UNSUPPORTED_PLATFORM',
      );
    }

    let result: {
      exitCode?: number;
      failed?: boolean;
      timedOut?: boolean;
      signal?: string;
    };
    try {
      result = await execa('explorer.exe', [realPath], {
        shell: false,
        windowsHide: false,
        timeout: EXPLORER_LAUNCH_TIMEOUT_MS,
        reject: false,
      });
    } catch {
      throw new AppException(
        500,
        'Could not open folder in File Explorer',
        'EXPLORER_LAUNCH_FAILED',
      );
    }

    // Windows explorer.exe commonly returns exit code 1 on success when handing off to an existing shell host.
    const succeeded =
      !result.timedOut &&
      result.signal === undefined &&
      (result.exitCode === 0 || result.exitCode === 1);
    if (!succeeded) {
      throw new AppException(
        500,
        'Could not open folder in File Explorer',
        'EXPLORER_LAUNCH_FAILED',
      );
    }
  }
}
