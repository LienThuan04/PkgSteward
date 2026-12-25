import { spawnSync } from 'node:child_process';
import {
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  realpathSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  formatBytes,
  formatCommandHint,
  formatDuration,
  formatStatusBadge,
  hyperlink,
  renderBar,
  renderCard,
  renderDivider,
  renderErrorLine,
  renderHeroBanner,
  renderSectionHeader,
  renderTable,
  styleText,
  createSpinner,
} from './console-ui.mjs';
import { PKGSTEWARD_DEFAULTS } from './defaults-loader.mjs';
import {
  DEFAULT_API_PORT,
  DEFAULT_WEB_PORT,
  FIXED_LOOPBACK_HOST,
  probePortAvailable,
} from './port-resolver.mjs';
import {
  resolveSetupDefaultDataDir,
  validateCustomDataDirForSetup,
} from './setup-wizard.mjs';
import {
  checkForUpdates,
  compareSemver,
  parseSemver,
} from './update-check.mjs';

const PROBE_MANAGERS = Object.freeze(['npm', 'pnpm', 'yarn']);
const LOCKFILE_TO_MANAGER = Object.freeze([
  ['pnpm-lock.yaml', 'pnpm'],
  ['package-lock.json', 'npm'],
  ['npm-shrinkwrap.json', 'npm'],
  ['yarn.lock', 'yarn'],
  ['bun.lock', 'bun'],
  ['bun.lockb', 'bun'],
]);
const BUILD_CACHE_DIR_NAMES = new Set([
  '.next',
  '.nuxt',
  '.svelte-kit',
  '.turbo',
  '.parcel-cache',
  '.angular',
  'coverage',
  '.nyc_output',
  '.vite',
  '.cache',
  '.astro',
  '.output',
  '.nx',
  '.swc',
  '.webpack',
]);
const BUILD_OUTPUT_DIR_NAMES = new Set(['dist', 'build', 'out']);
const PRUNE_SCAN_DIR_NAMES = new Set([
  'node_modules',
  'dist',
  'build',
  'out',
  'coverage',
  '__fixtures__',
]);

export const TOP_LEVEL_COMMANDS = Object.freeze([
  'start',
  'doctor',
  'inspect',
  'info',
  'scan',
  'disk',
  'config',
  'update',
  'completion',
  'setup',
  'plugin',
  'help',
]);
const PLUGIN_SUBCOMMANDS = Object.freeze([
  'setup',
  'catalog',
  'list',
  'install',
  'enable',
  'disable',
  'uninstall',
  'init',
  'pack',
  'doctor',
]);
const CONFIG_SUBCOMMANDS = Object.freeze(['show', 'path']);
const COMPLETION_SHELLS = Object.freeze(['powershell', 'pwsh', 'bash', 'zsh']);

/**
 * Computes Levenshtein edit distance between two strings cleanly without external dependencies.
 */
function editDistance(a, b) {
  const s = String(a);
  const t = String(b);
  const m = s.length;
  const n = t.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const prev = Array.from({ length: n + 1 }, (_, j) => j);
  const curr = new Array(n + 1).fill(0);
  for (let i = 1; i <= m; i += 1) {
    curr[0] = i;
    for (let j = 1; j <= n; j += 1) {
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= n; j += 1) prev[j] = curr[j];
  }
  return prev[n];
}

/**
 * Returns the closest candidate string within a conservative typo distance, or null.
 */
export function suggestClosestToken(input, candidates) {
  const raw = String(input ?? '').trim().toLowerCase();
  if (!raw || !Array.isArray(candidates) || candidates.length === 0) return null;
  const maxDist = Math.min(2, Math.max(1, Math.ceil(raw.length / 2)));
  let best = null;
  let bestDist = Infinity;
  for (const cand of candidates) {
    const clean = String(cand).toLowerCase();
    const d = editDistance(raw, clean);
    if (d > 0 && d <= maxDist && d < bestDist) {
      bestDist = d;
      best = cand;
    }
  }
  return best;
}

function normalizePathKey(p, platform = process.platform) {
  const pathMod = platform === 'win32' ? path.win32 : path.posix;
  const resolved = pathMod.resolve(p);
  return platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function isSameOrInsidePath(child, parent, platform = process.platform) {
  const pathMod = platform === 'win32' ? path.win32 : path.posix;
  const c = normalizePathKey(child, platform);
  const p = normalizePathKey(parent, platform);
  if (c === p) return true;
  const rel = pathMod.relative(p, c);
  return rel !== '' && !rel.startsWith('..') && !pathMod.isAbsolute(rel);
}

function tryLstat(targetPath) {
  try {
    return lstatSync(targetPath);
  } catch (err) {
    if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) return null;
    throw err;
  }
}

function applyPlainFlag(caps, plain) {
  if (!plain || !caps) return caps;
  return { ...caps, mode: 'plain', colorLevel: 'none', hyperlinks: false };
}

function resolveSafeTmpRoot() {
  try {
    return path.resolve(realpathSync(tmpdir()));
  } catch {
    return path.resolve(tmpdir());
  }
}

function isProtectedTargetPath(
  resolvedPath,
  { platform = process.platform, homeDir = homedir(), env = process.env, tmpRoot = resolveSafeTmpRoot() } = {},
) {
  const pp = PKGSTEWARD_DEFAULTS.protectedPaths;
  const pathMod = platform === 'win32' ? path.win32 : path.posix;
  const { root } = pathMod.parse(resolvedPath);
  if (normalizePathKey(resolvedPath, platform) === normalizePathKey(root, platform)) {
    return `Refusing filesystem root "${resolvedPath}". Choose a project folder or workspace directory.`;
  }

  const insideTempWorkspace =
    Boolean(tmpRoot) &&
    isSameOrInsidePath(resolvedPath, tmpRoot, platform) &&
    normalizePathKey(resolvedPath, platform) !== normalizePathKey(tmpRoot, platform);

  if (platform === 'win32') {
    const segs = resolvedPath.slice(root.length).split(path.win32.sep).filter(Boolean);
    const firstSeg = segs[0] ?? '';
    if (new Set(pp.win32DriveLevelSubtrees).has(firstSeg.toLowerCase())) {
      return `Protected system folder "${resolvedPath}" is not allowed.`;
    }
    if (segs.length === 1 && new Set(pp.win32DriveLevelSelfNames).has(firstSeg.toLowerCase())) {
      return `Protected user-profile root "${resolvedPath}" is not allowed.`;
    }
    for (const key of pp.win32SystemEnvKeys) {
      const rootVal = env[key];
      if (rootVal && path.win32.isAbsolute(rootVal) && isSameOrInsidePath(resolvedPath, rootVal, 'win32')) {
        return `Protected system folder "${resolvedPath}" is not allowed.`;
      }
    }
    if (homeDir && path.win32.isAbsolute(homeDir)) {
      const usersRoot = path.win32.dirname(homeDir);
      if (normalizePathKey(resolvedPath, 'win32') === normalizePathKey(usersRoot, 'win32')) {
        return `Protected user-profile root "${resolvedPath}" is not allowed.`;
      }
      for (const sysProf of pp.win32SystemProfileDirs) {
        if (isSameOrInsidePath(resolvedPath, path.win32.join(usersRoot, sysProf), 'win32')) {
          return `Protected system profile "${resolvedPath}" is not allowed.`;
        }
      }
      for (const sens of pp.win32SensitiveProfileDirs) {
        if (isSameOrInsidePath(resolvedPath, path.win32.join(homeDir, sens), 'win32')) {
          return `Sensitive folder "${resolvedPath}" is not allowed.`;
        }
      }
      if (!insideTempWorkspace && isSameOrInsidePath(resolvedPath, path.win32.join(homeDir, 'AppData'), 'win32')) {
        return `Protected AppData folder "${resolvedPath}" is not allowed.`;
      }
    }
  } else {
    for (const subtree of pp.posixProtectedSubtrees) {
      if (isSameOrInsidePath(resolvedPath, subtree, platform)) {
        return `Protected system folder "${resolvedPath}" is not allowed.`;
      }
    }
    for (const exact of pp.posixExactProtectedRoots) {
      if (normalizePathKey(resolvedPath, platform) === normalizePathKey(exact, platform)) {
        return `Protected system folder "${resolvedPath}" is not allowed.`;
      }
    }
    if (homeDir && path.posix.isAbsolute(homeDir)) {
      const homeParent = path.posix.dirname(homeDir);
      if (normalizePathKey(resolvedPath, platform) === normalizePathKey(homeParent, platform)) {
        return `Protected user-profile root "${resolvedPath}" is not allowed.`;
      }
      for (const sens of pp.win32SensitiveProfileDirs) {
        if (isSameOrInsidePath(resolvedPath, path.posix.join(homeDir, sens), platform)) {
          return `Sensitive folder "${resolvedPath}" is not allowed.`;
        }
      }
    }
  }

  return null;
}

function validateSafeInspectDir(rawPath, { cwd = process.cwd(), platform = process.platform, homeDir = homedir(), env = process.env } = {}) {
  const candidate = path.resolve(cwd, rawPath || '.');
  let st;
  try {
    st = lstatSync(candidate);
  } catch (err) {
    return { ok: false, exitCode: 1, message: `Path does not exist: "${candidate}" (${err?.code || err?.message})` };
  }
  if (st.isSymbolicLink()) {
    return { ok: false, exitCode: 1, message: `Refusing symlinked root path: "${candidate}". Pass the real folder path.` };
  }
  if (!st.isDirectory()) {
    return { ok: false, exitCode: 1, message: `Path is not a directory: "${candidate}"` };
  }
  let realTarget;
  try {
    realTarget = path.resolve(realpathSync(candidate));
  } catch {
    return { ok: false, exitCode: 1, message: `Cannot resolve real path for "${candidate}".` };
  }
  const protErr = isProtectedTargetPath(realTarget, { platform, homeDir, env });
  if (protErr) {
    return { ok: false, exitCode: 2, message: protErr };
  }
  return { ok: true, dir: realTarget };
}

function readRegularJson(filePath) {
  const st = lstatSync(filePath);
  if (st.isSymbolicLink() || !st.isFile()) {
    throw new Error(`Refusing symlinked or non-regular file at "${filePath}"`);
  }
  const raw = readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
  return JSON.parse(raw);
}

function readRegularTextLine(filePath) {
  if (!existsSync(filePath)) return null;
  const st = lstatSync(filePath);
  if (st.isSymbolicLink() || !st.isFile()) return null;
  const lines = readFileSync(filePath, 'utf8')
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#'));
  return lines[0] ?? null;
}

/**
 * Checks whether an active Node.js version satisfies a declared `.nvmrc`, `.node-version`, or `engines.node` spec.
 */
export function checkNodeEngineCompat(activeVersion, rawSpec) {
  if (!rawSpec || typeof rawSpec !== 'string' || !rawSpec.trim()) {
    return { status: 'unspecified', reason: 'No constraint declared' };
  }
  const activeParsed = parseSemver(activeVersion);
  if (!activeParsed) {
    return { status: 'unknown', reason: `Unrecognized active Node version "${activeVersion}"` };
  }

  const trimmed = rawSpec.trim();
  if (/^(?:lts(?:\/\*|\/[a-z0-9_-]+)?|node|stable)$/i.test(trimmed)) {
    return { status: 'unknown', reason: `Alias "${trimmed}" depends on installed LTS channel` };
  }

  const parseBoundTuple = (token) => {
    const clean = token.replace(/^v/i, '').trim();
    if (!clean || clean === '*' || clean.toLowerCase() === 'x') return { any: true };
    const m = /^(\d+)(?:\.(\d+|x|\*)(?:\.(\d+|x|\*))?)?(?:-([0-9A-Za-z.-]+))?$/i.exec(clean);
    if (!m) return null;
    const major = Number(m[1]);
    const minor = m[2] && !/^[x*]$/i.test(m[2]) ? Number(m[2]) : null;
    const patch = m[3] && !/^[x*]$/i.test(m[3]) ? Number(m[3]) : null;
    return { any: false, major, minor, patch, pre: m[4] || '' };
  };

  const toSemverString = (major, minor = 0, patch = 0, pre = '') =>
    `${major}.${minor}.${patch}${pre ? `-${pre}` : ''}`;

  const matchesSingleComparator = (comp) => {
    const m = /^(>=|<=|>|<|=|\^|~)?(.+)$/.exec(comp);
    if (!m) return null;
    const op = m[1] || '=';
    const t = parseBoundTuple(m[2]);
    if (!t) return null;
    if (t.any) return true;

    const minVer = toSemverString(t.major, t.minor ?? 0, t.patch ?? 0, t.pre);
    if (op === '=') {
      if (t.minor === null) {
        const lower = toSemverString(t.major, 0, 0);
        const upper = toSemverString(t.major + 1, 0, 0);
        return compareSemver(activeParsed, lower) >= 0 && compareSemver(activeParsed, upper) < 0;
      }
      if (t.patch === null) {
        const lower = toSemverString(t.major, t.minor, 0);
        const upper = toSemverString(t.major, t.minor + 1, 0);
        return compareSemver(activeParsed, lower) >= 0 && compareSemver(activeParsed, upper) < 0;
      }
      return compareSemver(activeParsed, minVer) === 0;
    }
    if (op === '>=') return compareSemver(activeParsed, minVer) >= 0;
    if (op === '>') {
      if (t.minor === null) {
        return compareSemver(activeParsed, toSemverString(t.major + 1, 0, 0)) >= 0;
      }
      if (t.patch === null) {
        return compareSemver(activeParsed, toSemverString(t.major, t.minor + 1, 0)) >= 0;
      }
      return compareSemver(activeParsed, minVer) > 0;
    }
    if (op === '<=') {
      if (t.minor === null) {
        return compareSemver(activeParsed, toSemverString(t.major + 1, 0, 0)) < 0;
      }
      if (t.patch === null) {
        return compareSemver(activeParsed, toSemverString(t.major, t.minor + 1, 0)) < 0;
      }
      return compareSemver(activeParsed, minVer) <= 0;
    }
    if (op === '<') {
      return compareSemver(activeParsed, minVer) < 0;
    }
    if (op === '^') {
      let upper;
      if (t.major > 0) upper = toSemverString(t.major + 1, 0, 0);
      else if ((t.minor ?? 0) > 0) upper = toSemverString(0, (t.minor ?? 0) + 1, 0);
      else upper = toSemverString(0, 0, (t.patch ?? 0) + 1);
      return compareSemver(activeParsed, minVer) >= 0 && compareSemver(activeParsed, upper) < 0;
    }
    if (op === '~') {
      const upper =
        t.minor === null
          ? toSemverString(t.major + 1, 0, 0)
          : toSemverString(t.major, t.minor + 1, 0);
      return compareSemver(activeParsed, minVer) >= 0 && compareSemver(activeParsed, upper) < 0;
    }
    return null;
  };

  const branches = trimmed.split('||').map((b) => b.trim()).filter(Boolean);
  if (branches.length === 0) {
    return { status: 'unknown', reason: `Unrecognized constraint "${trimmed}"` };
  }

  let parsedAnyBranch = false;
  for (const branch of branches) {
    // Handle `A - B` hyphen range cleanly
    const hyphenMatch = /^(\S+)\s+-\s+(\S+)$/.exec(branch);
    let tokens;
    if (hyphenMatch) {
      tokens = [`>=${hyphenMatch[1]}`, `<=${hyphenMatch[2]}`];
    } else {
      tokens = branch
        .replace(/([><=~^]+)\s+/g, '$1')
        .split(/\s+/)
        .filter(Boolean);
    }

    let branchValid = true;
    let branchMatch = true;
    for (const tok of tokens) {
      const matched = matchesSingleComparator(tok);
      if (matched === null) {
        branchValid = false;
        break;
      }
      if (!matched) branchMatch = false;
    }
    if (branchValid) {
      parsedAnyBranch = true;
      if (branchMatch) {
        return { status: 'compatible', reason: `v${activeParsed.major}.${activeParsed.minor}.${activeParsed.patch} satisfies "${trimmed}"` };
      }
    }
  }

  if (!parsedAnyBranch) {
    return { status: 'unknown', reason: `Unrecognized constraint "${trimmed}"` };
  }
  return {
    status: 'incompatible',
    reason: `Node v${activeParsed.major}.${activeParsed.minor}.${activeParsed.patch} does not match "${trimmed}"`,
  };
}

/**
 * Safely measures unique apparent file bytes inside a directory without following symlinks
 * and without double-counting hardlinked files (same dev:ino).
 */
export function measureDirectoryBytesSafe(targetDir) {
  let rootSt;
  try {
    rootSt = lstatSync(targetDir);
  } catch {
    return { bytes: 0, files: 0, skipped: true };
  }
  if (rootSt.isSymbolicLink() || !rootSt.isDirectory()) {
    return { bytes: 0, files: 0, skipped: true };
  }

  let bytes = 0;
  let files = 0;
  const seenInodes = new Set();
  const stack = [targetDir];

  while (stack.length > 0) {
    const dir = stack.pop();
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
        continue;
      }
      if (!entry.isFile()) continue;
      let st;
      try {
        st = lstatSync(full);
      } catch {
        continue;
      }
      if (st.isSymbolicLink() || !st.isFile()) continue;
      if (st.ino > 0) {
        const key = `${st.dev}:${st.ino}`;
        if (seenInodes.has(key)) continue;
        seenInodes.add(key);
      }
      bytes += st.size;
      files += 1;
    }
  }

  return { bytes, files, skipped: false };
}

/**
 * Probes installed package managers from the closed allowlist (`npm`, `pnpm`, `yarn`) safely.
 */
export function detectPackageManagers({ platform = process.platform, env = process.env } = {}) {
  const detected = [];
  for (const tool of PROBE_MANAGERS) {
    if (platform === 'win32') {
      const whereRes = spawnSync('where.exe', [tool], {
        env,
        encoding: 'utf8',
        shell: false,
        windowsHide: true,
        timeout: 2500,
      });
      if (whereRes.error || whereRes.status !== 0) continue;
      const candidates = (whereRes.stdout || '')
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
      const exePath = candidates.find((p) => p.toLowerCase().endsWith('.exe'));
      const verRes = exePath
        ? spawnSync(exePath, ['--version'], {
            env,
            encoding: 'utf8',
            shell: false,
            windowsHide: true,
            timeout: 3000,
          })
        : spawnSync(env.ComSpec || 'cmd.exe', ['/d', '/c', `${tool}.cmd`, '--version'], {
            env,
            encoding: 'utf8',
            shell: false,
            windowsHide: true,
            timeout: 3000,
          });
      if (!verRes.error && verRes.status === 0) {
        const ver = (verRes.stdout || '').trim().split(/\r?\n/)[0] || '';
        if (ver) detected.push({ name: tool, version: ver, path: candidates[0] });
      }
      continue;
    }

    const res = spawnSync(tool, ['--version'], {
      env,
      encoding: 'utf8',
      shell: false,
      timeout: 3000,
    });
    if (!res.error && res.status === 0) {
      const ver = (res.stdout || '').trim().split(/\r?\n/)[0] || '';
      if (ver) detected.push({ name: tool, version: ver });
    }
  }
  return detected;
}

function parseWorkspacePatterns(projectDir, pkgJson) {
  if (Array.isArray(pkgJson.workspaces)) {
    return pkgJson.workspaces.map((item) => String(item).trim()).filter(Boolean);
  }
  if (Array.isArray(pkgJson.workspaces?.packages)) {
    return pkgJson.workspaces.packages.map((item) => String(item).trim()).filter(Boolean);
  }
  const pnpmWsPath = path.join(projectDir, 'pnpm-workspace.yaml');
  if (!existsSync(pnpmWsPath)) return [];
  try {
    const st = lstatSync(pnpmWsPath);
    if (st.isSymbolicLink() || !st.isFile()) return [];
    const lines = readFileSync(pnpmWsPath, 'utf8').split(/\r?\n/);
    const patterns = [];
    let inPackages = false;
    for (const raw of lines) {
      const clean = raw.replace(/#.*$/, '').trim();
      if (!clean) continue;
      if (/^packages\s*:/.test(clean)) {
        inPackages = true;
        continue;
      }
      if (inPackages) {
        if (/^[a-zA-Z0-9_-]+\s*:/.test(clean)) {
          inPackages = false;
          continue;
        }
        const m = /^-\s*(?:['"]([^'"]+)['"]|(\S+))$/.exec(clean);
        if (m) patterns.push((m[1] || m[2]).trim());
      }
    }
    return patterns;
  } catch {
    return [];
  }
}

function inspectProjectDir(projectDir, { includeSize = true, activeNode = process.versions.node } = {}) {
  const pkgPath = path.join(projectDir, 'package.json');
  const pkg = readRegularJson(pkgPath);
  if (!pkg || typeof pkg !== 'object' || Array.isArray(pkg)) {
    throw new Error(`Invalid package.json object in "${projectDir}"`);
  }

  const lockfiles = [];
  let lockManager = null;
  for (const [lockName, mgr] of LOCKFILE_TO_MANAGER) {
    const candidate = path.join(projectDir, lockName);
    try {
      const st = lstatSync(candidate);
      if (!st.isSymbolicLink() && st.isFile()) {
        lockfiles.push(lockName);
        if (!lockManager) lockManager = mgr;
      }
    } catch {
      // Missing lockfile.
    }
  }

  const packageManager = typeof pkg.packageManager === 'string' && pkg.packageManager.trim()
    ? pkg.packageManager.trim()
    : null;
  const declaredPmName = packageManager ? packageManager.split('@')[0].trim() : null;
  const inferredManager = declaredPmName || lockManager || 'npm';

  const workspacePatterns = parseWorkspacePatterns(projectDir, pkg);
  const nvmrc = readRegularTextLine(path.join(projectDir, '.nvmrc'));
  const nodeVersionFile = readRegularTextLine(path.join(projectDir, '.node-version'));
  const enginesNode = typeof pkg.engines?.node === 'string' && pkg.engines.node.trim()
    ? pkg.engines.node.trim()
    : null;

  const compatChecks = [
    ...(enginesNode ? [{ source: 'engines.node', spec: enginesNode, ...checkNodeEngineCompat(activeNode, enginesNode) }] : []),
    ...(nvmrc ? [{ source: '.nvmrc', spec: nvmrc, ...checkNodeEngineCompat(activeNode, nvmrc) }] : []),
    ...(nodeVersionFile ? [{ source: '.node-version', spec: nodeVersionFile, ...checkNodeEngineCompat(activeNode, nodeVersionFile) }] : []),
  ];

  const depsCount = Object.keys(pkg.dependencies ?? {}).length;
  const devDepsCount = Object.keys(pkg.devDependencies ?? {}).length;
  const peerDepsCount = Object.keys(pkg.peerDependencies ?? {}).length;
  const optionalDepsCount = Object.keys(pkg.optionalDependencies ?? {}).length;
  const totalDeps = depsCount + devDepsCount + peerDepsCount + optionalDepsCount;
  const scripts = Object.keys(pkg.scripts ?? {});

  let nodeModulesBytes = null;
  let buildCacheBytes = null;
  let buildOutputBytes = null;
  let totalReclaimableBytes = null;
  const targets = [];

  if (includeSize) {
    nodeModulesBytes = 0;
    buildCacheBytes = 0;
    buildOutputBytes = 0;

    let entries = [];
    try {
      entries = readdirSync(projectDir, { withFileTypes: true });
    } catch {
      entries = [];
    }
    for (const entry of entries) {
      if (entry.isSymbolicLink() || !entry.isDirectory()) continue;
      let kind = null;
      if (entry.name === 'node_modules') kind = 'node_modules';
      else if (BUILD_CACHE_DIR_NAMES.has(entry.name)) kind = 'build_cache';
      else if (BUILD_OUTPUT_DIR_NAMES.has(entry.name)) kind = 'build_output';
      if (!kind) continue;

      const full = path.join(projectDir, entry.name);
      const measured = measureDirectoryBytesSafe(full);
      if (measured.skipped) continue;
      if (kind === 'node_modules') nodeModulesBytes += measured.bytes;
      else if (kind === 'build_cache') buildCacheBytes += measured.bytes;
      else buildOutputBytes += measured.bytes;
      targets.push({ name: entry.name, kind, bytes: measured.bytes, files: measured.files, path: full });
    }
    targets.sort((a, b) => b.bytes - a.bytes);
    totalReclaimableBytes = nodeModulesBytes + buildCacheBytes + buildOutputBytes;
  }

  const warnings = [];
  if (lockfiles.length > 1) {
    warnings.push(`Multiple lockfiles found (${lockfiles.join(', ')})`);
  }
  if (lockfiles.length === 0 && totalDeps > 0 && workspacePatterns.length === 0) {
    warnings.push('No lockfile found for project with declared dependencies');
  }
  for (const chk of compatChecks) {
    if (chk.status === 'incompatible') {
      warnings.push(`${chk.source}: ${chk.reason}`);
    }
  }

  return {
    name: typeof pkg.name === 'string' && pkg.name.trim() ? pkg.name.trim() : path.basename(projectDir),
    version: typeof pkg.version === 'string' && pkg.version.trim() ? pkg.version.trim() : null,
    private: Boolean(pkg.private),
    type: pkg.type === 'module' ? 'module' : 'commonjs',
    license: typeof pkg.license === 'string' ? pkg.license : null,
    description: typeof pkg.description === 'string' ? pkg.description.trim() : null,
    path: projectDir,
    packageManager,
    inferredManager,
    lockfiles,
    isMonorepo: workspacePatterns.length > 0,
    workspacePatterns,
    nodeRequirements: {
      activeNode,
      enginesNode,
      nvmrc,
      nodeVersionFile,
      checks: compatChecks,
    },
    dependencies: {
      dependencies: depsCount,
      devDependencies: devDepsCount,
      peerDependencies: peerDepsCount,
      optionalDependencies: optionalDepsCount,
      total: totalDeps,
    },
    scripts,
    disk: includeSize
      ? {
          nodeModulesBytes,
          buildCacheBytes,
          buildOutputBytes,
          totalReclaimableBytes,
          targets,
        }
      : null,
    warnings,
  };
}

function parseCommonFlags(argv, { knownFlags = [], valueFlags = [], maxPositionals = 1 } = {}) {
  const positionals = [];
  const parsed = { json: false, plain: false, help: false };
  const allFlagNames = [...new Set(['--json', '--plain', '--help', '-h', ...knownFlags, ...valueFlags])];

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--json') {
      parsed.json = true;
      continue;
    }
    if (arg === '--plain') {
      parsed.plain = true;
      continue;
    }
    if (arg === '--help' || arg === '-h') {
      parsed.help = true;
      continue;
    }
    if (knownFlags.includes(arg)) {
      parsed[arg] = true;
      continue;
    }

    const eqIdx = arg.indexOf('=');
    if (eqIdx > 0) {
      const flagName = arg.slice(0, eqIdx);
      const flagVal = arg.slice(eqIdx + 1);
      if (valueFlags.includes(flagName)) {
        if (!flagVal.trim()) {
          return { ok: false, exitCode: 2, message: `${flagName} requires a non-empty value.` };
        }
        parsed[flagName] = flagVal;
        continue;
      }
    }

    if (valueFlags.includes(arg)) {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('-')) {
        return { ok: false, exitCode: 2, message: `${arg} requires a value.` };
      }
      parsed[arg] = next;
      i += 1;
      continue;
    }

    if (arg.startsWith('-')) {
      const suggestion = suggestClosestToken(arg.split('=')[0], allFlagNames);
      const hint = suggestion ? ` Did you mean "${suggestion}"?` : '';
      return { ok: false, exitCode: 2, message: `Unknown option ${JSON.stringify(arg)}.${hint}` };
    }

    if (positionals.length >= maxPositionals) {
      return { ok: false, exitCode: 2, message: `Unexpected extra argument ${JSON.stringify(arg)}.` };
    }
    positionals.push(arg);
  }

  return { ok: true, positionals, flags: parsed };
}

function parseBoundedIntOption(raw, label, min, max, fallback) {
  if (raw === undefined) return { ok: true, value: fallback };
  const clean = String(raw).trim();
  const n = Number(clean);
  if (!/^\d+$/.test(clean) || !Number.isSafeInteger(n) || n < min || n > max) {
    return { ok: false, exitCode: 2, message: `${label} must be an integer from ${min} to ${max} (got ${JSON.stringify(raw)}).` };
  }
  return { ok: true, value: n };
}

function emitBanner(badge, subtitle, version, meta, caps, stdout) {
  if (caps.mode !== 'branded') return;
  stdout.write('\n');
  stdout.write(
    `${renderHeroBanner({
      modeBadge: badge,
      subtitle,
      version,
      meta,
      caps,
    })}\n\n${renderDivider(caps)}\n\n`,
  );
}

/**
 * Prints comprehensive environment, data-dir, plugin, port, and runtime diagnostics without starting services.
 */
export async function runDoctorCommand({
  restArgs = [],
  layout,
  version,
  cliName = PKGSTEWARD_DEFAULTS.runtime.packageName,
  caps,
  env = process.env,
  stdout = process.stdout,
  stderr = process.stderr,
  deps = {},
} = {}) {
  const parsed = parseCommonFlags(restArgs, {
    knownFlags: ['--check-update'],
    valueFlags: ['--data-dir'],
    maxPositionals: 0,
  });
  if (!parsed.ok) {
    stderr.write(`[${cliName}] ${parsed.message}\n`);
    return parsed.exitCode;
  }
  if (parsed.flags.help) {
    stdout.write(
      `Usage: ${cliName} doctor [options]\n\n` +
        'Check Node.js, package managers, runtime data directory, plugins, ports, and build readiness.\n\n' +
        'Options:\n' +
        '  --check-update      Also check npm registry / GitHub Releases for newer PkgSteward versions\n' +
        '  --data-dir <dir>    Inspect a custom PKGSTEWARD_DATA_DIR location\n' +
        '  --plain             Force plain text output without ANSI styling\n' +
        '  --json              Output machine-readable JSON\n' +
        '  -h, --help          Show this help message\n',
    );
    return 0;
  }

  caps = applyPlainFlag(caps, parsed.flags.plain);

  const explicitDataDir = parsed.flags['--data-dir'];
  if (explicitDataDir) {
    const validCustom = validateCustomDataDirForSetup(explicitDataDir, { env, pkgRoot: layout.pkgRoot });
    if (!validCustom.ok) {
      stderr.write(`[${cliName}] ${validCustom.message}\n`);
      return 2;
    }
  }

  const checks = [];
  const activeNode = deps.nodeVersion ?? process.versions.node;
  const minNode = PKGSTEWARD_DEFAULTS.runtime.supportedNodeMinimum;
  const nodeOk = parseSemver(activeNode) !== null && compareSemver(activeNode, minNode) >= 0;
  checks.push({
    id: 'node',
    scope: 'Node.js',
    status: nodeOk ? 'ok' : 'fail',
    message: nodeOk
      ? `v${activeNode} (meets >= ${minNode})`
      : `v${activeNode} is below required >= ${minNode}`,
  });

  const managers = (deps.detectManagers ?? detectPackageManagers)({ env });
  checks.push({
    id: 'managers',
    scope: 'Toolchain',
    status: managers.length > 0 ? 'ok' : 'warn',
    message: managers.length > 0
      ? managers.map((m) => `${m.name} ${m.version}`).join(' · ')
      : 'No npm, pnpm, or yarn executable found on PATH',
  });

  if (managers.some((m) => m.name === 'pnpm')) {
    const pnpmHome = typeof env.PNPM_HOME === 'string' && env.PNPM_HOME.trim() ? env.PNPM_HOME.trim() : null;
    let pnpmHomeOk = false;
    if (pnpmHome) {
      try {
        const st = lstatSync(pnpmHome);
        pnpmHomeOk = !st.isSymbolicLink() && st.isDirectory();
      } catch {
        pnpmHomeOk = false;
      }
    }
    checks.push({
      id: 'pnpm-home',
      scope: 'PNPM_HOME',
      status: pnpmHomeOk ? 'ok' : 'warn',
      message: pnpmHomeOk
        ? pnpmHome
        : 'Unset or missing (run "pnpm setup" for pnpm globals)',
    });
  }

  let resolvedData;
  try {
    resolvedData = resolveSetupDefaultDataDir({
      explicitDataDir,
      env,
      pkgRoot: layout.pkgRoot,
    });
  } catch (err) {
    resolvedData = { dataDir: explicitDataDir || '(unresolved)', tier: 'error', error: err.message };
  }

  if (resolvedData.error) {
    checks.push({
      id: 'data-dir',
      scope: 'Data dir',
      status: 'fail',
      message: resolvedData.error,
    });
  } else {
    const settingsPath = path.join(resolvedData.dataDir, PKGSTEWARD_DEFAULTS.paths.settingsFileName);
    let dataStatus = 'warn';
    let dataMsg = `Not initialized yet (${resolvedData.dataDir}). Run "${cliName} setup"`;
    try {
      const dirSt = tryLstat(resolvedData.dataDir);
      if (dirSt && (dirSt.isSymbolicLink() || !dirSt.isDirectory())) {
        dataStatus = 'fail';
        dataMsg = `Refusing symlinked or non-directory path: ${resolvedData.dataDir}`;
      } else {
        const settingsSt = tryLstat(settingsPath);
        if (settingsSt && (settingsSt.isSymbolicLink() || !settingsSt.isFile())) {
          dataStatus = 'fail';
          dataMsg = `Refusing symlinked or non-regular settings.json: ${settingsPath}`;
        } else if (settingsSt) {
          readRegularJson(settingsPath);
          dataStatus = 'ok';
          dataMsg = `${resolvedData.dataDir} (${resolvedData.tier})`;
        }
      }
    } catch (err) {
      dataStatus = 'fail';
      dataMsg = `Invalid settings.json: ${err instanceof Error ? err.message : String(err)}`;
    }
    checks.push({
      id: 'data-dir',
      scope: 'Data dir',
      status: dataStatus,
      message: dataMsg,
    });
  }

  try {
    let runDoctorPlugins = deps.doctorPlugins;
    if (!runDoctorPlugins) {
      const opsPath = path.join(layout.pluginsDir, 'lib', 'harness-ops.mjs');
      const opsMod = await import(pathToFileURL(opsPath).href);
      runDoctorPlugins = opsMod.doctorPlugins;
    }
    const plugRes = runDoctorPlugins({
      harnessDir: layout.pluginsDir,
      dataDir: resolvedData.error ? undefined : resolvedData.dataDir,
    });
    const badChecks = (plugRes.checks ?? []).filter((c) => c.status !== 'ok');
    checks.push({
      id: 'plugins',
      scope: 'Plugins',
      status: plugRes.ok ? (badChecks.length > 0 ? 'warn' : 'ok') : 'fail',
      message: badChecks.length === 0
        ? `Catalog, schema, and runtime plugins healthy`
        : badChecks.map((c) => c.message).join('; '),
    });
  } catch (err) {
    checks.push({
      id: 'plugins',
      scope: 'Plugins',
      status: 'warn',
      message: `Plugin check skipped (${err instanceof Error ? err.message : String(err)})`,
    });
  }

  const probe = deps.probePort ?? probePortAvailable;
  const [webProbe, apiProbe] = await Promise.all([
    probe(DEFAULT_WEB_PORT, FIXED_LOOPBACK_HOST),
    probe(DEFAULT_API_PORT, FIXED_LOOPBACK_HOST),
  ]);
  const busyPorts = [];
  if (!webProbe.available) busyPorts.push(DEFAULT_WEB_PORT);
  if (!apiProbe.available) busyPorts.push(DEFAULT_API_PORT);
  checks.push({
    id: 'ports',
    scope: 'Loopback',
    status: busyPorts.length === 0 ? 'ok' : 'warn',
    message: busyPorts.length === 0
      ? `Ports ${DEFAULT_WEB_PORT} & ${DEFAULT_API_PORT} free on ${FIXED_LOOPBACK_HOST}`
      : `Port(s) ${busyPorts.join(', ')} in use on ${FIXED_LOOPBACK_HOST} (auto-probes next free port)`,
  });

  const hasApi = existsSync(layout.apiMain);
  const hasWeb = existsSync(layout.webBuildId);
  checks.push({
    id: 'runtime',
    scope: 'Runtime',
    status: hasApi && hasWeb ? 'ok' : 'fail',
    message: hasApi && hasWeb
      ? `${layout.kind === 'packaged' ? 'Packaged' : 'Built monorepo'} artifacts ready`
      : 'Missing build artifacts (run "pnpm build" in source checkout)',
  });

  let updateInfo = null;
  if (parsed.flags['--check-update']) {
    const updater = deps.checkForUpdates ?? checkForUpdates;
    updateInfo = await updater({
      pkgRoot: layout.pkgRoot,
      dataDir: resolvedData.error ? undefined : resolvedData.dataDir,
      env,
      forceRefresh: true,
    });
    if (updateInfo.status === 'update-available') {
      checks.push({
        id: 'update',
        scope: 'Update',
        status: 'warn',
        message: `v${updateInfo.currentVersion} -> v${updateInfo.latestVersion} available (${updateInfo.upgradeCommand})`,
      });
    } else if (updateInfo.status === 'up-to-date') {
      checks.push({
        id: 'update',
        scope: 'Update',
        status: 'ok',
        message: `Latest version v${updateInfo.currentVersion}`,
      });
    } else {
      checks.push({
        id: 'update',
        scope: 'Update',
        status: 'warn',
        message: updateInfo.disabledByEnv
          ? 'Disabled by environment (PKGSTEWARD_NO_UPDATE_CHECK / CI)'
          : `Check unavailable (${updateInfo.error || 'offline'})`,
      });
    }
  }

  const counts = {
    ok: checks.filter((c) => c.status === 'ok').length,
    warn: checks.filter((c) => c.status === 'warn').length,
    fail: checks.filter((c) => c.status === 'fail').length,
  };
  const healthy = counts.fail === 0;
  const payload = {
    ok: healthy,
    version,
    platform: process.platform,
    layout: layout.kind,
    dataDir: resolvedData.dataDir,
    managers,
    counts,
    checks,
    ...(updateInfo ? { update: updateInfo } : {}),
  };

  if (parsed.flags.json) {
    stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
    return healthy ? 0 : 1;
  }

  if (caps.mode === 'branded') {
    emitBanner('DOCTOR', 'Workspace Health & Environment Diagnostics', version, `${process.platform} · Node v${activeNode}`, caps, stdout);
    const scopeW = Math.max(10, ...checks.map((c) => c.scope.length)) + 1;
    const rows = checks.map((c) => {
      const badge = formatStatusBadge(c.status, c.scope.padEnd(scopeW, ' '), caps);
      return `${badge} ${c.message}`;
    });
    const summary = `${counts.ok} ok · ${counts.warn} warn${counts.fail ? ` · ${counts.fail} fail` : ''}`;
    stdout.write(
      `${renderCard({
        title: healthy ? 'Environment Healthy' : 'Environment Issues Found',
        rightText: summary,
        tone: healthy ? (counts.warn > 0 ? 'warn' : 'success') : 'error',
        prefixFirst: '  ',
        prefixRest: '  ',
        rows,
        footer: healthy
          ? `Run "${cliName}" to launch UI · Add "--check-update" to check updates`
          : `Resolve failed items above before starting ${cliName}`,
        caps,
      })}\n\n`,
    );
  } else {
    stdout.write(`PkgSteward Doctor v${version} (${process.platform}, Node v${activeNode})\n`);
    for (const c of checks) {
      stdout.write(`  [${c.status.toUpperCase().padEnd(4, ' ')}] ${c.scope}: ${c.message}\n`);
    }
    stdout.write(`Summary: ${counts.ok} ok, ${counts.warn} warn, ${counts.fail} fail\n`);
  }

  return healthy ? 0 : 1;
}

/**
 * Inspects a single Node.js project directory without starting the web server.
 */
export function runInspectCommand({
  restArgs = [],
  version,
  cliName = PKGSTEWARD_DEFAULTS.runtime.packageName,
  caps,
  env = process.env,
  cwd = process.cwd(),
  stdout = process.stdout,
  stderr = process.stderr,
} = {}) {
  const parsed = parseCommonFlags(restArgs, {
    knownFlags: ['--no-size'],
    valueFlags: [],
    maxPositionals: 1,
  });
  if (!parsed.ok) {
    stderr.write(`[${cliName}] ${parsed.message}\n`);
    return parsed.exitCode;
  }
  if (parsed.flags.help) {
    stdout.write(
      `Usage: ${cliName} inspect [path] [options]\n` +
        `Alias: ${cliName} info [path] [options]\n\n` +
        'Inspect package metadata, lockfile, Node compatibility, dependencies, and disk footprint.\n\n' +
        'Options:\n' +
        '  --no-size           Skip node_modules and cache byte measurement\n' +
        '  --plain             Force plain text output without ANSI styling\n' +
        '  --json              Output machine-readable JSON\n' +
        '  -h, --help          Show this help message\n',
    );
    return 0;
  }

  caps = applyPlainFlag(caps, parsed.flags.plain);

  const targetRes = validateSafeInspectDir(parsed.positionals[0] || '.', { cwd, env });
  if (!targetRes.ok) {
    stderr.write(`[${cliName}] ${targetRes.message}\n`);
    return targetRes.exitCode;
  }

  const pkgJsonPath = path.join(targetRes.dir, 'package.json');
  if (!existsSync(pkgJsonPath)) {
    const msg = `No package.json found in "${targetRes.dir}". Try "${cliName} scan" to discover projects.`;
    if (caps.mode === 'branded' && !parsed.flags.json) {
      stderr.write(`\n${renderErrorLine('inspect', msg, caps)}\n\n`);
    } else {
      stderr.write(`[${cliName}] ${msg}\n`);
    }
    return 1;
  }

  let report;
  try {
    report = inspectProjectDir(targetRes.dir, { includeSize: !parsed.flags['--no-size'] });
  } catch (err) {
    stderr.write(`[${cliName}] ${err instanceof Error ? err.message : String(err)}\n`);
    return 1;
  }

  const payload = { ok: true, ...report };
  if (parsed.flags.json) {
    stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
    return 0;
  }

  if (caps.mode === 'branded') {
    emitBanner('INSPECT', 'Project Metadata & Dependency Snapshot', version, report.path, caps, stdout);
    const verLabel = report.version ? `v${report.version}` : 'unversioned';
    const visLabel = report.private ? 'private' : 'public';
    const lockLabel = report.lockfiles.length > 0 ? report.lockfiles.join(', ') : 'none';
    const compatLine = report.nodeRequirements.checks.length > 0
      ? report.nodeRequirements.checks.map((c) => `${c.source}=${c.spec} (${c.status})`).join(' · ')
      : `no constraint declared (running v${report.nodeRequirements.activeNode})`;

    const rows = [
      `${styleText('Package:   ', 'muted', caps)} ${styleText(report.name, 'white', caps, { bold: true })} ${styleText(`${verLabel} · ${visLabel} · ${report.type}`, 'subtle', caps)}`,
      `${styleText('Manager:   ', 'muted', caps)} ${report.packageManager ?? `${report.inferredManager} (inferred)`}`,
      `${styleText('Lockfile:  ', 'muted', caps)} ${lockLabel}`,
      `${styleText('Workspace: ', 'muted', caps)} ${report.isMonorepo ? `monorepo (${report.workspacePatterns.join(', ')})` : 'single package'}`,
      `${styleText('Node reqs: ', 'muted', caps)} ${compatLine}`,
      `${styleText('Packages:  ', 'muted', caps)} ${report.dependencies.total} (${report.dependencies.dependencies} prod, ${report.dependencies.devDependencies} dev, ${report.dependencies.peerDependencies} peer)`,
      `${styleText('Scripts:   ', 'muted', caps)} ${report.scripts.length > 0 ? report.scripts.slice(0, 8).join(', ') + (report.scripts.length > 8 ? ` (+${report.scripts.length - 8} more)` : '') : 'none'}`,
    ];

    if (report.disk) {
      rows.push(
        `${styleText('Footprint: ', 'muted', caps)} ${styleText(formatBytes(report.disk.totalReclaimableBytes), 'warn', caps, { bold: true })} (node_modules ${formatBytes(report.disk.nodeModulesBytes)} · caches ${formatBytes(report.disk.buildCacheBytes)} · outputs ${formatBytes(report.disk.buildOutputBytes)})`,
      );
    }
    for (const w of report.warnings) {
      rows.push(`${formatStatusBadge('warn', w, caps)}`);
    }

    stdout.write(
      `${renderCard({
        title: `${report.name}`,
        rightText: verLabel,
        tone: report.warnings.length > 0 ? 'warn' : 'success',
        prefixFirst: '  ',
        prefixRest: '  ',
        rows,
        footer: `Run "${cliName}" to inspect full dependency tree & advisories in browser`,
        caps,
      })}\n\n`,
    );
  } else {
    stdout.write(`${report.name} (${report.version ?? 'unversioned'}) — ${report.path}\n`);
    stdout.write(`  Manager:   ${report.packageManager ?? `${report.inferredManager} (inferred)`}\n`);
    stdout.write(`  Lockfile:  ${report.lockfiles.join(', ') || 'none'}\n`);
    stdout.write(`  Packages:  ${report.dependencies.total} (${report.dependencies.dependencies} prod, ${report.dependencies.devDependencies} dev)\n`);
    if (report.disk) {
      stdout.write(`  Footprint: ${formatBytes(report.disk.totalReclaimableBytes)} (node_modules ${formatBytes(report.disk.nodeModulesBytes)})\n`);
    }
    for (const w of report.warnings) stdout.write(`  Warning:   ${w}\n`);
  }

  return 0;
}

/**
 * Scans a workspace directory cleanly without following symlinks and renders a compact summary table.
 */
export function runScanCommand({
  restArgs = [],
  version,
  cliName = PKGSTEWARD_DEFAULTS.runtime.packageName,
  caps,
  env = process.env,
  cwd = process.cwd(),
  stdout = process.stdout,
  stderr = process.stderr,
} = {}) {
  const parsed = parseCommonFlags(restArgs, {
    knownFlags: ['--no-size'],
    valueFlags: ['--depth', '--sort', '--limit'],
    maxPositionals: 1,
  });
  if (!parsed.ok) {
    stderr.write(`[${cliName}] ${parsed.message}\n`);
    return parsed.exitCode;
  }
  if (parsed.flags.help) {
    stdout.write(
      `Usage: ${cliName} scan [path] [options]\n\n` +
        'Discover Node.js projects inside a workspace directory (symlink-safe, read-only).\n\n' +
        'Options:\n' +
        '  --depth <n>         Maximum recursion depth below root (0-20, default: 4)\n' +
        '  --sort <size|name>  Sort projects by node_modules size or name (default: size)\n' +
        '  --limit <n>         Max projects shown (0-500, default: 50; 0 = unlimited)\n' +
        '  --no-size           Skip node_modules byte counting for faster scan\n' +
        '  --plain             Force plain text output without ANSI styling\n' +
        '  --json              Output machine-readable JSON\n' +
        '  -h, --help          Show this help message\n',
    );
    return 0;
  }

  caps = applyPlainFlag(caps, parsed.flags.plain);

  const depthRes = parseBoundedIntOption(parsed.flags['--depth'], '--depth', 0, 20, 4);
  if (!depthRes.ok) {
    stderr.write(`[${cliName}] ${depthRes.message}\n`);
    return depthRes.exitCode;
  }
  const limitRes = parseBoundedIntOption(parsed.flags['--limit'], '--limit', 0, 500, 50);
  if (!limitRes.ok) {
    stderr.write(`[${cliName}] ${limitRes.message}\n`);
    return limitRes.exitCode;
  }
  const noSize = Boolean(parsed.flags['--no-size']);
  const sortRaw = parsed.flags['--sort'] ? String(parsed.flags['--sort']).trim().toLowerCase() : (noSize ? 'name' : 'size');
  if (sortRaw !== 'size' && sortRaw !== 'name') {
    stderr.write(`[${cliName}] --sort must be "size" or "name" (got ${JSON.stringify(parsed.flags['--sort'])}).\n`);
    return 2;
  }

  const targetRes = validateSafeInspectDir(parsed.positionals[0] || '.', { cwd, env });
  if (!targetRes.ok) {
    stderr.write(`[${cliName}] ${targetRes.message}\n`);
    return targetRes.exitCode;
  }

  const startedAt = Date.now();
  const spinner = !parsed.flags.json && caps.mode === 'branded' && stdout.isTTY ? createSpinner(stdout, caps) : null;
  spinner?.start(`Scanning ${targetRes.dir}...`);

  const visitedKeys = new Set();
  const projects = [];
  const errors = [];
  let visitedDirs = 0;
  let skippedCount = 0;
  const stack = [{ dir: targetRes.dir, depth: 0 }];

  while (stack.length > 0) {
    const { dir, depth } = stack.pop();
    let real;
    try {
      real = path.resolve(realpathSync(dir));
    } catch {
      skippedCount += 1;
      continue;
    }
    const key = normalizePathKey(real);
    if (visitedKeys.has(key)) continue;
    visitedKeys.add(key);

    if (depth > 0 && isProtectedTargetPath(real, { env }) !== null) {
      skippedCount += 1;
      continue;
    }

    visitedDirs += 1;
    let entries;
    try {
      entries = readdirSync(real, { withFileTypes: true });
    } catch {
      skippedCount += 1;
      continue;
    }

    const hasPkg = entries.some((e) => !e.isSymbolicLink() && e.isFile() && e.name === 'package.json');
    if (hasPkg) {
      try {
        const info = inspectProjectDir(real, { includeSize: !noSize });
        projects.push(info);
      } catch (err) {
        errors.push({ path: real, message: err instanceof Error ? err.message : String(err) });
      }
    }

    if (depth >= depthRes.value) continue;

    for (const entry of entries) {
      if (entry.isSymbolicLink() || !entry.isDirectory()) continue;
      if (entry.name.startsWith('.') || PRUNE_SCAN_DIR_NAMES.has(entry.name.toLowerCase())) continue;
      if (BUILD_CACHE_DIR_NAMES.has(entry.name)) continue;
      stack.push({ dir: path.join(real, entry.name), depth: depth + 1 });
    }
  }

  spinner?.stop();
  const elapsedMs = Date.now() - startedAt;

  projects.sort((a, b) => {
    if (sortRaw === 'size' && !noSize) {
      const diff = (b.disk?.nodeModulesBytes ?? 0) - (a.disk?.nodeModulesBytes ?? 0);
      if (diff !== 0) return diff;
    }
    return a.name.localeCompare(b.name, 'en');
  });

  const totalProjects = projects.length;
  const shown = limitRes.value > 0 ? projects.slice(0, limitRes.value) : projects;
  const totalNodeModulesBytes = noSize
    ? null
    : projects.reduce((sum, p) => sum + (p.disk?.nodeModulesBytes ?? 0), 0);
  const totalWarnings = projects.reduce((sum, p) => sum + p.warnings.length, 0);

  const payload = {
    ok: true,
    root: targetRes.dir,
    depth: depthRes.value,
    sort: sortRaw,
    totalProjects,
    shownProjects: shown.length,
    visitedDirs,
    skippedCount,
    totalNodeModulesBytes,
    totalWarnings,
    elapsedMs,
    projects: shown,
    errors,
  };

  if (parsed.flags.json) {
    stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
    return 0;
  }

  if (caps.mode === 'branded') {
    emitBanner('SCAN', 'Workspace Discovery Snapshot', version, `${targetRes.dir} (depth ${depthRes.value})`, caps, stdout);
    if (shown.length > 0) {
      const table = renderTable({
        columns: [
          { key: 'name', label: 'Project', minWidth: 12, maxWidth: 24 },
          { key: 'pm', label: 'PM', minWidth: 6, maxWidth: 10 },
          { key: 'lock', label: 'Lock', minWidth: 4, maxWidth: 18 },
          { key: 'deps', label: 'Deps', align: 'right', minWidth: 4, maxWidth: 6 },
          { key: 'size', label: 'node_modules', align: 'right', minWidth: 9, maxWidth: 12 },
          { key: 'rel', label: 'Path', flex: true, minWidth: 10 },
        ],
        rows: shown.map((p) => {
          const rel = path.relative(targetRes.dir, p.path) || '.';
          return {
            name: p.isMonorepo ? `${p.name} *` : p.name,
            pm: p.inferredManager,
            lock: p.lockfiles[0] ?? 'none',
            deps: String(p.dependencies.total),
            size: noSize ? '-' : formatBytes(p.disk?.nodeModulesBytes ?? 0),
            rel: rel.replaceAll('\\', '/'),
          };
        }),
        caps,
      });
      stdout.write(`${renderSectionHeader(`Discovered Projects (${shown.length}/${totalProjects})`, caps)}\n\n`);
      stdout.write(`${table}\n\n`);
    }

    stdout.write(
      `${renderCard({
        title: totalProjects > 0 ? 'Scan Summary' : 'No Node.js Projects Found',
        rightText: formatDuration(elapsedMs),
        tone: totalProjects > 0 ? 'success' : 'warn',
        prefixFirst: '  ',
        prefixRest: '  ',
        rows: [
          `${styleText('Projects:     ', 'muted', caps)} ${totalProjects} found (${visitedDirs} directories visited)`,
          ...(totalNodeModulesBytes !== null
            ? [`${styleText('node_modules: ', 'muted', caps)} ${styleText(formatBytes(totalNodeModulesBytes), 'warn', caps, { bold: true })}`]
            : []),
          `${styleText('Warnings:     ', 'muted', caps)} ${totalWarnings}`,
        ],
        footer: `Run "${cliName}" for lockfile insights & safe cleanup`,
        caps,
      })}\n\n`,
    );
  } else {
    stdout.write(`PkgSteward Scan: ${targetRes.dir} (${totalProjects} projects in ${formatDuration(elapsedMs)})\n`);
    if (shown.length > 0) {
      stdout.write(
        `${renderTable({
          columns: [
            { key: 'name', label: 'Project', minWidth: 10, maxWidth: 24 },
            { key: 'pm', label: 'PM', minWidth: 4, maxWidth: 8 },
            { key: 'deps', label: 'Deps', align: 'right', minWidth: 4, maxWidth: 6 },
            { key: 'size', label: 'Size', align: 'right', minWidth: 8, maxWidth: 12 },
            { key: 'rel', label: 'Path', flex: true, minWidth: 10 },
          ],
          rows: shown.map((p) => ({
            name: p.name,
            pm: p.inferredManager,
            deps: String(p.dependencies.total),
            size: noSize ? '-' : formatBytes(p.disk?.nodeModulesBytes ?? 0),
            rel: (path.relative(targetRes.dir, p.path) || '.').replaceAll('\\', '/'),
          })),
          caps,
        })}\n`,
      );
    }
  }

  return 0;
}

/**
 * Measures reclaimable node_modules, framework cache, and build output bytes (strictly read-only).
 */
export function runDiskCommand({
  restArgs = [],
  version,
  cliName = PKGSTEWARD_DEFAULTS.runtime.packageName,
  caps,
  env = process.env,
  cwd = process.cwd(),
  stdout = process.stdout,
  stderr = process.stderr,
} = {}) {
  const parsed = parseCommonFlags(restArgs, {
    knownFlags: [],
    valueFlags: ['--depth', '--top'],
    maxPositionals: 1,
  });
  if (!parsed.ok) {
    stderr.write(`[${cliName}] ${parsed.message}\n`);
    return parsed.exitCode;
  }
  if (parsed.flags.help) {
    stdout.write(
      `Usage: ${cliName} disk [path] [options]\n\n` +
        'Measure reclaimable node_modules, framework caches, and build outputs (read-only).\n\n' +
        'Options:\n' +
        '  --depth <n>         Maximum recursion depth below root (0-20, default: 4)\n' +
        '  --top <n>           Number of largest folders to show (1-200, default: 15)\n' +
        '  --plain             Force plain text output without ANSI styling\n' +
        '  --json              Output machine-readable JSON\n' +
        '  -h, --help          Show this help message\n',
    );
    return 0;
  }

  caps = applyPlainFlag(caps, parsed.flags.plain);

  const depthRes = parseBoundedIntOption(parsed.flags['--depth'], '--depth', 0, 20, 4);
  if (!depthRes.ok) {
    stderr.write(`[${cliName}] ${depthRes.message}\n`);
    return depthRes.exitCode;
  }
  const topRes = parseBoundedIntOption(parsed.flags['--top'], '--top', 1, 200, 15);
  if (!topRes.ok) {
    stderr.write(`[${cliName}] ${topRes.message}\n`);
    return topRes.exitCode;
  }

  const targetRes = validateSafeInspectDir(parsed.positionals[0] || '.', { cwd, env });
  if (!targetRes.ok) {
    stderr.write(`[${cliName}] ${targetRes.message}\n`);
    return targetRes.exitCode;
  }

  const startedAt = Date.now();
  const spinner = !parsed.flags.json && caps.mode === 'branded' && stdout.isTTY ? createSpinner(stdout, caps) : null;
  spinner?.start(`Measuring reclaimable footprint under ${targetRes.dir}...`);

  const visitedDirs = new Set();
  const targets = [];
  const stack = [{ dir: targetRes.dir, depth: 0 }];

  while (stack.length > 0) {
    const { dir, depth } = stack.pop();
    let real;
    try {
      real = path.resolve(realpathSync(dir));
    } catch {
      continue;
    }
    const key = normalizePathKey(real);
    if (visitedDirs.has(key)) continue;
    visitedDirs.add(key);

    if (depth > 0 && isProtectedTargetPath(real, { env }) !== null) continue;

    let entries;
    try {
      entries = readdirSync(real, { withFileTypes: true });
    } catch {
      continue;
    }

    const hasSiblingPkg = entries.some((e) => !e.isSymbolicLink() && e.isFile() && e.name === 'package.json');

    for (const entry of entries) {
      if (entry.isSymbolicLink() || !entry.isDirectory()) continue;
      const full = path.join(real, entry.name);
      let kind = null;
      if (entry.name === 'node_modules') kind = 'node_modules';
      else if (BUILD_CACHE_DIR_NAMES.has(entry.name)) kind = 'build_cache';
      else if (BUILD_OUTPUT_DIR_NAMES.has(entry.name) && hasSiblingPkg) kind = 'build_output';

      if (kind) {
        const measured = measureDirectoryBytesSafe(full);
        if (!measured.skipped) {
          targets.push({
            kind,
            name: entry.name,
            bytes: measured.bytes,
            files: measured.files,
            path: full,
          });
        }
        continue;
      }

      if (depth < depthRes.value && !entry.name.startsWith('.')) {
        stack.push({ dir: full, depth: depth + 1 });
      }
    }
  }

  spinner?.stop();
  const elapsedMs = Date.now() - startedAt;

  targets.sort((a, b) => b.bytes - a.bytes || a.path.localeCompare(b.path, 'en'));
  const shown = targets.slice(0, topRes.value);
  const summary = {
    nodeModulesBytes: 0,
    buildCacheBytes: 0,
    buildOutputBytes: 0,
    totalBytes: 0,
    targetCount: targets.length,
  };
  for (const t of targets) {
    summary.totalBytes += t.bytes;
    if (t.kind === 'node_modules') summary.nodeModulesBytes += t.bytes;
    else if (t.kind === 'build_cache') summary.buildCacheBytes += t.bytes;
    else summary.buildOutputBytes += t.bytes;
  }

  const payload = {
    ok: true,
    readOnly: true,
    root: targetRes.dir,
    depth: depthRes.value,
    top: topRes.value,
    elapsedMs,
    summary,
    targets: shown,
  };

  if (parsed.flags.json) {
    stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
    return 0;
  }

  const maxBytes = shown[0]?.bytes > 0 ? shown[0].bytes : 1;

  if (caps.mode === 'branded') {
    emitBanner('DISK', 'Reclaimable Disk Footprint (Read-Only)', version, targetRes.dir, caps, stdout);
    if (shown.length > 0) {
      const table = renderTable({
        columns: [
          { key: 'kind', label: 'Kind', minWidth: 11, maxWidth: 13 },
          { key: 'size', label: 'Size', align: 'right', minWidth: 9, maxWidth: 11 },
          { key: 'bar', label: 'Share', minWidth: 10, maxWidth: 12 },
          { key: 'rel', label: 'Path', flex: true, minWidth: 12 },
        ],
        rows: shown.map((t) => ({
          kind: t.kind,
          size: formatBytes(t.bytes),
          bar: renderBar(t.bytes / maxBytes, 10, caps, { tone: t.kind === 'node_modules' ? 'brand' : 'warn' }),
          rel: (path.relative(targetRes.dir, t.path) || t.name).replaceAll('\\', '/'),
        })),
        caps,
      });
      stdout.write(`${renderSectionHeader(`Top ${shown.length} of ${targets.length} Reclaimable Targets`, caps)}\n\n`);
      stdout.write(`${table}\n\n`);
    }

    stdout.write(
      `${renderCard({
        title: targets.length > 0 ? 'Reclaimable Footprint' : 'No Reclaimable Artifacts Found',
        rightText: formatDuration(elapsedMs),
        tone: targets.length > 0 ? 'warn' : 'success',
        prefixFirst: '  ',
        prefixRest: '  ',
        rows: [
          `${styleText('Total:        ', 'muted', caps)} ${styleText(formatBytes(summary.totalBytes), 'white', caps, { bold: true })} across ${summary.targetCount} target(s)`,
          `${styleText('node_modules: ', 'muted', caps)} ${formatBytes(summary.nodeModulesBytes)}`,
          `${styleText('build_cache:  ', 'muted', caps)} ${formatBytes(summary.buildCacheBytes)}`,
          `${styleText('build_output: ', 'muted', caps)} ${formatBytes(summary.buildOutputBytes)}`,
        ],
        footer: `Read-only report · Run "${cliName}" to clean safely with preview & confirm`,
        caps,
      })}\n\n`,
    );
  } else {
    stdout.write(`PkgSteward Disk (read-only): ${targetRes.dir} — Total ${formatBytes(summary.totalBytes)}\n`);
    if (shown.length > 0) {
      stdout.write(
        `${renderTable({
          columns: [
            { key: 'kind', label: 'Kind', minWidth: 11, maxWidth: 13 },
            { key: 'size', label: 'Size', align: 'right', minWidth: 9, maxWidth: 11 },
            { key: 'rel', label: 'Path', flex: true, minWidth: 12 },
          ],
          rows: shown.map((t) => ({
            kind: t.kind,
            size: formatBytes(t.bytes),
            rel: (path.relative(targetRes.dir, t.path) || t.name).replaceAll('\\', '/'),
          })),
          caps,
        })}\n`,
      );
    }
  }

  return 0;
}

/**
 * Displays effective configuration precedence and data paths without starting services.
 */
export function runConfigCommand({
  restArgs = [],
  layout,
  version,
  cliName = PKGSTEWARD_DEFAULTS.runtime.packageName,
  caps,
  env = process.env,
  stdout = process.stdout,
  stderr = process.stderr,
} = {}) {
  const action = restArgs[0] && !restArgs[0].startsWith('-') ? restArgs[0] : 'show';
  const tailArgs = restArgs[0] && !restArgs[0].startsWith('-') ? restArgs.slice(1) : restArgs;

  const parsed = parseCommonFlags(tailArgs, {
    knownFlags: [],
    valueFlags: ['--data-dir'],
    maxPositionals: 0,
  });
  if (!parsed.ok) {
    stderr.write(`[${cliName}] ${parsed.message}\n`);
    return parsed.exitCode;
  }
  if (parsed.flags.help || action === 'help') {
    stdout.write(
      `Usage: ${cliName} config [show|path] [options]\n\n` +
        'Inspect resolved runtime data location, settings.json, and precedence.\n\n' +
        'Subcommands:\n' +
        '  show                Show effective configuration values and sources (default)\n' +
        '  path                Print the resolved runtime data directory path\n\n' +
        'Options:\n' +
        '  --data-dir <dir>    Inspect a custom PKGSTEWARD_DATA_DIR path\n' +
        '  --plain             Force plain text output without ANSI styling\n' +
        '  --json              Output machine-readable JSON\n' +
        '  -h, --help          Show this help message\n',
    );
    return 0;
  }

  caps = applyPlainFlag(caps, parsed.flags.plain);

  if (!CONFIG_SUBCOMMANDS.includes(action)) {
    const suggestion = suggestClosestToken(action, CONFIG_SUBCOMMANDS);
    const hint = suggestion ? ` Did you mean "${suggestion}"?` : '';
    stderr.write(`[${cliName}] Unknown config subcommand ${JSON.stringify(action)}.${hint}\n`);
    return 2;
  }

  const explicitDataDir = parsed.flags['--data-dir'];
  if (explicitDataDir) {
    const valid = validateCustomDataDirForSetup(explicitDataDir, { env, pkgRoot: layout.pkgRoot });
    if (!valid.ok) {
      stderr.write(`[${cliName}] ${valid.message}\n`);
      return 2;
    }
  }

  let resolvedData;
  try {
    resolvedData = resolveSetupDefaultDataDir({
      explicitDataDir,
      env,
      pkgRoot: layout.pkgRoot,
    });
  } catch (err) {
    stderr.write(`[${cliName}] ${err instanceof Error ? err.message : String(err)}\n`);
    return 2;
  }
  const settingsPath = path.join(resolvedData.dataDir, PKGSTEWARD_DEFAULTS.paths.settingsFileName);
  let settingsExists = false;
  let settingsObj = {};
  let settingsError = null;
  try {
    if (existsSync(settingsPath)) {
      settingsExists = true;
      const parsedJson = readRegularJson(settingsPath);
      if (parsedJson && typeof parsedJson === 'object' && !Array.isArray(parsedJson)) {
        settingsObj = parsedJson;
      } else {
        settingsError = 'settings.json must be a JSON object';
      }
    }
  } catch (err) {
    settingsError = err instanceof Error ? err.message : String(err);
  }

  if (action === 'path') {
    if (parsed.flags.json) {
      stdout.write(
        `${JSON.stringify(
          {
            ok: !settingsError,
            dataDir: resolvedData.dataDir,
            tier: resolvedData.tier,
            settingsPath,
            settingsExists,
            ...(settingsError ? { settingsError } : {}),
          },
          null,
          2,
        )}\n`,
      );
      return settingsError ? 1 : 0;
    }
    stdout.write(`${resolvedData.dataDir}\n`);
    return settingsError ? 1 : 0;
  }

  const resolveField = (settingsVal, envKey, defVal) => {
    if (settingsVal !== undefined && settingsVal !== null && settingsVal !== '') {
      return { value: settingsVal, source: 'settings.json' };
    }
    const envRaw = envKey ? env[envKey] : undefined;
    if (typeof envRaw === 'string' && envRaw.trim() !== '') {
      return { value: envRaw.trim(), source: `env:${envKey}` };
    }
    return { value: defVal, source: 'default' };
  };

  const rt = settingsObj.runtime && typeof settingsObj.runtime === 'object' ? settingsObj.runtime : {};
  const bh = settingsObj.behavior && typeof settingsObj.behavior === 'object' ? settingsObj.behavior : {};
  const ep = settingsObj.endpoints && typeof settingsObj.endpoints === 'object' ? settingsObj.endpoints : {};

  const isTruthyEnvFlag = (raw) => {
    const norm = String(raw ?? '').trim().toLowerCase();
    return norm === '1' || norm === 'true' || norm === 'yes';
  };
  const updateDisabledByEnv =
    isTruthyEnvFlag(env[PKGSTEWARD_DEFAULTS.updateCheck.envKeys.disabled]) ||
    isTruthyEnvFlag(env.CI);

  const effective = {
    scanRootPaths: resolveField(rt.scanRootPaths, 'SCAN_ROOT_PATHS', '*'),
    maxScanDepth: resolveField(rt.maxScanDepth, 'MAX_SCAN_DEPTH', 0),
    scanTimeoutMs: resolveField(rt.scanTimeoutMs, 'SCAN_TIMEOUT_MS', null),
    npmCommandTimeoutMs: resolveField(rt.npmCommandTimeoutMs, 'NPM_COMMAND_TIMEOUT_MS', null),
    locale: {
      value: bh.locale === 'en' ? 'en' : 'vi',
      source: bh.locale ? 'settings.json' : 'default',
    },
    checkForUpdates: {
      value: updateDisabledByEnv ? false : bh.checkForUpdates === true,
      source: updateDisabledByEnv
        ? 'env:disabled'
        : typeof bh.checkForUpdates === 'boolean'
          ? 'settings.json'
          : 'default',
    },
    server: {
      host: FIXED_LOOPBACK_HOST,
      webPort: DEFAULT_WEB_PORT,
      apiPort: DEFAULT_API_PORT,
    },
    customEndpointsCount: Object.keys(ep).length,
  };

  const payload = {
    ok: !settingsError,
    version,
    dataDir: resolvedData.dataDir,
    tier: resolvedData.tier,
    settingsPath,
    settingsExists,
    ...(settingsError ? { settingsError } : {}),
    effective,
  };

  if (parsed.flags.json) {
    stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
    return settingsError ? 1 : 0;
  }

  if (caps.mode === 'branded') {
    emitBanner('CONFIG', 'Effective Configuration & Paths', version, `Precedence: settings.json > env > default`, caps, stdout);
    stdout.write(
      `${renderCard({
        title: 'Runtime Configuration',
        rightText: settingsExists ? 'settings.json' : 'defaults',
        tone: settingsError ? 'error' : 'success',
        prefixFirst: '  ',
        prefixRest: '  ',
        rows: [
          `${styleText('Data dir:      ', 'muted', caps)} ${resolvedData.dataDir} (${resolvedData.tier})`,
          `${styleText('settings.json: ', 'muted', caps)} ${settingsError ? `ERROR: ${settingsError}` : settingsExists ? settingsPath : 'not created yet'}`,
          `${styleText('SCAN_ROOTS:    ', 'muted', caps)} ${effective.scanRootPaths.value} [${effective.scanRootPaths.source}]`,
          `${styleText('MAX_DEPTH:     ', 'muted', caps)} ${effective.maxScanDepth.value} [${effective.maxScanDepth.source}]`,
          `${styleText('Locale:        ', 'muted', caps)} ${effective.locale.value} [${effective.locale.source}]`,
          `${styleText('Update check:  ', 'muted', caps)} ${effective.checkForUpdates.value ? 'enabled' : 'disabled'} [${effective.checkForUpdates.source}]`,
          `${styleText('Server lock:   ', 'muted', caps)} ${FIXED_LOOPBACK_HOST} (ports ${DEFAULT_WEB_PORT}/${DEFAULT_API_PORT} via CLI/env only)`,
          `${styleText('Endpoints:     ', 'muted', caps)} ${effective.customEndpointsCount > 0 ? `${effective.customEndpointsCount} custom override(s)` : 'default official origins'}`,
        ],
        footer: `Run "${cliName} setup" to edit · "${cliName} config path"`,
        caps,
      })}\n\n`,
    );
  } else {
    stdout.write(`Data directory (${resolvedData.tier}): ${resolvedData.dataDir}\n`);
    stdout.write(`settings.json: ${settingsError ? `ERROR: ${settingsError}` : settingsExists ? settingsPath : 'not initialized'}\n`);
    stdout.write(`SCAN_ROOT_PATHS: ${effective.scanRootPaths.value} (${effective.scanRootPaths.source})\n`);
    stdout.write(`MAX_SCAN_DEPTH:  ${effective.maxScanDepth.value} (${effective.maxScanDepth.source})\n`);
    stdout.write(`Locale:          ${effective.locale.value} (${effective.locale.source})\n`);
    stdout.write(`Update check:    ${effective.checkForUpdates.value} (${effective.checkForUpdates.source})\n`);
    stdout.write(`Server:          ${FIXED_LOOPBACK_HOST} (ports ${DEFAULT_WEB_PORT}/${DEFAULT_API_PORT} via CLI/env only)\n`);
  }

  return settingsError ? 1 : 0;
}

/**
 * Checks for PkgSteward updates immediately on npm / GitHub Releases without starting services.
 */
export async function runUpdateCommand({
  restArgs = [],
  layout,
  version,
  cliName = PKGSTEWARD_DEFAULTS.runtime.packageName,
  caps,
  env = process.env,
  stdout = process.stdout,
  stderr = process.stderr,
  deps = {},
} = {}) {
  const parsed = parseCommonFlags(restArgs, {
    knownFlags: ['--check', '--force'],
    valueFlags: ['--data-dir'],
    maxPositionals: 0,
  });
  if (!parsed.ok) {
    stderr.write(`[${cliName}] ${parsed.message}\n`);
    return parsed.exitCode;
  }
  if (parsed.flags.help) {
    stdout.write(
      `Usage: ${cliName} update [options]\n\n` +
        'Check npm registry and GitHub Releases for a newer PkgSteward release.\n\n' +
        'Options:\n' +
        '  --check             Check without modifying files (default)\n' +
        '  --data-dir <dir>    Target PKGSTEWARD_DATA_DIR for cache lookup/write\n' +
        '  --plain             Force plain text output without ANSI styling\n' +
        '  --json              Output machine-readable JSON\n' +
        '  -h, --help          Show this help message\n',
    );
    return 0;
  }

  caps = applyPlainFlag(caps, parsed.flags.plain);

  const explicitDataDir = parsed.flags['--data-dir'];
  if (explicitDataDir) {
    const valid = validateCustomDataDirForSetup(explicitDataDir, { env, pkgRoot: layout.pkgRoot });
    if (!valid.ok) {
      stderr.write(`[${cliName}] ${valid.message}\n`);
      return 2;
    }
  }

  let resolvedData;
  try {
    resolvedData = resolveSetupDefaultDataDir({
      explicitDataDir,
      env,
      pkgRoot: layout.pkgRoot,
    });
  } catch (err) {
    stderr.write(`[${cliName}] ${err instanceof Error ? err.message : String(err)}\n`);
    return 2;
  }

  const updater = deps.checkForUpdates ?? checkForUpdates;
  const result = await updater({
    pkgRoot: layout.pkgRoot,
    dataDir: resolvedData.dataDir,
    env,
    forceRefresh: true,
    ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
  });

  const pkgName = PKGSTEWARD_DEFAULTS.runtime.packageName;
  const globalUpgradeCommand = result.updateAvailable && result.latestVersion
    ? result.channel === 'latest'
      ? `npm install -g ${pkgName}@latest`
      : result.channel === 'beta'
        ? `npm install -g ${pkgName}@beta`
        : `npm install -g ${pkgName}@${result.latestVersion}`
    : null;

  const payload = {
    ok: result.status !== 'error',
    ...result,
    globalUpgradeCommand,
  };

  if (parsed.flags.json) {
    stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
    return result.status === 'error' ? 1 : 0;
  }

  if (caps.mode === 'branded') {
    emitBanner('UPDATE', 'Release Version Check', version, `Package: ${pkgName}`, caps, stdout);
    const tone = result.status === 'error' ? 'error' : result.updateAvailable ? 'warn' : 'success';
    const title = result.status === 'error'
      ? 'Update Check Failed'
      : result.status === 'disabled'
        ? 'Update Check Disabled'
        : result.updateAvailable
          ? 'Update Available'
          : 'Up to Date';

    const rows = [
      `${styleText('Current:  ', 'muted', caps)} v${result.currentVersion}`,
      `${styleText('Latest:   ', 'muted', caps)} ${result.latestVersion ? `v${result.latestVersion} (${result.channel ?? 'release'} via ${result.source})` : 'unavailable'}`,
    ];
    if (result.releaseUrl) {
      rows.push(`${styleText('Release:  ', 'muted', caps)} ${hyperlink(result.releaseUrl, result.releaseUrl, caps)}`);
    }
    if (globalUpgradeCommand) {
      rows.push(formatCommandHint(globalUpgradeCommand, 'Upgrade global installation', 30, caps));
    }
    if (result.upgradeCommand) {
      rows.push(formatCommandHint(result.upgradeCommand, 'Run latest directly with npx', 30, caps));
    }
    if (result.error) {
      rows.push(`${formatStatusBadge('fail', result.error, caps)}`);
    } else if (result.disabledByEnv) {
      rows.push(`${formatStatusBadge('warn', 'Disabled by PKGSTEWARD_NO_UPDATE_CHECK / CI', caps)}`);
    }

    stdout.write(
      `${renderCard({
        title,
        rightText: result.channel ?? '',
        tone,
        prefixFirst: '  ',
        prefixRest: '  ',
        rows,
        caps,
      })}\n\n`,
    );
  } else {
    stdout.write(`Current version: v${result.currentVersion}\n`);
    if (result.latestVersion) {
      stdout.write(`Latest version:  v${result.latestVersion} (${result.channel} via ${result.source})\n`);
    }
    if (result.disabledByEnv) stdout.write('Disabled by PKGSTEWARD_NO_UPDATE_CHECK / CI\n');
    if (globalUpgradeCommand) stdout.write(`Global upgrade:  ${globalUpgradeCommand}\n`);
    if (result.upgradeCommand) stdout.write(`NPX command:     ${result.upgradeCommand}\n`);
    if (result.error) stdout.write(`Error:           ${result.error}\n`);
  }

  return result.status === 'error' ? 1 : 0;
}

/**
 * Generates shell tab-completion scripts registering both `pkgsteward` and `pstw`.
 */
export function runCompletionCommand({
  restArgs = [],
  cliName = PKGSTEWARD_DEFAULTS.runtime.packageName,
  stdout = process.stdout,
  stderr = process.stderr,
} = {}) {
  const parsed = parseCommonFlags(restArgs, { knownFlags: [], valueFlags: [], maxPositionals: 1 });
  if (!parsed.ok) {
    stderr.write(`[${cliName}] ${parsed.message}\n`);
    return parsed.exitCode;
  }
  if (parsed.flags.help) {
    stdout.write(
      `Usage: ${cliName} completion <powershell|pwsh|bash|zsh>\n\n` +
        'Print shell tab-completion script registering both "pkgsteward" and "pstw".\n\n' +
        'Examples:\n' +
        `  ${cliName} completion powershell >> $PROFILE\n` +
        `  source <(${cliName} completion bash)\n` +
        `  ${cliName} completion zsh > ~/.zsh/completions/_pstw\n`,
    );
    return 0;
  }

  const shellRaw = parsed.positionals[0]?.trim().toLowerCase();
  if (!shellRaw) {
    stderr.write(`[${cliName}] Missing shell argument. Expected one of: ${COMPLETION_SHELLS.join(', ')}.\n`);
    return 2;
  }
  if (!COMPLETION_SHELLS.includes(shellRaw)) {
    const suggestion = suggestClosestToken(shellRaw, COMPLETION_SHELLS);
    const hint = suggestion ? ` Did you mean "${suggestion}"?` : '';
    stderr.write(`[${cliName}] Unsupported shell ${JSON.stringify(shellRaw)}.${hint} Supported: ${COMPLETION_SHELLS.join(', ')}.\n`);
    return 2;
  }

  const commands = TOP_LEVEL_COMMANDS.join(' ');
  const pluginSub = PLUGIN_SUBCOMMANDS.join(' ');
  const configSub = CONFIG_SUBCOMMANDS.join(' ');
  const shells = COMPLETION_SHELLS.join(' ');
  const primary = PKGSTEWARD_DEFAULTS.runtime.packageName;
  const alias = PKGSTEWARD_DEFAULTS.runtime.cliAlias;

  if (shellRaw === 'powershell' || shellRaw === 'pwsh') {
    const psList = (items) => items.map((s) => `'${s}'`).join(', ');
    stdout.write(
      `# PowerShell completion for ${primary} and ${alias}\n` +
        `$__pkgstewardScriptBlock = {\n` +
        `  param($wordToComplete, $commandAst, $cursorPosition)\n` +
        `  $tokens = $commandAst.CommandElements | ForEach-Object { $_.Extent.Text }\n` +
        `  $top = @(${psList(TOP_LEVEL_COMMANDS)})\n` +
        `  $flags = @('--port', '--api-port', '--no-open', '--mode', '--plain', '--json', '--version', '--help')\n` +
        `  if ($tokens.Count -ge 2 -and $tokens[1] -eq 'plugin') {\n` +
        `    $candidates = @(${psList(PLUGIN_SUBCOMMANDS)})\n` +
        `  } elseif ($tokens.Count -ge 2 -and $tokens[1] -eq 'config') {\n` +
        `    $candidates = @(${psList(CONFIG_SUBCOMMANDS)})\n` +
        `  } elseif ($tokens.Count -ge 2 -and $tokens[1] -eq 'completion') {\n` +
        `    $candidates = @(${psList(COMPLETION_SHELLS)})\n` +
        `  } elseif ($wordToComplete -like '-*') {\n` +
        `    $candidates = $flags\n` +
        `  } else {\n` +
        `    $candidates = $top\n` +
        `  }\n` +
        `  $candidates | Where-Object { $_ -like "$wordToComplete*" } | ForEach-Object {\n` +
        `    [System.Management.Automation.CompletionResult]::new($_, $_, 'ParameterValue', $_)\n` +
        `  }\n` +
        `}\n` +
        `Register-ArgumentCompleter -Native -CommandName @('${primary}', '${alias}') -ScriptBlock $__pkgstewardScriptBlock\n`,
    );
    return 0;
  }

  if (shellRaw === 'bash') {
    stdout.write(
      `# Bash completion for ${primary} and ${alias}\n` +
        `_pkgsteward_completions() {\n` +
        `  local cur prev cmd\n` +
        `  cur="\${COMP_WORDS[COMP_CWORD]}"\n` +
        `  prev="\${COMP_WORDS[COMP_CWORD-1]}"\n` +
        `  cmd="\${COMP_WORDS[1]:-}"\n` +
        `  if [[ "$COMP_CWORD" -eq 1 ]]; then\n` +
        `    if [[ "$cur" == -* ]]; then\n` +
        `      COMPREPLY=( $(compgen -W "--port --api-port --no-open --mode --plain --json --version --help" -- "$cur") )\n` +
        `    else\n` +
        `      COMPREPLY=( $(compgen -W "${commands}" -- "$cur") )\n` +
        `    fi\n` +
        `    return\n` +
        `  fi\n` +
        `  case "$cmd" in\n` +
        `    plugin) COMPREPLY=( $(compgen -W "${pluginSub}" -- "$cur") ) ;;\n` +
        `    config) COMPREPLY=( $(compgen -W "${configSub}" -- "$cur") ) ;;\n` +
        `    completion) COMPREPLY=( $(compgen -W "${shells}" -- "$cur") ) ;;\n` +
        `    *) COMPREPLY=( $(compgen -W "--json --plain --help --no-size --depth --top --sort --limit --check-update --data-dir --port --api-port --no-open --mode" -- "$cur") ) ;;\n` +
        `  esac\n` +
        `}\n` +
        `complete -F _pkgsteward_completions ${primary} ${alias}\n`,
    );
    return 0;
  }

  stdout.write(
    `#compdef ${primary} ${alias}\n` +
      `_pkgsteward() {\n` +
      `  local -a top_commands\n` +
      `  top_commands=(${TOP_LEVEL_COMMANDS.map((c) => `'${c}'`).join(' ')})\n` +
      `  if (( CURRENT == 2 )); then\n` +
      `    _describe 'command' top_commands\n` +
      `    return\n` +
      `  fi\n` +
      `  case "\${words[2]}" in\n` +
      `    plugin) compadd -- ${pluginSub} ;;\n` +
      `    config) compadd -- ${configSub} ;;\n` +
      `    completion) compadd -- ${shells} ;;\n` +
      `    *) compadd -- --json --plain --help --port --api-port --no-open --mode ;;\n` +
      `  esac\n` +
      `}\n` +
      `compdef _pkgsteward ${primary} ${alias}\n`,
  );
  return 0;
}
