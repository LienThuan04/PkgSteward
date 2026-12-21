import { PKGSTEWARD_DEFAULTS } from '@/config/pkgsteward-defaults';

export const RECOVERY_CONFIG_ENV_KEYS = PKGSTEWARD_DEFAULTS.recovery.envKeys;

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

const recoveryDefaultsJson = PKGSTEWARD_DEFAULTS.recovery.defaults;
const recoveryBoundsJson = PKGSTEWARD_DEFAULTS.recovery.bounds;

export const RECOVERY_CONFIG_BOUNDS: Readonly<
  Record<keyof IRecoveryConfig, IRecoveryConfigBound>
> = Object.freeze({
  settingsHistoryMaxEntries: recoveryBoundsJson.settingsHistoryMaxEntries,
  pluginTrashMaxEntries: recoveryBoundsJson.pluginTrashMaxEntries,
  pluginTrashMaxBytes: recoveryBoundsJson.pluginTrashMaxBytes,
  pmRollbackMaxEntries: recoveryBoundsJson.pmRollbackMaxEntries,
  pmRollbackMaxTotalBytes: recoveryBoundsJson.pmRollbackMaxTotalBytes,
  auditLogDefaultLimit: recoveryBoundsJson.auditLogDefaultLimit,
  auditLogMaxLimit: recoveryBoundsJson.auditLogMaxLimit,
  auditLogTailReadBytes: recoveryBoundsJson.auditLogTailReadBytes,
  explorerLaunchTimeoutMs: recoveryBoundsJson.explorerLaunchTimeoutMs,
});

export const DEFAULT_RECOVERY_CONFIG: IRecoveryConfig = Object.freeze({
  settingsHistoryMaxEntries: Number(
    recoveryDefaultsJson.settingsHistoryMaxEntries,
  ),
  pluginTrashMaxEntries: Number(recoveryDefaultsJson.pluginTrashMaxEntries),
  pluginTrashMaxBytes: Number(recoveryDefaultsJson.pluginTrashMaxBytes),
  pmRollbackMaxEntries: Number(recoveryDefaultsJson.pmRollbackMaxEntries),
  pmRollbackMaxTotalBytes: Number(recoveryDefaultsJson.pmRollbackMaxTotalBytes),
  auditLogDefaultLimit: Number(recoveryDefaultsJson.auditLogDefaultLimit),
  auditLogMaxLimit: Number(recoveryDefaultsJson.auditLogMaxLimit),
  auditLogTailReadBytes: Number(recoveryDefaultsJson.auditLogTailReadBytes),
  explorerLaunchTimeoutMs: Number(recoveryDefaultsJson.explorerLaunchTimeoutMs),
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
