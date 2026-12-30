import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PKGSTEWARD_DEFAULTS } from '@/config/pkgsteward-defaults';
import {
  findWorkspaceSiblingPluginsDir,
  resolvePluginsHarnessDir,
} from '@/config/settings/plugins-harness';
import type { IPluginManifest } from '@/core/plugins/plugin-catalog.types';
import { PLUGIN_API_VERSION } from '@/core/plugins/plugin-catalog.types';
import {
  loadBundledHarnessCatalog,
  PLUGIN_INSTALL_MARKER_FILE,
  syncPreinstalledCatalogPlugins,
} from '@/plugins/catalog/plugin-harness-catalog';
import { comparePluginSemver } from '@/plugins/validation/plugin-manifest.validator';

export const DEFAULT_WALLPAPER_PLUGIN_ID = 'wallpaper-engine';

export const PREINSTALLED_WALLPAPER_VERSION = '1.1.0';

export const WALLPAPER_INSTALL_MARKER_FILE = PLUGIN_INSTALL_MARKER_FILE;

function buildFallbackManifestFilePayload(): Record<string, unknown> {
  return {
    $schema: 'pkgsteward-plugin-v1',
    id: DEFAULT_WALLPAPER_PLUGIN_ID,
    name: 'Live Wallpaper Engine',
    version: PREINSTALLED_WALLPAPER_VERSION,
    apiVersion: PLUGIN_API_VERSION,
    description:
      'Decoupled canvas shaders (Aurora, Particles, Waves, Matrix, Mesh) and custom image/video wallpaper engine.',
    author: 'PkgSteward',
    category: 'appearance',
    ecosystems: ['multi'],
    capabilities: ['live-wallpaper'],
    permissions: ['ui-sandbox'],
    entry: { kind: 'builtin-wallpaper', file: null },
    settingsSchema: buildPreinstalledWallpaperManifest().settingsSchema,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function isStockUpgradeableFallbackManifest(
  manifestPath: string,
  markerPath: string,
): Promise<boolean> {
  try {
    const [markerRaw, manifestRaw] = await Promise.all([
      readFile(markerPath, 'utf8'),
      readFile(manifestPath, 'utf8'),
    ]);
    const marker = JSON.parse(markerRaw.replace(/^\uFEFF/, '')) as unknown;
    if (
      !isRecord(marker) ||
      (marker.preinstalled !== true && marker.sourceKind !== 'preinstalled')
    ) {
      return false;
    }

    const manifest = JSON.parse(manifestRaw.replace(/^\uFEFF/, '')) as unknown;
    if (!isRecord(manifest)) return false;
    if (
      manifest.id !== DEFAULT_WALLPAPER_PLUGIN_ID ||
      manifest.author !== 'PkgSteward' ||
      typeof manifest.version !== 'string'
    ) {
      return false;
    }
    return (
      comparePluginSemver(manifest.version, PREINSTALLED_WALLPAPER_VERSION) < 0
    );
  } catch {
    return false;
  }
}

export function buildPreinstalledWallpaperManifest(): IPluginManifest {
  const wpBounds = PKGSTEWARD_DEFAULTS.settingsLimits.wallpaperBounds;
  return {
    id: DEFAULT_WALLPAPER_PLUGIN_ID,
    name: 'Live Wallpaper Engine',
    version: PREINSTALLED_WALLPAPER_VERSION,
    apiVersion: PLUGIN_API_VERSION,
    format: 'manifest.json',
    entry: { kind: 'builtin-wallpaper', file: null },
    description:
      'Decoupled canvas shaders (Aurora, Particles, Waves, Matrix, Mesh) and custom image/video wallpaper engine.',
    author: 'PkgSteward',
    category: 'appearance',
    ecosystems: ['multi'],
    capabilities: ['live-wallpaper'],
    permissions: ['ui-sandbox'],
    settingsSchema: [
      {
        key: 'mode',
        label: 'Wallpaper Mode',
        type: 'string',
        defaultValue: 'off',
        description:
          'off, aurora, particles, waves, matrix, mesh, image, or video',
        options: [
          { value: 'off', label: 'Off' },
          { value: 'aurora', label: 'Aurora' },
          { value: 'particles', label: 'Particles' },
          { value: 'waves', label: 'Waves' },
          { value: 'matrix', label: 'Matrix' },
          { value: 'mesh', label: 'Mesh' },
          { value: 'image', label: 'Image' },
          { value: 'video', label: 'Video' },
        ],
      },
      {
        key: 'mediaSource',
        label: 'Custom Media Source',
        type: 'string',
        defaultValue: 'local',
        description: 'local or url',
        options: [
          { value: 'local', label: 'Local Upload' },
          { value: 'url', label: 'HTTPS URL' },
        ],
      },
      {
        key: 'mediaUrl',
        label: 'Image / Video URL',
        type: 'string',
        defaultValue: '',
        format: 'https-url',
      },
      {
        key: 'mediaAsset',
        label: 'Uploaded Local Media Asset',
        type: 'string',
        defaultValue: '',
        format: 'path',
      },
      {
        key: 'blurPx',
        label: 'Backdrop Blur',
        type: 'number',
        defaultValue: 0,
        min: wpBounds.blurPx.min,
        max: wpBounds.blurPx.max,
        integer: true,
        unit: 'px',
      },
      {
        key: 'dimOpacity',
        label: 'Background Dim',
        type: 'number',
        defaultValue: 30,
        min: wpBounds.dimOpacity.min,
        max: wpBounds.dimOpacity.max,
        integer: true,
        unit: '%',
      },
      {
        key: 'surfaceOpacity',
        label: 'Card Surface Opacity',
        type: 'number',
        defaultValue: 86,
        min: wpBounds.surfaceOpacity.min,
        max: wpBounds.surfaceOpacity.max,
        integer: true,
        unit: '%',
      },
      {
        key: 'speed',
        label: 'Animation Speed',
        type: 'number',
        defaultValue: 100,
        min: wpBounds.speed.min,
        max: wpBounds.speed.max,
        integer: true,
        unit: '%',
      },
      {
        key: 'pauseWhenHidden',
        label: 'Pause When Window Hidden',
        type: 'boolean',
        defaultValue: true,
      },
    ],
  };
}

export async function ensurePreinstalledWallpaperPlugin(
  pluginsDir: string,
  removedPreinstalled: readonly string[],
  harnessDir?: string | null,
): Promise<void> {
  const resolvedHarness =
    harnessDir !== undefined
      ? harnessDir
      : resolvePluginsHarnessDir({
          siblingFallbackDir: findWorkspaceSiblingPluginsDir(__dirname),
        });

  if (resolvedHarness) {
    const loaded = await loadBundledHarnessCatalog(resolvedHarness);
    if (loaded.packages.some((p) => p.id === DEFAULT_WALLPAPER_PLUGIN_ID)) {
      await syncPreinstalledCatalogPlugins({
        harnessDir: resolvedHarness,
        pluginsDir,
        removedPreinstalled,
      });
      return;
    }
  }

  if (removedPreinstalled.includes(DEFAULT_WALLPAPER_PLUGIN_ID)) {
    return;
  }

  const pluginFolder = join(pluginsDir, DEFAULT_WALLPAPER_PLUGIN_ID);
  const manifestPath = join(pluginFolder, 'manifest.json');
  const markerPath = join(pluginFolder, WALLPAPER_INSTALL_MARKER_FILE);

  try {
    await stat(manifestPath);
    if (await isStockUpgradeableFallbackManifest(manifestPath, markerPath)) {
      await writeFile(
        manifestPath,
        `${JSON.stringify(buildFallbackManifestFilePayload(), null, 2)}\n`,
        'utf8',
      );
    }
    return;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      return;
    }
  }

  await mkdir(pluginFolder, { recursive: true });
  await writeFile(
    manifestPath,
    `${JSON.stringify(buildFallbackManifestFilePayload(), null, 2)}\n`,
    'utf8',
  );
  await writeFile(
    markerPath,
    `${JSON.stringify(
      {
        preinstalled: true,
        sourceKind: 'preinstalled',
        installedAt: new Date().toISOString(),
      },
      null,
      2,
    )}\n`,
    'utf8',
  );
}
