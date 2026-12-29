import { createHash, randomUUID } from 'node:crypto';
import {
  lstat,
  mkdir,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { extname, join } from 'node:path';
import { ValidationException } from '@/common/exceptions/app.exception';
import {
  isSameOrInside,
  toComparable,
  toPathPlatform,
  type PathPlatform,
} from '@/common/utils/path.util';
import { DEFAULT_RECOVERY_CONFIG } from '@/config/settings/recovery-config';
import {
  DEFAULT_WALLPAPER_PLUGIN_ID,
  ensurePreinstalledWallpaperPlugin,
} from '@/plugins/catalog/preinstalled-wallpaper';
import { MAX_PLUGIN_ARCHIVE_BYTES } from '@/plugins/storage/safe-archive.util';

export const PLUGIN_IMAGE_EXTS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.avif',
]);
export const PLUGIN_VIDEO_EXTS = new Set(['.mp4', '.webm', '.ogg']);

export function hasMatchingMediaMagic(
  fileName: string,
  buffer: unknown,
): boolean {
  if (typeof buffer !== 'object' || !Buffer.isBuffer(buffer)) return false;
  const ext = extname(fileName).toLowerCase();
  if (ext === '.png') {
    return (
      buffer.length >= 8 &&
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47
    );
  }
  if (ext === '.jpg' || ext === '.jpeg') {
    return (
      buffer.length >= 3 &&
      buffer[0] === 0xff &&
      buffer[1] === 0xd8 &&
      buffer[2] === 0xff
    );
  }
  if (ext === '.gif') {
    return (
      buffer.length >= 6 &&
      (buffer.subarray(0, 6).toString('ascii') === 'GIF87a' ||
        buffer.subarray(0, 6).toString('ascii') === 'GIF89a')
    );
  }
  if (ext === '.webp') {
    return (
      buffer.length >= 12 &&
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  if (ext === '.webm') {
    return (
      buffer.length >= 4 &&
      buffer[0] === 0x1a &&
      buffer[1] === 0x45 &&
      buffer[2] === 0xdf &&
      buffer[3] === 0xa3
    );
  }
  if (ext === '.mp4' || ext === '.avif') {
    return (
      buffer.length >= 12 && buffer.subarray(4, 8).toString('ascii') === 'ftyp'
    );
  }
  if (ext === '.ogg') {
    return (
      buffer.length >= 4 && buffer.subarray(0, 4).toString('ascii') === 'OggS'
    );
  }
  if (ext === '.svg') {
    const head = buffer.subarray(0, 512).toString('utf8').toLowerCase();
    return head.includes('<svg') && !head.includes('<script');
  }
  return false;
}

/**
 * Validates that both wallpaper-engine and its assets/ child are non-symlink
 * directories whose realpaths remain strictly inside pluginsDir.
 */
export async function resolveSafeWallpaperAssetsDir(
  pluginsDir: string,
  platform: PathPlatform = toPathPlatform(),
  createIfMissing = false,
): Promise<string> {
  const pluginsReal = await realpath(pluginsDir);
  const pluginsComparable = toComparable(pluginsReal, platform);
  const wallpaperDir = join(pluginsDir, DEFAULT_WALLPAPER_PLUGIN_ID);
  const assetsDir = join(wallpaperDir, 'assets');

  if (createIfMissing) {
    const existingWp = await lstat(wallpaperDir).catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    });
    if (
      existingWp &&
      (existingWp.isSymbolicLink() || !existingWp.isDirectory())
    ) {
      throw new ValidationException(
        'Wallpaper plugin directory must be a non-symlink directory',
      );
    }
    if (!existingWp) {
      await mkdir(wallpaperDir, { recursive: true });
    }
  }

  const wpStat = await lstat(wallpaperDir);
  if (wpStat.isSymbolicLink() || !wpStat.isDirectory()) {
    throw new ValidationException(
      'Wallpaper plugin directory must be a non-symlink directory',
    );
  }
  const wpReal = await realpath(wallpaperDir);
  const wpComparable = toComparable(wpReal, platform);
  if (
    wpComparable === pluginsComparable ||
    !isSameOrInside(wpComparable, pluginsComparable, platform)
  ) {
    throw new ValidationException(
      'Wallpaper plugin directory resolves outside plugins directory',
    );
  }

  if (createIfMissing) {
    const existingAssets = await lstat(assetsDir).catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    });
    if (
      existingAssets &&
      (existingAssets.isSymbolicLink() || !existingAssets.isDirectory())
    ) {
      throw new ValidationException(
        'Wallpaper assets directory must be a non-symlink directory',
      );
    }
    if (!existingAssets) {
      await mkdir(assetsDir, { recursive: true });
    }
  }

  const assetsStat = await lstat(assetsDir);
  if (assetsStat.isSymbolicLink() || !assetsStat.isDirectory()) {
    throw new ValidationException(
      'Wallpaper assets directory must be a non-symlink directory',
    );
  }
  const assetsReal = await realpath(assetsDir);
  const assetsComparable = toComparable(assetsReal, platform);
  if (
    assetsComparable === wpComparable ||
    !isSameOrInside(assetsComparable, wpComparable, platform)
  ) {
    throw new ValidationException(
      'Wallpaper assets directory resolves outside wallpaper plugin directory',
    );
  }
  return assetsReal;
}

export async function saveWallpaperMediaFile(
  pluginsDir: string,
  fileName: string,
  buffer: Buffer,
  harnessDir?: string | null,
  maxBackupBytes: number = DEFAULT_RECOVERY_CONFIG.pluginTrashMaxBytes,
): Promise<{
  assetPath: string;
  mediaType: 'image' | 'video';
  fileName: string;
  contentSha256: string;
  replacedFiles: Array<{ fileName: string; bytes: Buffer }>;
}> {
  if (typeof buffer !== 'object' || !Buffer.isBuffer(buffer)) {
    throw new ValidationException('Wallpaper media file must be a Buffer');
  }
  if (buffer.length === 0) {
    throw new ValidationException('Wallpaper media file is empty');
  }
  if (buffer.length > MAX_PLUGIN_ARCHIVE_BYTES) {
    throw new ValidationException(
      `Wallpaper media exceeds ${MAX_PLUGIN_ARCHIVE_BYTES} bytes`,
    );
  }
  const ext = extname(fileName.trim()).toLowerCase();
  const isImage = PLUGIN_IMAGE_EXTS.has(ext);
  const isVideo = PLUGIN_VIDEO_EXTS.has(ext);
  if (!isImage && !isVideo) {
    throw new ValidationException(
      `Unsupported wallpaper media extension "${ext}"`,
    );
  }
  if (!hasMatchingMediaMagic(fileName, buffer)) {
    throw new ValidationException(
      `File content does not match "${ext}" media format`,
    );
  }

  await ensurePreinstalledWallpaperPlugin(pluginsDir, [], harnessDir);

  const assetsDir = await resolveSafeWallpaperAssetsDir(
    pluginsDir,
    toPathPlatform(),
    true,
  );
  const safeFile = `custom-wallpaper${ext}`;
  const targetFile = join(assetsDir, safeFile);

  // Capture & clean older custom-wallpaper.* files before saving the new one
  const existing = await readdir(assetsDir).catch(() => []);
  const replacedFiles: Array<{ fileName: string; bytes: Buffer }> = [];
  let capturedBytes = 0;
  let captureOverflow = false;
  for (const oldFile of existing) {
    if (oldFile.startsWith('custom-wallpaper')) {
      const oldPath = join(assetsDir, oldFile);
      const oldStat = await lstat(oldPath).catch(() => null);
      if (oldStat?.isSymbolicLink()) {
        throw new ValidationException(
          `Wallpaper entry "${oldFile}" must not be a symbolic link`,
        );
      }
      if (oldStat?.isFile() && !captureOverflow) {
        try {
          capturedBytes += oldStat.size;
          if (capturedBytes <= maxBackupBytes) {
            replacedFiles.push({
              fileName: oldFile,
              bytes: await readFile(oldPath),
            });
          } else {
            replacedFiles.length = 0;
            captureOverflow = true;
          }
        } catch {
          // Best-effort snapshot for optional rollback trash.
        }
      }
      await rm(oldPath, { force: true });
    }
  }
  const existingTarget = await lstat(targetFile).catch(() => null);
  if (existingTarget?.isSymbolicLink()) {
    throw new ValidationException(
      'Wallpaper destination file must not be a symbolic link',
    );
  }
  const tempTarget = `${targetFile}.${randomUUID()}.tmp`;
  try {
    await writeFile(tempTarget, buffer, { flag: 'wx' });
    await rename(tempTarget, targetFile);
  } finally {
    await unlink(tempTarget).catch(() => undefined);
  }

  return {
    assetPath: `assets/${safeFile}`,
    mediaType: isVideo ? 'video' : 'image',
    fileName: safeFile,
    contentSha256: createHash('sha256').update(buffer).digest('hex'),
    replacedFiles: captureOverflow ? [] : replacedFiles,
  };
}

export async function readSafePluginAssetBytes(
  filePath: string,
): Promise<Buffer> {
  return readFile(filePath);
}
