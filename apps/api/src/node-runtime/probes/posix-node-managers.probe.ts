import { lstat, readdir, readFile } from 'node:fs/promises';
import { posix } from 'node:path';
import * as semver from 'semver';
import { isFullyQualifiedPath, isSameOrInside } from '@/common/utils/path.util';
import type {
  INodeManagerInfo,
  NodeManagerId,
} from '@/node-runtime/interfaces/node-runtime.types';
import {
  parseAsdfListNodejs,
  parseFnmList,
  parseMiseLsNodeJson,
  parseVoltaListNode,
  resolvePosixNvmAlias,
  sortUniqueSemver,
  type IParsedManagerVersions,
} from '@/node-runtime/parsers/node-version.parser';

const ALIAS_MAX_BYTES = 256;

export interface IPosixNvmStat {
  size: number;
  isDirectory(): boolean;
  isFile(): boolean;
  isSymbolicLink(): boolean;
}

export interface IPosixNvmFs {
  lstat(path: string): Promise<IPosixNvmStat>;
  readdir(path: string): Promise<string[]>;
  readFile(path: string, encoding: 'utf8'): Promise<string>;
}

const defaultNvmFs: IPosixNvmFs = {
  lstat: (targetPath) => lstat(targetPath),
  readdir: (dirPath) => readdir(dirPath),
  readFile: (filePath, encoding) => readFile(filePath, encoding),
};

export interface IPosixNvmProbeOptions {
  env?: Readonly<NodeJS.ProcessEnv>;
  execPath?: string;
  homeDir?: string;
  fs?: IPosixNvmFs;
}

export interface IPosixCliManagerProbeSpec {
  id: Extract<NodeManagerId, 'fnm' | 'volta' | 'mise' | 'asdf'>;
  label: string;
  file: string;
  args: readonly string[];
  parse: (stdout: string) => IParsedManagerVersions;
}

export const POSIX_CLI_MANAGER_PROBES: readonly IPosixCliManagerProbeSpec[] = [
  {
    id: 'fnm',
    label: 'fnm',
    file: 'fnm',
    args: ['list'],
    parse: parseFnmList,
  },
  {
    id: 'volta',
    label: 'Volta',
    file: 'volta',
    args: ['list', 'node'],
    parse: parseVoltaListNode,
  },
  {
    id: 'mise',
    label: 'mise',
    file: 'mise',
    args: ['ls', 'node', '--json'],
    parse: parseMiseLsNodeJson,
  },
  {
    id: 'asdf',
    label: 'asdf',
    file: 'asdf',
    args: ['list', 'nodejs'],
    parse: parseAsdfListNodejs,
  },
];

const isSafePosixAbsolute = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.length > 0 &&
  isFullyQualifiedPath(value, 'posix') &&
  !value.includes('\0') &&
  !value.includes('\n') &&
  !value.includes('\r');

async function isRegularNonSymlinkDir(
  fs: IPosixNvmFs,
  dirPath: string,
): Promise<boolean> {
  try {
    const st = await fs.lstat(dirPath);
    return !st.isSymbolicLink() && st.isDirectory();
  } catch {
    return false;
  }
}

async function readSmallAliasFile(
  fs: IPosixNvmFs,
  filePath: string,
): Promise<string | null> {
  try {
    const st = await fs.lstat(filePath);
    if (st.isSymbolicLink() || !st.isFile() || st.size > ALIAS_MAX_BYTES) {
      return null;
    }
    const text = await fs.readFile(filePath, 'utf8');
    if (Buffer.byteLength(text, 'utf8') > ALIAS_MAX_BYTES) return null;
    return text.split(/\r?\n/, 1)[0]?.trim() || null;
  } catch {
    return null;
  }
}

function resolveNvmDirCandidates(
  env: Readonly<NodeJS.ProcessEnv>,
  homeDir?: string,
): string[] {
  if (isSafePosixAbsolute(env.NVM_DIR)) return [posix.resolve(env.NVM_DIR)];
  const candidates: string[] = [];
  if (isSafePosixAbsolute(env.XDG_CONFIG_HOME)) {
    candidates.push(posix.join(posix.resolve(env.XDG_CONFIG_HOME), 'nvm'));
  }
  const home = isSafePosixAbsolute(homeDir)
    ? posix.resolve(homeDir)
    : isSafePosixAbsolute(env.HOME)
      ? posix.resolve(env.HOME)
      : null;
  if (home) candidates.push(posix.join(home, '.nvm'));
  return [...new Set(candidates)];
}

/**
 * Probes POSIX `nvm` strictly via filesystem inspection of `$NVM_DIR`
 * (`versions/node` and `alias/*`), never sourcing `nvm.sh` or spawning a shell.
 */
export async function probePosixNvm(
  options: IPosixNvmProbeOptions = {},
): Promise<INodeManagerInfo> {
  const fs = options.fs ?? defaultNvmFs;
  const env = options.env ?? process.env;
  const undetected: INodeManagerInfo = {
    id: 'nvm',
    label: 'nvm',
    detected: false,
    activeVersion: null,
    installedVersions: [],
  };

  let nvmDir: string | null = null;
  for (const candidate of resolveNvmDirCandidates(env, options.homeDir)) {
    if (await isRegularNonSymlinkDir(fs, candidate)) {
      nvmDir = candidate;
      break;
    }
  }
  if (!nvmDir) {
    return undetected;
  }

  const versionsDir = posix.join(nvmDir, 'versions', 'node');
  const rawVersions: string[] = [];
  const hasVersionsDir = await isRegularNonSymlinkDir(fs, versionsDir);
  if (hasVersionsDir) {
    try {
      const entries = await fs.readdir(versionsDir);
      for (const name of entries) {
        if (!name || name.includes('/') || name.includes('\0')) continue;
        const ver = semver.valid(name.replace(/^v/i, ''));
        if (!ver) continue;
        if (await isRegularNonSymlinkDir(fs, posix.join(versionsDir, name))) {
          rawVersions.push(ver);
        }
      }
    } catch {
      // Unreadable versions directory yields empty version list cleanly.
    }
  }

  const installedVersions = sortUniqueSemver(rawVersions);

  let detected = installedVersions.length > 0 || hasVersionsDir;
  if (!detected) {
    for (const marker of ['nvm.sh', 'alias', 'versions']) {
      try {
        const st = await fs.lstat(posix.join(nvmDir, marker));
        if (!st.isSymbolicLink() && (st.isFile() || st.isDirectory())) {
          detected = true;
          break;
        }
      } catch {
        // Keep checking nvm installation markers.
      }
    }
  }
  if (!detected) return undetected;

  const aliasDir = posix.join(nvmDir, 'alias');
  const aliasMap = new Map<string, string>();
  if (await isRegularNonSymlinkDir(fs, aliasDir)) {
    try {
      const names = await fs.readdir(aliasDir);
      for (const name of names) {
        if (!name || name === '.' || name === '..') continue;
        const candidatePath = posix.join(aliasDir, name);
        if (
          name === 'lts' &&
          (await isRegularNonSymlinkDir(fs, candidatePath))
        ) {
          const ltsNames = await fs.readdir(candidatePath);
          for (const ltsName of ltsNames) {
            if (!ltsName || ltsName === '.' || ltsName === '..') continue;
            const value = await readSmallAliasFile(
              fs,
              posix.join(candidatePath, ltsName),
            );
            if (value) aliasMap.set(`lts/${ltsName}`, value);
          }
          continue;
        }
        const value = await readSmallAliasFile(fs, candidatePath);
        if (value) aliasMap.set(name, value);
      }
    } catch {
      // Unreadable alias tree falls back safely to activeVersion = null.
    }
  }

  let activeVersion: string | null = null;
  if (
    options.execPath &&
    isSafePosixAbsolute(options.execPath) &&
    hasVersionsDir &&
    isSameOrInside(posix.resolve(options.execPath), versionsDir, 'posix')
  ) {
    const rel = posix.relative(versionsDir, posix.resolve(options.execPath));
    const segment = rel.split('/')[0];
    const parsedExec = segment
      ? semver.valid(segment.replace(/^v/i, ''))
      : null;
    if (parsedExec && installedVersions.includes(parsedExec)) {
      activeVersion = parsedExec;
    }
  }

  if (activeVersion === null && aliasMap.has('default')) {
    activeVersion = resolvePosixNvmAlias(
      'default',
      installedVersions,
      aliasMap,
    );
  }

  return {
    id: 'nvm',
    label: 'nvm',
    detected: true,
    activeVersion,
    installedVersions,
  };
}
