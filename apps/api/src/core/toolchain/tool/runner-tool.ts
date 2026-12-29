import type {
  IProjectFileStat,
  IRunnerFileIdentity,
  IRunnerFs,
  IRunnerTool,
  IRunnerToolSnapshot,
  ProjectManager,
  RunFailureCode,
} from '@/core/toolchain/interfaces/toolchain.types';
import { AppException } from '@/common/exceptions/app.exception';
import {
  isFullyQualifiedPath,
  isSameOrInside,
  pathApi,
  toComparable,
} from '@/common/utils/path.util';
import type { PathPlatform } from '@/common/utils/path.util';
import {
  isProjectRecord,
  jsonDepthWithinLimit,
} from '@/common/utils/structured-data.util';
import * as semver from 'semver';
import { isSupportedRunnerVersion } from '@/core/toolchain/tool/runner-version-policy';
import { readNpm10InstallCompat } from '@/core/toolchain/compat/runner-npm10-compat';

export const runnerFailure = (reason: RunFailureCode): AppException =>
  new AppException(
    409,
    'Runner input or installed tool is unavailable',
    'CONFLICT',
    { reason },
  );

const IDENTITY_FIELDS = ['dev', 'ino', 'size', 'mtimeMs', 'ctimeMs'] as const;
export const sameRunnerIdentity = (
  a: IProjectFileStat,
  b: IProjectFileStat,
): boolean =>
  IDENTITY_FIELDS.every((field) => a[field] === b[field]) &&
  a.isFile() === b.isFile() &&
  a.isDirectory?.() === b.isDirectory?.() &&
  !a.isSymbolicLink() &&
  !b.isSymbolicLink();

// Snapshot native Stats: mocks and adapters must not change prechecked identity in place.
export const runnerIdentity = (
  file: string,
  stat: IProjectFileStat,
): IRunnerFileIdentity => {
  const regular = stat.isFile();
  const symbolic = stat.isSymbolicLink();
  const directory = stat.isDirectory?.();
  return {
    path: file,
    stat: {
      size: stat.size,
      ino: stat.ino,
      dev: stat.dev,
      mtimeMs: stat.mtimeMs,
      ctimeMs: stat.ctimeMs,
      isFile: () => regular,
      isSymbolicLink: () => symbolic,
      ...(directory === undefined ? {} : { isDirectory: () => directory }),
    },
  };
};

export interface IRunnerReadBudget {
  remaining: number;
}
export interface IRunnerTextFile {
  bytes: Buffer;
  text: string;
  identity: IRunnerFileIdentity;
}

// M5's parser is reused by input; this handle-bound reader supplies M6's extra F4 check.
export async function readRunnerFile(
  file: string,
  maximum: number,
  fs: IRunnerFs,
  signal: AbortSignal,
  platform: PathPlatform,
  options: {
    optional?: boolean;
    budget?: IRunnerReadBudget;
    checkParent?: () => Promise<void>;
    reason?: RunFailureCode;
  } = {},
): Promise<IRunnerTextFile | null> {
  const invalid = () => runnerFailure(options.reason ?? 'CONFIG_UNSUPPORTED');
  const comparable = (value: string) => toComparable(value, platform);
  signal.throwIfAborted();
  let before: IRunnerFileIdentity;
  try {
    before = runnerIdentity(file, await fs.lstat(file));
    signal.throwIfAborted();
  } catch (error) {
    signal.throwIfAborted();
    if (isProjectRecord(error) && error.code === 'ENOENT' && options.optional)
      return null;
    throw error;
  }
  if (
    !before.stat.isFile() ||
    before.stat.isSymbolicLink() ||
    !Number.isSafeInteger(before.stat.size) ||
    before.stat.size < 0 ||
    before.stat.size > maximum ||
    (options.budget && before.stat.size > options.budget.remaining)
  )
    throw invalid();
  const real = await fs.realpath(file);
  signal.throwIfAborted();
  if (comparable(real) !== comparable(file)) throw invalid();
  const handle = await fs.open(file);
  try {
    signal.throwIfAborted();
    const opened = await handle.stat();
    signal.throwIfAborted();
    if (!sameRunnerIdentity(before.stat, opened))
      throw runnerFailure('INPUT_CHANGED');
    await options.checkParent?.();
    signal.throwIfAborted();
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of handle.readChunks(signal)) {
      signal.throwIfAborted();
      size += chunk.byteLength;
      if (options.budget) options.budget.remaining -= chunk.byteLength;
      if (size > maximum || (options.budget && options.budget.remaining < 0))
        throw invalid();
      chunks.push(Buffer.from(chunk));
    }
    signal.throwIfAborted();
    const afterHandle = await handle.stat();
    signal.throwIfAborted();
    const after = await fs.lstat(file);
    signal.throwIfAborted();
    const afterReal = await fs.realpath(file);
    signal.throwIfAborted();
    await options.checkParent?.();
    signal.throwIfAborted();
    if (
      !sameRunnerIdentity(before.stat, afterHandle) ||
      !sameRunnerIdentity(before.stat, after) ||
      comparable(afterReal) !== comparable(real) ||
      size !== before.stat.size
    )
      throw runnerFailure('INPUT_CHANGED');
    const bytes = Buffer.concat(chunks, size);
    let text: string;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      throw invalid();
    }
    return { bytes, text, identity: before };
  } finally {
    await handle.close();
    signal.throwIfAborted();
  }
}

const isNodeBinaryName = (name: string, platform: PathPlatform): boolean =>
  platform === 'win32'
    ? name.toLowerCase() === 'node.exe'
    : name === 'node' || name === 'nodejs';

export async function resolveRunnerTool(
  manager: ProjectManager,
  snapshot: IRunnerToolSnapshot,
  fs: IRunnerFs,
): Promise<IRunnerTool> {
  const { platform, signal } = snapshot;
  signal.throwIfAborted();
  if (manager !== 'npm' && manager !== 'pnpm')
    throw runnerFailure('UNSUPPORTED_MANAGER');
  const api = pathApi(platform);
  const compare = (value: string) => toComparable(value, platform);
  const controlled = (value: string) =>
    snapshot.projectPaths.some(
      (project) =>
        isSameOrInside(compare(value), compare(project), platform) ||
        isSameOrInside(compare(project), compare(value), platform),
    );
  const local = (value: string) =>
    isFullyQualifiedPath(value, platform) &&
    !value.includes('\0') &&
    !value.includes('\r') &&
    !value.includes('\n') &&
    !/(?:^|[\\/])node_modules[\\/]\.bin(?:[\\/]|$)/i.test(value) &&
    !controlled(value);
  const regularIdentity = async (
    file: string,
  ): Promise<IRunnerFileIdentity> => {
    if (!local(file)) throw runnerFailure('TOOL_LAYOUT_UNSUPPORTED');
    const observed = runnerIdentity(file, await fs.lstat(file));
    signal.throwIfAborted();
    if (!observed.stat.isFile() || observed.stat.isSymbolicLink())
      throw runnerFailure('TOOL_LAYOUT_UNSUPPORTED');
    const real = await fs.realpath(file);
    signal.throwIfAborted();
    if (compare(real) !== compare(file) || !local(real))
      throw runnerFailure('TOOL_LAYOUT_UNSUPPORTED');
    return observed;
  };
  if (!isFullyQualifiedPath(snapshot.execPath, platform))
    throw runnerFailure('TOOL_LAYOUT_UNSUPPORTED');
  const resolvedExec = api.resolve(snapshot.execPath);
  if (
    !local(resolvedExec) ||
    !isNodeBinaryName(api.basename(resolvedExec), platform)
  )
    throw runnerFailure('TOOL_LAYOUT_UNSUPPORTED');
  let node: string;
  let nodeIdentity: IRunnerFileIdentity;
  try {
    node = api.resolve(await fs.realpath(resolvedExec));
    signal.throwIfAborted();
    if (!isNodeBinaryName(api.basename(node), platform))
      throw runnerFailure('TOOL_LAYOUT_UNSUPPORTED');
    nodeIdentity = await regularIdentity(node);
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof AppException) throw error;
    throw runnerFailure('TOOL_NOT_FOUND');
  }
  const pathValue =
    Object.entries(snapshot.env).find(
      ([key]) => key.toUpperCase() === 'PATH',
    )?.[1] ?? '';
  const pathSep = platform === 'win32' ? ';' : ':';
  const candidatePackageDirs: string[] = [];
  let lastFailure: RunFailureCode = 'TOOL_NOT_FOUND';
  const recordProbeError = (error: unknown) => {
    signal.throwIfAborted();
    if (isProjectRecord(error) && error.name === 'AbortError') {
      throw error instanceof Error
        ? error
        : Object.assign(new Error('Aborted'), { name: 'AbortError' });
    }
    if (error instanceof AppException) {
      const details: unknown = isProjectRecord(error)
        ? error.details
        : undefined;
      const reason = isProjectRecord(details) ? details.reason : undefined;
      if (reason === 'INPUT_CHANGED') throw error;
      lastFailure =
        reason === 'TOOL_VERSION_MISMATCH' ? reason : 'TOOL_LAYOUT_UNSUPPORTED';
      return;
    }
    if (!isProjectRecord(error) || error.code !== 'ENOENT')
      lastFailure = 'TOOL_LAYOUT_UNSUPPORTED';
  };
  const pushCandidateDir = (candidate: string | null | undefined) => {
    if (candidate) candidatePackageDirs.push(api.resolve(candidate));
  };
  if (platform === 'win32') {
    const prefixes =
      manager === 'npm' ? [api.dirname(node)] : pathValue.split(pathSep);
    const seenPrefixes = new Set<string>();
    for (const prefix of prefixes) {
      signal.throwIfAborted();
      if (
        !isFullyQualifiedPath(prefix, platform) ||
        prefix.includes('\0') ||
        prefix.includes('\r') ||
        prefix.includes('\n') ||
        /(?:^|[\\/])node_modules[\\/]\.bin(?:[\\/]|$)/i.test(prefix)
      )
        continue;
      const normalized = api.resolve(prefix);
      if (!local(normalized)) {
        lastFailure = 'TOOL_LAYOUT_UNSUPPORTED';
        continue;
      }
      try {
        const canonicalPrefix = api.resolve(await fs.realpath(normalized));
        signal.throwIfAborted();
        if (!local(canonicalPrefix))
          throw runnerFailure('TOOL_LAYOUT_UNSUPPORTED');
        const prefixKey = compare(canonicalPrefix);
        if (seenPrefixes.has(prefixKey)) continue;
        seenPrefixes.add(prefixKey);
        pushCandidateDir(api.join(canonicalPrefix, 'node_modules', manager));
      } catch (error) {
        recordProbeError(error);
      }
    }
  } else {
    const addBinDirCandidates = (binDir: string, toolName: ProjectManager) => {
      const resolvedBin = api.resolve(binDir);
      pushCandidateDir(api.join(resolvedBin, 'node_modules', toolName));
      if (api.basename(resolvedBin) === 'bin') {
        const parent = api.dirname(resolvedBin);
        pushCandidateDir(api.join(parent, 'lib', 'node_modules', toolName));
        pushCandidateDir(
          api.join(parent, 'libexec', 'lib', 'node_modules', toolName),
        );
      }
    };
    const addFromBinaryPath = async (binPath: string) => {
      signal.throwIfAborted();
      const resolvedBin = api.resolve(binPath);
      if (!local(resolvedBin)) {
        lastFailure = 'TOOL_LAYOUT_UNSUPPORTED';
        return;
      }
      try {
        await fs.lstat(resolvedBin);
        signal.throwIfAborted();
      } catch (error) {
        signal.throwIfAborted();
        if (isProjectRecord(error) && error.code === 'ENOENT') return;
        throw error;
      }
      const realBin = api.resolve(await fs.realpath(resolvedBin));
      signal.throwIfAborted();
      if (!local(realBin)) throw runnerFailure('TOOL_LAYOUT_UNSUPPORTED');
      let cursor = api.dirname(realBin);
      for (let depth = 0; depth < 3; depth += 1) {
        if (local(cursor)) pushCandidateDir(cursor);
        const parent = api.dirname(cursor);
        if (parent === cursor) break;
        cursor = parent;
      }
    };
    if (manager === 'npm') {
      addBinDirCandidates(api.dirname(node), 'npm');
      if (compare(resolvedExec) !== compare(node)) {
        addBinDirCandidates(api.dirname(resolvedExec), 'npm');
      }
      for (const prefix of pathValue.split(pathSep)) {
        signal.throwIfAborted();
        if (
          !isFullyQualifiedPath(prefix, platform) ||
          prefix.includes('\0') ||
          prefix.includes('\r') ||
          prefix.includes('\n') ||
          /(?:^|[\\/])node_modules[\\/]\.bin(?:[\\/]|$)/i.test(prefix)
        )
          continue;
        const normalized = api.resolve(prefix);
        if (!local(normalized)) {
          lastFailure = 'TOOL_LAYOUT_UNSUPPORTED';
          continue;
        }
        try {
          const canonicalPrefix = api.resolve(await fs.realpath(normalized));
          signal.throwIfAborted();
          if (!local(canonicalPrefix))
            throw runnerFailure('TOOL_LAYOUT_UNSUPPORTED');
          await addFromBinaryPath(api.join(normalized, 'npm'));
          if (compare(canonicalPrefix) !== compare(normalized)) {
            await addFromBinaryPath(api.join(canonicalPrefix, 'npm'));
          }
        } catch (error) {
          recordProbeError(error);
        }
      }
    } else {
      const seenPrefixes = new Set<string>();
      for (const prefix of pathValue.split(pathSep)) {
        signal.throwIfAborted();
        if (
          !isFullyQualifiedPath(prefix, platform) ||
          prefix.includes('\0') ||
          prefix.includes('\r') ||
          prefix.includes('\n') ||
          /(?:^|[\\/])node_modules[\\/]\.bin(?:[\\/]|$)/i.test(prefix)
        )
          continue;
        const normalized = api.resolve(prefix);
        if (!local(normalized)) {
          lastFailure = 'TOOL_LAYOUT_UNSUPPORTED';
          continue;
        }
        try {
          const canonicalPrefix = api.resolve(await fs.realpath(normalized));
          signal.throwIfAborted();
          if (!local(canonicalPrefix))
            throw runnerFailure('TOOL_LAYOUT_UNSUPPORTED');
          const prefixKey = compare(canonicalPrefix);
          if (seenPrefixes.has(prefixKey)) continue;
          seenPrefixes.add(prefixKey);
          addBinDirCandidates(canonicalPrefix, 'pnpm');
          if (compare(canonicalPrefix) !== compare(normalized)) {
            addBinDirCandidates(normalized, 'pnpm');
          }
          await addFromBinaryPath(api.join(normalized, 'pnpm'));
          if (compare(canonicalPrefix) !== compare(normalized)) {
            await addFromBinaryPath(api.join(canonicalPrefix, 'pnpm'));
          }
        } catch (error) {
          recordProbeError(error);
        }
      }
    }
  }
  const seen = new Set<string>();
  for (const candidateDir of candidatePackageDirs) {
    signal.throwIfAborted();
    if (!local(candidateDir)) {
      lastFailure = 'TOOL_LAYOUT_UNSUPPORTED';
      continue;
    }
    try {
      const packageDir = api.resolve(await fs.realpath(candidateDir));
      signal.throwIfAborted();
      if (!local(packageDir)) throw runnerFailure('TOOL_LAYOUT_UNSUPPORTED');
      const dirKey = compare(packageDir);
      if (seen.has(dirKey)) continue;
      seen.add(dirKey);
      const directory = await fs.lstat(packageDir);
      signal.throwIfAborted();
      if (!directory.isDirectory?.() || directory.isSymbolicLink())
        throw runnerFailure('TOOL_LAYOUT_UNSUPPORTED');
      const metadata = api.join(packageDir, 'package.json');
      const data = await readRunnerFile(
        metadata,
        1024 * 1024,
        fs,
        signal,
        platform,
        { optional: true, reason: 'TOOL_LAYOUT_UNSUPPORTED' },
      );
      signal.throwIfAborted();
      if (!data) continue;
      if (!jsonDepthWithinLimit(data.text))
        throw runnerFailure('TOOL_LAYOUT_UNSUPPORTED');
      const raw: unknown = JSON.parse(data.text);
      if (
        !isProjectRecord(raw) ||
        raw.name !== manager ||
        typeof raw.version !== 'string' ||
        !semver.valid(raw.version) ||
        !isProjectRecord(raw.bin) ||
        !Object.hasOwn(raw.bin, manager)
      )
        throw runnerFailure('TOOL_LAYOUT_UNSUPPORTED');
      const bin: unknown = raw.bin[manager];
      if (typeof bin !== 'string')
        throw runnerFailure('TOOL_LAYOUT_UNSUPPORTED');
      const major = semver.major(raw.version);
      // Preserve the existing major 11 resolver's semver normalization.
      const policyVersion =
        major === 11 ? semver.valid(raw.version)! : raw.version;
      if (!isSupportedRunnerVersion(manager, policyVersion))
        throw runnerFailure('TOOL_VERSION_MISMATCH');
      if (manager === 'npm' && major === 12) {
        const nodeRange: unknown = isProjectRecord(raw.engines)
          ? raw.engines.node
          : undefined;
        if (
          typeof nodeRange !== 'string' ||
          nodeRange.trim().length === 0 ||
          semver.validRange(nodeRange) === null
        )
          throw runnerFailure('TOOL_LAYOUT_UNSUPPORTED');
        const nodeVersion = snapshot.nodeVersion ?? process.versions.node;
        if (
          !semver.valid(nodeVersion) ||
          !semver.satisfies(nodeVersion, nodeRange)
        )
          throw runnerFailure('TOOL_VERSION_MISMATCH');
      }
      const isJsEntry = /\.(?:mjs|cjs|js)$/i.test(bin);
      const nativePnpm12 =
        manager === 'pnpm' &&
        major === 12 &&
        (platform === 'win32' || !isJsEntry);
      const expectedBin =
        platform === 'win32'
          ? nativePnpm12
            ? /\.exe$/i
            : /\.(?:mjs|cjs|js)$/i
          : nativePnpm12
            ? /(?:^|\/)pnpm$/i
            : /\.(?:mjs|cjs|js)$/i;
      const entryPath = api.resolve(packageDir, bin);
      if (
        api.isAbsolute(bin) ||
        /^[A-Za-z]:/.test(bin) ||
        !isSameOrInside(compare(entryPath), compare(packageDir), platform) ||
        !expectedBin.test(
          platform === 'win32' ? entryPath : entryPath.replaceAll('\\', '/'),
        )
      )
        throw runnerFailure('TOOL_LAYOUT_UNSUPPORTED');
      const entry = api.resolve(await fs.realpath(entryPath));
      signal.throwIfAborted();
      if (
        !local(entry) ||
        !isSameOrInside(compare(entry), compare(packageDir), platform) ||
        !expectedBin.test(
          platform === 'win32' ? entry : entry.replaceAll('\\', '/'),
        )
      )
        throw runnerFailure('TOOL_LAYOUT_UNSUPPORTED');
      const entryIdentity = await regularIdentity(entry);
      signal.throwIfAborted();
      const selected: IRunnerTool = {
        manager,
        version: raw.version,
        file: nativePnpm12 ? entry : node,
        entry: nativePnpm12 ? null : entry,
        packageDir,
        identities: [
          nodeIdentity,
          data.identity,
          entryIdentity,
          runnerIdentity(packageDir, directory),
        ],
      };
      await revalidateRunnerTool(selected, fs, signal, platform);
      signal.throwIfAborted();
      if (manager === 'npm' && major === 10) {
        const compatSnapshot = await readNpm10InstallCompat(
          selected,
          fs,
          signal,
          platform,
        );
        signal.throwIfAborted();
        selected.npm10InstallCompat = compatSnapshot.compat;
        selected.npm10InstallCompatIdentities = compatSnapshot.identities;
      }
      return selected;
    } catch (error) {
      recordProbeError(error);
    }
  }
  throw runnerFailure(lastFailure);
}

export async function revalidateRunnerTool(
  tool: Pick<
    IRunnerTool,
    'identities' | 'npm10InstallCompat' | 'npm10InstallCompatIdentities'
  >,
  fs: IRunnerFs,
  signal: AbortSignal,
  platform: PathPlatform = 'win32',
): Promise<void> {
  signal.throwIfAborted();
  for (const identity of [
    ...tool.identities,
    ...(tool.npm10InstallCompat?.supported
      ? (tool.npm10InstallCompatIdentities ?? [])
      : []),
  ]) {
    const idPlatform: PathPlatform = isFullyQualifiedPath(
      identity.path,
      'win32',
    )
      ? 'win32'
      : isFullyQualifiedPath(identity.path, 'posix')
        ? 'posix'
        : platform;
    try {
      const stat = await fs.lstat(identity.path);
      signal.throwIfAborted();
      const real = await fs.realpath(identity.path);
      signal.throwIfAborted();
      if (
        !sameRunnerIdentity(identity.stat, stat) ||
        toComparable(real, idPlatform) !==
          toComparable(identity.path, idPlatform)
      )
        throw runnerFailure('INPUT_CHANGED');
    } catch (error) {
      signal.throwIfAborted();
      if (isProjectRecord(error) && error.name === 'AbortError') throw error;
      throw runnerFailure('INPUT_CHANGED');
    }
  }
}
