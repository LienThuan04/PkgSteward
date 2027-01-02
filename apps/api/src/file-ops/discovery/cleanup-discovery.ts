import type { IActivePluginCleanupTarget } from '@/core/plugins/plugin-catalog.types';
import {
  isSameOrInside,
  pathApi,
  toComparable,
  type PathPlatform,
} from '@/common/utils/path.util';
import { checkCacheGitMarker } from '@/file-ops/discovery/cache-git-marker';
import {
  BUILD_CACHE_DIR_NAMES,
  BUILD_OUTPUT_DIR_NAMES,
  matchBuildCacheName,
  matchBuildOutputName,
  matchPluginCleanupFolder,
  type BuildCacheDirName,
} from '@/file-ops/assessment/file-ops-targets';
import type {
  CleanupKind,
  IFileOpsFs,
  IFileOpsDirent,
  IGitProbe,
} from '@/file-ops/interfaces/file-ops.types';
import type { IStoredScanResult } from '@/scanner';

export const FRAMEWORK_MARKERS: Readonly<
  Record<BuildCacheDirName, readonly string[]>
> = {
  '.next': ['next'],
  '.nuxt': ['nuxt'],
  '.svelte-kit': ['@sveltejs/kit'],
  '.turbo': ['turbo'],
  '.parcel-cache': ['parcel', '@parcel/core'],
  '.angular': ['@angular/cli', '@angular/core'],
  coverage: ['jest', 'vitest', 'nyc', 'c8', '@vitest/coverage-*'],
  '.nyc_output': ['jest', 'vitest', 'nyc', 'c8', '@vitest/coverage-*'],
  '.vite': ['vite', 'vitest'],
  '.cache': [
    'gatsby',
    'parcel',
    '@parcel/core',
    'storybook',
    'eslint',
    'prettier',
    'babel-loader',
    'webpack',
  ],
  '.astro': ['astro'],
  '.output': ['nuxt', 'nitropack', 'nitro'],
  '.nx': ['nx', '@nx/workspace', '@nrwl/workspace'],
  '.swc': ['@swc/core', '@swc/cli'],
  '.webpack': ['webpack'],
  '.docusaurus': ['@docusaurus/core'],
  'storybook-static': ['storybook', '@storybook/*'],
};

export interface ICleanupCandidate {
  path: string;
  kind: CleanupKind;
  ownerPath: string | null;
  frameworkVerified: boolean | null;
  trackedCheck: 'clean' | 'not_repo' | 'unknown' | null;
}

export interface ICleanupDiscoveryOptions {
  includeKinds: readonly CleanupKind[];
  projectPaths?: readonly string[];
}

export interface ICleanupDiscoveryDeps {
  platform: PathPlatform;
  fs: IFileOpsFs;
  git: Pick<IGitProbe, 'trackedNames'>;
  signal: AbortSignal;
  pluginCleanupTargets?: readonly IActivePluginCleanupTarget[];
}

export async function discoverCleanupCandidates(
  scan: Pick<
    IStoredScanResult,
    'projects' | 'orphanNodeModules' | 'pluginProjects'
  >,
  options: ICleanupDiscoveryOptions,
  deps: ICleanupDiscoveryDeps,
): Promise<ICleanupCandidate[]> {
  const { platform, fs, git, signal } = deps;
  const pluginCleanupTargets = deps.pluginCleanupTargets ?? [];
  signal.throwIfAborted();
  const kinds = new Set(options.includeKinds);
  if (kinds.size === 0) return [];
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
  const selectedKeys =
    options.projectPaths === undefined
      ? null
      : new Set(options.projectPaths.map((p) => toComparable(p, platform)));
  const selectedProjects = projects.filter(
    ({ key }) => selectedKeys === null || selectedKeys.has(key),
  );
  const selectedPluginProjects = pluginProjects.filter(
    ({ key }) => selectedKeys === null || selectedKeys.has(key),
  );
  const hasNestedProjectIn = (
    ownerPath: string,
    ownerKey: string,
    dirName: string,
  ): boolean => {
    const dirKey = toComparable(api.join(ownerPath, dirName), platform);
    return (
      projects.some(
        (entry) =>
          entry.key !== ownerKey && isSameOrInside(entry.key, dirKey, platform),
      ) ||
      pluginProjects.some(
        (entry) =>
          entry.key !== ownerKey && isSameOrInside(entry.key, dirKey, platform),
      )
    );
  };
  const candidates: ICleanupCandidate[] = [];
  const isOrdinaryDirectory = async (p: string): Promise<boolean> => {
    try {
      const stats = await fs.lstat(p);
      signal.throwIfAborted();
      return stats.isDirectory() && !stats.isSymbolicLink();
    } catch {
      signal.throwIfAborted();
      return false;
    }
  };

  const wantCaches = kinds.has('build_cache');
  const wantOutputs = kinds.has('build_output');
  const wantPluginCleanup =
    kinds.has('plugin_cleanup') && pluginCleanupTargets.length > 0;

  for (const { project, key: projKey } of selectedProjects) {
    signal.throwIfAborted();
    if (
      kinds.has('node_modules') &&
      (await isOrdinaryDirectory(project.nodeModules.path))
    ) {
      candidates.push({
        path: project.nodeModules.path,
        kind: 'node_modules',
        ownerPath: project.path,
        frameworkVerified: null,
        trackedCheck: null,
      });
    }
    if (!wantCaches && !wantOutputs && !wantPluginCleanup) continue;
    let entries: IFileOpsDirent[];
    try {
      entries = await fs.readdir(project.path);
      signal.throwIfAborted();
    } catch {
      signal.throwIfAborted();
      continue;
    }
    const dirEntries = entries.filter(
      (entry) => entry.isDirectory() && !entry.isSymbolicLink(),
    );
    // Retain the name on disk (including casing), sorted by approved policy order.
    const orderedCaches = wantCaches
      ? BUILD_CACHE_DIR_NAMES.flatMap((name) =>
          dirEntries
            .filter(
              (entry) => matchBuildCacheName(entry.name, platform) === name,
            )
            .map((entry) => ({ name: entry.name, cacheName: name })),
        )
      : [];
    const hasNestedProject = (dirName: string): boolean =>
      hasNestedProjectIn(project.path, projKey, dirName);
    const orderedOutputs = wantOutputs
      ? BUILD_OUTPUT_DIR_NAMES.flatMap((name) =>
          dirEntries
            .filter(
              (entry) =>
                matchBuildOutputName(entry.name, platform) === name &&
                !hasNestedProject(entry.name),
            )
            .map((entry) => ({ name: entry.name })),
        )
      : [];
    const ownerEcosystems = [
      'node',
      ...(project.detectedEcosystems?.map((eco) => eco.ecosystem) ?? []),
    ];
    const orderedPluginCleanup = wantPluginCleanup
      ? dirEntries
          .filter(
            (entry) =>
              !hasNestedProject(entry.name) &&
              matchPluginCleanupFolder(
                entry.name,
                ownerEcosystems,
                pluginCleanupTargets,
                platform,
              ) !== null,
          )
          .map((entry) => ({ name: entry.name }))
      : [];
    const trackedLookupNames = [
      ...new Set([
        ...orderedCaches.map((entry) => entry.name),
        ...orderedOutputs.map((entry) => entry.name),
        ...orderedPluginCleanup.map((entry) => entry.name),
      ]),
    ];
    if (trackedLookupNames.length === 0) continue;
    const tracked = await git.trackedNames(
      project.path,
      trackedLookupNames,
      signal,
    );
    signal.throwIfAborted();
    const excludedKeys = new Set(
      tracked.state === 'ok'
        ? tracked.tracked.map((name) => toComparable(name, platform))
        : [],
    );

    if (orderedCaches.length > 0) {
      const remainingCaches: Array<
        (typeof orderedCaches)[number] & {
          trackedCheck: ICleanupCandidate['trackedCheck'];
        }
      > = [];
      for (const entry of orderedCaches) {
        if (excludedKeys.has(toComparable(entry.name, platform))) continue;
        const marker = await checkCacheGitMarker(
          api.join(project.path, entry.name),
          deps,
        );
        signal.throwIfAborted();
        if (marker === 'present') continue;
        remainingCaches.push({
          ...entry,
          trackedCheck:
            marker === 'unknown'
              ? 'unknown'
              : tracked.state === 'ok'
                ? 'clean'
                : tracked.state,
        });
      }
      if (remainingCaches.length > 0) {
        const frameworks = await verifyFrameworks(
          project.path,
          remainingCaches.map((entry) => entry.cacheName),
          deps,
        );
        for (const entry of remainingCaches) {
          candidates.push({
            path: api.join(project.path, entry.name),
            kind: 'build_cache',
            ownerPath: project.path,
            frameworkVerified: frameworks.get(entry.cacheName)!,
            trackedCheck: entry.trackedCheck,
          });
        }
      }
    }

    // Opt-in build_output is only emitted when git explicitly confirms the folder is untracked.
    if (orderedOutputs.length > 0 && tracked.state === 'ok') {
      for (const entry of orderedOutputs) {
        if (excludedKeys.has(toComparable(entry.name, platform))) continue;
        const marker = await checkCacheGitMarker(
          api.join(project.path, entry.name),
          deps,
        );
        signal.throwIfAborted();
        if (marker !== 'absent') continue;
        candidates.push({
          path: api.join(project.path, entry.name),
          kind: 'build_output',
          ownerPath: project.path,
          frameworkVerified: null,
          trackedCheck: 'clean',
        });
      }
    }

    if (orderedPluginCleanup.length > 0) {
      for (const entry of orderedPluginCleanup) {
        if (excludedKeys.has(toComparable(entry.name, platform))) continue;
        const marker = await checkCacheGitMarker(
          api.join(project.path, entry.name),
          deps,
        );
        signal.throwIfAborted();
        if (marker === 'present') continue;
        candidates.push({
          path: api.join(project.path, entry.name),
          kind: 'plugin_cleanup',
          ownerPath: project.path,
          frameworkVerified: null,
          trackedCheck:
            marker === 'unknown'
              ? 'unknown'
              : tracked.state === 'ok'
                ? 'clean'
                : tracked.state,
        });
      }
    }
  }

  if (wantPluginCleanup) {
    for (const {
      project: pluginProject,
      key: pluginKey,
    } of selectedPluginProjects) {
      signal.throwIfAborted();
      let entries: IFileOpsDirent[];
      try {
        entries = await fs.readdir(pluginProject.path);
        signal.throwIfAborted();
      } catch {
        signal.throwIfAborted();
        continue;
      }
      const pluginEcosystems = pluginProject.ecosystems.map(
        (eco) => eco.ecosystem,
      );
      const matched = entries.filter(
        (entry) =>
          entry.isDirectory() &&
          !entry.isSymbolicLink() &&
          !hasNestedProjectIn(pluginProject.path, pluginKey, entry.name) &&
          matchPluginCleanupFolder(
            entry.name,
            pluginEcosystems,
            pluginCleanupTargets,
            platform,
          ) !== null,
      );
      if (matched.length === 0) continue;
      const tracked = await git.trackedNames(
        pluginProject.path,
        matched.map((entry) => entry.name),
        signal,
      );
      signal.throwIfAborted();
      const excludedKeys = new Set(
        tracked.state === 'ok'
          ? tracked.tracked.map((name) => toComparable(name, platform))
          : [],
      );
      for (const entry of matched) {
        if (excludedKeys.has(toComparable(entry.name, platform))) continue;
        const marker = await checkCacheGitMarker(
          api.join(pluginProject.path, entry.name),
          deps,
        );
        signal.throwIfAborted();
        if (marker === 'present') continue;
        candidates.push({
          path: api.join(pluginProject.path, entry.name),
          kind: 'plugin_cleanup',
          ownerPath: pluginProject.path,
          frameworkVerified: null,
          trackedCheck:
            marker === 'unknown'
              ? 'unknown'
              : tracked.state === 'ok'
                ? 'clean'
                : tracked.state,
        });
      }
    }
  }

  if (kinds.has('orphan_node_modules')) {
    for (const orphan of scan.orphanNodeModules) {
      signal.throwIfAborted();
      const key = toComparable(orphan.path, platform);
      if (
        selectedKeys !== null &&
        !selectedProjects.some((entry) =>
          isSameOrInside(key, entry.key, platform),
        )
      )
        continue;
      if (!(await isOrdinaryDirectory(orphan.path))) continue;
      try {
        await fs.lstat(api.join(api.dirname(orphan.path), 'package.json'));
        signal.throwIfAborted();
        continue;
      } catch (error) {
        signal.throwIfAborted();
        const code =
          error !== null && typeof error === 'object' && 'code' in error
            ? error.code
            : undefined;
        if (code !== 'ENOENT' && code !== 'ENOTDIR') continue;
      }
      // Ownership is based on the full scan, even if only an ancestor was selected.
      let owner: (typeof projects)[number] | undefined;
      for (const entry of projects) {
        if (
          isSameOrInside(key, entry.key, platform) &&
          (!owner || entry.key.length > owner.key.length)
        )
          owner = entry;
      }
      candidates.push({
        path: orphan.path,
        kind: 'orphan_node_modules',
        ownerPath: owner?.project.path ?? null,
        frameworkVerified: null,
        trackedCheck: null,
      });
    }
  }
  return candidates;
}

/** Verify all cache names for an owner with one manifest read. */
export async function verifyFrameworks(
  projectPath: string,
  cacheNames: readonly BuildCacheDirName[],
  deps: Pick<ICleanupDiscoveryDeps, 'platform' | 'fs' | 'signal'>,
): Promise<Map<BuildCacheDirName, boolean>> {
  const { platform, fs, signal } = deps;
  const dependencyNames = new Set<string>();
  try {
    const content = await fs.readFile(
      pathApi(platform).join(projectPath, 'package.json'),
    );
    signal.throwIfAborted();
    const manifest: unknown = JSON.parse(content.replace(/^\uFEFF/, ''));
    if (isRecord(manifest)) {
      for (const section of [manifest.dependencies, manifest.devDependencies]) {
        if (isRecord(section))
          for (const name of Object.keys(section)) dependencyNames.add(name);
      }
    }
  } catch {
    signal.throwIfAborted();
    // An unreadable or malformed manifest leaves each candidate unverified.
  }
  return new Map(
    cacheNames.map((cacheName) => [
      cacheName,
      FRAMEWORK_MARKERS[cacheName].some((marker) =>
        marker.endsWith('-*')
          ? [...dependencyNames].some((name) =>
              name.startsWith(marker.slice(0, -1)),
            )
          : dependencyNames.has(marker),
      ),
    ]),
  );
}

// JSON.parse can also produce arrays and primitives; only object maps contain dependencies.
const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
