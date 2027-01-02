import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { basename } from 'node:path';
import type { Readable } from 'node:stream';
import {
  ConflictException,
  ValidationException,
} from '@/common/exceptions/app.exception';
import type {
  IPluginEntrySetting,
  PrimitiveConfigValue,
} from '@/config/settings/settings-schema';
import { AuditLogService } from '@/core/audit-log/audit-log.service';
import { MutationGateService } from '@/core/mutation-gate/mutation-gate.service';
import type {
  IActivePluginCleanupTarget,
  IActivePluginContributions,
  IActivePluginContributionsProvider,
  IActivePluginProjectDetector,
  IBundledCatalogPlugin,
  IPluginManifest,
  IPluginsCatalog,
} from '@/core/plugins/plugin-catalog.types';
import { syncPreinstalledCatalogPlugins } from '@/plugins/catalog/plugin-harness-catalog';
import type {
  IPluginInstallPreviewResponse,
  IPluginRollbackPreviewResponse,
  IPluginSandboxDocumentResponse,
  IPluginTrashItem,
  IPluginUninstallPreviewResponse,
} from '@/plugins/interfaces/plugins.types';
import { PluginInstallerService } from '@/plugins/services/plugin-installer.service';
import {
  createDefaultPluginRegistryFs,
  PLUGIN_REGISTRY_FS,
  PluginRegistryService,
  type IPluginRegistryFs,
} from '@/plugins/services/plugin-registry.service';
import {
  DEFAULT_WALLPAPER_PLUGIN_ID,
  ensurePreinstalledWallpaperPlugin,
} from '@/plugins/catalog/preinstalled-wallpaper';
import {
  PLUGIN_SETTINGS_STORE,
  type IPluginSettingsStore,
  type ISettingsSnapshot,
} from '@/settings';

function extractSchemaDefaults(
  manifest: IPluginManifest,
): Record<string, PrimitiveConfigValue> {
  const defaults: Record<string, PrimitiveConfigValue> = {};
  for (const field of manifest.settingsSchema) {
    if (field.defaultValue !== undefined) {
      defaults[field.key] = field.defaultValue;
    }
  }
  return defaults;
}

@Injectable()
export class PluginsService implements IActivePluginContributionsProvider {
  private readonly logger = new Logger(PluginsService.name);

  constructor(
    @Inject(PLUGIN_SETTINGS_STORE)
    private readonly settingsStore: IPluginSettingsStore,
    private readonly pluginRegistry: PluginRegistryService,
    private readonly pluginInstaller: PluginInstallerService,
    private readonly gate: MutationGateService,
    private readonly auditLog: AuditLogService,
    @Optional()
    @Inject(PLUGIN_REGISTRY_FS)
    private readonly fsAdapter: IPluginRegistryFs = createDefaultPluginRegistryFs(),
  ) {}

  async initializePreinstalledPlugins(): Promise<void> {
    const pluginsSettings = await this.settingsStore.getPluginsSettings();
    await this.pluginInstaller.ensurePreinstalled(pluginsSettings);
  }

  async getPluginsCatalog(): Promise<IPluginsCatalog> {
    const pluginsSettings = await this.settingsStore.getPluginsSettings();
    return this.pluginRegistry.discover(pluginsSettings);
  }

  async getBundledCatalog(): Promise<IBundledCatalogPlugin[]> {
    const catalog = await this.getPluginsCatalog();
    return catalog.bundledCatalog ?? [];
  }

  async getActiveContributions(): Promise<IActivePluginContributions> {
    const pluginsSettings = await this.settingsStore.getPluginsSettings();
    if (!pluginsSettings.enabled || !pluginsSettings.allowLocalPlugins) {
      return { projectDetectors: [], cleanupTargets: [] };
    }

    const catalog = await this.pluginRegistry.discover(pluginsSettings);
    const projectDetectors: IActivePluginProjectDetector[] = [];
    const cleanupTargets: IActivePluginCleanupTarget[] = [];

    for (const plugin of catalog.discovered) {
      if (!plugin.enabled || !plugin.contributes) continue;
      const perms = new Set(plugin.permissions ?? []);

      if (
        plugin.capabilities.includes('project-analyzer') &&
        perms.has('filesystem-read') &&
        plugin.contributes.projectDetectors
      ) {
        for (const detector of plugin.contributes.projectDetectors) {
          projectDetectors.push({
            ...detector,
            pluginId: plugin.id,
            pluginName: plugin.name,
          });
        }
      }

      if (
        plugin.capabilities.includes('cleanup-rule') &&
        perms.has('cleanup-targets') &&
        plugin.contributes.cleanupTargets
      ) {
        for (const target of plugin.contributes.cleanupTargets) {
          cleanupTargets.push({
            ...target,
            pluginId: plugin.id,
            pluginName: plugin.name,
          });
        }
      }
    }

    return { projectDetectors, cleanupTargets };
  }

  async previewPluginInstallFromUrl(
    url: string,
  ): Promise<IPluginInstallPreviewResponse> {
    const pluginsSettings = await this.settingsStore.getPluginsSettings();
    return this.pluginInstaller.previewInstallFromUrl(pluginsSettings, url);
  }

  async previewPluginInstallFromFile(
    fileName: string,
    buffer: Buffer,
  ): Promise<IPluginInstallPreviewResponse> {
    const pluginsSettings = await this.settingsStore.getPluginsSettings();
    return this.pluginInstaller.previewInstallFromFile(
      pluginsSettings,
      fileName,
      buffer,
    );
  }

  async previewPluginInstallFromCatalog(
    catalogId: string,
  ): Promise<IPluginInstallPreviewResponse> {
    const pluginsSettings = await this.settingsStore.getPluginsSettings();
    return this.pluginInstaller.previewInstallFromCatalog(
      pluginsSettings,
      catalogId,
    );
  }

  async previewPluginInstallFromLocalDir(
    localPath: string,
  ): Promise<IPluginInstallPreviewResponse> {
    const pluginsSettings = await this.settingsStore.getPluginsSettings();
    return this.pluginInstaller.previewInstallFromLocalDir(
      pluginsSettings,
      localPath,
    );
  }

  async executePluginInstall(input: {
    previewId: string;
    confirm: boolean;
    acknowledgedRisks?: string[];
  }): Promise<ISettingsSnapshot> {
    const pluginsSettings = await this.settingsStore.getPluginsSettings();
    const discoveredBefore = await this.pluginRegistry
      .discover(pluginsSettings)
      .catch(() => null);
    await this.pluginInstaller.executeInstall(
      pluginsSettings,
      input,
      async (manifest, wasPreinstalled) => {
        const previousMeta = discoveredBefore?.discovered.find(
          (item) => item.id === manifest.id,
        );
        let previousEntry: IPluginEntrySetting | null = null;
        let previousRemovedPreinstalled: string[] = [];
        await this.settingsStore.updatePluginsOverrides((currentPlugins) => {
          const existingEntries = currentPlugins.entries ?? {};
          const existingEntry = existingEntries[manifest.id];
          previousEntry = existingEntry ? structuredClone(existingEntry) : null;
          previousRemovedPreinstalled = [
            ...(currentPlugins.removedPreinstalled ?? []),
          ];
          const defaultsFromSchema = extractSchemaDefaults(manifest);
          const mergedConfig: Record<string, PrimitiveConfigValue> = {
            ...defaultsFromSchema,
            ...(existingEntry?.config ?? {}),
          };
          const nextRemoved = (currentPlugins.removedPreinstalled ?? []).filter(
            (id) => id !== manifest.id,
          );
          return {
            ...currentPlugins,
            removedPreinstalled: nextRemoved,
            entries: {
              ...structuredClone(existingEntries),
              [manifest.id]: {
                enabled: true,
                version: manifest.version,
                source:
                  existingEntry?.source ??
                  (wasPreinstalled ||
                  manifest.id === DEFAULT_WALLPAPER_PLUGIN_ID
                    ? 'builtin'
                    : 'local'),
                config: mergedConfig,
              },
            },
          };
        });
        return {
          previousEntry,
          previousRemovedPreinstalled,
          previousName: previousMeta?.name,
          previousVersion: previousMeta?.version,
        };
      },
    );
    return this.settingsStore.getSnapshot();
  }

  async previewPluginUninstall(
    pluginId: string,
  ): Promise<IPluginUninstallPreviewResponse> {
    const pluginsSettings = await this.settingsStore.getPluginsSettings();
    return this.pluginInstaller.previewUninstall(pluginsSettings, pluginId);
  }

  async executePluginUninstall(input: {
    previewId: string;
    confirm: boolean;
  }): Promise<ISettingsSnapshot> {
    const pluginsSettings = await this.settingsStore.getPluginsSettings();
    const discoveredBefore = await this.pluginRegistry
      .discover(pluginsSettings)
      .catch(() => null);
    await this.pluginInstaller.executeUninstall(
      pluginsSettings,
      input,
      async (pluginId, wasPreinstalled) => {
        const previousMeta = discoveredBefore?.discovered.find(
          (item) => item.id === pluginId,
        );
        let previousEntry: IPluginEntrySetting | null = null;
        let previousRemovedPreinstalled: string[] = [];
        await this.settingsStore.updatePluginsOverrides((currentPlugins) => {
          const nextEntries = currentPlugins.entries
            ? structuredClone(currentPlugins.entries)
            : {};
          previousEntry = nextEntries[pluginId]
            ? structuredClone(nextEntries[pluginId])
            : null;
          previousRemovedPreinstalled = [
            ...(currentPlugins.removedPreinstalled ?? []),
          ];
          delete nextEntries[pluginId];

          const existingRemoved = new Set(
            currentPlugins.removedPreinstalled ?? [],
          );
          if (wasPreinstalled) {
            existingRemoved.add(pluginId);
          }

          return {
            ...currentPlugins,
            removedPreinstalled: [...existingRemoved],
            entries: nextEntries,
          };
        });
        return {
          previousEntry,
          previousRemovedPreinstalled,
          previousName: previousMeta?.name,
          previousVersion: previousMeta?.version,
        };
      },
    );
    return this.settingsStore.getSnapshot();
  }

  async listPluginTrash(): Promise<IPluginTrashItem[]> {
    return this.pluginInstaller.listTrash();
  }

  async previewPluginRollback(
    opId: string,
  ): Promise<IPluginRollbackPreviewResponse> {
    const pluginsSettings = await this.settingsStore.getPluginsSettings();
    return this.pluginInstaller.previewRollback(pluginsSettings, opId);
  }

  async executePluginRollback(input: {
    previewId: string;
    confirm: boolean;
  }): Promise<ISettingsSnapshot> {
    const pluginsSettings = await this.settingsStore.getPluginsSettings();
    await this.pluginInstaller.executeRollback(
      pluginsSettings,
      input,
      async (record) => {
        await this.settingsStore.updatePluginsOverrides((currentPlugins) => {
          const nextEntries = currentPlugins.entries
            ? structuredClone(currentPlugins.entries)
            : {};
          if (record.previousEntry) {
            nextEntries[record.pluginId] = structuredClone(
              record.previousEntry,
            );
          } else {
            delete nextEntries[record.pluginId];
          }
          const removedSet = new Set(currentPlugins.removedPreinstalled ?? []);
          if (record.previousRemovedPreinstalled.includes(record.pluginId)) {
            removedSet.add(record.pluginId);
          } else {
            removedSet.delete(record.pluginId);
          }
          return {
            ...currentPlugins,
            removedPreinstalled: [...removedSet],
            entries: nextEntries,
          };
        });
      },
    );
    return this.settingsStore.getSnapshot();
  }

  async restoreDefaultPlugins(): Promise<ISettingsSnapshot> {
    const operationId = randomUUID();
    const initialSettings = await this.settingsStore.getPluginsSettings();
    const loadedHarness =
      await this.pluginRegistry.readBundledCatalog(initialSettings);
    const defaultIds = loadedHarness.packages
      .filter((pkg) => pkg.defaultPreinstalled)
      .map((pkg) => pkg.id);
    if (!defaultIds.includes(DEFAULT_WALLPAPER_PLUGIN_ID)) {
      defaultIds.push(DEFAULT_WALLPAPER_PLUGIN_ID);
    }

    await this.withMutationGate(() =>
      this.runAuditedMutation(
        {
          operation: 'plugins.restore-defaults',
          operationId,
          targets: defaultIds,
          method: 'restore-defaults',
          risk: { level: 'low', codes: [] },
        },
        async () => {
          const defaultSet = new Set(defaultIds);
          const targetPlugins = await this.settingsStore.updatePluginsOverrides(
            (currentPlugins) => {
              const nextEntries = currentPlugins.entries
                ? structuredClone(currentPlugins.entries)
                : {};
              for (const id of defaultIds) {
                const existingDefault = nextEntries[id];
                const catalogPkg = loadedHarness.packages.find(
                  (pkg) => pkg.id === id,
                );
                nextEntries[id] = {
                  enabled: true,
                  ...(catalogPkg
                    ? { version: catalogPkg.manifest.version }
                    : {}),
                  source: existingDefault?.source ?? 'builtin',
                  config: {
                    ...(catalogPkg
                      ? extractSchemaDefaults(catalogPkg.manifest)
                      : {}),
                    ...(existingDefault?.config ?? {}),
                  },
                };
              }
              const nextRemoved = (
                currentPlugins.removedPreinstalled ?? []
              ).filter((id) => !defaultSet.has(id));
              return {
                ...currentPlugins,
                removedPreinstalled: nextRemoved,
                entries: nextEntries,
              };
            },
          );

          const safeHarness =
            await this.pluginRegistry.resolveSafeHarnessDir(targetPlugins);
          if (safeHarness.deniedError !== null) {
            throw new ValidationException(safeHarness.deniedError);
          }
          const pluginsDir =
            await this.pluginInstaller.resolveSafePluginsRoot(targetPlugins);
          const syncResult = await syncPreinstalledCatalogPlugins({
            harnessDir: safeHarness.harnessDir,
            pluginsDir,
            removedPreinstalled: targetPlugins.removedPreinstalled,
          });
          if (!syncResult.catalogLoaded) {
            await ensurePreinstalledWallpaperPlugin(
              pluginsDir,
              targetPlugins.removedPreinstalled,
              null,
            );
          }
        },
      ),
    );
    return this.settingsStore.getSnapshot();
  }

  async uploadWallpaperMedia(
    fileName: string,
    buffer: Buffer,
  ): Promise<ISettingsSnapshot> {
    const operationId = randomUUID();
    const targetName = basename(fileName.trim() || 'custom-wallpaper');
    await this.withMutationGate(() =>
      this.runAuditedMutation(
        {
          operation: 'plugins.wallpaper-media',
          operationId,
          targets: [DEFAULT_WALLPAPER_PLUGIN_ID, targetName],
          method: 'upload',
          risk: { level: 'low', codes: [] },
        },
        async () => {
          const pluginsSettings = await this.settingsStore.getPluginsSettings();
          const saved = await this.pluginInstaller.saveWallpaperMediaWithBackup(
            pluginsSettings,
            fileName,
            buffer,
          );

          let previousEntry: IPluginEntrySetting | null = null;
          let previousRemovedPreinstalled: string[] = [];
          await this.settingsStore.updatePluginsOverrides((currentPlugins) => {
            const nextEntries = currentPlugins.entries
              ? structuredClone(currentPlugins.entries)
              : {};
            const existingEntry = nextEntries[DEFAULT_WALLPAPER_PLUGIN_ID];
            previousEntry = existingEntry
              ? structuredClone(existingEntry)
              : null;
            previousRemovedPreinstalled = [
              ...(currentPlugins.removedPreinstalled ?? []),
            ];
            nextEntries[DEFAULT_WALLPAPER_PLUGIN_ID] = {
              enabled: true,
              source: 'builtin',
              config: {
                ...(existingEntry?.config ?? {}),
                mode: saved.mediaType,
                mediaSource: 'local',
                mediaAsset: saved.assetPath,
              },
            };
            const nextRemoved = (
              currentPlugins.removedPreinstalled ?? []
            ).filter((id) => id !== DEFAULT_WALLPAPER_PLUGIN_ID);
            return {
              ...currentPlugins,
              removedPreinstalled: nextRemoved,
              entries: nextEntries,
            };
          });

          await this.pluginInstaller.archiveWallpaperMediaChange({
            pluginsDir: saved.pluginsDir,
            previousFiles: saved.replacedFiles,
            postWallpaperFile: saved.fileName,
            postDirHash: saved.contentSha256,
            previousEntry,
            previousRemovedPreinstalled,
          });
        },
      ),
    );

    return this.settingsStore.getSnapshot();
  }

  async getPluginAsset(
    pluginId: string,
    relativePath: string,
  ): Promise<{ stream: Readable; contentType: string }> {
    const pluginsSettings = await this.settingsStore.getPluginsSettings();
    if (!pluginsSettings.enabled) {
      throw new ValidationException('Plugin subsystem is disabled');
    }
    const resolved = await this.pluginRegistry.resolveSafeAssetPath(
      pluginsSettings,
      pluginId,
      relativePath,
    );
    return {
      stream: this.fsAdapter.createReadStream(resolved.absolutePath),
      contentType: resolved.contentType,
    };
  }

  async getPluginSandboxDocument(
    pluginId: string,
  ): Promise<IPluginSandboxDocumentResponse> {
    const pluginsSettings = await this.settingsStore.getPluginsSettings();
    if (!pluginsSettings.enabled) {
      throw new ValidationException('Plugin subsystem is disabled');
    }
    return this.pluginRegistry.buildSandboxedHtmlDocument(
      pluginsSettings,
      pluginId,
    );
  }

  private async withMutationGate<T>(task: () => Promise<T>): Promise<T> {
    const token = this.gate.tryEnter();
    if (!token) {
      throw new ConflictException(
        'A file operation or command run is already in progress',
      );
    }
    try {
      if (this.gate.hasActiveReaders()) {
        throw new ConflictException(
          'Cannot modify plugins while a scan, disk measurement, file preview, or project analysis is running',
        );
      }
      return await task();
    } finally {
      this.gate.leave(token);
    }
  }

  private async runAuditedMutation<T>(
    meta: {
      operation: string;
      operationId: string;
      targets: string[];
      method: string;
      risk: { level: 'low' | 'medium' | 'high'; codes: string[] };
    },
    task: () => Promise<T>,
  ): Promise<T> {
    await this.auditLog.append({
      operation: meta.operation,
      operationId: meta.operationId,
      phase: 'intent',
      targets: meta.targets,
      method: meta.method,
      risk: meta.risk,
      result: 'pending',
      errorCode: null,
    });
    try {
      const value = await task();
      await this.auditLog.append({
        operation: meta.operation,
        operationId: meta.operationId,
        phase: 'result',
        targets: meta.targets,
        method: meta.method,
        risk: meta.risk,
        result: 'completed',
        errorCode: null,
      });
      return value;
    } catch (error) {
      try {
        await this.auditLog.append({
          operation: meta.operation,
          operationId: meta.operationId,
          phase: 'result',
          targets: meta.targets,
          method: meta.method,
          risk: meta.risk,
          result: 'failed',
          errorCode:
            error instanceof Error ? error.name : 'INTERNAL_SERVER_ERROR',
        });
      } catch (auditErr) {
        this.logger.warn('Failed to append failure audit record', auditErr);
      }
      throw error;
    }
  }
}
