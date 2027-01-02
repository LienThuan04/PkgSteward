import { PKGSTEWARD_DEFAULTS } from '@/config/pkgsteward-defaults';
import { HEX_COLOR_REGEX } from '@/config/settings/settings-schema';
import {
  PLUGIN_API_VERSION,
  PLUGIN_CAPABILITIES,
  PLUGIN_CATEGORIES,
  PLUGIN_DASHBOARD_WIDGET_METRICS,
  PLUGIN_DASHBOARD_WIDGET_ROUTES,
  PLUGIN_FIELD_FORMATS,
  PLUGIN_ID_REGEX,
  PLUGIN_PERMISSIONS,
} from '@/core/plugins/plugin-catalog.types';
import type {
  IPluginCleanupTargetContribution,
  IPluginContributes,
  IPluginDashboardWidgetContribution,
  IPluginEntryPoint,
  IPluginFieldOption,
  IPluginManifest,
  IPluginProjectDetectorContribution,
  IPluginRegistryContribution,
  IPluginSettingFieldSchema,
  PluginCapability,
  PluginCategory,
  PluginDashboardWidgetMetric,
  PluginDashboardWidgetRoute,
  PluginEntryKind,
  PluginFieldFormat,
  PluginManifestFormat,
  PluginPermission,
} from '@/core/plugins/plugin-catalog.types';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MANIFEST_KEYS = new Set([
  '$schema',
  'id',
  'name',
  'version',
  'apiVersion',
  'description',
  'author',
  'homepage',
  'category',
  'ecosystems',
  'tags',
  'capabilities',
  'permissions',
  'contributes',
  'minAppVersion',
  'settingsSchema',
]);
const STRUCTURED_MANIFEST_KEYS = new Set([...MANIFEST_KEYS, 'entry']);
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
const CLEANUP_TARGET_CATEGORIES = new Set([
  'dependency_store',
  'cache',
  'build_output',
]);
const ENTRY_KINDS = new Set<PluginEntryKind>([
  'none',
  'builtin-wallpaper',
  'web-sandbox',
  'media-image',
  'media-video',
  'css-theme',
  'declarative',
  'isolated-worker',
]);
const SEMVER_REGEX = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const ECOSYSTEM_ID_REGEX = /^[a-z0-9][a-z0-9._-]{0,31}$/;
const FIELD_KEY_REGEX = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
const MAX_CAPABILITIES = 6;
const MAX_PERMISSIONS = 6;
const MAX_SCHEMA_FIELDS = PKGSTEWARD_DEFAULTS.pluginsHarness.maxSchemaFields;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const assertSafeKeys = (
  obj: Record<string, unknown>,
  allowed: ReadonlySet<string> | null,
  scope: string,
) => {
  for (const key of Object.getOwnPropertyNames(obj)) {
    if (FORBIDDEN_KEYS.has(key)) {
      throw new Error(`Forbidden key "${key}" in ${scope}`);
    }
    if (allowed !== null && !allowed.has(key)) {
      throw new Error(`Unknown key "${key}" in ${scope}`);
    }
  }
};

const assertNoForbiddenKeysDeep = (
  value: unknown,
  scope: string,
  depth = 0,
): void => {
  if (depth > 12 || value === null || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    value.forEach((item, index) =>
      assertNoForbiddenKeysDeep(item, `${scope}[${index}]`, depth + 1),
    );
    return;
  }
  const record = value as Record<string, unknown>;
  for (const key of Object.getOwnPropertyNames(record)) {
    if (FORBIDDEN_KEYS.has(key)) {
      throw new Error(`Forbidden key "${key}" in ${scope}`);
    }
    assertNoForbiddenKeysDeep(record[key], `${scope}.${key}`, depth + 1);
  }
};

const optionalText = (
  value: unknown,
  field: string,
  maxLength: number,
): string | undefined => {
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
};

export const sanitizeRelativeAssetRef = (
  rawPath: unknown,
  field = 'entry.file',
): string => {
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
};

export const slugifyPluginId = (raw: string): string => {
  let cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/^@/, '')
    .replace(/\//g, '.')
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, '');
  if (!cleaned) cleaned = 'custom-plugin';
  cleaned = cleaned.slice(0, 64);
  if (!PLUGIN_ID_REGEX.test(cleaned)) {
    return 'custom-plugin';
  }
  return cleaned;
};

export const comparePluginSemver = (a: string, b: string): number => {
  const parseCore = (raw: string): [number, number, number] => {
    const core = raw.split(/[+-]/, 1)[0] ?? '';
    const parts = core.split('.').map((part) => Number.parseInt(part, 10));
    if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) {
      return [0, 0, 0];
    }
    return [parts[0], parts[1], parts[2]];
  };
  const pa = parseCore(a);
  const pb = parseCore(b);
  for (let i = 0; i < 3; i += 1) {
    if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1;
  }
  const aPre = a.includes('-');
  const bPre = b.includes('-');
  if (aPre !== bPre) return aPre ? -1 : 1;
  return 0;
};

const extractAuthorText = (rawAuthor: unknown): string | undefined => {
  if (typeof rawAuthor === 'string') {
    return optionalText(rawAuthor, 'author', 120);
  }
  if (isRecord(rawAuthor) && typeof rawAuthor.name === 'string') {
    return optionalText(rawAuthor.name, 'author.name', 120);
  }
  return undefined;
};

const validateHttpsUrlString = (rawUrl: string, field: string): string => {
  let url: URL;
  try {
    url = new URL(rawUrl.trim());
  } catch {
    throw new Error(`"${field}" must be a valid https:// URL`);
  }
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '') {
    throw new Error(
      `"${field}" must use https:// without embedded credentials`,
    );
  }
  return url.pathname === '/' && !url.search && !url.hash
    ? url.origin
    : url.toString();
};

const extractSafeHomepage = (rawHomepage: unknown): string | undefined => {
  if (rawHomepage === undefined || rawHomepage === null || rawHomepage === '') {
    return undefined;
  }
  if (typeof rawHomepage !== 'string') {
    throw new Error('Manifest "homepage" must be a URL string');
  }
  let url: URL;
  try {
    url = new URL(rawHomepage.trim());
  } catch {
    throw new Error('Manifest "homepage" must be a valid https:// URL');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error('Manifest "homepage" must use https:// or http://');
  }
  if (url.username !== '' || url.password !== '') {
    throw new Error(
      'Manifest "homepage" must not contain embedded credentials',
    );
  }
  return url.toString();
};

const inferEntryKindFromFile = (relPath: string): PluginEntryKind => {
  const lower = relPath.toLowerCase();
  if (lower.endsWith('.html') || lower.endsWith('.htm')) return 'web-sandbox';
  if (lower.endsWith('.css')) return 'css-theme';
  if (/\.(mp4|webm|ogg)$/i.test(lower)) return 'media-video';
  if (/\.(png|jpe?g|webp|gif|svg|avif)$/i.test(lower)) return 'media-image';
  return 'none';
};

const validateSettingField = (
  raw: unknown,
  index: number,
): IPluginSettingFieldSchema => {
  const scope = `settingsSchema[${index}]`;
  if (!isRecord(raw)) {
    throw new Error(`"${scope}" must be an object`);
  }
  assertSafeKeys(raw, FIELD_KEYS, scope);
  if (
    typeof raw.key !== 'string' ||
    !FIELD_KEY_REGEX.test(raw.key) ||
    FORBIDDEN_KEYS.has(raw.key)
  ) {
    throw new Error(`"${scope}.key" must be a valid field identifier`);
  }
  if (
    typeof raw.label !== 'string' ||
    raw.label.trim() === '' ||
    raw.label.trim().length > 100
  ) {
    throw new Error(`"${scope}.label" must be a non-empty string`);
  }
  if (
    raw.type !== 'string' &&
    raw.type !== 'number' &&
    raw.type !== 'boolean'
  ) {
    throw new Error(`"${scope}.type" must be string, number, or boolean`);
  }

  let min: number | undefined;
  if (raw.min !== undefined) {
    if (typeof raw.min !== 'number' || !Number.isFinite(raw.min)) {
      throw new Error(`"${scope}.min" must be a finite number`);
    }
    min = raw.min;
  }

  let max: number | undefined;
  if (raw.max !== undefined) {
    if (typeof raw.max !== 'number' || !Number.isFinite(raw.max)) {
      throw new Error(`"${scope}.max" must be a finite number`);
    }
    max = raw.max;
  }
  if (min !== undefined && max !== undefined && min > max) {
    throw new Error(`"${scope}.min" cannot exceed "${scope}.max"`);
  }

  let integer: boolean | undefined;
  if (raw.integer !== undefined) {
    if (typeof raw.integer !== 'boolean') {
      throw new Error(`"${scope}.integer" must be a boolean`);
    }
    integer = raw.integer;
  }

  let format: PluginFieldFormat | undefined;
  if (raw.format !== undefined) {
    if (
      typeof raw.format !== 'string' ||
      !PLUGIN_FIELD_FORMATS.includes(raw.format as PluginFieldFormat)
    ) {
      throw new Error(
        `"${scope}.format" must be one of: ${PLUGIN_FIELD_FORMATS.join(', ')}`,
      );
    }
    format = raw.format as PluginFieldFormat;
  }

  const assertValueConstraints = (
    val: string | number | boolean,
    label: string,
  ): void => {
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
      throw new Error(`"${label}" must match type "${String(raw.type)}"`);
    }
    if (
      format === 'https-url' &&
      typeof val === 'string' &&
      val.trim() !== ''
    ) {
      validateHttpsUrlString(val, label);
    }
    if (
      format === 'hex-color' &&
      typeof val === 'string' &&
      val.trim() !== '' &&
      !HEX_COLOR_REGEX.test(val.trim())
    ) {
      throw new Error(`"${label}" must match #RRGGBB hex format`);
    }
  };

  let options: IPluginFieldOption[] | undefined;
  if (raw.options !== undefined) {
    if (
      !Array.isArray(raw.options) ||
      raw.options.length === 0 ||
      raw.options.length > 32
    ) {
      throw new Error(
        `"${scope}.options" must be a non-empty array of <= 32 choices`,
      );
    }
    options = raw.options.map((opt, optIdx) => {
      if (!isRecord(opt)) {
        throw new Error(`"${scope}.options[${optIdx}]" must be an object`);
      }
      assertSafeKeys(
        opt,
        new Set(['value', 'label']),
        `${scope}.options[${optIdx}]`,
      );
      if (
        typeof opt.value !== raw.type ||
        (raw.type === 'number' && !Number.isFinite(opt.value))
      ) {
        throw new Error(
          `"${scope}.options[${optIdx}].value" must match type "${String(raw.type)}"`,
        );
      }
      assertValueConstraints(
        opt.value as string | number | boolean,
        `${scope}.options[${optIdx}].value`,
      );
      if (
        typeof opt.label !== 'string' ||
        opt.label.trim() === '' ||
        opt.label.trim().length > 80
      ) {
        throw new Error(
          `"${scope}.options[${optIdx}].label" must be a non-empty string`,
        );
      }
      return {
        value: opt.value as string | number | boolean,
        label: opt.label.trim(),
      };
    });
  }

  const rawDefault = raw.defaultValue ?? null;
  let defaultValue: string | number | boolean | null = null;
  if (rawDefault !== null) {
    if (raw.type === 'number') {
      assertValueConstraints(
        rawDefault as string | number | boolean,
        `${scope}.defaultValue`,
      );
      defaultValue = rawDefault as number;
    } else if (typeof rawDefault === raw.type) {
      assertValueConstraints(
        rawDefault as string | boolean,
        `${scope}.defaultValue`,
      );
      defaultValue = rawDefault as string | boolean;
    } else {
      throw new Error(
        `"${scope}.defaultValue" must match type "${String(raw.type)}"`,
      );
    }

    if (options && !options.some((opt) => opt.value === defaultValue)) {
      throw new Error(
        `"${scope}.defaultValue" must match one of the declared options`,
      );
    }
  }

  const unit = optionalText(raw.unit, `${scope}.unit`, 16);
  const description = optionalText(
    raw.description,
    `${scope}.description`,
    300,
  );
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
};

const parseSchemaFieldsArray = (raw: unknown): IPluginSettingFieldSchema[] => {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > MAX_SCHEMA_FIELDS) {
    throw new Error(
      `Manifest "settingsSchema" must be an array of <= ${MAX_SCHEMA_FIELDS} items`,
    );
  }
  const out: IPluginSettingFieldSchema[] = [];
  const seenKeys = new Set<string>();
  raw.forEach((field, index) => {
    const parsed = validateSettingField(field, index);
    if (seenKeys.has(parsed.key)) {
      throw new Error(`Duplicate settingsSchema key "${parsed.key}"`);
    }
    seenKeys.add(parsed.key);
    out.push(parsed);
  });
  return out;
};

const parseStringIdList = (
  raw: unknown,
  fieldName: string,
  regex: RegExp | null,
  maxItems: number,
  maxLength: number,
): string[] | undefined => {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw) || raw.length > maxItems) {
    throw new Error(`"${fieldName}" must be an array of <= ${maxItems} items`);
  }
  const out: string[] = [];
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
};

const parseSafeSegmentList = (
  raw: unknown,
  fieldName: string,
  maxItems: number,
  maxLength: number,
  forbiddenLower?: ReadonlySet<string>,
): string[] | undefined => {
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
      throw new Error(
        `Unsafe path segment "${seg}" in "${fieldName}": single folder/file name only`,
      );
    }
    if (forbiddenLower?.has(seg.toLowerCase())) {
      throw new Error(
        `Protected folder name "${seg}" is not allowed in "${fieldName}"`,
      );
    }
  }
  return list;
};

const parseContributes = (raw: unknown): IPluginContributes | undefined => {
  if (raw === undefined) return undefined;
  if (!isRecord(raw)) {
    throw new Error('Manifest "contributes" must be an object');
  }
  assertSafeKeys(raw, CONTRIBUTES_KEYS, 'contributes');
  const out: IPluginContributes = {};

  if (raw.projectDetectors !== undefined) {
    if (
      !Array.isArray(raw.projectDetectors) ||
      raw.projectDetectors.length > 12
    ) {
      throw new Error(
        '"contributes.projectDetectors" must be an array of <= 12 items',
      );
    }
    out.projectDetectors = raw.projectDetectors.map(
      (det, idx): IPluginProjectDetectorContribution => {
        const scope = `contributes.projectDetectors[${idx}]`;
        if (!isRecord(det)) throw new Error(`"${scope}" must be an object`);
        assertSafeKeys(
          det,
          new Set([
            'ecosystem',
            'label',
            'manifestFiles',
            'lockfiles',
            'envDirs',
          ]),
          scope,
        );
        if (
          typeof det.ecosystem !== 'string' ||
          !ECOSYSTEM_ID_REGEX.test(det.ecosystem)
        ) {
          throw new Error(`"${scope}.ecosystem" is invalid`);
        }
        const label = optionalText(det.label, `${scope}.label`, 80);
        if (!label) throw new Error(`"${scope}.label" is required`);
        const manifestFiles = parseSafeSegmentList(
          det.manifestFiles,
          `${scope}.manifestFiles`,
          12,
          64,
        );
        if (!manifestFiles || manifestFiles.length === 0) {
          throw new Error(`"${scope}.manifestFiles" must be non-empty`);
        }
        const lockfiles = parseSafeSegmentList(
          det.lockfiles,
          `${scope}.lockfiles`,
          12,
          64,
        );
        const envDirs = parseSafeSegmentList(
          det.envDirs,
          `${scope}.envDirs`,
          12,
          64,
        );
        return {
          ecosystem: det.ecosystem,
          label,
          manifestFiles,
          ...(lockfiles ? { lockfiles } : {}),
          ...(envDirs ? { envDirs } : {}),
        };
      },
    );
  }

  if (raw.cleanupTargets !== undefined) {
    if (!Array.isArray(raw.cleanupTargets) || raw.cleanupTargets.length > 20) {
      throw new Error(
        '"contributes.cleanupTargets" must be an array of <= 20 items',
      );
    }
    out.cleanupTargets = raw.cleanupTargets.map(
      (item, idx): IPluginCleanupTargetContribution => {
        const scope = `contributes.cleanupTargets[${idx}]`;
        if (!isRecord(item)) throw new Error(`"${scope}" must be an object`);
        assertSafeKeys(
          item,
          new Set([
            'id',
            'label',
            'folderNames',
            'category',
            'ecosystems',
            'requiresSignal',
          ]),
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
        if (
          typeof item.category !== 'string' ||
          !CLEANUP_TARGET_CATEGORIES.has(item.category)
        ) {
          throw new Error(
            `"${scope}.category" must be dependency_store, cache, or build_output`,
          );
        }
        const ecosystems = parseStringIdList(
          item.ecosystems,
          `${scope}.ecosystems`,
          ECOSYSTEM_ID_REGEX,
          8,
          32,
        );
        if (
          item.requiresSignal !== undefined &&
          typeof item.requiresSignal !== 'boolean'
        ) {
          throw new Error(`"${scope}.requiresSignal" must be a boolean`);
        }
        return {
          id: item.id,
          label,
          folderNames,
          category:
            item.category as IPluginCleanupTargetContribution['category'],
          ...(ecosystems ? { ecosystems } : {}),
          ...(item.requiresSignal !== undefined
            ? { requiresSignal: item.requiresSignal }
            : {}),
        };
      },
    );
  }

  if (raw.registries !== undefined) {
    if (!Array.isArray(raw.registries) || raw.registries.length > 8) {
      throw new Error(
        '"contributes.registries" must be an array of <= 8 items',
      );
    }
    out.registries = raw.registries.map(
      (item, idx): IPluginRegistryContribution => {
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
        if (
          typeof item.ecosystem !== 'string' ||
          !ECOSYSTEM_ID_REGEX.test(item.ecosystem)
        ) {
          throw new Error(`"${scope}.ecosystem" is invalid`);
        }
        if (typeof item.defaultUrl !== 'string') {
          throw new Error(
            `"${scope}.defaultUrl" must be an https:// URL string`,
          );
        }
        const defaultUrl = validateHttpsUrlString(
          item.defaultUrl,
          `${scope}.defaultUrl`,
        );
        let settingKey: string | undefined;
        if (item.settingKey !== undefined) {
          if (
            typeof item.settingKey !== 'string' ||
            !FIELD_KEY_REGEX.test(item.settingKey)
          ) {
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
      },
    );
  }

  if (raw.dashboardWidgets !== undefined) {
    if (
      !Array.isArray(raw.dashboardWidgets) ||
      raw.dashboardWidgets.length > 6
    ) {
      throw new Error(
        '"contributes.dashboardWidgets" must be an array of <= 6 items',
      );
    }
    out.dashboardWidgets = raw.dashboardWidgets.map(
      (item, idx): IPluginDashboardWidgetContribution => {
        const scope = `contributes.dashboardWidgets[${idx}]`;
        if (!isRecord(item)) throw new Error(`"${scope}" must be an object`);
        assertSafeKeys(
          item,
          new Set([
            'id',
            'title',
            'description',
            'metric',
            'ecosystem',
            'href',
            'ctaLabel',
          ]),
          scope,
        );
        if (typeof item.id !== 'string' || !PLUGIN_ID_REGEX.test(item.id)) {
          throw new Error(`"${scope}.id" is invalid`);
        }
        const title = optionalText(item.title, `${scope}.title`, 80);
        if (!title) throw new Error(`"${scope}.title" is required`);
        const description = optionalText(
          item.description,
          `${scope}.description`,
          240,
        );
        if (
          typeof item.metric !== 'string' ||
          !PLUGIN_DASHBOARD_WIDGET_METRICS.includes(
            item.metric as PluginDashboardWidgetMetric,
          )
        ) {
          throw new Error(
            `"${scope}.metric" must be one of: ${PLUGIN_DASHBOARD_WIDGET_METRICS.join(', ')}`,
          );
        }
        let ecosystem: string | undefined;
        if (item.ecosystem !== undefined) {
          if (
            typeof item.ecosystem !== 'string' ||
            !ECOSYSTEM_ID_REGEX.test(item.ecosystem)
          ) {
            throw new Error(`"${scope}.ecosystem" is invalid`);
          }
          ecosystem = item.ecosystem;
        }
        let href: PluginDashboardWidgetRoute | undefined;
        if (item.href !== undefined) {
          if (
            typeof item.href !== 'string' ||
            !PLUGIN_DASHBOARD_WIDGET_ROUTES.includes(
              item.href as PluginDashboardWidgetRoute,
            )
          ) {
            throw new Error(
              `"${scope}.href" must be an allowed internal route: ${PLUGIN_DASHBOARD_WIDGET_ROUTES.join(', ')}`,
            );
          }
          href = item.href as PluginDashboardWidgetRoute;
        }
        const ctaLabel = optionalText(item.ctaLabel, `${scope}.ctaLabel`, 40);
        return {
          id: item.id,
          title,
          ...(description ? { description } : {}),
          metric: item.metric as PluginDashboardWidgetMetric,
          ...(ecosystem ? { ecosystem } : {}),
          ...(href ? { href } : {}),
          ...(ctaLabel ? { ctaLabel } : {}),
        };
      },
    );
  }

  return Object.keys(out).length > 0 ? out : undefined;
};

const parseMetadataExtensions = (
  raw: Record<string, unknown>,
): Pick<
  IPluginManifest,
  'category' | 'ecosystems' | 'tags' | 'permissions' | 'contributes'
> => {
  let category: PluginCategory | undefined;
  if (raw.category !== undefined) {
    if (
      typeof raw.category !== 'string' ||
      !PLUGIN_CATEGORIES.includes(raw.category as PluginCategory)
    ) {
      throw new Error(
        `Manifest "category" must be one of: ${PLUGIN_CATEGORIES.join(', ')}`,
      );
    }
    category = raw.category as PluginCategory;
  }

  const ecosystems = parseStringIdList(
    raw.ecosystems,
    'ecosystems',
    ECOSYSTEM_ID_REGEX,
    12,
    32,
  );
  const tags = parseStringIdList(raw.tags, 'tags', null, 16, 32);

  let permissions: PluginPermission[] | undefined;
  if (raw.permissions !== undefined) {
    if (
      !Array.isArray(raw.permissions) ||
      raw.permissions.length > MAX_PERMISSIONS
    ) {
      throw new Error(
        `Manifest "permissions" must be an array of <= ${MAX_PERMISSIONS} valid permissions`,
      );
    }
    permissions = [];
    for (const item of raw.permissions) {
      if (
        typeof item !== 'string' ||
        !PLUGIN_PERMISSIONS.includes(item as PluginPermission)
      ) {
        throw new Error(`Unsupported plugin permission "${String(item)}"`);
      }
      if (!permissions.includes(item as PluginPermission)) {
        permissions.push(item as PluginPermission);
      }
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
};

const normalizeCapabilities = (
  rawCaps: unknown,
  fallbackCap: PluginCapability,
): PluginCapability[] => {
  if (rawCaps === undefined) return [fallbackCap];
  if (!Array.isArray(rawCaps) || rawCaps.length === 0) {
    return [fallbackCap];
  }
  const out: PluginCapability[] = [];
  for (const item of rawCaps.slice(0, MAX_CAPABILITIES)) {
    if (
      typeof item === 'string' &&
      PLUGIN_CAPABILITIES.includes(item as PluginCapability) &&
      !out.includes(item as PluginCapability)
    ) {
      out.push(item as PluginCapability);
    }
  }
  return out.length > 0 ? out : [fallbackCap];
};

const parseEntryObject = (rawEntry: unknown): IPluginEntryPoint | undefined => {
  if (rawEntry === undefined) return undefined;
  if (!isRecord(rawEntry)) {
    throw new Error('Manifest "entry" must be an object');
  }
  assertSafeKeys(rawEntry, new Set(['kind', 'file']), 'entry');
  const kindRaw = rawEntry.kind;
  if (
    typeof kindRaw !== 'string' ||
    !ENTRY_KINDS.has(kindRaw as PluginEntryKind)
  ) {
    throw new Error(`Unsupported plugin entry kind "${String(kindRaw)}"`);
  }
  const kind = kindRaw as PluginEntryKind;
  if (
    rawEntry.file === undefined ||
    rawEntry.file === null ||
    rawEntry.file === ''
  ) {
    return { kind, file: null };
  }
  return {
    kind,
    file: sanitizeRelativeAssetRef(rawEntry.file, 'entry.file'),
  };
};

const validateCoreManifest = (
  raw: unknown,
  allowedKeys: ReadonlySet<string>,
): IPluginManifest => {
  if (!isRecord(raw)) {
    throw new Error('Plugin manifest must be a JSON object');
  }
  assertSafeKeys(raw, allowedKeys, 'manifest');

  if (typeof raw.id !== 'string' || !PLUGIN_ID_REGEX.test(raw.id)) {
    throw new Error('Manifest "id" must match ^[a-z0-9][a-z0-9._-]{0,63}$');
  }
  if (
    typeof raw.name !== 'string' ||
    raw.name.trim() === '' ||
    raw.name.trim().length > 80
  ) {
    throw new Error('Manifest "name" must be a non-empty string (<= 80 chars)');
  }
  if (typeof raw.version !== 'string' || !SEMVER_REGEX.test(raw.version)) {
    throw new Error('Manifest "version" must be valid semver');
  }
  if (raw.apiVersion !== PLUGIN_API_VERSION) {
    throw new Error(
      `Manifest "apiVersion" must be ${PLUGIN_API_VERSION} (got ${String(raw.apiVersion)})`,
    );
  }
  if (
    !Array.isArray(raw.capabilities) ||
    raw.capabilities.length === 0 ||
    raw.capabilities.length > MAX_CAPABILITIES
  ) {
    throw new Error(
      `Manifest "capabilities" must contain 1..${MAX_CAPABILITIES} valid capabilities`,
    );
  }
  const capabilities: PluginCapability[] = [];
  for (const item of raw.capabilities) {
    if (
      typeof item !== 'string' ||
      !PLUGIN_CAPABILITIES.includes(item as PluginCapability)
    ) {
      throw new Error(`Unsupported plugin capability "${String(item)}"`);
    }
    if (!capabilities.includes(item as PluginCapability)) {
      capabilities.push(item as PluginCapability);
    }
  }

  const homepage = extractSafeHomepage(raw.homepage);
  const settingsSchema = parseSchemaFieldsArray(raw.settingsSchema);
  const description = optionalText(raw.description, 'description', 400);
  const author = optionalText(raw.author, 'author', 120);
  const minAppVersion = optionalText(raw.minAppVersion, 'minAppVersion', 32);
  const entry =
    allowedKeys === STRUCTURED_MANIFEST_KEYS
      ? parseEntryObject(raw.entry)
      : undefined;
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
    ...extensions,
    capabilities,
    ...(minAppVersion ? { minAppVersion } : {}),
    settingsSchema,
  };
};

export function validatePluginManifest(raw: unknown): IPluginManifest {
  return validateCoreManifest(raw, MANIFEST_KEYS);
}

export function normalizeStandardPluginManifest(
  format: PluginManifestFormat,
  raw: unknown,
  fallbackId?: string,
): IPluginManifest {
  if (!isRecord(raw)) {
    throw new Error('Plugin manifest must be a JSON object');
  }
  assertNoForbiddenKeysDeep(raw, format);

  if (format === 'pkgsteward.plugin.json') {
    return {
      ...validatePluginManifest(raw),
      format,
      entry: { kind: 'none', file: null },
    };
  }

  if (format === 'manifest.json') {
    const isStructuredV1 =
      raw.$schema !== undefined ||
      (raw.apiVersion === PLUGIN_API_VERSION &&
        Array.isArray(raw.capabilities) &&
        typeof raw.id === 'string' &&
        typeof raw.name === 'string' &&
        typeof raw.version === 'string');
    if (isStructuredV1) {
      const strict = validateCoreManifest(raw, STRUCTURED_MANIFEST_KEYS);
      return {
        ...strict,
        format,
        entry: strict.entry ?? { kind: 'none', file: null },
      };
    }
  }

  if (format === 'project.json') {
    const explicitTitle =
      optionalText(raw.title, 'title', 80) ??
      optionalText(raw.name, 'name', 80);
    const title = explicitTitle ?? fallbackId ?? 'custom-plugin';
    const id =
      typeof raw.id === 'string' && PLUGIN_ID_REGEX.test(raw.id)
        ? raw.id
        : slugifyPluginId(fallbackId || explicitTitle || title);
    const version =
      typeof raw.version === 'string' && SEMVER_REGEX.test(raw.version.trim())
        ? raw.version.trim()
        : '1.0.0';
    const typeLower =
      typeof raw.type === 'string' ? raw.type.trim().toLowerCase() : 'web';
    let entry: IPluginEntryPoint = { kind: 'none', file: null };
    if (typeof raw.file === 'string' && raw.file.trim() !== '') {
      const safeFile = sanitizeRelativeAssetRef(raw.file, 'file');
      const inferred = inferEntryKindFromFile(safeFile);
      const kind: PluginEntryKind =
        typeLower === 'video'
          ? 'media-video'
          : typeLower === 'image' || typeLower === 'scene'
            ? inferred === 'none'
              ? 'media-image'
              : inferred
            : inferred !== 'none'
              ? inferred
              : 'web-sandbox';
      entry = { kind, file: safeFile };
    }

    const settingsSchema: IPluginSettingFieldSchema[] = [];
    if (isRecord(raw.general) && isRecord(raw.general.properties)) {
      const propKeys = Object.getOwnPropertyNames(raw.general.properties).slice(
        0,
        MAX_SCHEMA_FIELDS,
      );
      for (const propKey of propKeys) {
        if (!FIELD_KEY_REGEX.test(propKey) || FORBIDDEN_KEYS.has(propKey)) {
          continue;
        }
        const propDef = raw.general.properties[propKey];
        if (!isRecord(propDef)) continue;
        const propType = (
          typeof propDef.type === 'string' ? propDef.type : 'text'
        ).toLowerCase();
        const label = optionalText(propDef.text, 'text', 100) ?? propKey;
        const val = propDef.value;
        if (propType === 'bool' || typeof val === 'boolean') {
          settingsSchema.push({
            key: propKey,
            label,
            type: 'boolean',
            defaultValue: Boolean(val),
          });
        } else if (propType === 'slider' || typeof val === 'number') {
          settingsSchema.push({
            key: propKey,
            label,
            type: 'number',
            defaultValue:
              typeof val === 'number' && Number.isFinite(val) ? val : 0,
          });
        } else {
          settingsSchema.push({
            key: propKey,
            label,
            type: 'string',
            defaultValue: typeof val === 'string' ? val.slice(0, 200) : '',
          });
        }
      }
    }

    const description = optionalText(raw.description, 'description', 400);
    const author = extractAuthorText(raw.author);
    return {
      id,
      name: title,
      version,
      apiVersion: PLUGIN_API_VERSION,
      format,
      entry,
      ...(description ? { description } : {}),
      ...(author ? { author } : {}),
      capabilities: ['live-wallpaper'],
      settingsSchema,
    };
  }

  if (format === 'package.json') {
    const rawName = optionalText(raw.name, 'name', 100);
    if (!rawName) {
      throw new Error('package.json manifest requires a "name" field');
    }
    const id = slugifyPluginId(rawName);
    const pkgMeta = isRecord(raw.pkgsteward) ? raw.pkgsteward : {};
    const displayName =
      optionalText(pkgMeta.name, 'pkgsteward.name', 80) ??
      optionalText(raw.displayName, 'displayName', 80) ??
      rawName;
    const versionRaw = optionalText(raw.version, 'version', 64) ?? '1.0.0';
    if (!SEMVER_REGEX.test(versionRaw)) {
      throw new Error('Manifest "version" must be valid semver');
    }

    let entry: IPluginEntryPoint = parseEntryObject(pkgMeta.entry) ?? {
      kind: 'none',
      file: null,
    };
    if (entry.kind === 'none') {
      const candidateFile =
        typeof pkgMeta.file === 'string'
          ? pkgMeta.file
          : typeof raw.main === 'string'
            ? raw.main
            : typeof raw.style === 'string'
              ? raw.style
              : undefined;
      if (candidateFile && candidateFile.trim() !== '') {
        const safeFile = sanitizeRelativeAssetRef(candidateFile, 'main');
        const kind = inferEntryKindFromFile(safeFile);
        if (kind !== 'none') {
          entry = { kind, file: safeFile };
        }
      }
    }

    const defaultCap: PluginCapability =
      entry.kind === 'web-sandbox' ||
      entry.kind === 'media-image' ||
      entry.kind === 'media-video' ||
      entry.kind === 'builtin-wallpaper'
        ? 'live-wallpaper'
        : entry.kind === 'css-theme'
          ? 'theme-preset'
          : 'dashboard-widget';

    const capabilities = normalizeCapabilities(
      pkgMeta.capabilities ?? raw.keywords,
      defaultCap,
    );
    const description = optionalText(raw.description, 'description', 400);
    const author = extractAuthorText(raw.author);
    const homepage = extractSafeHomepage(raw.homepage);
    const settingsSchema = parseSchemaFieldsArray(pkgMeta.settingsSchema);
    const extensions = parseMetadataExtensions(pkgMeta);

    return {
      id:
        typeof pkgMeta.id === 'string' && PLUGIN_ID_REGEX.test(pkgMeta.id)
          ? pkgMeta.id
          : id,
      name: displayName.slice(0, 80),
      version: versionRaw,
      apiVersion: PLUGIN_API_VERSION,
      format,
      entry,
      ...(description ? { description } : {}),
      ...(author ? { author } : {}),
      ...(homepage ? { homepage } : {}),
      ...extensions,
      capabilities,
      settingsSchema,
    };
  }

  // Flexible manifest.json (Web App / Browser / Obsidian / Generic Plugin)
  if (raw.apiVersion !== undefined && raw.apiVersion !== PLUGIN_API_VERSION) {
    const versionText =
      typeof raw.apiVersion === 'number' || typeof raw.apiVersion === 'string'
        ? String(raw.apiVersion)
        : typeof raw.apiVersion;
    throw new Error(
      `Manifest "apiVersion" must be ${PLUGIN_API_VERSION} (got ${versionText})`,
    );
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
    const fileCandidate =
      typeof raw.file === 'string'
        ? raw.file
        : typeof raw.main === 'string'
          ? raw.main
          : typeof raw.start_url === 'string'
            ? raw.start_url
            : undefined;
    if (fileCandidate && fileCandidate.trim() !== '') {
      const safeFile = sanitizeRelativeAssetRef(fileCandidate, 'main');
      const kind = inferEntryKindFromFile(safeFile);
      if (kind !== 'none') {
        entry = { kind, file: safeFile };
      }
    }
  }

  const defaultCap: PluginCapability =
    entry.kind === 'web-sandbox' ||
    entry.kind === 'media-image' ||
    entry.kind === 'media-video' ||
    entry.kind === 'builtin-wallpaper'
      ? 'live-wallpaper'
      : entry.kind === 'css-theme'
        ? 'theme-preset'
        : 'dashboard-widget';

  const capabilities = normalizeCapabilities(raw.capabilities, defaultCap);
  const settingsSchema = parseSchemaFieldsArray(raw.settingsSchema);
  const description = optionalText(raw.description, 'description', 400);
  const author = extractAuthorText(raw.author);
  const homepage = extractSafeHomepage(raw.homepage);
  const minAppVersion = optionalText(raw.minAppVersion, 'minAppVersion', 32);
  const extensions = parseMetadataExtensions(raw);

  return {
    id,
    name: name.slice(0, 80),
    version,
    apiVersion: PLUGIN_API_VERSION,
    format,
    entry,
    ...(description ? { description } : {}),
    ...(author ? { author } : {}),
    ...(homepage ? { homepage } : {}),
    ...extensions,
    capabilities,
    ...(minAppVersion ? { minAppVersion } : {}),
    settingsSchema,
  };
}
