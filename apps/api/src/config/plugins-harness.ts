import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathApi, toPathPlatform } from '@/common/utils/path.util';
import type { PathPlatform } from '@/common/utils/path.util';
import defaultPluginsHarnessJson from '@/config/plugins-harness.config.json';
import { findPackageRoot } from '@/core/app-paths/app-paths.util';

export const PLUGINS_HARNESS_ENV_KEY = 'PKGSTEWARD_PLUGINS_HARNESS_DIR';

export interface IPluginsHarnessConfig {
  readonly defaultHarnessRelativeDir: string;
  readonly catalogFileName: string;
  readonly schemaRelativePath: string;
  readonly maxLocalDirectoryFiles: number;
}

export const DEFAULT_PLUGINS_HARNESS_CONFIG: IPluginsHarnessConfig =
  Object.freeze({
    defaultHarnessRelativeDir:
      defaultPluginsHarnessJson.defaultHarnessRelativeDir,
    catalogFileName: defaultPluginsHarnessJson.catalogFileName,
    schemaRelativePath: defaultPluginsHarnessJson.schemaRelativePath,
    maxLocalDirectoryFiles: Number(
      defaultPluginsHarnessJson.maxLocalDirectoryFiles,
    ),
  });

const nonBlank = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;

export function findWorkspaceSiblingPluginsDir(
  fromDir: string = __dirname,
  exists: (filePath: string) => boolean = existsSync,
): string | null {
  try {
    const apiRoot = findPackageRoot(fromDir, exists);
    const appsDir = dirname(apiRoot);
    const candidate = join(appsDir, 'plugins');
    if (
      exists(join(candidate, DEFAULT_PLUGINS_HARNESS_CONFIG.catalogFileName))
    ) {
      return candidate;
    }
  } catch {
    // Package root unavailable in isolated synthetic test paths.
  }
  return null;
}

export interface IResolvePluginsHarnessDirInput {
  settingsHarnessDir?: string | null;
  envHarnessDir?: string | null;
  appRootDir?: string | null;
  sourceCheckoutDir?: string | null;
  siblingFallbackDir?: string | null;
  platform?: PathPlatform;
  exists?: (filePath: string) => boolean;
}

export function resolvePluginsHarnessDir({
  settingsHarnessDir,
  envHarnessDir,
  appRootDir,
  sourceCheckoutDir,
  siblingFallbackDir,
  platform = toPathPlatform(),
  exists = existsSync,
}: IResolvePluginsHarnessDirInput): string | null {
  const api = pathApi(platform);
  const catalogName = DEFAULT_PLUGINS_HARNESS_CONFIG.catalogFileName;

  const settingsOverride = nonBlank(settingsHarnessDir);
  if (settingsOverride !== undefined) {
    return api.resolve(settingsOverride);
  }

  const envOverride = nonBlank(envHarnessDir);
  if (envOverride !== undefined) {
    return api.resolve(envOverride);
  }

  const relSegments =
    DEFAULT_PLUGINS_HARNESS_CONFIG.defaultHarnessRelativeDir.split('/');
  const rootBases = [sourceCheckoutDir, appRootDir].filter(
    (item): item is string => typeof item === 'string' && item.trim() !== '',
  );
  for (const base of rootBases) {
    const resolvedBase = api.resolve(base);
    const candidate = api.join(resolvedBase, ...relSegments);
    if (exists(api.join(candidate, catalogName))) {
      return candidate;
    }
    const packagedCandidate = api.join(resolvedBase, 'plugins');
    if (exists(api.join(packagedCandidate, catalogName))) {
      return packagedCandidate;
    }
  }

  if (siblingFallbackDir !== null) {
    const fallback =
      siblingFallbackDir ?? findWorkspaceSiblingPluginsDir(__dirname, exists);
    if (fallback && exists(api.join(fallback, catalogName))) {
      return api.resolve(fallback);
    }
  }

  return null;
}
