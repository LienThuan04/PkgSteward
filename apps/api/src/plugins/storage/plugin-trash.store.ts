import type { Logger } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, type Dirent } from 'node:fs';
import {
  cp,
  lstat,
  mkdir,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { ValidationException } from '@/common/exceptions/app.exception';
import {
  isSameOrInside,
  toComparable,
  toPathPlatform,
  type PathPlatform,
} from '@/common/utils/path.util';
import { resolveRecoveryConfig } from '@/config/settings/recovery-config';
import type { IPluginEntrySetting } from '@/config/settings/settings-schema';
import type {
  IPluginTrashItem,
  PluginTrashReason,
} from '@/plugins/interfaces/plugins.types';

const TRASH_INDEX_VERSION = 1 as const;
const TRASH_INDEX_FILE = 'index.json';
const UUID_V4_REGEX =
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const SHA256_HEX_REGEX = /^[a-f0-9]{64}$/;

export interface IPluginTrashRecord {
  opId: string;
  pluginId: string;
  pluginName: string;
  version: string;
  folderName: string;
  preinstalled: boolean;
  pluginsDir: string;
  reason: PluginTrashReason;
  createdAt: string;
  sizeBytes: number;
  trashDirHash: string;
  postDirHash: string | null;
  previousWallpaperFiles: string[];
  postWallpaperFile: string | null;
  previousEntry: IPluginEntrySetting | null;
  previousRemovedPreinstalled: string[];
}

interface IPluginTrashIndexDoc {
  schemaVersion: typeof TRASH_INDEX_VERSION;
  entries: IPluginTrashRecord[];
}

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isValidPluginEntry = (value: unknown): value is IPluginEntrySetting => {
  if (!isPlainRecord(value)) return false;
  if (typeof value.enabled !== 'boolean') return false;
  if (value.version !== undefined && typeof value.version !== 'string') {
    return false;
  }
  if (value.source !== undefined && typeof value.source !== 'string') {
    return false;
  }
  if (!isPlainRecord(value.config)) return false;
  return Object.values(value.config).every(
    (entryVal) =>
      entryVal === null ||
      typeof entryVal === 'string' ||
      typeof entryVal === 'number' ||
      typeof entryVal === 'boolean',
  );
};

const isSafeSingleSegment = (name: string): boolean =>
  name.trim() !== '' &&
  name !== '.' &&
  name !== '..' &&
  basename(name) === name &&
  !name.includes('/') &&
  !name.includes('\\') &&
  !name.includes(':');

/** Computes a deterministic SHA-256 hash over a single regular non-symlink file. */
export async function computeFileSha256(
  filePath: string,
): Promise<string | null> {
  let fileStat: Awaited<ReturnType<typeof lstat>>;
  try {
    fileStat = await lstat(filePath);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return null;
    throw error;
  }
  if (fileStat.isSymbolicLink() || !fileStat.isFile()) {
    throw new ValidationException(
      'Expected a regular non-symlink file for hash verification',
    );
  }
  const bytes = await readFile(filePath);
  return createHash('sha256').update(bytes).digest('hex');
}

/**
 * Computes a deterministic SHA-256 fingerprint and total byte size of a directory tree.
 * Returns null if the directory does not exist, and rejects symlinks anywhere inside.
 */
export async function computeDirectoryFingerprint(
  dirPath: string,
  platform: PathPlatform,
  maxBytes: number,
): Promise<{ hash: string; sizeBytes: number } | null> {
  let rootStat: Awaited<ReturnType<typeof lstat>>;
  try {
    rootStat = await lstat(dirPath);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return null;
    throw error;
  }
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
    throw new ValidationException(
      'Plugin directory must be a non-symlink directory',
    );
  }

  const rootReal = await realpath(dirPath);
  const rootComparable = toComparable(rootReal, platform);
  const hash = createHash('sha256');
  let sizeBytes = 0;

  const walk = async (currentDir: string, prefix: string): Promise<void> => {
    const entries: Dirent[] = await readdir(currentDir, {
      withFileTypes: true,
    });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const fullPath = join(currentDir, entry.name);
      const relPath = prefix ? `${prefix}/${entry.name}` : entry.name;
      const entryStat = await lstat(fullPath);
      if (entryStat.isSymbolicLink()) {
        throw new ValidationException(
          `Symlink "${relPath}" is not allowed inside plugin directory`,
        );
      }
      const entryReal = await realpath(fullPath);
      const entryComparable = toComparable(entryReal, platform);
      if (!isSameOrInside(entryComparable, rootComparable, platform)) {
        throw new ValidationException(
          `Plugin entry "${relPath}" escapes plugin directory`,
        );
      }
      if (entryStat.isDirectory()) {
        hash.update(`D:${relPath}\n`);
        await walk(fullPath, relPath);
      } else if (entryStat.isFile()) {
        sizeBytes += entryStat.size;
        if (sizeBytes > maxBytes) {
          throw new ValidationException(
            `Plugin directory exceeds trash limit of ${maxBytes} bytes`,
          );
        }
        const fileHash = await hashRegularFileStream(fullPath);
        hash.update(`F:${relPath}\0${fileHash}\n`);
      } else {
        throw new ValidationException(
          `Unsupported filesystem entry "${relPath}" inside plugin directory`,
        );
      }
    }
  };

  await walk(rootReal, '');
  return { hash: hash.digest('hex'), sizeBytes };
}

/** Streams a regular file into SHA-256 without buffering the full file in heap. */
async function hashRegularFileStream(filePath: string): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const fileHash = createHash('sha256');
    const stream = createReadStream(filePath);
    stream.on('data', (chunk) => fileHash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(fileHash.digest('hex')));
  });
}

/** Measures directory size without hashing; returns null if it exceeds maxBytes. */
async function measureTreeWithinLimit(
  dirPath: string,
  maxBytes: number,
): Promise<{ sizeBytes: number } | { exceeded: true }> {
  const rootStat = await lstat(dirPath);
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
    throw new ValidationException(
      'Source directory must be a non-symlink directory',
    );
  }
  let sizeBytes = 0;
  const walk = async (currentDir: string): Promise<boolean> => {
    const entries = await readdir(currentDir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = join(currentDir, entry.name);
      const entryStat = await lstat(fullPath);
      if (entryStat.isSymbolicLink()) {
        throw new ValidationException(
          `Symlink "${entry.name}" is not allowed inside plugin directory`,
        );
      }
      if (entryStat.isDirectory()) {
        if (!(await walk(fullPath))) return false;
      } else if (entryStat.isFile()) {
        sizeBytes += entryStat.size;
        if (sizeBytes > maxBytes) return false;
      }
    }
    return true;
  };
  const ok = await walk(dirPath);
  return ok ? { sizeBytes } : { exceeded: true };
}

/** Moves a directory safely, falling back to symlink-checked copy+delete on EXDEV. */
export async function moveDirSafely(
  src: string,
  dest: string,
  platform: PathPlatform = toPathPlatform(),
): Promise<void> {
  await mkdir(dirname(dest), { recursive: true });
  try {
    const srcStat = await lstat(src);
    if (srcStat.isSymbolicLink() || !srcStat.isDirectory()) {
      throw new ValidationException(
        'Source directory must be a non-symlink directory',
      );
    }
    await rename(src, dest);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EXDEV') throw error;
    const srcStat = await lstat(src);
    if (srcStat.isSymbolicLink() || !srcStat.isDirectory()) {
      throw new ValidationException(
        'Source directory must be a non-symlink directory',
      );
    }
    const existingDest = await lstat(dest).catch((statErr: unknown) => {
      if ((statErr as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw statErr;
    });
    if (existingDest) {
      throw new ValidationException(
        'Destination directory already exists for cross-drive move',
      );
    }
    const srcReal = await realpath(src);
    await assertNoSymlinks(srcReal, srcReal, platform);
    await cp(srcReal, dest, { recursive: true, dereference: false });
    await rm(srcReal, { recursive: true, force: true });
  }
}

async function assertNoSymlinks(
  dirPath: string,
  rootReal: string,
  platform: PathPlatform,
): Promise<void> {
  const rootComparable = toComparable(rootReal, platform);
  const rootStat = await lstat(dirPath);
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
    throw new ValidationException(
      'Source directory must be a non-symlink directory',
    );
  }
  const entries = await readdir(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = join(dirPath, entry.name);
    const stat = await lstat(fullPath);
    if (stat.isSymbolicLink()) {
      throw new ValidationException(
        `Symlink "${entry.name}" cannot be copied across drives`,
      );
    }
    const entryReal = await realpath(fullPath);
    if (
      !isSameOrInside(
        toComparable(entryReal, platform),
        rootComparable,
        platform,
      )
    ) {
      throw new ValidationException(
        `Entry "${entry.name}" resolves outside source directory`,
      );
    }
    if (stat.isDirectory()) {
      await assertNoSymlinks(fullPath, rootReal, platform);
    }
  }
}

export interface IPluginTrashStoreOptions {
  trashDir: string;
  platform: PathPlatform;
  logger: Logger;
  maxEntries?: number | (() => number);
  maxBytes?: number | (() => number);
}

/**
 * Bounded FIFO local trash under dataDir/trash/plugins/ for 1-step hash-verified
 * rollback of plugin uninstalls, overwrites, and wallpaper media replacements.
 */
export class PluginTrashStore {
  private readonly trashDir: string;
  private readonly platform: PathPlatform;
  private readonly logger: Logger;
  private readonly maxEntriesResolver: () => number;
  private readonly maxBytesResolver: () => number;

  constructor(options: IPluginTrashStoreOptions) {
    this.trashDir = options.trashDir;
    this.platform = options.platform;
    this.logger = options.logger;
    const defaults = resolveRecoveryConfig();
    const rawEntries = options.maxEntries;
    const rawBytes = options.maxBytes;
    this.maxEntriesResolver =
      typeof rawEntries === 'function'
        ? rawEntries
        : () => rawEntries ?? defaults.pluginTrashMaxEntries;
    this.maxBytesResolver =
      typeof rawBytes === 'function'
        ? rawBytes
        : () => rawBytes ?? defaults.pluginTrashMaxBytes;
  }

  private get maxEntries(): number {
    const resolved = this.maxEntriesResolver();
    return Number.isSafeInteger(resolved) && resolved >= 1
      ? resolved
      : resolveRecoveryConfig().pluginTrashMaxEntries;
  }

  private get maxBytes(): number {
    const resolved = this.maxBytesResolver();
    return Number.isSafeInteger(resolved) && resolved >= 1
      ? resolved
      : resolveRecoveryConfig().pluginTrashMaxBytes;
  }

  getMaxBytes(): number {
    return this.maxBytes;
  }

  getPayloadDir(opId: string): string {
    if (!UUID_V4_REGEX.test(opId)) {
      throw new ValidationException('Invalid plugin trash operation ID');
    }
    return join(this.trashDir, opId, 'payload');
  }

  private async assertTrashDirSafe(
    createIfMissing: boolean,
  ): Promise<string | null> {
    const existing = await lstat(this.trashDir).catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    });
    if (!existing) {
      if (!createIfMissing) return null;
      await mkdir(this.trashDir, { recursive: true });
    } else if (existing.isSymbolicLink() || !existing.isDirectory()) {
      throw new ValidationException(
        'Plugin trash directory must be a non-symlink directory',
      );
    }
    const checked = await lstat(this.trashDir);
    if (checked.isSymbolicLink() || !checked.isDirectory()) {
      throw new ValidationException(
        'Plugin trash directory must be a non-symlink directory',
      );
    }
    return realpath(this.trashDir);
  }

  private async assertEntryRootSafe(
    opId: string,
    trashReal: string,
  ): Promise<string | null> {
    if (!UUID_V4_REGEX.test(opId)) {
      throw new ValidationException('Invalid plugin trash operation ID');
    }
    const entryRoot = join(trashReal, opId);
    const entryStat = await lstat(entryRoot).catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    });
    if (!entryStat) return null;
    if (entryStat.isSymbolicLink() || !entryStat.isDirectory()) {
      throw new ValidationException(
        'Plugin trash entry must be a non-symlink directory',
      );
    }
    const entryReal = await realpath(entryRoot);
    const trashComparable = toComparable(trashReal, this.platform);
    const entryComparable = toComparable(entryReal, this.platform);
    if (
      entryComparable === trashComparable ||
      !isSameOrInside(entryComparable, trashComparable, this.platform)
    ) {
      throw new ValidationException(
        'Plugin trash entry resolves outside trash directory',
      );
    }
    return entryReal;
  }

  async archiveDirectory(options: {
    sourceDir: string;
    pluginsDir: string;
    folderName: string;
    pluginId: string;
    pluginName: string;
    version: string;
    preinstalled: boolean;
    reason: 'uninstall' | 'overwrite';
    postDirHash: string | null;
    previousEntry: IPluginEntrySetting | null;
    previousRemovedPreinstalled: string[];
  }): Promise<IPluginTrashRecord | null> {
    if (!isSafeSingleSegment(options.folderName)) {
      throw new ValidationException('Invalid plugin folder name for trash');
    }

    const pluginsStat = await lstat(options.pluginsDir).catch(
      (error: unknown) => {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
          throw new ValidationException('Plugins directory does not exist');
        }
        throw error;
      },
    );
    if (pluginsStat.isSymbolicLink() || !pluginsStat.isDirectory()) {
      throw new ValidationException(
        'Plugins directory must be a non-symlink directory',
      );
    }
    const pluginsReal = await realpath(options.pluginsDir);

    const sourceStat = await lstat(options.sourceDir).catch(
      (error: unknown) => {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
          throw new ValidationException(
            'Source plugin directory does not exist',
          );
        }
        throw error;
      },
    );
    if (sourceStat.isSymbolicLink() || !sourceStat.isDirectory()) {
      throw new ValidationException(
        'Source directory must be a non-symlink directory',
      );
    }
    const sourceReal = await realpath(options.sourceDir);
    const pluginsComparable = toComparable(pluginsReal, this.platform);
    const sourceComparable = toComparable(sourceReal, this.platform);
    if (
      sourceComparable === pluginsComparable ||
      !isSameOrInside(sourceComparable, pluginsComparable, this.platform)
    ) {
      throw new ValidationException(
        'Source directory must reside inside plugins directory',
      );
    }

    const sizeCheck = await measureTreeWithinLimit(sourceReal, this.maxBytes);
    if ('exceeded' in sizeCheck) {
      this.logger.warn(
        `Skipping plugin trash for "${options.pluginId}": exceeds ${this.maxBytes} bytes; leaving source directory for caller cleanup`,
      );
      return null;
    }

    const trashReal = await this.assertTrashDirSafe(true);
    if (!trashReal) return null;
    const opId = randomUUID();
    const entryRoot = join(trashReal, opId);
    const payloadDir = join(entryRoot, 'payload');
    try {
      await mkdir(entryRoot, { recursive: true });
      await moveDirSafely(sourceReal, payloadDir, this.platform);
      const fingerprint = await computeDirectoryFingerprint(
        payloadDir,
        this.platform,
        this.maxBytes,
      );
      if (!fingerprint) {
        await rm(entryRoot, { recursive: true, force: true }).catch(
          () => undefined,
        );
        return null;
      }

      const record: IPluginTrashRecord = {
        opId,
        pluginId: options.pluginId,
        pluginName: options.pluginName,
        version: options.version,
        folderName: options.folderName,
        preinstalled: options.preinstalled,
        pluginsDir: options.pluginsDir,
        reason: options.reason,
        createdAt: new Date().toISOString(),
        sizeBytes: fingerprint.sizeBytes,
        trashDirHash: fingerprint.hash,
        postDirHash: options.postDirHash,
        previousWallpaperFiles: [],
        postWallpaperFile: null,
        previousEntry: options.previousEntry
          ? structuredClone(options.previousEntry)
          : null,
        previousRemovedPreinstalled: [...options.previousRemovedPreinstalled],
      };

      const entries = await this.readIndex();
      const next = [record, ...entries];
      await this.evictAndWriteIndex(next);
      return record;
    } catch (error) {
      await rm(entryRoot, { recursive: true, force: true }).catch(
        () => undefined,
      );
      throw error;
    }
  }

  async archiveWallpaperMedia(options: {
    pluginsDir: string;
    pluginId: string;
    pluginName: string;
    version: string;
    previousFiles: Array<{ fileName: string; bytes: Buffer }>;
    postWallpaperFile: string;
    postDirHash: string;
    previousEntry: IPluginEntrySetting | null;
    previousRemovedPreinstalled: string[];
  }): Promise<IPluginTrashRecord | null> {
    if (!isSafeSingleSegment(options.postWallpaperFile)) {
      throw new ValidationException('Invalid wallpaper media file name');
    }
    const totalPrevBytes = options.previousFiles.reduce(
      (sum, f) => sum + f.bytes.byteLength,
      0,
    );
    if (totalPrevBytes > this.maxBytes) {
      this.logger.warn(
        `Skipping wallpaper media trash: exceeds ${this.maxBytes} bytes`,
      );
      return null;
    }

    const trashReal = await this.assertTrashDirSafe(true);
    if (!trashReal) return null;
    const opId = randomUUID();
    const entryRoot = join(trashReal, opId);
    const payloadDir = join(entryRoot, 'payload');
    try {
      await mkdir(payloadDir, { recursive: true });
      const savedNames: string[] = [];
      for (const file of options.previousFiles) {
        if (!isSafeSingleSegment(file.fileName)) {
          throw new ValidationException(
            `Invalid previous wallpaper filename "${file.fileName}"`,
          );
        }
        await writeFile(join(payloadDir, file.fileName), file.bytes);
        savedNames.push(file.fileName);
      }

      const fingerprint = await computeDirectoryFingerprint(
        payloadDir,
        this.platform,
        this.maxBytes,
      );
      if (!fingerprint) {
        await rm(entryRoot, { recursive: true, force: true }).catch(
          () => undefined,
        );
        return null;
      }

      const record: IPluginTrashRecord = {
        opId,
        pluginId: options.pluginId,
        pluginName: options.pluginName,
        version: options.version,
        folderName: options.pluginId,
        preinstalled: true,
        pluginsDir: options.pluginsDir,
        reason: 'wallpaper-media',
        createdAt: new Date().toISOString(),
        sizeBytes: fingerprint.sizeBytes,
        trashDirHash: fingerprint.hash,
        postDirHash: options.postDirHash,
        previousWallpaperFiles: savedNames,
        postWallpaperFile: options.postWallpaperFile,
        previousEntry: options.previousEntry
          ? structuredClone(options.previousEntry)
          : null,
        previousRemovedPreinstalled: [...options.previousRemovedPreinstalled],
      };

      const entries = await this.readIndex();
      const next = [record, ...entries];
      await this.evictAndWriteIndex(next);
      return record;
    } catch (error) {
      await rm(entryRoot, { recursive: true, force: true }).catch(
        () => undefined,
      );
      throw error;
    }
  }

  async list(): Promise<IPluginTrashItem[]> {
    const trashReal = await this.assertTrashDirSafe(false).catch(() => null);
    if (!trashReal) return [];
    const entries = await this.readIndex();
    const out: IPluginTrashItem[] = [];
    for (const entry of entries) {
      let available = false;
      try {
        const entryRoot = await this.assertEntryRootSafe(entry.opId, trashReal);
        if (entryRoot) {
          const payloadStat = await lstat(join(entryRoot, 'payload'));
          available =
            !payloadStat.isSymbolicLink() && payloadStat.isDirectory();
        }
      } catch {
        available = false;
      }
      out.push({
        opId: entry.opId,
        pluginId: entry.pluginId,
        pluginName: entry.pluginName,
        version: entry.version,
        reason: entry.reason,
        createdAt: entry.createdAt,
        sizeBytes: entry.sizeBytes,
        available,
      });
    }
    return out;
  }

  async get(opId: string): Promise<IPluginTrashRecord | null> {
    if (!UUID_V4_REGEX.test(opId)) return null;
    const entries = await this.readIndex();
    return entries.find((item) => item.opId === opId) ?? null;
  }

  async remove(opId: string): Promise<void> {
    if (!UUID_V4_REGEX.test(opId)) return;
    const trashReal = await this.assertTrashDirSafe(false).catch(() => null);
    if (!trashReal) return;
    const entries = await this.readIndex();
    const next = entries.filter((item) => item.opId !== opId);
    await this.writeIndexAtomic(next);
    const safeEntry = await this.assertEntryRootSafe(opId, trashReal).catch(
      () => null,
    );
    if (safeEntry) {
      await rm(safeEntry, { recursive: true, force: true }).catch(
        () => undefined,
      );
    }
  }

  private async evictAndWriteIndex(
    orderedNewestFirst: IPluginTrashRecord[],
  ): Promise<void> {
    const retained: IPluginTrashRecord[] = [];
    const evicted: IPluginTrashRecord[] = [];
    let runningBytes = 0;

    for (const entry of orderedNewestFirst) {
      if (
        retained.length < this.maxEntries &&
        runningBytes + entry.sizeBytes <= this.maxBytes
      ) {
        retained.push(entry);
        runningBytes += entry.sizeBytes;
      } else {
        evicted.push(entry);
      }
    }

    await this.writeIndexAtomic(retained);
    const trashReal = await this.assertTrashDirSafe(false).catch(() => null);
    if (!trashReal) return;
    await Promise.all(
      evicted.map(async (entry) => {
        const safeEntry = await this.assertEntryRootSafe(
          entry.opId,
          trashReal,
        ).catch(() => null);
        if (safeEntry) {
          await rm(safeEntry, { recursive: true, force: true }).catch(
            () => undefined,
          );
        }
      }),
    );
  }

  private async readIndex(): Promise<IPluginTrashRecord[]> {
    const trashReal = await this.assertTrashDirSafe(false).catch(() => null);
    if (!trashReal) return [];
    const indexPath = join(trashReal, TRASH_INDEX_FILE);
    try {
      const indexStat = await lstat(indexPath);
      if (indexStat.isSymbolicLink() || !indexStat.isFile()) {
        this.logger.warn(
          `Ignoring non-regular plugin trash index ${indexPath}`,
        );
        return [];
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      this.logger.warn(
        `Could not inspect plugin trash index ${indexPath}`,
        error,
      );
      return [];
    }

    try {
      const raw = await readFile(indexPath, 'utf8');
      const parsed: unknown = JSON.parse(raw);
      if (
        !isPlainRecord(parsed) ||
        parsed.schemaVersion !== TRASH_INDEX_VERSION ||
        !Array.isArray(parsed.entries)
      ) {
        this.logger.warn(`Ignoring invalid plugin trash index ${indexPath}`);
        return [];
      }
      const valid: IPluginTrashRecord[] = [];
      for (const item of parsed.entries) {
        if (!this.isValidRecord(item)) {
          this.logger.warn(
            `Ignoring corrupt entry in plugin trash index ${indexPath}`,
          );
          continue;
        }
        valid.push(item);
      }
      return valid;
    } catch (error) {
      this.logger.warn(
        `Ignoring corrupt plugin trash index JSON ${indexPath}`,
        error,
      );
      return [];
    }
  }

  private isValidRecord(item: unknown): item is IPluginTrashRecord {
    return (
      isPlainRecord(item) &&
      typeof item.opId === 'string' &&
      UUID_V4_REGEX.test(item.opId) &&
      typeof item.pluginId === 'string' &&
      item.pluginId.trim() !== '' &&
      typeof item.pluginName === 'string' &&
      typeof item.version === 'string' &&
      typeof item.folderName === 'string' &&
      isSafeSingleSegment(item.folderName) &&
      typeof item.preinstalled === 'boolean' &&
      typeof item.pluginsDir === 'string' &&
      item.pluginsDir.trim() !== '' &&
      (item.reason === 'uninstall' ||
        item.reason === 'overwrite' ||
        item.reason === 'wallpaper-media') &&
      typeof item.createdAt === 'string' &&
      typeof item.sizeBytes === 'number' &&
      Number.isFinite(item.sizeBytes) &&
      item.sizeBytes >= 0 &&
      typeof item.trashDirHash === 'string' &&
      SHA256_HEX_REGEX.test(item.trashDirHash) &&
      (item.postDirHash === null ||
        (typeof item.postDirHash === 'string' &&
          SHA256_HEX_REGEX.test(item.postDirHash))) &&
      Array.isArray(item.previousWallpaperFiles) &&
      item.previousWallpaperFiles.every(
        (f) => typeof f === 'string' && isSafeSingleSegment(f),
      ) &&
      (item.postWallpaperFile === null ||
        (typeof item.postWallpaperFile === 'string' &&
          isSafeSingleSegment(item.postWallpaperFile))) &&
      (item.previousEntry === null || isValidPluginEntry(item.previousEntry)) &&
      Array.isArray(item.previousRemovedPreinstalled) &&
      item.previousRemovedPreinstalled.every((s) => typeof s === 'string')
    );
  }

  private async writeIndexAtomic(entries: IPluginTrashRecord[]): Promise<void> {
    const trashReal = await this.assertTrashDirSafe(true);
    if (!trashReal) return;
    const indexPath = join(trashReal, TRASH_INDEX_FILE);
    try {
      const existingStat = await lstat(indexPath);
      if (existingStat.isSymbolicLink()) {
        await unlink(indexPath);
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }

    const tempPath = `${indexPath}.${randomUUID()}.tmp`;
    const serialized = `${JSON.stringify(
      {
        schemaVersion: TRASH_INDEX_VERSION,
        entries,
      } satisfies IPluginTrashIndexDoc,
      null,
      2,
    )}\n`;
    try {
      await writeFile(tempPath, serialized, {
        encoding: 'utf8',
        mode: 0o600,
      });
      await rename(tempPath, indexPath);
    } finally {
      await unlink(tempPath).catch(() => undefined);
    }
  }
}
