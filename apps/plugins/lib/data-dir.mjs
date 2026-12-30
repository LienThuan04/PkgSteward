import { randomUUID } from 'node:crypto';
import {
  appendFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const FORBIDDEN_SETTING_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function assertNoForbiddenKeysDeep(value, scope = 'manifest', depth = 0) {
  if (depth > 12 || value === null || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      assertNoForbiddenKeysDeep(value[i], `${scope}[${i}]`, depth + 1);
    }
    return;
  }
  for (const key of Object.getOwnPropertyNames(value)) {
    if (FORBIDDEN_SETTING_KEYS.has(key)) {
      throw new Error(`Forbidden key "${key}" in ${scope}`);
    }
    assertNoForbiddenKeysDeep(value[key], `${scope}.${key}`, depth + 1);
  }
}

function loadSharedDefaults() {
  const candidates = [
    fileURLToPath(new URL('../../api/src/config/pkgsteward.defaults.json', import.meta.url)),
    fileURLToPath(new URL('../../api/dist/config/pkgsteward.defaults.json', import.meta.url)),
  ];
  for (const filePath of candidates) {
    let st;
    try {
      st = lstatSync(filePath);
    } catch (err) {
      if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) continue;
      throw err;
    }
    if (st.isSymbolicLink() || !st.isFile()) {
      throw new Error(`Refusing symlinked or non-regular config file at "${filePath}"`);
    }
    return JSON.parse(readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
  }
  throw new Error('Could not locate pkgsteward.defaults.json from plugins runtime.');
}

const SHARED_DEFAULTS = loadSharedDefaults();
const SHARED_SERVER = SHARED_DEFAULTS.server;
const SHARED_PATHS = SHARED_DEFAULTS.paths;
const SHARED_HARNESS = SHARED_DEFAULTS.pluginsHarness;
const SHARED_LIMITS = SHARED_DEFAULTS.settingsLimits;

export const CO_LOCATED_DATA_DIR_NAME = SHARED_PATHS.coLocatedDataDirName;
export const APP_DATA_DIR_NAME = SHARED_PATHS.appDataDirName;
export const PORTABLE_FLAG_FILE_NAME = SHARED_PATHS.portableFlagFileName;
export const SETTINGS_FILE_NAME = SHARED_PATHS.settingsFileName;
export const AUDIT_LOG_FILE_NAME = SHARED_PATHS.auditLogFileName;
export const PLUGINS_DIR_NAME = SHARED_PATHS.pluginsDirName;
export const CATALOG_FILE_NAME = SHARED_HARNESS.catalogFileName;
export const SCHEMA_RELATIVE_PATH = SHARED_HARNESS.schemaRelativePath;
export const PLUGINS_HARNESS_ENV_KEY = SHARED_HARNESS.envKey;
export const INSTALL_MARKER_FILE_NAME = SHARED_HARNESS.installMarkerFileName;
export const SETTINGS_SCHEMA_VERSION = SHARED_LIMITS.schemaVersion;
export const PLUGIN_HARNESS_LIMITS = Object.freeze({
  pluginApiVersion: SHARED_HARNESS.pluginApiVersion,
  maxManifestBytes: SHARED_HARNESS.maxManifestBytes,
  maxSchemaFields: SHARED_HARNESS.maxSchemaFields,
  maxArchiveCompressedBytes: SHARED_HARNESS.maxArchiveCompressedBytes,
  maxArchiveExtractedBytes: SHARED_HARNESS.maxArchiveExtractedBytes,
  maxArchiveEntries: SHARED_HARNESS.maxArchiveEntries,
});
export const LOOPBACK_HOSTNAMES = SHARED_SERVER.loopbackHostnames;
export const DEFAULT_API_BASE_URL = `http://${SHARED_SERVER.loopbackHost}:${SHARED_SERVER.apiPort}/${SHARED_SERVER.apiPrefix}/v${SHARED_SERVER.apiVersion}`;

function nonBlank(value) {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

export function findHarnessDir(startDir) {
  const pkgRoot = resolve(startDir, '..');
  if (existsSync(join(pkgRoot, CATALOG_FILE_NAME))) {
    return pkgRoot;
  }
  return null;
}

export function findRepoRoot(harnessDir) {
  const appsDir = dirname(harnessDir);
  if (appsDir.toLowerCase().endsWith('apps')) {
    const repo = dirname(appsDir);
    if (existsSync(join(repo, '.git')) || existsSync(join(repo, 'package.json'))) {
      return repo;
    }
  }
  return dirname(harnessDir);
}

export function resolveRuntimeDataDir({ explicitDataDir, env = process.env, harnessDir, platform = process.platform, homeDir = homedir() }) {
  const repoRoot = harnessDir ? findRepoRoot(harnessDir) : process.cwd();
  const hasGitCheckout = existsSync(join(repoRoot, '.git'));
  const rawPortableDir = nonBlank(env.PORTABLE_EXECUTABLE_DIR);
  const hasPortableFlag = existsSync(join(repoRoot, PORTABLE_FLAG_FILE_NAME));
  const coLocatedBase = rawPortableDir
    ? resolve(rawPortableDir)
    : hasGitCheckout || hasPortableFlag
      ? repoRoot
      : null;

  const override = nonBlank(explicitDataDir) ?? nonBlank(env.PKGSTEWARD_DATA_DIR);
  if (override) {
    if (isAbsolute(override)) {
      return { dataDir: resolve(override), tier: 'explicit', repoRoot };
    }
    if (!coLocatedBase) {
      throw new Error(
        `PKGSTEWARD_DATA_DIR "${override}" is relative, but no project checkout or portable directory was found.`,
      );
    }
    return { dataDir: resolve(coLocatedBase, override), tier: 'explicit', repoRoot };
  }

  if (coLocatedBase) {
    return {
      dataDir: join(coLocatedBase, CO_LOCATED_DATA_DIR_NAME),
      tier: 'co-located',
      repoRoot,
    };
  }

  if (platform === 'win32') {
    const base = nonBlank(env.LOCALAPPDATA) ?? nonBlank(env.APPDATA) ?? join(homeDir, 'AppData', 'Local');
    return { dataDir: join(base, APP_DATA_DIR_NAME), tier: 'os-user', repoRoot };
  }
  if (platform === 'darwin') {
    return { dataDir: join(homeDir, 'Library', 'Application Support', APP_DATA_DIR_NAME), tier: 'os-user', repoRoot };
  }
  const xdg = nonBlank(env.XDG_DATA_HOME);
  const linuxBase = xdg && xdg.startsWith('/') ? xdg : join(homeDir, '.local', 'share');
  return { dataDir: join(linuxBase, APP_DATA_DIR_NAME), tier: 'os-user', repoRoot };
}

export function readSettingsOverrides(dataDir) {
  const settingsPath = join(dataDir, SETTINGS_FILE_NAME);
  if (!existsSync(settingsPath)) {
    return { settingsPath, exists: false, overrides: { schemaVersion: SETTINGS_SCHEMA_VERSION } };
  }
  const st = lstatSync(settingsPath);
  if (st.isSymbolicLink() || !st.isFile()) {
    throw new Error(`settings.json must be a regular non-symlink file: "${settingsPath}"`);
  }
  const raw = readFileSync(settingsPath, 'utf8').replace(/^\uFEFF/, '');
  const parsed = JSON.parse(raw);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`Invalid settings.json format at "${settingsPath}"`);
  }
  assertNoForbiddenKeysDeep(parsed, SETTINGS_FILE_NAME);
  return {
    settingsPath,
    exists: true,
    overrides: { schemaVersion: SETTINGS_SCHEMA_VERSION, ...parsed },
  };
}

export function writeSettingsOverridesAtomic(dataDir, nextOverrides) {
  mkdirSync(dataDir, { recursive: true });
  const settingsPath = join(dataDir, SETTINGS_FILE_NAME);
  const tempPath = join(dataDir, `.settings.tmp-${randomUUID()}.json`);
  const payload = { ...nextOverrides, schemaVersion: SETTINGS_SCHEMA_VERSION };
  writeFileSync(tempPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  renameSync(tempPath, settingsPath);
  return settingsPath;
}

export function resolveEffectivePluginsConfig(dataDir, env = process.env) {
  const { overrides } = readSettingsOverrides(dataDir);
  const rawPlugins = overrides.plugins && typeof overrides.plugins === 'object' ? overrides.plugins : {};
  const customDir = typeof rawPlugins.directory === 'string' && rawPlugins.directory.trim() ? rawPlugins.directory.trim() : null;
  const harnessOverride =
    typeof rawPlugins.harnessDirectory === 'string' && rawPlugins.harnessDirectory.trim()
      ? rawPlugins.harnessDirectory.trim()
      : nonBlank(env[PLUGINS_HARNESS_ENV_KEY]) ?? null;

  return {
    overrides,
    pluginsSettings: {
      enabled: rawPlugins.enabled ?? true,
      directory: customDir,
      harnessDirectory: harnessOverride,
      allowLocalPlugins: rawPlugins.allowLocalPlugins ?? true,
      trustedRegistries: Array.isArray(rawPlugins.trustedRegistries) ? rawPlugins.trustedRegistries : [],
      removedPreinstalled: Array.isArray(rawPlugins.removedPreinstalled) ? rawPlugins.removedPreinstalled : [],
      entries: rawPlugins.entries && typeof rawPlugins.entries === 'object' ? rawPlugins.entries : {},
    },
    pluginsDir: customDir ? resolve(customDir) : join(dataDir, PLUGINS_DIR_NAME),
  };
}

export function appendOfflinePluginAuditRecord(dataDir, record) {
  const logsDir = join(dataDir, 'logs');
  mkdirSync(logsDir, { recursive: true });
  const logPath = join(logsDir, AUDIT_LOG_FILE_NAME);
  const line = JSON.stringify({
    timestamp: new Date().toISOString(),
    ...record,
  });
  appendFileSync(logPath, `${line}\n`, 'utf8');
}
