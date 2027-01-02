import { Injectable } from '@nestjs/common';
import type { IPluginsSettings } from '@/config/settings/settings-schema';
import {
  createEmptyPluginsCatalog,
  type IActivePluginContributions,
  type IActivePluginContributionsProvider,
  type IPluginCatalogProvider,
  type IPluginsCatalog,
} from '@/core/plugins/plugin-catalog.types';

/**
 * In-process registry bridging Settings snapshots and feature consumers
 * to an optional PluginsModule provider without circular module dependencies.
 */
@Injectable()
export class PluginCatalogRegistry {
  private provider: IPluginCatalogProvider | null = null;
  private contributionsProvider: IActivePluginContributionsProvider | null =
    null;

  register(provider: IPluginCatalogProvider): void {
    this.provider = provider;
  }

  unregister(provider: IPluginCatalogProvider): void {
    if (this.provider === provider) {
      this.provider = null;
    }
  }

  registerActiveContributionsProvider(
    provider: IActivePluginContributionsProvider,
  ): void {
    this.contributionsProvider = provider;
  }

  unregisterActiveContributionsProvider(
    provider: IActivePluginContributionsProvider,
  ): void {
    if (this.contributionsProvider === provider) {
      this.contributionsProvider = null;
    }
  }

  hasProvider(): boolean {
    return this.provider !== null;
  }

  async discover(
    settings: IPluginsSettings,
    defaultPluginsDir: string,
  ): Promise<IPluginsCatalog> {
    if (!this.provider) {
      return createEmptyPluginsCatalog(settings, defaultPluginsDir);
    }
    return this.provider.discover(settings);
  }

  async getActiveContributions(): Promise<IActivePluginContributions> {
    if (!this.contributionsProvider) {
      return { projectDetectors: [], cleanupTargets: [] };
    }
    return this.contributionsProvider.getActiveContributions();
  }
}
