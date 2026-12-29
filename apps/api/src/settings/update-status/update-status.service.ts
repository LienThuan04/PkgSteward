import { Inject, Injectable, Optional } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import * as semver from 'semver';
import {
  ConflictException,
  NotFoundException,
  ValidationException,
} from '@/common/exceptions/app.exception';
import {
  TtlPreviewStore,
  type IExpiringEntry,
} from '@/common/stores/ttl-preview.store';
import {
  EXTERNAL_ENDPOINTS,
  type IEndpointsSettings,
} from '@/config/settings/external-endpoints';
import { PKGSTEWARD_DEFAULTS } from '@/config/pkgsteward-defaults';
import {
  parseGitHubRepoSlug,
  resolveUpdateCheckConfig,
  type IResolvedUpdateCheckConfig,
} from '@/config/settings/update-check-config';
import { AppPathsService } from '@/core/app-paths/app-paths.service';
import { UPDATE_CACHE_FILE_NAME } from '@/core/app-paths/app-paths.util';
import type {
  IUpdateApplyExecuteResponse,
  IUpdateApplyPreviewResponse,
  IUpdateStatusResponse,
  SelfUpdateUnavailableReason,
  UpdateCheckChannel,
  UpdateCheckSource,
  UpdateInstallMode,
} from '@/settings/interfaces/settings.types';

export const UPDATE_CHECK_FETCH = Symbol('UPDATE_CHECK_FETCH');
export const UPDATE_CHECK_ENV = Symbol('UPDATE_CHECK_ENV');
export const UPDATE_RESTART_EXIT_HOOK = Symbol('UPDATE_RESTART_EXIT_HOOK');

const APPLY_PREVIEW_TTL_MS = 10 * 60 * 1000;
const MAX_APPLY_PREVIEWS = 20;
const PACKAGE_NAME_REGEX =
  /^(?:@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/;
const STRICT_SEMVER_REGEX =
  /^\d+\.\d+\.\d+(?:-[0-9A-Za-z]+(?:\.[0-9A-Za-z]+)*)?$/;

interface ICachedUpdateRecord {
  schemaVersion: 1;
  checkedAtMs: number;
  checkedAt: string;
  currentVersion: string;
  packageName: string;
  latestVersion: string | null;
  updateAvailable: boolean;
  source: UpdateCheckSource | null;
  channel: UpdateCheckChannel | null;
  releaseUrl: string | null;
  upgradeCommand: string | null;
}

interface IGitHubReleaseEntry {
  tag_name?: unknown;
  draft?: unknown;
  prerelease?: unknown;
  html_url?: unknown;
}

interface IStoredSelfUpdatePreview extends IExpiringEntry {
  previewId: string;
  currentVersion: string;
  targetVersion: string;
  packageName: string;
  source: UpdateCheckSource;
  channel: UpdateCheckChannel;
  installMode: 'global' | 'npx';
  command: string;
  webPort: number;
  apiPort: number;
  controlFilePath: string;
  controlToken: string;
}

interface IRuntimeSelfUpdateCapability {
  installMode: UpdateInstallMode;
  launcherManaged: boolean;
  canSelfUpdate: boolean;
  unavailableReason: SelfUpdateUnavailableReason | null;
  controlFilePath: string | null;
  controlToken: string | null;
  webPort: number | null;
  apiPort: number | null;
}

@Injectable()
export class UpdateStatusService {
  private inFlightRefresh: Promise<IUpdateStatusResponse> | null = null;
  private restartScheduled = false;
  private readonly applyPreviews =
    new TtlPreviewStore<IStoredSelfUpdatePreview>(MAX_APPLY_PREVIEWS);
  private readonly restartExitHook: (code: number) => void;

  constructor(
    private readonly appPaths: AppPathsService,
    @Optional()
    @Inject(UPDATE_CHECK_FETCH)
    private readonly fetchImpl: typeof fetch = globalThis.fetch,
    @Optional()
    @Inject(UPDATE_CHECK_ENV)
    private readonly envOverride?: Readonly<
      Record<string, string | undefined>
    > | null,
    @Optional()
    @Inject(UPDATE_RESTART_EXIT_HOOK)
    exitHook?: ((code: number) => void) | null,
  ) {
    this.restartExitHook =
      exitHook ??
      ((code: number) => {
        setTimeout(() => process.exit(code), 250).unref();
      });
  }

  async getStatus({
    currentVersion,
    enabledBySettings,
    liveEndpoints,
  }: {
    currentVersion: string;
    enabledBySettings: boolean;
    liveEndpoints?: Partial<IEndpointsSettings>;
  }): Promise<IUpdateStatusResponse> {
    return this.executeCheck({
      currentVersion,
      enabledBySettings,
      forceRefresh: false,
      liveEndpoints,
    });
  }

  async refreshStatus({
    currentVersion,
    enabledBySettings,
    liveEndpoints,
  }: {
    currentVersion: string;
    enabledBySettings: boolean;
    liveEndpoints?: Partial<IEndpointsSettings>;
  }): Promise<IUpdateStatusResponse> {
    if (this.inFlightRefresh) {
      return this.inFlightRefresh;
    }
    const promise = this.executeCheck({
      currentVersion,
      enabledBySettings,
      forceRefresh: true,
      liveEndpoints,
    }).finally(() => {
      if (this.inFlightRefresh === promise) {
        this.inFlightRefresh = null;
      }
    });
    this.inFlightRefresh = promise;
    return promise;
  }

  private async executeCheck({
    currentVersion,
    enabledBySettings,
    forceRefresh,
    liveEndpoints,
  }: {
    currentVersion: string;
    enabledBySettings: boolean;
    forceRefresh: boolean;
    liveEndpoints?: Partial<IEndpointsSettings>;
  }): Promise<IUpdateStatusResponse> {
    const meta = this.readPackageMeta(liveEndpoints?.githubOrigin);
    const env = this.envOverride ?? process.env;

    let config: IResolvedUpdateCheckConfig;
    try {
      config = resolveUpdateCheckConfig(env, meta, undefined, liveEndpoints);
    } catch (error) {
      return this.withRuntimeCapability(env, {
        status: 'error',
        enabled: false,
        disabledByEnv: false,
        currentVersion,
        latestVersion: null,
        updateAvailable: false,
        source: null,
        channel: null,
        releaseUrl: null,
        upgradeCommand: null,
        checkedAt: null,
        fromCache: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }

    const cachePath = join(this.appPaths.cacheDir, UPDATE_CACHE_FILE_NAME);
    const nowMs = Date.now();

    let cachedInfo: { fresh: boolean; record: ICachedUpdateRecord } | null;
    try {
      cachedInfo = this.readCacheSafe(cachePath, nowMs, config.cacheTtlMs);
    } catch (error) {
      return this.withRuntimeCapability(env, {
        status: 'error',
        enabled: !config.disabledByEnv && enabledBySettings,
        disabledByEnv: config.disabledByEnv,
        currentVersion,
        latestVersion: null,
        updateAvailable: false,
        source: null,
        channel: null,
        releaseUrl: null,
        upgradeCommand: null,
        checkedAt: null,
        fromCache: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }

    const cachedValidForCurrent =
      cachedInfo &&
      cachedInfo.record.currentVersion === currentVersion &&
      cachedInfo.record.packageName === config.packageName
        ? cachedInfo
        : null;

    if (config.disabledByEnv) {
      return this.withRuntimeCapability(env, {
        status: 'disabled',
        enabled: false,
        disabledByEnv: true,
        currentVersion,
        latestVersion: null,
        updateAvailable: false,
        source: null,
        channel: null,
        releaseUrl: null,
        upgradeCommand: null,
        checkedAt: null,
        fromCache: false,
        error: null,
      });
    }

    if (!enabledBySettings && !forceRefresh) {
      const preserved = cachedValidForCurrent?.record;
      return this.withRuntimeCapability(
        env,
        {
          status: 'disabled',
          enabled: false,
          disabledByEnv: false,
          currentVersion,
          latestVersion: preserved?.latestVersion ?? null,
          updateAvailable: Boolean(preserved?.updateAvailable),
          source: preserved?.source ?? null,
          channel: preserved?.channel ?? null,
          releaseUrl: preserved
            ? this.sanitizeAllowedUrl(preserved.releaseUrl, config.allowedHosts)
            : null,
          upgradeCommand: preserved?.upgradeCommand ?? null,
          checkedAt: preserved?.checkedAt ?? null,
          fromCache: Boolean(preserved),
          error: null,
        },
        config.packageName,
      );
    }

    if (!forceRefresh && cachedValidForCurrent?.fresh) {
      const rec = cachedValidForCurrent.record;
      return this.withRuntimeCapability(
        env,
        {
          status: rec.updateAvailable ? 'update-available' : 'up-to-date',
          enabled: enabledBySettings,
          disabledByEnv: false,
          currentVersion,
          latestVersion: rec.latestVersion ?? null,
          updateAvailable: Boolean(rec.updateAvailable),
          source: rec.source ?? null,
          channel: rec.channel ?? null,
          releaseUrl: this.sanitizeAllowedUrl(
            rec.releaseUrl,
            config.allowedHosts,
          ),
          upgradeCommand: rec.upgradeCommand ?? null,
          checkedAt: rec.checkedAt ?? null,
          fromCache: true,
          error: null,
        },
        config.packageName,
      );
    }

    try {
      const npmUrl = `${config.npmRegistryOrigin}/-/package/${encodeURIComponent(config.packageName)}/dist-tags`;
      let npmDistTags: Record<string, unknown> | null = null;
      let npmError: string | null = null;

      try {
        const npmRes = await this.fetchJsonBounded(npmUrl, {
          timeoutMs: config.timeoutMs,
          maxResponseBytes: config.maxResponseBytes,
          headers: { Accept: 'application/json' },
        });
        if (
          npmRes.ok &&
          npmRes.data &&
          typeof npmRes.data === 'object' &&
          !Array.isArray(npmRes.data)
        ) {
          npmDistTags = npmRes.data as Record<string, unknown>;
        } else if (!npmRes.ok && npmRes.status !== 404) {
          npmError = `npm registry HTTP ${npmRes.status}`;
        }
      } catch (err) {
        npmError = err instanceof Error ? err.message : String(err);
      }

      const npmCandidate = npmDistTags
        ? this.selectCandidate({
            currentVersion,
            npmDistTags,
            githubReleases: null,
            config,
          })
        : null;

      let githubReleases: IGitHubReleaseEntry[] | null = null;
      let githubError: string | null = null;
      if (
        (!npmCandidate || !npmCandidate.updateAvailable) &&
        config.githubRepoSlug
      ) {
        const ghUrl = `${config.githubApiOrigin}/repos/${config.githubRepoSlug}/releases?per_page=10`;
        try {
          const ghRes = await this.fetchJsonBounded(ghUrl, {
            timeoutMs: config.timeoutMs,
            maxResponseBytes: config.maxResponseBytes,
            headers: {
              Accept: 'application/vnd.github+json',
              'User-Agent': `${config.packageName}/${currentVersion}`,
            },
          });
          if (ghRes.ok && Array.isArray(ghRes.data)) {
            githubReleases = ghRes.data as IGitHubReleaseEntry[];
          } else if (!ghRes.ok) {
            githubError = `GitHub Releases HTTP ${ghRes.status}`;
          }
        } catch (err) {
          githubError = err instanceof Error ? err.message : String(err);
        }
      }

      const picked = this.selectCandidate({
        currentVersion,
        npmDistTags,
        githubReleases,
        config,
      });

      if (!picked.latestVersion && (npmError || githubError)) {
        return this.withRuntimeCapability(env, {
          status: 'error',
          enabled: enabledBySettings,
          disabledByEnv: false,
          currentVersion,
          latestVersion: null,
          updateAvailable: false,
          source: null,
          channel: null,
          releaseUrl: null,
          upgradeCommand: null,
          checkedAt: new Date(nowMs).toISOString(),
          fromCache: false,
          error: githubError || npmError,
        });
      }

      const checkedAt = new Date(nowMs).toISOString();
      this.writeCacheAtomic(cachePath, {
        schemaVersion: 1,
        checkedAtMs: nowMs,
        checkedAt,
        currentVersion,
        packageName: config.packageName,
        ...picked,
      });

      return this.withRuntimeCapability(
        env,
        {
          status: picked.updateAvailable ? 'update-available' : 'up-to-date',
          enabled: enabledBySettings,
          disabledByEnv: false,
          currentVersion,
          latestVersion: picked.latestVersion,
          updateAvailable: picked.updateAvailable,
          source: picked.source,
          channel: picked.channel,
          releaseUrl: picked.releaseUrl,
          upgradeCommand: picked.upgradeCommand,
          checkedAt,
          fromCache: false,
          error: null,
        },
        config.packageName,
      );
    } catch (error) {
      return this.withRuntimeCapability(env, {
        status: 'error',
        enabled: enabledBySettings,
        disabledByEnv: false,
        currentVersion,
        latestVersion: null,
        updateAvailable: false,
        source: null,
        channel: null,
        releaseUrl: null,
        upgradeCommand: null,
        checkedAt: new Date(nowMs).toISOString(),
        fromCache: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  async previewSelfUpdate({
    currentVersion,
    enabledBySettings,
    liveEndpoints,
    activeOperationsBusy,
  }: {
    currentVersion: string;
    enabledBySettings: boolean;
    liveEndpoints?: Partial<IEndpointsSettings>;
    activeOperationsBusy: boolean;
  }): Promise<IUpdateApplyPreviewResponse> {
    if (this.restartScheduled) {
      throw new ConflictException('A self-update restart is already scheduled');
    }

    let status = await this.getStatus({
      currentVersion,
      enabledBySettings,
      liveEndpoints,
    });
    if (!status.disabledByEnv && !status.updateAvailable && !status.checkedAt) {
      status = await this.refreshStatus({
        currentVersion,
        enabledBySettings,
        liveEndpoints,
      });
    }

    if (
      !status.updateAvailable ||
      !status.latestVersion ||
      !status.source ||
      !status.channel
    ) {
      throw new ConflictException(
        'No newer release is currently available to apply',
      );
    }

    const env = this.envOverride ?? process.env;
    const meta = this.readPackageMeta(liveEndpoints?.githubOrigin);
    let packageName = meta.packageName;
    try {
      const config = resolveUpdateCheckConfig(
        env,
        meta,
        undefined,
        liveEndpoints,
      );
      packageName = config.packageName;
    } catch {
      // Keep fallback packageName from manifest.
    }

    const cap = this.resolveRuntimeCapability(
      env,
      true,
      status.source,
      status.disabledByEnv,
    );
    const command =
      cap.installMode === 'global'
        ? `npm install -g ${packageName}@${status.latestVersion}`
        : cap.installMode === 'npx'
          ? `npx --yes --prefer-online ${packageName}@${status.latestVersion}`
          : (status.upgradeCommand ??
            `npx ${packageName}@${status.latestVersion}`);

    const cleanTarget = semver.valid(status.latestVersion, { loose: true });
    const cleanCurrent = semver.valid(currentVersion, { loose: true });
    const versionValid = Boolean(
      cleanTarget &&
      STRICT_SEMVER_REGEX.test(status.latestVersion) &&
      (!cleanCurrent || semver.gt(cleanTarget, cleanCurrent)),
    );
    const packageValid =
      packageName.length > 0 &&
      packageName.length <= 214 &&
      PACKAGE_NAME_REGEX.test(packageName);

    const canExecute = Boolean(
      cap.canSelfUpdate &&
      !activeOperationsBusy &&
      versionValid &&
      packageValid &&
      cap.controlFilePath &&
      cap.controlToken &&
      cap.webPort !== null &&
      cap.apiPort !== null &&
      (cap.installMode === 'global' || cap.installMode === 'npx'),
    );

    let previewId: string | null = null;
    let expiresAt: string | null = null;

    if (
      canExecute &&
      cap.controlFilePath &&
      cap.controlToken &&
      cap.webPort !== null &&
      cap.apiPort !== null &&
      (cap.installMode === 'global' || cap.installMode === 'npx')
    ) {
      previewId = randomUUID();
      const expiresAtMs = Date.now() + APPLY_PREVIEW_TTL_MS;
      expiresAt = new Date(expiresAtMs).toISOString();
      this.applyPreviews.set(previewId, {
        previewId,
        currentVersion,
        targetVersion: status.latestVersion,
        packageName,
        source: status.source,
        channel: status.channel,
        installMode: cap.installMode,
        command,
        webPort: cap.webPort,
        apiPort: cap.apiPort,
        controlFilePath: cap.controlFilePath,
        controlToken: cap.controlToken,
        expiresAtMs,
      });
    }

    return {
      previewId,
      expiresAt,
      currentVersion,
      targetVersion: status.latestVersion,
      packageName,
      source: status.source,
      channel: status.channel,
      installMode: cap.installMode,
      canExecute,
      unavailableReason: cap.unavailableReason,
      releaseUrl: status.releaseUrl,
      command,
      risk: {
        level: 'medium',
        codes: ['APP_SELF_UPDATE', 'SERVER_RESTART'],
      },
      activeOperationsBusy,
    };
  }

  async executeSelfUpdate({
    previewId,
    confirm,
    assertGateIdle,
    writeAudit,
  }: {
    previewId: string;
    confirm: boolean;
    assertGateIdle: () => void;
    writeAudit: (
      operationId: string,
      targets: string[],
      task: () => Promise<void>,
    ) => Promise<void>;
  }): Promise<IUpdateApplyExecuteResponse> {
    if (confirm !== true) {
      throw new ValidationException(
        'Self-update execution requires confirm: true',
      );
    }

    const preview = this.applyPreviews.peekExpired(previewId);
    if (preview === 'missing') {
      throw new NotFoundException('Update preview', previewId);
    }
    if (preview === 'expired') {
      throw new ValidationException(
        'Update preview expired; generate a new preview',
      );
    }
    if (this.restartScheduled) {
      throw new ConflictException('A self-update restart is already scheduled');
    }

    assertGateIdle();

    const env = this.envOverride ?? process.env;
    let disabledByEnv = false;
    try {
      disabledByEnv = resolveUpdateCheckConfig(
        env,
        this.readPackageMeta(),
      ).disabledByEnv;
    } catch {
      // Ignore invalid config override when re-checking disabledByEnv.
    }
    const cap = this.resolveRuntimeCapability(
      env,
      true,
      preview.source,
      disabledByEnv,
    );
    if (
      !cap.canSelfUpdate ||
      !cap.controlFilePath ||
      !cap.controlToken ||
      cap.controlFilePath !== preview.controlFilePath ||
      cap.controlToken !== preview.controlToken
    ) {
      throw new ConflictException(
        'Self-update execution is unavailable in the current runtime mode',
      );
    }

    this.applyPreviews.delete(previewId);
    this.restartScheduled = true;
    const operationId = randomUUID();
    const spec = `${preview.packageName}@${preview.targetVersion}`;

    let controlFileWritten = false;
    try {
      await writeAudit(operationId, [spec], () => {
        this.writeRestartControlFileAtomic(preview);
        controlFileWritten = true;
        return Promise.resolve();
      });
    } catch (error) {
      if (!controlFileWritten) {
        this.restartScheduled = false;
      }
      throw error;
    }

    this.restartExitHook(PKGSTEWARD_DEFAULTS.updateCheck.restartExitCode);

    return {
      status: 'restarting',
      currentVersion: preview.currentVersion,
      targetVersion: preview.targetVersion,
      installMode: preview.installMode,
      command: preview.command,
      scheduledAt: new Date().toISOString(),
    };
  }

  private withRuntimeCapability(
    env: Readonly<Record<string, string | undefined>>,
    base: Omit<
      IUpdateStatusResponse,
      'installMode' | 'canSelfUpdate' | 'selfUpdateUnavailableReason'
    >,
    packageName?: string,
  ): IUpdateStatusResponse {
    const cap = this.resolveRuntimeCapability(
      env,
      base.updateAvailable,
      base.source,
      base.disabledByEnv,
    );
    let upgradeCommand = base.upgradeCommand;
    if (base.updateAvailable && base.latestVersion && !base.disabledByEnv) {
      if (cap.installMode === 'global') {
        const pkgName = packageName ?? this.readPackageMeta().packageName;
        upgradeCommand = `npm install -g ${pkgName}@${base.latestVersion}`;
      } else if (cap.installMode === 'npx') {
        const pkgName = packageName ?? this.readPackageMeta().packageName;
        upgradeCommand = `npx --yes --prefer-online ${pkgName}@${base.latestVersion}`;
      }
    }
    return {
      ...base,
      upgradeCommand,
      installMode: cap.installMode,
      canSelfUpdate: cap.canSelfUpdate,
      selfUpdateUnavailableReason: cap.unavailableReason,
    };
  }

  private resolveRuntimeCapability(
    env: Readonly<Record<string, string | undefined>>,
    updateAvailable: boolean,
    source: UpdateCheckSource | null,
    disabledByEnv: boolean,
  ): IRuntimeSelfUpdateCapability {
    const envKeys = PKGSTEWARD_DEFAULTS.updateCheck.envKeys;
    const launcherManagedFlag = env[envKeys.launcherManaged]?.trim() === '1';
    const rawInstallMode = env[envKeys.installMode]?.trim();
    const installMode: UpdateInstallMode =
      launcherManagedFlag &&
      (rawInstallMode === 'global' ||
        rawInstallMode === 'npx' ||
        rawInstallMode === 'dev')
        ? rawInstallMode
        : this.appPaths.sourceCheckoutDir
          ? 'dev'
          : 'global';

    const controlFileRaw = env[envKeys.controlFile]?.trim() ?? '';
    const controlTokenRaw = env[envKeys.controlToken]?.trim() ?? '';
    const controlFilePath = controlFileRaw ? resolve(controlFileRaw) : null;
    const controlToken = controlTokenRaw || null;

    const webPortRaw = Number(env[envKeys.launcherWebPort]);
    const apiPortRaw = Number(env[envKeys.launcherApiPort]);
    const validPorts =
      Number.isInteger(webPortRaw) &&
      webPortRaw >= PKGSTEWARD_DEFAULTS.server.minPort &&
      webPortRaw <= PKGSTEWARD_DEFAULTS.server.maxPort &&
      Number.isInteger(apiPortRaw) &&
      apiPortRaw >= PKGSTEWARD_DEFAULTS.server.minPort &&
      apiPortRaw <= PKGSTEWARD_DEFAULTS.server.maxPort;

    const launcherManaged = Boolean(
      launcherManagedFlag &&
      controlFilePath &&
      controlToken &&
      validPorts &&
      (installMode === 'global' || installMode === 'npx'),
    );

    let unavailableReason: SelfUpdateUnavailableReason | null;
    if (disabledByEnv) {
      unavailableReason = 'disabled_by_env';
    } else if (!updateAvailable) {
      unavailableReason = 'up_to_date';
    } else if (installMode === 'dev') {
      unavailableReason = 'dev_mode';
    } else if (source !== 'npm') {
      unavailableReason = 'github_only';
    } else if (!launcherManaged) {
      unavailableReason = 'not_launcher_managed';
    } else {
      unavailableReason = null;
    }

    return {
      installMode,
      launcherManaged,
      canSelfUpdate: unavailableReason === null,
      unavailableReason,
      controlFilePath,
      controlToken,
      webPort: validPorts ? webPortRaw : null,
      apiPort: validPorts ? apiPortRaw : null,
    };
  }

  private writeRestartControlFileAtomic(
    preview: IStoredSelfUpdatePreview,
  ): void {
    const parentDir = dirname(preview.controlFilePath);
    let parentExisted = false;
    try {
      const parentStat = lstatSync(parentDir);
      if (parentStat.isSymbolicLink() || !parentStat.isDirectory()) {
        throw new ValidationException(
          'Refusing symlinked or invalid restart control directory',
        );
      }
      parentExisted = true;
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') {
        throw err;
      }
    }
    if (!parentExisted) {
      mkdirSync(parentDir, { recursive: true });
    }
    const postParentStat = lstatSync(parentDir);
    if (postParentStat.isSymbolicLink() || !postParentStat.isDirectory()) {
      throw new ValidationException(
        'Refusing symlinked restart control directory',
      );
    }

    try {
      const st = lstatSync(preview.controlFilePath);
      if (st.isSymbolicLink() || !st.isFile()) {
        throw new ValidationException(
          'Refusing symlinked restart control file',
        );
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') {
        throw err;
      }
    }

    const payload = JSON.stringify(
      {
        token: preview.controlToken,
        action: 'self-update',
        installMode: preview.installMode,
        packageName: preview.packageName,
        currentVersion: preview.currentVersion,
        targetVersion: preview.targetVersion,
        channel: preview.channel,
        webPort: preview.webPort,
        apiPort: preview.apiPort,
        requestedAt: new Date().toISOString(),
      },
      null,
      2,
    );

    const tempPath = `${preview.controlFilePath}.${randomUUID()}.tmp`;
    try {
      writeFileSync(tempPath, `${payload}\n`, {
        encoding: 'utf8',
        mode: 0o600,
        flag: 'wx',
      });
      renameSync(tempPath, preview.controlFilePath);
    } catch (error) {
      try {
        rmSync(tempPath, { force: true });
      } catch {
        // Ignore cleanup failure.
      }
      throw error;
    }
  }

  private readPackageMeta(githubOriginOverride?: string): {
    packageName: string;
    repository: unknown;
  } {
    let expectedGitHubHost = EXTERNAL_ENDPOINTS.githubHost;
    if (githubOriginOverride) {
      try {
        expectedGitHubHost = new URL(
          githubOriginOverride,
        ).hostname.toLowerCase();
      } catch {
        // Fallback to EXTERNAL_ENDPOINTS.githubHost when override is invalid.
      }
    }
    const candidateDirs = Array.from(
      new Set(
        [
          this.appPaths.sourceCheckoutDir,
          this.appPaths.appInstallDir,
          this.appPaths.appRootDir,
        ].filter((dir): dir is string => Boolean(dir)),
      ),
    );
    const candidates = candidateDirs.map((dir) => join(dir, 'package.json'));
    let packageName: string = PKGSTEWARD_DEFAULTS.runtime.packageName;
    let repository: unknown = null;

    for (const filePath of candidates) {
      if (!existsSync(filePath)) continue;
      try {
        const st = lstatSync(filePath);
        if (st.isSymbolicLink() || !st.isFile()) continue;
        const parsed = JSON.parse(
          readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''),
        ) as {
          name?: unknown;
          repository?: unknown;
        };
        if (
          typeof parsed.name === 'string' &&
          parsed.name.trim() &&
          !parsed.name.startsWith('@pkgsteward/')
        ) {
          packageName = parsed.name.trim();
        }
        if (parseGitHubRepoSlug(parsed.repository, expectedGitHubHost)) {
          repository = parsed.repository;
          if (packageName) break;
        }
      } catch {
        // Ignore unreadable fallback manifest.
      }
    }

    return { packageName, repository };
  }

  private sanitizeAllowedUrl(
    rawUrl: string | null | undefined,
    allowedHosts: readonly string[],
  ): string | null {
    if (typeof rawUrl !== 'string' || !rawUrl.trim()) return null;
    let parsed: URL;
    try {
      parsed = new URL(rawUrl.trim());
    } catch {
      return null;
    }
    if (
      parsed.protocol !== 'https:' ||
      parsed.username !== '' ||
      parsed.password !== '' ||
      !new Set(allowedHosts).has(parsed.hostname.toLowerCase())
    ) {
      return null;
    }
    return parsed.href;
  }

  private selectCandidate({
    currentVersion,
    npmDistTags,
    githubReleases,
    config,
  }: {
    currentVersion: string;
    npmDistTags: Record<string, unknown> | null;
    githubReleases: IGitHubReleaseEntry[] | null;
    config: IResolvedUpdateCheckConfig;
  }): {
    latestVersion: string | null;
    updateAvailable: boolean;
    source: UpdateCheckSource | null;
    channel: UpdateCheckChannel | null;
    releaseUrl: string | null;
    upgradeCommand: string | null;
  } {
    const cleanCurrent = semver.valid(currentVersion, { loose: true });
    const allowPrerelease =
      Boolean(
        cleanCurrent && (semver.prerelease(cleanCurrent)?.length ?? 0) > 0,
      ) && config.preferPrereleaseChannelForPrereleaseVersion;

    const candidates: Array<{
      version: string;
      source: UpdateCheckSource;
      releaseUrl: string | null;
    }> = [];

    if (npmDistTags) {
      for (const tag of [
        'latest',
        ...(allowPrerelease ? ['beta', 'next'] : []),
      ]) {
        const raw = npmDistTags[tag];
        const parsed =
          typeof raw === 'string'
            ? semver.valid(raw.trim(), { loose: true })
            : null;
        if (!parsed) continue;
        if (!allowPrerelease && (semver.prerelease(parsed)?.length ?? 0) > 0)
          continue;
        const npmHref = this.sanitizeAllowedUrl(
          `${config.npmWebOrigin}/package/${encodeURIComponent(config.packageName)}/v/${encodeURIComponent(parsed)}`,
          config.allowedHosts,
        );
        candidates.push({
          version: parsed,
          source: 'npm',
          releaseUrl: npmHref,
        });
      }
    }

    if (githubReleases) {
      for (const rel of githubReleases) {
        if (!rel || typeof rel !== 'object' || rel.draft === true) continue;
        const rawTag =
          typeof rel.tag_name === 'string' ? rel.tag_name.trim() : '';
        const parsed = semver.valid(rawTag, { loose: true });
        if (!parsed) continue;
        const isPre =
          Boolean(rel.prerelease) ||
          (semver.prerelease(parsed)?.length ?? 0) > 0;
        if (!allowPrerelease && isPre) continue;
        const rawUrl =
          typeof rel.html_url === 'string' && rel.html_url.trim()
            ? rel.html_url
            : null;
        const fallbackUrl = config.githubRepoSlug
          ? `${config.githubOrigin}/${config.githubRepoSlug}/releases/tag/${encodeURIComponent(rawTag)}`
          : null;
        const safeUrl = this.sanitizeAllowedUrl(
          rawUrl ?? fallbackUrl,
          config.allowedHosts,
        );
        candidates.push({
          version: parsed,
          source: 'github',
          releaseUrl: safeUrl,
        });
      }
    }

    let best: (typeof candidates)[number] | null = null;
    for (const cand of candidates) {
      if (!best) {
        best = cand;
        continue;
      }
      if (
        semver.gt(cand.version, best.version) ||
        (semver.eq(cand.version, best.version) &&
          best.source !== 'npm' &&
          cand.source === 'npm')
      ) {
        best = cand;
      }
    }

    if (!best) {
      return {
        latestVersion: null,
        updateAvailable: false,
        source: null,
        channel: null,
        releaseUrl: null,
        upgradeCommand: null,
      };
    }

    const updateAvailable = cleanCurrent
      ? semver.gt(best.version, cleanCurrent)
      : false;
    const pre = semver.prerelease(best.version);
    const channel: UpdateCheckChannel =
      !pre || pre.length === 0
        ? 'latest'
        : pre[0] === 'beta'
          ? 'beta'
          : 'prerelease';
    const upgradeCommand = updateAvailable
      ? channel === 'latest'
        ? `npx ${config.packageName}@latest`
        : channel === 'beta'
          ? `npx ${config.packageName}@beta`
          : `npx ${config.packageName}@${best.version}`
      : null;

    return {
      latestVersion: best.version,
      updateAvailable,
      source: best.source,
      channel,
      releaseUrl: best.releaseUrl,
      upgradeCommand,
    };
  }

  private readCacheSafe(
    cachePath: string,
    nowMs: number,
    ttlMs: number,
  ): { fresh: boolean; record: ICachedUpdateRecord } | null {
    if (!existsSync(cachePath)) return null;
    const st = lstatSync(cachePath);
    if (st.isSymbolicLink() || !st.isFile()) {
      throw new Error('Refusing to read symlinked update-check cache');
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(
        readFileSync(cachePath, 'utf8').replace(/^\uFEFF/, ''),
      );
    } catch {
      return null;
    }
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      Array.isArray(parsed) ||
      (parsed as { schemaVersion?: unknown }).schemaVersion !== 1
    ) {
      return null;
    }
    const record = parsed as ICachedUpdateRecord;
    const checkedAtMs = Number(record.checkedAtMs);
    const fresh =
      Number.isFinite(checkedAtMs) &&
      nowMs >= checkedAtMs &&
      nowMs - checkedAtMs <= ttlMs;
    return { fresh, record };
  }

  private writeCacheAtomic(
    cachePath: string,
    record: ICachedUpdateRecord,
  ): void {
    if (existsSync(cachePath)) {
      const st = lstatSync(cachePath);
      if (st.isSymbolicLink() || !st.isFile()) {
        throw new Error('Refusing to overwrite symlinked update-check cache');
      }
    }
    mkdirSync(dirname(cachePath), { recursive: true });
    const tempPath = `${cachePath}.${randomUUID()}.tmp`;
    try {
      writeFileSync(tempPath, `${JSON.stringify(record, null, 2)}\n`, 'utf8');
      renameSync(tempPath, cachePath);
    } catch (error) {
      try {
        rmSync(tempPath, { force: true });
      } catch {
        // Ignore cleanup failure.
      }
      throw error;
    }
  }

  private async fetchJsonBounded(
    url: string,
    options: {
      timeoutMs: number;
      maxResponseBytes: number;
      headers: Record<string, string>;
    },
  ): Promise<{ ok: boolean; status: number; data: unknown }> {
    const controller = new AbortController();
    const timer = setTimeout(
      () =>
        controller.abort(new Error(`Timed out after ${options.timeoutMs}ms`)),
      options.timeoutMs,
    );
    try {
      const fetchFn = this.fetchImpl;
      const response = await fetchFn(url, {
        method: 'GET',
        redirect: 'error',
        signal: controller.signal,
        headers: options.headers,
      });
      if (!response.ok) {
        await response.body?.cancel?.().catch(() => {});
        return { ok: false, status: response.status, data: null };
      }
      const contentLength = Number(
        response.headers?.get?.('content-length') ?? '',
      );
      if (
        Number.isFinite(contentLength) &&
        contentLength > options.maxResponseBytes
      ) {
        throw new Error(
          `Update metadata exceeded response size limit of ${options.maxResponseBytes} bytes`,
        );
      }

      let text: string;
      if (response.body && typeof response.body.getReader === 'function') {
        const reader = response.body.getReader();
        const chunks: Uint8Array[] = [];
        let total = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            total += value.byteLength;
            if (total > options.maxResponseBytes) {
              try {
                await reader.cancel();
              } catch {
                // Ignore cancel errors.
              }
              throw new Error(
                `Update metadata exceeded response size limit of ${options.maxResponseBytes} bytes`,
              );
            }
            chunks.push(value);
          }
        }
        text = Buffer.concat(chunks.map((c) => Buffer.from(c))).toString(
          'utf8',
        );
      } else {
        const raw = await response.text();
        if (Buffer.byteLength(raw, 'utf8') > options.maxResponseBytes) {
          throw new Error(
            `Update metadata exceeded response size limit of ${options.maxResponseBytes} bytes`,
          );
        }
        text = raw;
      }

      return { ok: true, status: response.status, data: JSON.parse(text) };
    } finally {
      clearTimeout(timer);
    }
  }
}
