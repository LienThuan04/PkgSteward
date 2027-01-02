import type { IActivePluginCleanupTarget } from '@/core/plugins/plugin-catalog.types';
import { PKGSTEWARD_DEFAULTS } from '@/config/pkgsteward-defaults';
import { methodForDeleteKind } from '@/core/file-deletion/delete-target';
import {
  isSameOrInside,
  pathApi,
  toComparable,
  type PathPlatform,
} from '@/common/utils/path.util';
import type { PathCheckResult } from '@/core/path-guard/interfaces/path-guard.types';
import type {
  FileOpsKind,
  IClassifiedTarget,
  IFileOpsFs,
  IFileOpsStat,
  TargetFailureCode,
} from '@/file-ops/interfaces/file-ops.types';
import type { IStoredScanResult } from '@/scanner';

export type BuildCacheDirName =
  | '.next'
  | '.nuxt'
  | '.svelte-kit'
  | '.turbo'
  | '.parcel-cache'
  | '.angular'
  | 'coverage'
  | '.nyc_output'
  | '.vite'
  | '.cache'
  | '.astro'
  | '.output'
  | '.nx'
  | '.swc'
  | '.webpack'
  | '.docusaurus'
  | 'storybook-static';

export const BUILD_CACHE_DIR_NAMES: readonly BuildCacheDirName[] =
  Object.freeze(
    PKGSTEWARD_DEFAULTS.cli.profiles.caches.targets.map(
      (target) => target.name as BuildCacheDirName,
    ),
  );

export type BuildOutputDirName = 'dist' | 'build' | 'out';

export const BUILD_OUTPUT_DIR_NAMES: readonly BuildOutputDirName[] =
  Object.freeze(
    PKGSTEWARD_DEFAULTS.cli.profiles.all.targets
      .filter((target) => target.kind === 'build_output')
      .map((target) => target.name as BuildOutputDirName),
  );

export const methodForKind = methodForDeleteKind;

export function matchBuildCacheName(
  name: string,
  platform: PathPlatform,
): BuildCacheDirName | null {
  const comparableName = platform === 'win32' ? name.toLowerCase() : name;
  return (
    BUILD_CACHE_DIR_NAMES.find((candidate) => candidate === comparableName) ??
    null
  );
}

export function matchBuildOutputName(
  name: string,
  platform: PathPlatform,
): BuildOutputDirName | null {
  const comparableName = platform === 'win32' ? name.toLowerCase() : name;
  return (
    BUILD_OUTPUT_DIR_NAMES.find((candidate) => candidate === comparableName) ??
    null
  );
}

/** Matches a direct-child folder name against active plugin cleanup rules, excluding reserved built-in paths. */
export function matchPluginCleanupFolder(
  folderName: string,
  ownerEcosystems: readonly string[],
  rules: readonly IActivePluginCleanupTarget[],
  platform: PathPlatform,
): IActivePluginCleanupTarget | null {
  const comparableFolder =
    platform === 'win32' ? folderName.toLowerCase() : folderName;
  if (
    comparableFolder === 'node_modules' ||
    comparableFolder === '.git' ||
    matchBuildCacheName(folderName, platform) !== null ||
    matchBuildOutputName(folderName, platform) !== null
  ) {
    return null;
  }
  const normalizedEcosystems = new Set(
    ownerEcosystems.map((eco) => eco.trim().toLowerCase()).filter(Boolean),
  );
  const hasNonNodeSignal = [...normalizedEcosystems].some(
    (eco) => eco !== 'node',
  );
  for (const rule of rules) {
    const matchesFolder = rule.folderNames.some((candidate) =>
      platform === 'win32'
        ? candidate.toLowerCase() === comparableFolder
        : candidate === comparableFolder,
    );
    if (!matchesFolder) continue;
    if (rule.ecosystems && rule.ecosystems.length > 0) {
      const matchesEcosystem = rule.ecosystems.some((eco) =>
        normalizedEcosystems.has(eco.trim().toLowerCase()),
      );
      if (!matchesEcosystem) continue;
    } else if (rule.requiresSignal && !hasNonNodeSignal) {
      continue;
    }
    return rule;
  }
  return null;
}

export interface IClassifyDeps {
  platform: PathPlatform;
  fs: Pick<IFileOpsFs, 'lstat'>;
  pluginCleanupTargets?: readonly IActivePluginCleanupTarget[];
}

const isArrayValue = (value: unknown): value is readonly unknown[] =>
  Array.isArray(value);

export async function classifyTargets(
  inputPaths: readonly string[],
  checks: readonly PathCheckResult[],
  scan: Pick<
    IStoredScanResult,
    'projects' | 'orphanNodeModules' | 'pluginProjects'
  >,
  deps: IClassifyDeps,
): Promise<IClassifiedTarget[]> {
  if (!isArrayValue(inputPaths) || !isArrayValue(checks)) {
    throw new TypeError('Input paths and path checks must be arrays');
  }
  if (checks.length !== inputPaths.length) {
    throw new Error('Path checks must match the number of input paths');
  }
  const { platform, fs } = deps;
  const pluginCleanupTargets = deps.pluginCleanupTargets ?? [];
  const api = pathApi(platform);
  const projects = scan.projects.map((project) => ({
    project,
    key: toComparable(project.path, platform),
  }));
  const projectKeys = new Set(projects.map((entry) => entry.key));
  const pluginProjects = (scan.pluginProjects ?? [])
    .map((project) => ({
      project,
      key: toComparable(project.path, platform),
    }))
    .filter((entry) => !projectKeys.has(entry.key));
  const orphanKeys = new Set(
    scan.orphanNodeModules.map((orphan) => toComparable(orphan.path, platform)),
  );
  type ProjectEntry = (typeof projects)[number];
  type PluginProjectEntry = (typeof pluginProjects)[number];
  const nearestOwner = (key: string): ProjectEntry | undefined => {
    let nearest: ProjectEntry | undefined;
    for (const entry of projects) {
      if (
        isSameOrInside(key, entry.key, platform) &&
        (!nearest || entry.key.length > nearest.key.length)
      )
        nearest = entry;
    }
    return nearest;
  };
  const nestedProjectsOf = (key: string): string[] => [
    ...projects
      .filter(
        (entry) =>
          entry.key !== key && isSameOrInside(entry.key, key, platform),
      )
      .map((entry) => entry.project.path),
    ...pluginProjects
      .filter(
        (entry) =>
          entry.key !== key && isSameOrInside(entry.key, key, platform),
      )
      .map((entry) => entry.project.path),
  ];
  // D12 is fresh for each call, shared only by targets in this batch.
  const ownerChecks = new Map<string, TargetFailureCode | null>();
  const checkOwner = async (
    owner: ProjectEntry,
  ): Promise<TargetFailureCode | null> => {
    const cached = ownerChecks.get(owner.key);
    if (cached !== undefined) return cached;
    let failure: TargetFailureCode | null = null;
    try {
      const stats = await fs.lstat(
        api.join(owner.project.path, 'package.json'),
      );
      if (!stats.isFile() || stats.isSymbolicLink())
        failure = 'PROJECT_CHANGED';
    } catch (error) {
      failure =
        errorCode(error) === 'ENOENT' ? 'PROJECT_CHANGED' : 'STAT_FAILED';
    }
    ownerChecks.set(owner.key, failure);
    return failure;
  };
  const pluginOwnerChecks = new Map<string, TargetFailureCode | null>();
  const checkPluginOwner = async (
    pluginOwner: PluginProjectEntry,
  ): Promise<TargetFailureCode | null> => {
    const cached = pluginOwnerChecks.get(pluginOwner.key);
    if (cached !== undefined) return cached;
    const manifests = [
      ...new Set(
        pluginOwner.project.ecosystems.flatMap((eco) => eco.matchedManifests),
      ),
    ];
    if (manifests.length === 0) {
      pluginOwnerChecks.set(pluginOwner.key, 'PROJECT_CHANGED');
      return 'PROJECT_CHANGED';
    }
    let failure: TargetFailureCode | null = 'PROJECT_CHANGED';
    for (const manifestFile of manifests) {
      try {
        const stats = await fs.lstat(
          api.join(pluginOwner.project.path, manifestFile),
        );
        if (stats.isSymbolicLink()) {
          failure = 'PROJECT_CHANGED';
          break;
        }
        if (stats.isFile()) {
          failure = null;
          break;
        }
      } catch (error) {
        const code = errorCode(error);
        if (code !== 'ENOENT' && code !== 'ENOTDIR') {
          failure = 'STAT_FAILED';
          break;
        }
      }
    }
    pluginOwnerChecks.set(pluginOwner.key, failure);
    return failure;
  };
  const classifyOne = async (
    inputPath: string,
    check: PathCheckResult,
  ): Promise<IClassifiedTarget> => {
    if (!check.allowed) return invalidTarget(inputPath, inputPath, check.code);
    if (check.path.isSymbolicLink)
      return invalidTarget(inputPath, check.path.resolvedPath, 'IS_LINK');

    const targetPath = check.path.realPath;
    const key = toComparable(targetPath, platform);
    let stats: IFileOpsStat;
    try {
      stats = await fs.lstat(targetPath);
    } catch (error) {
      const code = errorCode(error);
      return invalidTarget(
        inputPath,
        targetPath,
        code === 'ENOENT' || code === 'ENOTDIR' ? 'NOT_FOUND' : 'STAT_FAILED',
      );
    }
    if (stats.isSymbolicLink())
      return invalidTarget(inputPath, targetPath, 'IS_LINK');
    if (!stats.isFile() && !stats.isDirectory())
      return invalidTarget(inputPath, targetPath, 'UNSUPPORTED_TYPE');

    let owner = projects.find((entry) => entry.key === key);
    let kind: FileOpsKind;
    if (owner) {
      if (!stats.isDirectory())
        return invalidTarget(
          inputPath,
          targetPath,
          'PROJECT_CHANGED',
          owner.project,
        );
      kind = 'project';
    } else if (orphanKeys.has(key)) {
      owner = nearestOwner(key);
      if (!stats.isDirectory())
        return invalidTarget(
          inputPath,
          targetPath,
          'NOT_ORPHAN',
          owner?.project,
        );
      try {
        await fs.lstat(api.join(api.dirname(targetPath), 'package.json'));
        return invalidTarget(
          inputPath,
          targetPath,
          'NOT_ORPHAN',
          owner?.project,
        );
      } catch (error) {
        const code = errorCode(error);
        if (code !== 'ENOENT' && code !== 'ENOTDIR')
          return invalidTarget(
            inputPath,
            targetPath,
            'STAT_FAILED',
            owner?.project,
          );
      }
      kind = 'orphan_node_modules';
    } else {
      const directPluginOwner =
        pluginCleanupTargets.length > 0 &&
        stats.isDirectory() &&
        nestedProjectsOf(key).length === 0
          ? pluginProjects.find((entry) => entry.key === api.dirname(key))
          : undefined;
      owner = nearestOwner(key);
      if (
        directPluginOwner &&
        (!owner || directPluginOwner.key.length > owner.key.length) &&
        matchPluginCleanupFolder(
          api.basename(targetPath),
          directPluginOwner.project.ecosystems.map((eco) => eco.ecosystem),
          pluginCleanupTargets,
          platform,
        ) !== null
      ) {
        const failure = await checkPluginOwner(directPluginOwner);
        if (failure) {
          return invalidTarget(inputPath, targetPath, failure, {
            path: directPluginOwner.project.path,
            name: directPluginOwner.project.name,
          });
        }
        return {
          inputPath,
          path: targetPath,
          kind: 'plugin_cleanup',
          method: methodForKind('plugin_cleanup'),
          valid: true,
          failureCode: null,
          owner: {
            path: directPluginOwner.project.path,
            name: directPluginOwner.project.name,
          },
          nestedProjects: [],
          identity: {
            dev: stats.dev.toString(),
            ino: stats.ino.toString(),
            type: 'directory',
          },
        };
      }
      if (!owner) {
        return invalidTarget(inputPath, targetPath, 'OUTSIDE_SCANNED_PROJECT');
      }
      if (
        stats.isDirectory() &&
        key === toComparable(owner.project.nodeModules.path, platform)
      ) {
        kind = 'node_modules';
      } else if (
        stats.isDirectory() &&
        api.dirname(key) === owner.key &&
        matchBuildCacheName(api.basename(targetPath), platform) &&
        // U-33: a project goes to the Recycle Bin, even inside a cache folder.
        nestedProjectsOf(key).length === 0
      ) {
        kind = 'build_cache';
      } else if (
        stats.isDirectory() &&
        api.dirname(key) === owner.key &&
        matchBuildOutputName(api.basename(targetPath), platform) &&
        nestedProjectsOf(key).length === 0
      ) {
        kind = 'build_output';
      } else if (
        stats.isDirectory() &&
        api.dirname(key) === owner.key &&
        nestedProjectsOf(key).length === 0 &&
        pluginCleanupTargets.length > 0 &&
        matchPluginCleanupFolder(
          api.basename(targetPath),
          [
            'node',
            ...(owner.project.detectedEcosystems?.map((eco) => eco.ecosystem) ??
              []),
          ],
          pluginCleanupTargets,
          platform,
        ) !== null
      ) {
        kind = 'plugin_cleanup';
      } else {
        kind = 'project_content';
      }
    }
    if (kind !== 'orphan_node_modules' && owner) {
      const failure = await checkOwner(owner);
      if (failure)
        return invalidTarget(inputPath, targetPath, failure, owner.project);
    }
    return {
      inputPath,
      path: targetPath,
      kind,
      method: methodForKind(kind),
      valid: true,
      failureCode: null,
      owner: owner
        ? { path: owner.project.path, name: owner.project.name }
        : null,
      nestedProjects: nestedProjectsOf(key),
      identity: {
        dev: stats.dev.toString(),
        ino: stats.ino.toString(),
        type: stats.isDirectory() ? 'directory' : 'file',
      },
    };
  };

  const validKeys = new Set<string>();
  const invalidInputs = new Set<string>();
  const classified: { target: IClassifiedTarget; key: string | null }[] = [];
  for (const [index, inputPath] of inputPaths.entries()) {
    const target = await classifyOne(inputPath, checks[index]);
    const key = target.valid ? toComparable(target.path, platform) : null;
    if (key !== null) {
      if (validKeys.has(key)) continue;
      validKeys.add(key);
    } else {
      if (invalidInputs.has(target.inputPath)) continue;
      invalidInputs.add(target.inputPath);
    }
    classified.push({ target, key });
  }
  const ancestors = [...validKeys];
  return classified
    .filter(
      ({ key }) =>
        key === null ||
        !ancestors.some(
          (ancestor) =>
            ancestor !== key && isSameOrInside(key, ancestor, platform),
        ),
    )
    .map(({ target }) => target);
}

export const errorCode = (error: unknown): unknown =>
  error !== null && typeof error === 'object' && 'code' in error
    ? error.code
    : undefined;

const invalidTarget = (
  inputPath: string,
  path: string,
  failureCode: TargetFailureCode,
  owner: IClassifiedTarget['owner'] = null,
): IClassifiedTarget => ({
  inputPath,
  path,
  failureCode,
  valid: false,
  kind: null,
  method: null,
  owner: owner ? { path: owner.path, name: owner.name } : null,
  nestedProjects: [],
  identity: null,
});
