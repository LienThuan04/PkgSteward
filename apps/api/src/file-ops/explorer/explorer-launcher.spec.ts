import { AppException } from '@/common/exceptions/app.exception';
import {
  createExplorerLauncher,
  isSupportedExplorerPlatform,
  PosixExplorerLauncher,
  UnsupportedExplorerLauncher,
  WindowsExplorerLauncher,
} from '@/file-ops/explorer/explorer-launcher';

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

describe('PosixExplorerLauncher & createExplorerLauncher', () => {
  beforeEach(() => {
    mockExeca.mockReset();
  });

  it('launches Finder `open` on macOS for folders and ~/.Trash without allowing symlinked ~/.Trash', async () => {
    mockExeca.mockResolvedValue({
      exitCode: 0,
      failed: false,
      timedOut: false,
    });
    const statFn = jest.fn<
      Promise<{ isDirectory: () => boolean; isSymbolicLink: () => boolean }>,
      [string]
    >(() =>
      Promise.resolve({ isDirectory: () => true, isSymbolicLink: () => false }),
    );
    const launcher = new PosixExplorerLauncher(
      'darwin',
      () => 7000,
      {},
      '/Users/alice',
      statFn,
    );

    await expect(
      launcher.openDirectory('/Users/alice/projects/app'),
    ).resolves.toBeUndefined();
    expect(mockExeca).toHaveBeenCalledWith(
      'open',
      ['/Users/alice/projects/app'],
      expect.objectContaining({
        shell: false,
        stdin: 'ignore',
        timeout: 7000,
        reject: false,
      }),
    );

    await expect(launcher.openRecycleBin()).resolves.toBeUndefined();
    expect(mockExeca).toHaveBeenLastCalledWith(
      'open',
      ['/Users/alice/.Trash'],
      expect.objectContaining({
        shell: false,
        stdin: 'ignore',
        timeout: 7000,
        reject: false,
      }),
    );

    statFn.mockResolvedValueOnce({
      isDirectory: () => true,
      isSymbolicLink: () => true,
    });
    await expect(launcher.openRecycleBin()).rejects.toMatchObject({
      statusCode: 400,
      code: 'VALIDATION_ERROR',
    });
  });

  it('launches `xdg-open` on Linux when DISPLAY or WAYLAND_DISPLAY is present', async () => {
    mockExeca.mockResolvedValue({
      exitCode: 0,
      failed: false,
      timedOut: false,
    });

    const x11Launcher = new PosixExplorerLauncher(
      'linux',
      () => 5000,
      { DISPLAY: ':0' },
      '/home/alice',
    );
    await expect(
      x11Launcher.openDirectory('/home/alice/projects/app'),
    ).resolves.toBeUndefined();
    expect(mockExeca).toHaveBeenLastCalledWith(
      'xdg-open',
      ['/home/alice/projects/app'],
      expect.objectContaining({ shell: false, timeout: 5000 }),
    );

    const waylandLauncher = new PosixExplorerLauncher(
      'linux',
      () => 5000,
      { WAYLAND_DISPLAY: 'wayland-0' },
      '/home/alice',
    );
    await expect(waylandLauncher.openRecycleBin()).resolves.toBeUndefined();
    expect(mockExeca).toHaveBeenLastCalledWith(
      'xdg-open',
      ['trash:///'],
      expect.objectContaining({ shell: false, timeout: 5000 }),
    );
  });

  it('throws 400 HEADLESS_ENVIRONMENT on headless Linux without spawning xdg-open', async () => {
    const headless = new PosixExplorerLauncher(
      'linux',
      () => 5000,
      { DISPLAY: '   ', WAYLAND_DISPLAY: undefined },
      '/home/alice',
    );

    await expect(
      headless.openDirectory('/home/alice/projects/app'),
    ).rejects.toMatchObject({
      statusCode: 400,
      code: 'HEADLESS_ENVIRONMENT',
    });
    await expect(headless.openRecycleBin()).rejects.toMatchObject({
      statusCode: 400,
      code: 'HEADLESS_ENVIRONMENT',
    });
    expect(mockExeca).not.toHaveBeenCalled();
  });

  it('maps non-zero exit, timeout, signal, and ENOENT on POSIX to 500 EXPLORER_LAUNCH_FAILED', async () => {
    const launcher = new PosixExplorerLauncher(
      'linux',
      () => 5000,
      { DISPLAY: ':1' },
      '/home/alice',
    );

    for (const outcome of [
      { exitCode: 1, failed: true, timedOut: false },
      { exitCode: undefined, failed: true, timedOut: true },
      { exitCode: undefined, signal: 'SIGTERM', failed: true, timedOut: false },
    ]) {
      mockExeca.mockResolvedValueOnce(outcome);
      await expect(
        launcher.openDirectory('/home/alice/app'),
      ).rejects.toMatchObject({
        statusCode: 500,
        code: 'EXPLORER_LAUNCH_FAILED',
      });
    }

    mockExeca.mockRejectedValueOnce(new Error('ENOENT'));
    await expect(
      launcher.openDirectory('/home/alice/app'),
    ).rejects.toMatchObject({
      statusCode: 500,
      code: 'EXPLORER_LAUNCH_FAILED',
    });
  });

  it('selects platform-appropriate launcher in createExplorerLauncher', async () => {
    expect(isSupportedExplorerPlatform('win32')).toBe(true);
    expect(isSupportedExplorerPlatform('darwin')).toBe(true);
    expect(isSupportedExplorerPlatform('linux')).toBe(true);
    expect(isSupportedExplorerPlatform('freebsd')).toBe(false);

    expect(createExplorerLauncher('win32')).toBeInstanceOf(
      WindowsExplorerLauncher,
    );
    expect(createExplorerLauncher('darwin')).toBeInstanceOf(
      PosixExplorerLauncher,
    );
    expect(createExplorerLauncher('linux')).toBeInstanceOf(
      PosixExplorerLauncher,
    );
    const unsupported = createExplorerLauncher('freebsd');
    expect(unsupported).toBeInstanceOf(UnsupportedExplorerLauncher);
    const dirErr: unknown = await unsupported
      .openDirectory('/tmp/app')
      .catch((e: unknown) => e);
    expect(dirErr).toBeInstanceOf(AppException);
    expect(dirErr).toMatchObject({
      statusCode: 400,
      code: 'UNSUPPORTED_PLATFORM',
    });
    expect((dirErr as Error).message).toContain('Windows, macOS, and Linux');

    const binErr: unknown = await unsupported
      .openRecycleBin()
      .catch((e: unknown) => e);
    expect(binErr).toBeInstanceOf(AppException);
    expect(binErr).toMatchObject({
      statusCode: 400,
      code: 'UNSUPPORTED_PLATFORM',
    });
    expect((binErr as Error).message).toContain('Windows, macOS, and Linux');
  });
});
