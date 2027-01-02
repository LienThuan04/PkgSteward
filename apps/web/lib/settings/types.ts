import type { PlatformCapabilities } from "../ui/platform/platform-ui.ts"

export type SettingsThemeMode = "light" | "dark" | "system"
export type SettingsThemePreset = "default" | "ocean" | "emerald" | "slate" | "amber" | "violet"
export type SettingsFontFamily = "inter" | "be-vietnam-pro" | "plus-jakarta-sans" | "roboto" | "system"
export type SettingsMonoFontFamily = "geist-mono" | "jetbrains-mono" | "fira-code" | "system"
export type SettingsFontScale = 85 | 90 | 95 | 100 | 105 | 110 | 115 | 120
export type SettingsLineHeight = "tight" | "normal" | "relaxed"
export type SettingsRadius = "none" | "sharp" | "compact" | "default" | "rounded" | "pill"
export type SettingsDensity = "compact" | "comfortable" | "spacious"
export type SettingsHeaderStyle = "standard" | "floating-pill"
export type SettingsRegionDensity = "inherit" | SettingsDensity
export type SettingsContentWidth = "narrow" | "standard" | "wide" | "full"
export type SettingsNavigationLayout = "topbar" | "bottombar" | "sidebar" | "sidebar-right"
export type SettingsReducedMotion = "system" | "reduce" | "normal"
export type SettingsReduceTransparency = "system" | "reduce" | "normal"
export type SettingsFocusRingStyle = "default" | "enhanced"
export type SettingsSurfaceStyle = "solid" | "frosted" | "liquid-glass" | "crystal"
export type SettingsTextReadabilityMode = "auto" | "off" | "custom"
export type SettingsTextColorMode = "theme" | "auto-wallpaper" | "light" | "dark" | "custom"
export type SettingsTextShadowStrength = "auto" | "none" | "subtle" | "strong" | "halo"
export type SettingsTextEffectScope = "wallpaper-only" | "always"

export type SettingsLocale = "vi" | "en"
export type SettingsConsoleShell = "cmd" | "powershell"
export type SettingsPageSize = 10 | 25 | 50 | 100
export type SettingsDateFormat = "relative" | "absolute" | "iso"

export interface ShortcutsSettings {
  enabled: boolean
  bindings: Record<string, string | null>
}

export type PrimitiveConfigValue = string | number | boolean | null

export interface RuntimeSettings {
  scanRootPaths: string
  maxScanDepth: number
  scanTimeoutMs: number | null
  npmCommandTimeoutMs: number | null
}

export interface RunningServerInfo {
  host: "127.0.0.1"
  port: number
  address: string
  mode: "development" | "production"
  version: string
}

export interface ExternalEndpointsSettings {
  npmRegistryOrigin: string
  yarnRegistryOrigin: string
  npmWebHosts: string[]
  githubOrigin: string
  githubCodeloadOrigin: string
  advisoryAllowedHosts: string[]
}

export interface RecoverySettings {
  settingsHistoryMaxEntries: number
  pluginTrashMaxEntries: number
  pluginTrashMaxBytes: number
  pmRollbackMaxEntries: number
  pmRollbackMaxTotalBytes: number
  auditLogDefaultLimit: number
  auditLogMaxLimit: number
  auditLogTailReadBytes: number
  explorerLaunchTimeoutMs: number
}

export interface AppearanceSettings {
  themeMode: SettingsThemeMode
  themePreset: SettingsThemePreset
  fontFamily: SettingsFontFamily
  monoFontFamily: SettingsMonoFontFamily
  fontScale: SettingsFontScale
  lineHeight: SettingsLineHeight
  radius: SettingsRadius
  density: SettingsDensity
  headerStyle: SettingsHeaderStyle
  headerDensity: SettingsRegionDensity
  dockDensity: SettingsRegionDensity
  contentWidth: SettingsContentWidth
  navigationLayout: SettingsNavigationLayout
  sidebarCollapsed: boolean
  reducedMotion: SettingsReducedMotion
  reduceTransparency: SettingsReduceTransparency
  highContrastBorders: boolean
  focusRingStyle: SettingsFocusRingStyle
  underlineLinks: boolean
  largeTargets: boolean
  readableSpacing: boolean
  showBreadcrumbs: boolean
  surfaceStyle: SettingsSurfaceStyle
  surfaceOpacity: number
  surfaceBlurPx: number
  surfaceSaturation: number
  surfaceSpecularBorder: boolean
  textReadabilityMode: SettingsTextReadabilityMode
  textColorMode: SettingsTextColorMode
  textCustomColor: string | null
  textShadowStrength: SettingsTextShadowStrength
  textShadowBlurPx: number
  textShadowOpacity: number
  textOutlineWidthPx: number
  textBoostMuted: boolean
  textEffectScope: SettingsTextEffectScope
}

export interface BehaviorSettings {
  locale: SettingsLocale
  defaultConsoleShell: SettingsConsoleShell
  defaultPageSize: SettingsPageSize
  paginationEnabled: boolean
  showPageSizeSelector: boolean
  scrollToTopOnPageChange: boolean
  autoRefreshOnFocus: boolean
  confirmBeforeNavigation: boolean
  dateFormat: SettingsDateFormat
  showDesignSystemInNav: boolean
  advancedMode: boolean
  checkForUpdates: boolean
}

export interface PluginEntrySetting {
  enabled: boolean
  version?: string
  source?: "builtin" | "local" | "npm"
  config: Record<string, PrimitiveConfigValue>
}

export interface PluginsSettings {
  enabled: boolean
  directory: string | null
  harnessDirectory?: string | null
  allowLocalPlugins: boolean
  trustedRegistries: string[]
  removedPreinstalled: string[]
  entries: Record<string, PluginEntrySetting>
}

export interface SettingsDocument {
  schemaVersion: 1
  runtime: RuntimeSettings
  endpoints: ExternalEndpointsSettings
  recovery: RecoverySettings
  appearance: AppearanceSettings
  behavior: BehaviorSettings
  shortcuts: ShortcutsSettings
  plugins: PluginsSettings
  desktop: Record<string, PrimitiveConfigValue>
}

export type SettingValueSource = "default" | "env" | "settings"

export interface SystemPathsSummary {
  settingsFilePath: string
  dataDir: string
  logsDir: string
  cacheDir: string
  pluginsDir: string
  auditLogFilePath: string
  appInstallDir: string
  sourceCheckoutDir: string | null
  platform: string
  nodeVersion: string
  capabilities?: PlatformCapabilities
}

export const PLUGIN_ID_REGEX = /^[a-z0-9][a-z0-9._-]{0,63}$/

export type PluginManifestFormat =
  | "manifest.json"
  | "package.json"
  | "project.json"
  | "pkgsteward.plugin.json"

export type PluginEntryKind =
  | "none"
  | "builtin-wallpaper"
  | "web-sandbox"
  | "media-image"
  | "media-video"
  | "css-theme"
  | "declarative"
  | "isolated-worker"

export interface PluginEntryPoint {
  kind: PluginEntryKind
  file: string | null
}

export interface PluginOrigin {
  kind: "preinstalled" | "catalog" | "file" | "url" | "local"
  sourceUrl: string | null
  installedAt: string | null
}

export type PluginCategory =
  | "appearance"
  | "ecosystem"
  | "analyzer"
  | "cleanup"
  | "runner"
  | "integration"
  | "utility"

export type PluginCapability =
  | "theme-preset"
  | "live-wallpaper"
  | "project-analyzer"
  | "cleanup-rule"
  | "package-ecosystem"
  | "runtime-inspector"
  | "command-runner"
  | "dashboard-widget"
  | "desktop-bridge"

export type PluginPermission =
  | "ui-sandbox"
  | "theme-tokens"
  | "filesystem-read"
  | "cleanup-targets"
  | "network-registry"
  | "process-spawn"

export type PluginFieldFormat = "text" | "https-url" | "hex-color" | "path"

export interface PluginFieldOption {
  value: PrimitiveConfigValue
  label: string
}

export interface PluginSettingFieldSchema {
  key: string
  label: string
  type: "string" | "number" | "boolean"
  defaultValue: PrimitiveConfigValue
  unit?: string
  description?: string
  min?: number
  max?: number
  integer?: boolean
  options?: PluginFieldOption[]
  format?: PluginFieldFormat
}

export interface PluginProjectDetectorContribution {
  ecosystem: string
  label: string
  manifestFiles: string[]
  lockfiles?: string[]
  envDirs?: string[]
}

export interface PluginCleanupTargetContribution {
  id: string
  label: string
  folderNames: string[]
  category: "dependency_store" | "cache" | "build_output"
  ecosystems?: string[]
  requiresSignal?: boolean
}

export interface PluginRegistryContribution {
  id: string
  label: string
  ecosystem: string
  defaultUrl: string
  settingKey?: string
}

export type PluginDashboardWidgetMetric =
  | "scanned_projects"
  | "detected_ecosystem_projects"
  | "plugin_cleanup_rules"
  | "orphan_node_modules"
  | "active_plugins"

export type PluginDashboardWidgetRoute =
  | "/"
  | "/cleanup"
  | "/disk-usage"
  | "/files"
  | "/global-packages"
  | "/node-runtime"
  | "/settings"

export interface PluginDashboardWidgetContribution {
  id: string
  title: string
  description?: string
  metric: PluginDashboardWidgetMetric
  ecosystem?: string
  href?: PluginDashboardWidgetRoute
  ctaLabel?: string
}

export interface PluginContributes {
  projectDetectors?: PluginProjectDetectorContribution[]
  cleanupTargets?: PluginCleanupTargetContribution[]
  registries?: PluginRegistryContribution[]
  dashboardWidgets?: PluginDashboardWidgetContribution[]
}

export interface DiscoveredPlugin {
  id: string
  name: string
  version: string
  apiVersion: 1
  format: PluginManifestFormat
  entry: PluginEntryPoint
  description: string | null
  author: string | null
  homepage: string | null
  category?: PluginCategory
  ecosystems?: string[]
  tags?: string[]
  capabilities: PluginCapability[]
  permissions?: PluginPermission[]
  contributes?: PluginContributes
  minAppVersion: string | null
  manifestPath: string
  source: "local"
  preinstalled: boolean
  removable: boolean
  origin: PluginOrigin
  enabled: boolean
  config: Record<string, PrimitiveConfigValue>
  settingsSchema: PluginSettingFieldSchema[]
}

export interface BundledCatalogPlugin {
  id: string
  name: string
  version: string
  description: string | null
  author: string | null
  category: PluginCategory
  ecosystems: string[]
  tags: string[]
  capabilities: PluginCapability[]
  permissions: PluginPermission[]
  entryKind: PluginEntryKind
  defaultPreinstalled: boolean
  featured: boolean
  installed: boolean
  installedVersion: string | null
  updateAvailable: boolean
  removedByUser: boolean
}

export interface InvalidPluginManifest {
  directoryName: string
  manifestPath: string
  error: string
}

export interface PluginExtensionPoint {
  capability: PluginCapability
  apiVersion: 1
  status: "active" | "planned" | "schema-ready"
}

export interface PluginsCatalog {
  apiVersion: 1
  runtimeMode: "sandboxed-web" | "manifest-only"
  pluginsEnabled: boolean
  allowLocalPlugins: boolean
  preinstalledAvailable: boolean
  pluginsDir: string
  harnessDir?: string | null
  extensionPoints: PluginExtensionPoint[]
  discovered: DiscoveredPlugin[]
  invalid: InvalidPluginManifest[]
  bundledCatalog?: BundledCatalogPlugin[]
}

export interface SettingsHistorySummary {
  canUndo: boolean
  canRedo: boolean
  undoLabel: string | null
  redoLabel: string | null
  currentHash: string
}

export type PluginTrashReason = "uninstall" | "overwrite" | "wallpaper-media"

export interface PluginTrashItem {
  opId: string
  pluginId: string
  pluginName: string
  version: string
  reason: PluginTrashReason
  createdAt: string
  sizeBytes: number
  available: boolean
}

export interface PluginRollbackPreviewResponse {
  previewId: string
  action: "rollback"
  expiresAt: string
  opId: string
  pluginId: string
  pluginName: string
  version: string
  reason: PluginTrashReason
  sizeBytes: number
  willReplaceCurrent: boolean
  risk: SettingsRisk
}

export interface SettingsSnapshot {
  document: SettingsDocument
  sources: {
    runtime: Record<keyof RuntimeSettings, SettingValueSource>
    endpoints: Record<keyof ExternalEndpointsSettings, SettingValueSource>
    recovery: Record<keyof RecoverySettings, SettingValueSource>
  }
  runningServer: RunningServerInfo
  availableDrives: string[]
  systemPaths: SystemPathsSummary
  plugins: PluginsCatalog
  history?: SettingsHistorySummary
}

export interface PluginInstallPreviewResponse {
  previewId: string
  action: "install"
  expiresAt: string
  sourceKind: "file" | "url" | "catalog" | "local-dir"
  sourceLabel: string
  pluginId: string
  pluginName: string
  version: string
  format: PluginManifestFormat
  entryKind: string
  fileCount: number
  totalBytes: number
  willOverwrite: boolean
  risk: SettingsRisk
}

export interface PluginUninstallPreviewResponse {
  previewId: string
  action: "uninstall"
  expiresAt: string
  pluginId: string
  pluginName: string
  preinstalled: boolean
  targetDir: string
  risk: SettingsRisk
}

export interface PluginSandboxDocumentResponse {
  pluginId: string
  entryFile: string
  html: string
}

export interface SettingDiffItem {
  path: string
  before: unknown
  after: unknown
  effect: "instant" | "hot-reload"
}

export interface SettingsRiskReason {
  code: string
  level: "low" | "medium" | "high"
  message: string
}

export interface SettingsRisk {
  level: "low" | "medium" | "high"
  reasons: SettingsRiskReason[]
}

export interface SettingsPreviewResponse {
  previewId: string
  action: "update" | "import" | "reset"
  expiresAt: string
  changes: SettingDiffItem[]
  hotReloadFields: string[]
  clearsScanCache: boolean
  risk: SettingsRisk
  targetDocument: SettingsDocument
}

export interface SettingsExportResponse {
  exportedAt: string
  document: SettingsDocument
}

export type SettingsResetScope =
  | "appearance"
  | "behavior"
  | "shortcuts"
  | "runtime"
  | "plugins"
  | "endpoints"
  | "recovery"
  | "all"

export interface PreferencesPatch {
  appearance?: Partial<AppearanceSettings>
  behavior?: Partial<BehaviorSettings>
  shortcuts?: {
    enabled?: boolean
    bindings?: Record<string, string | null>
  }
  plugins?: {
    enabled?: boolean
    entries?: Record<string, PluginEntrySetting>
  }
  desktop?: Record<string, PrimitiveConfigValue>
}

export interface PrivilegedSettingsPatch {
  runtime?: Partial<RuntimeSettings>
  endpoints?: Partial<ExternalEndpointsSettings>
  recovery?: Partial<RecoverySettings>
  appearance?: Partial<AppearanceSettings>
  behavior?: Partial<BehaviorSettings>
  shortcuts?: {
    enabled?: boolean
    bindings?: Record<string, string | null>
  }
  plugins?: Partial<PluginsSettings>
  desktop?: Record<string, PrimitiveConfigValue>
}

export type UpdateCheckState =
  | "disabled"
  | "unchecked"
  | "up-to-date"
  | "update-available"
  | "error"

export type UpdateCheckSource = "npm" | "github"
export type UpdateCheckChannel = "latest" | "beta" | "prerelease"
export type UpdateInstallMode = "global" | "npx" | "dev"
export type SelfUpdateUnavailableReason =
  | "up_to_date"
  | "dev_mode"
  | "not_launcher_managed"
  | "github_only"
  | "disabled_by_env"

export interface UpdateStatusResponse {
  status: UpdateCheckState
  enabled: boolean
  disabledByEnv: boolean
  currentVersion: string
  latestVersion: string | null
  updateAvailable: boolean
  source: UpdateCheckSource | null
  channel: UpdateCheckChannel | null
  releaseUrl: string | null
  upgradeCommand: string | null
  checkedAt: string | null
  fromCache: boolean
  error: string | null
  installMode: UpdateInstallMode
  canSelfUpdate: boolean
  selfUpdateUnavailableReason: SelfUpdateUnavailableReason | null
}

export interface UpdateApplyPreviewResponse {
  previewId: string | null
  expiresAt: string | null
  currentVersion: string
  targetVersion: string
  packageName: string
  source: UpdateCheckSource
  channel: UpdateCheckChannel
  installMode: UpdateInstallMode
  canExecute: boolean
  unavailableReason: SelfUpdateUnavailableReason | null
  releaseUrl: string | null
  command: string
  risk: {
    level: "medium"
    codes: string[]
  }
  activeOperationsBusy: boolean
}

export interface UpdateApplyExecuteResponse {
  status: "restarting"
  currentVersion: string
  targetVersion: string
  installMode: "global" | "npx"
  command: string
  scheduledAt: string
}
