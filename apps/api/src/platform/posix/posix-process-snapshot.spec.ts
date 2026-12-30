jest.mock('execa', () => ({ execa: jest.fn() }));

import { execa } from 'execa';
import {
  POSIX_PROCESS_SNAPSHOT_MAX_ENTRIES,
  POSIX_PROCESS_SNAPSHOT_TIMEOUT_MS,
  PosixProcessSnapshot,
  parseLinuxProcBtime,
  parseLinuxProcStat,
  parsePosixPsOutput,
  type ILinuxProcFs,
} from '@/platform/posix/posix-process-snapshot';

const execaMock = execa as unknown as jest.Mock<
  Promise<{ stdout: string }>,
  [string, readonly string[], object]
>;

describe('parsePosixPsOutput', () => {
  it('parses Linux GNU and macOS BSD ps rows with single-digit day spacing, flags, login shells, and kernel threads', () => {
    const stdout = [
      '    1     0 Mon Dec  7 09:05:07 2026 /sbin/init splash',
      '    2     0 Mon Dec  7 09:05:07 2026 [kthreadd]',
      '  412   100 Tue Dec 28 14:22:01 2026 -zsh -l',
      ' 1500   412 Tue Dec 28 14:25:10 2026 /opt/homebrew/bin/node /Users/alice/my app/server.js --secret=TOKEN',
    ].join('\n');

    expect(parsePosixPsOutput(stdout)).toEqual({
      status: 'ok',
      processes: [
        {
          pid: 1,
          parentPid: 0,
          name: 'init',
          executablePath: '/sbin/init',
          commandLine: '/sbin/init splash',
          creationTime: '2026-12-07T09:05:07.000Z',
        },
        {
          pid: 2,
          parentPid: 0,
          name: '[kthreadd]',
          executablePath: null,
          commandLine: '[kthreadd]',
          creationTime: '2026-12-07T09:05:07.000Z',
        },
        {
          pid: 412,
          parentPid: 100,
          name: 'zsh',
          executablePath: null,
          commandLine: '-zsh -l',
          creationTime: '2026-12-28T14:22:01.000Z',
        },
        {
          pid: 1500,
          parentPid: 412,
          name: 'node',
          executablePath: '/opt/homebrew/bin/node',
          commandLine:
            '/opt/homebrew/bin/node /Users/alice/my app/server.js --secret=TOKEN',
          creationTime: '2026-12-28T14:25:10.000Z',
        },
      ],
    });
  });

  it('rejects overflow past 100,000 entries and unparseable non-empty output', () => {
    const tooMany = Array.from(
      { length: POSIX_PROCESS_SNAPSHOT_MAX_ENTRIES + 1 },
      (_, idx) => `${idx + 1} 0 Mon Dec  7 09:05:07 2026 node`,
    ).join('\n');
    expect(parsePosixPsOutput(tooMany)).toEqual({
      status: 'error',
      reason: 'overflow',
    });
    expect(parsePosixPsOutput('not a valid ps row')).toEqual({
      status: 'error',
      reason: 'bad_output',
    });
  });
});

describe('PosixProcessSnapshot', () => {
  beforeEach(() => execaMock.mockReset());

  it('invokes `ps -ww -eo pid=,ppid=,lstart=,args=` with LC_ALL=C, LANG=C, TZ=UTC, shell: false', async () => {
    execaMock.mockResolvedValue({
      stdout: ' 123 100 Tue Dec 28 14:25:10 2026 /usr/bin/node server.js\n',
    });
    const snapshot = new PosixProcessSnapshot({ PATH: '/usr/bin' });

    const result = await snapshot.capture(4000);
    expect(result).toEqual({
      status: 'ok',
      processes: [
        {
          pid: 123,
          parentPid: 100,
          name: 'node',
          executablePath: '/usr/bin/node',
          commandLine: '/usr/bin/node server.js',
          creationTime: '2026-12-28T14:25:10.000Z',
        },
      ],
    });
    expect(execaMock).toHaveBeenCalledWith(
      'ps',
      ['-ww', '-eo', 'pid=,ppid=,lstart=,args='],
      expect.objectContaining({
        timeout: 4000,
        shell: false,
        preferLocal: false,
        stdin: 'ignore',
      }),
    );
    const callOptions = execaMock.mock.calls[0]?.[2] as {
      env?: Record<string, unknown>;
    };
    expect(callOptions.env).toEqual(
      expect.objectContaining({
        LC_ALL: 'C',
        LANG: 'C',
        TZ: 'UTC',
      }),
    );
  });

  it('clamps invalid or oversized timeouts and reports timeout vs failure without throwing', async () => {
    execaMock.mockRejectedValueOnce(
      Object.assign(new Error('timed out'), { timedOut: true }),
    );
    const snapshot = new PosixProcessSnapshot({}, 'darwin');
    await expect(snapshot.capture(999_999)).resolves.toEqual({
      status: 'unknown',
      reason: 'timeout',
    });
    expect(execaMock).toHaveBeenCalledWith(
      'ps',
      expect.any(Array),
      expect.objectContaining({ timeout: POSIX_PROCESS_SNAPSHOT_TIMEOUT_MS }),
    );

    execaMock.mockRejectedValueOnce(new Error('ENOENT'));
    await expect(snapshot.capture()).resolves.toEqual({
      status: 'unknown',
      reason: 'failed',
    });
  });

  it('parses Linux /proc/stat btime and /proc/<pid>/stat with nested parens while skipping zombies', () => {
    expect(
      parseLinuxProcBtime('cpu  10 0 2\nbtime 1767000000\nprocesses 50\n'),
    ).toBe(1767000000);
    expect(parseLinuxProcBtime('cpu 10 0 2\n')).toBeNull();

    const statFields = Array.from({ length: 20 }, () => '0');
    statFields[0] = 'S';
    statFields[1] = '42';
    statFields[19] = '1550'; // 15.5s at 100 Hz
    expect(
      parseLinuxProcStat(
        `321 (my (weird) proc) ${statFields.join(' ')}`,
        1767000000,
      ),
    ).toEqual({
      pid: 321,
      parentPid: 42,
      name: 'my (weird) proc',
      creationTime: new Date((1767000000 + 15.5) * 1000).toISOString(),
    });

    const zombieFields = [...statFields];
    zombieFields[0] = 'Z';
    expect(
      parseLinuxProcStat(`322 (defunct) ${zombieFields.join(' ')}`, 1767000000),
    ).toBeNull();
  });

  it('falls back to /proc on Linux when ps binary is missing or unparseable', async () => {
    execaMock.mockRejectedValueOnce(
      Object.assign(new Error('spawn ps ENOENT'), { code: 'ENOENT' }),
    );

    const makeStat = (
      pid: number,
      comm: string,
      ppid: number,
      ticks: number,
    ): string => {
      const rest = Array.from({ length: 20 }, () => '0');
      rest[0] = 'S';
      rest[1] = String(ppid);
      rest[19] = String(ticks);
      return `${pid} (${comm}) ${rest.join(' ')}`;
    };

    const files = new Map<string, string | Buffer>([
      ['/proc/stat', 'cpu 1 2 3\nbtime 1767000000\n'],
      ['/proc/1/stat', makeStat(1, 'init', 0, 10)],
      ['/proc/1/cmdline', Buffer.from('/sbin/init\0--splash\0')],
      ['/proc/500/stat', makeStat(500, 'node', 1, 2500)],
      ['/proc/500/cmdline', Buffer.from('/usr/local/bin/node\0script.js\0')],
      ['/proc/777/stat', makeStat(777, 'kernel_worker', 2, 100)],
      ['/proc/777/cmdline', Buffer.alloc(0)],
    ]);
    const links = new Map<string, string>([
      ['/proc/1/exe', '/sbin/init'],
      ['/proc/500/exe', '/usr/local/bin/node'],
    ]);

    const procFs: ILinuxProcFs = {
      readdir: jest
        .fn()
        .mockResolvedValue(['1', '500', '777', '999', 'self', 'net']),
      readFile: jest.fn((filePath: string) => {
        if (filePath === '/proc/999/stat') {
          return Promise.reject(
            Object.assign(new Error('vanished'), { code: 'ENOENT' }),
          );
        }
        const entry = files.get(filePath);
        if (entry === undefined) {
          return Promise.reject(
            Object.assign(new Error('missing'), { code: 'ENOENT' }),
          );
        }
        return Promise.resolve(entry);
      }),
      readlink: jest.fn((linkPath: string) => {
        const target = links.get(linkPath);
        if (!target) {
          return Promise.reject(
            Object.assign(new Error('EACCES'), { code: 'EACCES' }),
          );
        }
        return Promise.resolve(target);
      }),
    };

    const snapshot = new PosixProcessSnapshot({}, 'linux', {
      procFs,
      clockTicksPerSec: 100,
    });
    const res = await snapshot.capture(5000);
    expect(res).toEqual({
      status: 'ok',
      processes: [
        {
          pid: 1,
          parentPid: 0,
          name: 'init',
          executablePath: '/sbin/init',
          commandLine: '/sbin/init --splash',
          creationTime: new Date((1767000000 + 0.1) * 1000).toISOString(),
        },
        {
          pid: 500,
          parentPid: 1,
          name: 'node',
          executablePath: '/usr/local/bin/node',
          commandLine: '/usr/local/bin/node script.js',
          creationTime: new Date((1767000000 + 25) * 1000).toISOString(),
        },
        {
          pid: 777,
          parentPid: 2,
          name: 'kernel_worker',
          executablePath: null,
          commandLine: null,
          creationTime: new Date((1767000000 + 1) * 1000).toISOString(),
        },
      ],
    });

    // BusyBox ps rejecting GNU flags (`bad_output`) also falls back to /proc cleanly.
    execaMock.mockResolvedValueOnce({
      stdout: 'BusyBox v1.36.1 multi-call binary\n',
    });
    const busyBoxRes = await snapshot.capture(5000);
    expect(busyBoxRes.status).toBe('ok');

    // Does NOT fall back to /proc when `ps` actually timed out.
    execaMock.mockRejectedValueOnce(
      Object.assign(new Error('timed out'), { timedOut: true }),
    );
    await expect(snapshot.capture(1000)).resolves.toEqual({
      status: 'unknown',
      reason: 'timeout',
    });

    // Overflow guard past MAX_ENTRIES returns unknown overflow without reading PID files.
    const hugeProcFs: ILinuxProcFs = {
      readdir: jest
        .fn()
        .mockResolvedValue(
          Array.from(
            { length: POSIX_PROCESS_SNAPSHOT_MAX_ENTRIES + 1 },
            (_, i) => String(i + 1),
          ),
        ),
      readFile: jest.fn().mockResolvedValue('btime 1767000000\n'),
      readlink: jest.fn(),
    };
    const hugeSnapshot = new PosixProcessSnapshot({}, 'linux', {
      procFs: hugeProcFs,
    });
    await expect(hugeSnapshot.capture()).resolves.toEqual({
      status: 'unknown',
      reason: 'overflow',
    });
  });
});
