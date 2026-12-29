import {
  buildRecoveryConfig,
  createDefaultRecoveryConfig,
  DEFAULT_RECOVERY_CONFIG,
  RECOVERY_CONFIG_BOUNDS,
  RECOVERY_CONFIG_ENV_KEYS,
  resolveRecoveryConfig,
} from '@/config/settings/recovery-config';

describe('recovery-config', () => {
  it('loads frozen defaults, bounds, and env key mappings for all 9 recovery limits', () => {
    expect(Object.isFrozen(DEFAULT_RECOVERY_CONFIG)).toBe(true);
    expect(Object.isFrozen(RECOVERY_CONFIG_BOUNDS)).toBe(true);
    expect(Object.isFrozen(RECOVERY_CONFIG_ENV_KEYS)).toBe(true);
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
    expect(RECOVERY_CONFIG_ENV_KEYS).toEqual({
      settingsHistoryMaxEntries: 'PKGSTEWARD_SETTINGS_HISTORY_MAX',
      pluginTrashMaxEntries: 'PKGSTEWARD_PLUGIN_TRASH_MAX_ENTRIES',
      pluginTrashMaxBytes: 'PKGSTEWARD_PLUGIN_TRASH_MAX_BYTES',
      pmRollbackMaxEntries: 'PKGSTEWARD_PM_ROLLBACK_MAX_ENTRIES',
      pmRollbackMaxTotalBytes: 'PKGSTEWARD_PM_ROLLBACK_MAX_BYTES',
      auditLogDefaultLimit: 'PKGSTEWARD_AUDIT_LOG_DEFAULT_LIMIT',
      auditLogMaxLimit: 'PKGSTEWARD_AUDIT_LOG_MAX_LIMIT',
      auditLogTailReadBytes: 'PKGSTEWARD_AUDIT_LOG_TAIL_BYTES',
      explorerLaunchTimeoutMs: 'PKGSTEWARD_EXPLORER_TIMEOUT_MS',
    });
    const copy = createDefaultRecoveryConfig();
    expect(copy).toEqual(DEFAULT_RECOVERY_CONFIG);
    expect(copy).not.toBe(DEFAULT_RECOVERY_CONFIG);
  });

  it('applies valid integer env overrides across all 9 keys and clamps to safe bounds', () => {
    expect(
      resolveRecoveryConfig({
        PKGSTEWARD_SETTINGS_HISTORY_MAX: '40',
        PKGSTEWARD_PLUGIN_TRASH_MAX_ENTRIES: '10',
        PKGSTEWARD_PLUGIN_TRASH_MAX_BYTES: '2097152',
        PKGSTEWARD_PM_ROLLBACK_MAX_ENTRIES: '35',
        PKGSTEWARD_PM_ROLLBACK_MAX_BYTES: '8388608',
        PKGSTEWARD_AUDIT_LOG_DEFAULT_LIMIT: '80',
        PKGSTEWARD_AUDIT_LOG_MAX_LIMIT: '400',
        PKGSTEWARD_AUDIT_LOG_TAIL_BYTES: '1048576',
        PKGSTEWARD_EXPLORER_TIMEOUT_MS: '12000',
      }),
    ).toEqual({
      settingsHistoryMaxEntries: 40,
      pluginTrashMaxEntries: 10,
      pluginTrashMaxBytes: 2_097_152,
      pmRollbackMaxEntries: 35,
      pmRollbackMaxTotalBytes: 8_388_608,
      auditLogDefaultLimit: 80,
      auditLogMaxLimit: 400,
      auditLogTailReadBytes: 1_048_576,
      explorerLaunchTimeoutMs: 12_000,
    });

    expect(
      resolveRecoveryConfig({
        PKGSTEWARD_SETTINGS_HISTORY_MAX: '999',
        PKGSTEWARD_PLUGIN_TRASH_MAX_ENTRIES: '500',
        PKGSTEWARD_PLUGIN_TRASH_MAX_BYTES: '999999999999',
        PKGSTEWARD_PM_ROLLBACK_MAX_ENTRIES: '999',
        PKGSTEWARD_PM_ROLLBACK_MAX_BYTES: '999999999',
        PKGSTEWARD_AUDIT_LOG_DEFAULT_LIMIT: '9999',
        PKGSTEWARD_AUDIT_LOG_MAX_LIMIT: '9999',
        PKGSTEWARD_AUDIT_LOG_TAIL_BYTES: '99999999',
        PKGSTEWARD_EXPLORER_TIMEOUT_MS: '999999',
      }),
    ).toEqual({
      settingsHistoryMaxEntries: 100,
      pluginTrashMaxEntries: 50,
      pluginTrashMaxBytes: 1_073_741_824,
      pmRollbackMaxEntries: 100,
      pmRollbackMaxTotalBytes: 52_428_800,
      auditLogDefaultLimit: 500,
      auditLogMaxLimit: 1_000,
      auditLogTailReadBytes: 10_485_760,
      explorerLaunchTimeoutMs: 60_000,
    });

    expect(
      resolveRecoveryConfig({
        PKGSTEWARD_SETTINGS_HISTORY_MAX: '0',
        PKGSTEWARD_PLUGIN_TRASH_MAX_ENTRIES: '-2',
        PKGSTEWARD_PLUGIN_TRASH_MAX_BYTES: '100',
        PKGSTEWARD_PM_ROLLBACK_MAX_ENTRIES: '0',
        PKGSTEWARD_PM_ROLLBACK_MAX_BYTES: '50',
        PKGSTEWARD_AUDIT_LOG_DEFAULT_LIMIT: '0',
        PKGSTEWARD_AUDIT_LOG_MAX_LIMIT: '0',
        PKGSTEWARD_AUDIT_LOG_TAIL_BYTES: '100',
        PKGSTEWARD_EXPLORER_TIMEOUT_MS: '10',
      }),
    ).toEqual({
      settingsHistoryMaxEntries: 1,
      pluginTrashMaxEntries: 1,
      pluginTrashMaxBytes: 1_048_576,
      pmRollbackMaxEntries: 1,
      pmRollbackMaxTotalBytes: 1_048_576,
      auditLogDefaultLimit: 1,
      auditLogMaxLimit: 1,
      auditLogTailReadBytes: 65_536,
      explorerLaunchTimeoutMs: 1_000,
    });
  });

  it('clamps auditLogDefaultLimit down to auditLogMaxLimit when default exceeds max', () => {
    expect(
      resolveRecoveryConfig({
        PKGSTEWARD_AUDIT_LOG_DEFAULT_LIMIT: '250',
        PKGSTEWARD_AUDIT_LOG_MAX_LIMIT: '120',
      }),
    ).toMatchObject({
      auditLogDefaultLimit: 120,
      auditLogMaxLimit: 120,
    });

    const built = buildRecoveryConfig({
      ...DEFAULT_RECOVERY_CONFIG,
      auditLogDefaultLimit: 300,
      auditLogMaxLimit: 100,
    });
    expect(Object.isFrozen(built)).toBe(true);
    expect(built.auditLogDefaultLimit).toBe(100);
    expect(built.auditLogMaxLimit).toBe(100);
  });

  it('falls back to defaults on blank or non-integer env values', () => {
    expect(
      resolveRecoveryConfig({
        PKGSTEWARD_SETTINGS_HISTORY_MAX: '   ',
        PKGSTEWARD_PLUGIN_TRASH_MAX_ENTRIES: 'abc',
        PKGSTEWARD_PLUGIN_TRASH_MAX_BYTES: '12.5',
        PKGSTEWARD_PM_ROLLBACK_MAX_ENTRIES: '',
        PKGSTEWARD_PM_ROLLBACK_MAX_BYTES: 'NaN',
        PKGSTEWARD_AUDIT_LOG_DEFAULT_LIMIT: '10.2',
        PKGSTEWARD_AUDIT_LOG_MAX_LIMIT: 'nope',
        PKGSTEWARD_AUDIT_LOG_TAIL_BYTES: '   ',
        PKGSTEWARD_EXPLORER_TIMEOUT_MS: '5s',
      }),
    ).toEqual(DEFAULT_RECOVERY_CONFIG);
  });
});
