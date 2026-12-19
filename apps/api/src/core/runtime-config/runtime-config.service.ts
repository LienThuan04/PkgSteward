import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { PathPlatform } from '@/common/utils/path.util';
import { toPathPlatform } from '@/common/utils/path.util';
import {
  buildExternalEndpoints,
  resolveExternalEndpoints,
} from '@/config/external-endpoints';
import {
  buildRecoveryConfig,
  RECOVERY_CONFIG_ENV_KEYS,
  resolveRecoveryConfig,
} from '@/config/recovery-config';
import type { IRecoveryConfig } from '@/config/recovery-config';
import { PLUGINS_HARNESS_ENV_KEY } from '@/config/plugins-harness';
import type {
  IEndpointsSettings,
  IExternalEndpoints,
} from '@/config/external-endpoints';
import { STARTUP_ENV_ONLY_KEY } from '@/config/config-loader';
import { parseScanRootPaths } from '@/config/environment/scan-roots';
import type { ScanRoots } from '@/config/environment/scan-roots';
import { FIXED_LOOPBACK_HOST } from '@/config/environment/env.validation';
import type { IRuntimeSettings } from '@/config/settings-schema';

export interface IRunningServerRuntimeInfo {
  host: typeof FIXED_LOOPBACK_HOST;
  port: number;
  address: string;
  mode: 'development' | 'production';
}

const normalizeScanRootPaths = (raw: string | undefined): string => {
  if (typeof raw !== 'string') return '*';
  const trimmed = raw.trim();
  if (trimmed === '') return '*';
  try {
    const parsed = parseScanRootPaths(trimmed, toPathPlatform());
    return parsed.kind === 'all-fixed-drives' ? '*' : trimmed;
  } catch {
    return trimmed;
  }
};

@Injectable()
export class RuntimeConfigService {
  private runtime: IRuntimeSettings;
  private endpoints: IExternalEndpoints;
  private recovery: IRecoveryConfig;
  private recoveryUpdatedAtRuntime = false;
  private runningPort: number;
  private readonly runningMode: 'development' | 'production';
  private readonly startupEnvOnly:
    Readonly<Record<string, string | undefined>> | undefined;
  private readonly startupPluginsHarnessDir: string | undefined;

  constructor(configService: ConfigService) {
    const rawStartupEnv = configService.get<unknown>(STARTUP_ENV_ONLY_KEY);
    this.startupEnvOnly =
      rawStartupEnv &&
      typeof rawStartupEnv === 'object' &&
      !Array.isArray(rawStartupEnv)
        ? (rawStartupEnv as Readonly<Record<string, string | undefined>>)
        : undefined;
    const rawScanRoots = configService.get<string>('SCAN_ROOT_PATHS');
    const scanTimeout = configService.get<unknown>('SCAN_TIMEOUT_MS');
    const npmTimeout = configService.get<unknown>('NPM_COMMAND_TIMEOUT_MS');
    const depth = Number(configService.get<number>('MAX_SCAN_DEPTH') ?? 0);

    this.runtime = {
      scanRootPaths: normalizeScanRootPaths(rawScanRoots),
      maxScanDepth: Number.isSafeInteger(depth) && depth >= 0 ? depth : 0,
      scanTimeoutMs: typeof scanTimeout === 'number' ? scanTimeout : null,
      npmCommandTimeoutMs: typeof npmTimeout === 'number' ? npmTimeout : null,
    };

    const mode = configService.get<string>('MODE');
    const port = Number(configService.get<number>('PORT') ?? 24681);

    this.runningPort = Number.isSafeInteger(port) && port > 0 ? port : 24681;
    this.runningMode = mode === 'production' ? 'production' : 'development';

    this.endpoints = resolveExternalEndpoints({
      NPM_REGISTRY_URL: configService.get<string>('NPM_REGISTRY_URL'),
      YARN_REGISTRY_URL: configService.get<string>('YARN_REGISTRY_URL'),
      NPM_WEB_HOSTS: configService.get<string>('NPM_WEB_HOSTS'),
      GITHUB_WEB_URL: configService.get<string>('GITHUB_WEB_URL'),
      GITHUB_CODELOAD_URL: configService.get<string>('GITHUB_CODELOAD_URL'),
      ADVISORY_ALLOWED_HOSTS: configService.get<string>(
        'ADVISORY_ALLOWED_HOSTS',
      ),
    });
    const recoveryEnv: Record<string, string | undefined> = {};
    for (const envKey of Object.values(RECOVERY_CONFIG_ENV_KEYS)) {
      const value = configService.get<unknown>(envKey);
      if (typeof value === 'string') {
        recoveryEnv[envKey] = value;
      } else if (typeof value === 'number' && Number.isFinite(value)) {
        recoveryEnv[envKey] = String(value);
      }
    }
    this.recovery = resolveRecoveryConfig(recoveryEnv);
    const rawHarness = configService.get<string>(PLUGINS_HARNESS_ENV_KEY);
    this.startupPluginsHarnessDir =
      typeof rawHarness === 'string' && rawHarness.trim() !== ''
        ? rawHarness.trim()
        : undefined;
  }

  getPluginsHarnessDirOverride(): string | undefined {
    return this.startupPluginsHarnessDir;
  }

  getRuntimeSnapshot(): IRuntimeSettings {
    return { ...this.runtime };
  }

  getScanRootPathsRaw(): string {
    return this.runtime.scanRootPaths;
  }

  getScanRoots(platform: PathPlatform = toPathPlatform()): ScanRoots {
    return parseScanRootPaths(this.runtime.scanRootPaths, platform);
  }

  getMaxScanDepth(): number {
    return this.runtime.maxScanDepth;
  }

  getScanTimeoutMs(): number | undefined {
    return this.runtime.scanTimeoutMs ?? undefined;
  }

  getNpmCommandTimeoutMs(): number | undefined {
    return this.runtime.npmCommandTimeoutMs ?? undefined;
  }

  setActualBoundPort(port: number): void {
    if (Number.isSafeInteger(port) && port >= 1 && port <= 65535) {
      this.runningPort = port;
    }
  }

  getRunningServerInfo(): IRunningServerRuntimeInfo {
    return {
      host: FIXED_LOOPBACK_HOST,
      port: this.runningPort,
      address: `${FIXED_LOOPBACK_HOST}:${this.runningPort}`,
      mode: this.runningMode,
    };
  }

  getStartupEnvOnly():
    Readonly<Record<string, string | undefined>> | undefined {
    return this.startupEnvOnly;
  }

  getExternalEndpoints(): IExternalEndpoints {
    return this.endpoints;
  }

  getEndpointsSettings(): IEndpointsSettings {
    return {
      npmRegistryOrigin: this.endpoints.npmRegistryOrigin,
      yarnRegistryOrigin: this.endpoints.yarnRegistryOrigin,
      npmWebHosts: [...this.endpoints.npmWebHosts],
      githubOrigin: this.endpoints.githubOrigin,
      githubCodeloadOrigin: this.endpoints.githubCodeloadOrigin,
      advisoryAllowedHosts: [...this.endpoints.advisoryAllowedHosts],
    };
  }

  applyRuntimeUpdate(next: IRuntimeSettings): void {
    this.runtime = {
      scanRootPaths: next.scanRootPaths,
      maxScanDepth: next.maxScanDepth,
      scanTimeoutMs: next.scanTimeoutMs,
      npmCommandTimeoutMs: next.npmCommandTimeoutMs,
    };
  }

  applyEndpointsUpdate(next: IEndpointsSettings): void {
    this.endpoints = buildExternalEndpoints(
      next,
      this.endpoints.defaultCorsOrigin,
    );
  }

  getRecoveryConfig(): IRecoveryConfig {
    return { ...this.recovery };
  }

  hasAppliedRecoveryUpdate(): boolean {
    return this.recoveryUpdatedAtRuntime;
  }

  applyRecoveryUpdate(next: IRecoveryConfig): void {
    this.recovery = buildRecoveryConfig(next);
    this.recoveryUpdatedAtRuntime = true;
  }
}
