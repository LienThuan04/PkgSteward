import {
  Inject,
  Injectable,
  Logger,
  Optional,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  cp,
  lstat,
  mkdir,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import {
  AppException,
  ConflictException,
  NotFoundException,
  ValidationException,
} from '@/common/exceptions/app.exception';
import {
  hasTraversalSegment,
  isSameOrInside,
  toComparable,
  toPathPlatform,
} from '@/common/utils/path.util';
import {
  EXTERNAL_ENDPOINTS,
  type IExternalEndpoints,
} from '@/config/settings/external-endpoints';
import { DEFAULT_PLUGINS_HARNESS_CONFIG } from '@/config/settings/plugins-harness';
import { resolveRecoveryConfig } from '@/config/settings/recovery-config';
import type {
  IPluginEntrySetting,
  IPluginsSettings,
} from '@/config/settings/settings-schema';
import { AppPathsService } from '@/core/app-paths/app-paths.service';
import {
  isDataDirWriteError,
  wrapDataDirWriteError,
} from '@/core/app-paths/app-paths.util';
import { AuditLogService } from '@/core/audit-log/audit-log.service';
import { MutationGateService } from '@/core/mutation-gate/mutation-gate.service';
import { PathGuardService } from '@/core/path-guard/path-guard.service';
import {
  PLUGIN_ID_REGEX,
  type IPluginManifest,
  type PluginManifestFormat,
} from '@/core/plugins/plugin-catalog.types';
import { RuntimeConfigService } from '@/core/runtime-config/runtime-config.service';
import { collectPluginDirectoryFiles } from '@/plugins/catalog/plugin-harness-catalog';
import type {
  IPluginInstallPreviewResponse,
  IPluginRisk,
  IPluginRiskReason,
  IPluginRollbackPreviewResponse,
  IPluginTrashItem,
  IPluginUninstallPreviewResponse,
} from '@/plugins/interfaces/plugins.types';
import {
  defaultPluginDnsLookup,
  downloadRemotePluginBytes,
  isForbiddenIpAddress,
  PLUGIN_INSTALLER_DNS_LOOKUP,
  resolvePluginDownloadTarget,
  validateAndPinRemoteUrl,
  type DnsLookupFn,
} from '@/plugins/network/plugin-remote-fetcher';
import { PluginRegistryService } from '@/plugins/services/plugin-registry.service';
import {
  DEFAULT_WALLPAPER_PLUGIN_ID,
  ensurePreinstalledWallpaperPlugin,
} from '@/plugins/catalog/preinstalled-wallpaper';
import {
  MAX_PLUGIN_ARCHIVE_BYTES,
  type IExtractedArchiveFile,
} from '@/plugins/storage/safe-archive.util';
import {
  hasMatchingMediaMagic,
  readSafePluginAssetBytes,
  resolveSafeWallpaperAssetsDir,
  saveWallpaperMediaFile,
} from '@/plugins/storage/plugin-media';
import {
  commitStagedPluginInstall,
  extractAndValidatePluginPackage,
  removePluginDirectorySafely,
  resolveContainedPluginPath,
  sweepStalePreviewDirs,
  validateAndBuildPluginPreviewPackage,
  writeStagedPreviewFiles,
  type IStoredPluginPreview,
  type PluginInstallSourceKind,
} from '@/plugins/storage/plugin-staging';
import {
  computeDirectoryFingerprint,
  computeFileSha256,
  moveDirSafely,
  PluginTrashStore,
  type IPluginTrashRecord,
} from '@/plugins/storage/plugin-trash.store';

export interface IPluginRollbackMeta {
  previousEntry: IPluginEntrySetting | null;
  previousRemovedPreinstalled: string[];
  previousName?: string;
  previousVersion?: string;
}

export {
  defaultPluginDnsLookup,
  hasMatchingMediaMagic,
  isForbiddenIpAddress,
  PLUGIN_INSTALLER_DNS_LOOKUP,
  readSafePluginAssetBytes,
  type DnsLookupFn,
};

const PREVIEW_TTL_MS = 10 * 60 * 1000;
const MAX_STORED_PREVIEWS = 20;

@Injectable()
export class PluginInstallerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PluginInstallerService.name);
  private readonly platform = toPathPlatform();
  private readonly previews = new Map<string, IStoredPluginPreview>();
  private readonly trashStore: PluginTrashStore;

  constructor(
    private readonly registry: PluginRegistryService,
    private readonly pathGuard: PathGuardService,
    private readonly auditLog: AuditLogService,
    private readonly gate: MutationGateService,
    @Optional() private readonly appPaths?: AppPathsService,
    @Optional() private readonly runtimeConfig?: RuntimeConfigService,
    @Optional()
    @Inject(PLUGIN_INSTALLER_DNS_LOOKUP)
    private readonly lookupImpl: DnsLookupFn = defaultPluginDnsLookup,
  ) {
    const trashRoot = this.appPaths?.trashDir
      ? join(this.appPaths.trashDir, 'plugins')
      : this.appPaths?.dataDir
        ? join(this.appPaths.dataDir, 'trash', 'plugins')
        : join(tmpdir(), 'pkgsteward-plugin-trash', 'plugins');
    this.trashStore = new PluginTrashStore({
      trashDir: trashRoot,
      platform: this.platform,
      logger: this.logger,
      maxEntries: () =>
        this.runtimeConfig?.getRecoveryConfig().pluginTrashMaxEntries ??
        resolveRecoveryConfig().pluginTrashMaxEntries,
      maxBytes: () =>
        this.runtimeConfig?.getRecoveryConfig().pluginTrashMaxBytes ??
        resolveRecoveryConfig().pluginTrashMaxBytes,
    });
  }

  async onModuleInit(): Promise<void> {
    await sweepStalePreviewDirs(this.appPaths?.cacheDir, this.logger);
  }

  async onModuleDestroy(): Promise<void> {
    const stagedDirs: string[] = [];
    for (const item of this.previews.values()) {
      if (item.kind === 'install') {
        stagedDirs.push(item.stagedDir);
      }
    }
    this.previews.clear();
    await Promise.all(
      stagedDirs.map((dir) =>
        rm(dir, { recursive: true, force: true }).catch(() => undefined),
      ),
    );
  }

  async ensurePreinstalled(pluginsSettings: IPluginsSettings): Promise<void> {
    if (pluginsSettings.directory !== null) return;
    const pluginsDir = this.registry.resolvePluginsDir(pluginsSettings);
    const harnessDir = await this.resolveGuardedHarnessDir(pluginsSettings);
    try {
      await ensurePreinstalledWallpaperPlugin(
        pluginsDir,
        pluginsSettings.removedPreinstalled ?? [],
        harnessDir,
      );
    } catch (error) {
      if (isDataDirWriteError(error)) {
        const dataDir =
          'getDataDir' in this.registry &&
          typeof this.registry.getDataDir === 'function'
            ? this.registry.getDataDir()
            : pluginsDir;
        throw wrapDataDirWriteError(dataDir, pluginsDir, error);
      }
      throw error;
    }
  }

  async assertSafeRemoteUrl(
    rawUrl: string,
    trustedRegistries: readonly string[],
  ): Promise<URL> {
    const validated = await validateAndPinRemoteUrl(
      rawUrl,
      trustedRegistries,
      this.lookupImpl,
    );
    return validated.url;
  }

  async previewInstallFromFile(
    pluginsSettings: IPluginsSettings,
    fileName: string,
    buffer: Buffer,
  ): Promise<IPluginInstallPreviewResponse> {
    this.assertCanModifyPlugins(pluginsSettings);
    if (typeof buffer !== 'object' || !Buffer.isBuffer(buffer)) {
      throw new ValidationException('Plugin file payload must be a Buffer');
    }
    if (buffer.length === 0) {
      throw new ValidationException('Plugin file payload cannot be empty');
    }
    if (buffer.length > MAX_PLUGIN_ARCHIVE_BYTES) {
      throw new ValidationException(
        `Plugin package exceeds ${MAX_PLUGIN_ARCHIVE_BYTES} bytes`,
      );
    }
    const safeName = basename(fileName.trim() || 'plugin.zip');
    return this.stagePackagePreview(
      pluginsSettings,
      safeName,
      buffer,
      'file',
      safeName,
      null,
    );
  }

  async previewInstallFromUrl(
    pluginsSettings: IPluginsSettings,
    rawInput: string,
  ): Promise<IPluginInstallPreviewResponse> {
    this.assertCanModifyPlugins(pluginsSettings);
    const trimmed = rawInput.trim();
    if (!trimmed) {
      throw new ValidationException('Plugin URL or package reference is empty');
    }

    const endpoints = this.currentEndpoints();
    const { downloadUrl, fallbackName } = await resolvePluginDownloadTarget(
      pluginsSettings.trustedRegistries,
      trimmed,
      endpoints,
      this.lookupImpl,
    );
    const { buffer, finalFileName } = await downloadRemotePluginBytes(
      downloadUrl,
      pluginsSettings.trustedRegistries,
      fallbackName,
      endpoints,
      this.lookupImpl,
    );

    return this.stagePackagePreview(
      pluginsSettings,
      finalFileName,
      buffer,
      'url',
      trimmed,
      downloadUrl,
    );
  }

  async previewInstallFromCatalog(
    pluginsSettings: IPluginsSettings,
    catalogId: string,
  ): Promise<IPluginInstallPreviewResponse> {
    this.assertCanModifyPlugins(pluginsSettings);
    const trimmed = catalogId.trim();
    if (!PLUGIN_ID_REGEX.test(trimmed)) {
      throw new ValidationException(`Invalid catalog plugin id "${catalogId}"`);
    }
    const loaded = await this.registry.readBundledCatalog(pluginsSettings);
    const pkg = loaded.packages.find((item) => item.id === trimmed);
    if (!pkg) {
      throw new NotFoundException('Bundled catalog plugin', trimmed);
    }

    const catalog = await this.registry.discover(pluginsSettings);
    const discoveredIds = new Set(catalog.discovered.map((item) => item.id));
    const parsed = validateAndBuildPluginPreviewPackage({
      files: pkg.files,
      sourceKind: 'catalog',
      sourceLabel: pkg.id,
      fallbackBaseName: pkg.id,
      discoveredIds,
    });

    return this.storeStagedPreview({
      ...parsed,
      sourceKind: 'catalog',
      sourceLabel: pkg.id,
      sourceUrl: null,
      preinstalled: pkg.defaultPreinstalled,
    });
  }

  async previewInstallFromLocalDir(
    pluginsSettings: IPluginsSettings,
    rawLocalPath: string,
  ): Promise<IPluginInstallPreviewResponse> {
    this.assertCanModifyPlugins(pluginsSettings);
    const trimmed = rawLocalPath.trim();
    if (!trimmed || trimmed.includes('\0') || hasTraversalSegment(trimmed)) {
      throw new ValidationException(
        'Local plugin folder path must not be empty or contain traversal segments',
      );
    }

    const guarded = await this.pathGuard.assertAllowed(trimmed);
    let dirStat: Awaited<ReturnType<typeof lstat>>;
    try {
      dirStat = await lstat(guarded.resolvedPath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        throw new NotFoundException('Local plugin directory', trimmed);
      }
      throw error;
    }
    if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
      throw new ValidationException(
        'Local plugin source must be a regular non-symlink directory',
      );
    }
    const dirReal = await realpath(guarded.resolvedPath);
    if (await this.pathGuard.isInsideProtectedTree(dirReal)) {
      throw new ValidationException(
        'Local plugin directory resolves inside a protected path',
      );
    }

    const { files } = await collectPluginDirectoryFiles(
      dirReal,
      this.platform,
      DEFAULT_PLUGINS_HARNESS_CONFIG.maxLocalDirectoryFiles,
    );
    const catalog = await this.registry.discover(pluginsSettings);
    const discoveredIds = new Set(catalog.discovered.map((item) => item.id));
    const parsed = validateAndBuildPluginPreviewPackage({
      files,
      sourceKind: 'local-dir',
      sourceLabel: dirReal,
      fallbackBaseName: basename(dirReal) || 'custom-plugin',
      discoveredIds,
    });

    return this.storeStagedPreview({
      ...parsed,
      sourceKind: 'local-dir',
      sourceLabel: dirReal,
      sourceUrl: null,
      preinstalled: false,
    });
  }

  async executeInstall(
    pluginsSettings: IPluginsSettings,
    input: {
      previewId: string;
      confirm: boolean;
      acknowledgedRisks?: string[];
    },
    onAfterInstall: (
      manifest: IPluginManifest,
      wasPreinstalledRemoved: boolean,
    ) => Promise<void | IPluginRollbackMeta>,
  ): Promise<{ pluginId: string }> {
    if (input.confirm !== true) {
      throw new ValidationException(
        'Explicit confirmation (confirm: true) is required',
      );
    }
    const preview = await this.getValidPreview(input.previewId, 'install');
    this.assertHighRiskAck(preview.risk, input.acknowledgedRisks);
    this.assertCanModifyPlugins(pluginsSettings);
    this.assertNoActiveReaders();

    const token = this.gate.tryEnter();
    if (!token) {
      throw new ConflictException(
        'A file operation or command run is already in progress',
      );
    }

    const operationId = preview.previewId;
    const targets = [
      preview.manifest.id,
      ...(preview.sourceUrl ? [preview.sourceUrl] : []),
    ];

    try {
      this.previews.delete(preview.previewId);
      await this.auditLog.append({
        operation: 'plugins.install',
        operationId,
        phase: 'intent',
        targets,
        method: preview.sourceKind,
        risk: {
          level: preview.risk.level,
          codes: preview.risk.reasons.map((r) => r.code),
        },
        result: 'pending',
        errorCode: null,
      });

      const pluginsDir = await this.resolveSafePluginsRoot(pluginsSettings);
      let rollbackMeta: IPluginRollbackMeta | undefined;
      try {
        await commitStagedPluginInstall({
          pluginsDir,
          preview,
          platform: this.platform,
          dataDirHint: this.appPaths?.dataDir,
          logger: this.logger,
          onAfterInstall: async (manifest, wasPreinstalled) => {
            const meta = await onAfterInstall(manifest, wasPreinstalled);
            if (meta) rollbackMeta = meta;
          },
          onCommitBackup: async (backupDir, targetDir) => {
            if (!rollbackMeta) return false;
            const postFp = await computeDirectoryFingerprint(
              targetDir,
              this.platform,
              this.trashStore.getMaxBytes(),
            );
            const archived = await this.trashStore.archiveDirectory({
              sourceDir: backupDir,
              pluginsDir,
              folderName: basename(targetDir),
              pluginId: preview.manifest.id,
              pluginName: rollbackMeta.previousName ?? preview.manifest.name,
              version:
                rollbackMeta.previousVersion ??
                rollbackMeta.previousEntry?.version ??
                preview.manifest.version,
              preinstalled: Boolean(
                preview.preinstalled ||
                preview.manifest.id === DEFAULT_WALLPAPER_PLUGIN_ID,
              ),
              reason: 'overwrite',
              postDirHash: postFp?.hash ?? null,
              previousEntry: rollbackMeta.previousEntry,
              previousRemovedPreinstalled:
                rollbackMeta.previousRemovedPreinstalled,
            });
            return archived !== null;
          },
        });
        await this.auditLog.append({
          operation: 'plugins.install',
          operationId,
          phase: 'result',
          targets,
          method: preview.sourceKind,
          risk: {
            level: preview.risk.level,
            codes: preview.risk.reasons.map((r) => r.code),
          },
          result: 'completed',
          errorCode: null,
        });
      } catch (error) {
        await this.auditLog
          .append({
            operation: 'plugins.install',
            operationId,
            phase: 'result',
            targets,
            method: preview.sourceKind,
            risk: {
              level: preview.risk.level,
              codes: preview.risk.reasons.map((r) => r.code),
            },
            result: 'failed',
            errorCode: error instanceof Error ? error.name : 'INSTALL_ERROR',
          })
          .catch((e) =>
            this.logger.warn('Failed to write plugin install audit log', e),
          );
        throw error;
      }

      return { pluginId: preview.manifest.id };
    } finally {
      await rm(preview.stagedDir, { recursive: true, force: true }).catch(
        () => undefined,
      );
      this.gate.leave(token);
    }
  }

  async previewUninstall(
    pluginsSettings: IPluginsSettings,
    pluginId: string,
  ): Promise<IPluginUninstallPreviewResponse> {
    if (!PLUGIN_ID_REGEX.test(pluginId)) {
      throw new ValidationException(`Invalid plugin id "${pluginId}"`);
    }
    const catalog = await this.registry.discover(pluginsSettings);
    const plugin = catalog.discovered.find((item) => item.id === pluginId);
    if (!plugin) {
      throw new NotFoundException('Plugin', pluginId);
    }

    const pluginsDir = await this.resolveSafePluginsRoot(pluginsSettings);
    const pluginFolder = await this.findFolderRealByPluginId(
      pluginsDir,
      plugin.manifestPath,
      pluginId,
    );

    const reasons: IPluginRiskReason[] = [
      {
        code: 'PLUGIN_UNINSTALL',
        level: 'medium',
        message: `Removes installed plugin "${plugin.name}" (${plugin.id}) from the plugins directory.`,
      },
    ];

    await this.prunePreviews();
    const previewId = randomUUID();
    const expiresAtMs = Date.now() + PREVIEW_TTL_MS;
    const risk: IPluginRisk = { level: 'medium', reasons };

    this.previews.set(previewId, {
      kind: 'uninstall',
      previewId,
      pluginId: plugin.id,
      pluginName: plugin.name,
      preinstalled: plugin.preinstalled,
      targetDir: pluginFolder,
      risk,
      expiresAtMs,
    });

    return {
      previewId,
      action: 'uninstall',
      expiresAt: new Date(expiresAtMs).toISOString(),
      pluginId: plugin.id,
      pluginName: plugin.name,
      preinstalled: plugin.preinstalled,
      targetDir: pluginFolder,
      risk,
    };
  }

  async executeUninstall(
    pluginsSettings: IPluginsSettings,
    input: { previewId: string; confirm: boolean },
    onAfterUninstall: (
      pluginId: string,
      wasPreinstalled: boolean,
    ) => Promise<void | IPluginRollbackMeta>,
  ): Promise<void> {
    if (input.confirm !== true) {
      throw new ValidationException(
        'Explicit confirmation (confirm: true) is required',
      );
    }
    const preview = await this.getValidPreview(input.previewId, 'uninstall');
    this.assertNoActiveReaders();
    const token = this.gate.tryEnter();
    if (!token) {
      throw new ConflictException(
        'A file operation or command run is already in progress',
      );
    }

    const targets = [preview.pluginId, preview.targetDir];
    try {
      this.previews.delete(preview.previewId);
      await this.auditLog.append({
        operation: 'plugins.uninstall',
        operationId: preview.previewId,
        phase: 'intent',
        targets,
        method: 'uninstall',
        risk: {
          level: preview.risk.level,
          codes: preview.risk.reasons.map((r) => r.code),
        },
        result: 'pending',
        errorCode: null,
      });

      try {
        const pluginsDir = await this.resolveSafePluginsRoot(pluginsSettings);
        const pluginsReal = await realpath(pluginsDir);
        const targetStat = await lstat(preview.targetDir);
        if (targetStat.isSymbolicLink() || !targetStat.isDirectory()) {
          throw new ValidationException(
            'Plugin target directory must be a non-symlink directory',
          );
        }
        const targetReal = await realpath(preview.targetDir);
        const pluginsComparable = toComparable(pluginsReal, this.platform);
        const targetComparable = toComparable(targetReal, this.platform);
        if (
          targetComparable === pluginsComparable ||
          !isSameOrInside(targetComparable, pluginsComparable, this.platform)
        ) {
          throw new ValidationException(
            'Refusing to remove directory outside configured plugins root',
          );
        }

        const backupDir = join(
          pluginsReal,
          `.uninstall-backup-${randomUUID()}`,
        );
        await rename(targetReal, backupDir);

        let rollbackMeta: IPluginRollbackMeta | undefined;
        try {
          const meta = await onAfterUninstall(
            preview.pluginId,
            preview.preinstalled ||
              preview.pluginId === DEFAULT_WALLPAPER_PLUGIN_ID,
          );
          if (meta) rollbackMeta = meta;
        } catch (afterError) {
          await rename(backupDir, targetReal).catch(() => undefined);
          throw afterError;
        }

        let archived = false;
        try {
          const rec = await this.trashStore.archiveDirectory({
            sourceDir: backupDir,
            pluginsDir: pluginsReal,
            folderName: basename(targetReal),
            pluginId: preview.pluginId,
            pluginName: rollbackMeta?.previousName ?? preview.pluginName,
            version:
              rollbackMeta?.previousVersion ??
              rollbackMeta?.previousEntry?.version ??
              '1.0.0',
            preinstalled:
              preview.preinstalled ||
              preview.pluginId === DEFAULT_WALLPAPER_PLUGIN_ID,
            reason: 'uninstall',
            postDirHash: null,
            previousEntry: rollbackMeta?.previousEntry ?? null,
            previousRemovedPreinstalled:
              rollbackMeta?.previousRemovedPreinstalled ?? [],
          });
          archived = rec !== null;
        } catch (archiveErr) {
          this.logger.warn(
            `Failed to archive uninstalled plugin "${preview.pluginId}" to trash`,
            archiveErr,
          );
        }
        if (!archived) {
          await removePluginDirectorySafely(
            pluginsReal,
            backupDir,
            this.platform,
          ).catch(() => undefined);
        }

        await this.auditLog.append({
          operation: 'plugins.uninstall',
          operationId: preview.previewId,
          phase: 'result',
          targets,
          method: 'uninstall',
          risk: {
            level: preview.risk.level,
            codes: preview.risk.reasons.map((r) => r.code),
          },
          result: 'completed',
          errorCode: null,
        });
      } catch (error) {
        await this.auditLog
          .append({
            operation: 'plugins.uninstall',
            operationId: preview.previewId,
            phase: 'result',
            targets,
            method: 'uninstall',
            risk: {
              level: preview.risk.level,
              codes: preview.risk.reasons.map((r) => r.code),
            },
            result: 'failed',
            errorCode: error instanceof Error ? error.name : 'UNINSTALL_ERROR',
          })
          .catch((e) =>
            this.logger.warn('Failed to write plugin uninstall audit log', e),
          );
        throw error;
      }
    } finally {
      this.gate.leave(token);
    }
  }

  async saveWallpaperMedia(
    pluginsSettings: IPluginsSettings,
    fileName: string,
    buffer: Buffer,
  ): Promise<{ assetPath: string; mediaType: 'image' | 'video' }> {
    const saved = await this.saveWallpaperMediaWithBackup(
      pluginsSettings,
      fileName,
      buffer,
    );
    return { assetPath: saved.assetPath, mediaType: saved.mediaType };
  }

  async saveWallpaperMediaWithBackup(
    pluginsSettings: IPluginsSettings,
    fileName: string,
    buffer: Buffer,
  ): Promise<{
    assetPath: string;
    mediaType: 'image' | 'video';
    fileName: string;
    contentSha256: string;
    replacedFiles: Array<{ fileName: string; bytes: Buffer }>;
    pluginsDir: string;
  }> {
    const pluginsDir = await this.resolveSafePluginsRoot(pluginsSettings);
    const harnessDir = await this.resolveGuardedHarnessDir(pluginsSettings);
    const saved = await saveWallpaperMediaFile(
      pluginsDir,
      fileName,
      buffer,
      harnessDir,
      this.trashStore.getMaxBytes(),
    );
    return { ...saved, pluginsDir };
  }

  async archiveWallpaperMediaChange(options: {
    pluginsDir: string;
    previousFiles: Array<{ fileName: string; bytes: Buffer }>;
    postWallpaperFile: string;
    postDirHash: string;
    previousEntry: IPluginEntrySetting | null;
    previousRemovedPreinstalled: string[];
  }): Promise<void> {
    try {
      await this.trashStore.archiveWallpaperMedia({
        pluginsDir: options.pluginsDir,
        pluginId: DEFAULT_WALLPAPER_PLUGIN_ID,
        pluginName: 'Wallpaper Engine',
        version: options.previousEntry?.version ?? '1.0.0',
        previousFiles: options.previousFiles,
        postWallpaperFile: options.postWallpaperFile,
        postDirHash: options.postDirHash,
        previousEntry: options.previousEntry,
        previousRemovedPreinstalled: options.previousRemovedPreinstalled,
      });
    } catch (error) {
      this.logger.warn(
        'Failed to archive previous wallpaper media for rollback',
        error,
      );
    }
  }

  async listTrash(): Promise<IPluginTrashItem[]> {
    return this.trashStore.list();
  }

  async previewRollback(
    pluginsSettings: IPluginsSettings,
    opId: string,
  ): Promise<IPluginRollbackPreviewResponse> {
    const record = await this.trashStore.get(opId);
    if (!record) {
      throw new NotFoundException('Plugin trash item', opId);
    }
    const pluginsDir = await this.resolveSafePluginsRoot(pluginsSettings);
    await this.assertRollbackPreconditions(pluginsDir, record);

    const willReplaceCurrent =
      record.reason === 'wallpaper-media' || record.postDirHash !== null;
    const reasons: IPluginRiskReason[] = [
      {
        code: 'PLUGIN_ROLLBACK',
        level: willReplaceCurrent ? 'medium' : 'low',
        message: willReplaceCurrent
          ? `Restores previous version of "${record.pluginName}" (${record.pluginId}) and replaces the current copy.`
          : `Restores removed plugin "${record.pluginName}" (${record.pluginId}) from local trash.`,
      },
    ];
    const risk: IPluginRisk = {
      level: willReplaceCurrent ? 'medium' : 'low',
      reasons,
    };

    await this.prunePreviews();
    const previewId = randomUUID();
    const expiresAtMs = Date.now() + PREVIEW_TTL_MS;

    this.previews.set(previewId, {
      kind: 'rollback',
      previewId,
      opId: record.opId,
      pluginId: record.pluginId,
      pluginName: record.pluginName,
      version: record.version,
      reason: record.reason,
      sizeBytes: record.sizeBytes,
      willReplaceCurrent,
      risk,
      expiresAtMs,
    });

    return {
      previewId,
      action: 'rollback',
      opId: record.opId,
      expiresAt: new Date(expiresAtMs).toISOString(),
      pluginId: record.pluginId,
      pluginName: record.pluginName,
      version: record.version,
      reason: record.reason,
      sizeBytes: record.sizeBytes,
      willReplaceCurrent,
      risk,
    };
  }

  async executeRollback(
    pluginsSettings: IPluginsSettings,
    input: { previewId: string; confirm: boolean },
    onAfterRollback: (record: IPluginTrashRecord) => Promise<void>,
  ): Promise<void> {
    if (input.confirm !== true) {
      throw new ValidationException(
        'Explicit confirmation (confirm: true) is required',
      );
    }
    const preview = await this.getValidPreview(input.previewId, 'rollback');
    this.assertNoActiveReaders();
    const token = this.gate.tryEnter();
    if (!token) {
      throw new ConflictException(
        'A file operation or command run is already in progress',
      );
    }

    const targets = [preview.pluginId, preview.opId];
    try {
      this.previews.delete(preview.previewId);
      await this.auditLog.append({
        operation: 'plugins.rollback',
        operationId: preview.previewId,
        phase: 'intent',
        targets,
        method: preview.reason,
        risk: {
          level: preview.risk.level,
          codes: preview.risk.reasons.map((r) => r.code),
        },
        result: 'pending',
        errorCode: null,
      });

      try {
        const record = await this.trashStore.get(preview.opId);
        if (!record) {
          throw new NotFoundException('Plugin trash item', preview.opId);
        }
        const pluginsDir = await this.resolveSafePluginsRoot(pluginsSettings);
        await this.assertRollbackPreconditions(pluginsDir, record);
        const payloadDir = this.trashStore.getPayloadDir(record.opId);

        if (record.reason === 'wallpaper-media') {
          const assetsDir = await resolveSafeWallpaperAssetsDir(
            pluginsDir,
            this.platform,
            false,
          );
          const postFilePath = join(assetsDir, record.postWallpaperFile!);
          const postStat = await lstat(postFilePath);
          if (postStat.isSymbolicLink() || !postStat.isFile()) {
            throw new ValidationException(
              'Current wallpaper media file must be a regular non-symlink file',
            );
          }
          const postBackupBytes = await readFile(postFilePath);
          const writeAtomicRegular = async (
            destPath: string,
            bytes: Buffer,
          ): Promise<void> => {
            const destStat = await lstat(destPath).catch(() => null);
            if (destStat?.isSymbolicLink()) {
              throw new ValidationException(
                'Wallpaper destination file must not be a symbolic link',
              );
            }
            const tmp = `${destPath}.${randomUUID()}.tmp`;
            try {
              await writeFile(tmp, bytes, { flag: 'wx' });
              await rename(tmp, destPath);
            } finally {
              await unlink(tmp).catch(() => undefined);
            }
          };
          const prevPayloads: Array<{ name: string; bytes: Buffer }> = [];
          for (const prevName of record.previousWallpaperFiles) {
            const srcPath = join(payloadDir, prevName);
            const srcStat = await lstat(srcPath);
            if (srcStat.isSymbolicLink() || !srcStat.isFile()) {
              throw new ValidationException(
                `Backup wallpaper file "${prevName}" must be a regular non-symlink file`,
              );
            }
            prevPayloads.push({
              name: prevName,
              bytes: await readFile(srcPath),
            });
          }
          const restoredFiles: string[] = [];
          try {
            await rm(postFilePath, { force: true });
            const existing = await readdir(assetsDir).catch(() => []);
            for (const f of existing) {
              if (f.startsWith('custom-wallpaper')) {
                const candidate = join(assetsDir, f);
                const candidateStat = await lstat(candidate).catch(() => null);
                if (candidateStat?.isSymbolicLink()) {
                  throw new ValidationException(
                    `Wallpaper entry "${f}" must not be a symbolic link`,
                  );
                }
                await rm(candidate, { force: true });
              }
            }
            for (const item of prevPayloads) {
              await writeAtomicRegular(join(assetsDir, item.name), item.bytes);
              restoredFiles.push(item.name);
            }
            await onAfterRollback(record);
          } catch (rollbackErr) {
            for (const prevName of restoredFiles) {
              await rm(join(assetsDir, prevName), { force: true }).catch(
                () => undefined,
              );
            }
            await writeAtomicRegular(postFilePath, postBackupBytes).catch(
              () => undefined,
            );
            throw rollbackErr;
          }
          await this.trashStore.remove(record.opId).catch((error: unknown) => {
            this.logger.warn(
              `Could not remove consumed plugin trash entry "${record.opId}"`,
              error,
            );
          });
        } else {
          const targetDir = resolveContainedPluginPath(
            pluginsDir,
            record.folderName,
            this.platform,
          );
          const stagingDir = join(
            pluginsDir,
            `.rollback-staging-${randomUUID()}`,
          );
          const backupDir = join(
            pluginsDir,
            `.rollback-backup-${randomUUID()}`,
          );
          let hasBackup = false;
          let movedToTarget = false;
          try {
            await cp(payloadDir, stagingDir, {
              recursive: true,
              dereference: false,
            });
            if (record.postDirHash !== null) {
              await rename(targetDir, backupDir);
              hasBackup = true;
            }
            await moveDirSafely(stagingDir, targetDir, this.platform);
            movedToTarget = true;
            await onAfterRollback(record);
          } catch (rollbackErr) {
            if (movedToTarget) {
              await rm(targetDir, { recursive: true, force: true }).catch(
                () => undefined,
              );
            }
            if (hasBackup) {
              await rename(backupDir, targetDir).catch(() => undefined);
            }
            await rm(stagingDir, { recursive: true, force: true }).catch(
              () => undefined,
            );
            throw rollbackErr;
          }
          await this.trashStore.remove(record.opId).catch((error: unknown) => {
            this.logger.warn(
              `Could not remove consumed plugin trash entry "${record.opId}"`,
              error,
            );
          });
          if (hasBackup) {
            await rm(backupDir, { recursive: true, force: true }).catch(
              () => undefined,
            );
          }
        }

        await this.auditLog.append({
          operation: 'plugins.rollback',
          operationId: preview.previewId,
          phase: 'result',
          targets,
          method: preview.reason,
          risk: {
            level: preview.risk.level,
            codes: preview.risk.reasons.map((r) => r.code),
          },
          result: 'completed',
          errorCode: null,
        });
      } catch (error) {
        await this.auditLog
          .append({
            operation: 'plugins.rollback',
            operationId: preview.previewId,
            phase: 'result',
            targets,
            method: preview.reason,
            risk: {
              level: preview.risk.level,
              codes: preview.risk.reasons.map((r) => r.code),
            },
            result: 'failed',
            errorCode: error instanceof Error ? error.name : 'ROLLBACK_ERROR',
          })
          .catch((e) =>
            this.logger.warn('Failed to write plugin rollback audit log', e),
          );
        throw error;
      }
    } finally {
      this.gate.leave(token);
    }
  }

  private async assertRollbackPreconditions(
    pluginsDir: string,
    record: IPluginTrashRecord,
  ): Promise<void> {
    if (
      toComparable(pluginsDir, this.platform) !==
      toComparable(record.pluginsDir, this.platform)
    ) {
      throw new AppException(
        409,
        'Plugins directory changed since this backup was created',
        'INPUT_CHANGED',
        { reason: 'INPUT_CHANGED' },
      );
    }

    const payloadDir = this.trashStore.getPayloadDir(record.opId);
    const payloadFp = await computeDirectoryFingerprint(
      payloadDir,
      this.platform,
      this.trashStore.getMaxBytes(),
    );
    if (!payloadFp || payloadFp.hash !== record.trashDirHash) {
      throw new AppException(
        409,
        'Backup payload changed or is missing in local trash',
        'INPUT_CHANGED',
        { reason: 'INPUT_CHANGED' },
      );
    }

    if (record.reason === 'wallpaper-media') {
      if (!record.postWallpaperFile || !record.postDirHash) {
        throw new AppException(
          409,
          'Wallpaper backup metadata is incomplete',
          'INPUT_CHANGED',
          { reason: 'INPUT_CHANGED' },
        );
      }
      let assetsDir: string;
      try {
        assetsDir = await resolveSafeWallpaperAssetsDir(
          pluginsDir,
          this.platform,
          false,
        );
      } catch {
        throw new AppException(
          409,
          'Wallpaper assets directory changed externally',
          'INPUT_CHANGED',
          { reason: 'INPUT_CHANGED' },
        );
      }
      const currentSha = await computeFileSha256(
        join(assetsDir, record.postWallpaperFile),
      );
      if (currentSha !== record.postDirHash) {
        throw new AppException(
          409,
          'Wallpaper media file changed externally; rollback refused',
          'INPUT_CHANGED',
          { reason: 'INPUT_CHANGED' },
        );
      }
      return;
    }

    const targetDir = resolveContainedPluginPath(
      pluginsDir,
      record.folderName,
      this.platform,
    );
    const currentFp = await computeDirectoryFingerprint(
      targetDir,
      this.platform,
      this.trashStore.getMaxBytes(),
    );
    const currentHash = currentFp?.hash ?? null;
    if (currentHash !== record.postDirHash) {
      throw new AppException(
        409,
        'Plugin directory changed externally; rollback refused',
        'INPUT_CHANGED',
        { reason: 'INPUT_CHANGED' },
      );
    }
  }

  private currentEndpoints(): IExternalEndpoints {
    return this.runtimeConfig?.getExternalEndpoints() ?? EXTERNAL_ENDPOINTS;
  }

  private getPreviewCacheRoot(): string {
    return this.appPaths?.cacheDir
      ? join(this.appPaths.cacheDir, 'plugin-previews')
      : join(tmpdir(), 'pkgsteward-plugin-previews');
  }

  private assertNoActiveReaders(): void {
    if (this.gate.hasActiveReaders()) {
      throw new ConflictException(
        'Cannot modify plugins while a scan, disk measurement, file preview, or project analysis is running',
      );
    }
  }

  private assertCanModifyPlugins(pluginsSettings: IPluginsSettings): void {
    if (!pluginsSettings.enabled || !pluginsSettings.allowLocalPlugins) {
      throw new ValidationException(
        'Plugins and local plugin packages must be enabled before installing',
      );
    }
  }

  private async resolveGuardedHarnessDir(
    pluginsSettings: IPluginsSettings,
  ): Promise<string | null> {
    if (typeof this.registry.resolveSafeHarnessDir === 'function') {
      const safe = await this.registry.resolveSafeHarnessDir(pluginsSettings);
      if (safe.deniedError) {
        this.logger.warn(
          `Blocked custom plugins harness directory: ${safe.deniedError}`,
        );
        return null;
      }
      return safe.harnessDir;
    }
    return typeof this.registry.resolveHarnessDir === 'function'
      ? this.registry.resolveHarnessDir(pluginsSettings)
      : null;
  }

  async resolveSafePluginsRoot(
    pluginsSettings: IPluginsSettings,
  ): Promise<string> {
    const pluginsDir = this.registry.resolvePluginsDir(pluginsSettings);
    if (
      pluginsSettings.directory !== null &&
      (await this.pathGuard.findDenyReason(pluginsDir)) !== null
    ) {
      throw new ValidationException(
        'Plugins directory points inside a protected location',
      );
    }
    await mkdir(pluginsDir, { recursive: true });
    const dirStat = await lstat(pluginsDir);
    if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
      throw new ValidationException(
        'Plugins directory must be a non-symlink directory',
      );
    }
    const real = await realpath(pluginsDir);
    if (
      pluginsSettings.directory !== null &&
      (await this.pathGuard.findDenyReason(real)) !== null
    ) {
      throw new ValidationException(
        'Plugins directory resolves inside a protected location',
      );
    }
    return real;
  }

  private async findFolderRealByPluginId(
    pluginsReal: string,
    manifestPath: string,
    pluginId: string,
  ): Promise<string> {
    const parentCandidate = join(manifestPath, '..');
    const folderReal = await realpath(parentCandidate);
    const folderComparable = toComparable(folderReal, this.platform);
    const pluginsComparable = toComparable(pluginsReal, this.platform);
    if (
      folderComparable === pluginsComparable ||
      !isSameOrInside(folderComparable, pluginsComparable, this.platform)
    ) {
      throw new ValidationException(
        `Plugin folder for "${pluginId}" is outside plugins root`,
      );
    }
    return folderReal;
  }

  private async stagePackagePreview(
    pluginsSettings: IPluginsSettings,
    fileName: string,
    buffer: Buffer,
    sourceKind: 'file' | 'url',
    sourceLabel: string,
    sourceUrl: string | null,
  ): Promise<IPluginInstallPreviewResponse> {
    const catalog = await this.registry.discover(pluginsSettings);
    const discoveredIds = new Set(catalog.discovered.map((item) => item.id));
    const parsed = extractAndValidatePluginPackage(
      fileName,
      buffer,
      sourceKind,
      sourceLabel,
      discoveredIds,
    );

    return this.storeStagedPreview({
      ...parsed,
      sourceKind,
      sourceLabel,
      sourceUrl,
    });
  }

  private async storeStagedPreview(options: {
    files: IExtractedArchiveFile[];
    totalBytes: number;
    chosenFormat: PluginManifestFormat;
    manifest: IPluginManifest;
    willOverwrite: boolean;
    risk: IPluginRisk;
    sourceKind: PluginInstallSourceKind;
    sourceLabel: string;
    sourceUrl: string | null;
    preinstalled?: boolean;
  }): Promise<IPluginInstallPreviewResponse> {
    await this.prunePreviews();
    const previewId = randomUUID();
    const expiresAtMs = Date.now() + PREVIEW_TTL_MS;
    const stagedDir = join(this.getPreviewCacheRoot(), previewId);
    const fileRelativePaths = options.files.map((file) => file.relativePath);

    await writeStagedPreviewFiles(
      stagedDir,
      options.files,
      this.platform,
      this.appPaths?.dataDir,
    );

    this.previews.set(previewId, {
      kind: 'install',
      previewId,
      sourceKind: options.sourceKind,
      sourceLabel: options.sourceLabel,
      sourceUrl: options.sourceUrl,
      preinstalled: options.preinstalled,
      manifest: options.manifest,
      format: options.chosenFormat,
      stagedDir,
      fileRelativePaths,
      totalBytes: options.totalBytes,
      willOverwrite: options.willOverwrite,
      risk: options.risk,
      expiresAtMs,
    });

    const entry = options.manifest.entry ?? { kind: 'none', file: null };
    return {
      previewId,
      action: 'install',
      expiresAt: new Date(expiresAtMs).toISOString(),
      sourceKind: options.sourceKind,
      sourceLabel: options.sourceLabel,
      pluginId: options.manifest.id,
      pluginName: options.manifest.name,
      version: options.manifest.version,
      format: options.chosenFormat,
      entryKind: entry.kind,
      fileCount: fileRelativePaths.length,
      totalBytes: options.totalBytes,
      willOverwrite: options.willOverwrite,
      risk: options.risk,
    };
  }

  private assertHighRiskAck(risk: IPluginRisk, acks?: string[]): void {
    const required = [
      ...new Set(
        risk.reasons.filter((r) => r.level === 'high').map((r) => r.code),
      ),
    ];
    const ackSet = new Set(acks ?? []);
    const missing = required.filter((code) => !ackSet.has(code));
    if (missing.length > 0) {
      throw new ValidationException(
        `High-risk plugin changes must be acknowledged: ${missing.join(', ')}`,
      );
    }
  }

  private async removeStagedPreviewDir(
    item: IStoredPluginPreview | undefined,
  ): Promise<void> {
    if (item?.kind === 'install') {
      await rm(item.stagedDir, { recursive: true, force: true }).catch(
        () => undefined,
      );
    }
  }

  private async prunePreviews(): Promise<void> {
    const now = Date.now();
    const dirsToRemove: Promise<void>[] = [];
    for (const [id, item] of this.previews) {
      if (item.expiresAtMs <= now) {
        this.previews.delete(id);
        dirsToRemove.push(this.removeStagedPreviewDir(item));
      }
    }
    while (this.previews.size >= MAX_STORED_PREVIEWS) {
      const oldest = this.previews.keys().next().value;
      if (oldest === undefined) break;
      const item = this.previews.get(oldest);
      this.previews.delete(oldest);
      dirsToRemove.push(this.removeStagedPreviewDir(item));
    }
    if (dirsToRemove.length > 0) {
      await Promise.all(dirsToRemove);
    }
  }

  private async getValidPreview<K extends 'install' | 'uninstall' | 'rollback'>(
    previewId: string,
    expectedKind: K,
  ): Promise<Extract<IStoredPluginPreview, { kind: K }>> {
    const item = this.previews.get(previewId);
    if (!item || item.kind !== expectedKind) {
      throw new NotFoundException('Plugin action preview', previewId);
    }
    if (item.expiresAtMs <= Date.now()) {
      this.previews.delete(previewId);
      await this.removeStagedPreviewDir(item);
      throw new ValidationException(
        'Plugin preview expired; generate a new preview',
      );
    }
    return item as Extract<IStoredPluginPreview, { kind: K }>;
  }
}
