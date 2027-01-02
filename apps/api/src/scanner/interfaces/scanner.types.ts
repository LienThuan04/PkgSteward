import type { Dirent, Stats } from 'node:fs';
import type { PathPlatform } from '@/common/utils/path.util';
import type { IActivePluginProjectDetector } from '@/core/plugins/plugin-catalog.types';

export type ScanStatus =
  'running' | 'completed' | 'cancelled' | 'timed_out' | 'failed';
export type PackageManager = 'pnpm' | 'yarn' | 'npm';
export type ProjectDriftStatus =
  | 'missing_dir'
  | 'missing_manifest'
  | 'invalid_manifest'
  | 'changed_type'
  | 'inaccessible';
export type RefreshProjectStatus =
  'unchanged' | 'updated' | 'removed' | 'inaccessible';

export interface IRefreshProjectResult {
  path: string;
  status: RefreshProjectStatus;
  driftReason: ProjectDriftStatus | null;
  project: IScannedProject | null;
  scanId: string;
}

export interface IScanVerifyDriftedItem {
  path: string;
  status: ProjectDriftStatus;
}

export interface IScanVerifyResult {
  scanId: string;
  verifiedAt: string;
  checkedCount: number;
  drifted: IScanVerifyDriftedItem[];
}

export interface IScanProgress {
  visitedDirs: number;
  foundProjects: number;
  skippedCount: number;
}

export interface IScannedProjectEcosystem {
  ecosystem: string;
  label: string;
  pluginId: string;
  matchedManifests: string[];
  envDirs: string[];
}

export interface IPluginDetectedProject {
  path: string;
  name: string | null;
  lastActivityAt: string;
  ecosystems: IScannedProjectEcosystem[];
}

export interface IScannedProject {
  path: string;
  name: string | null;
  packageManager: PackageManager | null;
  hasLockfile: boolean;
  lastActivityAt: string;
  detectedEcosystems?: IScannedProjectEcosystem[];
  nodeModules: {
    exists: boolean;
    path: string;
    sizeBytes: number | null;
    sizeMeasuredAt: string | null;
  };
}

export interface IOrphanNodeModules {
  path: string;
  sizeBytes: number | null;
  sizeMeasuredAt: string | null;
  mtime: string;
}

export interface IScanStart {
  scanId: string;
  status: ScanStatus;
}

export interface IScanJob extends IScanStart {
  partial: boolean;
  progress: IScanProgress;
  startedAt: string;
  finishedAt?: string;
}

export interface IScanResult extends IScanStart {
  status: 'completed' | 'timed_out';
  partial: boolean;
  roots: string[];
  maxDepth: number;
  startedAt: string;
  finishedAt: string;
  skippedCount: number;
  projects: IScannedProject[];
  orphanNodeModules: IOrphanNodeModules[];
  pluginProjects?: IPluginDetectedProject[];
}

// Scan metadata and schema-1 files contain no measured sizes. Older files omit
// sizeMeasuredAt; only the API copy requires this field and may contain numbers.
export type IScanProjectMetadata = Omit<IScannedProject, 'nodeModules'> & {
  nodeModules: Omit<
    IScannedProject['nodeModules'],
    'sizeBytes' | 'sizeMeasuredAt'
  > & {
    sizeBytes: null;
    sizeMeasuredAt?: null;
  };
};

export type IScanOrphanMetadata = Omit<
  IOrphanNodeModules,
  'sizeBytes' | 'sizeMeasuredAt'
> & {
  sizeBytes: null;
  sizeMeasuredAt?: null;
};

export type IStoredScanResult = Omit<
  IScanResult,
  'projects' | 'orphanNodeModules'
> & {
  projects: IScanProjectMetadata[];
  orphanNodeModules: IScanOrphanMetadata[];
};

export interface IScanFs {
  readdir(path: string): Promise<Dirent[]>;
  lstat(path: string): Promise<
    Pick<Stats, 'mtimeMs' | 'isFile' | 'isDirectory' | 'isSymbolicLink'> & {
      size?: number;
    }
  >;
  realpath(path: string): Promise<string>;
  readFile(path: string, signal: AbortSignal): Promise<string>;
}

export interface IMetadataDeps {
  platform: PathPlatform;
  fs: IScanFs;
  signal: AbortSignal;
  pluginDetectors?: readonly IActivePluginProjectDetector[];
}

export interface IDirectoryMetadata {
  project: IScanProjectMetadata | null;
  orphan: IScanOrphanMetadata | null;
  pluginProject?: IPluginDetectedProject | null;
}

export interface IWalkSnapshot {
  roots: string[];
  projects: IScanProjectMetadata[];
  orphanNodeModules: IScanOrphanMetadata[];
  pluginProjects?: IPluginDetectedProject[];
  progress: IScanProgress;
}

export interface IWalkerDeps {
  platform: PathPlatform;
  fs: IScanFs;
  isInsideProtectedTree(path: string): Promise<boolean>;
  onProgress(progress: IScanProgress): void;
  onSkipped(path: string, error: unknown): void;
  pluginDetectors?: readonly IActivePluginProjectDetector[];
}

export type ScanWalker = (
  roots: readonly string[],
  maxDepth: number,
  signal: AbortSignal,
  deps: IWalkerDeps,
) => Promise<IWalkSnapshot>;

export interface IScanCacheKey {
  roots: '*' | string[];
  maxDepth: number;
}

export interface IScanCacheEntry {
  schemaVersion: 1;
  key: IScanCacheKey;
  result: IStoredScanResult;
}

export interface IScanCacheFs {
  readFile(path: string): Promise<string>;
  writeFile(path: string, content: string): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  unlink(path: string): Promise<void>;
}

export interface IScanCacheDeps {
  cacheFilePath: string;
  fs: IScanCacheFs;
  ensureCacheDir(): Promise<string>;
  warn(message: string, error?: unknown): void;
}
