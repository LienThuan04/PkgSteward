import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Logger } from '@nestjs/common';
import { toPathPlatform } from '@/common/utils/path.util';
import {
  SETTINGS_SCHEMA_VERSION,
  type ISettingsOverrides,
} from '@/config/settings/settings-schema';
import { createSettingsFs } from '@/settings/storage/settings-fs';
import {
  hashSettingsOverrides,
  SettingsHistoryStore,
} from '@/settings/history/settings-history.store';

describe('SettingsHistoryStore', () => {
  let root: string;
  let historyPath: string;
  let store: SettingsHistoryStore;

  const baseOverrides = (
    themeMode: 'light' | 'dark' | 'system' = 'system',
    extra?: Partial<ISettingsOverrides>,
  ): ISettingsOverrides => ({
    schemaVersion: SETTINGS_SCHEMA_VERSION,
    appearance: { themeMode },
    ...extra,
  });

  beforeEach(() => {
    root = realpathSync.native(
      mkdtempSync(join(tmpdir(), 'pkgsteward-settings-hist-')),
    );
    historyPath = join(root, 'cache', 'settings-history.json');
    store = new SettingsHistoryStore({
      historyFilePath: historyPath,
      dataDir: root,
      fs: createSettingsFs(),
      platform: toPathPlatform(),
      logger: new Logger('SettingsHistoryStoreTest'),
      maxEntries: 20,
    });
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('produces order-independent canonical SHA-256 hashes', () => {
    const a: ISettingsOverrides = {
      schemaVersion: 1,
      appearance: { themeMode: 'dark', fontScale: 100 },
      behavior: { locale: 'vi' },
    };
    const b: ISettingsOverrides = {
      behavior: { locale: 'vi' },
      appearance: { fontScale: 100, themeMode: 'dark' },
      schemaVersion: 1,
    };
    expect(hashSettingsOverrides(a)).toMatch(/^[a-f0-9]{64}$/);
    expect(hashSettingsOverrides(a)).toBe(hashSettingsOverrides(b));
  });

  it('records transitions, truncates redo branch on new edit, and ignores no-ops', async () => {
    const s0 = baseOverrides('system');
    const s1 = baseOverrides('dark');
    const s2 = baseOverrides('light');
    const s3 = baseOverrides('dark', { behavior: { locale: 'en' } });

    await store.recordTransition(s0, s0, 'preferences.appearance');
    expect(await store.getSummary(s0)).toEqual({
      canUndo: false,
      canRedo: false,
      undoLabel: null,
      redoLabel: null,
      currentHash: hashSettingsOverrides(s0),
    });

    await store.recordTransition(s0, s1, 'preferences.appearance');
    await store.recordTransition(s1, s2, 'preferences.appearance');

    expect(await store.getSummary(s2)).toMatchObject({
      canUndo: true,
      canRedo: false,
      undoLabel: 'preferences.appearance',
      redoLabel: null,
    });

    const undoStep = await store.getStepTarget('undo', s2);
    expect(undoStep.status).toBe('ok');
    if (undoStep.status !== 'ok') return;
    expect(undoStep.entry.overrides).toEqual(s1);
    await store.setCursor(undoStep.state, undoStep.targetIndex);

    expect(await store.getSummary(s1)).toMatchObject({
      canUndo: true,
      canRedo: true,
      undoLabel: 'preferences.appearance',
      redoLabel: 'preferences.appearance',
    });

    // Branching edit discards s2 from redo stack
    await store.recordTransition(s1, s3, 'preferences.behavior');
    expect(await store.getSummary(s3)).toMatchObject({
      canUndo: true,
      canRedo: false,
      undoLabel: 'preferences.behavior',
      redoLabel: null,
    });
    expect(await store.getStepTarget('redo', s3)).toEqual({ status: 'empty' });
  });

  it('caps history at maxEntries using FIFO eviction', async () => {
    let prev: ISettingsOverrides = {
      schemaVersion: SETTINGS_SCHEMA_VERSION,
      appearance: { surfaceOpacity: 50 },
    };
    for (let i = 1; i <= 25; i += 1) {
      const next: ISettingsOverrides = {
        schemaVersion: SETTINGS_SCHEMA_VERSION,
        appearance: { surfaceOpacity: 50 + i },
      };
      await store.recordTransition(prev, next, 'preferences.appearance');
      prev = next;
    }

    const parsed = JSON.parse(readFileSync(historyPath, 'utf8')) as {
      cursor: number;
      entries: Array<{ overrides: ISettingsOverrides }>;
    };
    expect(parsed.entries).toHaveLength(20);
    expect(parsed.cursor).toBe(19);
    // Oldest retained entry should be opacity = 56 (25 - 19 = 6 -> 50 + 6 = 56)
    expect(parsed.entries[0].overrides.appearance?.surfaceOpacity).toBe(56);
    expect(parsed.entries[19].overrides.appearance?.surfaceOpacity).toBe(75);
  });

  it('reports diverged when settings.json was edited externally', async () => {
    const s0 = baseOverrides('system');
    const s1 = baseOverrides('dark');
    const external = baseOverrides('light');

    await store.recordTransition(s0, s1, 'preferences.appearance');

    expect(await store.getSummary(external)).toEqual({
      canUndo: false,
      canRedo: false,
      undoLabel: null,
      redoLabel: null,
      currentHash: hashSettingsOverrides(external),
    });
    expect(await store.getStepTarget('undo', external)).toEqual({
      status: 'diverged',
    });
  });

  it('recovers cleanly from corrupt history JSON or symlinked history file', async () => {
    mkdirSync(join(root, 'cache'), { recursive: true });
    writeFileSync(historyPath, '{not valid json', 'utf8');

    const s0 = baseOverrides('system');
    expect(await store.getSummary(s0)).toEqual({
      canUndo: false,
      canRedo: false,
      undoLabel: null,
      redoLabel: null,
      currentHash: hashSettingsOverrides(s0),
    });

    await store.recordTransition(s0, baseOverrides('dark'), 'update');
    expect((await store.getSummary(baseOverrides('dark'))).canUndo).toBe(true);

    // Symlink check: ignore symlinked history file on read
    rmSync(historyPath, { force: true });
    const outside = join(root, 'outside.json');
    writeFileSync(outside, '{}', 'utf8');
    try {
      symlinkSync(outside, historyPath);
      expect((await store.getSummary(baseOverrides('dark'))).canUndo).toBe(
        false,
      );
    } catch {
      // Symlink creation may be restricted without elevated privileges on Windows
    }
  });

  it('clears persisted history when requested', async () => {
    const s0 = baseOverrides('system');
    const s1 = baseOverrides('dark');
    await store.recordTransition(s0, s1, 'preferences.appearance');
    expect((await store.getSummary(s1)).canUndo).toBe(true);

    await store.clear();
    expect((await store.getSummary(s1)).canUndo).toBe(false);
  });
});
