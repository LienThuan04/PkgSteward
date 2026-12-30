import {
  Inject,
  Injectable,
  Optional,
  type OnModuleDestroy,
} from '@nestjs/common';
import { constants as fsConstants } from 'node:fs';
import { lstat, open, rename, rm, stat } from 'fs/promises';
import {
  DEFAULT_RECOVERY_CONFIG,
  type IRecoveryConfig,
} from '@/config/settings/recovery-config';
import { AppPathsService } from '@/core/app-paths/app-paths.service';
import { PKGSTEWARD_DEFAULTS } from '@/config/pkgsteward-defaults';
import { RuntimeConfigService } from '@/core/runtime-config/runtime-config.service';
import type {
  IAuditLogEntry,
  IAuditLogQuery,
  IAuditLogQueryResult,
  IAuditLogService,
  IAuditRecord,
} from '@/core/audit-log/interfaces/audit-log.types';
import type { RiskLevel } from '@/core/risk/interfaces/risk.types';

export const AUDIT_LOG_MAX_BYTES =
  PKGSTEWARD_DEFAULTS.recovery.defaults.auditLogMaxBytes;
export const AUDIT_LOG_MAX_ARCHIVES =
  PKGSTEWARD_DEFAULTS.recovery.defaults.auditLogMaxArchives;
export const AUDIT_LOG_OPTIONS = Symbol('AUDIT_LOG_OPTIONS');

const MAX_TARGETS_RETURNED =
  PKGSTEWARD_DEFAULTS.recovery.defaults.auditLogMaxTargetsReturned;
const MAX_FIELD_CHARS =
  PKGSTEWARD_DEFAULTS.recovery.defaults.auditLogMaxFieldChars;
const MAX_OPERATION_FILTER_CHARS = 64;
// eslint-disable-next-line no-control-regex
const CONTROL_CHAR_REGEX = /[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g;
const URL_CREDENTIAL_REGEX = /:\/\/[^/?#\s]+@/g;
const VALID_RISK_LEVELS = new Set<RiskLevel>(['low', 'medium', 'high']);

export interface IAuditLogOptions {
  maxBytes?: number;
  maxArchives?: number;
  tailReadBytes?: number;
}

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function sanitizeAuditText(raw: string, maxLength = MAX_FIELD_CHARS): string {
  const cleaned = raw
    .replace(CONTROL_CHAR_REGEX, '')
    .replace(URL_CREDENTIAL_REGEX, '://***@');
  return cleaned.length > maxLength ? cleaned.slice(0, maxLength) : cleaned;
}

function parseSanitizedEntry(line: string): IAuditLogEntry | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return null;
  }
  if (!isPlainRecord(parsed)) return null;
  if (
    typeof parsed.time !== 'string' ||
    parsed.time.trim() === '' ||
    typeof parsed.operation !== 'string' ||
    parsed.operation.trim() === '' ||
    typeof parsed.operationId !== 'string' ||
    parsed.operationId.trim() === '' ||
    (parsed.phase !== 'intent' && parsed.phase !== 'result') ||
    !isPlainRecord(parsed.risk) ||
    typeof parsed.risk.level !== 'string' ||
    !VALID_RISK_LEVELS.has(parsed.risk.level as RiskLevel) ||
    !Array.isArray(parsed.risk.codes)
  ) {
    return null;
  }

  const rawTargets = Array.isArray(parsed.targets)
    ? parsed.targets.filter((item): item is string => typeof item === 'string')
    : [];
  const entry: IAuditLogEntry = {
    time: sanitizeAuditText(parsed.time, 64),
    operation: sanitizeAuditText(parsed.operation, 128),
    operationId: sanitizeAuditText(parsed.operationId, 128),
    phase: parsed.phase,
    targets: rawTargets
      .slice(0, MAX_TARGETS_RETURNED)
      .map((item) => sanitizeAuditText(item)),
    targetCount: rawTargets.length,
    risk: {
      level: parsed.risk.level as RiskLevel,
      codes: parsed.risk.codes
        .filter((item): item is string => typeof item === 'string')
        .slice(0, 32)
        .map((code) => sanitizeAuditText(code, 64)),
    },
    result:
      typeof parsed.result === 'string' ? sanitizeAuditText(parsed.result) : '',
  };
  if (typeof parsed.method === 'string') {
    entry.method = sanitizeAuditText(parsed.method, 64);
  }
  if (parsed.errorCode === null || typeof parsed.errorCode === 'string') {
    entry.errorCode =
      parsed.errorCode === null
        ? null
        : sanitizeAuditText(parsed.errorCode, 128);
  }
  return entry;
}

@Injectable()
export class AuditLogService implements IAuditLogService, OnModuleDestroy {
  private pending: Promise<void> = Promise.resolve();
  private readonly maxBytes: number;
  private readonly maxArchives: number;
  private readonly explicitTailReadBytes?: number;

  constructor(
    private readonly appPaths: AppPathsService,
    @Optional()
    @Inject(AUDIT_LOG_OPTIONS)
    options?: IAuditLogOptions,
    @Optional()
    private readonly runtimeConfig?: RuntimeConfigService,
  ) {
    this.maxBytes = options?.maxBytes ?? AUDIT_LOG_MAX_BYTES;
    this.maxArchives = options?.maxArchives ?? AUDIT_LOG_MAX_ARCHIVES;
    this.explicitTailReadBytes = options?.tailReadBytes;
  }

  getLiveRecoveryLimits(): Pick<
    IRecoveryConfig,
    'auditLogDefaultLimit' | 'auditLogMaxLimit' | 'auditLogTailReadBytes'
  > {
    const live =
      this.runtimeConfig?.getRecoveryConfig() ?? DEFAULT_RECOVERY_CONFIG;
    return {
      auditLogDefaultLimit: live.auditLogDefaultLimit,
      auditLogMaxLimit: live.auditLogMaxLimit,
      auditLogTailReadBytes:
        this.explicitTailReadBytes ?? live.auditLogTailReadBytes,
    };
  }

  async onModuleDestroy(): Promise<void> {
    await this.pending.catch(() => undefined);
  }

  private archivePath(index: number): string {
    const base = this.appPaths.auditLogFilePath;
    if (base.endsWith('.jsonl')) {
      return `${base.slice(0, -'.jsonl'.length)}.${index}.jsonl`;
    }
    return `${base}.${index}`;
  }

  private async rotateIfNeeded(): Promise<void> {
    let fileStat: Awaited<ReturnType<typeof stat>>;
    try {
      fileStat = await stat(this.appPaths.auditLogFilePath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw error;
    }
    if (!fileStat.isFile() || fileStat.size < this.maxBytes) return;

    await rm(this.archivePath(this.maxArchives), { force: true });
    for (let i = this.maxArchives - 1; i >= 1; i -= 1) {
      try {
        await rename(this.archivePath(i), this.archivePath(i + 1));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
    }
    try {
      await rename(this.appPaths.auditLogFilePath, this.archivePath(1));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }

  append(record: IAuditRecord): Promise<void> {
    const write = this.pending.then(async () => {
      const line =
        JSON.stringify({ time: new Date().toISOString(), ...record }) + '\n';
      await this.appPaths.ensureDir('logs');
      await this.rotateIfNeeded();
      const fh = await open(this.appPaths.auditLogFilePath, 'a', 0o600);
      try {
        await fh.writeFile(line, 'utf8');
        if (record.phase === 'intent') {
          await fh.sync();
        }
      } finally {
        await fh.close();
      }
    });

    // Recover only the queue tail; the caller keeps the original rejection.
    this.pending = write.catch(() => undefined);
    return write;
  }

  async readRecent(query?: IAuditLogQuery): Promise<IAuditLogQueryResult> {
    await this.pending.catch(() => undefined);

    const limits = this.getLiveRecoveryLimits();
    const rawLimit = query?.limit;
    const requested =
      typeof rawLimit === 'number' && Number.isFinite(rawLimit)
        ? rawLimit
        : limits.auditLogDefaultLimit;
    const limit = Math.min(
      Math.max(1, Math.trunc(requested)),
      limits.auditLogMaxLimit,
    );
    const phaseFilter = query?.phase;
    const opPrefix = (query?.operation ?? '')
      .trim()
      .slice(0, MAX_OPERATION_FILTER_CHARS);

    const files = [
      this.appPaths.auditLogFilePath,
      ...Array.from({ length: this.maxArchives }, (_, idx) =>
        this.archivePath(idx + 1),
      ),
    ];

    const collected: IAuditLogEntry[] = [];
    let truncated = false;

    for (const filePath of files) {
      if (collected.length > limit) break;
      let fileStat: Awaited<ReturnType<typeof lstat>>;
      try {
        fileStat = await lstat(filePath);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
        continue;
      }
      if (fileStat.isSymbolicLink() || !fileStat.isFile()) continue;
      if (fileStat.size === 0) continue;

      const offset = Math.max(0, fileStat.size - limits.auditLogTailReadBytes);
      const readLength = fileStat.size - offset;
      const openFlags =
        fsConstants.O_RDONLY |
        (typeof fsConstants.O_NOFOLLOW === 'number'
          ? fsConstants.O_NOFOLLOW
          : 0);
      const buffer = Buffer.allocUnsafe(readLength);
      let fh: Awaited<ReturnType<typeof open>> | undefined;
      let bytesRead: number;
      try {
        fh = await open(filePath, openFlags);
        const fdStat = await fh.stat();
        if (
          !fdStat.isFile() ||
          fdStat.dev !== fileStat.dev ||
          fdStat.ino !== fileStat.ino
        ) {
          continue;
        }
        const readResult = await fh.read(buffer, 0, readLength, offset);
        bytesRead = readResult.bytesRead;
      } catch {
        continue;
      } finally {
        await fh?.close().catch(() => undefined);
      }

      let text = buffer.subarray(0, bytesRead).toString('utf8');
      if (offset > 0) {
        truncated = true;
        const firstNewline = text.indexOf('\n');
        if (firstNewline === -1) continue;
        text = text.slice(firstNewline + 1);
      }

      const lines = text.split(/\r?\n/);
      for (let i = lines.length - 1; i >= 0; i -= 1) {
        const line = lines[i].trim();
        if (!line) continue;
        const entry = parseSanitizedEntry(line);
        if (!entry) continue;
        if (phaseFilter && entry.phase !== phaseFilter) continue;
        if (opPrefix && !entry.operation.startsWith(opPrefix)) continue;
        collected.push(entry);
        if (collected.length > limit) break;
      }
    }

    const hasMore = collected.length > limit;
    return {
      entries: collected.slice(0, limit),
      hasMore,
      truncated,
    };
  }
}
