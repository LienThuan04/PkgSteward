import 'reflect-metadata';
import type { IGlobalResolvedLocation } from '@/global-packages/interfaces/global-packages.runtime';
import { buildPosixGlobalCommand } from '@/global-packages/posix/posix-global-command';

const makePosixLocation = (
  manager: 'npm' | 'pnpm' | 'yarn',
  readOnly = false,
): IGlobalResolvedLocation => {
  const prefix = '/home/dev/.nvm/versions/node/v24.19.0';
  const node = `${prefix}/bin/node`;
  return {
    manager,
    tool: {
      manager,
      version:
        manager === 'npm'
          ? '11.17.0'
          : manager === 'pnpm'
            ? '11.22.0'
            : '1.22.22',
      file: node,
      entry:
        manager === 'npm'
          ? `${prefix}/lib/node_modules/npm/bin/npm-cli.js`
          : manager === 'pnpm'
            ? '/home/dev/.local/share/pnpm/node_modules/pnpm/bin/pnpm.mjs'
            : `${prefix}/lib/node_modules/yarn/bin/yarn.js`,
      packageDir:
        manager === 'npm'
          ? `${prefix}/lib/node_modules/npm`
          : manager === 'pnpm'
            ? '/home/dev/.local/share/pnpm/node_modules/pnpm'
            : `${prefix}/lib/node_modules/yarn`,
      identities: [],
    },
    prefix: manager === 'npm' ? prefix : null,
    globalDir: manager === 'pnpm' ? '/home/dev/.local/share/pnpm/global' : null,
    globalRoot:
      manager === 'npm'
        ? `${prefix}/lib/node_modules`
        : manager === 'pnpm'
          ? '/home/dev/.local/share/pnpm/global/5/node_modules'
          : '/home/dev/.config/yarn/global/node_modules',
    binDir:
      manager === 'npm'
        ? `${prefix}/bin`
        : manager === 'pnpm'
          ? '/home/dev/.local/share/pnpm'
          : '/home/dev/.yarn/bin',
    cacheDir: '/home/dev/.cache/pm',
    storeDir: null,
    userConfig: '/home/dev/.npmrc',
    globalConfig: `${prefix}/etc/npmrc`,
    configIdentities: [],
    cwd: '/home/dev/.cache/pkgsteward/global-packages-cwd',
    protectedPaths: [prefix],
    posix: {
      platform: 'linux',
      readOnly,
      readOnlyReason: readOnly ? 'SYSTEM_PREFIX_READ_ONLY' : null,
      manualCommands: readOnly
        ? {
            install: 'npm install -g <package>@<version>',
            change: 'npm install -g <package>@<version>',
            remove: 'npm uninstall -g <package>',
          }
        : null,
      prefixOwnerUid: readOnly ? 0 : 1000,
      yarnGlobalDir:
        manager === 'yarn' ? '/home/dev/.config/yarn/global' : null,
    },
  };
};

const expectReason = (fn: () => unknown, reason: string): void => {
  let caught: unknown;
  try {
    fn();
  } catch (error) {
    caught = error;
  }
  expect(caught).toMatchObject({ details: { reason } });
};

describe('buildPosixGlobalCommand', () => {
  it('refuses SYSTEM_PREFIX_READ_ONLY when readOnly is true and never constructs sudo', () => {
    for (const action of ['install', 'change', 'remove'] as const) {
      expectReason(
        () =>
          buildPosixGlobalCommand({
            location: makePosixLocation('npm', true),
            environment: { HOME: '/home/dev', PATH: '/usr/local/bin' },
            action,
            packageName: 'tsx',
            exactVersion: action === 'remove' ? null : '4.19.2',
            publicRegistry: true,
          }),
        'SYSTEM_PREFIX_READ_ONLY',
      );
    }
  });

  it('refuses repair action and private registries on write actions', () => {
    expectReason(
      () =>
        buildPosixGlobalCommand({
          location: makePosixLocation('npm'),
          environment: { HOME: '/home/dev', PATH: '/usr/bin' },
          action: 'repair',
          packageName: 'npm',
          exactVersion: null,
          publicRegistry: false,
        }),
      'INVALID_PACKAGE_SPEC',
    );

    expectReason(
      () =>
        buildPosixGlobalCommand({
          location: makePosixLocation('npm'),
          environment: { HOME: '/home/dev', PATH: '/usr/bin' },
          action: 'install',
          packageName: 'tsx',
          exactVersion: '4.19.2',
          publicRegistry: false,
        }),
      'REGISTRY_CONFIG_UNSUPPORTED',
    );
  });

  it('builds isolated non-shell argv and strips auth tokens for npm, pnpm, and yarn', () => {
    const noisyEnv = {
      HOME: '/home/dev',
      PATH: '/home/dev/.nvm/versions/node/v24.19.0/bin:/usr/bin',
      NODE_AUTH_TOKEN: 'secret-token',
      YARN_NPM_AUTH_TOKEN: 'secret-yarn',
      PNPM_HOME: '/wrong/pnpm',
      npm_config_registry: 'https://override.example',
    };

    const npmCmd = buildPosixGlobalCommand({
      location: makePosixLocation('npm'),
      environment: noisyEnv,
      action: 'install',
      packageName: 'tsx',
      exactVersion: '4.19.2',
      publicRegistry: true,
    });
    expect(npmCmd.file).toBe('/home/dev/.nvm/versions/node/v24.19.0/bin/node');
    expect(npmCmd.args).toContain('tsx@4.19.2');
    expect(npmCmd.args).toContain('--global');
    expect(npmCmd.env.NODE_AUTH_TOKEN).toBeUndefined();
    expect(npmCmd.env.YARN_NPM_AUTH_TOKEN).toBeUndefined();

    const pnpmCmd = buildPosixGlobalCommand({
      location: makePosixLocation('pnpm'),
      environment: noisyEnv,
      action: 'remove',
      packageName: 'tsx',
      exactVersion: null,
      publicRegistry: true,
    });
    expect(pnpmCmd.args).toContain('--dir');
    expect(pnpmCmd.args).toContain('--pm-on-fail=warn');
    expect(pnpmCmd.args).toContain('remove');
    expect(pnpmCmd.args).toContain('--global-dir');
    expect(pnpmCmd.args).not.toContain('--global-bin-dir');
    expect(pnpmCmd.args.indexOf('remove')).toBeLessThan(
      pnpmCmd.args.indexOf('--global-dir'),
    );
    expect(pnpmCmd.env.PNPM_HOME).toBe('/home/dev/.local/share/pnpm');
    expect(pnpmCmd.env.pnpm_config_global_dir).toBe(
      '/home/dev/.local/share/pnpm/global',
    );

    const pnpm10Loc = makePosixLocation('pnpm');
    pnpm10Loc.tool.version = '10.34.9';
    const pnpm10Cmd = buildPosixGlobalCommand({
      location: pnpm10Loc,
      environment: noisyEnv,
      action: 'install',
      packageName: 'tsx',
      exactVersion: '4.19.2',
      publicRegistry: true,
    });
    expect(pnpm10Cmd.args).toContain(
      '--config.manage-package-manager-versions=false',
    );
    expect(pnpm10Cmd.args.indexOf('add')).toBeLessThan(
      pnpm10Cmd.args.indexOf('--global-dir'),
    );
    expect(pnpm10Cmd.args.indexOf('--global-bin-dir')).toBeGreaterThan(
      pnpm10Cmd.args.indexOf('add'),
    );

    const badPnpm9Loc = makePosixLocation('pnpm');
    badPnpm9Loc.tool.version = '9.15.9';
    expectReason(
      () =>
        buildPosixGlobalCommand({
          location: badPnpm9Loc,
          environment: noisyEnv,
          action: 'install',
          packageName: 'tsx',
          exactVersion: '4.19.2',
          publicRegistry: true,
        }),
      'TOOL_VERSION_MISMATCH',
    );

    const badNpmLoc = makePosixLocation('npm');
    badNpmLoc.tool.version = '8.19.4';
    expectReason(
      () =>
        buildPosixGlobalCommand({
          location: badNpmLoc,
          environment: noisyEnv,
          action: 'install',
          packageName: 'tsx',
          exactVersion: '4.19.2',
          publicRegistry: true,
        }),
      'TOOL_VERSION_MISMATCH',
    );

    const preNpmLoc = makePosixLocation('npm');
    preNpmLoc.tool.version = '12.0.0-pre.1';
    expectReason(
      () =>
        buildPosixGlobalCommand({
          location: preNpmLoc,
          environment: noisyEnv,
          action: 'install',
          packageName: 'tsx',
          exactVersion: '4.19.2',
          publicRegistry: true,
        }),
      'TOOL_VERSION_MISMATCH',
    );

    const npm9Loc = makePosixLocation('npm');
    npm9Loc.tool.version = '9.9.4';
    expect(
      buildPosixGlobalCommand({
        location: npm9Loc,
        environment: noisyEnv,
        action: 'install',
        packageName: 'tsx',
        exactVersion: '4.19.2',
        publicRegistry: true,
      }).args,
    ).toContain('tsx@4.19.2');

    const yarnCmd = buildPosixGlobalCommand({
      location: makePosixLocation('yarn'),
      environment: {
        ...noisyEnv,
        PREFIX: '/evil/override',
        BAD_NL: 'line1\nline2',
      },
      action: 'install',
      packageName: 'tsx',
      exactVersion: '4.19.2',
      publicRegistry: true,
    });
    expect(yarnCmd.args).toEqual(
      expect.arrayContaining([
        'global',
        'add',
        '--global-folder',
        '/home/dev/.config/yarn/global',
        '--cache-folder',
        '/home/dev/.cache/pm',
        '--non-interactive',
        '--',
        'tsx@4.19.2',
      ]),
    );
    expect(yarnCmd.env.YARN_GLOBAL_FOLDER).toBe(
      '/home/dev/.config/yarn/global',
    );
    expect(yarnCmd.env.YARN_CACHE_FOLDER).toBe('/home/dev/.cache/pm');
    expect(yarnCmd.env.PREFIX).toBeUndefined();
    expect(yarnCmd.env.BAD_NL).toBeUndefined();
    expect(yarnCmd.env.NODE_AUTH_TOKEN).toBeUndefined();
  });
});
