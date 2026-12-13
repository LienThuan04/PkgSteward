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
import { assertNoForbiddenKeysDeep } from './manifest-validator.mjs';

export const CO_LOCATED_DATA_DIR_NAME = 'PkgStewardLog';
export const APP_DATA_DIR_NAME = 'PkgSteward';
export const PORTABLE_FLAG_FILE_NAME = 'portable.flag';
export const SETTINGS_FILE_NAME = 'settings.json';
export const AUDIT_LOG_FILE_NAME = 'dangerous-operations.jsonl';

function nonBlank(value) {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

export function findHarnessDir(startDir) {
  const pkgRoot = resolve(startDir, '..');
  if (existsSync(join(pkgRoot, 'catalog.json'))) {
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
    return { settingsPath, exists: false, overrides: { schemaVersion: 1 } };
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
  assertNoForbiddenKeysDeep(parsed, 'settings.json');
  return { settingsPath, exists: true, overrides: { schemaVersion: 1, ...parsed } };
}

export function writeSettingsOverridesAtomic(dataDir, nextOverrides) {
  mkdirSync(dataDir, { recursive: true });
  const settingsPath = join(dataDir, SETTINGS_FILE_NAME);
  const tempPath = join(dataDir, `.settings.tmp-${randomUUID()}.json`);
  const payload = { ...nextOverrides, schemaVersion: 1 };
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
      : nonBlank(env.PKGSTEWARD_PLUGINS_HARNESS_DIR) ?? null;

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
    pluginsDir: customDir ? resolve(customDir) : join(dataDir, 'plugins'),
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
