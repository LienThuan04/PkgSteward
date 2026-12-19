import { AppException } from '@/common/exceptions/app.exception';
import { WindowsExplorerLauncher } from '@/file-ops/explorer/explorer-launcher';

const mockExeca = jest.fn();

jest.mock('execa', () => ({
  execa: (...args: unknown[]): unknown => mockExeca(...args),
}));

describe('WindowsExplorerLauncher', () => {
  beforeEach(() => {
    mockExeca.mockReset();
  });

  it('launches explorer.exe with shell: false and accepts exit code 0 or 1', async () => {
    const launcher = new WindowsExplorerLauncher('win32');

    mockExeca.mockResolvedValueOnce({
      exitCode: 0,
      failed: false,
      timedOut: false,
    });
    await expect(
      launcher.openDirectory('D:\\Projects\\app'),
    ).resolves.toBeUndefined();
    expect(mockExeca).toHaveBeenCalledWith(
      'explorer.exe',
      ['D:\\Projects\\app'],
      expect.objectContaining({
        shell: false,
        windowsHide: false,
        reject: false,
      }),
    );

    mockExeca.mockResolvedValueOnce({
      exitCode: 1,
      failed: true,
      timedOut: false,
    });
    await expect(
      launcher.openDirectory('D:\\Projects\\app'),
    ).resolves.toBeUndefined();
  });

  it('throws UNSUPPORTED_PLATFORM when invoked on non-win32 platforms', async () => {
    const launcher = new WindowsExplorerLauncher('linux');
    await expect(launcher.openDirectory('/tmp/app')).rejects.toMatchObject({
      statusCode: 400,
      code: 'UNSUPPORTED_PLATFORM',
    });
    expect(mockExeca).not.toHaveBeenCalled();
  });

  it('throws EXPLORER_LAUNCH_FAILED when spawning fails, times out, or exits with unexpected code', async () => {
    const launcher = new WindowsExplorerLauncher('win32');

    for (const outcome of [
      { exitCode: undefined, failed: true, timedOut: false },
      { exitCode: 1, failed: true, timedOut: true },
      { exitCode: undefined, signal: 'SIGTERM', failed: true, timedOut: false },
      { exitCode: 2, failed: true, timedOut: false },
    ]) {
      mockExeca.mockResolvedValueOnce(outcome);
      await expect(
        launcher.openDirectory('D:\\Projects\\app'),
      ).rejects.toBeInstanceOf(AppException);
    }

    mockExeca.mockRejectedValueOnce(new Error('ENOENT'));
    await expect(
      launcher.openDirectory('D:\\Projects\\app'),
    ).rejects.toMatchObject({
      statusCode: 500,
      code: 'EXPLORER_LAUNCH_FAILED',
    });
  });

  it('opens Windows Recycle Bin via explorer.exe arg array and rejects non-win32', async () => {
    const launcher = new WindowsExplorerLauncher('win32');
    mockExeca.mockResolvedValueOnce({
      exitCode: 1,
      failed: true,
      timedOut: false,
    });
    await expect(launcher.openRecycleBin()).resolves.toBeUndefined();
    expect(mockExeca).toHaveBeenCalledWith(
      'explorer.exe',
      ['shell:RecycleBinFolder'],
      expect.objectContaining({
        shell: false,
        windowsHide: false,
        reject: false,
      }),
    );

    const linuxLauncher = new WindowsExplorerLauncher('linux');
    await expect(linuxLauncher.openRecycleBin()).rejects.toMatchObject({
      statusCode: 400,
      code: 'UNSUPPORTED_PLATFORM',
    });
  });

  it('reads explorer launch timeout dynamically from the injected getter', async () => {
    let timeoutMs = 4000;
    const launcher = new WindowsExplorerLauncher('win32', () => timeoutMs);
    mockExeca.mockResolvedValue({
      exitCode: 0,
      failed: false,
      timedOut: false,
    });

    await launcher.openDirectory('D:\\Projects\\app');
    expect(mockExeca).toHaveBeenLastCalledWith(
      'explorer.exe',
      ['D:\\Projects\\app'],
      expect.objectContaining({ timeout: 4000 }),
    );

    timeoutMs = 15000;
    await launcher.openRecycleBin();
    expect(mockExeca).toHaveBeenLastCalledWith(
      'explorer.exe',
      ['shell:RecycleBinFolder'],
      expect.objectContaining({ timeout: 15000 }),
    );
  });
});
