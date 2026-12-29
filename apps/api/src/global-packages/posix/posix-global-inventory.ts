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
} from '@/global-packages/policy/global-policy';
import { createHash } from 'node:crypto';

const MANIFEST_LIMIT_BYTES = 1024 * 1024;
const DIRECTORY_ENTRY_LIMIT = 2_000;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isMissing = (error: unknown): boolean =>
  isRecord(error) && error.code === 'ENOENT';

const normalizeDeclaredBins = (
  name: string,
  binField: unknown,
): IGlobalBin[] => {
  if (typeof binField === 'string' && binField.trim().length > 0) {
    const unscoped = name.includes('/') ? name.split('/')[1] : name;
    return [{ name: unscoped, target: binField }];
  }
  if (!isRecord(binField)) return [];
  const result: IGlobalBin[] = [];
  for (const [binName, target] of Object.entries(binField)) {
    if (
      binName &&
      !/[\\/\0]/.test(binName) &&
      typeof target === 'string' &&
      target.trim().length > 0
    ) {
      result.push({ name: binName, target });
    }
  }
  return result.sort((a, b) => a.name.localeCompare(b.name));
};

async function collectPackageDirs(
  globalRoot: string,
  fs: IRunnerFs & Partial<IGlobalDirectoryAccess>,
  signal: AbortSignal,
): Promise<{ packageName: string; path: string }[]> {
  let rootNames: readonly string[];
  try {
    rootNames = await readGlobalDirectory(fs, globalRoot, signal);
  } catch (error) {
    if (isMissing(error)) return [];
    throw error;
  }

  const results: { packageName: string; path: string }[] = [];
  for (const name of rootNames.slice(0, DIRECTORY_ENTRY_LIMIT)) {
    signal.throwIfAborted();
    if (name.startsWith('.')) continue;
    const entryPath = posix.join(globalRoot, name);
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
          });
        }
      } catch {
        continue;
      }
      continue;
    }
    if (!isGlobalPackageName(name)) continue;
    results.push({ packageName: name, path: entryPath });
  }
  return results;
}

/**
 * Reads installed POSIX global packages and bin ownership using filesystem
 * boundary checks (symlinked packages are marked `linked` and never mutated).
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
  const dirs = await collectPackageDirs(globalRoot, fs, signal);
  const packages: IGlobalPackage[] = [];
  const facts: IGlobalPackageFacts[] = [];
  const resolvedPackageRoots = new Map<string, string>();

  for (const entry of dirs) {
    signal.throwIfAborted();
    try {
      const stat = await fs.lstat(entry.path);
      signal.throwIfAborted();
      if (stat.isSymbolicLink()) {
        packages.push({
          name: entry.packageName,
          version: '0.0.0',
          bins: [],
          status: 'linked',
          reason: 'LINKED_PACKAGE',
        });
        continue;
      }
      if (!stat.isDirectory?.()) continue;

      const manifestPath = posix.join(entry.path, 'package.json');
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

      const bins = normalizeDeclaredBins(entry.packageName, raw.bin);
      const isProtected =
        isGlobalProtectedPackageName(entry.packageName) ||
        location.protectedPaths.some((protectedPath) =>
          isSameOrInside(entry.path, protectedPath, 'posix'),
        );
      packages.push({
        name: entry.packageName,
        version: raw.version,
        bins,
        status: isProtected ? 'protected' : 'manageable',
        reason: isProtected ? 'PROTECTED_PACKAGE' : null,
      });

      const realRoot = posix.resolve(await fs.realpath(entry.path));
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
  let ownershipComplete = true;
  const binDir = posix.resolve(location.binDir);
  try {
    const binEntries = await readGlobalDirectory(fs, binDir, signal);
    for (const binName of binEntries.slice(0, DIRECTORY_ENTRY_LIMIT)) {
      signal.throwIfAborted();
      if (binName.startsWith('.')) continue;
      const binPath = posix.join(binDir, binName);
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
