import {
  lstatSync,
  readdirSync,
  realpathSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import * as path from 'node:path';
import { PKGSTEWARD_DEFAULTS } from '../runtime/defaults-loader.mjs';

export const CLI_DEFAULTS = PKGSTEWARD_DEFAULTS.cli;

const UNIT_MULTIPLIERS = Object.freeze({
  b: 1,
  k: 1024,
  kb: 1024,
  m: 1024 ** 2,
  mb: 1024 ** 2,
  g: 1024 ** 3,
  gb: 1024 ** 3,
  t: 1024 ** 4,
  tb: 1024 ** 4,
});

const DURATION_MULTIPLIERS = Object.freeze({
  '': 1,
  d: 1,
  w: 7,
  m: 30,
  mo: 30,
  y: 365,
});

/**
 * Strips trailing separators from a path while preserving drive roots (`C:\`) and `/`.
 */
export function stripTrailingSlashes(p, platform = process.platform) {
  const pathMod = platform === 'win32' ? path.win32 : path.posix;
  const raw = String(p ?? '').trim();
  if (!raw) return raw;
  const resolved = pathMod.resolve(raw);
  const { root } = pathMod.parse(resolved);
  if (resolved === root) return resolved;
  return resolved.replace(/[\\/]+$/, '');
}

/**
 * Normalizes a resolved filesystem path for map keys and containment comparisons.
 */
export function normalizePathKey(p, platform = process.platform) {
  const cleaned = stripTrailingSlashes(p, platform);
  return platform === 'win32' || platform === 'darwin' ? cleaned.toLowerCase() : cleaned;
}

/**
 * Returns both raw and realpath-canonical home directory forms so comparisons stay accurate
 * when OS temp roots reside behind symlinks (e.g. macOS `/var` -> `/private/var`).
 */
function resolveHomeCandidates(homeDir, platform = process.platform) {
  if (!homeDir) return [];
  const normalized = stripTrailingSlashes(homeDir, platform);
  if (!normalized) return [];
  const candidates = [normalized];
  if (platform === process.platform) {
    try {
      const canonical = stripTrailingSlashes(realpathSync(normalized), platform);
      if (canonical && normalizePathKey(canonical, platform) !== normalizePathKey(normalized, platform)) {
        candidates.push(canonical);
      }
    } catch {
      // Synthetic test paths may not exist on disk.
    }
  }
  return candidates;
}

/**
 * Returns true if `child` equals or resides strictly inside `parent`.
 */
export function isSameOrInsidePath(child, parent, platform = process.platform) {
  const pathMod = platform === 'win32' ? path.win32 : path.posix;
  const c = normalizePathKey(child, platform);
  const p = normalizePathKey(parent, platform);
  if (c === p) return true;
  const rel = pathMod.relative(p, c);
  return rel !== '' && !rel.startsWith('..') && !pathMod.isAbsolute(rel);
}

/**
 * Calls `lstatSync` safely, returning null when a path does not exist (and rethrowing I/O or permission errors).
 */
export function tryLstat(targetPath) {
  try {
    return lstatSync(targetPath);
  } catch (err) {
    if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) return null;
    throw err;
  }
}

/**
 * Calls `lstatSync` permissively for traversal/markers, returning null on missing, permission, or busy lock errors.
 */
export function tryLstatSoft(targetPath) {
  try {
    return lstatSync(targetPath);
  } catch {
    return null;
  }
}

/**
 * Resolves the canonical OS temporary root directory without following symlinks on failure.
 */
export function resolveSafeTmpRoot(platform = process.platform) {
  const pathMod = platform === 'win32' ? path.win32 : path.posix;
  try {
    return pathMod.resolve(realpathSync(tmpdir()));
  } catch {
    return pathMod.resolve(tmpdir());
  }
}

function isWindowsUncPath(p) {
  return p.startsWith('\\\\') || p.startsWith('//');
}

/**
 * Returns a blocking error message if `resolvedPath` hits filesystem roots, system subtrees,
 * or sensitive credential roots; returns null otherwise.
 */
export function isProtectedTargetPath(
  resolvedPath,
  {
    platform = process.platform,
    homeDir = homedir(),
    env = process.env,
    tmpRoot = resolveSafeTmpRoot(platform),
  } = {},
) {
  const pp = PKGSTEWARD_DEFAULTS.protectedPaths;
  const pathMod = platform === 'win32' ? path.win32 : path.posix;
  const normalizedTarget = stripTrailingSlashes(resolvedPath, platform);
  const { root } = pathMod.parse(normalizedTarget);

  if (normalizePathKey(normalizedTarget, platform) === normalizePathKey(root, platform)) {
    return `Refusing filesystem root "${normalizedTarget}". Choose a project folder or workspace directory.`;
  }

  const homeCandidates = resolveHomeCandidates(homeDir, platform);
  const insideTempWorkspace =
    Boolean(tmpRoot) &&
    isSameOrInsidePath(normalizedTarget, tmpRoot, platform) &&
    normalizePathKey(normalizedTarget, platform) !== normalizePathKey(tmpRoot, platform);
  const homeIsParentOfTemp =
    Boolean(tmpRoot) &&
    homeCandidates.some(
      (h) =>
        isSameOrInsidePath(tmpRoot, h, platform) &&
        normalizePathKey(tmpRoot, platform) !== normalizePathKey(h, platform),
    );

  if (platform === 'win32') {
    const rest = normalizedTarget.slice(root.length);
    const segs = rest.split(/[\\/]+/).filter(Boolean);
    const firstSeg = segs[0] ?? '';
    if (new Set(pp.win32DriveLevelSubtrees).has(firstSeg.toLowerCase())) {
      return `Protected system folder "${normalizedTarget}" is not allowed.`;
    }
    if (segs.length === 1 && new Set(pp.win32DriveLevelSelfNames).has(firstSeg.toLowerCase())) {
      return `Protected user-profile root "${normalizedTarget}" is not allowed.`;
    }
    for (const key of pp.win32SystemEnvKeys) {
      const rootVal = env[key];
      if (rootVal && path.win32.isAbsolute(rootVal) && isSameOrInsidePath(normalizedTarget, rootVal, 'win32')) {
        return `Protected system folder "${normalizedTarget}" is not allowed.`;
      }
    }
    for (const normalizedHome of homeCandidates) {
      if (!path.win32.isAbsolute(normalizedHome)) continue;
      const usersRoot = path.win32.dirname(normalizedHome);
      if (normalizePathKey(normalizedTarget, 'win32') === normalizePathKey(usersRoot, 'win32')) {
        return `Protected user-profile root "${normalizedTarget}" is not allowed.`;
      }
      for (const sysProf of pp.win32SystemProfileDirs) {
        if (isSameOrInsidePath(normalizedTarget, path.win32.join(usersRoot, sysProf), 'win32')) {
          return `Protected system profile "${normalizedTarget}" is not allowed.`;
        }
      }
      for (const sens of pp.win32SensitiveProfileDirs) {
        if (isSameOrInsidePath(normalizedTarget, path.win32.join(normalizedHome, sens), 'win32')) {
          return `Sensitive folder "${normalizedTarget}" is not allowed.`;
        }
      }
      const skipTempAppDataBypass = insideTempWorkspace && homeIsParentOfTemp;
      if (
        !skipTempAppDataBypass &&
        isSameOrInsidePath(normalizedTarget, path.win32.join(normalizedHome, 'AppData'), 'win32')
      ) {
        return `Protected AppData folder "${normalizedTarget}" is not allowed.`;
      }
    }
  } else {
    for (const subtree of pp.posixProtectedSubtrees) {
      if (isSameOrInsidePath(normalizedTarget, subtree, platform)) {
        return `Protected system folder "${normalizedTarget}" is not allowed.`;
      }
    }
    for (const exact of pp.posixExactProtectedRoots) {
      if (normalizePathKey(normalizedTarget, platform) === normalizePathKey(exact, platform)) {
        return `Protected system folder "${normalizedTarget}" is not allowed.`;
      }
    }
    for (const normalizedHome of homeCandidates) {
      if (!path.posix.isAbsolute(normalizedHome)) continue;
      const homeParent = path.posix.dirname(normalizedHome);
      if (normalizePathKey(normalizedTarget, platform) === normalizePathKey(homeParent, platform)) {
        return `Protected user-profile root "${normalizedTarget}" is not allowed.`;
      }
      for (const sens of pp.posixSensitiveProfileDirs) {
        if (isSameOrInsidePath(normalizedTarget, path.posix.join(normalizedHome, sens), platform)) {
          return `Sensitive folder "${normalizedTarget}" is not allowed.`;
        }
      }
    }
  }

  return null;
}

/**
 * Classifies non-system targets that may still belong to desktop applications or hidden tooling
 * (e.g., editor extensions, macOS app bundles, AppData, or hidden `$HOME` subtrees).
 */
export function analyzeTargetSensitivity(
  targetPath,
  {
    platform = process.platform,
    homeDir = homedir(),
    env = process.env,
    tmpRoot = resolveSafeTmpRoot(platform),
  } = {},
) {
  const pathMod = platform === 'win32' ? path.win32 : path.posix;
  const normalizedTarget = stripTrailingSlashes(pathMod.resolve(targetPath), platform);
  const comparableTarget = normalizedTarget.replaceAll('\\', '/').toLowerCase();

  const homeCandidates = resolveHomeCandidates(homeDir, platform);
  const insideTempWorkspace =
    Boolean(tmpRoot) &&
    isSameOrInsidePath(normalizedTarget, tmpRoot, platform) &&
    normalizePathKey(normalizedTarget, platform) !== normalizePathKey(tmpRoot, platform);
  const homeIsParentOfTemp =
    Boolean(tmpRoot) &&
    homeCandidates.some(
      (h) =>
        isSameOrInsidePath(tmpRoot, h, platform) &&
        normalizePathKey(tmpRoot, platform) !== normalizePathKey(h, platform),
    );
  const skipRealTempAppData = insideTempWorkspace && homeIsParentOfTemp;

  const matchedHome = homeCandidates.find(
    (h) => pathMod.isAbsolute(h) && isSameOrInsidePath(normalizedTarget, h, platform),
  );
  if (matchedHome) {
    const rel = pathMod.relative(matchedHome, normalizedTarget).replaceAll('\\', '/');
    const relLower = rel.toLowerCase();
    const parts = rel.split('/').filter(Boolean);
    const partsLower = relLower.split('/').filter(Boolean);
    const first = parts[0] ?? '';
    const firstLower = partsLower[0] ?? '';

    if (platform === 'win32' && !skipRealTempAppData) {
      if (relLower === 'appdata/roaming' || relLower.startsWith('appdata/roaming/')) {
        return { isSensitive: true, reason: 'Inside Windows AppData Roaming directory' };
      }
      if (relLower === 'appdata/local' || relLower.startsWith('appdata/local/')) {
        const sub = partsLower[2] ?? '';
        if (sub !== '.npm' && sub !== '.pnpm' && sub !== 'npm-cache') {
          return { isSensitive: true, reason: 'Inside Windows AppData Local directory' };
        }
      }
    }

    const sensitiveList = (CLI_DEFAULTS.sensitiveHomeDirs ?? []).map((item) =>
      item.replaceAll('\\', '/').toLowerCase(),
    );
    for (const sens of sensitiveList) {
      if (relLower === sens || relLower.startsWith(`${sens}/`)) {
        return { isSensitive: true, reason: `Inside sensitive home folder (${parts[0]})` };
      }
    }

    if (first.startsWith('.') && first !== '.' && first !== '..' && firstLower !== '.npm' && firstLower !== '.pnpm') {
      return { isSensitive: true, reason: `Inside hidden home folder (${first})` };
    }
  }

  if (!skipRealTempAppData && platform === 'win32') {
    if (comparableTarget.includes('/appdata/roaming/') || comparableTarget.endsWith('/appdata/roaming')) {
      return { isSensitive: true, reason: 'Inside Windows AppData Roaming directory' };
    }
    if (/\/program files(?: \(x86\))?\//.test(comparableTarget)) {
      return { isSensitive: true, reason: 'Inside Windows Program Files directory' };
    }
  }

  if (/\/applications\/[^/]+\.app(?:\/|$)/.test(comparableTarget)) {
    return { isSensitive: true, reason: 'Inside macOS .app bundle' };
  }

  if (isWindowsUncPath(normalizedTarget) && /\/\.[^/]+(?:\/|$)/.test(comparableTarget)) {
    return { isSensitive: true, reason: 'Hidden folder inside network share' };
  }

  void env;
  return { isSensitive: false, reason: null };
}

/**
 * Validates and resolves the requested root directory (or `$HOME` when `useHome` is true).
 */
export function validateSafeInspectDir(
  rawPath,
  {
    cwd = process.cwd(),
    platform = process.platform,
    homeDir = homedir(),
    env = process.env,
    useHome = false,
  } = {},
) {
  if (useHome && rawPath !== undefined && rawPath !== null && String(rawPath).trim() !== '') {
    return {
      ok: false,
      exitCode: 2,
      message: 'Cannot combine a positional [path] with "--full". Choose one scan root.',
    };
  }
  const pathMod = platform === 'win32' ? path.win32 : path.posix;
  const effectiveRaw = useHome ? stripTrailingSlashes(homeDir, platform) : rawPath || '.';
  if (!effectiveRaw) {
    return { ok: false, exitCode: 1, message: 'Unable to determine scan root directory.' };
  }
  const candidate = pathMod.resolve(cwd, effectiveRaw);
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
    realTarget = pathMod.resolve(realpathSync(candidate));
  } catch {
    return { ok: false, exitCode: 1, message: `Cannot resolve real path for "${candidate}".` };
  }
  const protErr = isProtectedTargetPath(realTarget, { platform, homeDir, env });
  if (protErr) {
    return { ok: false, exitCode: 2, message: protErr };
  }
  return { ok: true, dir: realTarget };
}

/**
 * Parses duration strings such as `90`, `90d`, `4w`, `3m`/`3mo`, `1y` into positive integer days.
 */
export function parseDurationDays(raw) {
  if (raw === undefined || raw === null) return { ok: true, value: null };
  const clean = String(raw).trim().toLowerCase();
  const m = /^(\d+)(d|w|mo|m|y)?$/.exec(clean);
  if (!m) {
    return {
      ok: false,
      exitCode: 2,
      message: `--older-than must be a positive duration like "30d", "4w", "3m", or "1y" (got ${JSON.stringify(raw)}).`,
    };
  }
  const count = Number(m[1]);
  const unit = m[2] ?? '';
  const mult = DURATION_MULTIPLIERS[unit];
  const days = count * mult;
  const maxDays = CLI_DEFAULTS.maxOlderThanDays;
  if (!Number.isSafeInteger(days) || days < 1 || days > maxDays) {
    return {
      ok: false,
      exitCode: 2,
      message: `--older-than must resolve between 1 and ${maxDays} days (got ${JSON.stringify(raw)}).`,
    };
  }
  return { ok: true, value: days };
}

/**
 * Parses byte threshold expressions such as `50MB`, `1.5GB`, `1024KB`, or plain bytes.
 */
export function parseSizeThresholdBytes(raw) {
  if (raw === undefined || raw === null) return { ok: true, value: null };
  const clean = String(raw).trim();
  const m = /^(\d+(?:\.\d+)?)\s*(b|kb?|mb?|gb?|tb?)?$/i.exec(clean);
  if (!m) {
    return {
      ok: false,
      exitCode: 2,
      message: `--min-size must be a valid size like "50MB", "1.5GB", or byte integer (got ${JSON.stringify(raw)}).`,
    };
  }
  const num = Number(m[1]);
  const mult = UNIT_MULTIPLIERS[(m[2] ?? 'b').toLowerCase()];
  if (!Number.isFinite(num) || num < 0 || !mult) {
    return {
      ok: false,
      exitCode: 2,
      message: `--min-size value is invalid: ${JSON.stringify(raw)}.`,
    };
  }
  const bytes = Math.round(num * mult);
  const maxBytes = 10 * 1024 ** 4;
  if (!Number.isSafeInteger(bytes) || bytes < 0 || bytes > maxBytes) {
    return {
      ok: false,
      exitCode: 2,
      message: `--min-size exceeds maximum allowed bound (got ${JSON.stringify(raw)}).`,
    };
  }
  return { ok: true, value: bytes };
}

/**
 * Parses `--size-unit` values (`auto`, `mb`, `gb`).
 */
export function parseSizeUnit(raw) {
  if (raw === undefined || raw === null) {
    return { ok: true, value: CLI_DEFAULTS.defaultSizeUnit };
  }
  const unit = String(raw).trim().toLowerCase();
  if (unit === 'auto' || unit === 'mb' || unit === 'gb') {
    return { ok: true, value: unit };
  }
  return {
    ok: false,
    exitCode: 2,
    message: `--size-unit must be "auto", "mb", or "gb" (got ${JSON.stringify(raw)}).`,
  };
}

/**
 * Parses repeated or comma-separated `--exclude` directory patterns safely.
 */
export function parseExcludePatterns(rawValues) {
  const list = Array.isArray(rawValues) ? rawValues : rawValues ? [rawValues] : [];
  const patterns = [];
  const seen = new Set();

  for (const raw of list) {
    if (typeof raw !== 'string') continue;
    for (const part of raw.split(',')) {
      const cleaned = part
        .trim()
        .replaceAll('\\', '/')
        .replace(/^\.\//, '')
        .replace(/\/+$/, '');
      if (!cleaned) continue;
      if (cleaned.includes('\0') || cleaned === '.' || cleaned === '..') {
        return {
          ok: false,
          exitCode: 2,
          message: `Invalid --exclude pattern ${JSON.stringify(part.trim())}.`,
        };
      }
      if (!seen.has(cleaned)) {
        seen.add(cleaned);
        patterns.push(cleaned);
      }
    }
  }

  if (patterns.length > CLI_DEFAULTS.maxExcludePatterns) {
    return {
      ok: false,
      exitCode: 2,
      message: `Too many --exclude patterns (maximum ${CLI_DEFAULTS.maxExcludePatterns}).`,
    };
  }

  return { ok: true, patterns };
}

/**
 * Checks whether a scanned entry matches any normalized exclusion pattern.
 */
export function isExcludedByPatterns(entryName, relPosixPath, patterns, platform = process.platform) {
  if (!patterns || patterns.length === 0) return false;
  const cmpName = platform === 'win32' ? String(entryName).toLowerCase() : String(entryName);
  const cleanRel = String(relPosixPath).replaceAll('\\', '/').replace(/^\.\//, '').replace(/\/+$/, '');
  const cmpRel = platform === 'win32' ? cleanRel.toLowerCase() : cleanRel;
  const segments = cmpRel ? cmpRel.split('/') : [];

  for (const pat of patterns) {
    const cmpPat = platform === 'win32' ? pat.toLowerCase() : pat;
    if (cmpPat.includes('/')) {
      if (cmpRel === cmpPat || cmpRel.startsWith(`${cmpPat}/`)) return true;
    } else if (cmpName === cmpPat || segments.includes(cmpPat)) {
      return true;
    }
  }
  return false;
}

/**
 * Validates and expands `--profile` or `--target` rules for `disk` (read-only) or `clean` (safe cleanup).
 */
export function resolveTargetRules({ profileRaw, targetRaw, mode = 'disk' } = {}) {
  if (profileRaw !== undefined && targetRaw !== undefined) {
    return {
      ok: false,
      exitCode: 2,
      message: 'Cannot combine "--profile" with "--target". Pass one or the other.',
    };
  }

  const profiles = CLI_DEFAULTS.profiles;
  const profileNames = Object.keys(profiles);

  if (profileRaw !== undefined && String(profileRaw).trim().toLowerCase() === 'list') {
    return { ok: true, listProfiles: true, profiles };
  }

  const cleanableAllowed = new Set();
  for (const prof of Object.values(profiles)) {
    if (!prof.cleanable) continue;
    for (const rule of prof.targets ?? []) {
      cleanableAllowed.add(rule.name);
    }
  }

  if (targetRaw !== undefined) {
    const rawItems = Array.isArray(targetRaw) ? targetRaw : [targetRaw];
    const names = [];
    const seen = new Set();
    for (const raw of rawItems) {
      for (const token of String(raw).split(',')) {
        const name = token.trim();
        if (!name) continue;
        if (
          name.includes('/') ||
          name.includes('\\') ||
          name.includes('\0') ||
          name === '.' ||
          name === '..'
        ) {
          return {
            ok: false,
            exitCode: 2,
            message: `Invalid target folder name ${JSON.stringify(name)}. Use bare directory names like "node_modules" or ".next".`,
          };
        }
        if (mode === 'clean' && !cleanableAllowed.has(name)) {
          return {
            ok: false,
            exitCode: 2,
            message:
              `Target ${JSON.stringify(name)} cannot be removed permanently via CLI. ` +
              `Allowed regenerable clean targets: ${[...cleanableAllowed].join(', ')}. Use the browser workspace for system Trash / Recycle Bin removal.`,
          };
        }
        if (!seen.has(name)) {
          seen.add(name);
          names.push(name);
        }
      }
    }

    if (names.length === 0) {
      return { ok: false, exitCode: 2, message: '--target requires at least one valid directory name.' };
    }
    if (names.length > CLI_DEFAULTS.maxCustomTargets) {
      return {
        ok: false,
        exitCode: 2,
        message: `Too many custom targets (maximum ${CLI_DEFAULTS.maxCustomTargets}).`,
      };
    }

    const rulesByName = new Map();
    for (const prof of Object.values(profiles)) {
      for (const r of prof.targets ?? []) {
        if (!rulesByName.has(r.name)) rulesByName.set(r.name, r);
      }
    }

    const rules = names.map((name) => {
      if (mode === 'clean') {
        const existing = rulesByName.get(name);
        return existing ? { ...existing } : { name, kind: 'build_cache' };
      }
      return {
        name,
        kind: name === 'node_modules' ? 'node_modules' : rulesByName.get(name)?.kind ?? 'custom',
      };
    });

    return { ok: true, listProfiles: false, profileLabel: 'custom', rules };
  }

  const chosenRaw =
    profileRaw !== undefined
      ? String(profileRaw).trim()
      : mode === 'clean'
        ? CLI_DEFAULTS.defaultCleanProfile
        : CLI_DEFAULTS.defaultDiskProfile;

  const requestedNames = chosenRaw
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

  if (requestedNames.length === 0) {
    return {
      ok: false,
      exitCode: 2,
      message: `--profile cannot be empty. Available profiles: ${profileNames.join(', ')}.`,
    };
  }

  const expandedRules = [];
  const seenRuleNames = new Set();
  const visiting = new Set();

  const expandProfile = (profName) => {
    const prof = profiles[profName];
    if (!prof) {
      return {
        ok: false,
        exitCode: 2,
        message: `Unknown profile ${JSON.stringify(profName)}. Available profiles: ${profileNames.join(', ')}.`,
      };
    }
    if (mode === 'clean' && !prof.cleanable) {
      return {
        ok: false,
        exitCode: 2,
        message: `Profile "${profName}" includes build outputs and is read-only. Use "node", "caches", or "node,caches" with clean.`,
      };
    }
    if (visiting.has(profName)) return { ok: true };
    visiting.add(profName);

    for (const childName of prof.includesProfiles ?? []) {
      const sub = expandProfile(childName);
      if (!sub.ok) return sub;
    }
    for (const rule of prof.targets ?? []) {
      if (!seenRuleNames.has(rule.name)) {
        seenRuleNames.add(rule.name);
        expandedRules.push(rule);
      }
    }
    return { ok: true };
  };

  for (const name of requestedNames) {
    const res = expandProfile(name);
    if (!res.ok) return res;
  }

  return {
    ok: true,
    listProfiles: false,
    profileLabel: requestedNames.join(','),
    rules: expandedRules,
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
 * Computes the most recent modification time across workspace source/config files
 * using symlink-safe `lstatSync` while skipping dependency/cache/VCS directories.
 */
export function computeWorkspaceLastModified(
  projectDir,
  {
    maxFiles = CLI_DEFAULTS.maxAgeSampleFiles,
    nowMs = Date.now(),
    ageIgnoredDirs = CLI_DEFAULTS.ageIgnoredDirs,
  } = {},
) {
  const rootSt = tryLstatSoft(projectDir);
  if (!rootSt || rootSt.isSymbolicLink() || !rootSt.isDirectory()) {
    return null;
  }

  const ignoredSet = new Set(ageIgnoredDirs.map((d) => d.toLowerCase()));
  let newestMs = null;
  let sampledFiles = 0;
  let sampledTruncated = false;
  const stack = [projectDir];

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
      const lower = entry.name.toLowerCase();
      if (entry.isDirectory()) {
        if (ignoredSet.has(lower) || lower === '.git' || lower === '.hg' || lower === '.svn') {
          continue;
        }
        stack.push(path.join(dir, entry.name));
        continue;
      }
      if (!entry.isFile()) continue;

      const full = path.join(dir, entry.name);
      let st;
      try {
        st = lstatSync(full);
      } catch {
        continue;
      }
      if (st.isSymbolicLink() || !st.isFile()) continue;

      if (newestMs === null || st.mtimeMs > newestMs) {
        newestMs = st.mtimeMs;
      }
      sampledFiles += 1;
      if (sampledFiles >= maxFiles) {
        sampledTruncated = true;
        break;
      }
    }
    if (sampledTruncated) break;
  }

  if (newestMs === null) return null;
  const ageDays = Math.max(0, Number(((nowMs - newestMs) / 86_400_000).toFixed(2)));
  return {
    lastModifiedMs: Math.round(newestMs),
    lastModifiedIso: new Date(newestMs).toISOString(),
    ageDays,
    sampledFiles,
    sampledTruncated,
  };
}

function entryExistsNonSymlink(filePath) {
  const st = tryLstatSoft(filePath);
  return Boolean(st && !st.isSymbolicLink());
}

function matchesRuleMarkers(parentDir, targetPath, rule) {
  if (Array.isArray(rule.nextTo) && rule.nextTo.length > 0) {
    const okNext = rule.nextTo.some((marker) => entryExistsNonSymlink(path.join(parentDir, marker)));
    if (!okNext) return false;
  }
  if (Array.isArray(rule.contains) && rule.contains.length > 0) {
    const okContains = rule.contains.some((marker) => entryExistsNonSymlink(path.join(targetPath, marker)));
    if (!okContains) return false;
  }
  return true;
}

/**
 * Discovers matching workspace artifact directories safely without following symlinks,
 * applying excludes, sensitivity classification, byte measurement, workspace age, and filters.
 */
export function discoverWorkspaceTargets({
  rootDir,
  depth = CLI_DEFAULTS.defaultScanDepth,
  rules = [],
  excludes = [],
  includeSensitive = false,
  includeSize = true,
  includeAge = true,
  olderThanDays = null,
  minSizeBytes = null,
  platform = process.platform,
  homeDir = homedir(),
  env = process.env,
  nowMs = Date.now(),
  onTarget,
} = {}) {
  const pathMod = platform === 'win32' ? path.win32 : path.posix;
  const startedAt = Date.now();
  const ruleMap = new Map();
  for (const rule of rules) {
    const key = platform === 'win32' ? rule.name.toLowerCase() : rule.name;
    const arr = ruleMap.get(key) ?? [];
    arr.push(rule);
    ruleMap.set(key, arr);
  }

  const ignoredScanSet = new Set(
    (CLI_DEFAULTS.defaultIgnoredScanDirs ?? []).map((name) => name.toLowerCase()),
  );
  const visitedDirs = new Set();
  const ageCache = new Map();
  const targets = [];
  const errors = [];
  let scannedDirs = 0;
  let skippedSensitive = 0;
  let skippedFiltered = 0;
  let skippedProtected = 0;

  const getCachedAge = (parentDir) => {
    if (!includeAge) return null;
    const key = normalizePathKey(parentDir, platform);
    if (ageCache.has(key)) return ageCache.get(key);
    const info = computeWorkspaceLastModified(parentDir, { nowMs });
    ageCache.set(key, info);
    return info;
  };

  let canonicalRootDir = pathMod.resolve(rootDir);
  if (platform === process.platform) {
    try {
      canonicalRootDir = pathMod.resolve(realpathSync(rootDir));
    } catch {
      // Keep resolved rootDir if realpath fails; stack traversal records the error.
    }
  }

  const stack = [{ dir: rootDir, depth: 0 }];
  while (stack.length > 0) {
    const { dir, depth: currentDepth } = stack.pop();
    let realDir;
    try {
      realDir = pathMod.resolve(realpathSync(dir));
    } catch (err) {
      errors.push({ path: dir, code: err?.code ?? 'ERR_REALPATH', message: err?.message ?? String(err) });
      continue;
    }

    const dirKey = normalizePathKey(realDir, platform);
    if (visitedDirs.has(dirKey)) continue;
    visitedDirs.add(dirKey);

    if (currentDepth > 0 && isProtectedTargetPath(realDir, { platform, homeDir, env }) !== null) {
      skippedProtected += 1;
      continue;
    }

    scannedDirs += 1;
    let entries;
    try {
      entries = readdirSync(realDir, { withFileTypes: true });
    } catch (err) {
      errors.push({ path: realDir, code: err?.code ?? 'ERR_READDIR', message: err?.message ?? String(err) });
      continue;
    }

    for (const entry of entries) {
      if (entry.isSymbolicLink() || !entry.isDirectory()) continue;
      const full = pathMod.join(realDir, entry.name);
      const relPosix = (pathMod.relative(canonicalRootDir, full) || entry.name).replaceAll('\\', '/');

      if (isExcludedByPatterns(entry.name, relPosix, excludes, platform)) {
        skippedFiltered += 1;
        continue;
      }

      const nameKey = platform === 'win32' ? entry.name.toLowerCase() : entry.name;
      const matchingRules = ruleMap.get(nameKey);
      let matchedRule = null;
      if (matchingRules) {
        matchedRule = matchingRules.find((rule) => matchesRuleMarkers(realDir, full, rule)) ?? null;
      }

      if (matchedRule) {
        const sens = analyzeTargetSensitivity(full, { platform, homeDir, env });
        if (sens.isSensitive && !includeSensitive) {
          skippedSensitive += 1;
          continue;
        }

        const measured = includeSize ? measureDirectoryBytesSafe(full) : { bytes: null, files: null, skipped: false };
        if (includeSize && measured.skipped) {
          skippedFiltered += 1;
          continue;
        }

        if (minSizeBytes !== null && (!includeSize || measured.bytes < minSizeBytes)) {
          skippedFiltered += 1;
          continue;
        }

        const ageInfo = getCachedAge(realDir);
        if (olderThanDays !== null && (!ageInfo || ageInfo.ageDays < olderThanDays)) {
          skippedFiltered += 1;
          continue;
        }

        const item = {
          kind: matchedRule.kind,
          name: entry.name,
          path: full,
          parentPath: realDir,
          relativePath: relPosix,
          bytes: includeSize ? measured.bytes : null,
          files: includeSize ? measured.files : null,
          lastModifiedMs: ageInfo?.lastModifiedMs ?? null,
          lastModifiedIso: ageInfo?.lastModifiedIso ?? null,
          ageDays: ageInfo?.ageDays ?? null,
          isSensitive: sens.isSensitive,
          sensitivityReason: sens.reason,
        };
        targets.push(item);
        onTarget?.(item);
        continue;
      }

      const lower = entry.name.toLowerCase();
      if (lower === 'node_modules' || ignoredScanSet.has(lower)) {
        continue;
      }

      if (currentDepth < depth) {
        if (entry.name.startsWith('.')) {
          const sens = analyzeTargetSensitivity(full, { platform, homeDir, env });
          if (sens.isSensitive && !includeSensitive) {
            skippedSensitive += 1;
            continue;
          }
        }
        stack.push({ dir: full, depth: currentDepth + 1 });
      }
    }
  }

  return {
    targets,
    errors,
    scannedDirs,
    skippedSensitive,
    skippedFiltered,
    skippedProtected,
    elapsedMs: Date.now() - startedAt,
  };
}
