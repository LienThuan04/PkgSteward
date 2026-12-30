#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import * as path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import {
  detectTerminalCapabilities,
  formatCardTag,
  formatCommandHint,
  formatPlatformName,
  readRootVersion,
  renderCard,
  renderDivider,
  renderHeroBanner,
  renderRailStart,
  renderRailStep,
} from './console-ui.mjs';
import { PKGSTEWARD_DEFAULTS } from '../runtime/defaults-loader.mjs';

const scriptsDir = path.dirname(fileURLToPath(import.meta.url));
const defaultRootDir = path.join(scriptsDir, '..', '..');

const APP_DATA_DIR_NAME = PKGSTEWARD_DEFAULTS.paths.appDataDirName;
const CO_LOCATED_DATA_DIR_NAME = PKGSTEWARD_DEFAULTS.paths.coLocatedDataDirName;
const PORTABLE_FLAG_FILE_NAME = PKGSTEWARD_DEFAULTS.paths.portableFlagFileName;
const SETTINGS_FILE_NAME = PKGSTEWARD_DEFAULTS.paths.settingsFileName;
const SETTINGS_SCHEMA_VERSION = PKGSTEWARD_DEFAULTS.settingsLimits.schemaVersion;
const CATALOG_FILE_NAME = PKGSTEWARD_DEFAULTS.pluginsHarness.catalogFileName;
const PLUGINS_DIR_NAME = PKGSTEWARD_DEFAULTS.paths.pluginsDirName;
const DEFAULT_HARNESS_SEGMENTS = PKGSTEWARD_DEFAULTS.pluginsHarness.defaultHarnessRelativeDir.split('/');
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const WIN32_PROTECTED_SUBTREES = new Set(PKGSTEWARD_DEFAULTS.protectedPaths.win32DriveLevelSubtrees);
const WIN32_DRIVE_LEVEL_SELF_NAMES = new Set(PKGSTEWARD_DEFAULTS.protectedPaths.win32DriveLevelSelfNames);
const WIN32_SENSITIVE_HOME_DIRS = PKGSTEWARD_DEFAULTS.protectedPaths.win32SensitiveProfileDirs;
const WIN32_SYSTEM_PROFILE_DIRS = PKGSTEWARD_DEFAULTS.protectedPaths.win32SystemProfileDirs;
const WIN32_USER_SELF_DIRS = PKGSTEWARD_DEFAULTS.protectedPaths.win32UserSelfDirs;
const WIN32_SYSTEM_ENV_KEYS = PKGSTEWARD_DEFAULTS.protectedPaths.win32SystemEnvKeys;
const POSIX_PROTECTED_SUBTREES = PKGSTEWARD_DEFAULTS.protectedPaths.posixProtectedSubtrees;
const POSIX_EXACT_PROTECTED_ROOTS = PKGSTEWARD_DEFAULTS.protectedPaths.posixExactProtectedRoots;
const POSIX_SENSITIVE_HOME_DIRS = PKGSTEWARD_DEFAULTS.protectedPaths.posixSensitiveProfileDirs;
const POSIX_USER_SELF_DIRS = PKGSTEWARD_DEFAULTS.protectedPaths.posixUserSelfDirs;
const IGNORED_LEGACY_SERVER_ENV_KEYS = new Set(PKGSTEWARD_DEFAULTS.legacySettings.ignoredServerEnvKeys);
const ENDPOINTS_ENV_KEYS = PKGSTEWARD_DEFAULTS.endpoints.envKeys;
const RECOVERY_FLAT_ENV_TO_FIELD = Object.freeze(
  Object.fromEntries(
    Object.entries(PKGSTEWARD_DEFAULTS.recovery.envKeys).map(([field, envKey]) => [envKey, field]),
  ),
);

function tryLstat(targetPath) {
  try {
    return lstatSync(targetPath);
  } catch (err) {
    if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) return null;
    throw err;
  }
}

function assertDirectoryNotSymlink(dirPath, label = 'directory') {
  const st = tryLstat(dirPath);
  if (!st) return;
  if (st.isSymbolicLink() || !st.isDirectory()) {
    throw new Error(`Refusing symlinked or non-directory ${label} at "${dirPath}".`);
  }
}

function nonBlank(value) {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

function getPathMod(platform) {
  return platform === 'win32' ? path.win32 : path.posix;
}

function normalizeComparable(targetPath, platform) {
  const pathMod = getPathMod(platform);
  const resolved = pathMod.resolve(targetPath);
  return platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function isSameOrInside(child, parent, platform) {
  const pathMod = getPathMod(platform);
  const c = normalizeComparable(child, platform);
  const p = normalizeComparable(parent, platform);
  if (c === p) return true;
  const rel = pathMod.relative(p, c);
  return rel !== '' && !rel.startsWith('..') && !pathMod.isAbsolute(rel);
}

function isFullyQualified(raw, platform) {
  if (typeof raw !== 'string' || !raw.trim()) return false;
  if (platform === 'win32') {
    return /^[A-Za-z]:\\/.test(raw);
  }
  return raw.startsWith('/');
}

function splitPathSegments(resolved, platform) {
  const pathMod = getPathMod(platform);
  const { root } = pathMod.parse(resolved);
  return {
    root,
    segments: resolved.slice(root.length).split(pathMod.sep).filter(Boolean),
  };
}

function assertNoForbiddenKeys(value, scope = 'settings.json', depth = 0) {
  if (depth > 12 || value === null || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      assertNoForbiddenKeys(value[i], `${scope}[${i}]`, depth + 1);
    }
    return;
  }
  for (const key of Object.getOwnPropertyNames(value)) {
    if (FORBIDDEN_KEYS.has(key)) {
      throw new Error(`Forbidden key "${key}" in ${scope}`);
    }
    if (key === 'PKGSTEWARD_DATA_DIR') {
      throw new Error('PKGSTEWARD_DATA_DIR cannot be stored inside settings.json');
    }
    assertNoForbiddenKeys(value[key], `${scope}.${key}`, depth + 1);
  }
}

/**
 * Resolves packaged vs monorepo layout paths for setup.
 */
export function resolveSetupLayout(pkgRoot = defaultRootDir) {
  const root = path.resolve(pkgRoot);
  const packagedPluginsDir = path.join(root, PLUGINS_DIR_NAME);
  if (existsSync(path.join(packagedPluginsDir, CATALOG_FILE_NAME)) || existsSync(path.join(root, 'api', 'dist', 'main.js'))) {
    return {
      kind: 'packaged',
      pkgRoot: root,
      pluginsDir: packagedPluginsDir,
      pluginsCli: path.join(packagedPluginsDir, 'cli', 'index.mjs'),
      catalogPath: path.join(packagedPluginsDir, CATALOG_FILE_NAME),
      hasGitCheckout: false,
    };
  }
  const monoPluginsDir = path.join(root, ...DEFAULT_HARNESS_SEGMENTS);
  return {
    kind: 'monorepo',
    pkgRoot: root,
    pluginsDir: monoPluginsDir,
    pluginsCli: path.join(monoPluginsDir, 'cli', 'index.mjs'),
    catalogPath: path.join(monoPluginsDir, CATALOG_FILE_NAME),
    hasGitCheckout: existsSync(path.join(root, '.git')),
  };
}

/**
 * Parses CLI arguments for `pkgsteward setup` / `pnpm setup`.
 */
export function parseSetupArgs(argv = []) {
  const args = Array.isArray(argv) ? [...argv] : [];
  let dataDir;
  let yes = false;
  let dryRun = false;
  let restoreAll = false;
  let json = false;
  let plain = false;
  let help = false;

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--json') json = true;
    else if (arg === '--plain') plain = true;
    else if (arg === '--yes' || arg === '-y') yes = true;
    else if (arg === '--dry-run') dryRun = true;
    else if (arg === '--restore-all') restoreAll = true;
    else if (arg === '--help' || arg === '-h') help = true;
    else if (arg === '--data-dir') {
      const next = args[++i];
      if (!next || next.startsWith('-')) {
        return { ok: false, message: '--data-dir requires a directory path.' };
      }
      dataDir = next;
    } else if (arg.startsWith('--data-dir=')) {
      const val = arg.slice('--data-dir='.length);
      if (!val.trim()) {
        return { ok: false, message: '--data-dir requires a directory path.' };
      }
      dataDir = val;
    } else {
      return { ok: false, message: `Unknown option for setup: ${JSON.stringify(arg)}.` };
    }
  }

  return { ok: true, yes, dryRun, restoreAll, json, plain, help, dataDir };
}

/**
 * Parses `[Y/n]` and `[y/N]` user responses cleanly. Empty input returns `defaultYes`.
 */
export function parseYesNoAnswer(input, defaultYes) {
  const clean = String(input ?? '').trim().toLowerCase();
  if (clean === '') return Boolean(defaultYes);
  if (clean === 'y' || clean === 'yes') return true;
  if (clean === 'n' || clean === 'no') return false;
  return null;
}

/**
 * Resolves the default PkgSteward runtime data directory across win32, darwin, and linux.
 */
export function resolveSetupDefaultDataDir({
  explicitDataDir,
  env = process.env,
  platform = process.platform,
  homeDir = homedir(),
  pkgRoot = defaultRootDir,
} = {}) {
  const pathMod = getPathMod(platform);
  const layout = resolveSetupLayout(pkgRoot);
  const portableEnvDir = nonBlank(env.PORTABLE_EXECUTABLE_DIR);
  const hasPortableFlag = existsSync(path.join(layout.pkgRoot, PORTABLE_FLAG_FILE_NAME));
  const coLocatedBase = portableEnvDir
    ? pathMod.resolve(portableEnvDir)
    : layout.hasGitCheckout || hasPortableFlag
      ? layout.pkgRoot
      : null;

  const override = nonBlank(explicitDataDir) ?? nonBlank(env.PKGSTEWARD_DATA_DIR);
  if (override) {
    if (isFullyQualified(override, platform)) {
      return { dataDir: pathMod.resolve(override), tier: 'explicit', portableBaseDir: coLocatedBase };
    }
    const isPlainRelative =
      platform === 'win32' ? !/^([A-Za-z]:|[\\/])/.test(override) : !override.startsWith('/');
    if (!isPlainRelative || !coLocatedBase) {
      throw new Error(`PKGSTEWARD_DATA_DIR "${override}" must be a valid absolute path.`);
    }
    return {
      dataDir: pathMod.resolve(coLocatedBase, override),
      tier: 'explicit',
      portableBaseDir: coLocatedBase,
    };
  }

  if (coLocatedBase) {
    return {
      dataDir: pathMod.join(coLocatedBase, CO_LOCATED_DATA_DIR_NAME),
      tier: 'co-located',
      portableBaseDir: coLocatedBase,
    };
  }

  if (platform === 'win32') {
    const base =
      nonBlank(env.LOCALAPPDATA) ??
      nonBlank(env.APPDATA) ??
      pathMod.join(homeDir, 'AppData', 'Local');
    return { dataDir: pathMod.join(base, APP_DATA_DIR_NAME), tier: 'os-user', portableBaseDir: null };
  }
  if (platform === 'darwin') {
    return {
      dataDir: pathMod.join(homeDir, 'Library', 'Application Support', APP_DATA_DIR_NAME),
      tier: 'os-user',
      portableBaseDir: null,
    };
  }
  const xdg = nonBlank(env.XDG_DATA_HOME);
  const linuxBase = xdg && xdg.startsWith('/') ? xdg : pathMod.join(homeDir, '.local', 'share');
  return { dataDir: pathMod.join(linuxBase, APP_DATA_DIR_NAME), tier: 'os-user', portableBaseDir: null };
}

function checkResolvedProtectedPath(resolved, { platform, homeDir, env = {}, dataDir, pkgRoot, allowAppDataChildren = false }) {
  const pathMod = getPathMod(platform);
  const { segments } = splitPathSegments(resolved, platform);
  if (segments.length === 0) {
    return `Path "${resolved}" is a drive or filesystem root and is not allowed.`;
  }

  if (platform === 'win32') {
    if (WIN32_PROTECTED_SUBTREES.has(segments[0].toLowerCase())) {
      return `Protected system folder "${resolved}" is not allowed.`;
    }
    if (segments.length === 1 && WIN32_DRIVE_LEVEL_SELF_NAMES.has(segments[0].toLowerCase())) {
      return `Protected user-profile root "${resolved}" is not allowed.`;
    }
    const envRoots = WIN32_SYSTEM_ENV_KEYS.map((key) => env[key]);
    for (const rootVal of envRoots) {
      if (rootVal && isFullyQualified(rootVal, 'win32') && isSameOrInside(resolved, rootVal, 'win32')) {
        return `Protected system folder "${resolved}" is not allowed.`;
      }
    }
    if (isFullyQualified(homeDir, 'win32')) {
      const usersDir = pathMod.dirname(homeDir);
      if (normalizeComparable(resolved, 'win32') === normalizeComparable(usersDir, 'win32')) {
        return `Protected user-profile root "${resolved}" is not allowed.`;
      }
      if (normalizeComparable(resolved, 'win32') === normalizeComparable(homeDir, 'win32')) {
        return `Choose a specific folder inside your home directory instead of "${resolved}".`;
      }
      for (const sysProf of WIN32_SYSTEM_PROFILE_DIRS) {
        if (isSameOrInside(resolved, pathMod.join(usersDir, sysProf), 'win32')) {
          return `Protected system profile "${resolved}" is not allowed.`;
        }
      }
      for (const sens of WIN32_SENSITIVE_HOME_DIRS) {
        if (isSameOrInside(resolved, pathMod.join(homeDir, sens), 'win32')) {
          return `Sensitive folder "${resolved}" is not allowed.`;
        }
      }
      for (const userSelfDir of WIN32_USER_SELF_DIRS) {
        if (normalizeComparable(resolved, 'win32') === normalizeComparable(pathMod.join(homeDir, userSelfDir), 'win32')) {
          return `Choose a specific project subfolder inside "${resolved}" instead.`;
        }
      }
      const appDataBase = pathMod.join(homeDir, 'AppData');
      const appDataSubRoots = [
        pathMod.join(homeDir, 'AppData', 'Local'),
        pathMod.join(homeDir, 'AppData', 'Roaming'),
        env.LOCALAPPDATA,
        env.APPDATA,
      ].filter((candidate) => candidate && isFullyQualified(candidate, 'win32'));

      if (normalizeComparable(resolved, 'win32') === normalizeComparable(appDataBase, 'win32')) {
        return `Protected AppData folder "${resolved}" is not allowed.`;
      }
      if (!allowAppDataChildren) {
        if (isSameOrInside(resolved, appDataBase, 'win32')) {
          return `Protected AppData folder "${resolved}" is not allowed.`;
        }
        for (const rootVal of appDataSubRoots) {
          if (isSameOrInside(resolved, rootVal, 'win32')) {
            return `Protected AppData folder "${resolved}" is not allowed.`;
          }
        }
      } else {
        for (const rootVal of appDataSubRoots) {
          if (normalizeComparable(resolved, 'win32') === normalizeComparable(rootVal, 'win32')) {
            return `Choose a dedicated subfolder inside "${resolved}".`;
          }
        }
      }
    } else {
      for (const rootVal of [env.LOCALAPPDATA, env.APPDATA]) {
        if (!rootVal || !isFullyQualified(rootVal, 'win32')) continue;
        if (!allowAppDataChildren && isSameOrInside(resolved, rootVal, 'win32')) {
          return `Protected AppData folder "${resolved}" is not allowed.`;
        }
        if (allowAppDataChildren && normalizeComparable(resolved, 'win32') === normalizeComparable(rootVal, 'win32')) {
          return `Choose a dedicated subfolder inside "${resolved}".`;
        }
      }
    }
  } else {
    for (const subtree of POSIX_PROTECTED_SUBTREES) {
      if (isSameOrInside(resolved, subtree, platform)) {
        return `Protected system folder "${resolved}" is not allowed.`;
      }
    }
    for (const exactRoot of POSIX_EXACT_PROTECTED_ROOTS) {
      if (normalizeComparable(resolved, platform) === normalizeComparable(exactRoot, platform)) {
        return `Protected system folder "${resolved}" is not allowed.`;
      }
    }
    if (isFullyQualified(homeDir, platform)) {
      const homeParent = pathMod.dirname(homeDir);
      const compResolved = normalizeComparable(resolved, platform);
      if (
        compResolved === normalizeComparable(homeParent, platform) ||
        compResolved === normalizeComparable(homeDir, platform)
      ) {
        return `Choose a specific project subfolder instead of "${resolved}".`;
      }
      for (const sens of POSIX_SENSITIVE_HOME_DIRS) {
        const sensPath = pathMod.join(homeDir, sens);
        if (allowAppDataChildren && platform === 'darwin' && sens === 'Library') {
          const appSupportDir = pathMod.join(homeDir, 'Library', 'Application Support');
          if (
            isSameOrInside(resolved, appSupportDir, platform) &&
            normalizeComparable(resolved, platform) !== normalizeComparable(appSupportDir, platform)
          ) {
            continue;
          }
        }
        if (isSameOrInside(resolved, sensPath, platform)) {
          return `Sensitive folder "${resolved}" is not allowed.`;
        }
        if (!allowAppDataChildren && isSameOrInside(sensPath, resolved, platform)) {
          return `Path "${resolved}" contains sensitive folder "${sensPath}" and is not allowed.`;
        }
      }
      for (const userSelfDir of POSIX_USER_SELF_DIRS) {
        if (normalizeComparable(resolved, platform) === normalizeComparable(pathMod.join(homeDir, userSelfDir), platform)) {
          return `Choose a specific project subfolder inside "${resolved}" instead.`;
        }
      }
    }
  }

  if (pkgRoot && isSameOrInside(resolved, pkgRoot, platform)) {
    return `Path "${resolved}" overlaps with the PkgSteward installation directory and is not allowed.`;
  }
  if (dataDir && !allowAppDataChildren && isSameOrInside(resolved, dataDir, platform)) {
    return `Path "${resolved}" overlaps with the PkgSteward data directory and is not allowed.`;
  }

  return null;
}

function checkProtectedPath(rawItem, opts) {
  const { platform, allowAppDataChildren = false } = opts;
  const pathMod = getPathMod(platform);
  if (rawItem.includes('\0') || rawItem.split(/[\\/]+/).includes('..')) {
    return 'Path must not contain ".." traversal or null bytes.';
  }
  if (!isFullyQualified(rawItem, platform)) {
    return `Path "${rawItem}" must be a valid absolute path for ${platform}.`;
  }

  const resolved = pathMod.resolve(rawItem);
  if (allowAppDataChildren && platform === process.platform) {
    const leafSt = tryLstat(resolved);
    if (leafSt?.isSymbolicLink()) {
      return `Refusing symlinked directory "${resolved}".`;
    }
  }

  const lexicalErr = checkResolvedProtectedPath(resolved, opts);
  if (lexicalErr) return lexicalErr;

  if (platform === process.platform) {
    const { root } = pathMod.parse(resolved);
    let cursor = resolved;
    const suffix = [];
    let checkedReal = false;
    for (;;) {
      const st = tryLstat(cursor);
      if (st) {
        if (st.isSymbolicLink() && !existsSync(cursor)) {
          return `Refusing symlinked path "${resolved}" whose target does not exist.`;
        }
        try {
          const realCursor = realpathSync(cursor);
          const rebuilt = suffix.length > 0 ? pathMod.join(realCursor, ...suffix) : realCursor;
          if (normalizeComparable(rebuilt, platform) !== normalizeComparable(resolved, platform)) {
            const realErr = checkResolvedProtectedPath(rebuilt, opts);
            if (realErr) return realErr;
          }
          checkedReal = true;
          break;
        } catch {
          if (cursor === resolved || st.isSymbolicLink()) {
            return `Refusing path "${resolved}" because its real destination cannot be verified.`;
          }
        }
      }
      if (checkedReal || normalizeComparable(cursor, platform) === normalizeComparable(root, platform)) {
        break;
      }
      const parent = pathMod.dirname(cursor);
      if (parent === cursor) break;
      suffix.unshift(pathMod.basename(cursor));
      cursor = parent;
    }
  }

  return null;
}

/**
 * Validates `SCAN_ROOT_PATHS` input (`*` alone or comma-separated safe absolute paths).
 */
export function validateScanRootsForSetup(
  raw,
  { platform = process.platform, homeDir = homedir(), env = process.env, dataDir, pkgRoot } = {},
) {
  if (typeof raw !== 'string' || !raw.trim()) {
    return { ok: false, message: 'Enter "*" for all fixed drives or at least one absolute folder path.' };
  }
  const trimmed = raw.trim();
  if (trimmed === '*') {
    return { ok: true, value: '*' };
  }

  const pathMod = getPathMod(platform);
  const parts = trimmed.split(',').map((item) => item.trim());
  const normalized = [];
  for (const part of parts) {
    if (!part) {
      return { ok: false, message: 'Empty entry in comma-separated scan root list.' };
    }
    if (part.includes('*')) {
      return { ok: false, message: '"*" must be used alone (it already means every fixed drive).' };
    }
    const err = checkProtectedPath(part, {
      platform,
      homeDir,
      env,
      dataDir,
      pkgRoot,
      allowAppDataChildren: false,
    });
    if (err) {
      return { ok: false, message: err };
    }
    normalized.push(pathMod.resolve(part));
  }

  return { ok: true, value: normalized.join(',') };
}

/**
 * Validates an optional custom `PKGSTEWARD_DATA_DIR` path.
 */
export function validateCustomDataDirForSetup(
  raw,
  { platform = process.platform, homeDir = homedir(), env = process.env, pkgRoot } = {},
) {
  if (typeof raw !== 'string' || !raw.trim()) {
    return { ok: false, message: 'Custom PKGSTEWARD_DATA_DIR cannot be empty.' };
  }
  const trimmed = raw.trim();
  if (trimmed.includes(',') || trimmed === '*') {
    return { ok: false, message: 'PKGSTEWARD_DATA_DIR must be a single directory path.' };
  }
  const err = checkProtectedPath(trimmed, {
    platform,
    homeDir,
    env,
    pkgRoot,
    allowAppDataChildren: true,
  });
  if (err) {
    return { ok: false, message: err };
  }
  return { ok: true, value: getPathMod(platform).resolve(trimmed) };
}

/**
 * Updates or appends an environment variable cleanly in an `.env` file without disturbing existing lines.
 */
export function upsertEnvVarInFile(envFilePath, key, value) {
  const envDir = path.dirname(envFilePath);
  const envParent = path.dirname(envDir);
  assertDirectoryNotSymlink(envParent, 'directory');
  assertDirectoryNotSymlink(envDir, 'directory');
  const existingSt = tryLstat(envFilePath);
  if (existingSt && (existingSt.isSymbolicLink() || !existingSt.isFile())) {
    throw new Error(`Refusing to overwrite symlinked or non-regular env file at "${envFilePath}".`);
  }

  const escaped = String(value).replaceAll('\\', '\\\\').replaceAll('"', '\\"');
  const nextLine = `${key}="${escaped}"`;
  const keyRe = new RegExp(`^\\s*${key}\\s*=`);
  let lines = [];
  if (existingSt) {
    const raw = readFileSync(envFilePath, 'utf8');
    lines = raw.split(/\r?\n/);
    if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  }
  let replaced = false;
  const updated = lines.map((line) => {
    if (keyRe.test(line)) {
      replaced = true;
      return nextLine;
    }
    return line;
  });
  if (!replaced) updated.push(nextLine);
  mkdirSync(envDir, { recursive: true });
  assertDirectoryNotSymlink(envDir, 'directory');
  const tempPath = path.join(envDir, `.env.tmp-${randomUUID()}`);
  try {
    writeFileSync(tempPath, `${updated.join('\n')}\n`, 'utf8');
    renameSync(tempPath, envFilePath);
  } catch (err) {
    try {
      rmSync(tempPath, { force: true });
    } catch {
      // Ignore cleanup errors.
    }
    throw err;
  }
}

function defaultDetectTools() {
  const found = [];
  for (const tool of ['npm', 'pnpm', 'yarn']) {
    const res = spawnSync(tool, ['--version'], { encoding: 'utf8', shell: false, timeout: 3000 });
    if (!res.error && res.status === 0) {
      const ver = (res.stdout || '').trim().split(/\r?\n/)[0] || '';
      found.push(ver ? `${tool} ${ver}` : tool);
    }
  }
  return found;
}

function parseLegacyIntOrNull(value, field, settingsPath) {
  if (typeof value === 'string' && value.trim() === '') return null;
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isSafeInteger(parsed)) {
    throw new Error(`Invalid integer for "${field}" in legacy settings file "${settingsPath}"`);
  }
  return parsed;
}

function migrateLegacyFlatToStructuredV1(parsed, settingsPath) {
  const runtime = {};
  const endpoints = {};
  const recovery = {};

  for (const [key, value] of Object.entries(parsed)) {
    if (IGNORED_LEGACY_SERVER_ENV_KEYS.has(key)) continue;
    if (!['string', 'number', 'boolean'].includes(typeof value)) {
      throw new Error(`Legacy key "${key}" in "${settingsPath}" must be a string, number, or boolean.`);
    }
    if (key === 'SCAN_ROOT_PATHS') {
      runtime.scanRootPaths = value;
    } else if (key === 'MAX_SCAN_DEPTH') {
      runtime.maxScanDepth = parseLegacyIntOrNull(value, key, settingsPath);
    } else if (key === 'SCAN_TIMEOUT_MS') {
      runtime.scanTimeoutMs = parseLegacyIntOrNull(value, key, settingsPath);
    } else if (key === 'NPM_COMMAND_TIMEOUT_MS') {
      runtime.npmCommandTimeoutMs = parseLegacyIntOrNull(value, key, settingsPath);
    } else if (key === ENDPOINTS_ENV_KEYS.npmRegistryOrigin) {
      endpoints.npmRegistryOrigin = value;
    } else if (key === ENDPOINTS_ENV_KEYS.yarnRegistryOrigin) {
      endpoints.yarnRegistryOrigin = value;
    } else if (key === ENDPOINTS_ENV_KEYS.npmWebHosts) {
      if (typeof value !== 'string') throw new Error(`"${key}" in "${settingsPath}" must be a string.`);
      endpoints.npmWebHosts = value.split(',').map((s) => s.trim()).filter(Boolean);
    } else if (key === ENDPOINTS_ENV_KEYS.githubOrigin) {
      endpoints.githubOrigin = value;
    } else if (key === ENDPOINTS_ENV_KEYS.githubCodeloadOrigin) {
      endpoints.githubCodeloadOrigin = value;
    } else if (key === ENDPOINTS_ENV_KEYS.advisoryAllowedHosts) {
      if (typeof value !== 'string') throw new Error(`"${key}" in "${settingsPath}" must be a string.`);
      endpoints.advisoryAllowedHosts = value.split(',').map((s) => s.trim()).filter(Boolean);
    } else if (key in RECOVERY_FLAT_ENV_TO_FIELD) {
      if (typeof value === 'boolean') throw new Error(`"${key}" in "${settingsPath}" must be an integer.`);
      const intVal = parseLegacyIntOrNull(value, key, settingsPath);
      if (intVal !== null) recovery[RECOVERY_FLAT_ENV_TO_FIELD[key]] = intVal;
    } else {
      throw new Error(`Unknown legacy key "${key}" in "${settingsPath}".`);
    }
  }

  return {
    schemaVersion: SETTINGS_SCHEMA_VERSION,
    ...(Object.keys(runtime).length > 0 ? { runtime } : {}),
    ...(Object.keys(endpoints).length > 0 ? { endpoints } : {}),
    ...(Object.keys(recovery).length > 0 ? { recovery } : {}),
  };
}

function readExistingSettings(dataDir) {
  assertDirectoryNotSymlink(dataDir, 'data directory');
  const settingsPath = path.join(dataDir, SETTINGS_FILE_NAME);
  const st = tryLstat(settingsPath);
  if (!st) return { settingsPath, exists: false, data: { schemaVersion: SETTINGS_SCHEMA_VERSION } };
  if (st.isSymbolicLink() || !st.isFile()) {
    throw new Error(`settings.json must be a regular non-symlink file: "${settingsPath}"`);
  }
  const parsed = JSON.parse(readFileSync(settingsPath, 'utf8').replace(/^\uFEFF/, ''));
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`Invalid settings.json format at "${settingsPath}"`);
  }
  assertNoForbiddenKeys(parsed, settingsPath);
  if ('schemaVersion' in parsed) {
    if (parsed.schemaVersion !== SETTINGS_SCHEMA_VERSION) {
      throw new Error(`Unsupported settings schemaVersion "${String(parsed.schemaVersion)}" at "${settingsPath}".`);
    }
    return { settingsPath, exists: true, data: { ...parsed, schemaVersion: SETTINGS_SCHEMA_VERSION } };
  }
  return {
    settingsPath,
    exists: true,
    data: migrateLegacyFlatToStructuredV1(parsed, settingsPath),
  };
}

function writeSettingsAtomic(settingsPath, payload) {
  const dataDir = path.dirname(settingsPath);
  assertDirectoryNotSymlink(dataDir, 'data directory');
  const st = tryLstat(settingsPath);
  if (st && (st.isSymbolicLink() || !st.isFile())) {
    throw new Error(`Refusing to overwrite symlinked settings.json at "${settingsPath}"`);
  }
  mkdirSync(dataDir, { recursive: true });
  assertDirectoryNotSymlink(dataDir, 'data directory');
  assertNoForbiddenKeys(payload, settingsPath);
  const tempPath = path.join(dataDir, `.settings.tmp-${randomUUID()}.json`);
  try {
    writeFileSync(tempPath, `${JSON.stringify({ ...payload, schemaVersion: SETTINGS_SCHEMA_VERSION }, null, 2)}\n`, 'utf8');
    renameSync(tempPath, settingsPath);
  } catch (err) {
    try {
      rmSync(tempPath, { force: true });
    } catch {
      // Ignore cleanup errors.
    }
    throw err;
  }
}

function readCatalogPackages(layout) {
  const fallback = [
    { id: 'wallpaper-engine', name: 'Wallpaper Engine Host', defaultPreinstalled: true },
    { id: 'nordic-frost-theme', name: 'Nordic Frost Theme', defaultPreinstalled: false },
  ];
  if (!existsSync(layout.catalogPath)) return fallback;
  try {
    const parsed = JSON.parse(readFileSync(layout.catalogPath, 'utf8').replace(/^\uFEFF/, ''));
    if (!Array.isArray(parsed?.packages)) return fallback;
    return parsed.packages.map((item) => {
      const id = String(item.id);
      let name = id;
      const manifestCandidate = path.join(layout.pluginsDir, String(item.packageDir || `packages/${id}`), 'manifest.json');
      if (existsSync(manifestCandidate)) {
        try {
          const m = JSON.parse(readFileSync(manifestCandidate, 'utf8').replace(/^\uFEFF/, ''));
          if (typeof m?.name === 'string' && m.name.trim()) name = m.name.trim();
        } catch {
          // Keep id fallback.
        }
      }
      return { id, name, defaultPreinstalled: Boolean(item.defaultPreinstalled) };
    });
  } catch {
    return fallback;
  }
}

function createLinePrompter(stdin, stdout) {
  const queue = [];
  const waiters = [];
  let closed = false;

  const rl = createInterface({ input: stdin, crlfDelay: Infinity });
  rl.on('line', (line) => {
    if (waiters.length > 0) {
      const resolveNext = waiters.shift();
      resolveNext(line);
    } else {
      queue.push(line);
    }
  });
  rl.on('close', () => {
    closed = true;
    while (waiters.length > 0) {
      const resolveNext = waiters.shift();
      resolveNext('');
    }
  });

  const ask = async (promptText) => {
    stdout.write(promptText);
    if (queue.length > 0) return queue.shift();
    if (closed) return '';
    return new Promise((resolvePromise) => {
      waiters.push(resolvePromise);
    });
  };

  return {
    ask,
    close: () => rl.close(),
  };
}

function invokePluginsCli(layout, action) {
  if (!existsSync(layout.pluginsCli)) return null;
  const args =
    action.command === 'setup'
      ? [
          layout.pluginsCli,
          'setup',
          '--data-dir',
          action.dataDir,
          '--harness-dir',
          layout.pluginsDir,
          '--json',
          ...(action.restoreAll ? ['--restore-all'] : []),
        ]
      : [
          layout.pluginsCli,
          'install',
          action.target,
          '--data-dir',
          action.dataDir,
          '--harness-dir',
          layout.pluginsDir,
          '--json',
        ];

  const run = spawnSync(process.execPath, args, { encoding: 'utf8', shell: false });
  if (run.error) throw run.error;
  if (run.status !== 0) {
    throw new Error((run.stderr || run.stdout || `Plugin CLI ${action.command} failed`).trim());
  }
  try {
    return JSON.parse(run.stdout);
  } catch {
    return { raw: run.stdout.trim() };
  }
}

function formatDataDirEnvHint(dataDir, platform) {
  if (!dataDir) return null;
  if (platform === 'win32') {
    return `PowerShell: $env:PKGSTEWARD_DATA_DIR="${dataDir}" | CMD: set "PKGSTEWARD_DATA_DIR=${dataDir}"`;
  }
  return `export PKGSTEWARD_DATA_DIR="${dataDir}"`;
}

/**
 * Runs the interactive or non-interactive PkgSteward first-run setup wizard.
 */
export async function runSetupWizard({
  argv = process.argv.slice(2),
  stdin = process.stdin,
  stdout = process.stdout,
  stderr = process.stderr,
  env = process.env,
  platform = process.platform,
  homeDir = homedir(),
  pkgRoot = env.PKGSTEWARD_PKG_ROOT || defaultRootDir,
  detectTools = defaultDetectTools,
  runPluginAction,
} = {}) {
  const rawCli = String(env.PKGSTEWARD_CLI_NAME ?? '').trim().toLowerCase();
  const cliName =
    rawCli === PKGSTEWARD_DEFAULTS.runtime.cliAlias || rawCli === PKGSTEWARD_DEFAULTS.runtime.packageName
      ? rawCli
      : null;
  const usageCmd = cliName ?? PKGSTEWARD_DEFAULTS.runtime.packageName;
  const startCmd = cliName ?? `npx ${PKGSTEWARD_DEFAULTS.runtime.packageName}`;

  const parsed = parseSetupArgs(argv);
  if (!parsed.ok) {
    stderr.write(`[${usageCmd}] ${parsed.message}\n`);
    return { ok: false, exitCode: 1, error: parsed.message };
  }
  if (parsed.help) {
    stdout.write(
      [
        `Usage: ${usageCmd} setup [options]`,
        '',
        'Options:',
        '  -y, --yes           Accept defaults non-interactively without prompting',
        '  --dry-run           Preview planned setup without writing files or plugins',
        '  --data-dir <dir>    Target PKGSTEWARD_DATA_DIR path for setup',
        '  --restore-all       Reinstall removed default plugins during setup',
        '  --plain             Force plain text output without ANSI styling',
        '  --json              Emit machine-readable setup summary JSON (implies non-interactive)',
        '  -h, --help          Show setup help and exit',
        '',
      ].join('\n'),
    );
    return { ok: true, exitCode: 0 };
  }

  const resolvedPkgRoot = path.resolve(pkgRoot);
  const layout = resolveSetupLayout(resolvedPkgRoot);
  const version = readRootVersion(resolvedPkgRoot);
  const capsEnv = parsed.plain ? { ...env, PKGSTEWARD_CONSOLE_UI: 'plain' } : env;
  const caps = detectTerminalCapabilities({ stream: stdout, env: capsEnv, platform });
  const isCI = env.CI === 'true' || env.CI === '1';
  const autoConfirm = Boolean(parsed.yes || parsed.json || isCI);
  if (!stdin?.isTTY && !autoConfirm && !parsed.dryRun) {
    const msg =
      'Non-interactive terminal detected without --yes or --dry-run. Re-run with "--yes" to accept defaults or "--dry-run" to preview.';
    stderr.write(`[pkgsteward] ${msg}\n`);
    return { ok: false, exitCode: 1, error: msg };
  }
  const nonInteractive = Boolean(autoConfirm || (!stdin?.isTTY && parsed.dryRun));

  const initialData = resolveSetupDefaultDataDir({
    explicitDataDir: parsed.dataDir,
    env,
    platform,
    homeDir,
    pkgRoot: resolvedPkgRoot,
  });

  if (parsed.dataDir) {
    const checkCustom = validateCustomDataDirForSetup(initialData.dataDir, {
      platform,
      homeDir,
      env,
      pkgRoot: resolvedPkgRoot,
    });
    if (!checkCustom.ok) {
      stderr.write(`[pkgsteward] ${checkCustom.message}\n`);
      return { ok: false, exitCode: 1, error: checkCustom.message };
    }
  }

  const catalog = readCatalogPackages(layout);
  let targetDataDir = initialData.dataDir;
  let targetTier = initialData.tier;
  const existing = readExistingSettings(targetDataDir);

  let locale = existing.data.behavior?.locale === 'en' ? 'en' : 'vi';
  let scanRootPaths =
    typeof existing.data.runtime?.scanRootPaths === 'string' && existing.data.runtime.scanRootPaths.trim()
      ? existing.data.runtime.scanRootPaths.trim()
      : '*';
  let checkForUpdates =
    typeof existing.data.behavior?.checkForUpdates === 'boolean'
      ? existing.data.behavior.checkForUpdates
      : PKGSTEWARD_DEFAULTS.updateCheck.defaultEnabled === true;
  let customDataDirChosen = Boolean(parsed.dataDir);
  let writeApiEnv = false;

  const existingRemoved = new Set(
    Array.isArray(existing.data.plugins?.removedPreinstalled) ? existing.data.plugins.removedPreinstalled : [],
  );
  const selectedPlugins = new Set(
    catalog
      .filter((p) => (parsed.restoreAll ? p.defaultPreinstalled : p.defaultPreinstalled && !existingRemoved.has(p.id)))
      .map((p) => p.id),
  );

  const tools = nonInteractive ? [] : detectTools();

  if (!nonInteractive) {
    if (caps.mode === 'branded') {
      stdout.write('\n');
      stdout.write(
        `${renderHeroBanner({
          modeBadge: 'SETUP',
          subtitle: 'First-Run Workspace Configuration',
          version,
          meta: `${formatPlatformName(platform)} · Node ${process.version}`,
          caps,
        })}\n\n${renderDivider(caps)}\n\n${renderRailStart('Interactive setup wizard', caps)}\n`,
      );
      stdout.write(`${renderRailStep('info', `Platform: ${formatPlatformName(platform)} | Node ${process.version} | PMs: ${tools.join(', ') || 'none'}`, '', caps)}\n`);
      stdout.write(`${renderRailStep('info', `Default data folder (${targetTier}): ${targetDataDir}`, '', caps)}\n\n`);
    } else {
      stdout.write(`PkgSteward Setup v${version}\n`);
      stdout.write(`  Platform: ${formatPlatformName(platform)} | Node ${process.version} | Package managers: ${tools.join(', ') || 'none'}\n`);
      stdout.write(`  Default data directory (${targetTier}): ${targetDataDir}\n\n`);
    }

    const prompter = createLinePrompter(stdin, stdout);
    try {
      // 1. UI Language
      for (;;) {
        const ans = (await prompter.ask(`Interface language [vi/en] (default: ${locale}): `)).trim().toLowerCase();
        if (ans === '') break;
        if (ans === 'vi' || ans === 'en') {
          locale = ans;
          break;
        }
        stdout.write('Please enter "vi" or "en" (or press Enter for default).\n');
      }

      // 2. SCAN_ROOT_PATHS
      for (;;) {
        const ans = (await prompter.ask(
          `Workspace scan roots (* = all fixed drives, or comma-separated absolute paths) (default: ${scanRootPaths}): `,
        )).trim();
        if (ans === '') break;
        const checked = validateScanRootsForSetup(ans, {
          platform,
          homeDir,
          env,
          dataDir: targetDataDir,
          pkgRoot: resolvedPkgRoot,
        });
        if (checked.ok) {
          scanRootPaths = checked.value;
          break;
        }
        stdout.write(`${checked.message} Try again.\n`);
      }

      // 3. Optional custom PKGSTEWARD_DATA_DIR (never saved inside settings.json)
      let wantCustomDataDir = false;
      for (;;) {
        const ans = parseYesNoAnswer(
          await prompter.ask(`Customize PKGSTEWARD_DATA_DIR storage path instead of "${targetDataDir}"? [y/N]: `),
          false,
        );
        if (ans !== null) {
          wantCustomDataDir = ans;
          break;
        }
        stdout.write('Please answer y or n (Enter for No).\n');
      }
      if (wantCustomDataDir) {
        for (;;) {
          const customRaw = (await prompter.ask('Enter absolute path for PKGSTEWARD_DATA_DIR: ')).trim();
          const checked = validateCustomDataDirForSetup(customRaw, {
            platform,
            homeDir,
            env,
            pkgRoot: resolvedPkgRoot,
          });
          if (checked.ok) {
            targetDataDir = checked.value;
            targetTier = 'explicit';
            customDataDirChosen = true;
            break;
          }
          stdout.write(`${checked.message} Try again.\n`);
        }

        if (layout.hasGitCheckout) {
          for (;;) {
            const ans = parseYesNoAnswer(
              await prompter.ask('Write PKGSTEWARD_DATA_DIR to apps/api/.env for local development? [Y/n]: '),
              true,
            );
            if (ans !== null) {
              writeApiEnv = ans;
              break;
            }
            stdout.write('Please answer y or n (Enter for Yes).\n');
          }
        }
      }

      // 4. Default bundled plugins
      for (const pkg of catalog) {
        const defYes = pkg.defaultPreinstalled;
        const badge = defYes ? '[Y/n]' : '[y/N]';
        for (;;) {
          const ans = parseYesNoAnswer(
            await prompter.ask(`Install bundled plugin "${pkg.id}" (${pkg.name})? ${badge}: `),
            defYes,
          );
          if (ans !== null) {
            if (ans) selectedPlugins.add(pkg.id);
            else selectedPlugins.delete(pkg.id);
            break;
          }
          stdout.write(`Please answer y or n (Enter for ${defYes ? 'Yes' : 'No'}).\n`);
        }
      }

      // 5. Startup update check (configurable default in pkgsteward.defaults.json, 24h cache)
      const updateBadge = checkForUpdates ? '[Y/n]' : '[y/N]';
      for (;;) {
        const ans = parseYesNoAnswer(
          await prompter.ask(
            `Enable startup update check? (Checks npm registry / GitHub Releases, 24h cache) ${updateBadge}: `,
          ),
          checkForUpdates,
        );
        if (ans !== null) {
          checkForUpdates = ans;
          break;
        }
        stdout.write(`Please answer y or n (Enter for ${checkForUpdates ? 'Yes' : 'No'}).\n`);
      }

      // 6. Summary & confirmation
      stdout.write('\nSetup summary:\n');
      stdout.write(`  Data directory : ${targetDataDir}\n`);
      stdout.write(`  Locale         : ${locale}\n`);
      stdout.write(`  Scan roots     : ${scanRootPaths}\n`);
      stdout.write(`  Plugins        : ${[...selectedPlugins].join(', ') || 'none'}\n`);
      stdout.write(`  Update check   : ${checkForUpdates ? 'enabled (24h cache)' : 'disabled (opt-in)'}\n\n`);

      let confirmed = true;
      for (;;) {
        const ans = parseYesNoAnswer(await prompter.ask('Apply this configuration? [Y/n]: '), true);
        if (ans !== null) {
          confirmed = ans;
          break;
        }
        stdout.write('Please answer y or n (Enter for Yes).\n');
      }
      if (!confirmed) {
        stdout.write('[pkgsteward] Setup cancelled. No files were changed.\n');
        return { ok: true, exitCode: 0, cancelled: true };
      }
    } finally {
      prompter.close();
    }
  } else if (parsed.restoreAll) {
    for (const pkg of catalog) {
      if (pkg.defaultPreinstalled) selectedPlugins.add(pkg.id);
    }
  }

  // Re-read from resolved targetDataDir in case custom path already had settings.json
  const targetSettings =
    targetDataDir === initialData.dataDir
      ? existing
      : readExistingSettings(targetDataDir);
  const settingsPath = path.join(targetDataDir, SETTINGS_FILE_NAME);
  const baseData = targetSettings.data;

  const currentRemoved = Array.isArray(baseData.plugins?.removedPreinstalled)
    ? baseData.plugins.removedPreinstalled
    : [];
  const nextRemovedSet = new Set(currentRemoved);
  for (const pkg of catalog) {
    if (!pkg.defaultPreinstalled) continue;
    if (selectedPlugins.has(pkg.id)) nextRemovedSet.delete(pkg.id);
    else if (!nonInteractive) nextRemovedSet.add(pkg.id);
    else if (parsed.restoreAll) nextRemovedSet.delete(pkg.id);
  }

  const nextSettings = {
    ...baseData,
    schemaVersion: SETTINGS_SCHEMA_VERSION,
    runtime: {
      ...(baseData.runtime && typeof baseData.runtime === 'object' ? baseData.runtime : {}),
      scanRootPaths,
    },
    behavior: {
      ...(baseData.behavior && typeof baseData.behavior === 'object' ? baseData.behavior : {}),
      locale,
      checkForUpdates,
    },
    plugins: {
      ...(baseData.plugins && typeof baseData.plugins === 'object' ? baseData.plugins : {}),
      ...(nextRemovedSet.size > 0 || baseData.plugins?.removedPreinstalled
        ? { removedPreinstalled: [...nextRemovedSet] }
        : {}),
    },
  };

  let pluginsResult = null;
  if (!parsed.dryRun) {
    writeSettingsAtomic(settingsPath, nextSettings);
    if (writeApiEnv && layout.hasGitCheckout) {
      upsertEnvVarInFile(path.join(resolvedPkgRoot, 'apps', 'api', '.env'), 'PKGSTEWARD_DATA_DIR', targetDataDir);
    }
    const execPlugin = runPluginAction ?? ((act) => invokePluginsCli(layout, act));
    pluginsResult = execPlugin({
      command: 'setup',
      dataDir: targetDataDir,
      restoreAll: parsed.restoreAll,
    });
    for (const pkg of catalog) {
      if (!pkg.defaultPreinstalled && selectedPlugins.has(pkg.id)) {
        execPlugin({
          command: 'install',
          target: `catalog:${pkg.id}`,
          dataDir: targetDataDir,
        });
      }
    }
  }

  const dataDirEnvHint = customDataDirChosen ? formatDataDirEnvHint(targetDataDir, platform) : null;
  const payload = {
    ok: true,
    exitCode: 0,
    version,
    dataDir: targetDataDir,
    tier: targetTier,
    nonInteractive,
    dryRun: parsed.dryRun,
    settingsPath,
    locale,
    scanRootPaths,
    checkForUpdates,
    selectedPlugins: [...selectedPlugins],
    plugins: pluginsResult,
    dataDirEnvHint,
  };

  if (parsed.json) {
    stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
    return payload;
  }

  if (caps.mode === 'branded') {
    const startHint = customDataDirChosen && !writeApiEnv && dataDirEnvHint
      ? dataDirEnvHint
      : formatCommandHint(startCmd, `Start PkgSteward on ${PKGSTEWARD_DEFAULTS.server.loopbackHost}`, 20, caps);
    stdout.write('\n');
    stdout.write(
      `${renderCard({
        title: parsed.dryRun ? 'PkgSteward Setup Preview (Dry Run)' : 'PkgSteward Setup Complete',
        rightText: `v${version}`,
        tone: 'success',
        prefixFirst: '  ',
        prefixRest: '  ',
        rows: [
          `${formatCardTag('DATA', 'docs', caps)} ${targetDataDir}`,
          `${formatCardTag('SCAN', 'api', caps)} ${scanRootPaths} · locale=${locale} · updates=${checkForUpdates ? 'on' : 'off'}`,
          `${formatCardTag('PLUG', 'web', caps)} ${[...selectedPlugins].join(', ') || 'none'}`,
          startHint,
        ],
        caps,
      })}\n\n`,
    );
  } else {
    stdout.write(`[${usageCmd}] ${parsed.dryRun ? 'Dry run — no files written.' : `Configuration saved: ${settingsPath}`}\n`);
    stdout.write(`[${usageCmd}] Data directory: ${targetDataDir}\n`);
    if (dataDirEnvHint && !writeApiEnv) {
      stdout.write(`[${usageCmd}] To use this custom folder on launch, set ${dataDirEnvHint}\n`);
    }
    stdout.write(`[${usageCmd}] Run "${startCmd}" to start.\n`);
  }

  return payload;
}

function normalizeEntryPath(filePath) {
  try {
    return realpathSync(filePath);
  } catch {
    return path.resolve(filePath);
  }
}

const isMainModule =
  process.argv[1] !== undefined &&
  (process.platform === 'win32'
    ? normalizeEntryPath(process.argv[1]).toLowerCase() === normalizeEntryPath(fileURLToPath(import.meta.url)).toLowerCase()
    : normalizeEntryPath(process.argv[1]) === normalizeEntryPath(fileURLToPath(import.meta.url)));

if (isMainModule) {
  runSetupWizard()
    .then((res) => {
      if (!res?.ok) process.exit(res?.exitCode ?? 1);
    })
    .catch((err) => {
      console.error(`[pkgsteward] ${err instanceof Error ? err.message : String(err)}`);
      process.exit(1);
    });
}
