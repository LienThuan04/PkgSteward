import { randomUUID } from 'node:crypto';
import {
  copyFileSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import * as http from 'node:http';
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path';
import {
  appendOfflinePluginAuditRecord,
  CATALOG_FILE_NAME,
  DEFAULT_API_BASE_URL,
  INSTALL_MARKER_FILE_NAME,
  LOOPBACK_HOSTNAMES,
  readSettingsOverrides,
  resolveEffectivePluginsConfig,
  SCHEMA_RELATIVE_PATH,
  SETTINGS_SCHEMA_VERSION,
  writeSettingsOverridesAtomic,
} from './data-dir.mjs';
import {
  assertNoForbiddenKeysDeep,
  compareSemver,
  MAX_PLUGIN_MANIFEST_BYTES,
  normalizeStandardPluginManifest,
  PLUGIN_ID_REGEX,
  PLUGIN_MANIFEST_FILENAMES,
  sanitizeRelativeAssetRef,
  slugifyPluginId,
} from './manifest-validator.mjs';
import {
  collectDirectoryFiles,
  extractTgzBuffer,
  MAX_PLUGIN_ARCHIVE_BYTES,
  MAX_PLUGIN_UNCOMPRESSED_BYTES,
  packDirectoryToTgzBuffer,
  sanitizeArchiveEntryPath,
} from './tar-pack.mjs';

export const INSTALL_MARKER_FILE = INSTALL_MARKER_FILE_NAME;

function isPublicProductionCli(env = process.env) {
  const cliName = String(env?.PKGSTEWARD_CLI_NAME ?? '').trim().toLowerCase();
  return (
    (cliName === 'pstw' || cliName === 'pkgsteward') &&
    env?.PKGSTEWARD_VERBOSE !== '1' &&
    env?.NODE_ENV !== 'development'
  );
}

function isInsideRealDir(childPath, parentPath) {
  const normParent = process.platform === 'win32' ? parentPath.toLowerCase() : parentPath;
  const normChild = process.platform === 'win32' ? childPath.toLowerCase() : childPath;
  const rel = relative(normParent, normChild);
  return rel !== '' && rel.split(/[\\/]/)[0] !== '..' && !isAbsolute(rel);
}

export const MAX_API_RESPONSE_BYTES = 5 * 1024 * 1024;

export function assertLoopbackApiUrl(rawApiUrl) {
  let parsed;
  try {
    parsed = new URL(rawApiUrl);
  } catch {
    throw new Error(`Invalid API URL "${rawApiUrl}"`);
  }
  if (parsed.username !== '' || parsed.password !== '') {
    throw new Error('CLI --api-url must not embed URL credentials.');
  }
  const host = parsed.hostname.toLowerCase();
  const isLoopback = LOOPBACK_HOSTNAMES.includes(host) || host === '::1';
  if (parsed.protocol !== 'http:' || !isLoopback) {
    throw new Error('CLI --api-url only accepts local http:// loopback endpoints (127.0.0.1, localhost, ::1).');
  }
  if (!parsed.port) {
    throw new Error('CLI --api-url must specify an explicit port.');
  }
  return parsed.toString().replace(/\/+$/, '');
}

export async function callLoopbackApi(apiBase, method, routePath, body) {
  const target = new URL(`${assertLoopbackApiUrl(apiBase)}${routePath}`);
  const payload = body === undefined ? null : Buffer.from(JSON.stringify(body), 'utf8');

  return new Promise((resolvePromise, rejectPromise) => {
    let settled = false;
    const rejectOnce = (err) => {
      if (settled) return;
      settled = true;
      rejectPromise(err);
    };
    const resolveOnce = (value) => {
      if (settled) return;
      settled = true;
      resolvePromise(value);
    };

    const req = http.request(
      {
        hostname: target.hostname.replace(/^\[|\]$/g, ''),
        port: Number(target.port),
        path: `${target.pathname}${target.search}`,
        method,
        timeout: 15_000,
        headers: {
          Host: target.host,
          Accept: 'application/json',
          ...(payload
            ? {
                'Content-Type': 'application/json',
                'Content-Length': String(payload.length),
              }
            : {}),
        },
      },
      (res) => {
        const chunks = [];
        let totalBytes = 0;
        res.on('data', (chunk) => {
          totalBytes += chunk.byteLength;
          if (totalBytes > MAX_API_RESPONSE_BYTES) {
            const err = new Error(
              `API response exceeded maximum response size of ${MAX_API_RESPONSE_BYTES} bytes.`,
            );
            req.destroy(err);
            rejectOnce(err);
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => {
          if (settled) return;
          const text = Buffer.concat(chunks).toString('utf8');
          let json;
          try {
            json = text ? JSON.parse(text) : {};
          } catch {
            json = { message: text };
          }
          if ((res.statusCode ?? 500) >= 400) {
            const msg = json?.message || `HTTP ${res.statusCode}`;
            rejectOnce(new Error(`API request failed (${res.statusCode}): ${msg}`));
            return;
          }
          resolveOnce(json?.data ?? json);
        });
      },
    );
    req.on('timeout', () => req.destroy(new Error('Timed out calling PkgSteward API')));
    req.on('error', (err) => rejectOnce(err));
    if (payload) req.write(payload);
    req.end();
  });
}

function readManifestFromDirectory(dirPath, fallbackName) {
  const dirReal = realpathSync(dirPath);
  for (const format of PLUGIN_MANIFEST_FILENAMES) {
    const candidate = join(dirReal, format);
    if (!existsSync(candidate)) continue;
    const st = lstatSync(candidate);
    if (st.isSymbolicLink() || !st.isFile()) {
      throw new Error(`Manifest must be a regular non-symlink file: "${candidate}"`);
    }
    if (st.size > MAX_PLUGIN_MANIFEST_BYTES) {
      throw new Error(`Manifest exceeds ${MAX_PLUGIN_MANIFEST_BYTES} bytes: "${candidate}"`);
    }
    const raw = readFileSync(candidate, 'utf8').replace(/^\uFEFF/, '');
    const parsed = JSON.parse(raw);
    const manifest = normalizeStandardPluginManifest(format, parsed, fallbackName);
    return { format, manifestPath: candidate, manifest };
  }
  return null;
}

export function loadHarnessCatalog(harnessDir) {
  if (!harnessDir) {
    throw new Error('Plugins harness directory was not found.');
  }
  const harnessStat = lstatSync(harnessDir);
  if (harnessStat.isSymbolicLink() || !harnessStat.isDirectory()) {
    throw new Error(`Harness path must be a non-symlink directory: "${harnessDir}"`);
  }
  const harnessReal = realpathSync(harnessDir);
  const catalogPath = join(harnessReal, CATALOG_FILE_NAME);
  const catalogStat = lstatSync(catalogPath);
  if (catalogStat.isSymbolicLink() || !catalogStat.isFile()) {
    throw new Error(`Missing ${CATALOG_FILE_NAME} inside harness directory "${harnessReal}"`);
  }

  const parsedCatalog = JSON.parse(readFileSync(catalogPath, 'utf8').replace(/^\uFEFF/, ''));
  assertNoForbiddenKeysDeep(parsedCatalog, CATALOG_FILE_NAME);
  if (!parsedCatalog || parsedCatalog.schemaVersion !== SETTINGS_SCHEMA_VERSION || !Array.isArray(parsedCatalog.packages)) {
    throw new Error(`Invalid plugin catalog structure (expected schemaVersion: ${SETTINGS_SCHEMA_VERSION} and packages[]).`);
  }

  const packages = [];
  const seenIds = new Set();
  for (const item of parsedCatalog.packages) {
    if (!item || typeof item.id !== 'string' || !PLUGIN_ID_REGEX.test(item.id)) {
      throw new Error(`Invalid package id in catalog.json: "${String(item?.id)}"`);
    }
    if (seenIds.has(item.id)) {
      throw new Error(`Duplicate package id "${item.id}" in catalog.json`);
    }
    seenIds.add(item.id);
    const relDir = sanitizeRelativeAssetRef(item.packageDir, 'packageDir');
    const pkgDir = resolve(harnessReal, ...relDir.split('/'));
    const pkgStat = lstatSync(pkgDir);
    if (pkgStat.isSymbolicLink() || !pkgStat.isDirectory()) {
      throw new Error(`Catalog package folder must be a real non-symlink directory: "${pkgDir}"`);
    }
    const pkgReal = realpathSync(pkgDir);
    if (!isInsideRealDir(pkgReal, harnessReal)) {
      throw new Error(`Catalog package "${item.id}" resolves outside harness directory.`);
    }

    const located = readManifestFromDirectory(pkgReal, item.id);
    if (!located) {
      throw new Error(`Catalog package "${item.id}" does not contain a valid plugin manifest.`);
    }
    if (located.manifest.id !== item.id) {
      throw new Error(`Catalog entry id "${item.id}" does not match manifest id "${located.manifest.id}".`);
    }
    const collected = collectDirectoryFiles(pkgReal);
    if (located.manifest.entry?.file) {
      const hasEntry = collected.files.some(
        (f) => f.relativePath.toLowerCase() === located.manifest.entry.file.toLowerCase(),
      );
      if (!hasEntry) {
        throw new Error(
          `Catalog package "${item.id}" declares missing entry file "${located.manifest.entry.file}".`,
        );
      }
    }

    packages.push({
      id: item.id,
      packageDir: relDir,
      absDir: pkgReal,
      defaultPreinstalled: Boolean(item.defaultPreinstalled),
      featured: Boolean(item.featured),
      format: located.format,
      manifest: located.manifest,
      files: collected.files,
      totalBytes: collected.totalBytes,
    });
  }

  return {
    schemaVersion: 1,
    harnessDir: harnessReal,
    packages,
  };
}

export function discoverInstalledPlugins({ pluginsDir, pluginsSettings }) {
  const discovered = [];
  const invalid = [];
  if (!existsSync(pluginsDir)) {
    return { discovered, invalid };
  }
  const rootStat = lstatSync(pluginsDir);
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
    invalid.push({
      directoryName: '.',
      manifestPath: pluginsDir,
      error: 'Plugins directory must be a real non-symlink directory',
    });
    return { discovered, invalid };
  }
  const rootReal = realpathSync(pluginsDir);
  const entries = readdirSync(rootReal, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
    .sort((a, b) => a.name.localeCompare(b.name, 'en'));

  for (const entry of entries) {
    const pluginDir = join(rootReal, entry.name);
    const st = lstatSync(pluginDir);
    if (st.isSymbolicLink() || !st.isDirectory()) continue;
    const subReal = realpathSync(pluginDir);
    if (!isInsideRealDir(subReal, rootReal)) {
      invalid.push({
        directoryName: entry.name,
        manifestPath: pluginDir,
        error: 'Plugin folder resolves outside plugins root',
      });
      continue;
    }

    try {
      const located = readManifestFromDirectory(subReal, entry.name);
      if (!located) continue;
      let marker = { preinstalled: false, sourceKind: 'local', sourceUrl: null, installedAt: null };
      const markerPath = join(subReal, INSTALL_MARKER_FILE);
      if (existsSync(markerPath)) {
        const mst = lstatSync(markerPath);
        if (!mst.isSymbolicLink() && mst.isFile()) {
          const parsedMarker = JSON.parse(readFileSync(markerPath, 'utf8').replace(/^\uFEFF/, ''));
          marker = {
            preinstalled: Boolean(parsedMarker.preinstalled),
            sourceKind: typeof parsedMarker.sourceKind === 'string' ? parsedMarker.sourceKind : 'local',
            sourceUrl: typeof parsedMarker.sourceUrl === 'string' ? parsedMarker.sourceUrl : null,
            installedAt: typeof parsedMarker.installedAt === 'string' ? parsedMarker.installedAt : null,
          };
        }
      }
      const saved = pluginsSettings.entries?.[located.manifest.id];
      const enabled = Boolean(
        pluginsSettings.enabled &&
          pluginsSettings.allowLocalPlugins &&
          (saved?.enabled ?? marker.preinstalled),
      );
      discovered.push({
        ...located.manifest,
        manifestPath: located.manifestPath,
        dirPath: subReal,
        enabled,
        preinstalled: marker.preinstalled,
        origin: {
          kind: marker.sourceKind,
          sourceUrl: marker.sourceUrl,
          installedAt: marker.installedAt,
        },
        savedConfig: saved?.config ?? {},
      });
    } catch (error) {
      invalid.push({
        directoryName: entry.name,
        manifestPath: join(subReal, 'manifest.json'),
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return { discovered, invalid };
}

function extractSchemaDefaults(manifest) {
  const defaults = {};
  for (const field of manifest.settingsSchema ?? []) {
    if (field.defaultValue !== undefined) {
      defaults[field.key] = field.defaultValue;
    }
  }
  return defaults;
}

function assessRisksForInstall(manifest, sourceKind, willOverwrite) {
  const reasons = [];
  if (sourceKind === 'url') {
    reasons.push({
      code: 'PLUGIN_INSTALL_REMOTE',
      level: 'high',
      message: 'Downloads remote archive.',
    });
  }
  if (sourceKind === 'local-dir') {
    reasons.push({
      code: 'PLUGIN_INSTALL_LOCAL_DIR',
      level: 'medium',
      message: 'Copies local folder package into runtime plugins directory.',
    });
  }
  if ((sourceKind === 'file' || sourceKind === 'url' || sourceKind === 'local-dir') && manifest.entry?.kind === 'web-sandbox') {
    reasons.push({
      code: 'PLUGIN_SANDBOX_SCRIPT',
      level: 'high',
      message: 'Contains HTML/JS sandbox wallpaper entry.',
    });
  }
  const permissions = manifest.permissions ?? [];
  if (
    manifest.entry?.kind === 'isolated-worker' ||
    permissions.includes('process-spawn') ||
    permissions.includes('network-registry')
  ) {
    reasons.push({
      code: 'PLUGIN_HOST_CAPABILITY',
      level: 'high',
      message: `Declares host capabilities (${permissions.join(', ') || 'isolated-worker'}).`,
    });
  }
  if (willOverwrite) {
    reasons.push({
      code: 'PLUGIN_OVERWRITE',
      level: 'medium',
      message: `Overwrites existing plugin "${manifest.id}".`,
    });
  }
  const level = reasons.some((r) => r.level === 'high')
    ? 'high'
    : reasons.some((r) => r.level === 'medium')
      ? 'medium'
      : 'low';
  return { level, reasons };
}

function writeFilesIntoPluginsDir({ pluginsDir, pluginId, files, marker, preserveAssetsDir }) {
  mkdirSync(pluginsDir, { recursive: true });
  const targetDir = join(pluginsDir, pluginId);
  const stagingDir = join(pluginsDir, `.staging-${randomUUID()}`);
  const backupDir = join(pluginsDir, `.backup-${randomUUID()}`);
  let hasBackup = false;

  try {
    mkdirSync(stagingDir, { recursive: true });
    for (const file of files) {
      const cleanRel = sanitizeArchiveEntryPath(file.relativePath);
      const dest = resolve(stagingDir, ...cleanRel.split('/'));
      if (!isInsideRealDir(dest, stagingDir)) {
        throw new Error(`Unsafe target path "${cleanRel}"`);
      }
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, file.content);
    }

    if (preserveAssetsDir && existsSync(join(targetDir, 'assets'))) {
      const assetsSrc = join(targetDir, 'assets');
      const st = lstatSync(assetsSrc);
      if (!st.isSymbolicLink() && st.isDirectory()) {
        cpSync(assetsSrc, join(stagingDir, 'assets'), { recursive: true });
      }
    }

    writeFileSync(
      join(stagingDir, INSTALL_MARKER_FILE),
      `${JSON.stringify(marker, null, 2)}\n`,
      'utf8',
    );

    if (existsSync(targetDir)) {
      const st = lstatSync(targetDir);
      if (st.isSymbolicLink() || !st.isDirectory()) {
        throw new Error(`Target plugin path is not a regular directory: "${targetDir}"`);
      }
      renameSync(targetDir, backupDir);
      hasBackup = true;
    }

    renameSync(stagingDir, targetDir);
    if (hasBackup) {
      rmSync(backupDir, { recursive: true, force: true });
    }
    return targetDir;
  } catch (error) {
    if (hasBackup && !existsSync(targetDir) && existsSync(backupDir)) {
      renameSync(backupDir, targetDir);
    }
    rmSync(stagingDir, { recursive: true, force: true });
    throw error;
  }
}

export async function setupPlugins({ harnessDir, dataDir, restoreAll = false, apiUrl = null }) {
  if (apiUrl) {
    if (restoreAll) {
      const snapshot = await callLoopbackApi(apiUrl, 'POST', '/settings/plugins/restore-defaults', {});
      return { mode: 'api', installed: [], upgraded: [], skippedRemoved: [], snapshot };
    }
    const catalog = await callLoopbackApi(apiUrl, 'GET', '/settings/plugins', undefined);
    return {
      mode: 'api',
      installed: [],
      upgraded: [],
      skippedRemoved: [],
      pluginsDir: catalog.pluginsDir,
      discovered: catalog.discovered,
    };
  }

  const catalog = loadHarnessCatalog(harnessDir);
  const { overrides, pluginsSettings, pluginsDir } = resolveEffectivePluginsConfig(dataDir);
  mkdirSync(pluginsDir, { recursive: true });

  const removedSet = new Set(restoreAll ? [] : pluginsSettings.removedPreinstalled);
  const installed = [];
  const upgraded = [];
  const skippedRemoved = [];

  const nextEntries = { ...(overrides.plugins?.entries ?? {}) };

  for (const pkg of catalog.packages) {
    if (!pkg.defaultPreinstalled) continue;
    if (removedSet.has(pkg.id)) {
      skippedRemoved.push(pkg.id);
      continue;
    }

    const targetDir = join(pluginsDir, pkg.id);
    const existingManifest = existsSync(targetDir)
      ? readManifestFromDirectory(targetDir, pkg.id)
      : null;

    let shouldInstall = !existingManifest;
    let isUpgrade = false;
    if (existingManifest) {
      const markerPath = join(targetDir, INSTALL_MARKER_FILE);
      let isStockPreinstalled = false;
      if (existsSync(markerPath)) {
        try {
          const parsedMarker = JSON.parse(readFileSync(markerPath, 'utf8').replace(/^\uFEFF/, ''));
          isStockPreinstalled = parsedMarker.preinstalled === true;
        } catch {
          isStockPreinstalled = false;
        }
      }
      if (isStockPreinstalled && compareSemver(existingManifest.manifest.version, pkg.manifest.version) < 0) {
        shouldInstall = true;
        isUpgrade = true;
      }
    }

    if (shouldInstall) {
      writeFilesIntoPluginsDir({
        pluginsDir,
        pluginId: pkg.id,
        files: pkg.files,
        preserveAssetsDir: isUpgrade,
        marker: {
          preinstalled: true,
          sourceKind: 'preinstalled',
          sourceUrl: null,
          installedAt: new Date().toISOString(),
        },
      });
      if (isUpgrade) upgraded.push(pkg.id);
      else installed.push(pkg.id);
    }

    const prevEntry = nextEntries[pkg.id];
    const defaults = extractSchemaDefaults(pkg.manifest);
    nextEntries[pkg.id] = {
      enabled: prevEntry?.enabled ?? true,
      version: pkg.manifest.version,
      source: 'builtin',
      config: { ...defaults, ...(prevEntry?.config ?? {}) },
    };
  }

  if (restoreAll || installed.length > 0 || upgraded.length > 0) {
    const nextRemoved = restoreAll
      ? (overrides.plugins?.removedPreinstalled ?? []).filter(
          (id) => !catalog.packages.some((pkg) => pkg.defaultPreinstalled && pkg.id === id),
        )
      : overrides.plugins?.removedPreinstalled ?? [];

    writeSettingsOverridesAtomic(dataDir, {
      ...overrides,
      plugins: {
        ...(overrides.plugins ?? {}),
        removedPreinstalled: nextRemoved,
        entries: nextEntries,
      },
    });
  }

  return {
    mode: 'offline',
    dataDir,
    pluginsDir,
    harnessDir: catalog.harnessDir,
    installed,
    upgraded,
    skippedRemoved,
    catalogCount: catalog.packages.length,
  };
}

export async function listPlugins({ harnessDir, dataDir, apiUrl = null }) {
  if (apiUrl) {
    const catalog = await callLoopbackApi(apiUrl, 'GET', '/settings/plugins', undefined);
    return { mode: 'api', ...catalog };
  }
  const catalog = loadHarnessCatalog(harnessDir);
  const { pluginsSettings, pluginsDir } = resolveEffectivePluginsConfig(dataDir);
  const { discovered, invalid } = discoverInstalledPlugins({ pluginsDir, pluginsSettings });
  return {
    mode: 'offline',
    dataDir,
    pluginsDir,
    harnessDir: catalog.harnessDir,
    catalogPackages: catalog.packages.map((p) => ({
      id: p.id,
      name: p.manifest.name,
      version: p.manifest.version,
      category: p.manifest.category ?? 'utility',
      ecosystems: p.manifest.ecosystems ?? ['multi'],
      capabilities: p.manifest.capabilities,
      defaultPreinstalled: p.defaultPreinstalled,
      installed: discovered.some((d) => d.id === p.id),
    })),
    discovered,
    invalid,
  };
}

function readPackageFilesFromArchiveOrFile(filePath) {
  const st = lstatSync(filePath);
  if (st.isSymbolicLink() || !st.isFile()) {
    throw new Error(`Plugin source file must be a regular non-symlink file: "${filePath}"`);
  }
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.tgz') || lower.endsWith('.tar.gz')) {
    if (st.size > MAX_PLUGIN_ARCHIVE_BYTES) {
      throw new Error(`Archive file exceeds ${MAX_PLUGIN_ARCHIVE_BYTES} bytes limit`);
    }
    const content = readFileSync(filePath);
    return { files: extractTgzBuffer(content), fallbackId: basename(filePath, extname(filePath)) };
  }
  if (lower.endsWith('.json')) {
    if (st.size > MAX_PLUGIN_MANIFEST_BYTES) {
      throw new Error(`Manifest file exceeds ${MAX_PLUGIN_MANIFEST_BYTES} bytes limit`);
    }
    const content = readFileSync(filePath);
    const name = basename(filePath);
    const fmt = PLUGIN_MANIFEST_FILENAMES.includes(name.toLowerCase()) ? name.toLowerCase() : 'manifest.json';
    return { files: [{ relativePath: fmt, content }], fallbackId: 'custom-plugin' };
  }
  if (lower.endsWith('.html') || lower.endsWith('.htm')) {
    if (st.size > MAX_PLUGIN_UNCOMPRESSED_BYTES) {
      throw new Error(`HTML wallpaper file exceeds ${MAX_PLUGIN_UNCOMPRESSED_BYTES} bytes limit`);
    }
    const content = readFileSync(filePath);
    const title = basename(filePath, extname(filePath)) || 'Web Wallpaper';
    return {
      files: [
        {
          relativePath: 'project.json',
          content: Buffer.from(JSON.stringify({ title, type: 'web', file: 'index.html' }, null, 2)),
        },
        { relativePath: 'index.html', content },
      ],
      fallbackId: slugifyPluginId(title),
    };
  }
  throw new Error(`Unsupported offline file format "${filePath}". Use .tgz, .json, .html, local directory, or catalog ID.`);
}

export async function installPlugin({
  target,
  harnessDir,
  dataDir,
  ackHighRisk = [],
  dryRun = false,
  apiUrl = null,
}) {
  if (!target || !String(target).trim()) {
    throw new Error('Install target is required.');
  }
  const trimmed = String(target).trim();
  const isRemote =
    /^https?:\/\//i.test(trimmed) || /^npm:/i.test(trimmed);

  if (apiUrl) {
    const previewBody = trimmed.startsWith('catalog:')
      ? { catalogId: trimmed.slice('catalog:'.length).trim() }
      : isRemote
        ? { url: trimmed }
        : existsSync(trimmed) && lstatSync(trimmed).isDirectory()
          ? { localPath: resolve(trimmed) }
          : existsSync(trimmed)
            ? { fileName: basename(trimmed), contentBase64: readFileSync(trimmed).toString('base64') }
            : { catalogId: trimmed };

    const preview = await callLoopbackApi(apiUrl, 'POST', '/settings/plugins/install/preview', previewBody);
    if (dryRun) {
      return { mode: 'api', dryRun: true, preview };
    }
    const snapshot = await callLoopbackApi(apiUrl, 'POST', '/settings/plugins/install', {
      previewId: preview.previewId,
      confirm: true,
      acknowledgedRisks: ackHighRisk,
    });
    return { mode: 'api', dryRun: false, preview, pluginId: preview.pluginId, snapshot };
  }

  if (isRemote) {
    if (isPublicProductionCli()) {
      throw new Error(
        `Remote URL / npm installs ("${trimmed}") are available in the PkgSteward Web UI under Settings -> Plugins so URL safety checks apply.`,
      );
    }
    throw new Error(
      `Remote URL / npm installs ("${trimmed}") require running the PkgSteward API server (--api-url ${DEFAULT_API_BASE_URL}) so SSRF and DNS pinning guards apply.`,
    );
  }

  const catalog = loadHarnessCatalog(harnessDir);
  const { overrides, pluginsSettings, pluginsDir } = resolveEffectivePluginsConfig(dataDir);
  const existing = discoverInstalledPlugins({ pluginsDir, pluginsSettings });

  let sourceKind;
  let sourceLabel = trimmed;
  let files;
  let preinstalledFlag = false;
  let fallbackId;

  const catalogIdCandidate = trimmed.startsWith('catalog:') ? trimmed.slice('catalog:'.length).trim() : trimmed;
  const catalogMatch = catalog.packages.find((p) => p.id === catalogIdCandidate);

  if (catalogMatch) {
    sourceKind = 'catalog';
    sourceLabel = catalogMatch.id;
    files = catalogMatch.files;
    preinstalledFlag = catalogMatch.defaultPreinstalled;
    fallbackId = catalogMatch.id;
  } else if (existsSync(trimmed) && lstatSync(trimmed).isDirectory()) {
    sourceKind = 'local-dir';
    const collected = collectDirectoryFiles(trimmed);
    files = collected.files;
    fallbackId = slugifyPluginId(basename(resolve(trimmed)));
  } else if (existsSync(trimmed) && lstatSync(trimmed).isFile()) {
    sourceKind = 'file';
    const parsedFile = readPackageFilesFromArchiveOrFile(trimmed);
    files = parsedFile.files;
    fallbackId = parsedFile.fallbackId;
  } else {
    throw new Error(`Plugin source "${trimmed}" was not found as a catalog ID, local directory, or package file.`);
  }

  let manifest = null;
  let chosenFormat = null;
  for (const fmt of PLUGIN_MANIFEST_FILENAMES) {
    const hit = files.find((f) => f.relativePath.toLowerCase() === fmt);
    if (hit) {
      chosenFormat = fmt;
      manifest = normalizeStandardPluginManifest(
        fmt,
        JSON.parse(hit.content.toString('utf8').replace(/^\uFEFF/, '')),
        fallbackId,
      );
      break;
    }
  }
  if (!manifest || !chosenFormat) {
    throw new Error(`Package must contain one of: ${PLUGIN_MANIFEST_FILENAMES.join(', ')}`);
  }
  if (manifest.entry?.file) {
    const hasEntry = files.some((f) => f.relativePath.toLowerCase() === manifest.entry.file.toLowerCase());
    if (!hasEntry) {
      throw new Error(`Manifest references missing entry file "${manifest.entry.file}"`);
    }
  }

  const willOverwrite = existing.discovered.some((p) => p.id === manifest.id);
  const risk = assessRisksForInstall(manifest, sourceKind, willOverwrite);

  if (dryRun) {
    return {
      mode: 'offline',
      dryRun: true,
      sourceKind,
      sourceLabel,
      pluginId: manifest.id,
      version: manifest.version,
      willOverwrite,
      risk,
      fileCount: files.length,
    };
  }

  const requiredHigh = risk.reasons.filter((r) => r.level === 'high').map((r) => r.code);
  const ackSet = new Set(ackHighRisk);
  const missingAck = requiredHigh.filter((code) => !ackSet.has(code));
  if (missingAck.length > 0) {
    throw new Error(
      `High-risk plugin install requires --ack-high-risk ${missingAck.join(',')}`,
    );
  }

  const opId = randomUUID();
  const auditRisk = { level: risk.level, codes: risk.reasons.map((r) => r.code) };
  appendOfflinePluginAuditRecord(dataDir, {
    operation: 'plugins.install',
    operationId: opId,
    phase: 'intent',
    targets: [manifest.id],
    method: `cli:${sourceKind}`,
    risk: auditRisk,
    result: 'pending',
    errorCode: null,
  });

  try {
    const targetDir = writeFilesIntoPluginsDir({
      pluginsDir,
      pluginId: manifest.id,
      files,
      preserveAssetsDir: preinstalledFlag,
      marker: {
        preinstalled: preinstalledFlag,
        sourceKind: sourceKind === 'catalog' ? (preinstalledFlag ? 'preinstalled' : 'catalog') : sourceKind === 'local-dir' ? 'local' : 'file',
        sourceUrl: null,
        installedAt: new Date().toISOString(),
      },
    });

    const existingEntries = overrides.plugins?.entries ?? {};
    const existingEntry = existingEntries[manifest.id];
    const nextRemoved = (overrides.plugins?.removedPreinstalled ?? []).filter((id) => id !== manifest.id);

    writeSettingsOverridesAtomic(dataDir, {
      ...overrides,
      plugins: {
        ...(overrides.plugins ?? {}),
        removedPreinstalled: nextRemoved,
        entries: {
          ...existingEntries,
          [manifest.id]: {
            enabled: true,
            version: manifest.version,
            source: preinstalledFlag ? 'builtin' : 'local',
            config: {
              ...extractSchemaDefaults(manifest),
              ...(existingEntry?.config ?? {}),
            },
          },
        },
      },
    });

    appendOfflinePluginAuditRecord(dataDir, {
      operation: 'plugins.install',
      operationId: opId,
      phase: 'result',
      targets: [manifest.id],
      method: `cli:${sourceKind}`,
      risk: auditRisk,
      result: 'completed',
      errorCode: null,
    });

    return {
      mode: 'offline',
      dryRun: false,
      pluginId: manifest.id,
      version: manifest.version,
      targetDir,
      sourceKind,
      risk,
    };
  } catch (error) {
    appendOfflinePluginAuditRecord(dataDir, {
      operation: 'plugins.install',
      operationId: opId,
      phase: 'result',
      targets: [manifest.id],
      method: `cli:${sourceKind}`,
      risk: auditRisk,
      result: 'failed',
      errorCode: error instanceof Error ? error.name : 'CLI_INSTALL_ERROR',
    });
    throw error;
  }
}

export async function setPluginEnabled({ pluginId, enabled, harnessDir, dataDir, apiUrl = null }) {
  if (!PLUGIN_ID_REGEX.test(pluginId)) {
    throw new Error(`Invalid plugin id "${pluginId}"`);
  }
  if (apiUrl) {
    const settingsSnapshot = await callLoopbackApi(apiUrl, 'GET', '/settings', undefined);
    const currentEntry = settingsSnapshot?.document?.plugins?.entries?.[pluginId];
    const discoveredPlugin = settingsSnapshot?.plugins?.discovered?.find((p) => p.id === pluginId);
    if (!discoveredPlugin) {
      throw new Error(`Plugin "${pluginId}" is not installed on the running server.`);
    }
    const existingConfig = currentEntry?.config ?? discoveredPlugin.config ?? {};
    const source = currentEntry?.source ?? (discoveredPlugin.preinstalled ? 'builtin' : 'local');
    const snapshot = await callLoopbackApi(apiUrl, 'PATCH', '/settings/preferences', {
      plugins: {
        entries: {
          [pluginId]: {
            enabled: Boolean(enabled),
            source,
            config: existingConfig,
          },
        },
      },
    });
    return { mode: 'api', pluginId, enabled: Boolean(enabled), snapshot };
  }

  const { overrides, pluginsSettings, pluginsDir } = resolveEffectivePluginsConfig(dataDir);
  const { discovered } = discoverInstalledPlugins({ pluginsDir, pluginsSettings });
  const target = discovered.find((p) => p.id === pluginId);
  if (!target) {
    const catalogHint = harnessDir ? ' Run setup or install first.' : '';
    throw new Error(`Plugin "${pluginId}" is not installed in ${pluginsDir}.${catalogHint}`);
  }

  const nextEntries = { ...(overrides.plugins?.entries ?? {}) };
  const prev = nextEntries[pluginId];
  nextEntries[pluginId] = {
    enabled: Boolean(enabled),
    version: target.version,
    source: prev?.source ?? (target.preinstalled ? 'builtin' : 'local'),
    config: {
      ...extractSchemaDefaults(target),
      ...(prev?.config ?? {}),
    },
  };

  writeSettingsOverridesAtomic(dataDir, {
    ...overrides,
    plugins: {
      ...(overrides.plugins ?? {}),
      entries: nextEntries,
    },
  });

  return { mode: 'offline', pluginId, enabled: Boolean(enabled), dataDir };
}

export async function uninstallPlugin({ pluginId, dataDir, apiUrl = null }) {
  if (!PLUGIN_ID_REGEX.test(pluginId)) {
    throw new Error(`Invalid plugin id "${pluginId}"`);
  }
  if (apiUrl) {
    const preview = await callLoopbackApi(apiUrl, 'POST', '/settings/plugins/uninstall/preview', { pluginId });
    const snapshot = await callLoopbackApi(apiUrl, 'POST', '/settings/plugins/uninstall', {
      previewId: preview.previewId,
      confirm: true,
    });
    return { mode: 'api', pluginId, snapshot };
  }

  const { overrides, pluginsSettings, pluginsDir } = resolveEffectivePluginsConfig(dataDir);
  const { discovered } = discoverInstalledPlugins({ pluginsDir, pluginsSettings });
  const target = discovered.find((p) => p.id === pluginId);
  if (!target) {
    throw new Error(`Plugin "${pluginId}" is not installed.`);
  }

  const pluginsReal = realpathSync(pluginsDir);
  const targetReal = realpathSync(target.dirPath);
  if (!isInsideRealDir(targetReal, pluginsReal)) {
    throw new Error(`Refusing to uninstall directory outside plugins root: "${targetReal}"`);
  }

  const opId = randomUUID();
  const auditRisk = { level: 'medium', codes: ['PLUGIN_UNINSTALL'] };
  appendOfflinePluginAuditRecord(dataDir, {
    operation: 'plugins.uninstall',
    operationId: opId,
    phase: 'intent',
    targets: [pluginId, targetReal],
    method: 'cli:uninstall',
    risk: auditRisk,
    result: 'pending',
    errorCode: null,
  });

  rmSync(targetReal, { recursive: true, force: true });

  const nextEntries = { ...(overrides.plugins?.entries ?? {}) };
  delete nextEntries[pluginId];
  const nextRemoved = new Set(overrides.plugins?.removedPreinstalled ?? []);
  if (target.preinstalled) nextRemoved.add(pluginId);

  writeSettingsOverridesAtomic(dataDir, {
    ...overrides,
    plugins: {
      ...(overrides.plugins ?? {}),
      removedPreinstalled: [...nextRemoved],
      entries: nextEntries,
    },
  });

  appendOfflinePluginAuditRecord(dataDir, {
    operation: 'plugins.uninstall',
    operationId: opId,
    phase: 'result',
    targets: [pluginId, targetReal],
    method: 'cli:uninstall',
    risk: auditRisk,
    result: 'completed',
    errorCode: null,
  });

  return { mode: 'offline', pluginId, removedDir: targetReal };
}

export function initPluginTemplate({ targetDir, template = 'ecosystem', id, name }) {
  const absTarget = resolve(targetDir);
  if (existsSync(absTarget) && readdirSync(absTarget).length > 0) {
    throw new Error(`Target directory "${absTarget}" already exists and is not empty.`);
  }
  const cleanId = id && PLUGIN_ID_REGEX.test(id) ? id : slugifyPluginId(id ?? basename(absTarget));
  const cleanName = (name && String(name).trim()) || cleanId;
  mkdirSync(absTarget, { recursive: true });

  if (template === 'wallpaper') {
    writeFileSync(
      join(absTarget, 'manifest.json'),
      `${JSON.stringify(
        {
          id: cleanId,
          name: cleanName,
          version: '0.1.0',
          apiVersion: 1,
          category: 'appearance',
          ecosystems: ['multi'],
          capabilities: ['live-wallpaper'],
          permissions: ['ui-sandbox'],
          entry: { kind: 'web-sandbox', file: 'index.html' },
          settingsSchema: [
            { key: 'speed', label: 'Animation Speed', type: 'number', defaultValue: 100, min: 25, max: 250, integer: true, unit: '%' },
          ],
        },
        null,
        2,
      )}\n`,
      'utf8',
    );
    writeFileSync(
      join(absTarget, 'index.html'),
      '<!doctype html><html><body style="margin:0;background:radial-gradient(circle,#1e293b,#090d14);"></body></html>\n',
      'utf8',
    );
  } else if (template === 'theme') {
    writeFileSync(
      join(absTarget, 'manifest.json'),
      `${JSON.stringify(
        {
          id: cleanId,
          name: cleanName,
          version: '0.1.0',
          apiVersion: 1,
          category: 'appearance',
          ecosystems: ['multi'],
          capabilities: ['theme-preset'],
          permissions: ['theme-tokens'],
          entry: { kind: 'css-theme', file: 'theme.css' },
          settingsSchema: [],
        },
        null,
        2,
      )}\n`,
      'utf8',
    );
    writeFileSync(
      join(absTarget, 'theme.css'),
      ':root {\n  --primary: #0ea5e9;\n  --ring: #38bdf8;\n}\n',
      'utf8',
    );
  } else {
    const ecosystemSlug = slugifyPluginId(cleanId.replace(/-kit$|-plugin$/i, '')).slice(0, 32);
    writeFileSync(
      join(absTarget, 'manifest.json'),
      `${JSON.stringify(
        {
          id: cleanId,
          name: cleanName,
          version: '0.1.0',
          apiVersion: 1,
          description: `Custom ecosystem plugin for ${ecosystemSlug} projects and packages.`,
          category: 'ecosystem',
          ecosystems: [ecosystemSlug],
          capabilities: ['project-analyzer', 'cleanup-rule', 'package-ecosystem'],
          permissions: ['filesystem-read', 'cleanup-targets'],
          entry: { kind: 'declarative', file: 'ecosystem.json' },
          contributes: {
            projectDetectors: [
              {
                ecosystem: ecosystemSlug,
                label: `${cleanName} Project`,
                manifestFiles: ['manifest.toml'],
                lockfiles: ['manifest.lock'],
                envDirs: ['.env-store'],
              },
            ],
            cleanupTargets: [
              {
                id: `${ecosystemSlug}-cache`,
                label: `${cleanName} Cache`,
                folderNames: ['.tool-cache'],
                category: 'cache',
                ecosystems: [ecosystemSlug],
                requiresSignal: false,
              },
            ],
          },
          settingsSchema: [],
        },
        null,
        2,
      )}\n`,
      'utf8',
    );
    writeFileSync(
      join(absTarget, 'ecosystem.json'),
      `${JSON.stringify({ schemaVersion: 1, ecosystem: ecosystemSlug, managers: [] }, null, 2)}\n`,
      'utf8',
    );
  }

  writeFileSync(
    join(absTarget, 'README.md'),
    `# ${cleanName}\n\nTest locally with:\n\n\`\`\`sh\npnpm plugin install "${absTarget}"\n\`\`\`\n`,
    'utf8',
  );

  return { targetDir: absTarget, id: cleanId, template };
}

export function packPluginDirectory({ sourceDir, outFile }) {
  const absSource = resolve(sourceDir);
  const located = readManifestFromDirectory(absSource, basename(absSource));
  if (!located) {
    throw new Error(`No plugin manifest found in "${absSource}"`);
  }
  const { buffer, files, totalBytes } = packDirectoryToTgzBuffer(absSource);
  const outPath = resolve(outFile ?? `${located.manifest.id}-${located.manifest.version}.tgz`);
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, buffer);
  return {
    outPath,
    pluginId: located.manifest.id,
    version: located.manifest.version,
    fileCount: files.length,
    archiveBytes: buffer.length,
    uncompressedBytes: totalBytes,
  };
}

export function doctorPlugins({ harnessDir, dataDir }) {
  const checks = [];
  let ok = true;

  try {
    const schemaPath = join(harnessDir, ...SCHEMA_RELATIVE_PATH.split('/'));
    JSON.parse(readFileSync(schemaPath, 'utf8'));
    checks.push({ scope: 'schema', status: 'ok', message: schemaPath });
  } catch (error) {
    ok = false;
    checks.push({ scope: 'schema', status: 'error', message: error.message });
  }

  let catalog = null;
  try {
    catalog = loadHarnessCatalog(harnessDir);
    checks.push({
      scope: 'catalog',
      status: 'ok',
      message: `${catalog.packages.length} bundled package(s) validated in ${catalog.harnessDir}`,
    });
  } catch (error) {
    ok = false;
    checks.push({ scope: 'catalog', status: 'error', message: error.message });
  }

  if (dataDir) {
    try {
      const { pluginsSettings, pluginsDir } = resolveEffectivePluginsConfig(dataDir);
      const { discovered, invalid } = discoverInstalledPlugins({ pluginsDir, pluginsSettings });
      if (invalid.length > 0) ok = false;
      checks.push({
        scope: 'runtime',
        status: invalid.length > 0 ? 'warn' : 'ok',
        message: `${discovered.length} installed, ${invalid.length} invalid in ${pluginsDir}`,
        invalid,
      });
    } catch (error) {
      ok = false;
      checks.push({ scope: 'runtime', status: 'error', message: error.message });
    }
  }

  return { ok, checks };
}
