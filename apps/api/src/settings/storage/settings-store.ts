import type { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import {
  isFullyQualifiedPath,
  isSameOrInside,
  toComparable,
  type PathPlatform,
} from '@/common/utils/path.util';
import {
  readRawSettingsOverrides,
  STARTUP_CORRUPT_SETTINGS_BACKUP_KEY,
} from '@/config/settings/config-loader';
import {
  createDefaultEndpointsSettings,
  EXTERNAL_ENDPOINTS_ENV_KEYS,
  resolveExternalEndpoints,
  type IEndpointsSettings,
} from '@/config/settings/external-endpoints';
import { validateEnv } from '@/config/environment/env.validation';
import { PLUGINS_HARNESS_ENV_KEY } from '@/config/settings/plugins-harness';
import { SETTINGS_FILE_NAME } from '@/core/app-paths/app-paths.util';
import {
  buildRecoveryConfig,
  createDefaultRecoveryConfig,
  RECOVERY_CONFIG_ENV_KEYS,
  resolveRecoveryConfig,
  type IRecoveryConfig,
} from '@/config/settings/recovery-config';
import {
  applyOverridesToDocument,
  createDefaultSettingsDocument,
  parseStructuredSettingsOverrides,
  SETTINGS_SCHEMA_VERSION,
  type IRuntimeSettings,
  type ISettingsDocument,
  type ISettingsOverrides,
} from '@/config/settings/settings-schema';
import type { AppPathsService } from '@/core/app-paths/app-paths.service';
import {
  isDataDirWriteError,
  wrapDataDirWriteError,
} from '@/core/app-paths/app-paths.util';
import type { RuntimeConfigService } from '@/core/runtime-config/runtime-config.service';
import type {
  ISettingsSnapshot,
  SettingValueSource,
} from '@/settings/interfaces/settings.types';
import type { ISettingsFs } from '@/settings/storage/settings-fs';

const RUNTIME_ENV_KEYS: Record<keyof IRuntimeSettings, string> = {
  scanRootPaths: 'SCAN_ROOT_PATHS',
  maxScanDepth: 'MAX_SCAN_DEPTH',
  scanTimeoutMs: 'SCAN_TIMEOUT_MS',
  npmCommandTimeoutMs: 'NPM_COMMAND_TIMEOUT_MS',
};

const hasNonBlankEnv = (
  env: Readonly<Record<string, string | undefined>>,
  key: string,
): boolean => typeof env[key] === 'string' && env[key].trim() !== '';

export interface ISettingsStoreState {
  overrides: ISettingsOverrides;
  document: ISettingsDocument;
  sources: ISettingsSnapshot['sources'];
}

/**
 * Persistence store for settings.json overrides, env baseline materialization,
 * serialized write queuing, atomic writes, and corrupt file quarantine.
 */
export class SettingsStore {
  private writePending: Promise<void> = Promise.resolve();
  private corruptBackupPath: string | null = null;

  constructor(
    private readonly appPaths: AppPathsService,
    private readonly runtimeConfig: RuntimeConfigService,
    private readonly fs: ISettingsFs,
    private readonly platform: PathPlatform,
    private readonly logger: Logger,
    private readonly injectedEnv?: Readonly<Record<string, string | undefined>>,
    private readonly configService?: ConfigService,
  ) {
    const startupCorruptBackup =
      this.configService?.get<unknown>(STARTUP_CORRUPT_SETTINGS_BACKUP_KEY) ??
      this.injectedEnv?.[STARTUP_CORRUPT_SETTINGS_BACKUP_KEY];
    if (
      typeof startupCorruptBackup === 'string' &&
      startupCorruptBackup.trim() !== '' &&
      isFullyQualifiedPath(startupCorruptBackup, this.platform) &&
      toComparable(startupCorruptBackup, this.platform) !==
        toComparable(this.appPaths.dataDir, this.platform) &&
      isSameOrInside(
        toComparable(startupCorruptBackup, this.platform),
        toComparable(this.appPaths.dataDir, this.platform),
        this.platform,
      )
    ) {
      this.corruptBackupPath = startupCorruptBackup;
    }
  }

  getCorruptBackupPath(): string | null {
    return this.corruptBackupPath;
  }

  async drainPendingWrites(): Promise<void> {
    await this.writePending.catch(() => undefined);
  }

  enqueueWrite<T>(task: () => Promise<T>): Promise<T> {
    const run = this.writePending.then(task);
    this.writePending = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  async readCurrentState(): Promise<ISettingsStoreState> {
    let rawOverrides: ISettingsOverrides | null = null;
    let content: string | null = null;
    try {
      content = await this.fs.readFile(this.appPaths.settingsFilePath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw error;
      }
    }

    if (content !== null) {
      try {
        rawOverrides = readRawSettingsOverrides(
          this.appPaths.settingsFilePath,
          () => content,
          this.platform,
        );
      } catch (error) {
        const backupPath = join(
          this.appPaths.dataDir,
          `${SETTINGS_FILE_NAME}.corrupt.${Date.now()}.bak`,
        );
        try {
          await this.fs.rename(this.appPaths.settingsFilePath, backupPath);
          this.corruptBackupPath = backupPath;
          this.logger.warn(
            `Quarantined corrupt settings file ${this.appPaths.settingsFilePath} to ${backupPath}`,
            error,
          );
        } catch (renameErr) {
          if ((renameErr as NodeJS.ErrnoException).code !== 'ENOENT') {
            this.logger.warn(
              `Could not quarantine corrupt settings file ${this.appPaths.settingsFilePath}`,
              renameErr,
            );
          }
        }
        rawOverrides = null;
      }
    }

    const overrides: ISettingsOverrides = rawOverrides ?? {
      schemaVersion: SETTINGS_SCHEMA_VERSION,
    };
    const document = this.materializeDocument(overrides);
    const sources = this.computeSources(overrides);
    return { overrides, document, sources };
  }

  resolveUnclampedRecovery(overrides: ISettingsOverrides): IRecoveryConfig {
    const envBase = this.readEnvBaseline();
    return { ...envBase.recovery, ...overrides.recovery };
  }

  materializeDocument(overrides: ISettingsOverrides): ISettingsDocument {
    const envBase = this.readEnvBaseline();
    const base = createDefaultSettingsDocument();
    base.runtime = envBase.runtime;
    base.endpoints = envBase.endpoints;
    base.recovery = envBase.recovery;
    if (envBase.pluginsHarnessDir !== undefined) {
      base.plugins.harnessDirectory = envBase.pluginsHarnessDir;
    }
    const merged = applyOverridesToDocument(base, overrides);
    // Keep read snapshots aligned with RuntimeConfigService if a manual file edit or lowered env conflicts.
    merged.recovery = { ...buildRecoveryConfig(merged.recovery) };
    return merged;
  }

  async writeOverridesAtomic(overrides: ISettingsOverrides): Promise<void> {
    const filePath = this.appPaths.settingsFilePath;
    const serialized = `${JSON.stringify(overrides, null, 2)}\n`;
    const tempPath = `${filePath}.${randomUUID()}.tmp`;
    try {
      await this.fs.mkdir(dirname(filePath));
      // Validate round-trip before rename so corrupt JSON never replaces settings.json
      const verifyParsed = parseStructuredSettingsOverrides(
        JSON.parse(serialized),
        { platform: this.platform },
      );
      void verifyParsed;
      await this.fs.writeFile(tempPath, serialized);
      await this.fs.rename(tempPath, filePath);
      this.corruptBackupPath = null;
    } catch (error) {
      if (isDataDirWriteError(error)) {
        throw wrapDataDirWriteError(this.appPaths.dataDir, filePath, error);
      }
      throw error;
    } finally {
      try {
        await this.fs.unlink(tempPath);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
          this.logger.warn(
            `Could not remove temporary settings file ${tempPath}`,
            error,
          );
        }
      }
    }
  }

  private envSource(): Readonly<Record<string, string | undefined>> {
    return (
      this.injectedEnv ?? this.runtimeConfig.getStartupEnvOnly() ?? process.env
    );
  }

  private readEnvBaseline(): {
    runtime: IRuntimeSettings;
    endpoints: IEndpointsSettings;
    recovery: IRecoveryConfig;
    pluginsHarnessDir?: string;
  } {
    const defaults = createDefaultSettingsDocument();
    const sourceEnv = this.envSource();
    const endpointDefaults = createDefaultEndpointsSettings();
    const recoveryDefaults = createDefaultRecoveryConfig();
    const envHarnessDir = hasNonBlankEnv(sourceEnv, PLUGINS_HARNESS_ENV_KEY)
      ? sourceEnv[PLUGINS_HARNESS_ENV_KEY]!.trim()
      : this.runtimeConfig.getPluginsHarnessDirOverride();
    try {
      const envOnly: Record<string, string | undefined> = {};
      for (const envKey of Object.values(RUNTIME_ENV_KEYS)) {
        if (hasNonBlankEnv(sourceEnv, envKey)) {
          envOnly[envKey] = sourceEnv[envKey];
        }
      }
      for (const envKey of Object.values(EXTERNAL_ENDPOINTS_ENV_KEYS)) {
        if (hasNonBlankEnv(sourceEnv, envKey)) {
          envOnly[envKey] = sourceEnv[envKey];
        }
      }
      for (const envKey of Object.values(RECOVERY_CONFIG_ENV_KEYS)) {
        if (hasNonBlankEnv(sourceEnv, envKey)) {
          envOnly[envKey] = sourceEnv[envKey];
        }
      }
      if (envHarnessDir !== undefined) {
        envOnly[PLUGINS_HARNESS_ENV_KEY] = envHarnessDir;
      }
      if (Object.keys(envOnly).length === 0) {
        return {
          runtime: { ...defaults.runtime },
          endpoints: endpointDefaults,
          recovery: recoveryDefaults,
        };
      }
      const validated = validateEnv(envOnly, this.platform);
      const resolvedEndpoints = resolveExternalEndpoints(envOnly);
      const resolvedRecovery = resolveRecoveryConfig(envOnly);
      return {
        ...(validated.PKGSTEWARD_PLUGINS_HARNESS_DIR !== undefined
          ? { pluginsHarnessDir: validated.PKGSTEWARD_PLUGINS_HARNESS_DIR }
          : {}),
        runtime: {
          scanRootPaths: validated.SCAN_ROOT_PATHS ?? '*',
          maxScanDepth: validated.MAX_SCAN_DEPTH ?? 0,
          scanTimeoutMs: validated.SCAN_TIMEOUT_MS ?? null,
          npmCommandTimeoutMs: validated.NPM_COMMAND_TIMEOUT_MS ?? null,
        },
        endpoints: {
          npmRegistryOrigin: resolvedEndpoints.npmRegistryOrigin,
          yarnRegistryOrigin: resolvedEndpoints.yarnRegistryOrigin,
          npmWebHosts: [...resolvedEndpoints.npmWebHosts],
          githubOrigin: resolvedEndpoints.githubOrigin,
          githubCodeloadOrigin: resolvedEndpoints.githubCodeloadOrigin,
          advisoryAllowedHosts: [...resolvedEndpoints.advisoryAllowedHosts],
        },
        recovery: { ...resolvedRecovery },
      };
    } catch {
      return {
        ...(envHarnessDir !== undefined
          ? { pluginsHarnessDir: envHarnessDir }
          : {}),
        runtime: this.runtimeConfig.getRuntimeSnapshot(),
        endpoints: endpointDefaults,
        recovery: recoveryDefaults,
      };
    }
  }

  private computeSources(
    overrides: ISettingsOverrides,
  ): ISettingsSnapshot['sources'] {
    const sourceEnv = this.envSource();
    const resolveGroup = <T extends Record<string, string>>(
      envKeys: T,
      sectionOverrides: Record<string, unknown> | undefined,
    ): Record<keyof T, SettingValueSource> => {
      const result = {} as Record<keyof T, SettingValueSource>;
      for (const field of Object.keys(envKeys) as (keyof T)[]) {
        if (sectionOverrides && String(field) in sectionOverrides) {
          result[field] = 'settings';
        } else if (hasNonBlankEnv(sourceEnv, envKeys[field])) {
          result[field] = 'env';
        } else {
          result[field] = 'default';
        }
      }
      return result;
    };

    return {
      runtime: resolveGroup(RUNTIME_ENV_KEYS, overrides.runtime),
      endpoints: resolveGroup(EXTERNAL_ENDPOINTS_ENV_KEYS, overrides.endpoints),
      recovery: resolveGroup(RECOVERY_CONFIG_ENV_KEYS, overrides.recovery),
    };
  }
}
