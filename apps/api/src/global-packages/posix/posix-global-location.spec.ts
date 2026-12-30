import 'reflect-metadata';
import { posix } from 'node:path';
import type {
  GlobalProbeSpawn,
  IGlobalResolvedLocation,
  IGlobalTool,
} from '@/global-packages/interfaces/global-packages.runtime';
import {
  assertPosixLocationsDistinct,
  buildPosixManualCommands,
  createPosixProbeSpawn,
  discoverPosixGlobalLocation,
  isReadOnlySystemPrefix,
  isSupportedGlobalPlatform,
  resolvePosixGlobalProbeCwd,
  resolvePosixYarnTool,
} from '@/global-packages/posix/posix-global-location';
import { posixMemoryFs } from '@/global-packages/__fixtures__/posix-adapters';

describe('POSIX global platform & read-only prefix guards', () => {
  it('allows win32, linux, darwin and rejects unsupported platforms', () => {
    expect(isSupportedGlobalPlatform('win32')).toBe(true);
    expect(isSupportedGlobalPlatform('linux')).toBe(true);
    expect(isSupportedGlobalPlatform('darwin')).toBe(true);
    expect(isSupportedGlobalPlatform('freebsd')).toBe(false);
    expect(isSupportedGlobalPlatform('aix')).toBe(false);
  });

  it('classifies system global prefixes as read-only while keeping Homebrew and user paths writable candidates', () => {
    expect(isReadOnlySystemPrefix('/usr')).toBe(true);
    expect(isReadOnlySystemPrefix('/usr/local')).toBe(true);
    expect(isReadOnlySystemPrefix('/usr/local/lib/node_modules')).toBe(true);
    expect(isReadOnlySystemPrefix('/opt/local')).toBe(true);
    expect(isReadOnlySystemPrefix('/System')).toBe(true);
    expect(isReadOnlySystemPrefix('/Library/Application Support')).toBe(true);
    expect(isReadOnlySystemPrefix('/opt/homebrew')).toBe(false);
    expect(
      isReadOnlySystemPrefix('/home/dev/.nvm/versions/node/v24.19.0'),
    ).toBe(false);
    expect(isReadOnlySystemPrefix('/home/dev/.local/share/pnpm')).toBe(false);
  });

  it('builds copyable manual commands without sudo', () => {
    for (const manager of ['npm', 'pnpm', 'yarn'] as const) {
      const cmds = buildPosixManualCommands(manager);
      expect(cmds.install).not.toMatch(/\bsudo\b/i);
      expect(cmds.change).not.toMatch(/\bsudo\b/i);
      expect(cmds.remove).not.toMatch(/\bsudo\b/i);
    }
    expect(buildPosixManualCommands('npm').install).toContain('npm install -g');
    expect(buildPosixManualCommands('pnpm').remove).toContain('pnpm remove -g');
    expect(buildPosixManualCommands('yarn').install).toContain(
      'yarn global add',
    );
  });

  it('resolves external cache cwd and uses TMPDIR when cache sits inside app tree', () => {
    expect(
      resolvePosixGlobalProbeCwd({
        paths: {
          cacheDir: '/home/dev/.cache/pkgsteward',
          appInstallDir: '/opt/pkgsteward/apps/api',
          sourceCheckoutDir: null,
          appRootDir: '/opt/pkgsteward',
          portableBaseDir: null,
        },
        environment: {},
        pid: 77,
      }),
    ).toBe('/home/dev/.cache/pkgsteward/global-packages-cwd');

    expect(
      resolvePosixGlobalProbeCwd({
        paths: {
          cacheDir: '/repo/PkgSteward/data/cache',
          appInstallDir: '/repo/PkgSteward/apps/api',
          sourceCheckoutDir: '/repo/PkgSteward',
          appRootDir: '/repo/PkgSteward',
          portableBaseDir: null,
        },
        environment: { TMPDIR: '/tmp' },
        pid: 77,
      }),
    ).toBe('/tmp/pkgsteward-global-cwd-77');

    expect(() =>
      resolvePosixGlobalProbeCwd({
        paths: {
          cacheDir: '/repo/PkgSteward/data/cache',
          appInstallDir: '/repo/PkgSteward/apps/api',
          sourceCheckoutDir: '/repo/PkgSteward',
          appRootDir: '/repo/PkgSteward',
          portableBaseDir: null,
        },
        environment: { TMPDIR: '/repo/PkgSteward/tmp' },
        pid: 77,
      }),
    ).toThrow();
  });
});

describe('resolvePosixYarnTool', () => {
  it('resolves Yarn 1.22.22 behind symlinked bin and rejects Berry 4.x', async () => {
    const mem = posixMemoryFs();
    const node = '/home/dev/.nvm/versions/node/v24.19.0/bin/node';
    const yarnDir = '/opt/homebrew/Cellar/yarn/1.22.22/libexec';
    mem.put(node, { text: 'node-bin' });
    mem.put('/opt/homebrew/bin/yarn', {
      link: true,
      real: `${yarnDir}/bin/yarn.js`,
    });
    mem.put(`${yarnDir}/package.json`, {
      text: JSON.stringify({
        name: 'yarn',
        version: '1.22.22',
        bin: { yarn: 'bin/yarn.js' },
      }),
    });
    mem.put(`${yarnDir}/bin/yarn.js`, { text: '// yarn1' });

    const tool = await resolvePosixYarnTool(
      {
        platform: 'posix',
        execPath: node,
        env: { PATH: '/workspace/proj/bin:/opt/homebrew/bin' },
        signal: new AbortController().signal,
        projectPaths: ['/workspace/proj'],
      },
      mem.fs,
    );
    expect(tool).toMatchObject({
      manager: 'yarn',
      version: '1.22.22',
      file: node,
      entry: `${yarnDir}/bin/yarn.js`,
      packageDir: yarnDir,
    });

    const memBerry = posixMemoryFs();
    memBerry.put(node, { text: 'node-bin' });
    memBerry.put('/opt/homebrew/bin/yarn', {
      link: true,
      real: '/opt/homebrew/lib/node_modules/yarn/bin/yarn.js',
    });
    memBerry.put('/opt/homebrew/lib/node_modules/yarn/package.json', {
      text: JSON.stringify({
        name: 'yarn',
        version: '4.5.0',
        bin: { yarn: 'bin/yarn.js' },
      }),
    });
    memBerry.put('/opt/homebrew/lib/node_modules/yarn/bin/yarn.js', {
      text: '// berry',
    });

    await expect(
      resolvePosixYarnTool(
        {
          platform: 'posix',
          execPath: node,
          env: { PATH: '/opt/homebrew/bin' },
          signal: new AbortController().signal,
          projectPaths: [],
        },
        memBerry.fs,
      ),
    ).rejects.toMatchObject({
      details: { reason: 'TOOL_VERSION_MISMATCH' },
    });
  });
});

describe('discoverPosixGlobalLocation', () => {
  const setupNvmNodeNpm = (
    mem: ReturnType<typeof posixMemoryFs>,
    prefixDir = '/home/dev/.nvm/versions/node/v24.19.0',
  ) => {
    const node = posix.join(prefixDir, 'bin', 'node');
    const npmPkg = posix.join(prefixDir, 'lib', 'node_modules', 'npm');
    mem.put(node, { text: 'node' });
    mem.put(posix.join(npmPkg, 'package.json'), {
      text: JSON.stringify({
        name: 'npm',
        version: '11.17.0',
        bin: { npm: 'bin/npm-cli.js' },
      }),
    });
    mem.put(posix.join(npmPkg, 'bin', 'npm-cli.js'), { text: '// npm-cli' });
    return { node, npmPkg };
  };

  it('discovers writable user-owned nvm npm prefix without read-only block', async () => {
    const mem = posixMemoryFs({ currentUid: 1000 });
    const nvmPrefix = '/home/dev/.nvm/versions/node/v24.19.0';
    const { node } = setupNvmNodeNpm(mem, nvmPrefix);
    mem.putDir(posix.join(nvmPrefix, 'lib', 'node_modules'), { uid: 1000 });
    mem.putDir(posix.join(nvmPrefix, 'bin'), { uid: 1000 });

    const spawn: GlobalProbeSpawn = jest.fn(() =>
      Promise.resolve({
        stdout: Buffer.from(`${nvmPrefix}\n`),
        stderr: Buffer.alloc(0),
        exitCode: 0,
        terminationVerified: true,
      }),
    );

    const loc = await discoverPosixGlobalLocation('npm', {
      platform: 'linux',
      fs: mem.fs,
      environment: {
        HOME: '/home/dev',
        PATH: posix.dirname(node),
      },
      execPath: node,
      paths: {
        cacheDir: '/home/dev/.cache/pkgsteward',
        appInstallDir: '/opt/pkgsteward/apps/api',
        sourceCheckoutDir: null,
        dataDir: '/home/dev/.local/share/pkgsteward',
      },
      scannedProjectPaths: [],
      signal: new AbortController().signal,
      spawn,
      makeDirectory: () => Promise.resolve(),
      getuid: () => 1000,
    });

    expect(loc.globalRoot).toBe(`${nvmPrefix}/lib/node_modules`);
    expect(loc.binDir).toBe(`${nvmPrefix}/bin`);
    expect(loc.posix).toEqual({
      platform: 'linux',
      readOnly: false,
      readOnlyReason: null,
      manualCommands: null,
      prefixOwnerUid: 1000,
      yarnGlobalDir: null,
    });
  });

  it('marks /usr/local npm prefix as read-only SYSTEM_PREFIX_READ_ONLY with manualCommands', async () => {
    const mem = posixMemoryFs({ currentUid: 1000 });
    const { node } = setupNvmNodeNpm(mem, '/usr/local');
    mem.putDir('/usr/local/lib/node_modules', { uid: 0, writable: false });

    const spawn: GlobalProbeSpawn = jest.fn(() =>
      Promise.resolve({
        stdout: Buffer.from('/usr/local\n'),
        stderr: Buffer.alloc(0),
        exitCode: 0,
        terminationVerified: true,
      }),
    );

    const loc = await discoverPosixGlobalLocation('npm', {
      platform: 'linux',
      fs: mem.fs,
      environment: { HOME: '/home/dev', PATH: '/usr/local/bin' },
      execPath: node,
      paths: {
        cacheDir: '/home/dev/.cache/pkgsteward',
        appInstallDir: '/opt/pkgsteward/apps/api',
        sourceCheckoutDir: null,
        dataDir: '/home/dev/.local/share/pkgsteward',
      },
      scannedProjectPaths: [],
      signal: new AbortController().signal,
      spawn,
      makeDirectory: () => Promise.resolve(),
      getuid: () => 1000,
    });

    expect(loc.posix).toMatchObject({
      platform: 'linux',
      readOnly: true,
      readOnlyReason: 'SYSTEM_PREFIX_READ_ONLY',
    });
    expect(loc.posix?.manualCommands?.install).toContain('npm install -g');
    expect(loc.posix?.manualCommands?.change).toContain('npm install -g');
    expect(loc.posix?.manualCommands?.remove).toContain('npm uninstall -g');
  });

  it('treats /opt/homebrew as read-only when root-owned uid=0 for non-root user and writable when user-owned', async () => {
    const brewRoot = '/opt/homebrew';
    const memOwnedByRoot = posixMemoryFs({ currentUid: 501 });
    const { node } = setupNvmNodeNpm(memOwnedByRoot, brewRoot);
    memOwnedByRoot.putDir(`${brewRoot}/lib/node_modules`, {
      uid: 0,
      writable: true,
    });
    memOwnedByRoot.putDir(`${brewRoot}/bin`, { uid: 0, writable: true });

    const spawn: GlobalProbeSpawn = jest.fn(() =>
      Promise.resolve({
        stdout: Buffer.from(`${brewRoot}\n`),
        stderr: Buffer.alloc(0),
        exitCode: 0,
        terminationVerified: true,
      }),
    );

    const roLoc = await discoverPosixGlobalLocation('npm', {
      platform: 'darwin',
      fs: memOwnedByRoot.fs,
      environment: { HOME: '/Users/dev', PATH: `${brewRoot}/bin` },
      execPath: node,
      paths: {
        cacheDir: '/Users/dev/Library/Caches/pkgsteward',
        appInstallDir: '/Applications/PkgSteward/apps/api',
        sourceCheckoutDir: null,
        dataDir: '/Users/dev/Library/Application Support/pkgsteward',
      },
      scannedProjectPaths: [],
      signal: new AbortController().signal,
      spawn,
      makeDirectory: () => Promise.resolve(),
      getuid: () => 501,
    });
    expect(roLoc.posix?.readOnly).toBe(true);
    expect(roLoc.posix?.readOnlyReason).toBe('SYSTEM_PREFIX_READ_ONLY');

    const memUserOwned = posixMemoryFs({ currentUid: 501 });
    setupNvmNodeNpm(memUserOwned, brewRoot);
    memUserOwned.putDir(`${brewRoot}/lib/node_modules`, {
      uid: 501,
      writable: true,
    });
    memUserOwned.putDir(`${brewRoot}/bin`, { uid: 501, writable: true });

    const rwLoc = await discoverPosixGlobalLocation('npm', {
      platform: 'darwin',
      fs: memUserOwned.fs,
      environment: { HOME: '/Users/dev', PATH: `${brewRoot}/bin` },
      execPath: node,
      paths: {
        cacheDir: '/Users/dev/Library/Caches/pkgsteward',
        appInstallDir: '/Applications/PkgSteward/apps/api',
        sourceCheckoutDir: null,
        dataDir: '/Users/dev/Library/Application Support/pkgsteward',
      },
      scannedProjectPaths: [],
      signal: new AbortController().signal,
      spawn,
      makeDirectory: () => Promise.resolve(),
      getuid: () => 501,
    });
    expect(rwLoc.posix?.readOnly).toBe(false);
    expect(rwLoc.posix?.readOnlyReason).toBeNull();
  });

  it('discovers pnpm global layout on darwin and linux', async () => {
    const mem = posixMemoryFs({ currentUid: 501 });
    const node = '/usr/local/bin/node';
    const pnpmPkg = '/Users/dev/Library/pnpm/node_modules/pnpm';
    mem.put(node, { text: 'node' });
    mem.put('/Users/dev/Library/pnpm/pnpm', {
      link: true,
      real: `${pnpmPkg}/bin/pnpm.mjs`,
    });
    mem.put(`${pnpmPkg}/package.json`, {
      text: JSON.stringify({
        name: 'pnpm',
        version: '11.22.0',
        bin: { pnpm: 'bin/pnpm.mjs' },
      }),
    });
    mem.put(`${pnpmPkg}/bin/pnpm.mjs`, { text: '// pnpm' });
    mem.putDir('/Users/dev/Library/pnpm/global/5/node_modules', {
      uid: 501,
    });

    const loc = await discoverPosixGlobalLocation('pnpm', {
      platform: 'darwin',
      fs: mem.fs,
      environment: {
        HOME: '/Users/dev',
        PATH: '/Users/dev/Library/pnpm:/usr/local/bin',
      },
      execPath: node,
      paths: {
        cacheDir: '/Users/dev/.cache/pkgsteward',
        appInstallDir: '/Applications/PkgSteward/apps/api',
        sourceCheckoutDir: null,
        dataDir: '/Users/dev/.local/share/pkgsteward',
      },
      scannedProjectPaths: [],
      signal: new AbortController().signal,
      spawn: jest.fn(),
      makeDirectory: () => Promise.resolve(),
      getuid: () => 501,
    });

    expect(loc.globalDir).toBe('/Users/dev/Library/pnpm/global');
    expect(loc.globalRoot).toBe(
      '/Users/dev/Library/pnpm/global/5/node_modules',
    );
    expect(loc.binDir).toBe('/Users/dev/Library/pnpm');
    expect(loc.posix?.readOnly).toBe(false);
  });

  it('prefers pnpm v11 isolated global root and bin subdirectory on POSIX for pnpm 11 and 12 when present', async () => {
    const mem = posixMemoryFs({ currentUid: 1000 });
    const node = '/usr/local/bin/node';
    const pnpmPkg = '/home/dev/.local/share/pnpm/node_modules/pnpm';
    mem.put(node, { text: 'node' });
    mem.putDir('/home/dev/.local/share/pnpm/bin', { uid: 1000 });
    mem.put('/home/dev/.local/share/pnpm/bin/pnpm', {
      link: true,
      real: `${pnpmPkg}/bin/pnpm.mjs`,
    });
    mem.put(`${pnpmPkg}/package.json`, {
      text: JSON.stringify({
        name: 'pnpm',
        version: '12.21.0',
        bin: { pnpm: 'bin/pnpm.mjs' },
      }),
    });
    mem.put(`${pnpmPkg}/bin/pnpm.mjs`, { text: '// pnpm' });
    mem.putDir('/home/dev/.local/share/pnpm/global/v11/abc-hash/node_modules', {
      uid: 1000,
    });

    const loc = await discoverPosixGlobalLocation('pnpm', {
      platform: 'linux',
      fs: mem.fs,
      environment: {
        HOME: '/home/dev',
        PATH: '/home/dev/.local/share/pnpm/bin:/usr/local/bin',
      },
      execPath: node,
      paths: {
        cacheDir: '/home/dev/.cache/pkgsteward',
        appInstallDir: '/opt/pkgsteward/apps/api',
        sourceCheckoutDir: null,
        dataDir: '/home/dev/.local/share/pkgsteward',
      },
      scannedProjectPaths: [],
      signal: new AbortController().signal,
      spawn: jest.fn(),
      makeDirectory: () => Promise.resolve(),
      getuid: () => 1000,
    });

    expect(loc.globalDir).toBe('/home/dev/.local/share/pnpm/global');
    expect(loc.globalRoot).toBe('/home/dev/.local/share/pnpm/global/v11');
    expect(loc.binDir).toBe('/home/dev/.local/share/pnpm/bin');
    expect(loc.posix?.readOnly).toBe(false);
  });

  it('discovers yarn 1.x POSIX global location with XDG_CONFIG_HOME', async () => {
    const mem = posixMemoryFs({ currentUid: 1000 });
    const node = '/home/dev/.nvm/versions/node/v24.19.0/bin/node';
    const yarnPkg =
      '/home/dev/.nvm/versions/node/v24.19.0/lib/node_modules/yarn';
    mem.put(node, { text: 'node' });
    mem.put('/home/dev/.nvm/versions/node/v24.19.0/bin/yarn', {
      link: true,
      real: `${yarnPkg}/bin/yarn.js`,
    });
    mem.put(`${yarnPkg}/package.json`, {
      text: JSON.stringify({
        name: 'yarn',
        version: '1.22.22',
        bin: { yarn: 'bin/yarn.js' },
      }),
    });
    mem.put(`${yarnPkg}/bin/yarn.js`, { text: '// yarn' });
    mem.putDir('/home/dev/.xdg/yarn/global/node_modules', { uid: 1000 });

    const loc = await discoverPosixGlobalLocation('yarn', {
      platform: 'linux',
      fs: mem.fs,
      environment: {
        HOME: '/home/dev',
        XDG_CONFIG_HOME: '/home/dev/.xdg',
        PATH: '/home/dev/.nvm/versions/node/v24.19.0/bin',
      },
      execPath: node,
      paths: {
        cacheDir: '/home/dev/.cache/pkgsteward',
        appInstallDir: '/opt/pkgsteward/apps/api',
        sourceCheckoutDir: null,
        dataDir: '/home/dev/.local/share/pkgsteward',
      },
      scannedProjectPaths: [],
      signal: new AbortController().signal,
      spawn: jest.fn(),
      makeDirectory: () => Promise.resolve(),
      getuid: () => 1000,
    });

    expect(loc.globalRoot).toBe('/home/dev/.xdg/yarn/global/node_modules');
    expect(loc.posix?.yarnGlobalDir).toBe('/home/dev/.xdg/yarn/global');
    expect(loc.posix?.readOnly).toBe(false);
  });

  it('launches POSIX probe processes with detached process groups via createPosixProbeSpawn', async () => {
    const tool: IGlobalTool = {
      manager: 'npm',
      version: '11.17.0',
      file: '/home/dev/.nvm/versions/node/v24.19.0/bin/node',
      entry:
        '/home/dev/.nvm/versions/node/v24.19.0/lib/node_modules/npm/bin/npm-cli.js',
      packageDir: '/home/dev/.nvm/versions/node/v24.19.0/lib/node_modules/npm',
      identities: [],
    };
    const launch = jest.fn(() => ({
      pid: 12345,
      settled: Promise.resolve({
        exitCode: 0,
        signal: null,
        termination: 'verified' as const,
        outputTruncated: false,
        failureCode: null,
      }),
      stop: () => Promise.resolve('verified' as const),
    }));
    const spawn = createPosixProbeSpawn(
      tool,
      {
        processes: {
          capture: () => Promise.resolve({ status: 'unknown' as const }),
          descendants: () => Promise.resolve({ status: 'unknown' as const }),
          stopTree: () => Promise.resolve('attempted' as const),
          verifyGone: () => Promise.resolve('verified' as const),
        },
        clock: {
          now: Date.now,
          setTimeout: (cb, ms) => setTimeout(cb, ms),
          clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
        },
      },
      { launch },
    );

    const res = await spawn(
      tool.file,
      [tool.entry!, 'config', 'get', 'prefix'],
      {
        cwd: '/tmp/pkgsteward-global-cwd-10',
        env: { HOME: '/home/dev' },
        signal: new AbortController().signal,
        timeout: 5000,
        maxBuffer: { stdout: 1024, stderr: 1024 },
        shell: false,
        extendEnv: false,
        stdin: 'ignore',
        encoding: 'buffer',
        reject: false,
      },
    );

    expect(res.terminationVerified).toBe(true);
    expect(launch).toHaveBeenCalledWith(
      expect.any(Object),
      expect.any(Object),
      expect.any(Object),
      expect.objectContaining({ detached: true }),
    );
  });

  it('allows shared read-only /usr/local/bin across managers while blocking shared writable dirs', () => {
    const baseMeta = {
      platform: 'linux' as const,
      readOnly: true,
      readOnlyReason: 'SYSTEM_PREFIX_READ_ONLY' as const,
      manualCommands: buildPosixManualCommands('npm'),
    };
    const makeLoc = (
      manager: 'npm' | 'yarn',
      globalRoot: string,
      binDir: string,
      readOnly: boolean,
    ): IGlobalResolvedLocation => ({
      manager,
      tool: {
        manager,
        version: manager === 'npm' ? '11.17.0' : '1.22.22',
        file: '/usr/local/bin/node',
        entry: '/usr/local/lib/node_modules/npm/bin/npm-cli.js',
        packageDir: '/usr/local/lib/node_modules/npm',
        identities: [],
      },
      prefix: '/usr/local',
      globalDir: null,
      globalRoot,
      binDir,
      cacheDir: null,
      storeDir: null,
      userConfig: '/home/dev/.npmrc',
      globalConfig: '/usr/local/etc/npmrc',
      configIdentities: [],
      cwd: '/tmp/cwd',
      protectedPaths: [],
      posix: {
        ...baseMeta,
        readOnly,
        readOnlyReason: readOnly ? 'SYSTEM_PREFIX_READ_ONLY' : null,
      },
    });

    expect(() =>
      assertPosixLocationsDistinct([
        makeLoc('npm', '/usr/local/lib/node_modules', '/usr/local/bin', true),
        makeLoc(
          'yarn',
          '/home/dev/.config/yarn/global/node_modules',
          '/usr/local/bin',
          false,
        ),
      ]),
    ).not.toThrow();

    expect(() =>
      assertPosixLocationsDistinct([
        makeLoc(
          'npm',
          '/home/dev/.npm-global/lib/node_modules',
          '/home/dev/bin',
          false,
        ),
        makeLoc(
          'yarn',
          '/home/dev/.config/yarn/global/node_modules',
          '/home/dev/bin',
          false,
        ),
      ]),
    ).toThrow();
  });
});
