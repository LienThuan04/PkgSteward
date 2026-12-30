import { randomUUID } from 'node:crypto';
import type { Stats } from 'node:fs';
import {
  cp,
  lstat,
  mkdir,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { ValidationException } from '@/common/exceptions/app.exception';
import {
  isSameOrInside,
  toComparable,
  toPathPlatform,
  type PathPlatform,
} from '@/common/utils/path.util';
import { PKGSTEWARD_DEFAULTS } from '@/config/pkgsteward-defaults';
import { DEFAULT_PLUGINS_HARNESS_CONFIG } from '@/config/settings/plugins-harness';
import {
  MAX_PLUGIN_MANIFEST_BYTES,
  PLUGIN_CAPABILITIES,
  PLUGIN_ID_REGEX,
  PLUGIN_MANIFEST_FILENAMES,
  type IInvalidPluginManifest,
  type IPluginManifest,
  type PluginManifestFormat,
} from '@/core/plugins/plugin-catalog.types';
import {
  comparePluginSemver,
  normalizeStandardPluginManifest,
  sanitizeRelativeAssetRef,
} from '@/plugins/validation/plugin-manifest.validator';
import {
  MAX_PLUGIN_UNCOMPRESSED_BYTES,
  sanitizeArchiveEntryPath,
  type IExtractedArchiveFile,
} from '@/plugins/storage/safe-archive.util';

export const PLUGIN_INSTALL_MARKER_FILE =
  PKGSTEWARD_DEFAULTS.pluginsHarness.installMarkerFileName;

const IGNORED_DIR_ENTRIES = new Set([
  '.git',
  '.svn',
  'node_modules',
  '.ds_store',
  'thumbs.db',
  PLUGIN_INSTALL_MARKER_FILE,
]);
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export interface IHarnCatalogPackage {
  id: string;
  packageDir: string;
  absDir: string;
  defaultPreinstalled: boolean;
  featured: boolean;
  format: PluginManifestFormat;
  manifest: IPluginManifest;
  files: IExtractedArchiveFile[];
  totalBytes: number;
}

export interface ILoadedHarnessCatalog {
  harnessDir: string | null;
  packages: IHarnCatalogPackage[];
  errors: IInvalidPluginManifest[];
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const assertSafeJsonDeep = (value: unknown, scope: string, depth = 0): void => {
  if (depth > 12 || value === null || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    value.forEach((item, index) =>
      assertSafeJsonDeep(item, `${scope}[${index}]`, depth + 1),
    );
    return;
  }
  for (const key of Object.getOwnPropertyNames(value)) {
    if (FORBIDDEN_KEYS.has(key)) {
      throw new ValidationException(`Forbidden key "${key}" in ${scope}`);
    }
    assertSafeJsonDeep(
      (value as Record<string, unknown>)[key],
      `${scope}.${key}`,
      depth + 1,
    );
  }
};

export const isPathStrictlyInside = (
  child: string,
  parent: string,
  platform: PathPlatform,
): boolean => {
  const childComp = toComparable(child, platform);
  const parentComp = toComparable(parent, platform);
  return (
    childComp !== parentComp && isSameOrInside(childComp, parentComp, platform)
  );
};

export async function collectPluginDirectoryFiles(
  dirReal: string,
  platform: PathPlatform = toPathPlatform(),
  maxFiles = DEFAULT_PLUGINS_HARNESS_CONFIG.maxLocalDirectoryFiles,
): Promise<{ files: IExtractedArchiveFile[]; totalBytes: number }> {
  const canonicalRoot = await realpath(dirReal);
  const rootComparable = toComparable(canonicalRoot, platform);
  const files: IExtractedArchiveFile[] = [];
  let totalBytes = 0;

  const walk = async (currentDir: string, prefix: string): Promise<void> => {
    const entries = (await readdir(currentDir, { withFileTypes: true })).sort(
      (a, b) => a.name.localeCompare(b.name, 'en'),
    );
    for (const entry of entries) {
      if (IGNORED_DIR_ENTRIES.has(entry.name.toLowerCase())) continue;
      const absPath = join(currentDir, entry.name);
      const st = await lstat(absPath);
      if (st.isSymbolicLink()) {
        throw new ValidationException(
          `Plugin folder contains forbidden symbolic link "${prefix ? `${prefix}/` : ''}${entry.name}"`,
        );
      }
      const realEntry = await realpath(absPath);
      const entryComparable = toComparable(realEntry, platform);
      if (
        entryComparable === rootComparable ||
        !isSameOrInside(entryComparable, rootComparable, platform)
      ) {
        throw new ValidationException(
          `Plugin entry "${entry.name}" resolves outside plugin folder`,
        );
      }

      const relRaw = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (st.isDirectory()) {
        await walk(realEntry, relRaw);
        continue;
      }
      if (!st.isFile()) {
        throw new ValidationException(
          `Unsupported non-regular file "${relRaw}" inside plugin folder`,
        );
      }
      if (files.length >= maxFiles) {
        throw new ValidationException(
          `Plugin directory exceeds maximum of ${maxFiles} files`,
        );
      }
      totalBytes += st.size;
      if (totalBytes > MAX_PLUGIN_UNCOMPRESSED_BYTES) {
        throw new ValidationException(
          `Plugin directory exceeds ${MAX_PLUGIN_UNCOMPRESSED_BYTES} bytes limit`,
        );
      }
      const content = await readFile(realEntry);
      if (
        totalBytes - st.size + content.length >
        MAX_PLUGIN_UNCOMPRESSED_BYTES
      ) {
        throw new ValidationException(
          `Plugin directory exceeds ${MAX_PLUGIN_UNCOMPRESSED_BYTES} bytes limit`,
        );
      }
      totalBytes = totalBytes - st.size + content.length;
      const cleanRel = sanitizeArchiveEntryPath(relRaw);
      files.push({ relativePath: cleanRel, content });
    }
  };

  await walk(canonicalRoot, '');
  return { files, totalBytes };
}

export async function loadBundledHarnessCatalog(
  harnessDir: string | null,
  platform: PathPlatform = toPathPlatform(),
): Promise<ILoadedHarnessCatalog> {
  if (!harnessDir) {
    return { harnessDir: null, packages: [], errors: [] };
  }

  let harnessReal: string;
  try {
    const st = await lstat(harnessDir);
    if (st.isSymbolicLink() || !st.isDirectory()) {
      return {
        harnessDir,
        packages: [],
        errors: [
          {
            directoryName: '.',
            manifestPath: harnessDir,
            error: 'Plugins harness path must be a non-symlink directory',
          },
        ],
      };
    }
    harnessReal = await realpath(harnessDir);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') {
      return { harnessDir, packages: [], errors: [] };
    }
    return {
      harnessDir,
      packages: [],
      errors: [
        {
          directoryName: '.',
          manifestPath: harnessDir,
          error: `Cannot inspect plugins harness directory: ${(error as Error).message}`,
        },
      ],
    };
  }

  const catalogPath = join(
    harnessReal,
    DEFAULT_PLUGINS_HARNESS_CONFIG.catalogFileName,
  );
  let parsedCatalog: unknown;
  try {
    const catalogStat = await lstat(catalogPath);
    if (catalogStat.isSymbolicLink() || !catalogStat.isFile()) {
      throw new Error('Catalog file must be a regular non-symlink file');
    }
    if (catalogStat.size > MAX_PLUGIN_MANIFEST_BYTES) {
      throw new Error(`Catalog exceeds ${MAX_PLUGIN_MANIFEST_BYTES} bytes`);
    }
    const rawCatalog = await readFile(catalogPath, 'utf8');
    parsedCatalog = JSON.parse(rawCatalog.replace(/^\uFEFF/, '')) as unknown;
    assertSafeJsonDeep(parsedCatalog, 'catalog.json');
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') {
      return { harnessDir: harnessReal, packages: [], errors: [] };
    }
    return {
      harnessDir: harnessReal,
      packages: [],
      errors: [
        {
          directoryName: '.',
          manifestPath: catalogPath,
          error: `Invalid catalog.json: ${(error as Error).message}`,
        },
      ],
    };
  }

  if (
    !isRecord(parsedCatalog) ||
    parsedCatalog.schemaVersion !== 1 ||
    !Array.isArray(parsedCatalog.packages)
  ) {
    return {
      harnessDir: harnessReal,
      packages: [],
      errors: [
        {
          directoryName: '.',
          manifestPath: catalogPath,
          error: 'catalog.json must declare schemaVersion: 1 and packages[]',
        },
      ],
    };
  }

  const packages: IHarnCatalogPackage[] = [];
  const errors: IInvalidPluginManifest[] = [];
  const seenIds = new Set<string>();

  for (const item of parsedCatalog.packages.slice(0, 100)) {
    if (
      !isRecord(item) ||
      typeof item.id !== 'string' ||
      !PLUGIN_ID_REGEX.test(item.id)
    ) {
      errors.push({
        directoryName: '.',
        manifestPath: catalogPath,
        error: `Invalid package id "${String((item as { id?: unknown })?.id)}" in catalog.json`,
      });
      continue;
    }
    if (seenIds.has(item.id)) {
      errors.push({
        directoryName: item.id,
        manifestPath: catalogPath,
        error: `Duplicate package id "${item.id}" in catalog.json`,
      });
      continue;
    }
    seenIds.add(item.id);

    try {
      const relDir = sanitizeRelativeAssetRef(item.packageDir, 'packageDir');
      const pkgDir = resolve(harnessReal, ...relDir.split('/'));
      const pkgStat = await lstat(pkgDir);
      if (pkgStat.isSymbolicLink() || !pkgStat.isDirectory()) {
        throw new Error(
          'Catalog package folder must be a real non-symlink directory',
        );
      }
      const pkgReal = await realpath(pkgDir);
      if (!isPathStrictlyInside(pkgReal, harnessReal, platform)) {
        throw new Error('Catalog package escapes harness directory');
      }

      const { files, totalBytes } = await collectPluginDirectoryFiles(
        pkgReal,
        platform,
      );

      let chosenFormat: PluginManifestFormat | null = null;
      let manifestFile: IExtractedArchiveFile | undefined;
      for (const fmt of PLUGIN_MANIFEST_FILENAMES) {
        const hit = files.find((f) => f.relativePath.toLowerCase() === fmt);
        if (hit) {
          chosenFormat = fmt;
          manifestFile = hit;
          break;
        }
      }
      if (!chosenFormat || !manifestFile) {
        throw new Error(
          `Catalog package "${item.id}" contains no supported plugin manifest`,
        );
      }

      const manifestRaw = JSON.parse(
        manifestFile.content.toString('utf8').replace(/^\uFEFF/, ''),
      ) as unknown;
      const manifest = normalizeStandardPluginManifest(
        chosenFormat,
        manifestRaw,
        item.id,
      );
      if (manifest.id !== item.id) {
        throw new Error(
          `Catalog id "${item.id}" mismatches manifest id "${manifest.id}"`,
        );
      }
      if (manifest.entry?.file) {
        const entryExists = files.some(
          (f) =>
            f.relativePath.toLowerCase() ===
            manifest.entry!.file!.toLowerCase(),
        );
        if (!entryExists) {
          throw new Error(
            `Manifest declares missing entry file "${manifest.entry.file}"`,
          );
        }
      }

      packages.push({
        id: item.id,
        packageDir: relDir,
        absDir: pkgReal,
        defaultPreinstalled: item.defaultPreinstalled === true,
        featured: item.featured === true,
        format: chosenFormat,
        manifest,
        files,
        totalBytes,
      });
    } catch (error) {
      errors.push({
        directoryName: item.id,
        manifestPath: catalogPath,
        error: (error as Error).message,
      });
    }
  }

  return {
    harnessDir: harnessReal,
    packages,
    errors,
  };
}

async function readInstalledPreinstallState(pluginFolder: string): Promise<{
  exists: boolean;
  preinstalled: boolean;
  author: string | null;
  version: string | null;
}> {
  let folderStat: Pick<Stats, 'isDirectory' | 'isSymbolicLink'>;
  try {
    folderStat = await lstat(pluginFolder);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return {
        exists: false,
        preinstalled: false,
        author: null,
        version: null,
      };
    }
    throw error;
  }
  if (folderStat.isSymbolicLink() || !folderStat.isDirectory()) {
    return { exists: true, preinstalled: false, author: null, version: null };
  }

  try {
    const markerRaw = await readFile(
      join(pluginFolder, PLUGIN_INSTALL_MARKER_FILE),
      'utf8',
    );
    const marker = JSON.parse(markerRaw.replace(/^\uFEFF/, '')) as unknown;
    const isPreinstalled =
      isRecord(marker) &&
      (marker.preinstalled === true || marker.sourceKind === 'preinstalled');

    let foundManifest: Record<string, unknown> | null = null;
    for (const fmt of PLUGIN_MANIFEST_FILENAMES) {
      try {
        const raw = await readFile(join(pluginFolder, fmt), 'utf8');
        const parsed = JSON.parse(raw.replace(/^\uFEFF/, '')) as unknown;
        if (isRecord(parsed)) {
          foundManifest = parsed;
          break;
        }
      } catch {
        // Check next format
      }
    }
    return {
      exists: true,
      preinstalled: isPreinstalled,
      author:
        foundManifest && typeof foundManifest.author === 'string'
          ? foundManifest.author
          : null,
      version:
        foundManifest && typeof foundManifest.version === 'string'
          ? foundManifest.version
          : null,
    };
  } catch {
    return { exists: true, preinstalled: false, author: null, version: null };
  }
}

async function installCatalogPackageAtomic(
  pluginsDir: string,
  pkg: Pick<IHarnCatalogPackage, 'id' | 'files'>,
  preserveAssets: boolean,
  platform: PathPlatform,
): Promise<void> {
  await mkdir(pluginsDir, { recursive: true });
  const targetDir = join(pluginsDir, pkg.id);
  const stagingDir = join(pluginsDir, `.staging-${randomUUID()}`);
  const backupDir = join(pluginsDir, `.backup-${randomUUID()}`);
  let hasBackup = false;

  try {
    await mkdir(stagingDir, { recursive: true });
    for (const file of pkg.files) {
      const cleanRel = sanitizeArchiveEntryPath(file.relativePath);
      const dest = resolve(stagingDir, ...cleanRel.split('/'));
      if (!isPathStrictlyInside(dest, stagingDir, platform)) {
        throw new ValidationException(`Unsafe relative path "${cleanRel}"`);
      }
      await mkdir(dirname(dest), { recursive: true });
      await writeFile(dest, file.content);
    }

    if (preserveAssets) {
      const assetsSrc = join(targetDir, 'assets');
      try {
        const assetsStat = await lstat(assetsSrc);
        if (!assetsStat.isSymbolicLink() && assetsStat.isDirectory()) {
          await cp(assetsSrc, join(stagingDir, 'assets'), { recursive: true });
        }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
          throw error;
        }
      }
    }

    await writeFile(
      join(stagingDir, PLUGIN_INSTALL_MARKER_FILE),
      `${JSON.stringify(
        {
          preinstalled: true,
          sourceKind: 'preinstalled',
          installedAt: new Date().toISOString(),
        },
        null,
        2,
      )}\n`,
      'utf8',
    );

    try {
      const existingStat = await lstat(targetDir);
      if (existingStat.isSymbolicLink() || !existingStat.isDirectory()) {
        throw new ValidationException(
          'Existing plugin directory must be a real non-symlink folder',
        );
      }
      await rename(targetDir, backupDir);
      hasBackup = true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw error;
      }
    }

    await rename(stagingDir, targetDir);
    if (hasBackup) {
      await rm(backupDir, { recursive: true, force: true }).catch(
        () => undefined,
      );
    }
  } catch (error) {
    if (hasBackup) {
      await rename(backupDir, targetDir).catch(() => undefined);
    }
    await rm(stagingDir, { recursive: true, force: true }).catch(
      () => undefined,
    );
    throw error;
  }
}

export async function syncPreinstalledCatalogPlugins(options: {
  harnessDir: string | null;
  pluginsDir: string;
  removedPreinstalled: readonly string[];
  platform?: PathPlatform;
}): Promise<{
  installed: string[];
  upgraded: string[];
  catalogLoaded: boolean;
}> {
  const platform = options.platform ?? toPathPlatform();
  const loaded = await loadBundledHarnessCatalog(options.harnessDir, platform);
  const defaultPackages = loaded.packages.filter((p) => p.defaultPreinstalled);

  if (defaultPackages.length === 0) {
    return { installed: [], upgraded: [], catalogLoaded: false };
  }

  const installed: string[] = [];
  const upgraded: string[] = [];

  for (const pkg of defaultPackages) {
    if (options.removedPreinstalled.includes(pkg.id)) continue;
    const pluginFolder = join(options.pluginsDir, pkg.id);
    const current = await readInstalledPreinstallState(pluginFolder);
    if (!current.exists) {
      await installCatalogPackageAtomic(
        options.pluginsDir,
        pkg,
        false,
        platform,
      );
      installed.push(pkg.id);
      continue;
    }
    const shouldUpgrade =
      current.preinstalled &&
      current.author === 'PkgSteward' &&
      current.version !== null &&
      comparePluginSemver(current.version, pkg.manifest.version) < 0;
    if (shouldUpgrade) {
      await installCatalogPackageAtomic(
        options.pluginsDir,
        pkg,
        true,
        platform,
      );
      upgraded.push(pkg.id);
    }
  }

  return { installed, upgraded, catalogLoaded: true };
}

export const ALL_SCHEMA_READY_CAPABILITIES = new Set<string>(
  PLUGIN_CAPABILITIES,
);
