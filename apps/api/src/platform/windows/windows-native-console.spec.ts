import { createWindowsNativeConsole } from '@/platform/windows/windows-native-console';
import type { IRunnerFs } from '@/core/toolchain/interfaces/toolchain.types';
import type { IProcessInfo } from '@/platform/interfaces/process-snapshot.interface';

const node = 'C:\\node\\node.exe';
const created = '2026-11-17T00:00:00.000Z';
const processInfo = (pid: number, parentPid = 1): IProcessInfo => ({
  pid,
  parentPid,
  creationTime: created,
  executablePath: node,
  name: 'node.exe',
  commandLine: null,
});
function setup() {
  const stat = {
    dev: 1,
    ino: 2,
    size: 3,
    mtimeMs: 4,
    ctimeMs: 5,
    isFile: () => true,
    isSymbolicLink: () => false,
  };
  const fs = {
    lstat: jest.fn().mockResolvedValue(stat),
    realpath: jest.fn((path: string) => Promise.resolve(path)),
  };
  const capture = jest.fn().mockResolvedValue({ status: 'ok', processes: [] });
  const processes = {
    capture: jest.fn(),
    descendants: jest.fn(),
    stopTree: jest.fn().mockResolvedValue('attempted'),
    verifyGone: jest.fn().mockResolvedValue('verified'),
  };
  const adapter = createWindowsNativeConsole({
    fs: fs as unknown as IRunnerFs,
    snapshot: { capture },
    processes,
    platform: 'win32',
    execPath: node,
    systemRoot: 'C:\\Windows',
    appInstallDir: 'C:\\PkgSteward',
  });
  return { adapter, fs, stat, capture, processes };
}
describe('Windows native console preflight and process ownership', () => {
  it('pins Node, both compiled entries and exact selected shell', async () => {
    const { adapter, fs } = setup();
    const result = await adapter.preflight('cmd');
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') return;
    expect(result.value).toMatchObject({
      execPath: node,
      supervisorFile:
        'C:\\PkgSteward\\dist\\npm-runner\\native-session\\native-console-supervisor.js',
      bridgeFile:
        'C:\\PkgSteward\\dist\\npm-runner\\native-session\\native-console-entry.js',
      shellFile: 'C:\\Windows\\System32\\cmd.exe',
      shellArgs: ['/d'],
    });
    expect(fs.lstat).toHaveBeenCalledTimes(8);
    expect(await adapter.revalidate(result.value)).toBe(true);
    fs.lstat.mockResolvedValue({ ...setup().stat, ino: 8 });
    expect(await adapter.revalidate(result.value)).toBe(false);
  });
  it('rejects symlinks and realpath substitutions', async () => {
    const { adapter, fs, stat } = setup();
    fs.lstat.mockResolvedValue({ ...stat, isSymbolicLink: () => true });
    expect(await adapter.preflight('cmd')).toEqual({ status: 'unavailable' });
    fs.lstat.mockResolvedValue(stat);
    fs.realpath.mockResolvedValue('C:\\attacker\\node.exe');
    expect(await adapter.preflight('cmd')).toEqual({ status: 'unavailable' });
  });
  it('captures executable path and parent and rejects duplicate or missing metadata', async () => {
    const { adapter, capture } = setup();
    capture.mockResolvedValue({ status: 'ok', processes: [processInfo(10)] });
    expect(await adapter.capture(10, node, 1)).toEqual({
      status: 'ok',
      identity: {
        pid: 10,
        creationTime: created,
        executablePath: node,
        parentPid: 1,
      },
    });
    expect(await adapter.capture(10, node, 2)).toEqual({ status: 'unknown' });
    capture.mockResolvedValue({
      status: 'ok',
      processes: [processInfo(10), processInfo(10)],
    });
    expect(await adapter.capture(10, node, 1)).toEqual({ status: 'unknown' });
    capture.mockResolvedValue({
      status: 'ok',
      processes: [{ ...processInfo(10), executablePath: null }],
    });
    expect(await adapter.capture(10, node, 1)).toEqual({ status: 'unknown' });
  });
  it('discovers orphan children from absent unretired seeds; retired seeds are excluded', async () => {
    const { adapter, capture } = setup();
    const root = {
      ...processInfo(10),
      executablePath: node,
      creationTime: created,
      parentPid: 1,
    };
    capture.mockResolvedValue({
      status: 'ok',
      processes: [
        processInfo(10),
        processInfo(11, 10),
        { ...processInfo(20), creationTime: '2026-11-17T00:00:01.000Z' },
        processInfo(21, 20),
      ],
    });
    const result = await adapter.descendants([root], []);
    expect(result.status).toBe('ok');
    if (result.status === 'ok')
      expect(result.identities.map((id) => id.pid)).toEqual([11]);
    capture.mockResolvedValue({
      status: 'ok',
      processes: [processInfo(11, 10)],
    });
    expect(await adapter.descendants([root], [])).toEqual({
      status: 'ok',
      identities: [
        { pid: 11, parentPid: 10, creationTime: created, executablePath: node },
      ],
    });
    expect(await adapter.descendants([], [])).toEqual({
      status: 'ok',
      identities: [],
    });
    expect(await adapter.verifyGone([])).toBe('verified');
  });
  it('never sends reused unrelated identities to the kill primitive', async () => {
    const { adapter, capture, processes } = setup();
    const identity = {
      pid: 10,
      creationTime: created,
      executablePath: node,
      parentPid: 1,
    };
    capture.mockResolvedValue({
      status: 'ok',
      processes: [
        { ...processInfo(10), creationTime: '2026-11-17T00:00:02.000Z' },
      ],
    });
    expect(await adapter.descendants([identity], [])).toEqual({
      status: 'unknown',
    });
    expect(await adapter.stopTree([identity], [])).toBe('unconfirmed');
    expect(processes.stopTree).not.toHaveBeenCalled();
  });
  it('probes Node and compiled entries independently of either selected shell', async () => {
    const { adapter, fs } = setup();
    fs.lstat.mockImplementation((file: string) =>
      /cmd.exe|powershell.exe/i.test(file)
        ? Promise.reject(new Error('missing shell'))
        : Promise.resolve(setup().stat),
    );
    expect(await adapter.capability()).toBe(true);
    expect(await adapter.preflight('cmd')).toEqual({ status: 'unavailable' });
    expect(await adapter.preflight('powershell')).toEqual({
      status: 'unavailable',
    });
  });

  describe('packaged api/dist native console layout and fail-closed probes', () => {
    const packagedInstallDir = 'C:\\PkgSteward';
    const monorepoSupervisor =
      'C:\\PkgSteward\\dist\\npm-runner\\native-session\\native-console-supervisor.js';
    const monorepoEntry =
      'C:\\PkgSteward\\dist\\npm-runner\\native-session\\native-console-entry.js';
    const packagedSupervisor =
      'C:\\PkgSteward\\api\\dist\\npm-runner\\native-session\\native-console-supervisor.js';
    const packagedEntry =
      'C:\\PkgSteward\\api\\dist\\npm-runner\\native-session\\native-console-entry.js';

    function setupPackaged(overrides?: {
      monorepoMissingCode?: 'ENOENT' | 'ENOTDIR';
      statByPath?: Record<string, Partial<ReturnType<typeof setup>['stat']>>;
      errorByPath?: Record<string, Error>;
      realpathByPath?: Record<string, string>;
    }) {
      const base = setup();
      const missingCode = overrides?.monorepoMissingCode ?? 'ENOENT';
      const defaultErrors: Record<string, Error> = {
        [monorepoSupervisor]: Object.assign(new Error(missingCode), {
          code: missingCode,
        }),
        [monorepoEntry]: Object.assign(new Error(missingCode), {
          code: missingCode,
        }),
        ...overrides?.errorByPath,
      };
      const statOverrides = overrides?.statByPath ?? {};
      const realpathOverrides = overrides?.realpathByPath ?? {};

      base.fs.lstat.mockImplementation((file: string) => {
        if (file in statOverrides) {
          return Promise.resolve({ ...base.stat, ...statOverrides[file] });
        }
        if (file in defaultErrors) {
          return Promise.reject(defaultErrors[file]);
        }
        return Promise.resolve(base.stat);
      });
      base.fs.realpath.mockImplementation((file: string) => {
        if (file in realpathOverrides) {
          return Promise.resolve(realpathOverrides[file]);
        }
        return Promise.resolve(file);
      });

      const adapter = createWindowsNativeConsole({
        fs: base.fs as unknown as IRunnerFs,
        snapshot: { capture: base.capture },
        processes: base.processes,
        platform: 'win32',
        execPath: node,
        systemRoot: 'C:\\Windows',
        appInstallDir: packagedInstallDir,
      });

      return { ...base, adapter };
    }

    it.each(['ENOENT', 'ENOTDIR'] as const)(
      'resolves api/dist entries when dist entries fail with %s',
      async (missingCode) => {
        const { adapter, fs, stat } = setupPackaged({
          monorepoMissingCode: missingCode,
        });
        await expect(adapter.capability()).resolves.toBe(true);

        const cmdPreflight = await adapter.preflight('cmd');
        expect(cmdPreflight.status).toBe('ok');
        if (cmdPreflight.status !== 'ok') return;
        expect(cmdPreflight.value).toMatchObject({
          execPath: node,
          supervisorFile: packagedSupervisor,
          bridgeFile: packagedEntry,
          shellFile: 'C:\\Windows\\System32\\cmd.exe',
          shellArgs: ['/d'],
        });
        await expect(adapter.revalidate(cmdPreflight.value)).resolves.toBe(
          true,
        );

        fs.lstat.mockImplementation((file: string) =>
          file === packagedSupervisor
            ? Promise.resolve({ ...stat, ino: 99 })
            : Promise.resolve(stat),
        );
        await expect(adapter.revalidate(cmdPreflight.value)).resolves.toBe(
          false,
        );

        const psPreflight = await setupPackaged({
          monorepoMissingCode: missingCode,
        }).adapter.preflight('powershell');
        expect(psPreflight.status).toBe('ok');
        if (psPreflight.status !== 'ok') return;
        expect(psPreflight.value).toMatchObject({
          supervisorFile: packagedSupervisor,
          bridgeFile: packagedEntry,
          shellFile:
            'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
          shellArgs: ['-NoLogo', '-NoProfile'],
        });
      },
    );

    it('fails closed without fallback when dist supervisor is a symlink or fails realpath', async () => {
      const symlinkCase = setupPackaged({
        errorByPath: {},
        statByPath: {
          [monorepoSupervisor]: { isSymbolicLink: () => true },
        },
      });
      await expect(symlinkCase.adapter.capability()).resolves.toBe(false);
      await expect(symlinkCase.adapter.preflight('cmd')).resolves.toEqual({
        status: 'unavailable',
      });
      expect(symlinkCase.fs.lstat).not.toHaveBeenCalledWith(packagedSupervisor);

      const realpathCase = setupPackaged({
        statByPath: {
          [monorepoSupervisor]: {},
        },
        realpathByPath: {
          [monorepoSupervisor]: 'C:\\attacker\\native-console-supervisor.js',
        },
      });
      await expect(realpathCase.adapter.capability()).resolves.toBe(false);
      await expect(realpathCase.adapter.preflight('cmd')).resolves.toEqual({
        status: 'unavailable',
      });
      expect(realpathCase.fs.lstat).not.toHaveBeenCalledWith(
        packagedSupervisor,
      );
    });

    it('fails closed without fallback on partial or invalid dist layout', async () => {
      const entryOnly = setupPackaged({
        statByPath: {
          [monorepoEntry]: {},
        },
      });
      await expect(entryOnly.adapter.capability()).resolves.toBe(false);
      await expect(entryOnly.adapter.preflight('cmd')).resolves.toEqual({
        status: 'unavailable',
      });
      expect(entryOnly.fs.lstat).not.toHaveBeenCalledWith(packagedSupervisor);

      const supervisorOnly = setupPackaged({
        statByPath: {
          [monorepoSupervisor]: {},
        },
      });
      await expect(supervisorOnly.adapter.capability()).resolves.toBe(false);
      await expect(supervisorOnly.adapter.preflight('cmd')).resolves.toEqual({
        status: 'unavailable',
      });
      expect(supervisorOnly.fs.lstat).not.toHaveBeenCalledWith(
        packagedSupervisor,
      );

      const symlinkEntry = setupPackaged({
        statByPath: {
          [monorepoSupervisor]: {},
          [monorepoEntry]: { isSymbolicLink: () => true },
        },
      });
      await expect(symlinkEntry.adapter.capability()).resolves.toBe(false);
      await expect(symlinkEntry.adapter.preflight('cmd')).resolves.toEqual({
        status: 'unavailable',
      });
      expect(symlinkEntry.fs.lstat).not.toHaveBeenCalledWith(
        packagedSupervisor,
      );
    });

    it('fails closed without fallback when dist entry disappears mid-probe during realpath', async () => {
      const { adapter, fs, stat } = setupPackaged({
        statByPath: {
          [monorepoSupervisor]: {},
        },
      });
      fs.realpath.mockImplementation((file: string) =>
        file === monorepoSupervisor
          ? Promise.reject(
              Object.assign(new Error('ENOENT'), { code: 'ENOENT' }),
            )
          : Promise.resolve(file),
      );
      await expect(adapter.capability()).resolves.toBe(false);
      await expect(adapter.preflight('cmd')).resolves.toEqual({
        status: 'unavailable',
      });
      expect(fs.lstat).not.toHaveBeenCalledWith(packagedSupervisor);
      void stat;
    });

    it('fails closed without fallback when lstat throws a non-missing error (e.g. EACCES)', async () => {
      const { adapter } = setupPackaged({
        errorByPath: {
          [monorepoSupervisor]: Object.assign(new Error('EACCES'), {
            code: 'EACCES',
          }),
        },
      });
      await expect(adapter.capability()).resolves.toBe(false);
      await expect(adapter.preflight('cmd')).resolves.toEqual({
        status: 'unavailable',
      });
    });

    it('fails closed when api/dist entries are symlinks or fail realpath', async () => {
      const symlinkApi = setupPackaged({
        statByPath: {
          [packagedEntry]: { isSymbolicLink: () => true },
        },
      });
      await expect(symlinkApi.adapter.capability()).resolves.toBe(false);
      await expect(symlinkApi.adapter.preflight('cmd')).resolves.toEqual({
        status: 'unavailable',
      });

      const realpathApi = setupPackaged({
        realpathByPath: {
          [packagedSupervisor]: 'C:\\attacker\\native-console-supervisor.js',
        },
      });
      await expect(realpathApi.adapter.capability()).resolves.toBe(false);
      await expect(realpathApi.adapter.preflight('cmd')).resolves.toEqual({
        status: 'unavailable',
      });
    });
  });
});
