import {
  DEFAULT_RECOVERY_CONFIG,
  resolveRecoveryConfig,
} from '@/config/recovery-config';

describe('recovery-config', () => {
  it('loads frozen defaults from recovery-defaults.config.json', () => {
    expect(Object.isFrozen(DEFAULT_RECOVERY_CONFIG)).toBe(true);
    expect(DEFAULT_RECOVERY_CONFIG).toEqual({
      settingsHistoryMaxEntries: 20,
      pluginTrashMaxEntries: 5,
      pluginTrashMaxBytes: 157_286_400,
      pmRollbackMaxEntries: 20,
      pmRollbackMaxTotalBytes: 5_242_880,
      auditLogDefaultLimit: 50,
      auditLogMaxLimit: 200,
      auditLogTailReadBytes: 524_288,
      explorerLaunchTimeoutMs: 5_000,
    });
  });

  it('applies valid positive integer env overrides and clamps to safe bounds', () => {
    expect(
      resolveRecoveryConfig({
        PKGSTEWARD_SETTINGS_HISTORY_MAX: '40',
        PKGSTEWARD_PLUGIN_TRASH_MAX_ENTRIES: '10',
        PKGSTEWARD_PLUGIN_TRASH_MAX_BYTES: '2097152',
      }),
    ).toMatchObject({
      settingsHistoryMaxEntries: 40,
      pluginTrashMaxEntries: 10,
      pluginTrashMaxBytes: 2_097_152,
    });

    expect(
      resolveRecoveryConfig({
        PKGSTEWARD_SETTINGS_HISTORY_MAX: '999',
        PKGSTEWARD_PLUGIN_TRASH_MAX_ENTRIES: '500',
        PKGSTEWARD_PLUGIN_TRASH_MAX_BYTES: '999999999999',
      }),
    ).toMatchObject({
      settingsHistoryMaxEntries: 100,
      pluginTrashMaxEntries: 50,
      pluginTrashMaxBytes: 1_073_741_824,
    });

    expect(
      resolveRecoveryConfig({
        PKGSTEWARD_SETTINGS_HISTORY_MAX: '0',
        PKGSTEWARD_PLUGIN_TRASH_MAX_ENTRIES: '-2',
        PKGSTEWARD_PLUGIN_TRASH_MAX_BYTES: '100',
      }),
    ).toMatchObject({
      settingsHistoryMaxEntries: 1,
      pluginTrashMaxEntries: 1,
      pluginTrashMaxBytes: 1_048_576,
    });
  });

  it('falls back to defaults on blank or non-integer env values', () => {
    expect(
      resolveRecoveryConfig({
        PKGSTEWARD_SETTINGS_HISTORY_MAX: '   ',
        PKGSTEWARD_PLUGIN_TRASH_MAX_ENTRIES: 'abc',
        PKGSTEWARD_PLUGIN_TRASH_MAX_BYTES: '12.5',
      }),
    ).toEqual(DEFAULT_RECOVERY_CONFIG);
  });
});
