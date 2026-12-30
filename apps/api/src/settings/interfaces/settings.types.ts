import type { IPluginsCatalog } from '@/core/plugins/plugin-catalog.types';
import type { IPlatformCapabilities } from '@/platform/capabilities/platform-capabilities';
import type { RiskLevel } from '@/core/risk/interfaces/risk.types';
import type {
  ISettingsDocument,
  ISettingsOverrides,
} from '@/config/settings/settings-schema';

export type SettingsRiskCode =
  | 'BROAD_SCAN_ROOTS'
  | 'SCAN_SCOPE_CHANGED'
  | 'PLUGINS_LOCAL_ENABLED'
  | 'EXTERNAL_ENDPOINTS_CHANGED'
  | 'SETTINGS_RESET';

export interface ISettingsRiskReason {
  code: SettingsRiskCode;
  level: RiskLevel;
  message: string;
}

export interface ISettingsRisk {
  level: RiskLevel;
  reasons: ISettingsRiskReason[];
}

export type SettingValueSource = 'default' | 'env' | 'settings';

export type SettingsResetScope =
  | 'appearance'
  | 'behavior'
  | 'shortcuts'
  | 'runtime'
  | 'plugins'
  | 'endpoints'
  | 'recovery'
  | 'all';

export interface ISettingDiffItem {
  path: string;
  before: unknown;
  after: unknown;
  effect: 'instant' | 'hot-reload';
}

export interface IRunningServerInfo {
  host: '127.0.0.1';
  port: number;
  address: string;
  mode: 'development' | 'production';
  version: string;
}

export interface ISystemPathsSummary {
  settingsFilePath: string;
  dataDir: string;
  logsDir: string;
  cacheDir: string;
  pluginsDir: string;
  auditLogFilePath: string;
  appInstallDir: string;
  sourceCheckoutDir: string | null;
  platform: NodeJS.Platform;
  nodeVersion: string;
  capabilities: IPlatformCapabilities;
}

export interface ISettingsHistorySummary {
  canUndo: boolean;
  canRedo: boolean;
  undoLabel: string | null;
  redoLabel: string | null;
  currentHash: string;
}

export interface ISettingsSnapshot {
  document: ISettingsDocument;
  sources: {
    runtime: Record<keyof ISettingsDocument['runtime'], SettingValueSource>;
    endpoints: Record<keyof ISettingsDocument['endpoints'], SettingValueSource>;
    recovery: Record<keyof ISettingsDocument['recovery'], SettingValueSource>;
  };
  runningServer: IRunningServerInfo;
  availableDrives: string[];
  systemPaths: ISystemPathsSummary;
  plugins: IPluginsCatalog;
  corruptBackupPath?: string | null;
  history: ISettingsHistorySummary;
}

export interface ISettingsPreviewResponse {
  previewId: string;
  action: 'update' | 'import' | 'reset';
  expiresAt: string;
  changes: ISettingDiffItem[];
  hotReloadFields: string[];
  clearsScanCache: boolean;
  risk: ISettingsRisk;
  targetDocument: ISettingsDocument;
  targetOverrides: ISettingsOverrides;
}

export interface ISettingsExportResponse {
  exportedAt: string;
  document: ISettingsDocument;
}

export type UpdateCheckState =
  'disabled' | 'unchecked' | 'up-to-date' | 'update-available' | 'error';

export type UpdateCheckSource = 'npm' | 'github';
export type UpdateCheckChannel = 'latest' | 'beta' | 'prerelease';
export type UpdateInstallMode = 'global' | 'npx' | 'dev';
export type SelfUpdateUnavailableReason =
  | 'up_to_date'
  | 'dev_mode'
  | 'not_launcher_managed'
  | 'github_only'
  | 'disabled_by_env';

export interface IUpdateStatusResponse {
  status: UpdateCheckState;
  enabled: boolean;
  disabledByEnv: boolean;
  currentVersion: string;
  latestVersion: string | null;
  updateAvailable: boolean;
  source: UpdateCheckSource | null;
  channel: UpdateCheckChannel | null;
  releaseUrl: string | null;
  upgradeCommand: string | null;
  checkedAt: string | null;
  fromCache: boolean;
  error: string | null;
  installMode: UpdateInstallMode;
  canSelfUpdate: boolean;
  selfUpdateUnavailableReason: SelfUpdateUnavailableReason | null;
}

export interface IUpdateApplyPreviewResponse {
  previewId: string | null;
  expiresAt: string | null;
  currentVersion: string;
  targetVersion: string;
  packageName: string;
  source: UpdateCheckSource;
  channel: UpdateCheckChannel;
  installMode: UpdateInstallMode;
  canExecute: boolean;
  unavailableReason: SelfUpdateUnavailableReason | null;
  releaseUrl: string | null;
  command: string;
  risk: {
    level: 'medium';
    codes: string[];
  };
  activeOperationsBusy: boolean;
}

export interface IUpdateApplyExecuteResponse {
  status: 'restarting';
  currentVersion: string;
  targetVersion: string;
  installMode: 'global' | 'npx';
  command: string;
  scheduledAt: string;
}
