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
import { dirname, join } from 'node:path';
import * as semver from 'semver';
import {
  EXTERNAL_ENDPOINTS,
  type IEndpointsSettings,
} from '@/config/external-endpoints';
import { PKGSTEWARD_DEFAULTS } from '@/config/pkgsteward-defaults';
import {
  parseGitHubRepoSlug,
  resolveUpdateCheckConfig,
  type IResolvedUpdateCheckConfig,
} from '@/config/update-check-config';
import { AppPathsService } from '@/core/app-paths/app-paths.service';
import { UPDATE_CACHE_FILE_NAME } from '@/core/app-paths/app-paths.util';
import type {
  IUpdateStatusResponse,
  UpdateCheckChannel,
  UpdateCheckSource,
} from '@/settings/interfaces/settings.types';

export const UPDATE_CHECK_FETCH = Symbol('UPDATE_CHECK_FETCH');
export const UPDATE_CHECK_ENV = Symbol('UPDATE_CHECK_ENV');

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

@Injectable()
export class UpdateStatusService {
  private inFlightRefresh: Promise<IUpdateStatusResponse> | null = null;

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
  ) {}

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
      return {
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
      };
    }

    const cachePath = join(this.appPaths.cacheDir, UPDATE_CACHE_FILE_NAME);
    const nowMs = Date.now();

    let cachedInfo: { fresh: boolean; record: ICachedUpdateRecord } | null;
    try {
      cachedInfo = this.readCacheSafe(cachePath, nowMs, config.cacheTtlMs);
    } catch (error) {
      return {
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
      };
    }

    const cachedValidForCurrent =
      cachedInfo &&
      cachedInfo.record.currentVersion === currentVersion &&
      cachedInfo.record.packageName === config.packageName
        ? cachedInfo
        : null;

    if (config.disabledByEnv) {
      return {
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
      };
    }

    if (!enabledBySettings && !forceRefresh) {
      const preserved = cachedValidForCurrent?.record;
      return {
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
      };
    }

    if (!forceRefresh && cachedValidForCurrent?.fresh) {
      const rec = cachedValidForCurrent.record;
      return {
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
      };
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
        return {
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
        };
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

      return {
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
      };
    } catch (error) {
      return {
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
      };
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
    const candidates = [
      ...(this.appPaths.sourceCheckoutDir
        ? [join(this.appPaths.sourceCheckoutDir, 'package.json')]
        : []),
      join(this.appPaths.appInstallDir, 'package.json'),
    ];
    let packageName: string = PKGSTEWARD_DEFAULTS.runtime.packageName;
    let repository: unknown = null;

    for (const filePath of candidates) {
      if (!existsSync(filePath)) continue;
      try {
        const st = lstatSync(filePath);
        if (st.isSymbolicLink() || !st.isFile()) continue;
        const parsed = JSON.parse(readFileSync(filePath, 'utf8')) as {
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
