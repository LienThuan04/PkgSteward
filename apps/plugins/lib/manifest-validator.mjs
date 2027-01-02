import {
  assertNoForbiddenKeysDeep,
  FORBIDDEN_SETTING_KEYS as FORBIDDEN_KEYS,
  PLUGIN_HARNESS_LIMITS,
} from './data-dir.mjs';

export { assertNoForbiddenKeysDeep };

export const PLUGIN_API_VERSION = PLUGIN_HARNESS_LIMITS.pluginApiVersion;
export const MAX_PLUGIN_MANIFEST_BYTES = PLUGIN_HARNESS_LIMITS.maxManifestBytes;
export const MAX_SCHEMA_FIELDS = PLUGIN_HARNESS_LIMITS.maxSchemaFields;
export const PLUGIN_ID_REGEX = /^[a-z0-9][a-z0-9._-]{0,63}$/;
export const ECOSYSTEM_ID_REGEX = /^[a-z0-9][a-z0-9._-]{0,31}$/;
export const FIELD_KEY_REGEX = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
export const SEMVER_REGEX = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
export const HEX_COLOR_REGEX = /^#[0-9a-fA-F]{6}$/;

export const PLUGIN_MANIFEST_FILENAMES = Object.freeze([
  'manifest.json',
  'package.json',
  'project.json',
  'pkgsteward.plugin.json',
]);

export const PLUGIN_CATEGORIES = Object.freeze([
  'appearance',
  'ecosystem',
  'analyzer',
  'cleanup',
  'runner',
  'integration',
  'utility',
]);

export const PLUGIN_CAPABILITIES = Object.freeze([
  'theme-preset',
  'live-wallpaper',
  'project-analyzer',
  'cleanup-rule',
  'package-ecosystem',
  'runtime-inspector',
  'command-runner',
  'dashboard-widget',
  'desktop-bridge',
]);

export const PLUGIN_PERMISSIONS = Object.freeze([
  'ui-sandbox',
  'theme-tokens',
  'filesystem-read',
  'cleanup-targets',
  'network-registry',
  'process-spawn',
]);

export const PLUGIN_ENTRY_KINDS = Object.freeze([
  'none',
  'builtin-wallpaper',
  'web-sandbox',
  'media-image',
  'media-video',
  'css-theme',
  'declarative',
  'isolated-worker',
]);

export const PLUGIN_FIELD_FORMATS = Object.freeze([
  'text',
  'https-url',
  'hex-color',
  'path',
]);

const CLEANUP_CATEGORIES = new Set(['dependency_store', 'cache', 'build_output']);
const DASHBOARD_WIDGET_METRICS = new Set([
  'scanned_projects',
  'detected_ecosystem_projects',
  'plugin_cleanup_rules',
  'orphan_node_modules',
  'active_plugins',
]);
const DASHBOARD_WIDGET_ROUTES = new Set([
  '/',
  '/cleanup',
  '/disk-usage',
  '/files',
  '/global-packages',
  '/node-runtime',
  '/settings',
]);
const PROTECTED_CLEANUP_FOLDER_NAMES = new Set([
  '.git',
  '.hg',
  '.svn',
  'src',
  'app',
  'apps',
  'packages',
  'node_modules',
]);
const MANIFEST_KEYS = new Set([
  '$schema',
  'id',
  'name',
  'version',
  'apiVersion',
  'description',
  'author',
  'homepage',
  'minAppVersion',
  'category',
  'ecosystems',
  'tags',
  'capabilities',
  'permissions',
  'entry',
  'contributes',
  'settingsSchema',
]);
const FIELD_KEYS = new Set([
  'key',
  'label',
  'type',
  'defaultValue',
  'unit',
  'description',
  'min',
  'max',
  'integer',
  'options',
  'format',
]);
const CONTRIBUTES_KEYS = new Set([
  'projectDetectors',
  'cleanupTargets',
  'registries',
  'dashboardWidgets',
]);

const isRecord = (value) =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function assertSafeKeys(obj, allowed, scope) {
  for (const key of Object.getOwnPropertyNames(obj)) {
    if (FORBIDDEN_KEYS.has(key)) {
      throw new Error(`Forbidden key "${key}" in ${scope}`);
    }
    if (allowed !== null && !allowed.has(key)) {
      throw new Error(`Unknown key "${key}" in ${scope}`);
    }
  }
}

function optionalText(value, field, maxLength) {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') {
    throw new Error(`"${field}" must be a non-empty string when present`);
  }
  const trimmed = value.trim();
  if (trimmed === '') return undefined;
  if (trimmed.length > maxLength) {
    throw new Error(`"${field}" exceeds ${maxLength} characters`);
  }
  return trimmed;
}

export function sanitizeRelativeAssetRef(rawPath, field = 'entry.file') {
  if (typeof rawPath !== 'string' || rawPath.includes('\0')) {
    throw new Error(`"${field}" must be a relative file path`);
  }
  const normalized = rawPath.trim().replace(/\\/g, '/').replace(/^\.\//, '');
  if (
    !normalized ||
    normalized.startsWith('/') ||
    /^[a-zA-Z]:/.test(normalized) ||
    /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(normalized)
  ) {
    throw new Error(`"${field}" must not be absolute or use a URL scheme`);
  }
  const segments = normalized.split('/');
  if (segments.some((seg) => !seg || seg === '.' || seg === '..')) {
    throw new Error(`"${field}" must not contain traversal segments`);
  }
  return segments.join('/');
}

export function slugifyPluginId(raw) {
  let cleaned = String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/^@/, '')
    .replace(/\//g, '.')
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, '');
  if (!cleaned) cleaned = 'custom-plugin';
  cleaned = cleaned.slice(0, 64);
  return PLUGIN_ID_REGEX.test(cleaned) ? cleaned : 'custom-plugin';
}

export function compareSemver(a, b) {
  const parseCore = (raw) => {
    const core = String(raw).split(/[+-]/, 1)[0];
    const parts = core.split('.').map((n) => Number.parseInt(n, 10));
    if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) {
      return [0, 0, 0];
    }
    return parts;
  };
  const pa = parseCore(a);
  const pb = parseCore(b);
  for (let i = 0; i < 3; i += 1) {
    if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1;
  }
  const aPre = String(a).includes('-');
  const bPre = String(b).includes('-');
  if (aPre !== bPre) return aPre ? -1 : 1;
  return 0;
}

function validateHttpsOriginOrUrl(raw, field) {
  let url;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new Error(`"${field}" must be a valid https:// URL`);
  }
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '') {
    throw new Error(`"${field}" must use https:// without embedded credentials`);
  }
  return url.pathname === '/' && !url.search && !url.hash ? url.origin : url.toString();
}

function validateSettingField(raw, index) {
  const scope = `settingsSchema[${index}]`;
  if (!isRecord(raw)) {
    throw new Error(`"${scope}" must be an object`);
  }
  assertSafeKeys(raw, FIELD_KEYS, scope);
  if (typeof raw.key !== 'string' || !FIELD_KEY_REGEX.test(raw.key) || FORBIDDEN_KEYS.has(raw.key)) {
    throw new Error(`"${scope}.key" must be a valid field identifier`);
  }
  if (typeof raw.label !== 'string' || raw.label.trim() === '' || raw.label.trim().length > 100) {
    throw new Error(`"${scope}.label" must be a non-empty string`);
  }
  if (raw.type !== 'string' && raw.type !== 'number' && raw.type !== 'boolean') {
    throw new Error(`"${scope}.type" must be string, number, or boolean`);
  }

  let min;
  if (raw.min !== undefined) {
    if (typeof raw.min !== 'number' || !Number.isFinite(raw.min)) {
      throw new Error(`"${scope}.min" must be a finite number`);
    }
    min = raw.min;
  }
  let max;
  if (raw.max !== undefined) {
    if (typeof raw.max !== 'number' || !Number.isFinite(raw.max)) {
      throw new Error(`"${scope}.max" must be a finite number`);
    }
    max = raw.max;
  }
  if (min !== undefined && max !== undefined && min > max) {
    throw new Error(`"${scope}.min" cannot exceed "${scope}.max"`);
  }

  let integer;
  if (raw.integer !== undefined) {
    if (typeof raw.integer !== 'boolean') {
      throw new Error(`"${scope}.integer" must be a boolean`);
    }
    integer = raw.integer;
  }

  let format;
  if (raw.format !== undefined) {
    if (typeof raw.format !== 'string' || !PLUGIN_FIELD_FORMATS.includes(raw.format)) {
      throw new Error(`"${scope}.format" must be one of: ${PLUGIN_FIELD_FORMATS.join(', ')}`);
    }
    format = raw.format;
  }

  function assertValueConstraints(val, label) {
    if (raw.type === 'number') {
      if (typeof val !== 'number' || !Number.isFinite(val)) {
        throw new Error(`"${label}" must be a finite number`);
      }
      if (integer && !Number.isSafeInteger(val)) {
        throw new Error(`"${label}" must be a safe integer`);
      }
      if (min !== undefined && val < min) {
        throw new Error(`"${label}" is below min (${min})`);
      }
      if (max !== undefined && val > max) {
        throw new Error(`"${label}" exceeds max (${max})`);
      }
      return;
    }
    if (typeof val !== raw.type) {
      throw new Error(`"${label}" must match type "${raw.type}"`);
    }
    if (format === 'https-url' && typeof val === 'string' && val.trim() !== '') {
      validateHttpsOriginOrUrl(val, label);
    }
    if (format === 'hex-color' && typeof val === 'string' && val.trim() !== '') {
      if (!HEX_COLOR_REGEX.test(val.trim())) {
        throw new Error(`"${label}" must match #RRGGBB hex format`);
      }
    }
  }

  let options;
  if (raw.options !== undefined) {
    if (!Array.isArray(raw.options) || raw.options.length === 0 || raw.options.length > 32) {
      throw new Error(`"${scope}.options" must be a non-empty array of <= 32 choices`);
    }
    options = raw.options.map((opt, optIdx) => {
      if (!isRecord(opt)) {
        throw new Error(`"${scope}.options[${optIdx}]" must be an object`);
      }
      assertSafeKeys(opt, new Set(['value', 'label']), `${scope}.options[${optIdx}]`);
      if (typeof opt.value !== raw.type || (raw.type === 'number' && !Number.isFinite(opt.value))) {
        throw new Error(`"${scope}.options[${optIdx}].value" must match type "${raw.type}"`);
      }
      assertValueConstraints(opt.value, `${scope}.options[${optIdx}].value`);
      if (typeof opt.label !== 'string' || opt.label.trim() === '' || opt.label.trim().length > 80) {
        throw new Error(`"${scope}.options[${optIdx}].label" must be a non-empty string`);
      }
      return { value: opt.value, label: opt.label.trim() };
    });
  }

  const rawDefault = raw.defaultValue ?? null;
  let defaultValue = null;
  if (rawDefault !== null) {
    if (raw.type === 'number') {
      assertValueConstraints(rawDefault, `${scope}.defaultValue`);
      defaultValue = rawDefault;
    } else if (typeof rawDefault === raw.type) {
      assertValueConstraints(rawDefault, `${scope}.defaultValue`);
      defaultValue = rawDefault;
    } else {
      throw new Error(`"${scope}.defaultValue" must match type "${raw.type}"`);
    }

    if (options && !options.some((opt) => opt.value === defaultValue)) {
      throw new Error(`"${scope}.defaultValue" must match one of the declared options`);
    }
  }

  const unit = optionalText(raw.unit, `${scope}.unit`, 16);
  const description = optionalText(raw.description, `${scope}.description`, 300);

  return {
    key: raw.key,
    label: raw.label.trim(),
    type: raw.type,
    defaultValue,
    ...(unit ? { unit } : {}),
    ...(description ? { description } : {}),
    ...(min !== undefined ? { min } : {}),
    ...(max !== undefined ? { max } : {}),
    ...(integer !== undefined ? { integer } : {}),
    ...(options ? { options } : {}),
    ...(format ? { format } : {}),
  };
}

function parseSchemaFieldsArray(raw) {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > MAX_SCHEMA_FIELDS) {
    throw new Error(`Manifest "settingsSchema" must be an array of <= ${MAX_SCHEMA_FIELDS} items`);
  }
  const seen = new Set();
  const out = [];
  for (let i = 0; i < raw.length; i += 1) {
    const field = validateSettingField(raw[i], i);
    if (seen.has(field.key)) {
      throw new Error(`Duplicate settingsSchema key "${field.key}"`);
    }
    seen.add(field.key);
    out.push(field);
  }
  return out;
}

function parseStringIdList(raw, fieldName, regex, maxItems, maxLength) {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw) || raw.length > maxItems) {
    throw new Error(`"${fieldName}" must be an array of <= ${maxItems} items`);
  }
  const out = [];
  for (const item of raw) {
    if (typeof item !== 'string') {
      throw new Error(`"${fieldName}" entries must be strings`);
    }
    const clean = item.trim();
    if (!clean || clean.length > maxLength || (regex && !regex.test(clean))) {
      throw new Error(`Invalid entry "${item}" in "${fieldName}"`);
    }
    if (!out.includes(clean)) {
      out.push(clean);
    }
  }
  return out;
}

function parseSafeSegmentList(raw, fieldName, maxItems, maxLength, forbiddenLower) {
  const list = parseStringIdList(raw, fieldName, null, maxItems, maxLength);
  if (!list) return undefined;
  for (const seg of list) {
    if (
      seg.includes('/') ||
      seg.includes('\\') ||
      seg.includes('\0') ||
      seg === '.' ||
      seg === '..'
    ) {
      throw new Error(`Unsafe path segment "${seg}" in "${fieldName}": single folder/file name only`);
    }
    if (forbiddenLower && forbiddenLower.has(seg.toLowerCase())) {
      throw new Error(`Protected folder name "${seg}" is not allowed in "${fieldName}"`);
    }
  }
  return list;
}

function parseContributes(raw) {
  if (raw === undefined) return undefined;
  if (!isRecord(raw)) {
    throw new Error('Manifest "contributes" must be an object');
  }
  assertSafeKeys(raw, CONTRIBUTES_KEYS, 'contributes');
  const out = {};

  if (raw.projectDetectors !== undefined) {
    if (!Array.isArray(raw.projectDetectors) || raw.projectDetectors.length > 12) {
      throw new Error('"contributes.projectDetectors" must be an array of <= 12 items');
    }
    out.projectDetectors = raw.projectDetectors.map((det, idx) => {
      const scope = `contributes.projectDetectors[${idx}]`;
      if (!isRecord(det)) throw new Error(`"${scope}" must be an object`);
      assertSafeKeys(
        det,
        new Set(['ecosystem', 'label', 'manifestFiles', 'lockfiles', 'envDirs']),
        scope,
      );
      if (typeof det.ecosystem !== 'string' || !ECOSYSTEM_ID_REGEX.test(det.ecosystem)) {
        throw new Error(`"${scope}.ecosystem" is invalid`);
      }
      const label = optionalText(det.label, `${scope}.label`, 80);
      if (!label) throw new Error(`"${scope}.label" is required`);
      const manifestFiles = parseSafeSegmentList(det.manifestFiles, `${scope}.manifestFiles`, 12, 64);
      if (!manifestFiles || manifestFiles.length === 0) {
        throw new Error(`"${scope}.manifestFiles" must be non-empty`);
      }
      const lockfiles = parseSafeSegmentList(det.lockfiles, `${scope}.lockfiles`, 12, 64);
      const envDirs = parseSafeSegmentList(det.envDirs, `${scope}.envDirs`, 12, 64);
      return {
        ecosystem: det.ecosystem,
        label,
        manifestFiles,
        ...(lockfiles ? { lockfiles } : {}),
        ...(envDirs ? { envDirs } : {}),
      };
    });
  }

  if (raw.cleanupTargets !== undefined) {
    if (!Array.isArray(raw.cleanupTargets) || raw.cleanupTargets.length > 20) {
      throw new Error('"contributes.cleanupTargets" must be an array of <= 20 items');
    }
    out.cleanupTargets = raw.cleanupTargets.map((item, idx) => {
      const scope = `contributes.cleanupTargets[${idx}]`;
      if (!isRecord(item)) throw new Error(`"${scope}" must be an object`);
      assertSafeKeys(
        item,
        new Set(['id', 'label', 'folderNames', 'category', 'ecosystems', 'requiresSignal']),
        scope,
      );
      if (typeof item.id !== 'string' || !PLUGIN_ID_REGEX.test(item.id)) {
        throw new Error(`"${scope}.id" is invalid`);
      }
      const label = optionalText(item.label, `${scope}.label`, 80);
      if (!label) throw new Error(`"${scope}.label" is required`);
      const folderNames = parseSafeSegmentList(
        item.folderNames,
        `${scope}.folderNames`,
        12,
        64,
        PROTECTED_CLEANUP_FOLDER_NAMES,
      );
      if (!folderNames || folderNames.length === 0) {
        throw new Error(`"${scope}.folderNames" must be non-empty`);
      }
      if (typeof item.category !== 'string' || !CLEANUP_CATEGORIES.has(item.category)) {
        throw new Error(`"${scope}.category" must be dependency_store, cache, or build_output`);
      }
      const ecosystems = parseStringIdList(item.ecosystems, `${scope}.ecosystems`, ECOSYSTEM_ID_REGEX, 8, 32);
      if (item.requiresSignal !== undefined && typeof item.requiresSignal !== 'boolean') {
        throw new Error(`"${scope}.requiresSignal" must be a boolean`);
      }
      return {
        id: item.id,
        label,
        folderNames,
        category: item.category,
        ...(ecosystems ? { ecosystems } : {}),
        ...(item.requiresSignal !== undefined ? { requiresSignal: item.requiresSignal } : {}),
      };
    });
  }

  if (raw.registries !== undefined) {
    if (!Array.isArray(raw.registries) || raw.registries.length > 8) {
      throw new Error('"contributes.registries" must be an array of <= 8 items');
    }
    out.registries = raw.registries.map((item, idx) => {
      const scope = `contributes.registries[${idx}]`;
      if (!isRecord(item)) throw new Error(`"${scope}" must be an object`);
      assertSafeKeys(
        item,
        new Set(['id', 'label', 'ecosystem', 'defaultUrl', 'settingKey']),
        scope,
      );
      if (typeof item.id !== 'string' || !PLUGIN_ID_REGEX.test(item.id)) {
        throw new Error(`"${scope}.id" is invalid`);
      }
      const label = optionalText(item.label, `${scope}.label`, 80);
      if (!label) throw new Error(`"${scope}.label" is required`);
      if (typeof item.ecosystem !== 'string' || !ECOSYSTEM_ID_REGEX.test(item.ecosystem)) {
        throw new Error(`"${scope}.ecosystem" is invalid`);
      }
      if (typeof item.defaultUrl !== 'string') {
        throw new Error(`"${scope}.defaultUrl" must be an https:// URL string`);
      }
      const defaultUrl = validateHttpsOriginOrUrl(item.defaultUrl, `${scope}.defaultUrl`);
      let settingKey;
      if (item.settingKey !== undefined) {
        if (typeof item.settingKey !== 'string' || !FIELD_KEY_REGEX.test(item.settingKey)) {
          throw new Error(`"${scope}.settingKey" is invalid`);
        }
        settingKey = item.settingKey;
      }
      return {
        id: item.id,
        label,
        ecosystem: item.ecosystem,
        defaultUrl,
        ...(settingKey ? { settingKey } : {}),
      };
    });
  }

  if (raw.dashboardWidgets !== undefined) {
    if (!Array.isArray(raw.dashboardWidgets) || raw.dashboardWidgets.length > 6) {
      throw new Error('"contributes.dashboardWidgets" must be an array of <= 6 items');
    }
    out.dashboardWidgets = raw.dashboardWidgets.map((item, idx) => {
      const scope = `contributes.dashboardWidgets[${idx}]`;
      if (!isRecord(item)) throw new Error(`"${scope}" must be an object`);
      assertSafeKeys(
        item,
        new Set(['id', 'title', 'description', 'metric', 'ecosystem', 'href', 'ctaLabel']),
        scope,
      );
      if (typeof item.id !== 'string' || !PLUGIN_ID_REGEX.test(item.id)) {
        throw new Error(`"${scope}.id" is invalid`);
      }
      const title = optionalText(item.title, `${scope}.title`, 80);
      if (!title) throw new Error(`"${scope}.title" is required`);
      const description = optionalText(item.description, `${scope}.description`, 240);
      if (typeof item.metric !== 'string' || !DASHBOARD_WIDGET_METRICS.has(item.metric)) {
        throw new Error(`"${scope}.metric" must be an allowed dashboard widget metric`);
      }
      let ecosystem;
      if (item.ecosystem !== undefined) {
        if (typeof item.ecosystem !== 'string' || !ECOSYSTEM_ID_REGEX.test(item.ecosystem)) {
          throw new Error(`"${scope}.ecosystem" is invalid`);
        }
        ecosystem = item.ecosystem;
      }
      let href;
      if (item.href !== undefined) {
        if (typeof item.href !== 'string' || !DASHBOARD_WIDGET_ROUTES.has(item.href)) {
          throw new Error(`"${scope}.href" must be an allowed internal workspace route`);
        }
        href = item.href;
      }
      const ctaLabel = optionalText(item.ctaLabel, `${scope}.ctaLabel`, 40);
      return {
        id: item.id,
        title,
        ...(description ? { description } : {}),
        metric: item.metric,
        ...(ecosystem ? { ecosystem } : {}),
        ...(href ? { href } : {}),
        ...(ctaLabel ? { ctaLabel } : {}),
      };
    });
  }

  return Object.keys(out).length > 0 ? out : undefined;
}

function parseEntryObject(rawEntry) {
  if (rawEntry === undefined) return undefined;
  if (!isRecord(rawEntry)) {
    throw new Error('Manifest "entry" must be an object');
  }
  assertSafeKeys(rawEntry, new Set(['kind', 'file']), 'entry');
  if (typeof rawEntry.kind !== 'string' || !PLUGIN_ENTRY_KINDS.includes(rawEntry.kind)) {
    throw new Error(`Unsupported plugin entry kind "${String(rawEntry.kind)}"`);
  }
  if (rawEntry.file === undefined || rawEntry.file === null || rawEntry.file === '') {
    return { kind: rawEntry.kind, file: null };
  }
  return {
    kind: rawEntry.kind,
    file: sanitizeRelativeAssetRef(rawEntry.file, 'entry.file'),
  };
}

function inferEntryKindFromFile(relPath) {
  const lower = relPath.toLowerCase();
  if (lower.endsWith('.html') || lower.endsWith('.htm')) return 'web-sandbox';
  if (lower.endsWith('.css')) return 'css-theme';
  if (/\.(mp4|webm|ogg)$/i.test(lower)) return 'media-video';
  if (/\.(png|jpe?g|webp|gif|svg|avif)$/i.test(lower)) return 'media-image';
  return 'none';
}

function extractSafeHomepage(rawHomepage) {
  if (rawHomepage === undefined || rawHomepage === null || rawHomepage === '') return undefined;
  if (typeof rawHomepage !== 'string') {
    throw new Error('Manifest "homepage" must be a URL string');
  }
  let url;
  try {
    url = new URL(rawHomepage.trim());
  } catch {
    throw new Error('Manifest "homepage" must be a valid https:// URL');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error('Manifest "homepage" must use https:// or http://');
  }
  if (url.username !== '' || url.password !== '') {
    throw new Error('Manifest "homepage" must not contain embedded credentials');
  }
  return url.toString();
}

function parseMetadataExtensions(raw) {
  let category;
  if (raw.category !== undefined) {
    if (typeof raw.category !== 'string' || !PLUGIN_CATEGORIES.includes(raw.category)) {
      throw new Error(`Manifest "category" must be one of: ${PLUGIN_CATEGORIES.join(', ')}`);
    }
    category = raw.category;
  }
  const ecosystems = parseStringIdList(raw.ecosystems, 'ecosystems', ECOSYSTEM_ID_REGEX, 12, 32);
  const tags = parseStringIdList(raw.tags, 'tags', null, 16, 32);
  let permissions;
  if (raw.permissions !== undefined) {
    if (!Array.isArray(raw.permissions) || raw.permissions.length > 6) {
      throw new Error('Manifest "permissions" must be an array of <= 6 valid permissions');
    }
    permissions = [];
    for (const perm of raw.permissions) {
      if (typeof perm !== 'string' || !PLUGIN_PERMISSIONS.includes(perm)) {
        throw new Error(`Unsupported plugin permission "${String(perm)}"`);
      }
      if (!permissions.includes(perm)) permissions.push(perm);
    }
  }
  const contributes = parseContributes(raw.contributes);
  return {
    ...(category ? { category } : {}),
    ...(ecosystems ? { ecosystems } : {}),
    ...(tags ? { tags } : {}),
    ...(permissions ? { permissions } : {}),
    ...(contributes ? { contributes } : {}),
  };
}

export function validateStrictManifest(raw) {
  if (!isRecord(raw)) {
    throw new Error('Plugin manifest must be a JSON object');
  }
  assertNoForbiddenKeysDeep(raw, 'manifest');
  assertSafeKeys(raw, MANIFEST_KEYS, 'manifest');

  if (typeof raw.id !== 'string' || !PLUGIN_ID_REGEX.test(raw.id)) {
    throw new Error('Manifest "id" must match ^[a-z0-9][a-z0-9._-]{0,63}$');
  }
  if (typeof raw.name !== 'string' || raw.name.trim() === '' || raw.name.trim().length > 80) {
    throw new Error('Manifest "name" must be a non-empty string (<= 80 chars)');
  }
  if (typeof raw.version !== 'string' || !SEMVER_REGEX.test(raw.version)) {
    throw new Error('Manifest "version" must be valid semver');
  }
  if (raw.apiVersion !== PLUGIN_API_VERSION) {
    throw new Error(`Manifest "apiVersion" must be ${PLUGIN_API_VERSION}`);
  }
  if (!Array.isArray(raw.capabilities) || raw.capabilities.length === 0 || raw.capabilities.length > 6) {
    throw new Error('Manifest "capabilities" must contain 1..6 valid capabilities');
  }
  const capabilities = [];
  for (const cap of raw.capabilities) {
    if (typeof cap !== 'string' || !PLUGIN_CAPABILITIES.includes(cap)) {
      throw new Error(`Unsupported plugin capability "${String(cap)}"`);
    }
    if (!capabilities.includes(cap)) capabilities.push(cap);
  }

  const description = optionalText(raw.description, 'description', 400);
  const author = optionalText(raw.author, 'author', 120);
  const homepage = extractSafeHomepage(raw.homepage);
  const minAppVersion = optionalText(raw.minAppVersion, 'minAppVersion', 32);
  const entry = parseEntryObject(raw.entry);
  const settingsSchema = parseSchemaFieldsArray(raw.settingsSchema);
  const extensions = parseMetadataExtensions(raw);

  return {
    id: raw.id,
    name: raw.name.trim(),
    version: raw.version,
    apiVersion: PLUGIN_API_VERSION,
    ...(entry ? { entry } : {}),
    ...(description ? { description } : {}),
    ...(author ? { author } : {}),
    ...(homepage ? { homepage } : {}),
    capabilities,
    ...(minAppVersion ? { minAppVersion } : {}),
    ...extensions,
    settingsSchema,
  };
}

export function normalizeStandardPluginManifest(format, raw, fallbackId) {
  if (!isRecord(raw)) {
    throw new Error('Plugin manifest must be a JSON object');
  }
  assertNoForbiddenKeysDeep(raw, format);

  if (format === 'pkgsteward.plugin.json') {
    const rawWithoutEntry = { ...raw };
    const validated = validateStrictManifest(rawWithoutEntry);
    return {
      ...validated,
      format,
      entry: validated.entry ?? { kind: 'none', file: null },
    };
  }

  if (format === 'manifest.json') {
    if (raw.$schema !== undefined || (raw.apiVersion === 1 && Array.isArray(raw.capabilities))) {
      const strict = validateStrictManifest(raw);
      return {
        ...strict,
        format,
        entry: strict.entry ?? { kind: 'none', file: null },
      };
    }

    if (raw.apiVersion !== undefined && raw.apiVersion !== PLUGIN_API_VERSION) {
      throw new Error(`Manifest "apiVersion" must be ${PLUGIN_API_VERSION}`);
    }
    const explicitName =
      optionalText(raw.name, 'name', 80) ??
      optionalText(raw.short_name, 'short_name', 80) ??
      optionalText(raw.id, 'id', 80);
    const name = explicitName ?? fallbackId ?? 'custom-plugin';
    const id =
      typeof raw.id === 'string' && PLUGIN_ID_REGEX.test(raw.id)
        ? raw.id
        : slugifyPluginId(fallbackId || explicitName || name);
    const version = optionalText(raw.version, 'version', 64) ?? '1.0.0';
    if (!SEMVER_REGEX.test(version)) {
      throw new Error('Manifest "version" must be valid semver');
    }

    let entry = parseEntryObject(raw.entry) ?? { kind: 'none', file: null };
    if (entry.kind === 'none') {
      const candidate =
        typeof raw.file === 'string'
          ? raw.file
          : typeof raw.main === 'string'
            ? raw.main
            : typeof raw.start_url === 'string'
              ? raw.start_url
              : undefined;
      if (candidate && candidate.trim() !== '') {
        const safeFile = sanitizeRelativeAssetRef(candidate, 'main');
        const kind = inferEntryKindFromFile(safeFile);
        if (kind !== 'none') entry = { kind, file: safeFile };
      }
    }

    const defaultCap =
      entry.kind === 'web-sandbox' || entry.kind === 'media-image' || entry.kind === 'media-video' || entry.kind === 'builtin-wallpaper'
        ? 'live-wallpaper'
        : entry.kind === 'css-theme'
          ? 'theme-preset'
          : 'dashboard-widget';

    const capabilities = [];
    if (Array.isArray(raw.capabilities)) {
      for (const c of raw.capabilities.slice(0, 6)) {
        if (typeof c === 'string' && PLUGIN_CAPABILITIES.includes(c) && !capabilities.includes(c)) {
          capabilities.push(c);
        }
      }
    }
    if (capabilities.length === 0) capabilities.push(defaultCap);

    return {
      id,
      name: name.slice(0, 80),
      version,
      apiVersion: PLUGIN_API_VERSION,
      format,
      entry,
      ...(optionalText(raw.description, 'description', 400) ? { description: optionalText(raw.description, 'description', 400) } : {}),
      ...(optionalText(raw.author, 'author', 120) ? { author: optionalText(raw.author, 'author', 120) } : {}),
      ...(extractSafeHomepage(raw.homepage) ? { homepage: extractSafeHomepage(raw.homepage) } : {}),
      capabilities,
      ...parseMetadataExtensions(raw),
      settingsSchema: parseSchemaFieldsArray(raw.settingsSchema),
    };
  }

  if (format === 'package.json') {
    const rawName = optionalText(raw.name, 'name', 100);
    if (!rawName) throw new Error('package.json manifest requires a "name" field');
    const pkgMeta = isRecord(raw.pkgsteward) ? raw.pkgsteward : {};
    const id =
      typeof pkgMeta.id === 'string' && PLUGIN_ID_REGEX.test(pkgMeta.id)
        ? pkgMeta.id
        : slugifyPluginId(rawName);
    const displayName =
      optionalText(pkgMeta.name, 'pkgsteward.name', 80) ??
      optionalText(raw.displayName, 'displayName', 80) ??
      rawName;
    const version = optionalText(raw.version, 'version', 64) ?? '1.0.0';
    if (!SEMVER_REGEX.test(version)) {
      throw new Error('Manifest "version" must be valid semver');
    }

    let entry = parseEntryObject(pkgMeta.entry) ?? { kind: 'none', file: null };
    if (entry.kind === 'none') {
      const candidate =
        typeof pkgMeta.file === 'string'
          ? pkgMeta.file
          : typeof raw.main === 'string'
            ? raw.main
            : typeof raw.style === 'string'
              ? raw.style
              : undefined;
      if (candidate && candidate.trim() !== '') {
        const safeFile = sanitizeRelativeAssetRef(candidate, 'main');
        const kind = inferEntryKindFromFile(safeFile);
        if (kind !== 'none') entry = { kind, file: safeFile };
      }
    }

    const defaultCap =
      entry.kind === 'css-theme'
        ? 'theme-preset'
        : entry.kind === 'web-sandbox' || entry.kind === 'media-image' || entry.kind === 'media-video'
          ? 'live-wallpaper'
          : 'dashboard-widget';

    const capabilities = [];
    const capSrc = Array.isArray(pkgMeta.capabilities) ? pkgMeta.capabilities : [];
    for (const c of capSrc.slice(0, 6)) {
      if (typeof c === 'string' && PLUGIN_CAPABILITIES.includes(c) && !capabilities.includes(c)) {
        capabilities.push(c);
      }
    }
    if (capabilities.length === 0) capabilities.push(defaultCap);

    const author =
      typeof raw.author === 'string'
        ? optionalText(raw.author, 'author', 120)
        : isRecord(raw.author)
          ? optionalText(raw.author.name, 'author.name', 120)
          : undefined;

    return {
      id,
      name: displayName.slice(0, 80),
      version,
      apiVersion: PLUGIN_API_VERSION,
      format,
      entry,
      ...(optionalText(raw.description, 'description', 400) ? { description: optionalText(raw.description, 'description', 400) } : {}),
      ...(author ? { author } : {}),
      ...(extractSafeHomepage(raw.homepage) ? { homepage: extractSafeHomepage(raw.homepage) } : {}),
      capabilities,
      ...parseMetadataExtensions(pkgMeta),
      settingsSchema: parseSchemaFieldsArray(pkgMeta.settingsSchema),
    };
  }

  if (format === 'project.json') {
    const title = optionalText(raw.title, 'title', 80) ?? optionalText(raw.name, 'name', 80) ?? fallbackId ?? 'custom-plugin';
    const id = typeof raw.id === 'string' && PLUGIN_ID_REGEX.test(raw.id) ? raw.id : slugifyPluginId(fallbackId || title);
    const entry =
      typeof raw.file === 'string' && raw.file.trim()
        ? {
            kind: inferEntryKindFromFile(sanitizeRelativeAssetRef(raw.file, 'file')) || 'web-sandbox',
            file: sanitizeRelativeAssetRef(raw.file, 'file'),
          }
        : { kind: 'none', file: null };
    return {
      id,
      name: title,
      version: typeof raw.version === 'string' && SEMVER_REGEX.test(raw.version.trim()) ? raw.version.trim() : '1.0.0',
      apiVersion: PLUGIN_API_VERSION,
      format,
      entry,
      capabilities: ['live-wallpaper'],
      settingsSchema: [],
    };
  }

  throw new Error(`Unsupported manifest format "${format}"`);
}
