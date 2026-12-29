import {
  POSIX_CLI_MANAGER_PROBES,
  probePosixNvm,
  type IPosixNvmFs,
} from '@/node-runtime/probes/posix-node-managers.probe';

const makeNvmFs = (
  entries: Record<
    string,
    { dir?: boolean; link?: boolean; text?: string; size?: number }
  >,
): IPosixNvmFs => {
  const norm = (p: string) => p.replace(/\/+$/, '') || '/';
  return {
    lstat: jest.fn((targetPath: string) => {
      const entry = entries[norm(targetPath)];
      if (!entry) {
        return Promise.reject(
          Object.assign(new Error(`ENOENT: ${targetPath}`), { code: 'ENOENT' }),
        );
      }
      return Promise.resolve({
        size: entry.size ?? Buffer.byteLength(entry.text ?? ''),
        isDirectory: () => !!entry.dir && !entry.link,
        isFile: () => !entry.dir && !entry.link,
        isSymbolicLink: () => !!entry.link,
      });
    }),
    readdir: jest.fn((dirPath: string) => {
      const prefix = `${norm(dirPath)}/`;
      const entry = entries[norm(dirPath)];
      if (!entry?.dir || entry.link) {
        return Promise.reject(
          Object.assign(new Error(`ENOENT: ${dirPath}`), { code: 'ENOENT' }),
        );
      }
      const names = new Set<string>();
      for (const candidate of Object.keys(entries)) {
        if (!candidate.startsWith(prefix)) continue;
        const first = candidate.slice(prefix.length).split('/')[0];
        if (first) names.add(first);
      }
      return Promise.resolve([...names].sort());
    }),
    readFile: jest.fn((filePath: string) => {
      const entry = entries[norm(filePath)];
      if (!entry || entry.dir || entry.link) {
        return Promise.reject(
          Object.assign(new Error(`ENOENT: ${filePath}`), { code: 'ENOENT' }),
        );
      }
      return Promise.resolve(entry.text ?? '');
    }),
  };
};

describe('probePosixNvm (filesystem-only, no shell sourcing)', () => {
  it('reads $NVM_DIR versions/node and alias/default + lts aliases cleanly without spawning shell', async () => {
    const fs = makeNvmFs({
      '/home/dev/.nvm': { dir: true },
      '/home/dev/.nvm/nvm.sh': { text: 'should never be executed' },
      '/home/dev/.nvm/versions': { dir: true },
      '/home/dev/.nvm/versions/node': { dir: true },
      '/home/dev/.nvm/versions/node/v20.18.1': { dir: true },
      '/home/dev/.nvm/versions/node/v22.18.0': { dir: true },
      '/home/dev/.nvm/versions/node/v24.19.0': { dir: true },
      '/home/dev/.nvm/versions/node/v99.0.0-link': { dir: true, link: true },
      '/home/dev/.nvm/alias': { dir: true },
      '/home/dev/.nvm/alias/default': { text: 'lts/*\n' },
      '/home/dev/.nvm/alias/lts': { dir: true },
      '/home/dev/.nvm/alias/lts/*': { text: 'lts/jod\n' },
      '/home/dev/.nvm/alias/lts/jod': { text: 'v22\n' },
    });

    const result = await probePosixNvm({
      env: { HOME: '/home/dev', NVM_DIR: '/home/dev/.nvm' },
      execPath: '/usr/bin/node',
      fs,
    });

    expect(result).toEqual({
      id: 'nvm',
      label: 'nvm',
      detected: true,
      activeVersion: '22.18.0',
      installedVersions: ['24.19.0', '22.18.0', '20.18.1'],
    });
  });

  it('prefers active execPath version inside $NVM_DIR over alias/default and skips symlinked alias files', async () => {
    const fs = makeNvmFs({
      '/home/dev/.xdg/nvm': { dir: true },
      '/home/dev/.xdg/nvm/versions': { dir: true },
      '/home/dev/.xdg/nvm/versions/node': { dir: true },
      '/home/dev/.xdg/nvm/versions/node/v24.19.0': { dir: true },
      '/home/dev/.xdg/nvm/versions/node/v20.18.1': { dir: true },
      '/home/dev/.xdg/nvm/alias': { dir: true },
      '/home/dev/.xdg/nvm/alias/default': { link: true, text: '20.18.1' },
    });

    const result = await probePosixNvm({
      env: { HOME: '/home/dev', XDG_CONFIG_HOME: '/home/dev/.xdg' },
      execPath: '/home/dev/.xdg/nvm/versions/node/v24.19.0/bin/node',
      fs,
    });

    expect(result).toEqual({
      id: 'nvm',
      label: 'nvm',
      detected: true,
      activeVersion: '24.19.0',
      installedVersions: ['24.19.0', '20.18.1'],
    });
  });

  it('returns undetected when nvm directory is absent or symlinked', async () => {
    const missing = await probePosixNvm({
      env: { HOME: '/home/dev' },
      fs: makeNvmFs({}),
    });
    expect(missing).toEqual({
      id: 'nvm',
      label: 'nvm',
      detected: false,
      activeVersion: null,
      installedVersions: [],
    });

    const symlinked = await probePosixNvm({
      env: { NVM_DIR: '/home/dev/.nvm' },
      fs: makeNvmFs({ '/home/dev/.nvm': { dir: true, link: true } }),
    });
    expect(symlinked.detected).toBe(false);
  });

  it('falls back to $HOME/.nvm when $XDG_CONFIG_HOME/nvm does not exist', async () => {
    const fs = makeNvmFs({
      '/home/dev/.nvm': { dir: true },
      '/home/dev/.nvm/versions': { dir: true },
      '/home/dev/.nvm/versions/node': { dir: true },
      '/home/dev/.nvm/versions/node/v22.18.0': { dir: true },
    });
    const res = await probePosixNvm({
      env: { HOME: '/home/dev', XDG_CONFIG_HOME: '/home/dev/.config' },
      execPath: '/usr/bin/node',
      fs,
    });
    expect(res).toEqual({
      id: 'nvm',
      label: 'nvm',
      detected: true,
      activeVersion: null,
      installedVersions: ['22.18.0'],
    });
  });

  it('defines safe non-shell POSIX CLI probes for fnm, volta, mise, and asdf', () => {
    expect(POSIX_CLI_MANAGER_PROBES.map((item) => item.id)).toEqual([
      'fnm',
      'volta',
      'mise',
      'asdf',
    ]);
  });
});
