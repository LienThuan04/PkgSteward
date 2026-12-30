import {
  buildTrashInfoContent,
  encodeFreeDesktopTrashPath,
  formatFreeDesktopDeletionDate,
  PosixRecycleBin,
  POSIX_RECYCLE_TIMEOUT_MS,
  type IPosixRecycleCommandResult,
  type IPosixRecycleFs,
} from '@/platform/posix/posix-recycle-bin';

const errno = (code: string) => Object.assign(new Error(code), { code });

interface IVirtualEntry {
  kind: 'dir' | 'file' | 'symlink';
  content?: string;
}

function makeVirtualFs(initial: Record<string, IVirtualEntry> = {}) {
  const entries = new Map<string, IVirtualEntry>(Object.entries(initial));
  const renameMock = jest.fn((oldPath: string, newPath: string) => {
    const entry = entries.get(oldPath);
    if (!entry) return Promise.reject(errno('ENOENT'));
    entries.delete(oldPath);
    entries.set(newPath, entry);
    return Promise.resolve();
  });
  const unlinkMock = jest.fn((filePath: string) => {
    if (!entries.has(filePath)) return Promise.reject(errno('ENOENT'));
    entries.delete(filePath);
    return Promise.resolve();
  });
  const linkMock = jest.fn((existingPath: string, newPath: string) => {
    const entry = entries.get(existingPath);
    if (!entry) return Promise.reject(errno('ENOENT'));
    if (entries.has(newPath)) return Promise.reject(errno('EEXIST'));
    entries.set(newPath, { ...entry });
    return Promise.resolve();
  });
  const fs: IPosixRecycleFs = {
    lstat: jest.fn((targetPath: string) => {
      const entry = entries.get(targetPath);
      if (!entry) return Promise.reject(errno('ENOENT'));
      return Promise.resolve({
        isDirectory: () => entry.kind === 'dir',
        isSymbolicLink: () => entry.kind === 'symlink',
      });
    }),
    mkdir: jest.fn((dirPath: string) => {
      if (!entries.has(dirPath)) {
        entries.set(dirPath, { kind: 'dir' });
      }
      return Promise.resolve(undefined);
    }),
    writeFile: jest.fn(
      (
        filePath: string,
        data: string,
        options: { encoding: 'utf8'; flag: 'wx'; mode: number },
      ) => {
        if (options.flag === 'wx' && entries.has(filePath)) {
          return Promise.reject(errno('EEXIST'));
        }
        entries.set(filePath, { kind: 'file', content: data });
        return Promise.resolve();
      },
    ),
    link: linkMock,
    rename: renameMock,
    unlink: unlinkMock,
  };
  return { fs, entries, linkMock, renameMock, unlinkMock };
}

describe('FreeDesktop trashinfo formatting helpers', () => {
  it('encodes paths with spaces and Unicode while preserving slashes', () => {
    expect(encodeFreeDesktopTrashPath('/home/alice/Dự án/my app')).toBe(
      '/home/alice/D%E1%BB%B1%20%C3%A1n/my%20app',
    );
  });

  it('builds a spec-compliant [Trash Info] record with local DeletionDate', () => {
    const fixedDate = new Date(2026, 11, 28, 9, 5, 7);
    expect(formatFreeDesktopDeletionDate(fixedDate)).toBe(
      '2026-12-28T09:05:07',
    );
    expect(buildTrashInfoContent('/home/alice/my app', fixedDate)).toBe(
      '[Trash Info]\nPath=/home/alice/my%20app\nDeletionDate=2026-12-28T09:05:07\n',
    );
  });
});

describe('PosixRecycleBin (linux)', () => {
  it('uses `gio trash -- <path>` first and returns recycled when target disappears', async () => {
    const { fs, entries, renameMock } = makeVirtualFs({
      '/home/alice/projects/old-app': { kind: 'dir' },
    });
    const runCommand = jest.fn<
      Promise<IPosixRecycleCommandResult>,
      [string, readonly string[], object]
    >(() => {
      entries.delete('/home/alice/projects/old-app');
      return Promise.resolve({ exitCode: 0, failed: false, timedOut: false });
    });

    const bin = new PosixRecycleBin({
      platform: 'linux',
      homeDir: '/home/alice',
      fs,
      runCommand,
    });

    await expect(
      bin.recycle('/home/alice/projects/old-app', 1024),
    ).resolves.toEqual({ status: 'recycled' });
    expect(runCommand).toHaveBeenCalledWith(
      'gio',
      ['trash', '--', '/home/alice/projects/old-app'],
      expect.objectContaining({
        shell: false,
        timeout: POSIX_RECYCLE_TIMEOUT_MS,
        stdin: 'ignore',
        reject: false,
      }),
    );
    expect(renameMock).not.toHaveBeenCalled();
  });

  it('fails without fallback if `gio trash` times out', async () => {
    const { fs, entries, renameMock } = makeVirtualFs({
      '/home/alice/projects/old-app': { kind: 'dir' },
    });
    const runCommand = jest.fn(() =>
      Promise.resolve({ exitCode: undefined, failed: true, timedOut: true }),
    );
    const bin = new PosixRecycleBin({
      platform: 'linux',
      homeDir: '/home/alice',
      fs,
      runCommand,
    });

    await expect(
      bin.recycle('/home/alice/projects/old-app', 1024),
    ).resolves.toEqual({
      status: 'failed',
      code: 'RECYCLE_FAILED',
      message: 'Timed out while moving target to Trash',
    });
    expect(renameMock).not.toHaveBeenCalled();
    expect(entries.has('/home/alice/projects/old-app')).toBe(true);
  });

  it('falls back to FreeDesktop Trash 1.0 under XDG_DATA_HOME on headless/no-gio hosts and handles name collisions', async () => {
    const { fs, entries } = makeVirtualFs({
      '/home/alice/projects/old-app': { kind: 'dir' },
      '/home/alice/.xdg/Trash': { kind: 'dir' },
      '/home/alice/.xdg/Trash/files': { kind: 'dir' },
      '/home/alice/.xdg/Trash/info': { kind: 'dir' },
      '/home/alice/.xdg/Trash/files/old-app': { kind: 'dir' },
    });
    const runCommand = jest.fn(() => Promise.reject(errno('ENOENT')));
    const fixedDate = new Date(2026, 11, 28, 10, 11, 12);

    const bin = new PosixRecycleBin({
      platform: 'linux',
      homeDir: '/home/alice',
      env: { XDG_DATA_HOME: '/home/alice/.xdg' },
      now: () => fixedDate,
      fs,
      runCommand,
    });

    await expect(
      bin.recycle('/home/alice/projects/old-app', 512),
    ).resolves.toEqual({ status: 'recycled' });
    expect(entries.has('/home/alice/projects/old-app')).toBe(false);
    expect(entries.has('/home/alice/.xdg/Trash/files/old-app.1')).toBe(true);
    expect(
      entries.get('/home/alice/.xdg/Trash/info/old-app.1.trashinfo')?.content,
    ).toBe(
      '[Trash Info]\nPath=/home/alice/projects/old-app\nDeletionDate=2026-12-28T10:11:12\n',
    );
  });

  it('strictly fails closed with RECYCLE_FAILED on EXDEV cross-filesystem rename, cleans up .trashinfo, and NEVER permanently deletes target', async () => {
    const { fs, entries, renameMock, unlinkMock } = makeVirtualFs({
      '/mnt/other-disk/keep-me': { kind: 'file', content: 'precious' },
    });
    renameMock.mockRejectedValueOnce(errno('EXDEV'));
    const runCommand = jest.fn(() =>
      Promise.resolve({ exitCode: 1, failed: true, timedOut: false }),
    );

    const bin = new PosixRecycleBin({
      platform: 'linux',
      homeDir: '/home/alice',
      env: {},
      fs,
      runCommand,
    });

    const result = await bin.recycle('/mnt/other-disk/keep-me', 8);
    expect(result).toMatchObject({
      status: 'failed',
      code: 'RECYCLE_FAILED',
    });
    if (result.status === 'failed') {
      expect(result.message).toMatch(
        /EXDEV.*left intact.*permanent deletion was not performed/i,
      );
    }
    expect(entries.has('/mnt/other-disk/keep-me')).toBe(true);
    expect(
      entries.has('/home/alice/.local/share/Trash/info/keep-me.trashinfo'),
    ).toBe(false);
    expect(unlinkMock).toHaveBeenCalledWith(
      '/home/alice/.local/share/Trash/info/keep-me.trashinfo',
    );
    expect(unlinkMock).not.toHaveBeenCalledWith('/mnt/other-disk/keep-me');
  });

  it('refuses symlinked target or symlinked Trash directory', async () => {
    const { fs, renameMock } = makeVirtualFs({
      '/home/alice/link-target': { kind: 'symlink' },
      '/home/alice/real-target': { kind: 'file' },
      '/home/alice/.local/share/Trash': { kind: 'symlink' },
    });
    const runCommand = jest.fn(() => Promise.reject(errno('ENOENT')));
    const bin = new PosixRecycleBin({
      platform: 'linux',
      homeDir: '/home/alice',
      env: {},
      fs,
      runCommand,
    });

    await expect(
      bin.recycle('/home/alice/link-target', 1),
    ).resolves.toMatchObject({
      status: 'failed',
      code: 'RECYCLE_UNAVAILABLE',
    });
    await expect(
      bin.recycle('/home/alice/real-target', 1),
    ).resolves.toMatchObject({
      status: 'failed',
      code: 'RECYCLE_UNAVAILABLE',
    });
    expect(renameMock).not.toHaveBeenCalled();
  });
});

describe('PosixRecycleBin (darwin)', () => {
  it('atomically renames into ~/.Trash with collision-safe unique naming and never invokes shell commands', async () => {
    const { fs, entries } = makeVirtualFs({
      '/Users/alice/projects/app': { kind: 'dir' },
      '/Users/alice/.Trash': { kind: 'dir' },
      '/Users/alice/.Trash/app': { kind: 'dir' },
    });
    const runCommand = jest.fn();

    const bin = new PosixRecycleBin({
      platform: 'darwin',
      homeDir: '/Users/alice',
      now: () => new Date(1798435200000),
      fs,
      runCommand,
    });

    await expect(
      bin.recycle('/Users/alice/projects/app', 2048),
    ).resolves.toEqual({
      status: 'recycled',
    });
    expect(entries.has('/Users/alice/projects/app')).toBe(false);
    expect(
      [...entries.keys()].some((k) =>
        k.startsWith('/Users/alice/.Trash/app.1798435200000.1'),
      ),
    ).toBe(true);
    expect(runCommand).not.toHaveBeenCalled();
  });

  it('uses atomic hardlink + unlink on darwin regular files so existing ~/.Trash entries are never overwritten', async () => {
    const { fs, entries, linkMock, renameMock, unlinkMock } = makeVirtualFs({
      '/Users/alice/projects/secret.txt': {
        kind: 'file',
        content: 'new-file',
      },
      '/Users/alice/.Trash': { kind: 'dir' },
      '/Users/alice/.Trash/secret.txt': { kind: 'file', content: 'existing' },
    });

    const bin = new PosixRecycleBin({
      platform: 'darwin',
      homeDir: '/Users/alice',
      now: () => new Date(1798435200000),
      fs,
    });

    await expect(
      bin.recycle('/Users/alice/projects/secret.txt', 8),
    ).resolves.toEqual({ status: 'recycled' });
    expect(linkMock).toHaveBeenCalled();
    expect(renameMock).not.toHaveBeenCalled();
    expect(entries.get('/Users/alice/.Trash/secret.txt')?.content).toBe(
      'existing',
    );
    expect(unlinkMock).toHaveBeenCalledWith('/Users/alice/projects/secret.txt');
  });

  it('fails closed on darwin hardlink EXDEV without unlinking regular file target', async () => {
    const { fs, entries, linkMock, unlinkMock } = makeVirtualFs({
      '/Volumes/ExternalSSD/secret.txt': { kind: 'file', content: 'keep' },
      '/Users/alice/.Trash': { kind: 'dir' },
    });
    linkMock.mockRejectedValueOnce(errno('EXDEV'));

    const bin = new PosixRecycleBin({
      platform: 'darwin',
      homeDir: '/Users/alice',
      fs,
    });

    await expect(
      bin.recycle('/Volumes/ExternalSSD/secret.txt', 4),
    ).resolves.toMatchObject({ status: 'failed', code: 'RECYCLE_FAILED' });
    expect(entries.has('/Volumes/ExternalSSD/secret.txt')).toBe(true);
    expect(unlinkMock).not.toHaveBeenCalled();
  });

  it('strictly fails closed with RECYCLE_FAILED on EXDEV cross-volume rename without unlinking target', async () => {
    const { fs, entries, renameMock, unlinkMock } = makeVirtualFs({
      '/Volumes/ExternalSSD/app': { kind: 'dir' },
      '/Users/alice/.Trash': { kind: 'dir' },
    });
    renameMock.mockRejectedValueOnce(errno('EXDEV'));

    const bin = new PosixRecycleBin({
      platform: 'darwin',
      homeDir: '/Users/alice',
      fs,
    });

    const result = await bin.recycle('/Volumes/ExternalSSD/app', 100);
    expect(result).toMatchObject({
      status: 'failed',
      code: 'RECYCLE_FAILED',
    });
    if (result.status === 'failed') {
      expect(result.message).toMatch(
        /EXDEV.*left intact.*permanent deletion was not performed/i,
      );
    }
    expect(entries.has('/Volumes/ExternalSSD/app')).toBe(true);
    expect(unlinkMock).not.toHaveBeenCalled();
  });

  it('rejects relative paths, filesystem root, negative bytes, and ENAMETOOLONG cleanly', async () => {
    const { fs, renameMock } = makeVirtualFs({
      '/Users/alice/projects/very-long': { kind: 'dir' },
      '/Users/alice/.Trash': { kind: 'dir' },
    });
    renameMock.mockRejectedValueOnce(errno('ENAMETOOLONG'));
    const bin = new PosixRecycleBin({
      platform: 'darwin',
      homeDir: '/Users/alice',
      fs,
    });

    await expect(bin.recycle('relative/path', 10)).resolves.toMatchObject({
      status: 'failed',
      code: 'RECYCLE_UNAVAILABLE',
    });
    await expect(bin.recycle('/', 10)).resolves.toMatchObject({
      status: 'failed',
      code: 'RECYCLE_UNAVAILABLE',
    });
    await expect(
      bin.recycle('/Users/alice/projects/very-long', -1),
    ).resolves.toMatchObject({
      status: 'failed',
      code: 'RECYCLE_UNAVAILABLE',
    });
    await expect(
      bin.recycle('/Users/alice/projects/very-long', 10),
    ).resolves.toMatchObject({
      status: 'failed',
      code: 'RECYCLE_PATH_TOO_LONG',
    });
  });
});
