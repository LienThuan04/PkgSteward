import 'reflect-metadata';
import { posix } from 'node:path';
import type { IGlobalResolvedLocation } from '@/global-packages/interfaces/global-packages.runtime';
import { readPosixGlobalInventory } from '@/global-packages/posix/posix-global-inventory';
import { posixMemoryFs } from '@/global-packages/__fixtures__/posix-adapters';

const baseLocation = (): IGlobalResolvedLocation => ({
  manager: 'npm',
  tool: {
    manager: 'npm',
    version: '11.17.0',
    file: '/home/dev/.nvm/versions/node/v24.19.0/bin/node',
    entry:
      '/home/dev/.nvm/versions/node/v24.19.0/lib/node_modules/npm/bin/npm-cli.js',
    packageDir: '/home/dev/.nvm/versions/node/v24.19.0/lib/node_modules/npm',
    identities: [],
  },
  prefix: '/home/dev/.nvm/versions/node/v24.19.0',
  globalDir: null,
  globalRoot: '/home/dev/.nvm/versions/node/v24.19.0/lib/node_modules',
  binDir: '/home/dev/.nvm/versions/node/v24.19.0/bin',
  cacheDir: '/home/dev/.npm',
  storeDir: null,
  userConfig: '/home/dev/.npmrc',
  globalConfig: '/home/dev/.nvm/versions/node/v24.19.0/etc/npmrc',
  configIdentities: [],
  cwd: '/home/dev/.cache/pkgsteward/global-packages-cwd',
  protectedPaths: [
    '/home/dev/.nvm/versions/node/v24.19.0/lib/node_modules/npm',
    '/opt/pkgsteward',
  ],
  posix: {
    platform: 'linux',
    readOnly: false,
    readOnlyReason: null,
    manualCommands: null,
    prefixOwnerUid: 1000,
    yarnGlobalDir: null,
  },
});

describe('readPosixGlobalInventory', () => {
  it('returns an empty inventory cleanly when globalRoot does not exist', async () => {
    const mem = posixMemoryFs();
    const res = await readPosixGlobalInventory(baseLocation(), {
      fs: mem.fs,
      environment: {},
      signal: new AbortController().signal,
    });
    expect(res).toEqual({
      packages: [],
      facts: [],
      binOwners: [],
      ownershipComplete: true,
    });
  });

  it('enumerates unscoped and scoped packages, maps symlinked bin owners, and enforces protected/linked states', async () => {
    const mem = posixMemoryFs();
    const loc = baseLocation();

    // Protected bundled npm
    mem.put(posix.join(loc.globalRoot, 'npm', 'package.json'), {
      text: JSON.stringify({
        name: 'npm',
        version: '11.17.0',
        bin: { npm: 'bin/npm-cli.js' },
      }),
    });

    // Manageable unscoped package
    mem.put(posix.join(loc.globalRoot, 'tsx', 'package.json'), {
      text: JSON.stringify({
        name: 'tsx',
        version: '4.19.2',
        bin: { tsx: 'dist/cli.mjs' },
      }),
    });
    mem.put(posix.join(loc.globalRoot, 'tsx', 'dist', 'cli.mjs'), {
      text: '#!/usr/bin/env node\n',
    });
    mem.put(posix.join(loc.binDir, 'tsx'), {
      link: true,
      real: posix.join(loc.globalRoot, 'tsx', 'dist', 'cli.mjs'),
    });

    // Manageable scoped package
    mem.put(posix.join(loc.globalRoot, '@nestjs', 'cli', 'package.json'), {
      text: JSON.stringify({
        name: '@nestjs/cli',
        version: '11.0.5',
        bin: { nest: 'bin/nest.js' },
      }),
    });
    mem.put(posix.join(loc.globalRoot, '@nestjs', 'cli', 'bin', 'nest.js'), {
      text: '// nest',
    });
    mem.put(posix.join(loc.binDir, 'nest'), {
      link: true,
      real: posix.join(loc.globalRoot, '@nestjs', 'cli', 'bin', 'nest.js'),
    });

    // Linked global package (symlink inside globalRoot)
    mem.put(posix.join(loc.globalRoot, 'my-local-link'), {
      link: true,
      real: '/workspace/my-local-link',
    });

    // Corrupt manifest
    mem.put(posix.join(loc.globalRoot, 'broken-pkg', 'package.json'), {
      text: '{bad-json',
    });

    const result = await readPosixGlobalInventory(loc, {
      fs: mem.fs,
      environment: {},
      signal: new AbortController().signal,
    });

    expect(result.ownershipComplete).toBe(true);
    expect(result.packages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'npm',
          status: 'protected',
          reason: 'PROTECTED_PACKAGE',
        }),
        expect.objectContaining({
          name: 'tsx',
          version: '4.19.2',
          status: 'manageable',
          reason: null,
        }),
        expect.objectContaining({
          name: '@nestjs/cli',
          version: '11.0.5',
          status: 'manageable',
          reason: null,
        }),
        expect.objectContaining({
          name: 'my-local-link',
          status: 'linked',
          reason: 'LINKED_PACKAGE',
        }),
        expect.objectContaining({
          name: 'broken-pkg',
          status: 'invalid',
          reason: 'INVENTORY_FAILED',
        }),
      ]),
    );
    expect(result.binOwners).toEqual(
      expect.arrayContaining([
        { name: 'tsx', owner: 'tsx' },
        { name: 'nest', owner: '@nestjs/cli' },
      ]),
    );
  });

  it('refuses non-POSIX locations cleanly', async () => {
    const mem = posixMemoryFs();
    const loc = baseLocation();
    delete loc.posix;
    await expect(
      readPosixGlobalInventory(loc, {
        fs: mem.fs,
        environment: {},
        signal: new AbortController().signal,
      }),
    ).rejects.toMatchObject({ details: { reason: 'CONFIG_UNSUPPORTED' } });
  });

  it('normalizes ./ bin targets, resolves pnpm internal .pnpm links, and keeps external links unmanageable', async () => {
    const mem = posixMemoryFs();
    const pnpmRoot = '/home/dev/.local/share/pnpm/global/5/node_modules';
    const loc: IGlobalResolvedLocation = {
      ...baseLocation(),
      manager: 'pnpm',
      prefix: null,
      globalDir: '/home/dev/.local/share/pnpm/global',
      globalRoot: pnpmRoot,
      binDir: '/home/dev/.local/share/pnpm',
    };

    const virtualPkg = posix.join(
      pnpmRoot,
      '.pnpm',
      'tsx@4.19.2',
      'node_modules',
      'tsx',
    );
    mem.put(posix.join(virtualPkg, 'package.json'), {
      text: JSON.stringify({
        name: 'tsx',
        version: '4.19.2',
        bin: { tsx: './dist/cli.mjs' },
      }),
    });
    mem.put(posix.join(virtualPkg, 'dist', 'cli.mjs'), { text: '// tsx' });
    mem.put(posix.join(pnpmRoot, 'tsx'), {
      link: true,
      real: virtualPkg,
    });
    mem.put(posix.join(pnpmRoot, 'external-link'), {
      link: true,
      real: '/workspace/external-link',
    });

    const result = await readPosixGlobalInventory(loc, {
      fs: mem.fs,
      environment: {},
      signal: new AbortController().signal,
    });

    expect(result.packages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'tsx',
          version: '4.19.2',
          status: 'manageable',
          bins: [{ name: 'tsx', target: 'dist/cli.mjs' }],
        }),
        expect.objectContaining({
          name: 'external-link',
          status: 'linked',
          reason: 'LINKED_PACKAGE',
        }),
      ]),
    );
  });

  it('enumerates pnpm v11/v12 isolated hash subdirectories under global/v11 cleanly', async () => {
    const mem = posixMemoryFs();
    const v11Root = '/home/dev/.local/share/pnpm/global/v11';
    const binDir = '/home/dev/.local/share/pnpm/bin';
    const loc: IGlobalResolvedLocation = {
      ...baseLocation(),
      manager: 'pnpm',
      tool: {
        manager: 'pnpm',
        version: '11.22.0',
        file: '/home/dev/.nvm/versions/node/v24.19.0/bin/node',
        entry: '/home/dev/.local/share/pnpm/node_modules/pnpm/bin/pnpm.mjs',
        packageDir: '/home/dev/.local/share/pnpm/node_modules/pnpm',
        identities: [],
      },
      prefix: null,
      globalDir: '/home/dev/.local/share/pnpm/global',
      globalRoot: v11Root,
      binDir,
    };

    const installNm = posix.join(v11Root, '1a2b-3c4d-0001', 'node_modules');
    const virtualTsx = posix.join(
      installNm,
      '.pnpm',
      'tsx@4.19.2',
      'node_modules',
      'tsx',
    );
    mem.put(posix.join(virtualTsx, 'package.json'), {
      text: JSON.stringify({
        name: 'tsx',
        version: '4.19.2',
        bin: { tsx: 'dist/cli.mjs' },
      }),
    });
    mem.put(posix.join(virtualTsx, 'dist', 'cli.mjs'), { text: '// tsx' });
    mem.put(posix.join(installNm, 'tsx'), { link: true, real: virtualTsx });
    mem.put(posix.join(binDir, 'tsx'), {
      link: true,
      real: posix.join(virtualTsx, 'dist', 'cli.mjs'),
    });

    const installScopedNm = posix.join(
      v11Root,
      '1a2b-3c4d-0002',
      'node_modules',
    );
    const virtualNest = posix.join(
      installScopedNm,
      '.pnpm',
      '@nestjs+cli@11.0.5',
      'node_modules',
      '@nestjs',
      'cli',
    );
    mem.put(posix.join(virtualNest, 'package.json'), {
      text: JSON.stringify({
        name: '@nestjs/cli',
        version: '11.0.5',
        bin: { nest: 'bin/nest.js' },
      }),
    });
    mem.put(posix.join(virtualNest, 'bin', 'nest.js'), { text: '// nest' });
    mem.put(posix.join(installScopedNm, '@nestjs', 'cli'), {
      link: true,
      real: virtualNest,
    });
    mem.put(posix.join(binDir, 'nest'), {
      link: true,
      real: posix.join(virtualNest, 'bin', 'nest.js'),
    });

    const result = await readPosixGlobalInventory(loc, {
      fs: mem.fs,
      environment: {},
      signal: new AbortController().signal,
    });

    expect(result.packages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'tsx',
          version: '4.19.2',
          status: 'manageable',
        }),
        expect.objectContaining({
          name: '@nestjs/cli',
          version: '11.0.5',
          status: 'manageable',
        }),
      ]),
    );
    expect(result.binOwners).toEqual(
      expect.arrayContaining([
        { name: 'nest', owner: '@nestjs/cli' },
        { name: 'tsx', owner: 'tsx' },
      ]),
    );
  });
});
