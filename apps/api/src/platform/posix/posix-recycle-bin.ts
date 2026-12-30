import { execa } from 'execa';
import { randomBytes } from 'node:crypto';
import type { Stats } from 'node:fs';
import {
  link,
  lstat,
  mkdir,
  rename,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { homedir } from 'node:os';
import * as path from 'node:path';
import {
  hasTraversalSegment,
  isFullyQualifiedPath,
} from '@/common/utils/path.util';
import { PKGSTEWARD_DEFAULTS } from '@/config/pkgsteward-defaults';
import type {
  IRecycleBin,
  RecycleResult,
} from '@/platform/interfaces/recycle-bin.interface';
import type { PosixPlatform } from '@/platform/posix/posix-drive-detector';

export const POSIX_RECYCLE_TIMEOUT_MS =
  PKGSTEWARD_DEFAULTS.posixPlatform.recycleTimeoutMs;

const MAX_COLLISION_ATTEMPTS = 100;

export interface IPosixRecycleFs {
  lstat(
    targetPath: string,
  ): Promise<Pick<Stats, 'isDirectory' | 'isSymbolicLink'>>;
  mkdir(
    dirPath: string,
    options: { recursive: true; mode: number },
  ): Promise<unknown>;
  writeFile(
    filePath: string,
    data: string,
    options: { encoding: 'utf8'; flag: 'wx'; mode: number },
  ): Promise<void>;
  /** Optional hardlink used on macOS to reserve unique file names without overwriting existing Trash entries. */
  link?(existingPath: string, newPath: string): Promise<void>;
  rename(oldPath: string, newPath: string): Promise<void>;
  /** Used to remove `.trashinfo` on rollback, or source file ONLY after `link()` succeeds on macOS. */
  unlink(filePath: string): Promise<void>;
}

export interface IPosixRecycleCommandResult {
  exitCode?: number;
  failed?: boolean;
  timedOut?: boolean;
  signal?: string;
  code?: string;
}

export interface IPosixRecycleBinOptions {
  platform?: PosixPlatform;
  homeDir?: string;
  env?: Readonly<Record<string, string | undefined>>;
  timeoutMs?: number;
  now?: () => Date;
  fs?: IPosixRecycleFs;
  runCommand?: (
    command: string,
    args: readonly string[],
    options: {
      shell: false;
      timeout: number;
      stdin: 'ignore';
      reject: false;
    },
  ) => Promise<IPosixRecycleCommandResult>;
}

const DEFAULT_FS: IPosixRecycleFs = {
  lstat: (targetPath) => lstat(targetPath),
  mkdir: (dirPath, options) => mkdir(dirPath, options),
  writeFile: (filePath, data, options) => writeFile(filePath, data, options),
  link: (existingPath, newPath) => link(existingPath, newPath),
  rename: (oldPath, newPath) => rename(oldPath, newPath),
  unlink: (filePath) => unlink(filePath),
};

const defaultRunCommand: NonNullable<IPosixRecycleBinOptions['runCommand']> = (
  command,
  args,
  options,
) => execa(command, [...args], options);

const errnoCode = (error: unknown): string | undefined =>
  error !== null && typeof error === 'object' && 'code' in error
    ? typeof (error as { code?: unknown }).code === 'string'
      ? (error as { code: string }).code
      : undefined
    : undefined;

const pad2 = (value: number): string => String(value).padStart(2, '0');

export function formatFreeDesktopDeletionDate(date: Date): string {
  return (
    `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}` +
    `T${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`
  );
}

export function encodeFreeDesktopTrashPath(targetPath: string): string {
  return targetPath
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

export function buildTrashInfoContent(targetPath: string, date: Date): string {
  return (
    '[Trash Info]\n' +
    `Path=${encodeFreeDesktopTrashPath(targetPath)}\n` +
    `DeletionDate=${formatFreeDesktopDeletionDate(date)}\n`
  );
}

/**
 * Moves guarded non-symlink targets to the native POSIX Trash (`gio trash` / FreeDesktop Trash 1.0
 * on Linux, `~/.Trash` on macOS). Cross-filesystem `EXDEV` moves strictly fail closed with
 * `RECYCLE_FAILED` and never fall back to permanent deletion.
 */
export class PosixRecycleBin implements IRecycleBin {
  private readonly platform: PosixPlatform;
  private readonly homeDir: string;
  private readonly env: Readonly<Record<string, string | undefined>>;
  private readonly timeoutMs: number;
  private readonly now: () => Date;
  private readonly fs: IPosixRecycleFs;
  private readonly runCommand: NonNullable<
    IPosixRecycleBinOptions['runCommand']
  >;

  constructor(options: IPosixRecycleBinOptions = {}) {
    this.platform =
      options.platform ?? (process.platform === 'darwin' ? 'darwin' : 'linux');
    this.homeDir = options.homeDir ?? homedir();
    this.env = options.env ?? process.env;
    this.timeoutMs = options.timeoutMs ?? POSIX_RECYCLE_TIMEOUT_MS;
    this.now = options.now ?? (() => new Date());
    this.fs = options.fs ?? DEFAULT_FS;
    this.runCommand = options.runCommand ?? defaultRunCommand;
  }

  async recycle(
    targetPath: string,
    apparentBytes: number,
  ): Promise<RecycleResult> {
    if (
      typeof targetPath !== 'string' ||
      !isFullyQualifiedPath(targetPath, 'posix') ||
      hasTraversalSegment(targetPath) ||
      targetPath.includes('\0')
    ) {
      return {
        status: 'failed',
        code: 'RECYCLE_UNAVAILABLE',
        message: 'Trash target must be a clean absolute POSIX path',
      };
    }
    const normalizedTarget = path.posix.resolve(targetPath);
    if (normalizedTarget === '/') {
      return {
        status: 'failed',
        code: 'RECYCLE_UNAVAILABLE',
        message: 'Filesystem root cannot be moved to Trash',
      };
    }
    if (!Number.isSafeInteger(apparentBytes) || apparentBytes < 0) {
      return {
        status: 'failed',
        code: 'RECYCLE_UNAVAILABLE',
        message: 'Invalid target size metadata for Trash operation',
      };
    }

    try {
      const targetStat = await this.fs.lstat(normalizedTarget);
      if (targetStat.isSymbolicLink()) {
        return {
          status: 'failed',
          code: 'RECYCLE_UNAVAILABLE',
          message: 'Symbolic links cannot be moved to Trash',
        };
      }
    } catch (error) {
      if (errnoCode(error) === 'ENOENT') {
        return {
          status: 'failed',
          code: 'RECYCLE_FAILED',
          message: 'Target path does not exist',
        };
      }
      return {
        status: 'failed',
        code: 'RECYCLE_FAILED',
        message: 'Failed to inspect target path before moving to Trash',
      };
    }

    if (this.platform === 'darwin') {
      return this.recycleDarwin(normalizedTarget);
    }
    return this.recycleLinux(normalizedTarget);
  }

  private async ensureSafeRealDir(dirPath: string): Promise<boolean> {
    try {
      await this.fs.mkdir(dirPath, { recursive: true, mode: 0o700 });
      const stat = await this.fs.lstat(dirPath);
      return !stat.isSymbolicLink() && stat.isDirectory();
    } catch {
      return false;
    }
  }

  private async targetMissing(targetPath: string): Promise<boolean> {
    try {
      await this.fs.lstat(targetPath);
      return false;
    } catch (error) {
      return errnoCode(error) === 'ENOENT';
    }
  }

  private mapRenameFailure(
    error: unknown,
    crossDeviceScope: string,
  ): RecycleResult {
    const code = errnoCode(error);
    if (code === 'EXDEV') {
      return {
        status: 'failed',
        code: 'RECYCLE_FAILED',
        message: `Cannot move target to Trash across different ${crossDeviceScope} (EXDEV). The item was left intact; permanent deletion was not performed.`,
      };
    }
    if (code === 'ENAMETOOLONG') {
      return {
        status: 'failed',
        code: 'RECYCLE_PATH_TOO_LONG',
        message: 'Target path exceeds filesystem name length limit for Trash',
      };
    }
    if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS') {
      return {
        status: 'failed',
        code: 'RECYCLE_FAILED',
        message:
          'Permission denied or read-only filesystem while moving target to Trash',
      };
    }
    return {
      status: 'failed',
      code: 'RECYCLE_FAILED',
      message: 'Failed to move target to Trash',
    };
  }

  private async recycleDarwin(targetPath: string): Promise<RecycleResult> {
    if (
      !isFullyQualifiedPath(this.homeDir, 'posix') ||
      hasTraversalSegment(this.homeDir)
    ) {
      return {
        status: 'failed',
        code: 'RECYCLE_UNAVAILABLE',
        message: 'Cannot locate macOS ~/.Trash directory without valid HOME',
      };
    }
    let targetStat: Pick<Stats, 'isDirectory' | 'isSymbolicLink'>;
    try {
      targetStat = await this.fs.lstat(targetPath);
    } catch {
      return {
        status: 'failed',
        code: 'RECYCLE_UNAVAILABLE',
        message: 'Target no longer exists on disk',
      };
    }
    if (targetStat.isSymbolicLink()) {
      return {
        status: 'failed',
        code: 'RECYCLE_UNAVAILABLE',
        message: 'Refusing to recycle symbolic link',
      };
    }

    const trashDir = path.posix.join(
      path.posix.resolve(this.homeDir),
      '.Trash',
    );
    if (!(await this.ensureSafeRealDir(trashDir))) {
      return {
        status: 'failed',
        code: 'RECYCLE_UNAVAILABLE',
        message: 'macOS ~/.Trash directory is unavailable or a symbolic link',
      };
    }

    const baseName = path.posix.basename(targetPath);
    const stamp = this.now().getTime();
    const candidateName = (attempt: number) =>
      attempt === 0
        ? baseName
        : attempt === 1
          ? `${baseName}.${stamp}.1`
          : `${baseName}.${stamp}.${attempt}.${randomBytes(3).toString('hex')}`;

    if (!targetStat.isDirectory() && typeof this.fs.link === 'function') {
      for (let attempt = 0; attempt < MAX_COLLISION_ATTEMPTS; attempt += 1) {
        const destPath = path.posix.join(trashDir, candidateName(attempt));
        try {
          await this.fs.link(targetPath, destPath);
        } catch (error) {
          if (errnoCode(error) === 'EEXIST') continue;
          return this.mapRenameFailure(error, 'volumes');
        }
        try {
          await this.fs.unlink(targetPath);
          return { status: 'recycled' };
        } catch (error) {
          try {
            await this.fs.unlink(destPath);
          } catch {
            // Best-effort cleanup of newly created Trash link if source unlink failed.
          }
          return this.mapRenameFailure(error, 'volumes');
        }
      }
      return {
        status: 'failed',
        code: 'RECYCLE_FAILED',
        message: 'Could not allocate a unique filename in ~/.Trash',
      };
    }

    let destPath: string | null = null;
    for (let attempt = 0; attempt < MAX_COLLISION_ATTEMPTS; attempt += 1) {
      const candidate = path.posix.join(trashDir, candidateName(attempt));
      if (await this.targetMissing(candidate)) {
        destPath = candidate;
        break;
      }
    }
    if (!destPath) {
      return {
        status: 'failed',
        code: 'RECYCLE_FAILED',
        message: 'Could not allocate a unique filename in ~/.Trash',
      };
    }

    try {
      await this.fs.rename(targetPath, destPath);
      return { status: 'recycled' };
    } catch (error) {
      return this.mapRenameFailure(error, 'volumes');
    }
  }

  private async recycleLinux(targetPath: string): Promise<RecycleResult> {
    try {
      const result = await this.runCommand('gio', ['trash', '--', targetPath], {
        shell: false,
        timeout: this.timeoutMs,
        stdin: 'ignore',
        reject: false,
      });
      if (result.timedOut === true) {
        return {
          status: 'failed',
          code: 'RECYCLE_FAILED',
          message: 'Timed out while moving target to Trash',
        };
      }
      if (result.signal === undefined && result.exitCode === 0) {
        if (await this.targetMissing(targetPath)) {
          return { status: 'recycled' };
        }
        return {
          status: 'failed',
          code: 'RECYCLE_FAILED',
          message: 'Target remained on disk after Trash command completed',
        };
      }
    } catch {
      // Fall back cleanly to FreeDesktop Trash 1.0 when gio is unavailable or fails pre-spawn.
    }
    return this.recycleFreeDesktop(targetPath);
  }

  private resolveLinuxTrashRoot(): string | null {
    const rawXdg = this.env.XDG_DATA_HOME?.trim();
    if (
      rawXdg &&
      isFullyQualifiedPath(rawXdg, 'posix') &&
      !hasTraversalSegment(rawXdg)
    ) {
      return path.posix.join(path.posix.resolve(rawXdg), 'Trash');
    }
    if (
      isFullyQualifiedPath(this.homeDir, 'posix') &&
      !hasTraversalSegment(this.homeDir)
    ) {
      return path.posix.join(
        path.posix.resolve(this.homeDir),
        '.local',
        'share',
        'Trash',
      );
    }
    return null;
  }

  private async recycleFreeDesktop(targetPath: string): Promise<RecycleResult> {
    const trashRoot = this.resolveLinuxTrashRoot();
    if (!trashRoot) {
      return {
        status: 'failed',
        code: 'RECYCLE_UNAVAILABLE',
        message:
          'Cannot determine FreeDesktop Trash directory without HOME or XDG_DATA_HOME',
      };
    }

    const filesDir = path.posix.join(trashRoot, 'files');
    const infoDir = path.posix.join(trashRoot, 'info');
    if (
      !(await this.ensureSafeRealDir(trashRoot)) ||
      !(await this.ensureSafeRealDir(filesDir)) ||
      !(await this.ensureSafeRealDir(infoDir))
    ) {
      return {
        status: 'failed',
        code: 'RECYCLE_UNAVAILABLE',
        message:
          'FreeDesktop Trash directory is unavailable or a symbolic link',
      };
    }

    const baseName = path.posix.basename(targetPath);
    const trashInfoContent = buildTrashInfoContent(targetPath, this.now());

    for (let attempt = 0; attempt < MAX_COLLISION_ATTEMPTS; attempt += 1) {
      const candidateName = attempt === 0 ? baseName : `${baseName}.${attempt}`;
      const infoPath = path.posix.join(infoDir, `${candidateName}.trashinfo`);
      const destPath = path.posix.join(filesDir, candidateName);

      if (!(await this.targetMissing(destPath))) {
        continue;
      }

      try {
        await this.fs.writeFile(infoPath, trashInfoContent, {
          encoding: 'utf8',
          flag: 'wx',
          mode: 0o600,
        });
      } catch (error) {
        if (errnoCode(error) === 'EEXIST') continue;
        return {
          status: 'failed',
          code: 'RECYCLE_FAILED',
          message: 'Failed to write Trash metadata file',
        };
      }

      try {
        await this.fs.rename(targetPath, destPath);
        return { status: 'recycled' };
      } catch (error) {
        try {
          await this.fs.unlink(infoPath);
        } catch {
          // Best-effort cleanup of our own `.trashinfo` file only.
        }
        return this.mapRenameFailure(error, 'filesystems');
      }
    }

    return {
      status: 'failed',
      code: 'RECYCLE_FAILED',
      message: 'Could not allocate a unique Trash entry name',
    };
  }
}
