import type { Dirent, Stats } from 'node:fs';
import { lstat, readdir, readFile, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import * as path from 'node:path';
import {
  hasTraversalSegment,
  isFullyQualifiedPath,
  isSameOrInside,
} from '@/common/utils/path.util';
import { PKGSTEWARD_DEFAULTS } from '@/config/pkgsteward-defaults';
import type { IDriveDetector } from '@/platform/interfaces/drive-detector.interface';

export type PosixPlatform = 'linux' | 'darwin';

export interface IPosixDriveDetectorFs {
  readFile(filePath: string, encoding: 'utf8'): Promise<string>;
  readdir(
    dirPath: string,
    options: { withFileTypes: true },
  ): Promise<Pick<Dirent, 'name' | 'isDirectory' | 'isSymbolicLink'>[]>;
  lstat(
    targetPath: string,
  ): Promise<Pick<Stats, 'isDirectory' | 'isSymbolicLink'>>;
  realpath(targetPath: string): Promise<string>;
}

export interface IPosixDriveDetectorDeps {
  homeDir?: string;
  procMountsPath?: string;
  volumesDir?: string;
  fs?: IPosixDriveDetectorFs;
}

const DEFAULT_FS: IPosixDriveDetectorFs = {
  readFile: (filePath, encoding) => readFile(filePath, encoding),
  readdir: (dirPath, options) => readdir(dirPath, options),
  lstat: (targetPath) => lstat(targetPath),
  realpath: (targetPath) => realpath(targetPath),
};

const POSIX_PROTECTED_SUBTREES =
  PKGSTEWARD_DEFAULTS.protectedPaths.posixProtectedSubtrees;
const POSIX_EXACT_PROTECTED_ROOTS =
  PKGSTEWARD_DEFAULTS.protectedPaths.posixExactProtectedRoots;
const LINUX_IGNORED_FS_TYPES = new Set(
  PKGSTEWARD_DEFAULTS.posixPlatform.linuxIgnoredFsTypes.map((value) =>
    value.toLowerCase(),
  ),
);
const LINUX_IGNORED_FS_PREFIXES =
  PKGSTEWARD_DEFAULTS.posixPlatform.linuxIgnoredFsPrefixes.map((value) =>
    value.toLowerCase(),
  );
const LINUX_IGNORED_MOUNT_PREFIXES =
  PKGSTEWARD_DEFAULTS.posixPlatform.linuxIgnoredMountPrefixes;
const DARWIN_IGNORED_VOLUME_NAMES = new Set(
  PKGSTEWARD_DEFAULTS.posixPlatform.darwinIgnoredVolumeNames.map((value) =>
    value.toLowerCase(),
  ),
);

const DEFAULT_PROC_MOUNTS_PATH = '/proc/mounts';
const DEFAULT_VOLUMES_DIR = '/Volumes';

/** Unescapes octal sequences from `/proc/mounts` and rejects malformed or relative mount paths. */
export function unescapeProcMountsField(raw: string): string | null {
  if (!raw || raw.includes('\0') || raw.includes('\r') || raw.includes('\n')) {
    return null;
  }
  const unescaped = raw.replace(/\\([0-7]{3})/g, (_match, octal: string) =>
    String.fromCharCode(Number.parseInt(octal, 8)),
  );
  if (
    unescaped.includes('\0') ||
    unescaped.includes('\r') ||
    unescaped.includes('\n') ||
    !isFullyQualifiedPath(unescaped, 'posix') ||
    hasTraversalSegment(unescaped)
  ) {
    return null;
  }
  return path.posix.resolve(unescaped);
}

function isProtectedPosixRootCandidate(
  candidatePath: string,
  normalizedHome: string | null,
  caseInsensitive = false,
): boolean {
  const norm = (value: string) => {
    const resolved = path.posix.resolve(value);
    return caseInsensitive ? resolved.toLowerCase() : resolved;
  };
  const normalized = norm(candidatePath);
  const compHome = normalizedHome !== null ? norm(normalizedHome) : null;
  if (normalized === '/') return true;
  if (POSIX_EXACT_PROTECTED_ROOTS.some((exact) => norm(exact) === normalized)) {
    return true;
  }
  if (
    POSIX_PROTECTED_SUBTREES.some((subtree) =>
      isSameOrInside(normalized, norm(subtree), 'posix'),
    )
  ) {
    return true;
  }
  if (
    compHome !== null &&
    normalized !== compHome &&
    isSameOrInside(compHome, normalized, 'posix')
  ) {
    return true;
  }
  return false;
}

function isIgnoredLinuxMount(mountPoint: string, fsType: string): boolean {
  const lowerType = fsType.toLowerCase();
  if (LINUX_IGNORED_FS_TYPES.has(lowerType)) return true;
  if (
    LINUX_IGNORED_FS_PREFIXES.some((prefix) => lowerType.startsWith(prefix))
  ) {
    return true;
  }
  const normalized = path.posix.resolve(mountPoint);
  if (normalized === '/') return true;
  return LINUX_IGNORED_MOUNT_PREFIXES.some((prefix) =>
    isSameOrInside(normalized, path.posix.resolve(prefix), 'posix'),
  );
}

export function parseLinuxProcMounts(
  content: string,
  normalizedHome: string | null,
): string[] {
  const candidates: string[] = [];
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const fields = line.split(/[ \t]+/);
    if (fields.length < 3) continue;
    const mountPoint = unescapeProcMountsField(fields[1]);
    const fsType = fields[2];
    if (!mountPoint || !fsType) continue;
    if (isIgnoredLinuxMount(mountPoint, fsType)) continue;
    if (isProtectedPosixRootCandidate(mountPoint, normalizedHome)) continue;
    candidates.push(mountPoint);
  }
  return candidates;
}

function collapseRedundantRoots(roots: readonly string[]): string[] {
  const ordered = [...new Set(roots)]
    .map((value) => path.posix.resolve(value))
    .filter((value) => value !== '/')
    .sort((left, right) => {
      const leftDepth = left.split('/').filter(Boolean).length;
      const rightDepth = right.split('/').filter(Boolean).length;
      return leftDepth - rightDepth || left.localeCompare(right);
    });

  const kept: string[] = [];
  for (const candidate of ordered) {
    if (kept.some((existing) => isSameOrInside(candidate, existing, 'posix'))) {
      continue;
    }
    kept.push(candidate);
  }
  return kept.sort((left, right) => left.localeCompare(right));
}

/**
 * Discovers safe scannable roots on Linux (`$HOME` + filtered `/proc/mounts`) and macOS
 * (`$HOME` + non-system `/Volumes` mounts). Never executes a shell command and never returns `/`.
 */
export class PosixDriveDetector implements IDriveDetector {
  private readonly fs: IPosixDriveDetectorFs;
  private readonly homeDir: string;
  private readonly procMountsPath: string;
  private readonly volumesDir: string;

  constructor(
    readonly platform: PosixPlatform = process.platform === 'darwin'
      ? 'darwin'
      : 'linux',
    deps: IPosixDriveDetectorDeps = {},
  ) {
    this.fs = deps.fs ?? DEFAULT_FS;
    this.homeDir = deps.homeDir ?? homedir();
    this.procMountsPath = deps.procMountsPath ?? DEFAULT_PROC_MOUNTS_PATH;
    this.volumesDir = deps.volumesDir ?? DEFAULT_VOLUMES_DIR;
  }

  async listFixedDrives(): Promise<string[]> {
    const roots: string[] = [];
    const safeHome = await this.resolveSafeHomeRoot();
    if (safeHome) {
      roots.push(safeHome);
    }

    const mountCandidates =
      this.platform === 'linux'
        ? await this.collectLinuxMounts(safeHome)
        : await this.collectDarwinVolumes(safeHome);

    for (const candidate of mountCandidates) {
      const verified = await this.verifyDirectoryCandidate(candidate, safeHome);
      if (verified) {
        roots.push(verified);
      }
    }

    return collapseRedundantRoots(roots).filter(
      (root) =>
        !isProtectedPosixRootCandidate(
          root,
          safeHome,
          this.platform === 'darwin',
        ),
    );
  }

  private async resolveSafeHomeRoot(): Promise<string | null> {
    if (
      !isFullyQualifiedPath(this.homeDir, 'posix') ||
      hasTraversalSegment(this.homeDir)
    ) {
      return null;
    }
    const ci = this.platform === 'darwin';
    const resolvedLexical = path.posix.resolve(this.homeDir);
    if (isProtectedPosixRootCandidate(resolvedLexical, null, ci)) {
      return null;
    }
    try {
      const realHome = path.posix.resolve(
        await this.fs.realpath(resolvedLexical),
      );
      if (isProtectedPosixRootCandidate(realHome, null, ci)) {
        return null;
      }
      const stat = await this.fs.lstat(realHome);
      return stat.isDirectory() ? realHome : null;
    } catch {
      return null;
    }
  }

  private async verifyDirectoryCandidate(
    candidatePath: string,
    safeHome: string | null,
  ): Promise<string | null> {
    if (
      !isFullyQualifiedPath(candidatePath, 'posix') ||
      hasTraversalSegment(candidatePath)
    ) {
      return null;
    }
    const ci = this.platform === 'darwin';
    const lexical = path.posix.resolve(candidatePath);
    if (isProtectedPosixRootCandidate(lexical, safeHome, ci)) {
      return null;
    }
    try {
      const realTarget = path.posix.resolve(await this.fs.realpath(lexical));
      if (isProtectedPosixRootCandidate(realTarget, safeHome, ci)) {
        return null;
      }
      const stat = await this.fs.lstat(realTarget);
      if (!stat.isDirectory()) {
        return null;
      }
      return realTarget;
    } catch {
      return null;
    }
  }

  private async collectLinuxMounts(safeHome: string | null): Promise<string[]> {
    let raw: string;
    try {
      raw = await this.fs.readFile(this.procMountsPath, 'utf8');
    } catch {
      return [];
    }
    return parseLinuxProcMounts(raw, safeHome);
  }

  private async collectDarwinVolumes(
    safeHome: string | null,
  ): Promise<string[]> {
    let entries: Pick<Dirent, 'name' | 'isDirectory' | 'isSymbolicLink'>[];
    try {
      entries = await this.fs.readdir(this.volumesDir, { withFileTypes: true });
    } catch {
      return [];
    }
    const candidates: string[] = [];
    for (const entry of entries) {
      if (!entry.name || entry.name.startsWith('.')) continue;
      if (DARWIN_IGNORED_VOLUME_NAMES.has(entry.name.toLowerCase())) continue;
      const fullPath = path.posix.join(this.volumesDir, entry.name);
      if (!isProtectedPosixRootCandidate(fullPath, safeHome, true)) {
        candidates.push(fullPath);
      }
    }
    return candidates;
  }
}
