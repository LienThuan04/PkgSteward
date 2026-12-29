import { posix } from 'node:path';
import type { IRunnerFs } from '@/core/toolchain/interfaces/toolchain.types';
import type { IGlobalDirectoryAccess } from '@/global-packages/discovery/global-location';

// TEST fixture only; keeps all POSIX path & stat simulation in memory.
export interface IPosixTestEntry {
  text?: string;
  bytes?: Uint8Array;
  link?: boolean;
  real?: string;
  target?: string;
  directory?: boolean;
  uid?: number;
  writable?: boolean;
}

export type PosixMemoryFs = IRunnerFs &
  IGlobalDirectoryAccess & {
    readlink(path: string): Promise<string>;
    access(path: string, mode?: number): Promise<void>;
  };

export function posixMemoryFs(options: { currentUid?: number } = {}) {
  const currentUid = options.currentUid ?? 1000;
  const entries = new Map<string, IPosixTestEntry>();
  const key = (path: string) => posix.resolve(path);
  const ensureDir = (dir: string, uid = currentUid, writable = true) => {
    let cursor = key(dir);
    while (!entries.has(cursor)) {
      entries.set(cursor, { directory: true, uid, writable });
      const parent = posix.dirname(cursor);
      if (parent === cursor) break;
      cursor = parent;
    }
  };
  ensureDir('/', 0, false);

  const get = (path: string): IPosixTestEntry => {
    const value = entries.get(key(path));
    if (value) return value;
    throw Object.assign(new Error(`ENOENT: ${path}`), { code: 'ENOENT' });
  };
  const bytesOf = (entry: IPosixTestEntry) =>
    Buffer.from(entry.bytes ?? Buffer.from(entry.text ?? ''));
  let inodeSeq = 100;
  const inodes = new Map<string, number>();
  const inodeFor = (resolvedPath: string): number => {
    let id = inodes.get(resolvedPath);
    if (id === undefined) {
      inodeSeq += 1;
      id = inodeSeq;
      inodes.set(resolvedPath, id);
    }
    return id;
  };
  const statFor = (resolvedPath: string, entry: IPosixTestEntry) => ({
    size: bytesOf(entry).byteLength,
    dev: 1,
    ino: inodeFor(resolvedPath),
    mtimeMs: 1,
    ctimeMs: 1,
    uid: entry.uid ?? currentUid,
    isFile: () => !entry.directory && !entry.link,
    isDirectory: () => !!entry.directory && !entry.link,
    isSymbolicLink: () => !!entry.link,
  });

  const lstat = jest
    .fn<ReturnType<IRunnerFs['lstat']>, Parameters<IRunnerFs['lstat']>>()
    .mockImplementation((path) => {
      const resolved = key(path);
      return Promise.resolve(statFor(resolved, get(resolved)));
    });
  const realpath = jest
    .fn<ReturnType<IRunnerFs['realpath']>, Parameters<IRunnerFs['realpath']>>()
    .mockImplementation((path) => {
      const resolved = key(path);
      const entry = get(resolved);
      return Promise.resolve(entry.real ? key(entry.real) : resolved);
    });
  const open = jest
    .fn<ReturnType<IRunnerFs['open']>, Parameters<IRunnerFs['open']>>()
    .mockImplementation((path) => {
      const resolved = key(path);
      const entry = get(resolved);
      return Promise.resolve({
        stat: () => Promise.resolve(statFor(resolved, entry)),
        async *readChunks(signal: AbortSignal) {
          await Promise.resolve();
          signal.throwIfAborted();
          yield bytesOf(entry);
        },
        close: () => Promise.resolve(),
      });
    });
  const readdir = jest.fn((dirPath: string): Promise<string[]> => {
    const resolved = key(dirPath);
    const dirEntry = get(resolved);
    if (!dirEntry.directory) {
      return Promise.reject(
        Object.assign(new Error(`ENOTDIR: ${dirPath}`), { code: 'ENOTDIR' }),
      );
    }
    const children = new Set<string>();
    const prefix = resolved === '/' ? '/' : `${resolved}/`;
    for (const candidate of entries.keys()) {
      if (!candidate.startsWith(prefix) || candidate === resolved) continue;
      const rest = candidate.slice(prefix.length);
      const first = rest.split('/')[0];
      if (first) children.add(first);
    }
    return Promise.resolve([...children].sort());
  });
  const readlink = jest.fn((linkPath: string): Promise<string> => {
    const resolved = key(linkPath);
    const entry = get(resolved);
    if (!entry.link) {
      return Promise.reject(
        Object.assign(new Error(`EINVAL: ${linkPath}`), { code: 'EINVAL' }),
      );
    }
    return Promise.resolve(entry.target ?? entry.real ?? resolved);
  });
  const access = jest.fn((targetPath: string): Promise<void> => {
    const resolved = key(targetPath);
    const entry = get(resolved);
    if (entry.writable === false) {
      return Promise.reject(
        Object.assign(new Error(`EACCES: ${targetPath}`), { code: 'EACCES' }),
      );
    }
    return Promise.resolve();
  });

  const readChunks = async function* (
    filePath: string,
    signal: AbortSignal,
  ): AsyncGenerator<Uint8Array> {
    await Promise.resolve();
    signal.throwIfAborted();
    yield bytesOf(get(key(filePath)));
  };

  const fs: PosixMemoryFs = {
    lstat,
    realpath,
    open,
    readChunks,
    readdir,
    readlink,
    access,
  };

  const put = (filePath: string, entry: IPosixTestEntry) => {
    const resolved = key(filePath);
    entries.set(resolved, entry);
    ensureDir(posix.dirname(resolved), entry.uid ?? currentUid, entry.writable);
  };
  const putDir = (
    dirPath: string,
    opts: { uid?: number; writable?: boolean } = {},
  ) => {
    entries.set(key(dirPath), {
      directory: true,
      uid: opts.uid ?? currentUid,
      writable: opts.writable ?? true,
    });
    ensureDir(posix.dirname(key(dirPath)), currentUid, true);
  };

  const removeTree = (targetPath: string) => {
    const resolved = key(targetPath);
    entries.delete(resolved);
    const prefix = resolved === '/' ? '/' : `${resolved}/`;
    for (const candidate of [...entries.keys()]) {
      if (candidate.startsWith(prefix)) entries.delete(candidate);
    }
  };

  return {
    fs,
    put,
    putDir,
    removeTree,
    entries,
    lstat,
    realpath,
    open,
    readdir,
    readlink,
    access,
  };
}
