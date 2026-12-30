import { createHash } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import { posix } from 'node:path';
import * as semver from 'semver';
import { AppException } from '@/common/exceptions/app.exception';
import {
  isFullyQualifiedPath,
  isSameOrInside,
  toComparable,
} from '@/common/utils/path.util';
import { PKGSTEWARD_DEFAULTS } from '@/config/pkgsteward-defaults';
import { jsonDepthWithinLimit } from '@/common/utils/structured-data.util';
import type {
  IRunnerFileIdentity,
  IRunnerFs,
  IRunnerToolSnapshot,
  RunFailureCode,
} from '@/core/toolchain/interfaces/toolchain.types';
import {
  readRunnerFile,
  resolveRunnerTool,
  revalidateRunnerTool,
  runnerFailure,
  runnerIdentity,
} from '@/core/toolchain/tool/runner-tool';
import { GLOBAL_CONFIG_FILE_LIMIT } from '@/global-packages/config/global-config';
import {
  GLOBAL_CWD_TEMP_PREFIX,
  type IGlobalLocationDeps,
} from '@/global-packages/discovery/global-location';
import {
  isPnpmGlobalVersion,
  UNSAFE_CHILD_ENVIRONMENT,
} from '@/global-packages/execution/global-command';
import { isYarnGlobalVersion } from '@/global-packages/execution/yarn-global-command';
import { assertPosixLauncher } from '@/global-packages/posix/posix-global-command';
import {
  launchRun,
  type IRunProcess,
  type IRunProcessDeps,
  type IRunProcessExit,
} from '@/core/toolchain/process/runner-process';
import type { IGlobalProbeBindings } from '@/global-packages/discovery/global-location';
import type {
  GlobalProbeSpawn,
  IGlobalConfigIdentity,
  IGlobalProbeResult,
  IGlobalResolvedLocation,
  IGlobalServiceRuntime,
  IGlobalTool,
  IPosixGlobalLocationMeta,
} from '@/global-packages/interfaces/global-packages.runtime';
import type {
  GlobalManager,
  GlobalReasonCode,
  IGlobalManualCommands,
} from '@/global-packages/interfaces/global-packages.types';

export type SupportedGlobalPlatform = 'win32' | 'linux' | 'darwin';
export type PosixGlobalPlatform = 'linux' | 'darwin';

const POSIX_PROBE_TIMEOUT_MS = 10_000;
const POSIX_PROBE_STDOUT_LIMIT = 64 * 1024;
const POSIX_PROBE_STDERR_LIMIT = 64 * 1024;

export interface IPosixGlobalLocationDeps extends Omit<
  IGlobalLocationDeps,
  'fs'
> {
  platform?: PosixGlobalPlatform;
  fs: IGlobalServiceRuntime['fs'];
  nodeVersion?: string;
  getuid?: () => number;
  pid?: number;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const hasControlChars = (value: string): boolean =>
  Array.from(value).some((char) => {
    const code = char.charCodeAt(0);
    return code < 32 || code === 127;
  });

const isSafePosixPath = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.length > 0 &&
  value.length <= 4096 &&
  isFullyQualifiedPath(value, 'posix') &&
  !hasControlChars(value) &&
  !value.includes('${') &&
  !value.includes('$(') &&
  !value.includes('`');

const failPosix = (reason: GlobalReasonCode): never => {
  throw new AppException(
    409,
    'Global packages location unavailable',
    'CONFLICT',
    {
      reason,
    },
  );
};

const isMissing = (error: unknown): boolean =>
  isRecord(error) && error.code === 'ENOENT';

const isPermissionDenied = (error: unknown): boolean =>
  isRecord(error) &&
  (error.code === 'EACCES' || error.code === 'EPERM' || error.code === 'EROFS');

const isNodeBinary = (name: string): boolean =>
  name === 'node' || name === 'nodejs';

/**
 * Bounded subprocess spawner for POSIX global manager discovery probes.
 * Detaches child process groups (`detached: true`) so abort stops kill the group.
 */
export function createPosixProbeSpawn(
  tool: IGlobalTool,
  deps: IRunProcessDeps,
  bindings: IGlobalProbeBindings = {},
): GlobalProbeSpawn {
  return async (file, args, options) => {
    options.signal.throwIfAborted();
    if (
      tool.manager !== 'npm' &&
      tool.manager !== 'pnpm' &&
      tool.manager !== 'yarn'
    ) {
      failPosix('TOOL_LAYOUT_UNSUPPORTED');
    }
    assertPosixLauncher(tool.manager, tool);
    if (
      file !== tool.file ||
      (tool.entry !== null && args[0] !== tool.entry) ||
      !isSafePosixPath(options.cwd) ||
      options.shell !== false ||
      options.extendEnv !== false ||
      options.stdin !== 'ignore' ||
      options.encoding !== 'buffer' ||
      options.reject !== false ||
      !Number.isSafeInteger(options.maxBuffer.stdout) ||
      options.maxBuffer.stdout < 0 ||
      !Number.isSafeInteger(options.maxBuffer.stderr) ||
      options.maxBuffer.stderr < 0 ||
      !Number.isFinite(options.timeout) ||
      options.timeout <= 0
    ) {
      failPosix('TOOL_LAYOUT_UNSUPPORTED');
    }
    const stop = new AbortController();
    const signal = AbortSignal.any([options.signal, stop.signal]);
    let timedOut = false;
    let overflowed = false;
    const sizes = { stdout: 0, stderr: 0 };
    const output: Buffer[] = [];
    const timer = deps.clock.setTimeout(() => {
      if (signal.aborted) return;
      timedOut = true;
      stop.abort(new Error('Probe deadline exceeded'));
    }, options.timeout);
    try {
      let child: IRunProcess;
      try {
        child = (bindings.launch ?? launchRun)(
          {
            file,
            args: [...args],
            cwd: options.cwd,
            manager: tool.manager,
            version: tool.version,
          },
          options.env,
          {
            signal,
            onExit: () => undefined,
            onOutput: (stream: 'stdout' | 'stderr', chunk: Buffer) => {
              sizes[stream] += chunk.byteLength;
              if (sizes[stream] > options.maxBuffer[stream]) {
                overflowed = true;
                if (!signal.aborted) {
                  stop.abort(new Error('Probe capture limit exceeded'));
                }
              } else if (stream === 'stdout' && !overflowed) {
                output.push(Buffer.from(chunk));
              }
            },
          },
          { ...deps, detached: true },
        );
      } catch (error) {
        bindings.launchFailed?.();
        throw error;
      }
      bindings.retain?.(child);
      const result: IRunProcessExit = await child.settled;
      const probeResult: IGlobalProbeResult = {
        stdout: Buffer.concat(output),
        stderr: Buffer.alloc(0),
        exitCode: result.exitCode,
        terminationVerified: result.termination === 'verified',
        overflowed: overflowed || result.outputTruncated,
        timedOut,
      };
      return probeResult;
    } finally {
      deps.clock.clearTimeout(timer);
    }
  };
}

/** Returns true for platforms supported by the Global Packages feature. */
export function isSupportedGlobalPlatform(
  platform: NodeJS.Platform,
): platform is SupportedGlobalPlatform {
  return platform === 'win32' || platform === 'linux' || platform === 'darwin';
}

/**
 * Checks whether a POSIX path resides inside a system-managed global prefix
 * listed in SSOT defaults (`pkgsteward.defaults.json`).
 */
export function isReadOnlySystemPrefix(prefixPath: string): boolean {
  if (!isSafePosixPath(prefixPath)) return false;
  const resolved = toComparable(posix.resolve(prefixPath), 'posix');
  return PKGSTEWARD_DEFAULTS.posixPlatform.readOnlyGlobalPrefixes.some(
    (systemPrefix) =>
      isSameOrInside(
        resolved,
        toComparable(posix.resolve(systemPrefix), 'posix'),
        'posix',
      ),
  );
}

/** Returns copyable manual CLI commands (without `sudo`) for read-only POSIX prefixes. */
export function buildPosixManualCommands(
  manager: GlobalManager,
): IGlobalManualCommands {
  if (manager === 'pnpm') {
    return {
      install: 'pnpm add -g <package>@<version>',
      change: 'pnpm add -g <package>@<version>',
      remove: 'pnpm remove -g <package>',
    };
  }
  if (manager === 'yarn') {
    return {
      install: 'yarn global add <package>@<version>',
      change: 'yarn global add <package>@<version>',
      remove: 'yarn global remove <package>',
    };
  }
  return {
    install: 'npm install -g <package>@<version>',
    change: 'npm install -g <package>@<version>',
    remove: 'npm uninstall -g <package>',
  };
}

/** Resolves the neutral POSIX working directory used when probing global CLIs. */
export function resolvePosixGlobalProbeCwd(deps: {
  paths: Pick<
    IGlobalLocationDeps['paths'],
    | 'cacheDir'
    | 'appInstallDir'
    | 'sourceCheckoutDir'
    | 'appRootDir'
    | 'portableBaseDir'
  >;
  environment: Readonly<NodeJS.ProcessEnv>;
  pid?: number;
}): string {
  if (!isSafePosixPath(deps.paths.cacheDir)) {
    return failPosix('CONFIG_UNSUPPORTED');
  }
  const cacheDir = toComparable(posix.resolve(deps.paths.cacheDir), 'posix');
  const appTrees = [
    deps.paths.appInstallDir,
    deps.paths.sourceCheckoutDir,
    deps.paths.appRootDir,
    deps.paths.portableBaseDir,
  ]
    .filter((entry): entry is string => isSafePosixPath(entry))
    .map((entry) => toComparable(posix.resolve(entry), 'posix'));
  const insideAppTree = (candidate: string) =>
    appTrees.some((tree) => isSameOrInside(candidate, tree, 'posix'));

  if (!insideAppTree(cacheDir)) {
    return posix.join(cacheDir, 'global-packages-cwd');
  }

  const rawTemp = deps.environment.TMPDIR ?? deps.environment.TMP;
  if (rawTemp !== undefined && !isSafePosixPath(rawTemp)) {
    return failPosix('CONFIG_UNSUPPORTED');
  }
  const tempBase = rawTemp ? posix.resolve(rawTemp) : '/tmp';
  if (!isSafePosixPath(tempBase) || insideAppTree(tempBase)) {
    return failPosix('CONFIG_UNSUPPORTED');
  }
  const pid = deps.pid ?? process.pid;
  return posix.join(tempBase, `${GLOBAL_CWD_TEMP_PREFIX}${String(pid)}`);
}

/** Ensures an existing POSIX path is a regular directory (not a symlink or file). */
export async function assertPosixDirectory(
  targetPath: string,
  fs: IRunnerFs,
  signal: AbortSignal,
  optional = false,
): Promise<IRunnerFileIdentity | null> {
  signal.throwIfAborted();
  if (!isSafePosixPath(targetPath)) failPosix('CONFIG_UNSUPPORTED');
  const resolved = posix.resolve(targetPath);
  try {
    const stat = await fs.lstat(resolved);
    signal.throwIfAborted();
    if (!stat.isDirectory?.() || stat.isSymbolicLink()) {
      failPosix('CONFIG_UNSUPPORTED');
    }
    const real = posix.resolve(await fs.realpath(resolved));
    signal.throwIfAborted();
    if (toComparable(real, 'posix') !== toComparable(resolved, 'posix')) {
      failPosix('CONFIG_UNSUPPORTED');
    }
    return runnerIdentity(resolved, stat);
  } catch (error) {
    signal.throwIfAborted();
    if (optional && isMissing(error)) return null;
    if (error instanceof AppException) throw error;
    return failPosix('CONFIG_UNSUPPORTED');
  }
}

/** Ensures discovered POSIX global roots and bin directories do not overlap across managers. */
export function assertPosixLocationsDistinct(
  locations: readonly IGlobalResolvedLocation[],
): void {
  for (let i = 0; i < locations.length; i += 1) {
    for (let j = i + 1; j < locations.length; j += 1) {
      const a = locations[i];
      const b = locations[j];
      const overlaps = (left: string, right: string) =>
        isSameOrInside(left, right, 'posix') ||
        isSameOrInside(right, left, 'posix');
      const sharedReadOnlyBin =
        overlaps(a.binDir, b.binDir) &&
        Boolean(a.posix?.readOnly || b.posix?.readOnly);
      if (
        a.manager === b.manager ||
        overlaps(a.globalRoot, b.globalRoot) ||
        (overlaps(a.binDir, b.binDir) && !sharedReadOnlyBin) ||
        isSameOrInside(a.binDir, b.globalRoot, 'posix') ||
        isSameOrInside(b.binDir, a.globalRoot, 'posix')
      ) {
        failPosix('LOCATION_AMBIGUOUS');
      }
    }
  }
}

/** Resolves Yarn Classic (1.x) on POSIX PATH without executing untrusted binaries. */
export async function resolvePosixYarnTool(
  snapshot: IRunnerToolSnapshot,
  fs: IRunnerFs,
): Promise<IGlobalTool> {
  const { platform, signal } = snapshot;
  signal.throwIfAborted();
  if (platform !== 'posix') throw runnerFailure('TOOL_LAYOUT_UNSUPPORTED');

  const controlled = (value: string) =>
    snapshot.projectPaths.some(
      (project) =>
        isSameOrInside(value, project, 'posix') ||
        isSameOrInside(project, value, 'posix'),
    );
  const local = (value: string) =>
    isSafePosixPath(value) &&
    !/(?:^|\/)node_modules\/\.bin(?:\/|$)/.test(value) &&
    !controlled(value);
  const regularIdentity = async (
    file: string,
  ): Promise<IRunnerFileIdentity> => {
    if (!local(file)) throw runnerFailure('TOOL_LAYOUT_UNSUPPORTED');
    const observed = runnerIdentity(file, await fs.lstat(file));
    signal.throwIfAborted();
    if (!observed.stat.isFile() || observed.stat.isSymbolicLink()) {
      throw runnerFailure('TOOL_LAYOUT_UNSUPPORTED');
    }
    const real = posix.resolve(await fs.realpath(file));
    signal.throwIfAborted();
    if (real !== posix.resolve(file) || !local(real)) {
      throw runnerFailure('TOOL_LAYOUT_UNSUPPORTED');
    }
    return observed;
  };

  if (!isSafePosixPath(snapshot.execPath)) {
    throw runnerFailure('TOOL_LAYOUT_UNSUPPORTED');
  }
  const resolvedExec = posix.resolve(snapshot.execPath);
  if (!local(resolvedExec) || !isNodeBinary(posix.basename(resolvedExec))) {
    throw runnerFailure('TOOL_LAYOUT_UNSUPPORTED');
  }

  let node: string;
  let nodeIdentity: IRunnerFileIdentity;
  try {
    node = posix.resolve(await fs.realpath(resolvedExec));
    signal.throwIfAborted();
    if (!isNodeBinary(posix.basename(node))) {
      throw runnerFailure('TOOL_LAYOUT_UNSUPPORTED');
    }
    nodeIdentity = await regularIdentity(node);
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof AppException) throw error;
    throw runnerFailure('TOOL_NOT_FOUND');
  }

  const pathValue =
    Object.entries(snapshot.env).find(
      ([envKey]) => envKey.toUpperCase() === 'PATH',
    )?.[1] ?? '';
  const candidates: string[] = [];
  const pushCandidate = (dir: string | undefined) => {
    if (dir && local(dir)) candidates.push(posix.resolve(dir));
  };

  let lastFailure: RunFailureCode = 'TOOL_NOT_FOUND';
  for (const prefix of pathValue.split(':')) {
    signal.throwIfAborted();
    if (
      !isSafePosixPath(prefix) ||
      /(?:^|\/)node_modules\/\.bin(?:\/|$)/.test(prefix)
    ) {
      continue;
    }
    const normalized = posix.resolve(prefix);
    if (!local(normalized)) {
      lastFailure = 'TOOL_LAYOUT_UNSUPPORTED';
      continue;
    }
    try {
      const canonicalPrefix = posix.resolve(await fs.realpath(normalized));
      signal.throwIfAborted();
      if (!local(canonicalPrefix)) {
        lastFailure = 'TOOL_LAYOUT_UNSUPPORTED';
        continue;
      }
      const addDirs = (binDir: string) => {
        pushCandidate(posix.join(binDir, 'node_modules', 'yarn'));
        if (posix.basename(binDir) === 'bin') {
          const parent = posix.dirname(binDir);
          pushCandidate(posix.join(parent, 'lib', 'node_modules', 'yarn'));
          pushCandidate(
            posix.join(parent, 'libexec', 'lib', 'node_modules', 'yarn'),
          );
          pushCandidate(parent);
        }
      };
      addDirs(canonicalPrefix);
      if (canonicalPrefix !== normalized) addDirs(normalized);

      for (const binPath of [
        posix.join(normalized, 'yarn'),
        ...(canonicalPrefix !== normalized
          ? [posix.join(canonicalPrefix, 'yarn')]
          : []),
      ]) {
        try {
          await fs.lstat(binPath);
          signal.throwIfAborted();
          const realBin = posix.resolve(await fs.realpath(binPath));
          signal.throwIfAborted();
          if (!local(realBin)) {
            lastFailure = 'TOOL_LAYOUT_UNSUPPORTED';
            continue;
          }
          let cursor = posix.dirname(realBin);
          for (let depth = 0; depth < 3; depth += 1) {
            pushCandidate(cursor);
            const parent = posix.dirname(cursor);
            if (parent === cursor) break;
            cursor = parent;
          }
        } catch (error) {
          signal.throwIfAborted();
          if (!isMissing(error)) lastFailure = 'TOOL_LAYOUT_UNSUPPORTED';
        }
      }
    } catch (error) {
      signal.throwIfAborted();
      if (!isMissing(error)) lastFailure = 'TOOL_LAYOUT_UNSUPPORTED';
    }
  }

  const seen = new Set<string>();
  for (const candidateDir of candidates) {
    signal.throwIfAborted();
    if (!local(candidateDir)) continue;
    try {
      const packageDir = posix.resolve(await fs.realpath(candidateDir));
      signal.throwIfAborted();
      if (!local(packageDir)) throw runnerFailure('TOOL_LAYOUT_UNSUPPORTED');
      if (seen.has(packageDir)) continue;
      seen.add(packageDir);

      const dirStat = await fs.lstat(packageDir);
      signal.throwIfAborted();
      if (!dirStat.isDirectory?.() || dirStat.isSymbolicLink()) {
        throw runnerFailure('TOOL_LAYOUT_UNSUPPORTED');
      }
      const metadataPath = posix.join(packageDir, 'package.json');
      const data = await readRunnerFile(
        metadataPath,
        1024 * 1024,
        fs,
        signal,
        'posix',
        { optional: true, reason: 'TOOL_LAYOUT_UNSUPPORTED' },
      );
      signal.throwIfAborted();
      if (!data) continue;
      if (!jsonDepthWithinLimit(data.text)) {
        throw runnerFailure('TOOL_LAYOUT_UNSUPPORTED');
      }
      const raw: unknown = JSON.parse(data.text);
      if (!isRecord(raw) || raw.name !== 'yarn') continue;

      const binRaw =
        typeof raw.bin === 'string'
          ? raw.bin
          : isRecord(raw.bin)
            ? raw.bin.yarn
            : undefined;
      if (typeof raw.version !== 'string' || typeof binRaw !== 'string') {
        throw runnerFailure('TOOL_LAYOUT_UNSUPPORTED');
      }
      if (!isYarnGlobalVersion(raw.version)) {
        throw runnerFailure('TOOL_VERSION_MISMATCH');
      }
      if (isRecord(raw.engines) && raw.engines.node !== undefined) {
        const nodeRange = raw.engines.node;
        if (
          typeof nodeRange !== 'string' ||
          nodeRange.trim().length === 0 ||
          semver.validRange(nodeRange) === null
        ) {
          throw runnerFailure('TOOL_LAYOUT_UNSUPPORTED');
        }
        const nodeVersion = snapshot.nodeVersion ?? process.versions.node;
        if (
          !semver.valid(nodeVersion) ||
          !semver.satisfies(nodeVersion, nodeRange)
        ) {
          throw runnerFailure('TOOL_VERSION_MISMATCH');
        }
      }
      const entryPath = posix.resolve(packageDir, binRaw);
      if (
        posix.isAbsolute(binRaw) ||
        !isSameOrInside(entryPath, packageDir, 'posix') ||
        !/\/(?:yarn|cli)\.(?:cjs|mjs|js)$/i.test(entryPath)
      ) {
        throw runnerFailure('TOOL_LAYOUT_UNSUPPORTED');
      }
      const entry = posix.resolve(await fs.realpath(entryPath));
      signal.throwIfAborted();
      if (
        !local(entry) ||
        !isSameOrInside(entry, packageDir, 'posix') ||
        !/\/(?:yarn|cli)\.(?:cjs|mjs|js)$/i.test(entry)
      ) {
        throw runnerFailure('TOOL_LAYOUT_UNSUPPORTED');
      }
      const entryIdentity = await regularIdentity(entry);
      const selected: IGlobalTool = {
        manager: 'yarn',
        version: raw.version,
        file: node,
        entry,
        packageDir,
        identities: [
          nodeIdentity,
          data.identity,
          entryIdentity,
          runnerIdentity(packageDir, dirStat),
        ],
      };
      await revalidateRunnerTool(selected, fs, signal, 'posix');
      return selected;
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof AppException) {
        const details: unknown = error.details;
        const reason = isRecord(details) ? details.reason : undefined;
        if (reason === 'INPUT_CHANGED') throw error;
        lastFailure =
          reason === 'TOOL_VERSION_MISMATCH'
            ? reason
            : 'TOOL_LAYOUT_UNSUPPORTED';
      } else if (!isMissing(error)) {
        lastFailure = 'TOOL_LAYOUT_UNSUPPORTED';
      }
    }
  }
  throw runnerFailure(lastFailure);
}

function buildSanitizedPosixProbeEnv(
  env: Readonly<NodeJS.ProcessEnv>,
): NodeJS.ProcessEnv {
  const clean: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) continue;
    const upper = key.toUpperCase();
    if (
      UNSAFE_CHILD_ENVIRONMENT.has(upper) ||
      /^(?:NODE_AUTH_TOKEN|COREPACK_NPM_TOKEN|NPM_TOKEN)$/i.test(key)
    ) {
      continue;
    }
    clean[key] = value;
  }
  clean.CI = '1';
  clean.NO_COLOR = '1';
  clean.FORCE_COLOR = '0';
  return clean;
}

async function readOptionalConfigHashes(
  paths: readonly string[],
  fs: IRunnerFs,
  signal: AbortSignal,
): Promise<{
  identities: IGlobalConfigIdentity[];
  missingConfigPaths: string[];
}> {
  const identities: IGlobalConfigIdentity[] = [];
  const missingConfigPaths: string[] = [];
  const seen = new Set<string>();
  for (const configPath of paths) {
    const resolved = posix.resolve(configPath);
    if (seen.has(resolved)) continue;
    seen.add(resolved);
    const data = await readRunnerFile(
      resolved,
      GLOBAL_CONFIG_FILE_LIMIT,
      fs,
      signal,
      'posix',
      {
        optional: true,
        checkParent: async () => {
          await assertPosixDirectory(posix.dirname(resolved), fs, signal, true);
        },
      },
    );
    signal.throwIfAborted();
    if (data) {
      identities.push({
        file: data.identity,
        sha256: createHash('sha256').update(data.bytes).digest('hex'),
      });
    } else {
      missingConfigPaths.push(resolved);
    }
  }
  return { identities, missingConfigPaths };
}

async function resolveOptionalPosixDir(
  dirPath: string,
  fs: IPosixGlobalLocationDeps['fs'],
  signal: AbortSignal,
  reason: GlobalReasonCode = 'LOCATION_AMBIGUOUS',
): Promise<string> {
  const resolved = posix.resolve(dirPath);
  try {
    const stat = await fs.lstat(resolved);
    signal.throwIfAborted();
    if (stat.isSymbolicLink() || !stat.isDirectory?.()) {
      failPosix(reason);
    }
    const real = posix.resolve(await fs.realpath(resolved));
    signal.throwIfAborted();
    if (real !== resolved) failPosix(reason);
    return real;
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof AppException) throw error;
    if (isMissing(error)) return resolved;
    return failPosix(reason);
  }
}

async function assessPosixReadOnly(
  candidatePaths: readonly string[],
  manager: GlobalManager,
  platform: PosixGlobalPlatform,
  fs: IPosixGlobalLocationDeps['fs'],
  signal: AbortSignal,
  getuid?: () => number,
): Promise<IPosixGlobalLocationMeta> {
  const uid =
    getuid?.() ??
    (typeof process.getuid === 'function' ? process.getuid() : null);
  let readOnly = false;
  let ownerUid: number | null = null;

  for (const target of candidatePaths) {
    if (isReadOnlySystemPrefix(target)) {
      readOnly = true;
    }
    let cursor = posix.resolve(target);
    let checkedAccess = false;
    for (let depth = 0; depth < 8; depth += 1) {
      signal.throwIfAborted();
      try {
        const stat = await fs.lstat(cursor);
        signal.throwIfAborted();
        const inspectedPath = stat.isSymbolicLink()
          ? posix.resolve(await fs.realpath(cursor))
          : cursor;
        const targetStat =
          inspectedPath === cursor ? stat : await fs.lstat(inspectedPath);
        if (isReadOnlySystemPrefix(inspectedPath)) {
          readOnly = true;
        }
        const statUid =
          'uid' in targetStat && typeof targetStat.uid === 'number'
            ? targetStat.uid
            : null;
        if (ownerUid === null && statUid !== null) ownerUid = statUid;
        if (statUid !== null && uid !== null && uid !== 0 && statUid === 0) {
          readOnly = true;
        }
        if (!checkedAccess && typeof fs.access === 'function') {
          checkedAccess = true;
          try {
            await fs.access(inspectedPath, fsConstants.W_OK);
          } catch (accessError) {
            if (isPermissionDenied(accessError)) readOnly = true;
          }
        }
        break;
      } catch (error) {
        if (!isMissing(error)) break;
        const parent = posix.dirname(cursor);
        if (parent === cursor) break;
        cursor = parent;
      }
    }
  }

  return {
    platform,
    readOnly,
    readOnlyReason: readOnly ? 'SYSTEM_PREFIX_READ_ONLY' : null,
    manualCommands: readOnly ? buildPosixManualCommands(manager) : null,
    prefixOwnerUid: ownerUid,
    yarnGlobalDir: null,
  };
}

function buildProtectedPaths(
  tool: IGlobalTool,
  deps: IPosixGlobalLocationDeps,
): string[] {
  const candidates = [
    tool.packageDir,
    tool.file,
    deps.paths.appInstallDir,
    deps.paths.sourceCheckoutDir,
    deps.paths.appRootDir,
    deps.paths.portableBaseDir,
    deps.paths.dataDir,
    ...deps.scannedProjectPaths,
  ];
  return [
    ...new Set(
      candidates
        .filter((entry): entry is string => isSafePosixPath(entry))
        .map((entry) => posix.resolve(entry)),
    ),
  ];
}

/**
 * Discovers POSIX (`linux` / `darwin`) global manager layout and evaluates
 * read-only system prefix and non-root ownership boundaries.
 */
export async function discoverPosixGlobalLocation(
  manager: GlobalManager,
  deps: IPosixGlobalLocationDeps,
): Promise<IGlobalResolvedLocation> {
  const { fs, environment, signal } = deps;
  signal.throwIfAborted();
  const posixPlatform: PosixGlobalPlatform =
    deps.platform ?? (process.platform === 'darwin' ? 'darwin' : 'linux');
  const cwd = resolvePosixGlobalProbeCwd({
    paths: deps.paths,
    environment,
    pid: deps.pid,
  });
  await deps.makeDirectory(cwd);
  signal.throwIfAborted();

  const snapshot: IRunnerToolSnapshot = {
    platform: 'posix',
    execPath: deps.execPath,
    env: environment,
    signal,
    projectPaths: deps.scannedProjectPaths,
    nodeVersion: deps.nodeVersion ?? process.versions.node,
  };
  const resolvedTool =
    manager === 'yarn'
      ? await resolvePosixYarnTool(snapshot, fs)
      : await resolveRunnerTool(manager, snapshot, fs);
  const tool: IGlobalTool = { ...resolvedTool, manager };
  signal.throwIfAborted();

  const home = isSafePosixPath(environment.HOME)
    ? posix.resolve(environment.HOME)
    : null;
  const xdgConfigHome = isSafePosixPath(environment.XDG_CONFIG_HOME)
    ? posix.resolve(environment.XDG_CONFIG_HOME)
    : null;
  const xdgDataHome = isSafePosixPath(environment.XDG_DATA_HOME)
    ? posix.resolve(environment.XDG_DATA_HOME)
    : null;
  const xdgCacheHome = isSafePosixPath(environment.XDG_CACHE_HOME)
    ? posix.resolve(environment.XDG_CACHE_HOME)
    : null;

  if (manager === 'npm') {
    const res = await deps.spawn(
      tool.file,
      [tool.entry!, 'config', 'get', 'prefix'],
      {
        cwd,
        env: buildSanitizedPosixProbeEnv(environment),
        signal,
        timeout: POSIX_PROBE_TIMEOUT_MS,
        maxBuffer: {
          stdout: POSIX_PROBE_STDOUT_LIMIT,
          stderr: POSIX_PROBE_STDERR_LIMIT,
        },
        shell: false,
        extendEnv: false,
        stdin: 'ignore',
        encoding: 'buffer',
        reject: false,
      },
    );
    signal.throwIfAborted();
    if (!res.terminationVerified) failPosix('TERMINATION_UNCONFIRMED');
    if (res.timedOut || res.overflowed || res.exitCode !== 0) {
      failPosix('LOCATION_AMBIGUOUS');
    }
    const rawPrefix = Buffer.from(res.stdout).toString('utf8').trim();
    if (!isSafePosixPath(rawPrefix)) failPosix('LOCATION_AMBIGUOUS');

    let prefix = posix.resolve(rawPrefix);
    try {
      const stat = await fs.lstat(prefix);
      if (stat.isSymbolicLink() || !stat.isDirectory?.()) {
        failPosix('LOCATION_AMBIGUOUS');
      }
      prefix = posix.resolve(await fs.realpath(prefix));
    } catch (error) {
      if (error instanceof AppException) throw error;
      if (!isMissing(error)) failPosix('LOCATION_AMBIGUOUS');
    }

    const globalRoot = await resolveOptionalPosixDir(
      posix.join(prefix, 'lib', 'node_modules'),
      fs,
      signal,
    );
    const binDir = await resolveOptionalPosixDir(
      posix.join(prefix, 'bin'),
      fs,
      signal,
    );
    const userConfig = isSafePosixPath(environment.npm_config_userconfig)
      ? posix.resolve(environment.npm_config_userconfig)
      : posix.join(home ?? '/tmp', '.npmrc');
    const globalConfig = isSafePosixPath(environment.npm_config_globalconfig)
      ? posix.resolve(environment.npm_config_globalconfig)
      : posix.join(prefix, 'etc', 'npmrc');
    const cacheDir = isSafePosixPath(environment.npm_config_cache)
      ? posix.resolve(environment.npm_config_cache)
      : posix.join(home ?? deps.paths.cacheDir, '.npm');
    const configs = await readOptionalConfigHashes(
      [userConfig, globalConfig],
      fs,
      signal,
    );
    const posixMeta = await assessPosixReadOnly(
      [prefix, globalRoot, binDir],
      'npm',
      posixPlatform,
      fs,
      signal,
      deps.getuid,
    );
    return {
      manager: 'npm',
      tool,
      prefix,
      globalDir: null,
      globalRoot,
      binDir,
      cacheDir,
      storeDir: null,
      userConfig,
      globalConfig,
      configIdentities: configs.identities,
      missingConfigPaths: configs.missingConfigPaths,
      cwd,
      protectedPaths: buildProtectedPaths(tool, deps),
      posix: posixMeta,
    };
  }

  if (manager === 'pnpm') {
    if (!isPnpmGlobalVersion(tool.version)) {
      throw runnerFailure('TOOL_VERSION_MISMATCH');
    }
    const pnpmHome = isSafePosixPath(environment.PNPM_HOME)
      ? posix.resolve(environment.PNPM_HOME)
      : posixPlatform === 'darwin' && home
        ? posix.join(home, 'Library', 'pnpm')
        : xdgDataHome
          ? posix.join(xdgDataHome, 'pnpm')
          : home
            ? posix.join(home, '.local', 'share', 'pnpm')
            : null;
    if (!pnpmHome) return failPosix('PNPM_GLOBAL_NOT_CONFIGURED');

    const globalDir = await resolveOptionalPosixDir(
      isSafePosixPath(environment.pnpm_config_global_dir)
        ? posix.resolve(environment.pnpm_config_global_dir)
        : posix.join(pnpmHome, 'global'),
      fs,
      signal,
      'PNPM_GLOBAL_NOT_CONFIGURED',
    );
    const major = semver.parse(tool.version)?.major ?? 11;
    let defaultBinDir = pnpmHome;
    if (
      !isSafePosixPath(environment.pnpm_config_global_bin_dir) &&
      major >= 11
    ) {
      const binSub = posix.join(pnpmHome, 'bin');
      try {
        const binStat = await fs.lstat(binSub);
        if (binStat.isDirectory?.() && !binStat.isSymbolicLink()) {
          defaultBinDir = binSub;
        }
      } catch {
        // Older or single-bin PNPM_HOME setups keep bins directly in pnpmHome.
      }
    }
    const binDir = await resolveOptionalPosixDir(
      isSafePosixPath(environment.pnpm_config_global_bin_dir)
        ? posix.resolve(environment.pnpm_config_global_bin_dir)
        : defaultBinDir,
      fs,
      signal,
      'PNPM_GLOBAL_NOT_CONFIGURED',
    );
    const rootCandidates =
      major >= 11
        ? [
            posix.join(globalDir, 'v11'),
            posix.join(globalDir, '5', 'node_modules'),
            posix.join(globalDir, 'v11', 'node_modules'),
            posix.join(globalDir, 'node_modules'),
          ]
        : [
            posix.join(globalDir, '5', 'node_modules'),
            posix.join(globalDir, 'node_modules'),
          ];
    let globalRoot =
      major >= 11
        ? posix.join(globalDir, 'v11')
        : posix.join(globalDir, '5', 'node_modules');
    for (const candidate of rootCandidates) {
      try {
        const stat = await fs.lstat(candidate);
        if (stat.isDirectory?.() && !stat.isSymbolicLink()) {
          globalRoot = posix.resolve(await fs.realpath(candidate));
          break;
        }
      } catch {
        // Keep checking candidate global roots.
      }
    }

    const cacheDir = isSafePosixPath(environment.pnpm_config_cache_dir)
      ? posix.resolve(environment.pnpm_config_cache_dir)
      : xdgCacheHome
        ? posix.join(xdgCacheHome, 'pnpm')
        : home
          ? posix.join(home, '.cache', 'pnpm')
          : deps.paths.cacheDir;
    const storeDir = isSafePosixPath(environment.pnpm_config_store_dir)
      ? posix.resolve(environment.pnpm_config_store_dir)
      : null;
    const userConfig = isSafePosixPath(environment.pnpm_config_userconfig)
      ? posix.resolve(environment.pnpm_config_userconfig)
      : isSafePosixPath(environment.npm_config_userconfig)
        ? posix.resolve(environment.npm_config_userconfig)
        : posix.join(home ?? pnpmHome, '.npmrc');
    const globalConfig = posix.join(
      xdgConfigHome ?? posix.join(home ?? pnpmHome, '.config'),
      'pnpm',
      'rc',
    );
    const configs = await readOptionalConfigHashes(
      [userConfig, globalConfig],
      fs,
      signal,
    );
    const posixMeta = await assessPosixReadOnly(
      [globalDir, globalRoot, binDir],
      'pnpm',
      posixPlatform,
      fs,
      signal,
      deps.getuid,
    );
    return {
      manager: 'pnpm',
      tool,
      prefix: null,
      globalDir,
      globalRoot,
      binDir,
      cacheDir,
      storeDir,
      userConfig,
      globalConfig,
      configIdentities: configs.identities,
      missingConfigPaths: configs.missingConfigPaths,
      cwd,
      protectedPaths: buildProtectedPaths(tool, deps),
      posix: posixMeta,
    };
  }

  // Yarn 1.x POSIX layout
  const rawYarnGlobalDir = isSafePosixPath(environment.YARN_GLOBAL_FOLDER)
    ? posix.resolve(environment.YARN_GLOBAL_FOLDER)
    : xdgConfigHome
      ? posix.join(xdgConfigHome, 'yarn', 'global')
      : home
        ? posix.join(home, '.config', 'yarn', 'global')
        : null;
  if (!rawYarnGlobalDir) return failPosix('YARN_GLOBAL_NOT_CONFIGURED');

  const yarnGlobalDir = await resolveOptionalPosixDir(
    rawYarnGlobalDir,
    fs,
    signal,
    'YARN_GLOBAL_NOT_CONFIGURED',
  );

  const prefix = isSafePosixPath(environment.PREFIX)
    ? await resolveOptionalPosixDir(
        environment.PREFIX,
        fs,
        signal,
        'YARN_GLOBAL_NOT_CONFIGURED',
      )
    : null;
  const rawBinDir = prefix
    ? posix.join(prefix, 'bin')
    : home
      ? posix.join(home, '.yarn', 'bin')
      : null;
  if (!rawBinDir) return failPosix('YARN_GLOBAL_NOT_CONFIGURED');
  const binDir = await resolveOptionalPosixDir(
    rawBinDir,
    fs,
    signal,
    'YARN_GLOBAL_NOT_CONFIGURED',
  );

  const globalRoot = await resolveOptionalPosixDir(
    posix.join(yarnGlobalDir, 'node_modules'),
    fs,
    signal,
    'YARN_GLOBAL_NOT_CONFIGURED',
  );
  const userConfig = posix.join(home ?? yarnGlobalDir, '.yarnrc');
  const globalConfig = posix.join(home ?? yarnGlobalDir, '.npmrc');
  const cacheDir = isSafePosixPath(environment.YARN_CACHE_FOLDER)
    ? posix.resolve(environment.YARN_CACHE_FOLDER)
    : home
      ? posix.join(home, '.cache', 'yarn')
      : null;
  const configs = await readOptionalConfigHashes(
    [userConfig, globalConfig],
    fs,
    signal,
  );
  const posixMeta = await assessPosixReadOnly(
    [yarnGlobalDir, globalRoot, binDir],
    'yarn',
    posixPlatform,
    fs,
    signal,
    deps.getuid,
  );
  posixMeta.yarnGlobalDir = yarnGlobalDir;
  return {
    manager: 'yarn',
    tool,
    prefix,
    globalDir: yarnGlobalDir,
    globalRoot,
    binDir,
    cacheDir,
    storeDir: null,
    userConfig,
    globalConfig,
    configIdentities: configs.identities,
    missingConfigPaths: configs.missingConfigPaths,
    cwd,
    protectedPaths: buildProtectedPaths(tool, deps),
    posix: posixMeta,
  };
}
