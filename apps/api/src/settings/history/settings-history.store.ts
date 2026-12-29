import type { Logger } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { dirname } from 'node:path';
import type { PathPlatform } from '@/common/utils/path.util';
import { canonicalJson } from '@/common/utils/structured-data.util';
import { resolveRecoveryConfig } from '@/config/settings/recovery-config';
import {
  parseStructuredSettingsOverrides,
  SETTINGS_SCHEMA_VERSION,
  type ISettingsOverrides,
} from '@/config/settings/settings-schema';
import {
  isDataDirWriteError,
  wrapDataDirWriteError,
} from '@/core/app-paths/app-paths.util';
import type { ISettingsHistorySummary } from '@/settings/interfaces/settings.types';
import type { ISettingsFs } from '@/settings/storage/settings-fs';

const HISTORY_SCHEMA_VERSION = 1 as const;
const SHA256_HEX_REGEX = /^[a-f0-9]{64}$/;
const MAX_ACTION_LENGTH = 64;

export interface ISettingsHistoryEntry {
  id: string;
  overrides: ISettingsOverrides;
  hash: string;
  action: string;
  time: string;
}

export interface ISettingsHistoryDocument {
  schemaVersion: typeof HISTORY_SCHEMA_VERSION;
  cursor: number;
  entries: ISettingsHistoryEntry[];
}

export type SettingsHistoryStepResult =
  | {
      status: 'ok';
      targetIndex: number;
      entry: ISettingsHistoryEntry;
      state: ISettingsHistoryDocument;
    }
  | { status: 'empty' }
  | { status: 'diverged' };

export const hashSettingsOverrides = (overrides: ISettingsOverrides): string =>
  createHash('sha256').update(canonicalJson(overrides)).digest('hex');

const emptyHistory = (): ISettingsHistoryDocument => ({
  schemaVersion: HISTORY_SCHEMA_VERSION,
  cursor: -1,
  entries: [],
});

const isNonRegularStat = (stat: {
  isSymbolicLink(): boolean;
  isFile?: () => boolean;
}): boolean =>
  stat.isSymbolicLink() ||
  (typeof stat.isFile === 'function' && !stat.isFile());

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export interface ISettingsHistoryStoreOptions {
  historyFilePath: string;
  dataDir: string;
  fs: ISettingsFs;
  platform: PathPlatform;
  logger: Logger;
  maxEntries?: number | (() => number);
}

/**
 * Persisted bounded ring buffer for reversible settings.json overrides.
 * Stores snapshots inside dataDir/cache/settings-history.json and validates
 * every entry against the structured settings schema on read.
 */
export class SettingsHistoryStore {
  private readonly historyFilePath: string;
  private readonly dataDir: string;
  private readonly fs: ISettingsFs;
  private readonly platform: PathPlatform;
  private readonly logger: Logger;
  private readonly maxEntriesResolver: () => number;

  constructor(options: ISettingsHistoryStoreOptions) {
    this.historyFilePath = options.historyFilePath;
    this.dataDir = options.dataDir;
    this.fs = options.fs;
    this.platform = options.platform;
    this.logger = options.logger;
    const raw = options.maxEntries;
    this.maxEntriesResolver =
      typeof raw === 'function'
        ? raw
        : () => raw ?? resolveRecoveryConfig().settingsHistoryMaxEntries;
  }

  private get maxEntries(): number {
    const resolved = this.maxEntriesResolver();
    return Number.isSafeInteger(resolved) && resolved >= 1
      ? resolved
      : resolveRecoveryConfig().settingsHistoryMaxEntries;
  }

  async read(): Promise<ISettingsHistoryDocument> {
    try {
      const targetStat = await this.fs.lstat(this.historyFilePath);
      if (isNonRegularStat(targetStat)) {
        this.logger.warn(
          `Ignoring non-regular settings history file ${this.historyFilePath}`,
        );
        return emptyHistory();
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return emptyHistory();
      }
      this.logger.warn(
        `Could not inspect settings history file ${this.historyFilePath}`,
        error,
      );
      return emptyHistory();
    }

    let raw: string;
    try {
      raw = await this.fs.readFile(this.historyFilePath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        this.logger.warn(
          `Could not read settings history file ${this.historyFilePath}`,
          error,
        );
      }
      return emptyHistory();
    }

    try {
      const parsed: unknown = JSON.parse(raw);
      if (
        !isPlainRecord(parsed) ||
        parsed.schemaVersion !== HISTORY_SCHEMA_VERSION ||
        !Array.isArray(parsed.entries) ||
        typeof parsed.cursor !== 'number' ||
        !Number.isInteger(parsed.cursor)
      ) {
        this.logger.warn(
          `Ignoring invalid settings history format in ${this.historyFilePath}`,
        );
        return emptyHistory();
      }

      const entries: ISettingsHistoryEntry[] = [];
      for (const item of parsed.entries) {
        if (
          !isPlainRecord(item) ||
          typeof item.id !== 'string' ||
          item.id.trim() === '' ||
          typeof item.hash !== 'string' ||
          !SHA256_HEX_REGEX.test(item.hash) ||
          typeof item.action !== 'string' ||
          item.action.trim() === '' ||
          item.action.length > MAX_ACTION_LENGTH ||
          typeof item.time !== 'string' ||
          item.time.trim() === '' ||
          !isPlainRecord(item.overrides)
        ) {
          this.logger.warn(
            `Ignoring corrupt entry in settings history file ${this.historyFilePath}`,
          );
          return emptyHistory();
        }
        const validatedOverrides = parseStructuredSettingsOverrides(
          item.overrides,
          { platform: this.platform },
        );
        if (hashSettingsOverrides(validatedOverrides) !== item.hash) {
          this.logger.warn(
            `Ignoring hash-mismatched entry in settings history file ${this.historyFilePath}`,
          );
          return emptyHistory();
        }
        entries.push({
          id: item.id,
          overrides: validatedOverrides,
          hash: item.hash,
          action: item.action,
          time: item.time,
        });
      }

      if (entries.length === 0) {
        return emptyHistory();
      }
      if (parsed.cursor < -1 || parsed.cursor >= entries.length) {
        return emptyHistory();
      }

      // Apply current configured bound if env override was tightened.
      if (entries.length > this.maxEntries) {
        const overflow = entries.length - this.maxEntries;
        const trimmed = entries.slice(overflow);
        const nextCursor = Math.max(-1, parsed.cursor - overflow);
        return {
          schemaVersion: HISTORY_SCHEMA_VERSION,
          cursor: nextCursor,
          entries: trimmed,
        };
      }

      return {
        schemaVersion: HISTORY_SCHEMA_VERSION,
        cursor: parsed.cursor,
        entries,
      };
    } catch (error) {
      this.logger.warn(
        `Ignoring corrupt settings history JSON in ${this.historyFilePath}`,
        error,
      );
      return emptyHistory();
    }
  }

  hashOverrides(overrides: ISettingsOverrides): string {
    return hashSettingsOverrides(this.normalizeOverrides(overrides));
  }

  async getSummary(
    currentOverrides: ISettingsOverrides,
  ): Promise<ISettingsHistorySummary> {
    const currentHash = this.hashOverrides(currentOverrides);
    const state = await this.read();
    if (
      state.cursor < 0 ||
      state.cursor >= state.entries.length ||
      state.entries[state.cursor].hash !== currentHash
    ) {
      return {
        canUndo: false,
        canRedo: false,
        undoLabel: null,
        redoLabel: null,
        currentHash,
      };
    }
    const canUndo = state.cursor > 0;
    const canRedo = state.cursor < state.entries.length - 1;
    return {
      canUndo,
      canRedo,
      undoLabel: canUndo ? state.entries[state.cursor].action : null,
      redoLabel: canRedo ? state.entries[state.cursor + 1].action : null,
      currentHash,
    };
  }

  async recordTransition(
    beforeOverrides: ISettingsOverrides,
    afterOverrides: ISettingsOverrides,
    action: string,
  ): Promise<void> {
    const normalizedBefore = this.normalizeOverrides(beforeOverrides);
    const normalizedAfter = this.normalizeOverrides(afterOverrides);
    const beforeHash = hashSettingsOverrides(normalizedBefore);
    const afterHash = hashSettingsOverrides(normalizedAfter);
    if (beforeHash === afterHash) return;

    const nowIso = new Date().toISOString();
    const state = await this.read();
    let entries: ISettingsHistoryEntry[];
    if (
      state.entries.length === 0 ||
      state.cursor < 0 ||
      state.cursor >= state.entries.length ||
      state.entries[state.cursor].hash !== beforeHash
    ) {
      entries = [
        {
          id: randomUUID(),
          overrides: normalizedBefore,
          hash: beforeHash,
          action: 'initial',
          time: nowIso,
        },
      ];
    } else {
      entries = state.entries.slice(0, state.cursor + 1);
    }

    entries.push({
      id: randomUUID(),
      overrides: normalizedAfter,
      hash: afterHash,
      action: action.slice(0, MAX_ACTION_LENGTH),
      time: nowIso,
    });

    if (entries.length > this.maxEntries) {
      entries = entries.slice(entries.length - this.maxEntries);
    }

    await this.writeAtomic({
      schemaVersion: HISTORY_SCHEMA_VERSION,
      cursor: entries.length - 1,
      entries,
    });
  }

  async getStepTarget(
    direction: 'undo' | 'redo',
    currentOverrides: ISettingsOverrides,
  ): Promise<SettingsHistoryStepResult> {
    const currentHash = this.hashOverrides(currentOverrides);
    const state = await this.read();
    if (
      state.cursor < 0 ||
      state.cursor >= state.entries.length ||
      state.entries[state.cursor].hash !== currentHash
    ) {
      return { status: 'diverged' };
    }

    const targetIndex =
      direction === 'undo' ? state.cursor - 1 : state.cursor + 1;
    if (targetIndex < 0 || targetIndex >= state.entries.length) {
      return { status: 'empty' };
    }

    return {
      status: 'ok',
      targetIndex,
      entry: structuredClone(state.entries[targetIndex]),
      state,
    };
  }

  async setCursor(
    state: ISettingsHistoryDocument,
    targetIndex: number,
  ): Promise<void> {
    if (targetIndex < 0 || targetIndex >= state.entries.length) {
      throw new RangeError(
        `Invalid settings history cursor index ${targetIndex}`,
      );
    }
    await this.writeAtomic({
      schemaVersion: HISTORY_SCHEMA_VERSION,
      cursor: targetIndex,
      entries: state.entries,
    });
  }

  async clear(): Promise<void> {
    try {
      await this.fs.unlink(this.historyFilePath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        this.logger.warn(
          `Could not clear settings history file ${this.historyFilePath}`,
          error,
        );
      }
    }
  }

  private normalizeOverrides(
    overrides: ISettingsOverrides,
  ): ISettingsOverrides {
    return parseStructuredSettingsOverrides(
      { ...overrides, schemaVersion: SETTINGS_SCHEMA_VERSION },
      { platform: this.platform },
    );
  }

  private async writeAtomic(doc: ISettingsHistoryDocument): Promise<void> {
    const serialized = `${JSON.stringify(doc, null, 2)}\n`;
    const tempPath = `${this.historyFilePath}.${randomUUID()}.tmp`;
    try {
      await this.fs.mkdir(dirname(this.historyFilePath));
      try {
        const existingStat = await this.fs.lstat(this.historyFilePath);
        if (existingStat.isSymbolicLink()) {
          await this.fs.unlink(this.historyFilePath);
        }
      } catch (statError) {
        if ((statError as NodeJS.ErrnoException).code !== 'ENOENT') {
          throw statError;
        }
      }
      await this.fs.writeFile(tempPath, serialized);
      await this.fs.rename(tempPath, this.historyFilePath);
    } catch (error) {
      if (isDataDirWriteError(error)) {
        throw wrapDataDirWriteError(this.dataDir, this.historyFilePath, error);
      }
      throw error;
    } finally {
      try {
        await this.fs.unlink(tempPath);
      } catch (unlinkErr) {
        if ((unlinkErr as NodeJS.ErrnoException).code !== 'ENOENT') {
          this.logger.warn(
            `Could not remove temporary settings history file ${tempPath}`,
            unlinkErr,
          );
        }
      }
    }
  }
}
