export type AppDataSubdir = 'logs' | 'cache' | 'plugins' | 'trash';

export interface IAppPathsService {
  readonly appInstallDir: string;
  readonly appRootDir: string;
  readonly sourceCheckoutDir: string | null;
  readonly portableBaseDir: string | null;
  readonly dataDir: string;
  readonly logsDir: string;
  readonly cacheDir: string;
  readonly pluginsDir: string;
  readonly trashDir: string;
  readonly settingsFilePath: string;
  readonly auditLogFilePath: string;
  ensureDir(subdir: AppDataSubdir): Promise<string>;
}
