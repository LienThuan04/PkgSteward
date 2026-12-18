import defaultRecoveryJson from '@/config/recovery-defaults.config.json';

export const RECOVERY_CONFIG_ENV_KEYS = Object.freeze({
  settingsHistoryMaxEntries: 'PKGSTEWARD_SETTINGS_HISTORY_MAX',
  pluginTrashMaxEntries: 'PKGSTEWARD_PLUGIN_TRASH_MAX_ENTRIES',
  pluginTrashMaxBytes: 'PKGSTEWARD_PLUGIN_TRASH_MAX_BYTES',
});

export interface IRecoveryConfig {
  readonly settingsHistoryMaxEntries: number;
  readonly pluginTrashMaxEntries: number;
  readonly pluginTrashMaxBytes: number;
  readonly pmRollbackMaxEntries: number;
  readonly pmRollbackMaxTotalBytes: number;
  readonly auditLogDefaultLimit: number;
  readonly auditLogMaxLimit: number;
  readonly auditLogTailReadBytes: number;
  readonly explorerLaunchTimeoutMs: number;
}

export const DEFAULT_RECOVERY_CONFIG: IRecoveryConfig = Object.freeze({
  settingsHistoryMaxEntries: Number(
    defaultRecoveryJson.settingsHistoryMaxEntries,
  ),
  pluginTrashMaxEntries: Number(defaultRecoveryJson.pluginTrashMaxEntries),
  pluginTrashMaxBytes: Number(defaultRecoveryJson.pluginTrashMaxBytes),
  pmRollbackMaxEntries: Number(defaultRecoveryJson.pmRollbackMaxEntries),
  pmRollbackMaxTotalBytes: Number(defaultRecoveryJson.pmRollbackMaxTotalBytes),
  auditLogDefaultLimit: Number(defaultRecoveryJson.auditLogDefaultLimit),
  auditLogMaxLimit: Number(defaultRecoveryJson.auditLogMaxLimit),
  auditLogTailReadBytes: Number(defaultRecoveryJson.auditLogTailReadBytes),
  explorerLaunchTimeoutMs: Number(defaultRecoveryJson.explorerLaunchTimeoutMs),
});

function parseClampedInt(
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (!/^-?\d+$/.test(trimmed)) return fallback;
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(parsed)) return fallback;
  if (parsed < min) return min;
  if (parsed > max) return max;
  return parsed;
}

/** Resolves bounded recovery limits using env overrides over JSON defaults. */
export function resolveRecoveryConfig(
  env: Readonly<Record<string, string | undefined>> = process.env,
): IRecoveryConfig {
  return Object.freeze({
    ...DEFAULT_RECOVERY_CONFIG,
    settingsHistoryMaxEntries: parseClampedInt(
      env[RECOVERY_CONFIG_ENV_KEYS.settingsHistoryMaxEntries],
      DEFAULT_RECOVERY_CONFIG.settingsHistoryMaxEntries,
      1,
      100,
    ),
    pluginTrashMaxEntries: parseClampedInt(
      env[RECOVERY_CONFIG_ENV_KEYS.pluginTrashMaxEntries],
      DEFAULT_RECOVERY_CONFIG.pluginTrashMaxEntries,
      1,
      50,
    ),
    pluginTrashMaxBytes: parseClampedInt(
      env[RECOVERY_CONFIG_ENV_KEYS.pluginTrashMaxBytes],
      DEFAULT_RECOVERY_CONFIG.pluginTrashMaxBytes,
      1_048_576,
      1_073_741_824,
    ),
  });
}
