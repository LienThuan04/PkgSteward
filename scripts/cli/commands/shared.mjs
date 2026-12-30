import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { renderDivider, renderHeroBanner } from '../console-ui.mjs';
import {
  computeWorkspaceLastModified,
  measureDirectoryBytesSafe,
} from '../cli-workspace.mjs';
import { PKGSTEWARD_DEFAULTS } from '../../runtime/defaults-loader.mjs';
import { compareSemver, parseSemver } from '../../runtime/update-check.mjs';

export { measureDirectoryBytesSafe };

const PROBE_MANAGERS = PKGSTEWARD_DEFAULTS.toolchain.supportedManagers;
const LOCKFILE_TO_MANAGER = Object.freeze([
  ['pnpm-lock.yaml', 'pnpm'],
  ['package-lock.json', 'npm'],
  ['npm-shrinkwrap.json', 'npm'],
  ['yarn.lock', 'yarn'],
  ['bun.lock', 'bun'],
  ['bun.lockb', 'bun'],
]);
export const BUILD_CACHE_DIR_NAMES = new Set(
  (PKGSTEWARD_DEFAULTS.cli.profiles.caches?.targets ?? []).map((t) => t.name),
);
const BUILD_OUTPUT_DIR_NAMES = new Set(
  (PKGSTEWARD_DEFAULTS.cli.profiles.all?.targets ?? [])
    .filter((t) => t.kind === 'build_output')
    .map((t) => t.name),
);
export const PRUNE_SCAN_DIR_NAMES = new Set([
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
  'clean',
  'config',
  'update',
  'completion',
  'setup',
  'plugin',
  'help',
]);
export const PLUGIN_SUBCOMMANDS = Object.freeze([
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
export const CONFIG_SUBCOMMANDS = Object.freeze(['show', 'path']);
export const COMPLETION_SHELLS = Object.freeze(['powershell', 'pwsh', 'bash', 'zsh']);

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

export function applyPlainFlag(caps, plain) {
  if (!plain || !caps) return caps;
  return { ...caps, mode: 'plain', colorLevel: 'none', hyperlinks: false };
}

export function readRegularJson(filePath) {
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

  const activeLabel = toSemverString(
    activeParsed.major,
    activeParsed.minor,
    activeParsed.patch,
    activeParsed.prerelease.join('.'),
  );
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
        return { status: 'compatible', reason: `v${activeLabel} satisfies "${trimmed}"` };
      }
    }
  }

  if (!parsedAnyBranch) {
    return { status: 'unknown', reason: `Unrecognized constraint "${trimmed}"` };
  }
  return {
    status: 'incompatible',
    reason: `Node v${activeLabel} does not match "${trimmed}"`,
  };
}

/**
 * Probes installed package managers from the closed allowlist (`npm`, `pnpm`, `yarn`) safely.
 */
export function detectPackageManagers({
  platform = process.platform,
  env = process.env,
  cwd = tmpdir(),
  spawnImpl = spawnSync,
} = {}) {
  const probeEnv = {
    ...env,
    COREPACK_ENABLE_NETWORK: '0',
    COREPACK_ENABLE_DOWNLOAD_PROMPT: '0',
    COREPACK_ENABLE_AUTO_PIN: '0',
  };
  const detected = [];
  for (const tool of PROBE_MANAGERS) {
    if (platform === 'win32') {
      const whereRes = spawnImpl('where.exe', [tool], {
        cwd,
        env: probeEnv,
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
        ? spawnImpl(exePath, ['--version'], {
            cwd,
            env: probeEnv,
            encoding: 'utf8',
            shell: false,
            windowsHide: true,
            timeout: 3000,
          })
        : spawnImpl(probeEnv.ComSpec || 'cmd.exe', ['/d', '/c', `${tool}.cmd`, '--version'], {
            cwd,
            env: probeEnv,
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

    const res = spawnImpl(tool, ['--version'], {
      cwd,
      env: probeEnv,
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

export function inspectProjectDir(
  projectDir,
  { includeSize = true, includeAge = true, activeNode = process.versions.node, nowMs = Date.now() } = {},
) {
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

  const ageInfo = includeAge ? computeWorkspaceLastModified(projectDir, { nowMs }) : null;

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
    lastModifiedMs: ageInfo?.lastModifiedMs ?? null,
    lastModifiedIso: ageInfo?.lastModifiedIso ?? null,
    ageDays: ageInfo?.ageDays ?? null,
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

export function parseCommonFlags(
  argv,
  {
    knownFlags = [],
    valueFlags = [],
    multiValueFlags = [],
    aliases = {},
    maxPositionals = 1,
  } = {},
) {
  const positionals = [];
  const parsed = { json: false, plain: false, help: false };
  const singleValueSet = new Set(valueFlags);
  const multiValueSet = new Set(multiValueFlags);
  const allFlagNames = [
    ...new Set(['--json', '--plain', '--help', '-h', ...knownFlags, ...valueFlags, ...multiValueFlags]),
  ];

  const resolveFlagName = (rawFlag) => aliases[rawFlag] ?? rawFlag;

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

    const eqIdx = arg.indexOf('=');
    if (eqIdx > 0) {
      const flagName = resolveFlagName(arg.slice(0, eqIdx));
      const flagVal = arg.slice(eqIdx + 1);
      if (multiValueSet.has(flagName)) {
        if (!flagVal.trim()) {
          return { ok: false, exitCode: 2, message: `${flagName} requires a non-empty value.` };
        }
        (parsed[flagName] ??= []).push(flagVal);
        continue;
      }
      if (singleValueSet.has(flagName)) {
        if (!flagVal.trim()) {
          return { ok: false, exitCode: 2, message: `${flagName} requires a non-empty value.` };
        }
        parsed[flagName] = flagVal;
        continue;
      }
    }

    const resolved = resolveFlagName(arg);
    if (knownFlags.includes(resolved)) {
      parsed[resolved] = true;
      continue;
    }

    if (multiValueSet.has(resolved) || singleValueSet.has(resolved)) {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('-')) {
        return { ok: false, exitCode: 2, message: `${resolved} requires a value.` };
      }
      if (multiValueSet.has(resolved)) {
        (parsed[resolved] ??= []).push(next);
      } else {
        parsed[resolved] = next;
      }
      i += 1;
      continue;
    }

    if (arg.startsWith('-')) {
      const suggestion = suggestClosestToken(resolveFlagName(arg.split('=')[0]), allFlagNames);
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

export function parseBoundedIntOption(raw, label, min, max, fallback) {
  if (raw === undefined) return { ok: true, value: fallback };
  const clean = String(raw).trim();
  const n = Number(clean);
  if (!/^\d+$/.test(clean) || !Number.isSafeInteger(n) || n < min || n > max) {
    return { ok: false, exitCode: 2, message: `${label} must be an integer from ${min} to ${max} (got ${JSON.stringify(raw)}).` };
  }
  return { ok: true, value: n };
}

export function emitBanner(badge, subtitle, version, meta, caps, stdout) {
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
