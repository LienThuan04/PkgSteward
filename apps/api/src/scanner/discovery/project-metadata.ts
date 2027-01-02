import type { Dirent } from 'node:fs';
import * as semver from 'semver';
import { InternalServerException } from '@/common/exceptions/app.exception';
import { pathApi } from '@/common/utils/path.util';
import type { IActivePluginProjectDetector } from '@/core/plugins/plugin-catalog.types';
import type {
  IDirectoryMetadata,
  IMetadataDeps,
  IScannedProjectEcosystem,
  PackageManager,
} from '@/scanner/interfaces/scanner.types';

const LOCKFILES: readonly [string, PackageManager][] = [
  ['pnpm-lock.yaml', 'pnpm'],
  ['yarn.lock', 'yarn'],
  ['npm-shrinkwrap.json', 'npm'],
  ['package-lock.json', 'npm'],
];
const PACKAGE_MANAGER_PIN_PATTERN =
  /^(npm|pnpm|yarn)@(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)(?:\+[0-9A-Za-z.-]+)?$/;

function parsePinnedManager(raw: unknown): PackageManager | null {
  if (typeof raw !== 'string') return null;
  const match = raw.match(PACKAGE_MANAGER_PIN_PATTERN);
  if (!match || !semver.valid(match[2])) return null;
  return match[1] as PackageManager;
}

export async function inspectScanDirectory(
  directory: string,
  entries: readonly Dirent[],
  { platform, fs, signal, pluginDetectors }: IMetadataDeps,
): Promise<IDirectoryMetadata> {
  const api = pathApi(platform);
  const findEntry = (name: string) =>
    entries.find((entry) =>
      platform === 'win32'
        ? entry.name.toLowerCase() === name.toLowerCase()
        : entry.name === name,
    );
  const lstat = async (file: string, optional: boolean) => {
    signal.throwIfAborted();
    try {
      const stats = await fs.lstat(file);
      signal.throwIfAborted();
      return stats;
    } catch (error) {
      signal.throwIfAborted();
      const code = (error as NodeJS.ErrnoException).code;
      if (optional && (code === 'ENOENT' || code === 'ENOTDIR')) return null;
      throw error;
    }
  };
  const regularStat = async (file: string, optional: boolean) => {
    const stats = await lstat(file, optional);
    return stats?.isFile() && !stats.isSymbolicLink() ? stats : null;
  };
  const regularDirStat = async (dirPath: string) => {
    const stats = await lstat(dirPath, true);
    return stats?.isDirectory() && !stats.isSymbolicLink() ? stats : null;
  };

  async function detectPluginEcosystems(
    detectors: readonly IActivePluginProjectDetector[] | undefined,
  ): Promise<{
    ecosystems: IScannedProjectEcosystem[];
    latestActivityMs: number;
  }> {
    if (!detectors || detectors.length === 0) {
      return { ecosystems: [], latestActivityMs: 0 };
    }
    const ecosystems: IScannedProjectEcosystem[] = [];
    let latestActivityMs = 0;

    for (const detector of detectors) {
      signal.throwIfAborted();
      const matchedManifests: string[] = [];
      let matched = false;
      for (const manifestName of detector.manifestFiles) {
        const entry = findEntry(manifestName);
        if (!entry?.isFile() || entry.isSymbolicLink()) continue;
        const stats = await regularStat(api.join(directory, entry.name), true);
        if (!stats) continue;
        matched = true;
        if (!matchedManifests.includes(entry.name)) {
          matchedManifests.push(entry.name);
        }
        latestActivityMs = Math.max(latestActivityMs, stats.mtimeMs);
      }
      if (!matched) continue;

      for (const lockName of detector.lockfiles ?? []) {
        const entry = findEntry(lockName);
        if (!entry?.isFile() || entry.isSymbolicLink()) continue;
        const stats = await regularStat(api.join(directory, entry.name), true);
        if (stats) latestActivityMs = Math.max(latestActivityMs, stats.mtimeMs);
      }

      const envDirs: string[] = [];
      for (const envName of detector.envDirs ?? []) {
        const entry = findEntry(envName);
        if (!entry?.isDirectory() || entry.isSymbolicLink()) continue;
        const stats = await regularDirStat(api.join(directory, entry.name));
        if (!stats) continue;
        if (!envDirs.includes(entry.name)) {
          envDirs.push(entry.name);
        }
        latestActivityMs = Math.max(latestActivityMs, stats.mtimeMs);
      }

      ecosystems.push({
        ecosystem: detector.ecosystem,
        label: detector.label,
        pluginId: detector.pluginId,
        matchedManifests,
        envDirs,
      });
    }

    return { ecosystems, latestActivityMs };
  }

  signal.throwIfAborted();
  const packageEntry = findEntry('package.json');
  let packageStats: Awaited<ReturnType<typeof regularStat>> = null;
  let name: string | null = null;
  let pinnedManager: PackageManager | null = null;
  if (packageEntry?.isFile() && !packageEntry.isSymbolicLink()) {
    const packagePath = api.join(directory, packageEntry.name);
    packageStats = await regularStat(packagePath, false);
    if (!packageStats) {
      throw new InternalServerException('Package is no longer a regular file');
    }
    signal.throwIfAborted();
    const content = await fs.readFile(packagePath, signal);
    signal.throwIfAborted();
    try {
      // Trình soạn thảo trên Windows có thể lưu kèm BOM; npm cũng bỏ qua BOM.
      const value: unknown = JSON.parse(content.replace(/^\uFEFF/, ''));
      if (
        value !== null &&
        typeof value === 'object' &&
        !Array.isArray(value)
      ) {
        const record = value as Record<string, unknown>;
        if (typeof record.name === 'string' && record.name.trim() !== '') {
          name = record.name;
        }
        pinnedManager = parsePinnedManager(record.packageManager);
      }
    } catch {
      // JSON hỏng vẫn là project; không biến node_modules thành orphan.
    }
  }

  const modulesEntry = findEntry('node_modules');
  const modulesPath = api.join(directory, modulesEntry?.name ?? 'node_modules');
  const modulesStats =
    modulesEntry?.isDirectory() && !modulesEntry.isSymbolicLink()
      ? await lstat(modulesPath, true)
      : null;
  const modulesExist =
    !!modulesStats?.isDirectory() && !modulesStats.isSymbolicLink();

  const detected = await detectPluginEcosystems(pluginDetectors);

  if (!packageStats) {
    const orphan =
      !packageEntry && modulesExist
        ? {
            path: modulesPath,
            sizeBytes: null,
            mtime: new Date(modulesStats!.mtimeMs).toISOString(),
          }
        : null;
    if (detected.ecosystems.length === 0) {
      return { project: null, orphan };
    }
    return {
      project: null,
      orphan,
      pluginProject: {
        path: directory,
        name: api.basename(directory) || null,
        lastActivityAt: new Date(detected.latestActivityMs).toISOString(),
        ecosystems: detected.ecosystems,
      },
    };
  }

  let activity = Math.max(packageStats.mtimeMs, detected.latestActivityMs);
  let lockManager: PackageManager | null = null;
  let hasLockfile = false;
  for (const [filename, manager] of LOCKFILES) {
    const lockEntry = findEntry(filename);
    if (!lockEntry?.isFile() || lockEntry.isSymbolicLink()) continue;
    const stats = await regularStat(api.join(directory, lockEntry.name), true);
    if (!stats) continue;
    hasLockfile = true;
    lockManager ??= manager;
    activity = Math.max(activity, stats.mtimeMs);
  }

  const gitEntry = findEntry('.git');
  if (gitEntry?.isDirectory() && !gitEntry.isSymbolicLink()) {
    const gitPath = api.join(directory, gitEntry.name);
    const gitStats = await lstat(gitPath, true);
    if (gitStats?.isDirectory() && !gitStats.isSymbolicLink()) {
      for (const filename of ['HEAD', 'index']) {
        const stats = await regularStat(api.join(gitPath, filename), true);
        if (stats) activity = Math.max(activity, stats.mtimeMs);
      }
    }
  }

  return {
    project: {
      path: directory,
      name,
      packageManager: pinnedManager ?? lockManager,
      hasLockfile,
      lastActivityAt: new Date(activity).toISOString(),
      ...(detected.ecosystems.length > 0
        ? { detectedEcosystems: detected.ecosystems }
        : {}),
      nodeModules: { exists: modulesExist, path: modulesPath, sizeBytes: null },
    },
    orphan: null,
  };
}
