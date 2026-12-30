import {
  PosixDriveDetector,
  parseLinuxProcMounts,
  unescapeProcMountsField,
  type IPosixDriveDetectorFs,
} from '@/platform/posix/posix-drive-detector';

const errno = (code: string) => Object.assign(new Error(code), { code });

interface IMockEntry {
  kind: 'dir' | 'file' | 'symlink';
  realPath?: string;
}

function makeMockFs({
  procMounts = '',
  volumes = [],
  entries = {},
}: {
  procMounts?: string;
  volumes?: string[];
  entries?: Record<string, IMockEntry>;
} = {}): IPosixDriveDetectorFs {
  return {
    readFile: jest.fn((filePath: string) => {
      if (filePath === '/proc/mounts') return Promise.resolve(procMounts);
      return Promise.reject(errno('ENOENT'));
    }),
    readdir: jest.fn((dirPath: string) => {
      if (dirPath === '/Volumes') {
        return Promise.resolve(
          volumes.map((name) => ({
            name,
            isDirectory: () => entries[`/Volumes/${name}`]?.kind === 'dir',
            isSymbolicLink: () =>
              entries[`/Volumes/${name}`]?.kind === 'symlink',
          })),
        );
      }
      return Promise.reject(errno('ENOENT'));
    }),
    realpath: jest.fn((targetPath: string) => {
      const entry = entries[targetPath];
      if (!entry) return Promise.reject(errno('ENOENT'));
      return Promise.resolve(entry.realPath ?? targetPath);
    }),
    lstat: jest.fn((targetPath: string) => {
      const entry = entries[targetPath];
      if (!entry) return Promise.reject(errno('ENOENT'));
      return Promise.resolve({
        isDirectory: () => entry.kind === 'dir',
        isSymbolicLink: () => entry.kind === 'symlink',
      });
    }),
  };
}

describe('unescapeProcMountsField & parseLinuxProcMounts', () => {
  it('unescapes octal spaces and rejects malformed or relative mount paths', () => {
    expect(unescapeProcMountsField('/mnt/My\\040Drive')).toBe('/mnt/My Drive');
    expect(unescapeProcMountsField('relative/path')).toBeNull();
    expect(unescapeProcMountsField('/mnt/../escape')).toBeNull();
    expect(unescapeProcMountsField('/mnt/bad\\000null')).toBeNull();
  });

  it('filters out /, system subtrees, pseudo/virtual filesystems, /boot, /snap, and $HOME ancestors', () => {
    const procMounts = [
      'overlay / overlay rw,relatime 0 0',
      '/dev/nvme0n1p2 / ext4 rw,relatime 0 0',
      'proc /proc proc rw,nosuid,nodev,noexec,relatime 0 0',
      'sysfs /sys sysfs rw,nosuid,nodev,noexec,relatime 0 0',
      'tmpfs /run tmpfs rw,nosuid,nodev 0 0',
      'devtmpfs /dev devtmpfs rw 0 0',
      'cgroup2 /sys/fs/cgroup cgroup2 rw 0 0',
      'cgroup /sys/fs/cgroup/cpu cgroup rw 0 0',
      '/dev/sda1 /boot/efi vfat rw 0 0',
      '/dev/loop0 /snap/core/123 squashfs ro 0 0',
      '/dev/sdb1 /home ext4 rw 0 0',
      '/dev/sdc1 /var/lib/docker ext4 rw 0 0',
      '/dev/sdd1 /mnt/data ext4 rw 0 0',
      '/dev/sde1 /mnt/My\\040Drive ext4 rw 0 0',
      'tmpfs /tmp/workspace tmpfs rw 0 0',
    ].join('\n');

    expect(parseLinuxProcMounts(procMounts, '/home/alice')).toEqual([
      '/mnt/data',
      '/mnt/My Drive',
    ]);
  });
});

describe('PosixDriveDetector (linux)', () => {
  it('returns $HOME and real directory mounts while collapsing child mounts and skipping file bind mounts', async () => {
    const fs = makeMockFs({
      procMounts: [
        '/dev/sda1 / ext4 rw 0 0',
        '/dev/sda2 /home ext4 rw 0 0',
        '/dev/sdb1 /mnt/data ext4 rw 0 0',
        '/dev/sdb2 /home/alice/external ext4 rw 0 0',
        '/dev/sdc1 /etc/resolv.conf ext4 rw 0 0',
        '/dev/sdd1 /mnt/single-file-bind ext4 rw 0 0',
        '/dev/sde1 /var/www ext4 rw 0 0',
      ].join('\n'),
      entries: {
        '/home/alice': { kind: 'dir' },
        '/home/alice/external': { kind: 'dir' },
        '/mnt/data': { kind: 'dir' },
        '/mnt/single-file-bind': { kind: 'file' },
        '/var/www': { kind: 'dir' },
      },
    });

    const detector = new PosixDriveDetector('linux', {
      homeDir: '/home/alice',
      fs,
    });
    await expect(detector.listFixedDrives()).resolves.toEqual([
      '/home/alice',
      '/mnt/data',
      '/var/www',
    ]);
  });

  it('never exposes /root or / when running in a container where HOME=/root and /proc/mounts fails', async () => {
    const fs = makeMockFs({
      entries: {
        '/root': { kind: 'dir' },
      },
    });
    (fs.readFile as jest.Mock).mockRejectedValueOnce(errno('ENOENT'));

    const detector = new PosixDriveDetector('linux', {
      homeDir: '/root',
      fs,
    });
    await expect(detector.listFixedDrives()).resolves.toEqual([]);
  });

  it('keeps $HOME when /proc/mounts is unreadable', async () => {
    const fs = makeMockFs({
      entries: { '/home/alice': { kind: 'dir' } },
    });
    (fs.readFile as jest.Mock).mockRejectedValueOnce(errno('EACCES'));

    const detector = new PosixDriveDetector('linux', {
      homeDir: '/home/alice',
      fs,
    });
    await expect(detector.listFixedDrives()).resolves.toEqual(['/home/alice']);
  });
});

describe('PosixDriveDetector (darwin)', () => {
  it('returns $HOME and real /Volumes directories while skipping Macintosh HD -> /, hidden entries, and system volumes', async () => {
    const fs = makeMockFs({
      volumes: [
        'Macintosh HD',
        '.timemachine',
        'recovery',
        'PREBOOT',
        'vm',
        'Update',
        'macintosh hd - data',
        'WorkSSD',
      ],
      entries: {
        '/Users/alice': { kind: 'dir' },
        '/Volumes/Macintosh HD': { kind: 'symlink', realPath: '/' },
        '/Volumes/WorkSSD': { kind: 'dir' },
      },
    });

    const detector = new PosixDriveDetector('darwin', {
      homeDir: '/Users/alice',
      fs,
    });
    await expect(detector.listFixedDrives()).resolves.toEqual([
      '/Users/alice',
      '/Volumes/WorkSSD',
    ]);

    // Mixed-case parent of $HOME on case-insensitive macOS is rejected
    const mixedHomeParentDetector = new PosixDriveDetector('darwin', {
      homeDir: '/Users/alice',
      fs: makeMockFs({
        volumes: ['UsersAlias'],
        entries: {
          '/Users/alice': { kind: 'dir' },
          '/Volumes/UsersAlias': { kind: 'dir', realPath: '/users' },
        },
      }),
    });
    await expect(mixedHomeParentDetector.listFixedDrives()).resolves.toEqual([
      '/Users/alice',
    ]);
  });

  it('falls back cleanly to $HOME when /Volumes cannot be read', async () => {
    const fs = makeMockFs({
      entries: { '/Users/alice': { kind: 'dir' } },
    });
    const detector = new PosixDriveDetector('darwin', {
      homeDir: '/Users/alice',
      fs,
    });
    await expect(detector.listFixedDrives()).resolves.toEqual(['/Users/alice']);
  });
});
