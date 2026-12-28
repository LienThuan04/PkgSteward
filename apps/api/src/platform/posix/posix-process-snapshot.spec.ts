jest.mock('execa', () => ({ execa: jest.fn() }));

import { execa } from 'execa';
import {
  POSIX_PROCESS_SNAPSHOT_MAX_ENTRIES,
  POSIX_PROCESS_SNAPSHOT_TIMEOUT_MS,
  PosixProcessSnapshot,
  parsePosixPsOutput,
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
    const snapshot = new PosixProcessSnapshot();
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
});
