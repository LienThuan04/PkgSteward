import { posix } from 'node:path';
import * as semver from 'semver';
import { AppException } from '@/common/exceptions/app.exception';
import { isSameOrInside } from '@/common/utils/path.util';
import { jsonDepthWithinLimit } from '@/common/utils/structured-data.util';
import type { IRunnerFs } from '@/core/toolchain/interfaces/toolchain.types';
import { readRunnerFile } from '@/core/toolchain/tool/runner-tool';
import type { IGlobalInventoryResult } from '@/global-packages/discovery/global-inventory';
import {
  readGlobalDirectory,
  type IGlobalDirectoryAccess,
} from '@/global-packages/discovery/global-location';
import type {
  IGlobalBinOwner,
  IGlobalPackageFacts,
  IGlobalResolvedLocation,
} from '@/global-packages/interfaces/global-packages.runtime';
import type {
  IGlobalBin,
  IGlobalPackage,
} from '@/global-packages/interfaces/global-packages.types';
import {
  isGlobalPackageName,
  isGlobalProtectedPackageName,
  normalizeGlobalBins,
} from '@/global-packages/policy/global-policy';
import { createHash } from 'node:crypto';

const MANIFEST_LIMIT_BYTES = 1024 * 1024;
const DIRECTORY_ENTRY_LIMIT = 2_000;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isMissing = (error: unknown): boolean =>
  isRecord(error) && error.code === 'ENOENT';

async function assertOptionalRegularDir(
  dirPath: string,
  fs: IRunnerFs,
  signal: AbortSignal,
): Promise<string | null> {
  const resolved = posix.resolve(dirPath);
  try {
    const stat = await fs.lstat(resolved);
    signal.throwIfAborted();
    if (stat.isSymbolicLink() || !stat.isDirectory?.()) {
      throw new AppException(
        409,
        'Global directory must not be a symlink',
        'CONFLICT',
        {
          reason: 'LOCATION_AMBIGUOUS',
        },
      );
    }
    const real = posix.resolve(await fs.realpath(resolved));
    signal.throwIfAborted();
    if (real !== resolved) {
      throw new AppException(
        409,
        'Global directory resolved ambiguously',
        'CONFLICT',
        {
          reason: 'LOCATION_AMBIGUOUS',
        },
      );
    }
    return real;
  } catch (error) {
    signal.throwIfAborted();
    if (isMissing(error)) return null;
    throw error;
  }
}

async function collectPackageDirs(
  globalRoot: string,
  fs: IRunnerFs & Partial<IGlobalDirectoryAccess>,
  signal: AbortSignal,
): Promise<
  {
    packageName: string;
    path: string;
    truncated: boolean;
    virtualStore: string;
  }[]
> {
  const verifiedRoot = await assertOptionalRegularDir(globalRoot, fs, signal);
  if (!verifiedRoot) return [];

  const rootNames = await readGlobalDirectory(fs, verifiedRoot, signal);
  const truncated = rootNames.length > DIRECTORY_ENTRY_LIMIT;
  const virtualStore = posix.join(verifiedRoot, '.pnpm');

  const results: {
    packageName: string;
    path: string;
    truncated: boolean;
    virtualStore: string;
  }[] = [];
  for (const name of rootNames.slice(0, DIRECTORY_ENTRY_LIMIT)) {
    signal.throwIfAborted();
    if (name.startsWith('.')) continue;
    const entryPath = posix.join(verifiedRoot, name);
    if (name.startsWith('@')) {
      try {
        const scopeStat = await fs.lstat(entryPath);
        if (scopeStat.isSymbolicLink() || !scopeStat.isDirectory?.()) continue;
        const scopedNames = await readGlobalDirectory(fs, entryPath, signal);
        for (const child of scopedNames.slice(0, DIRECTORY_ENTRY_LIMIT)) {
          if (child.startsWith('.')) continue;
          const fullName = `${name}/${child}`;
          if (!isGlobalPackageName(fullName)) continue;
          results.push({
            packageName: fullName,
            path: posix.join(entryPath, child),
            truncated,
            virtualStore,
          });
        }
      } catch {
        continue;
      }
      continue;
    }
    if (!isGlobalPackageName(name)) continue;
    results.push({
      packageName: name,
      path: entryPath,
      truncated,
      virtualStore,
    });
  }
  return results;
}

async function collectPnpmV11PackageDirs(
  globalRoot: string,
  fs: IRunnerFs & Partial<IGlobalDirectoryAccess>,
  signal: AbortSignal,
): Promise<
  {
    packageName: string;
    path: string;
    truncated: boolean;
    virtualStore: string;
  }[]
> {
  const verifiedRoot = await assertOptionalRegularDir(globalRoot, fs, signal);
  if (!verifiedRoot) return [];

  const installBuckets = await readGlobalDirectory(fs, verifiedRoot, signal);
  const truncated = installBuckets.length > DIRECTORY_ENTRY_LIMIT;
  const results: {
    packageName: string;
    path: string;
    truncated: boolean;
    virtualStore: string;
  }[] = [];

  for (const bucket of installBuckets.slice(0, DIRECTORY_ENTRY_LIMIT)) {
    signal.throwIfAborted();
    if (bucket.startsWith('.')) continue;
    const bucketPath = posix.join(verifiedRoot, bucket);
    try {
      const bucketStat = await fs.lstat(bucketPath);
      if (bucketStat.isSymbolicLink() || !bucketStat.isDirectory?.()) continue;
      const installNm = posix.join(bucketPath, 'node_modules');
      const bucketEntries = await collectPackageDirs(installNm, fs, signal);
      for (const entry of bucketEntries) {
        results.push({ ...entry, truncated: entry.truncated || truncated });
      }
    } catch {
      continue;
    }
  }
  return results;
}

/**
 * Reads installed POSIX global packages and bin ownership using filesystem
 * boundary checks (external symlinks are marked `linked`, while pnpm internal
 * `.pnpm` store links are resolved strictly within `globalRoot/.pnpm`).
 */
export async function readPosixGlobalInventory(
  location: IGlobalResolvedLocation,
  deps: {
    fs: IRunnerFs & Partial<IGlobalDirectoryAccess>;
    environment: Readonly<NodeJS.ProcessEnv>;
    signal: AbortSignal;
  },
): Promise<IGlobalInventoryResult> {
  const { fs, signal } = deps;
  signal.throwIfAborted();
  if (!location.posix) {
    throw new AppException(
      409,
      'POSIX location metadata is required',
      'CONFLICT',
      {
        reason: 'CONFIG_UNSUPPORTED',
      },
    );
  }

  const globalRoot = posix.resolve(location.globalRoot);
  const isPnpmV11Layout =
    location.manager === 'pnpm' && posix.basename(globalRoot) === 'v11';
  const dirs = isPnpmV11Layout
    ? await collectPnpmV11PackageDirs(globalRoot, fs, signal)
    : await collectPackageDirs(globalRoot, fs, signal);
  const packages: IGlobalPackage[] = [];
  const facts: IGlobalPackageFacts[] = [];
  const resolvedPackageRoots = new Map<string, string>();

  for (const entry of dirs) {
    signal.throwIfAborted();
    try {
      const stat = await fs.lstat(entry.path);
      signal.throwIfAborted();
      let targetDir = entry.path;

      if (stat.isSymbolicLink()) {
        if (location.manager === 'pnpm') {
          let resolvedLink: string | null = null;
          try {
            resolvedLink = posix.resolve(await fs.realpath(entry.path));
          } catch {
            resolvedLink = null;
          }
          signal.throwIfAborted();
          if (
            resolvedLink &&
            isSameOrInside(resolvedLink, entry.virtualStore, 'posix')
          ) {
            const linkStat = await fs.lstat(resolvedLink);
            signal.throwIfAborted();
            if (!linkStat.isSymbolicLink() && linkStat.isDirectory?.()) {
              targetDir = resolvedLink;
            } else {
              packages.push({
                name: entry.packageName,
                version: '0.0.0',
                bins: [],
                status: 'linked',
                reason: 'LINKED_PACKAGE',
              });
              continue;
            }
          } else {
            packages.push({
              name: entry.packageName,
              version: '0.0.0',
              bins: [],
              status: 'linked',
              reason: 'LINKED_PACKAGE',
            });
            continue;
          }
        } else {
          packages.push({
            name: entry.packageName,
            version: '0.0.0',
            bins: [],
            status: 'linked',
            reason: 'LINKED_PACKAGE',
          });
          continue;
        }
      } else if (!stat.isDirectory?.()) {
        continue;
      }

      const manifestPath = posix.join(targetDir, 'package.json');
      const data = await readRunnerFile(
        manifestPath,
        MANIFEST_LIMIT_BYTES,
        fs,
        signal,
        'posix',
        { optional: true },
      );
      signal.throwIfAborted();
      if (!data || !jsonDepthWithinLimit(data.text)) {
        packages.push({
          name: entry.packageName,
          version: '0.0.0',
          bins: [],
          status: 'invalid',
          reason: 'INVENTORY_FAILED',
        });
        continue;
      }

      let raw: unknown;
      try {
        raw = JSON.parse(data.text);
      } catch {
        raw = null;
      }
      if (
        !isRecord(raw) ||
        raw.name !== entry.packageName ||
        typeof raw.version !== 'string' ||
        !semver.valid(raw.version)
      ) {
        packages.push({
          name: entry.packageName,
          version: '0.0.0',
          bins: [],
          status: 'invalid',
          reason: 'INVENTORY_FAILED',
        });
        continue;
      }

      let bins: IGlobalBin[];
      try {
        bins = normalizeGlobalBins(entry.packageName, raw.bin);
      } catch {
        packages.push({
          name: entry.packageName,
          version: raw.version,
          bins: [],
          status: 'invalid',
          reason: 'BIN_CONFLICT',
        });
        continue;
      }

      const isProtected =
        isGlobalProtectedPackageName(entry.packageName) ||
        location.protectedPaths.some((protectedPath) =>
          isSameOrInside(targetDir, protectedPath, 'posix'),
        );
      packages.push({
        name: entry.packageName,
        version: raw.version,
        bins,
        status: isProtected ? 'protected' : 'manageable',
        reason: isProtected ? 'PROTECTED_PACKAGE' : null,
      });

      const realRoot = posix.resolve(await fs.realpath(targetDir));
      resolvedPackageRoots.set(entry.packageName, realRoot);

      facts.push({
        name: entry.packageName,
        version: raw.version,
        packageRoot: realRoot,
        manifest: {
          file: data.identity,
          sha256: createHash('sha256').update(data.bytes).digest('hex'),
        },
        bins,
        binIdentities: [],
      });
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof AppException) throw error;
      packages.push({
        name: entry.packageName,
        version: '0.0.0',
        bins: [],
        status: 'invalid',
        reason: 'INVENTORY_FAILED',
      });
    }
  }

  const binOwners: IGlobalBinOwner[] = [];
  let ownershipComplete = !dirs.some((d) => d.truncated);
  const binDir = posix.resolve(location.binDir);
  try {
    const verifiedBinDir = await assertOptionalRegularDir(binDir, fs, signal);
    if (verifiedBinDir) {
      const binEntries = await readGlobalDirectory(fs, verifiedBinDir, signal);
      if (binEntries.length > DIRECTORY_ENTRY_LIMIT) {
        ownershipComplete = false;
      }
      for (const binName of binEntries.slice(0, DIRECTORY_ENTRY_LIMIT)) {
        signal.throwIfAborted();
        if (binName.startsWith('.')) continue;
        const binPath = posix.join(verifiedBinDir, binName);
        let owner: string | null = null;
        try {
          const realBin = posix.resolve(await fs.realpath(binPath));
          for (const [pkgName, pkgRealRoot] of resolvedPackageRoots.entries()) {
            if (isSameOrInside(realBin, pkgRealRoot, 'posix')) {
              owner = pkgName;
              break;
            }
          }
        } catch {
          owner = null;
        }
        binOwners.push({ name: binName, owner });
      }
    }
  } catch (error) {
    signal.throwIfAborted();
    if (!isMissing(error)) {
      ownershipComplete = false;
    }
  }

  packages.sort((a, b) => a.name.localeCompare(b.name));
  facts.sort((a, b) => a.name.localeCompare(b.name));
  binOwners.sort((a, b) => a.name.localeCompare(b.name));

  return {
    packages,
    facts,
    binOwners,
    ownershipComplete,
  };
}
