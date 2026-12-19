import defaultRecoveryJson from '@/config/recovery-defaults.config.json';

export const RECOVERY_CONFIG_ENV_KEYS = Object.freeze({
  settingsHistoryMaxEntries: 'PKGSTEWARD_SETTINGS_HISTORY_MAX',
  pluginTrashMaxEntries: 'PKGSTEWARD_PLUGIN_TRASH_MAX_ENTRIES',
  pluginTrashMaxBytes: 'PKGSTEWARD_PLUGIN_TRASH_MAX_BYTES',
  pmRollbackMaxEntries: 'PKGSTEWARD_PM_ROLLBACK_MAX_ENTRIES',
  pmRollbackMaxTotalBytes: 'PKGSTEWARD_PM_ROLLBACK_MAX_BYTES',
  auditLogDefaultLimit: 'PKGSTEWARD_AUDIT_LOG_DEFAULT_LIMIT',
  auditLogMaxLimit: 'PKGSTEWARD_AUDIT_LOG_MAX_LIMIT',
  auditLogTailReadBytes: 'PKGSTEWARD_AUDIT_LOG_TAIL_BYTES',
  explorerLaunchTimeoutMs: 'PKGSTEWARD_EXPLORER_TIMEOUT_MS',
} as const);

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

export interface IRecoveryConfigBound {
  readonly min: number;
  readonly max: number;
}

export const RECOVERY_CONFIG_BOUNDS: Readonly<
  Record<keyof IRecoveryConfig, IRecoveryConfigBound>
> = Object.freeze({
  settingsHistoryMaxEntries: Object.freeze({ min: 1, max: 100 }),
  pluginTrashMaxEntries: Object.freeze({ min: 1, max: 50 }),
  pluginTrashMaxBytes: Object.freeze({
    min: 1_048_576,
    max: 1_073_741_824,
  }),
  pmRollbackMaxEntries: Object.freeze({ min: 1, max: 100 }),
  pmRollbackMaxTotalBytes: Object.freeze({
    min: 1_048_576,
    max: 52_428_800,
  }),
  auditLogDefaultLimit: Object.freeze({ min: 1, max: 500 }),
  auditLogMaxLimit: Object.freeze({ min: 1, max: 1_000 }),
  auditLogTailReadBytes: Object.freeze({
    min: 65_536,
    max: 10_485_760,
  }),
  explorerLaunchTimeoutMs: Object.freeze({ min: 1_000, max: 60_000 }),
});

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

export function createDefaultRecoveryConfig(): IRecoveryConfig {
  return { ...DEFAULT_RECOVERY_CONFIG };
}

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isSafeInteger(value)) return min;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function parseClampedInt(
  raw: string | undefined,
  fallback: number,
  bound: IRecoveryConfigBound,
): number {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (!/^-?\d+$/.test(trimmed)) return fallback;
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(parsed)) return fallback;
  return clampInt(parsed, bound.min, bound.max);
}

/** Normalizes, bounds-clamps, and freezes a recovery config object. */
export function buildRecoveryConfig(next: IRecoveryConfig): IRecoveryConfig {
  const b = RECOVERY_CONFIG_BOUNDS;
  const auditLogMaxLimit = clampInt(
    next.auditLogMaxLimit,
    b.auditLogMaxLimit.min,
    b.auditLogMaxLimit.max,
  );
  const auditLogDefaultLimit = Math.min(
    clampInt(
      next.auditLogDefaultLimit,
      b.auditLogDefaultLimit.min,
      b.auditLogDefaultLimit.max,
    ),
    auditLogMaxLimit,
  );
  return Object.freeze({
    settingsHistoryMaxEntries: clampInt(
      next.settingsHistoryMaxEntries,
      b.settingsHistoryMaxEntries.min,
      b.settingsHistoryMaxEntries.max,
    ),
    pluginTrashMaxEntries: clampInt(
      next.pluginTrashMaxEntries,
      b.pluginTrashMaxEntries.min,
      b.pluginTrashMaxEntries.max,
    ),
    pluginTrashMaxBytes: clampInt(
      next.pluginTrashMaxBytes,
      b.pluginTrashMaxBytes.min,
      b.pluginTrashMaxBytes.max,
    ),
    pmRollbackMaxEntries: clampInt(
      next.pmRollbackMaxEntries,
      b.pmRollbackMaxEntries.min,
      b.pmRollbackMaxEntries.max,
    ),
    pmRollbackMaxTotalBytes: clampInt(
      next.pmRollbackMaxTotalBytes,
      b.pmRollbackMaxTotalBytes.min,
      b.pmRollbackMaxTotalBytes.max,
    ),
    auditLogDefaultLimit,
    auditLogMaxLimit,
    auditLogTailReadBytes: clampInt(
      next.auditLogTailReadBytes,
      b.auditLogTailReadBytes.min,
      b.auditLogTailReadBytes.max,
    ),
    explorerLaunchTimeoutMs: clampInt(
      next.explorerLaunchTimeoutMs,
      b.explorerLaunchTimeoutMs.min,
      b.explorerLaunchTimeoutMs.max,
    ),
  });
}

/** Resolves bounded recovery limits using env overrides over JSON defaults. */
export function resolveRecoveryConfig(
  env: Readonly<Record<string, string | undefined>> = process.env,
): IRecoveryConfig {
  const b = RECOVERY_CONFIG_BOUNDS;
  const d = DEFAULT_RECOVERY_CONFIG;
  return buildRecoveryConfig({
    settingsHistoryMaxEntries: parseClampedInt(
      env[RECOVERY_CONFIG_ENV_KEYS.settingsHistoryMaxEntries],
      d.settingsHistoryMaxEntries,
      b.settingsHistoryMaxEntries,
    ),
    pluginTrashMaxEntries: parseClampedInt(
      env[RECOVERY_CONFIG_ENV_KEYS.pluginTrashMaxEntries],
      d.pluginTrashMaxEntries,
      b.pluginTrashMaxEntries,
    ),
    pluginTrashMaxBytes: parseClampedInt(
      env[RECOVERY_CONFIG_ENV_KEYS.pluginTrashMaxBytes],
      d.pluginTrashMaxBytes,
      b.pluginTrashMaxBytes,
    ),
    pmRollbackMaxEntries: parseClampedInt(
      env[RECOVERY_CONFIG_ENV_KEYS.pmRollbackMaxEntries],
      d.pmRollbackMaxEntries,
      b.pmRollbackMaxEntries,
    ),
    pmRollbackMaxTotalBytes: parseClampedInt(
      env[RECOVERY_CONFIG_ENV_KEYS.pmRollbackMaxTotalBytes],
      d.pmRollbackMaxTotalBytes,
      b.pmRollbackMaxTotalBytes,
    ),
    auditLogDefaultLimit: parseClampedInt(
      env[RECOVERY_CONFIG_ENV_KEYS.auditLogDefaultLimit],
      d.auditLogDefaultLimit,
      b.auditLogDefaultLimit,
    ),
    auditLogMaxLimit: parseClampedInt(
      env[RECOVERY_CONFIG_ENV_KEYS.auditLogMaxLimit],
      d.auditLogMaxLimit,
      b.auditLogMaxLimit,
    ),
    auditLogTailReadBytes: parseClampedInt(
      env[RECOVERY_CONFIG_ENV_KEYS.auditLogTailReadBytes],
      d.auditLogTailReadBytes,
      b.auditLogTailReadBytes,
    ),
    explorerLaunchTimeoutMs: parseClampedInt(
      env[RECOVERY_CONFIG_ENV_KEYS.explorerLaunchTimeoutMs],
      d.explorerLaunchTimeoutMs,
      b.explorerLaunchTimeoutMs,
    ),
  });
}
