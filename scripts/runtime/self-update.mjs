import { spawn, spawnSync } from 'node:child_process';
import { timingSafeEqual } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import * as win32Path from 'node:path/win32';
import * as posixPath from 'node:path/posix';
import { renderRailStep, styleText } from '../cli/console-ui.mjs';
import { PKGSTEWARD_DEFAULTS } from './defaults-loader.mjs';
import { stopProcessTree } from './package-manager.mjs';

const PACKAGE_NAME_RE = /^(?:@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/;
const STRICT_SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z]+(?:\.[0-9A-Za-z]+)*)?$/;
const MAX_CONTROL_FILE_BYTES = 16 * 1024;
const VALID_INSTALL_MODES = new Set(['global', 'npx']);

function normalizeSlashes(value) {
  return String(value ?? '').replaceAll('\\', '/');
}

function realpathOrResolve(targetPath) {
  try {
    return realpathSync(targetPath);
  } catch {
    return resolve(targetPath);
  }
}

/**
 * Validates a scoped or unscoped npm package name without shell metacharacters.
 */
export function isValidPackageName(name) {
  return (
    typeof name === 'string' &&
    name.length > 0 &&
    name.length <= 214 &&
    PACKAGE_NAME_RE.test(name)
  );
}

/**
 * Validates a strict SemVer release identifier (digits + optional prerelease tokens).
 */
export function isValidStrictSemver(version) {
  return (
    typeof version === 'string' &&
    version.length > 0 &&
    version.length <= 64 &&
    STRICT_SEMVER_RE.test(version)
  );
}

function isValidPortNumber(port) {
  return (
    typeof port === 'number' &&
    Number.isInteger(port) &&
    port >= PKGSTEWARD_DEFAULTS.server.minPort &&
    port <= PKGSTEWARD_DEFAULTS.server.maxPort
  );
}

/**
 * Detects whether the current launcher runs from `dev` checkout, `npx`/dlx cache, or a `global` install.
 */
export function detectInstallMode(layout) {
  if (!layout || layout.kind !== 'packaged') return 'dev';
  const normalizedRoot = normalizeSlashes(realpathOrResolve(layout.pkgRoot));
  if (/(?:^|\/)(?:_npx|pnpm-dlx|dlx-[^/]+|\.bun\/install\/cache|bunx-[^/]+)\//i.test(normalizedRoot)) {
    return 'npx';
  }
  return 'global';
}

/**
 * Extracts the owning npm global prefix directory from an installed package root path, or `null` if unmatched.
 */
export function detectGlobalPrefixFromPkgRoot(
  pkgRoot,
  packageName = PKGSTEWARD_DEFAULTS.runtime.packageName,
  platform = process.platform,
) {
  if (!pkgRoot || !isValidPackageName(packageName)) return null;
  const pathImpl = platform === 'win32' ? win32Path : posixPath;
  const resolved = platform === process.platform
    ? realpathOrResolve(pkgRoot)
    : pathImpl.resolve(pkgRoot);
  if (normalizeSlashes(resolved).split('/').includes('.pnpm')) return null;
  const pkgSegments = packageName.split('/');

  let cur = resolved;
  for (let i = pkgSegments.length - 1; i >= 0; i -= 1) {
    const base = pathImpl.basename(cur);
    const matches =
      platform === 'win32'
        ? base.toLowerCase() === pkgSegments[i].toLowerCase()
        : base === pkgSegments[i];
    if (!matches) return null;
    cur = pathImpl.dirname(cur);
  }

  const nmBase = pathImpl.basename(cur);
  const isNodeModules =
    platform === 'win32'
      ? nmBase.toLowerCase() === 'node_modules'
      : nmBase === 'node_modules';
  if (!isNodeModules) return null;

  const prefixCandidate = pathImpl.dirname(cur);
  if (platform !== 'win32' && pathImpl.basename(prefixCandidate) === 'lib') {
    const parent = pathImpl.dirname(prefixCandidate);
    if (parent && parent !== prefixCandidate) return parent;
  }
  return prefixCandidate || null;
}

function getAllowedRegistryHosts(endpoints = PKGSTEWARD_DEFAULTS.endpoints) {
  const hosts = new Set();
  for (const rawOrigin of [
    endpoints.npmRegistryOrigin,
    endpoints.yarnRegistryOrigin,
    endpoints.githubPackagesRegistryOrigin,
  ]) {
    try {
      const host = new URL(String(rawOrigin ?? '')).hostname.toLowerCase();
      if (host) hosts.add(host);
    } catch {
      // Ignore invalid defaults.
    }
  }
  return hosts;
}

/**
 * Validates an optional override npm registry origin (strict HTTPS allowlist or loopback HTTP for local testing).
 */
export function validateSelfUpdateRegistry(rawRegistry, endpoints = PKGSTEWARD_DEFAULTS.endpoints) {
  if (typeof rawRegistry !== 'string' || !rawRegistry.trim()) return null;
  let parsed;
  try {
    parsed = new URL(rawRegistry.trim());
  } catch {
    throw new Error(`Invalid ${PKGSTEWARD_DEFAULTS.updateCheck.envKeys.selfUpdateRegistry} URL.`);
  }
  if (
    parsed.username !== '' ||
    parsed.password !== '' ||
    parsed.pathname !== '/' ||
    parsed.search !== '' ||
    parsed.hash !== ''
  ) {
    throw new Error('Registry override must be a clean origin without path, credentials, query, or hash.');
  }
  const host = parsed.hostname.toLowerCase();
  const bareHost = host.replace(/^\[|\]$/g, '');
  const isLoopback = PKGSTEWARD_DEFAULTS.server.loopbackHostnames.some(
    (entry) => entry.replace(/^\[|\]$/g, '').toLowerCase() === bareHost,
  );
  if (parsed.protocol === 'http:') {
    if (!isLoopback) {
      throw new Error('HTTP registry overrides are permitted only for loopback hosts.');
    }
    return parsed.origin;
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('Registry override must use https:// (or loopback http://).');
  }
  if (!getAllowedRegistryHosts(endpoints).has(host)) {
    throw new Error(`Untrusted registry host "${host}" for self-update.`);
  }
  return parsed.origin;
}

function validateOptionalPrefix(rawPrefix, platform = process.platform) {
  if (typeof rawPrefix !== 'string' || !rawPrefix.trim()) return null;
  const pathImpl = platform === 'win32' ? win32Path : posixPath;
  const resolved = pathImpl.resolve(rawPrefix.trim());
  if (platform === process.platform) {
    try {
      const st = lstatSync(resolved);
      if (st.isSymbolicLink() || !st.isDirectory()) {
        throw new Error(`Refusing symlinked or non-directory self-update prefix "${resolved}".`);
      }
    } catch (err) {
      if (err?.code !== 'ENOENT') throw err;
    }
  }
  return resolved;
}

function isRegularNonSymlinkFile(filePath, exists) {
  if (typeof exists === 'function') {
    try {
      return Boolean(exists(filePath));
    } catch {
      return false;
    }
  }
  try {
    const st = lstatSync(filePath);
    return !st.isSymbolicLink() && st.isFile();
  } catch {
    return false;
  }
}

/**
 * Resolves bundled `npm-cli.js` / `npx-cli.js` next to `node`, via `npm_execpath`, or along `PATH`.
 */
export function resolveBundledNpmCli(
  nodeExecPath = process.execPath,
  tool = 'npm',
  platform = process.platform,
  exists,
  env = process.env,
) {
  const pathImpl = platform === 'win32' ? win32Path : posixPath;
  const cliFile = tool === 'npx' ? 'npx-cli.js' : 'npm-cli.js';
  const nodeDir = pathImpl.dirname(nodeExecPath);
  const candidates = [
    pathImpl.join(nodeDir, 'node_modules', 'npm', 'bin', cliFile),
    pathImpl.join(nodeDir, '..', 'lib', 'node_modules', 'npm', 'bin', cliFile),
  ];

  const npmExec = typeof env?.npm_execpath === 'string' ? env.npm_execpath.trim() : '';
  if (npmExec && /(?:^|[\\/])(?:npm|npx)-cli\.m?js$/i.test(npmExec)) {
    candidates.push(pathImpl.join(pathImpl.dirname(npmExec), cliFile));
  }

  const rawPathEnv = env?.PATH ?? env?.Path ?? '';
  if (typeof rawPathEnv === 'string' && rawPathEnv.trim()) {
    const sep = platform === 'win32' ? ';' : ':';
    for (const rawDir of rawPathEnv.split(sep)) {
      const dir = rawDir.trim().replace(/^"(.*)"$/, '$1');
      if (!dir) continue;
      candidates.push(
        pathImpl.join(dir, 'node_modules', 'npm', 'bin', cliFile),
        pathImpl.join(dir, '..', 'lib', 'node_modules', 'npm', 'bin', cliFile),
      );
    }
  }

  const seen = new Set();
  for (const candidate of candidates) {
    const normalizedKey = platform === 'win32' ? candidate.toLowerCase() : candidate;
    if (seen.has(normalizedKey)) continue;
    seen.add(normalizedKey);
    if (isRegularNonSymlinkFile(candidate, exists)) {
      return { command: nodeExecPath, prefixArgs: [candidate], usesNodeScript: true };
    }
  }

  if (platform === 'win32') {
    return {
      command: null,
      prefixArgs: [],
      usesNodeScript: false,
      unresolvedReason: `Could not locate Node-based ${cliFile} beside Node or on PATH for safe non-shell self-update.`,
    };
  }
  return {
    command: tool,
    prefixArgs: [],
    usesNodeScript: false,
  };
}

/**
 * Builds the validated, non-shell process invocation for applying an npm/npx update and respawning cleanly.
 */
export function buildSelfUpdateInvocation({
  installMode,
  packageName,
  targetVersion,
  pkgRoot,
  webPort,
  apiPort,
  env = process.env,
  platform = process.platform,
  nodeExecPath = process.execPath,
  exists,
}) {
  if (!VALID_INSTALL_MODES.has(installMode)) {
    throw new Error(`Unsupported self-update install mode "${installMode}".`);
  }
  if (!isValidPackageName(packageName)) {
    throw new Error(`Invalid package name "${packageName}" for self-update.`);
  }
  if (!isValidStrictSemver(targetVersion)) {
    throw new Error(`Invalid target version "${targetVersion}" for self-update.`);
  }
  if (!isValidPortNumber(webPort) || !isValidPortNumber(apiPort)) {
    throw new Error('Invalid loopback ports in self-update request.');
  }

  const envKeys = PKGSTEWARD_DEFAULTS.updateCheck.envKeys;
  const registry = validateSelfUpdateRegistry(env?.[envKeys.selfUpdateRegistry]);
  const explicitPrefix = validateOptionalPrefix(env?.[envKeys.selfUpdatePrefix], platform);
  const spec = `${packageName}@${targetVersion}`;
  const pathImpl = platform === 'win32' ? win32Path : posixPath;
  const portArgs = ['--port', String(webPort), '--api-port', String(apiPort), '--no-open'];

  if (installMode === 'global') {
    const normalizedPkgRoot = pkgRoot ? normalizeSlashes(pkgRoot) : '';
    if (/(?:^|\/)(?:\.pnpm|pnpm\/global|Library\/pnpm\/global|pnpm-global)(?:\/|$)/i.test(normalizedPkgRoot)) {
      throw new Error(
        `PkgSteward is installed globally via pnpm; self-update only automates npm global installs. Run manually: pnpm add -g ${spec}`,
      );
    }
    if (/(?:^|\/)(?:\.yarn\/global|yarn\/global|Config\/Yarn\/global)(?:\/|$)/i.test(normalizedPkgRoot)) {
      throw new Error(
        `PkgSteward is installed globally via Yarn; self-update only automates npm global installs. Run manually: yarn global add ${spec}`,
      );
    }
    const detectedPrefix =
      explicitPrefix ??
      (pkgRoot ? detectGlobalPrefixFromPkgRoot(pkgRoot, packageName, platform) : null);
    const runner = resolveBundledNpmCli(nodeExecPath, 'npm', platform, exists, env);
    const npmArgs = [
      'install',
      '-g',
      ...(detectedPrefix ? ['--prefix', detectedPrefix] : []),
      ...(registry ? ['--registry', registry] : []),
      spec,
    ];
    const displayCommand = ['npm', ...npmArgs].join(' ');
    if (!runner.command) {
      throw new Error(`${runner.unresolvedReason} Update manually with: ${displayCommand}`);
    }
    const pkgParts = packageName.split('/');
    const respawnCandidates = [
      ...(detectedPrefix
        ? [
            pathImpl.join(detectedPrefix, 'node_modules', ...pkgParts, 'bin', 'pkgsteward.mjs'),
            pathImpl.join(detectedPrefix, 'lib', 'node_modules', ...pkgParts, 'bin', 'pkgsteward.mjs'),
          ]
        : []),
      ...(pkgRoot ? [pathImpl.join(pkgRoot, 'bin', 'pkgsteward.mjs')] : []),
    ];
    return {
      installMode,
      command: runner.command,
      args: [...runner.prefixArgs, ...npmArgs],
      displayCommand,
      detectedPrefix,
      registry,
      respawnCandidates,
      respawnArgs: portArgs,
    };
  }

  const runner = resolveBundledNpmCli(nodeExecPath, 'npx', platform, exists, env);
  const binName = PKGSTEWARD_DEFAULTS.runtime.packageName;
  const displayCommand =
    packageName === binName
      ? `npx --yes --prefer-online ${spec}`
      : `npx --yes --prefer-online --package=${spec} -- ${binName}`;
  if (!runner.command) {
    throw new Error(`${runner.unresolvedReason} Update manually with: ${displayCommand}`);
  }
  const npxArgs = [
    '--yes',
    '--prefer-online',
    ...(registry ? ['--registry', registry] : []),
    `--package=${spec}`,
    '--',
    binName,
    ...portArgs,
  ];
  return {
    installMode,
    command: runner.command,
    args: [...runner.prefixArgs, ...npxArgs],
    displayCommand,
    detectedPrefix: null,
    registry,
    respawnCandidates: [],
    respawnArgs: portArgs,
  };
}

/**
 * Reads, cryptographically verifies, validates, and unlinks a single-use launcher restart request.
 */
export function readAndConsumeRestartRequest({ controlFilePath, expectedToken }) {
  if (
    typeof controlFilePath !== 'string' ||
    !controlFilePath.trim() ||
    typeof expectedToken !== 'string' ||
    !expectedToken.trim()
  ) {
    return { ok: false, reason: 'missing-config' };
  }

  const resolvedPath = resolve(controlFilePath);
  const parentDir = dirname(resolvedPath);
  let removeOnExit = false;

  try {
    let parentStat;
    try {
      parentStat = lstatSync(parentDir);
    } catch (err) {
      if (err?.code === 'ENOENT') return { ok: false, reason: 'missing' };
      return { ok: false, reason: 'parent-stat-failed' };
    }
    if (parentStat.isSymbolicLink() || !parentStat.isDirectory()) {
      return { ok: false, reason: 'parent-symlink-or-nondir' };
    }

    let st;
    try {
      st = lstatSync(resolvedPath);
    } catch (err) {
      if (err?.code === 'ENOENT') return { ok: false, reason: 'missing' };
      return { ok: false, reason: 'stat-failed' };
    }
    removeOnExit = true;
    if (st.isSymbolicLink() || !st.isFile()) {
      return { ok: false, reason: 'symlink-or-nonfile' };
    }
    removeOnExit = true;
    if (st.size <= 0 || st.size > MAX_CONTROL_FILE_BYTES) {
      return { ok: false, reason: 'size-out-of-bounds' };
    }

    const parsed = JSON.parse(readFileSync(resolvedPath, 'utf8').replace(/^\uFEFF/, ''));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, reason: 'invalid-json' };
    }

    const rawToken = typeof parsed.token === 'string' ? parsed.token : '';
    const actualBuf = Buffer.from(rawToken, 'utf8');
    const expectedBuf = Buffer.from(expectedToken, 'utf8');
    if (
      actualBuf.length === 0 ||
      actualBuf.length !== expectedBuf.length ||
      !timingSafeEqual(actualBuf, expectedBuf)
    ) {
      return { ok: false, reason: 'invalid-token' };
    }

    if (parsed.action !== 'self-update') {
      return { ok: false, reason: 'unsupported-action' };
    }
    if (!VALID_INSTALL_MODES.has(parsed.installMode)) {
      return { ok: false, reason: 'invalid-install-mode' };
    }
    if (!isValidPackageName(parsed.packageName) || !isValidStrictSemver(parsed.targetVersion)) {
      return { ok: false, reason: 'invalid-package-or-version' };
    }
    if (!isValidPortNumber(parsed.webPort) || !isValidPortNumber(parsed.apiPort)) {
      return { ok: false, reason: 'invalid-ports' };
    }

    return {
      ok: true,
      request: {
        action: 'self-update',
        installMode: parsed.installMode,
        packageName: parsed.packageName,
        currentVersion:
          typeof parsed.currentVersion === 'string' && parsed.currentVersion.trim()
            ? parsed.currentVersion.trim()
            : null,
        targetVersion: parsed.targetVersion,
        channel: typeof parsed.channel === 'string' ? parsed.channel : null,
        webPort: parsed.webPort,
        apiPort: parsed.apiPort,
      },
    };
  } catch {
    return { ok: false, reason: 'malformed' };
  } finally {
    if (removeOnExit) {
      try {
        rmSync(resolvedPath, { force: true });
      } catch {
        // Best-effort cleanup of single-use control file.
      }
    }
  }
}

function stripInternalLauncherEnv(env, cliName) {
  const cleaned = { ...(env ?? {}) };
  const keys = PKGSTEWARD_DEFAULTS.updateCheck.envKeys;
  for (const key of [
    keys.launcherManaged,
    keys.installMode,
    keys.controlFile,
    keys.controlToken,
    keys.launcherWebPort,
    keys.launcherApiPort,
  ]) {
    delete cleaned[key];
  }
  if (cliName) {
    cleaned.PKGSTEWARD_CLI_NAME = cliName;
  }
  return cleaned;
}

/**
 * Installs the requested update (`global` or `npx`) and respawns PkgSteward cleanly on the same ports.
 */
export async function executeSelfUpdateAndRespawn({
  request,
  layout,
  caps,
  cliName = PKGSTEWARD_DEFAULTS.runtime.packageName,
  env = process.env,
  spawnSyncImpl = spawnSync,
  spawnImpl = spawn,
  exists,
}) {
  let invocation;
  try {
    invocation = buildSelfUpdateInvocation({
      installMode: request.installMode,
      packageName: request.packageName,
      targetVersion: request.targetVersion,
      pkgRoot: layout?.pkgRoot,
      webPort: request.webPort,
      apiPort: request.apiPort,
      env,
      exists,
    });
  } catch (err) {
    console.error(`[pkgsteward] ${err instanceof Error ? err.message : String(err)}`);
    return 1;
  }

  const respawnEnv = stripInternalLauncherEnv(env, cliName);
  const labelVersion = `v${request.targetVersion}`;

  if (caps?.mode === 'branded') {
    console.log('');
    console.log(
      renderRailStep(
        'info',
        `Updating ${request.packageName} to ${labelVersion} (${request.installMode})...`,
        '',
        caps,
      ),
    );
    console.log(`  ${styleText(invocation.displayCommand, 'muted', caps)}`);
  } else {
    console.log(`[pkgsteward] Running update: ${invocation.displayCommand}`);
  }

  if (invocation.installMode === 'global') {
    const installRes = spawnSyncImpl(invocation.command, invocation.args, {
      cwd: tmpdir(),
      env: respawnEnv,
      stdio: 'inherit',
      timeout: PKGSTEWARD_DEFAULTS.updateCheck.selfUpdateTimeoutMs,
      windowsHide: true,
      shell: false,
    });

    if (installRes.error || installRes.status !== 0) {
      const reason =
        installRes.error?.message || `exit code ${installRes.status ?? 'unknown'}`;
      console.error(`[pkgsteward] Self-update installation failed (${reason}).`);
      console.error(`[pkgsteward] Run manually: ${invocation.displayCommand}`);
      return typeof installRes.status === 'number' && installRes.status > 0
        ? installRes.status
        : 1;
    }

    const binToRun = invocation.respawnCandidates.find((candidate) =>
      isRegularNonSymlinkFile(candidate, exists),
    );
    if (!binToRun) {
      console.error('[pkgsteward] Updated package installed, but CLI entrypoint could not be located.');
      return 1;
    }

    if (caps?.mode === 'branded') {
      console.log(renderRailStep('success', `Installed ${labelVersion} — restarting...`, '', caps));
    } else {
      console.log(`[pkgsteward] Installed ${labelVersion} — restarting...`);
    }

    return spawnAndWaitForRespawn({
      command: process.execPath,
      args: [binToRun, ...invocation.respawnArgs],
      env: respawnEnv,
      spawnImpl,
    });
  }

  return spawnAndWaitForRespawn({
    command: invocation.command,
    args: invocation.args,
    env: respawnEnv,
    spawnImpl,
  });
}

function spawnAndWaitForRespawn({ command, args, env, spawnImpl }) {
  return new Promise((resolveExit) => {
    const child = spawnImpl(command, args, {
      cwd: tmpdir(),
      env,
      stdio: 'inherit',
      windowsHide: true,
      shell: false,
    });

    const handlers = new Map();
    const cleanup = () => {
      for (const [sig, fn] of handlers) process.off(sig, fn);
      handlers.clear();
    };
    for (const sig of ['SIGINT', 'SIGTERM', 'SIGBREAK', 'SIGHUP']) {
      const fn = () => stopProcessTree(child);
      handlers.set(sig, fn);
      process.on(sig, fn);
    }

    child.once('error', (error) => {
      cleanup();
      console.error(`[pkgsteward] Failed to restart updated CLI: ${error.message}`);
      resolveExit(1);
    });
    child.once('close', (code, signal) => {
      cleanup();
      if (typeof code === 'number') resolveExit(code);
      else resolveExit(signal ? 0 : 1);
    });
  });
}
