import {
  probeAllNodeManagers,
  probeShellNodeVersion,
  type IProbeExecOptions,
  type ProbeExecRunner,
} from '@/node-runtime/probes/node-manager.probe';

describe('node-manager.probe', () => {
  it('detects nvm-windows, fnm, and volta using strictly read-only execa arguments', async () => {
    const calls: Array<{
      file: string;
      args: readonly string[];
      options: IProbeExecOptions;
    }> = [];

    const runner: ProbeExecRunner = (file, args, options) => {
      calls.push({ file, args, options });
      if (file === 'nvm') {
        return Promise.resolve({
          exitCode: 0,
          stdout:
            '  * 24.19.0 (Currently using 64-bit executable)\r\n    22.18.0\r\n',
          failed: false,
          timedOut: false,
        });
      }
      if (file === 'fnm') {
        return Promise.resolve({
          exitCode: 0,
          stdout: '* v22.18.0 default\n* v20.18.1\n',
          failed: false,
          timedOut: false,
        });
      }
      if (file === 'volta') {
        return Promise.resolve({
          exitCode: 0,
          stdout: 'runtime node@24.19.0 (default)\n',
          failed: false,
          timedOut: false,
        });
      }
      return Promise.resolve({
        exitCode: 1,
        stdout: '',
        failed: true,
        timedOut: false,
      });
    };

    const result = await probeAllNodeManagers(runner, { platform: 'win32' });

    expect(calls).toEqual([
      {
        file: 'nvm',
        args: ['list'],
        options: {
          shell: false,
          windowsHide: true,
          timeout: 5_000,
          reject: false,
        },
      },
      {
        file: 'fnm',
        args: ['list'],
        options: {
          shell: false,
          windowsHide: true,
          timeout: 5_000,
          reject: false,
        },
      },
      {
        file: 'volta',
        args: ['list', 'node'],
        options: {
          shell: false,
          windowsHide: true,
          timeout: 5_000,
          reject: false,
        },
      },
    ]);

    expect(result).toEqual([
      {
        id: 'nvm-windows',
        label: 'nvm-windows',
        detected: true,
        activeVersion: '24.19.0',
        installedVersions: ['24.19.0', '22.18.0'],
      },
      {
        id: 'fnm',
        label: 'fnm',
        detected: true,
        activeVersion: '22.18.0',
        installedVersions: ['22.18.0', '20.18.1'],
      },
      {
        id: 'volta',
        label: 'Volta',
        detected: true,
        activeVersion: '24.19.0',
        installedVersions: ['24.19.0'],
      },
    ]);
  });

  it('marks manager detected with empty versions when nvm reports no installations recognized', async () => {
    const runner: ProbeExecRunner = (file) => {
      if (file === 'nvm') {
        return Promise.resolve({
          exitCode: 0,
          stdout: 'No installations recognized.\r\n',
          failed: false,
          timedOut: false,
        });
      }
      return Promise.resolve({
        exitCode: undefined,
        stdout: '',
        failed: true,
        timedOut: false,
      });
    };

    const result = await probeAllNodeManagers(runner, { platform: 'win32' });

    expect(result[0]).toEqual({
      id: 'nvm-windows',
      label: 'nvm-windows',
      detected: true,
      activeVersion: null,
      installedVersions: [],
    });
    expect(result[1].detected).toBe(false);
    expect(result[2].detected).toBe(false);
  });

  it('degrades gracefully when probe runner rejects or times out', async () => {
    const runner: ProbeExecRunner = (file) => {
      if (file === 'nvm') {
        return Promise.reject(new Error('ENOENT'));
      }
      if (file === 'fnm') {
        return Promise.resolve({
          exitCode: undefined,
          stdout: '* v22.18.0',
          failed: true,
          timedOut: true,
        });
      }
      return Promise.resolve({
        exitCode: 1,
        stdout: 'not found',
        failed: true,
        timedOut: false,
      });
    };

    const result = await probeAllNodeManagers(runner, { platform: 'win32' });

    expect(result).toEqual([
      {
        id: 'nvm-windows',
        label: 'nvm-windows',
        detected: false,
        activeVersion: null,
        installedVersions: [],
      },
      {
        id: 'fnm',
        label: 'fnm',
        detected: false,
        activeVersion: null,
        installedVersions: [],
      },
      {
        id: 'volta',
        label: 'Volta',
        detected: false,
        activeVersion: null,
        installedVersions: [],
      },
    ]);
  });

  it('probes active shell node -v safely and returns valid semver or null', async () => {
    const calls: Array<{
      file: string;
      args: readonly string[];
      options: IProbeExecOptions;
    }> = [];
    const okRunner: ProbeExecRunner = (file, args, options) => {
      calls.push({ file, args, options });
      return Promise.resolve({
        exitCode: 0,
        stdout: '\uFEFFv24.14.1\r\n',
        failed: false,
        timedOut: false,
      });
    };

    await expect(probeShellNodeVersion(okRunner)).resolves.toBe('24.14.1');
    expect(calls).toEqual([
      {
        file: 'node',
        args: ['-v'],
        options: {
          shell: false,
          windowsHide: true,
          timeout: 5_000,
          reject: false,
        },
      },
    ]);

    for (const bad of [
      () =>
        Promise.resolve({
          exitCode: 0,
          stdout: 'not-a-version',
          failed: false,
          timedOut: false,
        }),
      () =>
        Promise.resolve({
          exitCode: 1,
          stdout: 'v24.14.1',
          failed: true,
          timedOut: false,
        }),
      () =>
        Promise.resolve({
          exitCode: undefined,
          stdout: 'v24.14.1',
          failed: true,
          timedOut: true,
        }),
      () => Promise.reject(new Error('ENOENT')),
    ]) {
      await expect(probeShellNodeVersion(bad)).resolves.toBeNull();
    }
  });

  it('probes POSIX managers (fs-only nvm, fnm, volta, mise, asdf) on linux/darwin without spawning nvm', async () => {
    const cliFiles: string[] = [];
    const runner: ProbeExecRunner = (file) => {
      cliFiles.push(file);
      if (file === 'mise') {
        return Promise.resolve({
          exitCode: 0,
          stdout: JSON.stringify([
            { version: '22.18.0', installed: true, active: true },
          ]),
          failed: false,
          timedOut: false,
        });
      }
      if (file === 'asdf') {
        return Promise.resolve({
          exitCode: 0,
          stdout: '*20.18.1\n',
          failed: false,
          timedOut: false,
        });
      }
      return Promise.resolve({
        exitCode: 1,
        stdout: '',
        failed: true,
        timedOut: false,
      });
    };

    const result = await probeAllNodeManagers(runner, {
      platform: 'linux',
      env: { HOME: '/home/dev', NVM_DIR: '/home/dev/.nvm' },
      execPath: '/home/dev/.nvm/versions/node/v24.19.0/bin/node',
      nvmFs: {
        lstat: (p) => {
          const isVersionDir =
            p === '/home/dev/.nvm' ||
            p === '/home/dev/.nvm/versions' ||
            p === '/home/dev/.nvm/versions/node' ||
            p === '/home/dev/.nvm/versions/node/v24.19.0';
          if (isVersionDir) {
            return Promise.resolve({
              size: 0,
              isDirectory: () => true,
              isFile: () => false,
              isSymbolicLink: () => false,
            });
          }
          return Promise.reject(
            Object.assign(new Error('ENOENT'), { code: 'ENOENT' }),
          );
        },
        readdir: (p) =>
          p === '/home/dev/.nvm/versions/node'
            ? Promise.resolve(['v24.19.0'])
            : Promise.reject(
                Object.assign(new Error('ENOENT'), { code: 'ENOENT' }),
              ),
        readFile: () =>
          Promise.reject(
            Object.assign(new Error('ENOENT'), { code: 'ENOENT' }),
          ),
      },
    });

    expect(cliFiles).toEqual(['fnm', 'volta', 'mise', 'asdf']);
    expect(cliFiles).not.toContain('nvm');
    expect(result).toEqual([
      {
        id: 'nvm',
        label: 'nvm',
        detected: true,
        activeVersion: '24.19.0',
        installedVersions: ['24.19.0'],
      },
      {
        id: 'fnm',
        label: 'fnm',
        detected: false,
        activeVersion: null,
        installedVersions: [],
      },
      {
        id: 'volta',
        label: 'Volta',
        detected: false,
        activeVersion: null,
        installedVersions: [],
      },
      {
        id: 'mise',
        label: 'mise',
        detected: true,
        activeVersion: '22.18.0',
        installedVersions: ['22.18.0'],
      },
      {
        id: 'asdf',
        label: 'asdf',
        detected: true,
        activeVersion: '20.18.1',
        installedVersions: ['20.18.1'],
      },
    ]);
  });
});
