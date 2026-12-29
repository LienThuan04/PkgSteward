import type { Logger } from '@nestjs/common';
import {
  lstat,
  mkdir,
  readFile,
  rename,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { dirname } from 'node:path';
import { toComparable, type PathPlatform } from '@/common/utils/path.util';
import { DEFAULT_RECOVERY_CONFIG } from '@/config/settings/recovery-config';

const SCHEMA_VERSION = 1 as const;
const MAX_SINGLE_ENTRY_BYTES = 1_048_576;
const UUID_V4_REGEX =
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const SHA256_HEX_REGEX = /^[a-f0-9]{64}$/;
const BASE64_REGEX =
  /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

export interface IPmManifestIdentity {
  dev: number;
  ino: number;
  size: number;
  mtimeMs: number;
  ctimeMs: number;
}

/** Compares a persisted plain file identity snapshot against a live regular file stat. */
export function matchesManifestIdentity(
  expected: IPmManifestIdentity,
  actual: {
    dev: number;
    ino: number;
    size: number;
    mtimeMs: number;
    ctimeMs: number;
    isFile(): boolean;
    isSymbolicLink(): boolean;
  },
): boolean {
  return (
    actual.isFile() &&
    !actual.isSymbolicLink() &&
    expected.dev === actual.dev &&
    expected.ino === actual.ino &&
    expected.size === actual.size &&
    expected.mtimeMs === actual.mtimeMs &&
    expected.ctimeMs === actual.ctimeMs
  );
}

export interface IPmRollbackRecord {
  rollbackId: string;
  path: string;
  beforePin: string | null;
  afterPin: string;
  beforeBytes: Buffer;
  afterSha256: string;
  afterIdentity: IPmManifestIdentity;
  savedAt: string;
}

interface IPmRollbackStoredEntry {
  rollbackId: string;
  path: string;
  beforePin: string | null;
  afterPin: string;
  beforeBytesBase64: string;
  afterSha256: string;
  afterIdentity: IPmManifestIdentity;
  savedAt: string;
}

interface IPmRollbackDocument {
  schemaVersion: typeof SCHEMA_VERSION;
  entries: IPmRollbackStoredEntry[];
}

export interface IPmRollbackStoreOptions {
  filePath: string;
  platform: PathPlatform;
  logger: Logger;
  maxEntries?: number | (() => number);
  maxTotalBytes?: number | (() => number);
}

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isValidIdentity = (value: unknown): value is IPmManifestIdentity =>
  isPlainRecord(value) &&
  typeof value.dev === 'number' &&
  Number.isFinite(value.dev) &&
  typeof value.ino === 'number' &&
  Number.isFinite(value.ino) &&
  typeof value.size === 'number' &&
  Number.isFinite(value.size) &&
  typeof value.mtimeMs === 'number' &&
  Number.isFinite(value.mtimeMs) &&
  typeof value.ctimeMs === 'number' &&
  Number.isFinite(value.ctimeMs);

/**
 * Bounded LRU store under dataDir/cache/pm-pin-rollback.json holding exact
 * pre-pin package.json bytes for 1-step hash- and identity-verified rollback.
 */
export class PmRollbackStore {
  private readonly filePath: string;
  private readonly platform: PathPlatform;
  private readonly logger: Logger;
  private readonly maxEntriesResolver: () => number;
  private readonly maxTotalBytesResolver: () => number;

  constructor(options: IPmRollbackStoreOptions) {
    this.filePath = options.filePath;
    this.platform = options.platform;
    this.logger = options.logger;
    const rawEntries = options.maxEntries;
    const rawTotalBytes = options.maxTotalBytes;
    this.maxEntriesResolver =
      typeof rawEntries === 'function'
        ? rawEntries
        : () => rawEntries ?? DEFAULT_RECOVERY_CONFIG.pmRollbackMaxEntries;
    this.maxTotalBytesResolver =
      typeof rawTotalBytes === 'function'
        ? rawTotalBytes
        : () =>
            rawTotalBytes ?? DEFAULT_RECOVERY_CONFIG.pmRollbackMaxTotalBytes;
  }

  private get maxEntries(): number {
    const resolved = this.maxEntriesResolver();
    return Number.isSafeInteger(resolved) && resolved >= 1
      ? resolved
      : DEFAULT_RECOVERY_CONFIG.pmRollbackMaxEntries;
  }

  private get maxTotalBytes(): number {
    const resolved = this.maxTotalBytesResolver();
    return Number.isSafeInteger(resolved) && resolved >= 1
      ? resolved
      : DEFAULT_RECOVERY_CONFIG.pmRollbackMaxTotalBytes;
  }

  async get(projectPath: string): Promise<IPmRollbackRecord | null> {
    const key = toComparable(projectPath, this.platform);
    const records = await this.readRecords();
    const match = records.find(
      (entry) => toComparable(entry.path, this.platform) === key,
    );
    return match ? this.cloneRecord(match) : null;
  }

  async save(record: IPmRollbackRecord): Promise<void> {
    const key = toComparable(record.path, this.platform);
    const existing = await this.readRecords();
    const filtered = existing.filter(
      (entry) => toComparable(entry.path, this.platform) !== key,
    );
    const removedExisting = filtered.length !== existing.length;

    if (
      record.beforeBytes.byteLength > MAX_SINGLE_ENTRY_BYTES ||
      record.beforeBytes.byteLength > this.maxTotalBytes
    ) {
      this.logger.warn(
        `Skipping PM pin rollback cache for "${record.path}": manifest exceeds byte limit`,
      );
      if (removedExisting) {
        await this.writeRecordsAtomic(filtered);
      }
      return;
    }

    const ordered = [this.cloneRecord(record), ...filtered];
    const retained: IPmRollbackRecord[] = [];
    let totalBytes = 0;
    for (const item of ordered) {
      if (
        retained.length < this.maxEntries &&
        totalBytes + item.beforeBytes.byteLength <= this.maxTotalBytes
      ) {
        retained.push(item);
        totalBytes += item.beforeBytes.byteLength;
      }
    }
    await this.writeRecordsAtomic(retained);
  }

  async delete(projectPath: string): Promise<void> {
    const key = toComparable(projectPath, this.platform);
    const existing = await this.readRecords();
    const filtered = existing.filter(
      (entry) => toComparable(entry.path, this.platform) !== key,
    );
    if (filtered.length !== existing.length) {
      await this.writeRecordsAtomic(filtered);
    }
  }

  private cloneRecord(record: IPmRollbackRecord): IPmRollbackRecord {
    return {
      rollbackId: record.rollbackId,
      path: record.path,
      beforePin: record.beforePin,
      afterPin: record.afterPin,
      beforeBytes: Buffer.from(record.beforeBytes),
      afterSha256: record.afterSha256,
      afterIdentity: { ...record.afterIdentity },
      savedAt: record.savedAt,
    };
  }

  private async readRecords(): Promise<IPmRollbackRecord[]> {
    try {
      const fileStat = await lstat(this.filePath);
      if (fileStat.isSymbolicLink() || !fileStat.isFile()) {
        this.logger.warn(
          `Ignoring non-regular PM rollback store ${this.filePath}`,
        );
        return [];
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      this.logger.warn(
        `Could not inspect PM rollback store ${this.filePath}`,
        error,
      );
      return [];
    }

    try {
      const raw = await readFile(this.filePath, 'utf8');
      const parsed: unknown = JSON.parse(raw);
      if (
        !isPlainRecord(parsed) ||
        parsed.schemaVersion !== SCHEMA_VERSION ||
        !Array.isArray(parsed.entries)
      ) {
        this.logger.warn(
          `Ignoring invalid PM rollback store format in ${this.filePath}`,
        );
        return [];
      }
      const valid: IPmRollbackRecord[] = [];
      for (const item of parsed.entries) {
        const record = this.parseEntry(item);
        if (!record) {
          this.logger.warn(
            `Ignoring corrupt entry in PM rollback store ${this.filePath}`,
          );
          continue;
        }
        valid.push(record);
      }
      return valid;
    } catch (error) {
      this.logger.warn(
        `Ignoring corrupt PM rollback store JSON ${this.filePath}`,
        error,
      );
      return [];
    }
  }

  private parseEntry(item: unknown): IPmRollbackRecord | null {
    if (
      !isPlainRecord(item) ||
      typeof item.rollbackId !== 'string' ||
      !UUID_V4_REGEX.test(item.rollbackId) ||
      typeof item.path !== 'string' ||
      item.path.trim() === '' ||
      (item.beforePin !== null && typeof item.beforePin !== 'string') ||
      typeof item.afterPin !== 'string' ||
      item.afterPin.trim() === '' ||
      typeof item.beforeBytesBase64 !== 'string' ||
      !BASE64_REGEX.test(item.beforeBytesBase64) ||
      typeof item.afterSha256 !== 'string' ||
      !SHA256_HEX_REGEX.test(item.afterSha256) ||
      !isValidIdentity(item.afterIdentity) ||
      typeof item.savedAt !== 'string' ||
      item.savedAt.trim() === ''
    ) {
      return null;
    }

    const beforeBytes = Buffer.from(item.beforeBytesBase64, 'base64');
    if (beforeBytes.byteLength > MAX_SINGLE_ENTRY_BYTES) {
      return null;
    }
    return {
      rollbackId: item.rollbackId,
      path: item.path,
      beforePin: item.beforePin,
      afterPin: item.afterPin,
      beforeBytes,
      afterSha256: item.afterSha256,
      afterIdentity: {
        dev: item.afterIdentity.dev,
        ino: item.afterIdentity.ino,
        size: item.afterIdentity.size,
        mtimeMs: item.afterIdentity.mtimeMs,
        ctimeMs: item.afterIdentity.ctimeMs,
      },
      savedAt: item.savedAt,
    };
  }

  private async writeRecordsAtomic(
    records: IPmRollbackRecord[],
  ): Promise<void> {
    await mkdir(dirname(this.filePath), { recursive: true });
    try {
      const existingStat = await lstat(this.filePath);
      if (existingStat.isSymbolicLink()) {
        await unlink(this.filePath);
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }

    const doc: IPmRollbackDocument = {
      schemaVersion: SCHEMA_VERSION,
      entries: records.map((entry) => ({
        rollbackId: entry.rollbackId,
        path: entry.path,
        beforePin: entry.beforePin,
        afterPin: entry.afterPin,
        beforeBytesBase64: entry.beforeBytes.toString('base64'),
        afterSha256: entry.afterSha256,
        afterIdentity: entry.afterIdentity,
        savedAt: entry.savedAt,
      })),
    };
    const tempPath = `${this.filePath}.${randomUUID()}.tmp`;
    const serialized = `${JSON.stringify(doc, null, 2)}\n`;
    try {
      await writeFile(tempPath, serialized, {
        encoding: 'utf8',
        mode: 0o600,
      });
      await rename(tempPath, this.filePath);
    } finally {
      await unlink(tempPath).catch(() => undefined);
    }
  }
}
