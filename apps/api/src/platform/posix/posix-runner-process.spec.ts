import type {
  IProcessInfo,
  ProcessSnapshotResult,
} from '@/platform/interfaces/process-snapshot.interface';
import type {
  IRunnerProcess,
  IRunnerProcessIdentity,
} from '@/platform/interfaces/runner-process.interface';
import { createPosixRunnerProcess } from '@/platform/posix/posix-runner-process';

const root: IRunnerProcessIdentity = {
  pid: 200,
  creationTime: '2026-12-28T10:00:00.000Z',
};
const child: IRunnerProcessIdentity = {
  pid: 201,
  creationTime: '2026-12-28T10:00:01.000Z',
};
const grandchild: IRunnerProcessIdentity = {
  pid: 202,
  creationTime: '2026-12-28T10:00:02.000Z',
};

const info = (
  identity: IRunnerProcessIdentity,
  parentPid: number,
): IProcessInfo => ({
  ...identity,
  parentPid,
  name: 'node',
  executablePath: '/usr/bin/node',
  commandLine: '/usr/bin/node script.js',
});

const ok = (...processes: IProcessInfo[]): ProcessSnapshotResult => ({
  status: 'ok',
  processes,
});

describe('createPosixRunnerProcess', () => {
  let adapter: IRunnerProcess;
  let time: number;
  let snapshot: jest.Mock<Promise<ProcessSnapshotResult>, [number?]>;
  let kill: jest.Mock<void, [number, NodeJS.Signals]>;
  let sleep: jest.Mock<Promise<void>, [number]>;

  beforeEach(() => {
    time = 0;
    snapshot = jest.fn<Promise<ProcessSnapshotResult>, [number?]>();
    snapshot.mockResolvedValue(ok(info(root, 1), info(child, root.pid)));
    kill = jest.fn<void, [number, NodeJS.Signals]>();
    sleep = jest.fn<Promise<void>, [number]>().mockImplementation((ms) => {
      time += ms;
      return Promise.resolve();
    });
    adapter = createPosixRunnerProcess({
      snapshot: { capture: snapshot },
      kill,
      now: () => time,
      sleep,
      selfPid: 9999,
      gracePeriodMs: 500,
      verifyTimeoutMs: 2000,
    });
  });

  it('captures valid root pid and refuses invalid pids (<=1 or selfPid)', async () => {
    await expect(adapter.capture(root.pid)).resolves.toEqual({
      status: 'ok',
      identity: root,
    });
    for (const invalidPid of [0, -1, 1, 9999, 1.5, Number.NaN]) {
      await expect(adapter.capture(invalidPid)).resolves.toEqual({
        status: 'unknown',
      });
    }
    expect(kill).not.toHaveBeenCalled();
  });

  it('collects descendants via parent chain while rejecting reused older PIDs', async () => {
    const olderReused: IProcessInfo = {
      pid: 203,
      creationTime: '2026-12-28T09:59:00.000Z',
      parentPid: root.pid,
      name: 'stale',
      executablePath: null,
      commandLine: null,
    };
    snapshot.mockResolvedValueOnce(
      ok(
        info(root, 1),
        info(child, root.pid),
        info(grandchild, child.pid),
        olderReused,
      ),
    );

    await expect(adapter.descendants(root)).resolves.toEqual({
      status: 'ok',
      identities: [child, grandchild],
    });
  });

  it('sends SIGTERM to -pgid and skips SIGKILL when processes exit during grace period', async () => {
    snapshot
      .mockResolvedValueOnce(ok(info(root, 1), info(child, root.pid)))
      .mockResolvedValueOnce(ok());

    await expect(adapter.stopTree(root, [child])).resolves.toBe('attempted');
    expect(kill).toHaveBeenCalledWith(-root.pid, 'SIGTERM');
    expect(kill).not.toHaveBeenCalledWith(expect.any(Number), 'SIGKILL');
  });

  it('escalates from SIGTERM to SIGKILL after grace period only while creationTime matches, and ignores ESRCH', async () => {
    snapshot.mockResolvedValue(ok(info(root, 1), info(child, root.pid)));
    kill.mockImplementation((pid) => {
      // Simulate process-group already ended on child SIGTERM while root survives until SIGKILL.
      if (pid === child.pid) {
        throw Object.assign(new Error('ESRCH'), { code: 'ESRCH' });
      }
    });

    await expect(adapter.stopTree(root, [child])).resolves.toBe('attempted');
    expect(kill).toHaveBeenCalledWith(-root.pid, 'SIGTERM');
    expect(kill).toHaveBeenCalledWith(-root.pid, 'SIGKILL');
  });

  it('does NOT SIGKILL a PID reused by a newer unrelated process and guards against EPERM', async () => {
    const reusedRoot: IProcessInfo = {
      ...info(root, 1),
      creationTime: '2026-12-28T10:05:00.000Z',
    };
    snapshot
      .mockResolvedValueOnce(ok(info(root, 1)))
      .mockResolvedValueOnce(ok(reusedRoot));

    await expect(adapter.stopTree(root, [])).resolves.toBe('attempted');
    expect(kill).toHaveBeenCalledWith(-root.pid, 'SIGTERM');
    expect(kill).not.toHaveBeenCalledWith(expect.any(Number), 'SIGKILL');

    const zeroGraceAdapter = createPosixRunnerProcess({
      snapshot: { capture: snapshot },
      kill,
      now: () => time,
      sleep,
      selfPid: 9999,
      gracePeriodMs: 0,
      verifyTimeoutMs: 2000,
    });
    kill.mockClear();
    snapshot
      .mockResolvedValueOnce(ok(info(root, 1)))
      .mockResolvedValueOnce(ok(reusedRoot));
    await expect(zeroGraceAdapter.stopTree(root, [])).resolves.toBe(
      'attempted',
    );
    expect(kill).toHaveBeenCalledWith(-root.pid, 'SIGTERM');
    expect(kill).not.toHaveBeenCalledWith(expect.any(Number), 'SIGKILL');

    kill.mockImplementationOnce(() => {
      throw Object.assign(new Error('EPERM'), { code: 'EPERM' });
    });
    snapshot.mockResolvedValue(ok(info(root, 1)));
    await expect(adapter.stopTree(root, [])).resolves.toBe('unconfirmed');
  });

  it('verifies processes are gone across two consecutive snapshots >=250ms apart', async () => {
    snapshot
      .mockResolvedValueOnce(ok(info(root, 1)))
      .mockResolvedValueOnce(ok())
      .mockResolvedValueOnce(ok());

    await expect(adapter.verifyGone([root])).resolves.toBe('verified');
  });
});
