import { PKGSTEWARD_DEFAULTS } from '@/config/pkgsteward-defaults';
import {
  PLUGIN_ID_REGEX,
  type IPluginsSettings,
} from '@/config/settings/settings-schema';

export const PLUGIN_API_VERSION = PKGSTEWARD_DEFAULTS.pluginsHarness
  .pluginApiVersion as 1;
export const MAX_PLUGIN_MANIFEST_BYTES =
  PKGSTEWARD_DEFAULTS.pluginsHarness.maxManifestBytes;
export const MAX_DISCOVERED_PLUGINS =
  PKGSTEWARD_DEFAULTS.settingsLimits.maxPluginEntries;
export { PLUGIN_ID_REGEX };

export const PLUGIN_MANIFEST_FILENAMES = [
  'manifest.json',
  'package.json',
  'project.json',
  'pkgsteward.plugin.json',
] as const;

export type PluginManifestFormat = (typeof PLUGIN_MANIFEST_FILENAMES)[number];

export const PLUGIN_CATEGORIES = [
  'appearance',
  'ecosystem',
  'analyzer',
  'cleanup',
  'runner',
  'integration',
  'utility',
] as const;

export type PluginCategory = (typeof PLUGIN_CATEGORIES)[number];

export const PLUGIN_CAPABILITIES = [
  'theme-preset',
  'live-wallpaper',
  'project-analyzer',
  'cleanup-rule',
  'package-ecosystem',
  'runtime-inspector',
  'command-runner',
  'dashboard-widget',
  'desktop-bridge',
] as const;

export type PluginCapability = (typeof PLUGIN_CAPABILITIES)[number];

export const PLUGIN_PERMISSIONS = [
  'ui-sandbox',
  'theme-tokens',
  'filesystem-read',
  'cleanup-targets',
  'network-registry',
  'process-spawn',
] as const;

export type PluginPermission = (typeof PLUGIN_PERMISSIONS)[number];

export const PLUGIN_FIELD_FORMATS = [
  'text',
  'https-url',
  'hex-color',
  'path',
] as const;

export type PluginFieldFormat = (typeof PLUGIN_FIELD_FORMATS)[number];

export const PLUGIN_DASHBOARD_WIDGET_METRICS = [
  'scanned_projects',
  'detected_ecosystem_projects',
  'plugin_cleanup_rules',
  'orphan_node_modules',
  'active_plugins',
] as const;

export type PluginDashboardWidgetMetric =
  (typeof PLUGIN_DASHBOARD_WIDGET_METRICS)[number];

export const PLUGIN_DASHBOARD_WIDGET_ROUTES = [
  '/',
  '/cleanup',
  '/disk-usage',
  '/files',
  '/global-packages',
  '/node-runtime',
  '/settings',
] as const;

export type PluginDashboardWidgetRoute =
  (typeof PLUGIN_DASHBOARD_WIDGET_ROUTES)[number];

export type PluginEntryKind =
  | 'none'
  | 'builtin-wallpaper'
  | 'web-sandbox'
  | 'media-image'
  | 'media-video'
  | 'css-theme'
  | 'declarative'
  | 'isolated-worker';

export interface IPluginEntryPoint {
  kind: PluginEntryKind;
  file: string | null;
}

export interface IPluginOrigin {
  kind: 'preinstalled' | 'catalog' | 'file' | 'url' | 'local';
  sourceUrl: string | null;
  installedAt: string | null;
}

export interface IPluginFieldOption {
  value: string | number | boolean;
  label: string;
}

export interface IPluginSettingFieldSchema {
  key: string;
  label: string;
  type: 'string' | 'number' | 'boolean';
  defaultValue: string | number | boolean | null;
  unit?: string;
  description?: string;
  min?: number;
  max?: number;
  integer?: boolean;
  options?: IPluginFieldOption[];
  format?: PluginFieldFormat;
}

export interface IPluginProjectDetectorContribution {
  ecosystem: string;
  label: string;
  manifestFiles: string[];
  lockfiles?: string[];
  envDirs?: string[];
}

export interface IPluginCleanupTargetContribution {
  id: string;
  label: string;
  folderNames: string[];
  category: 'dependency_store' | 'cache' | 'build_output';
  ecosystems?: string[];
  requiresSignal?: boolean;
}

export interface IPluginRegistryContribution {
  id: string;
  label: string;
  ecosystem: string;
  defaultUrl: string;
  settingKey?: string;
}

export interface IPluginDashboardWidgetContribution {
  id: string;
  title: string;
  description?: string;
  metric: PluginDashboardWidgetMetric;
  ecosystem?: string;
  href?: PluginDashboardWidgetRoute;
  ctaLabel?: string;
}

export interface IPluginContributes {
  projectDetectors?: IPluginProjectDetectorContribution[];
  cleanupTargets?: IPluginCleanupTargetContribution[];
  registries?: IPluginRegistryContribution[];
  dashboardWidgets?: IPluginDashboardWidgetContribution[];
}

export interface IActivePluginProjectDetector extends IPluginProjectDetectorContribution {
  pluginId: string;
  pluginName: string;
}

export interface IActivePluginCleanupTarget extends IPluginCleanupTargetContribution {
  pluginId: string;
  pluginName: string;
}

export interface IActivePluginContributions {
  projectDetectors: IActivePluginProjectDetector[];
  cleanupTargets: IActivePluginCleanupTarget[];
}

export interface IActivePluginContributionsProvider {
  getActiveContributions(): Promise<IActivePluginContributions>;
}

export interface IPluginManifest {
  id: string;
  name: string;
  version: string;
  apiVersion: typeof PLUGIN_API_VERSION;
  format?: PluginManifestFormat;
  entry?: IPluginEntryPoint;
  description?: string;
  author?: string;
  homepage?: string;
  category?: PluginCategory;
  ecosystems?: string[];
  tags?: string[];
  capabilities: PluginCapability[];
  permissions?: PluginPermission[];
  contributes?: IPluginContributes;
  minAppVersion?: string;
  settingsSchema: IPluginSettingFieldSchema[];
}

export interface IDiscoveredPlugin {
  id: string;
  name: string;
  version: string;
  apiVersion: typeof PLUGIN_API_VERSION;
  format: PluginManifestFormat;
  entry: IPluginEntryPoint;
  description: string | null;
  author: string | null;
  homepage: string | null;
  category?: PluginCategory;
  ecosystems?: string[];
  tags?: string[];
  capabilities: PluginCapability[];
  permissions?: PluginPermission[];
  contributes?: IPluginContributes;
  minAppVersion: string | null;
  manifestPath: string;
  source: 'local';
  preinstalled: boolean;
  removable: boolean;
  origin: IPluginOrigin;
  enabled: boolean;
  config: Record<string, string | number | boolean | null>;
  settingsSchema: IPluginSettingFieldSchema[];
}

export interface IBundledCatalogPlugin {
  id: string;
  name: string;
  version: string;
  description: string | null;
  author: string | null;
  category: PluginCategory;
  ecosystems: string[];
  tags: string[];
  capabilities: PluginCapability[];
  permissions: PluginPermission[];
  entryKind: PluginEntryKind;
  defaultPreinstalled: boolean;
  featured: boolean;
  installed: boolean;
  installedVersion: string | null;
  updateAvailable: boolean;
  removedByUser: boolean;
}

export interface IInvalidPluginManifest {
  directoryName: string;
  manifestPath: string;
  error: string;
}

export interface IPluginExtensionPoint {
  capability: PluginCapability;
  apiVersion: typeof PLUGIN_API_VERSION;
  status: 'active' | 'planned' | 'schema-ready';
}

export interface IPluginsCatalog {
  apiVersion: typeof PLUGIN_API_VERSION;
  runtimeMode: 'sandboxed-web';
  pluginsEnabled: boolean;
  allowLocalPlugins: boolean;
  preinstalledAvailable: boolean;
  pluginsDir: string;
  harnessDir?: string | null;
  extensionPoints: IPluginExtensionPoint[];
  discovered: IDiscoveredPlugin[];
  invalid: IInvalidPluginManifest[];
  bundledCatalog?: IBundledCatalogPlugin[];
}

export interface IPluginCatalogProvider {
  discover(settings: IPluginsSettings): Promise<IPluginsCatalog>;
}

export function createEmptyPluginsCatalog(
  settings: IPluginsSettings,
  defaultPluginsDir: string,
): IPluginsCatalog {
  return {
    apiVersion: PLUGIN_API_VERSION,
    runtimeMode: 'sandboxed-web',
    pluginsEnabled: settings.enabled,
    allowLocalPlugins: settings.allowLocalPlugins,
    preinstalledAvailable: false,
    pluginsDir: settings.directory ?? defaultPluginsDir,
    extensionPoints: [],
    discovered: [],
    invalid: [],
  };
}
