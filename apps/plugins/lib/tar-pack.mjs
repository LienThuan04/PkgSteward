import { lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, join, relative } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { INSTALL_MARKER_FILE_NAME, PLUGIN_HARNESS_LIMITS } from './data-dir.mjs';

export const MAX_PLUGIN_ARCHIVE_BYTES = PLUGIN_HARNESS_LIMITS.maxArchiveCompressedBytes;
export const MAX_PLUGIN_UNCOMPRESSED_BYTES = PLUGIN_HARNESS_LIMITS.maxArchiveExtractedBytes;
export const MAX_PLUGIN_FILES = PLUGIN_HARNESS_LIMITS.maxArchiveEntries;

const WINDOWS_RESERVED_BASENAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

const IGNORED_NAMES = new Set([
  '.git',
  '.svn',
  'node_modules',
  '.ds_store',
  'thumbs.db',
  INSTALL_MARKER_FILE_NAME,
]);

export function sanitizeArchiveEntryPath(rawPath) {
  if (typeof rawPath !== 'string' || rawPath.includes('\0')) {
    throw new Error('Archive entry path is empty or contains null byte');
  }
  const normalized = rawPath.replace(/\\/g, '/').replace(/\/+$/g, '').trim();
  if (!normalized || normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) {
    throw new Error(`Unsafe archive path: "${rawPath}"`);
  }
  const parts = normalized.split('/');
  const clean = [];
  for (let i = 0; i < parts.length; i += 1) {
    const seg = parts[i];
    if (seg === '' || (seg === '.' && i === 0)) continue;
    if (seg === '.' || seg === '..' || seg.includes(':') || /[. ]$/.test(seg) || WINDOWS_RESERVED_BASENAMES.test(seg)) {
      throw new Error(`Forbidden path segment in archive: "${rawPath}"`);
    }
    clean.push(seg);
  }
  if (clean.length === 0) {
    throw new Error(`Invalid archive entry path: "${rawPath}"`);
  }
  return clean.join('/');
}

function writeTarOctal(buf, offset, length, value) {
  const octal = Math.max(0, Math.floor(value)).toString(8).padStart(length - 1, '0');
  buf.write(`${octal.slice(-(length - 1))}\0`, offset, length, 'utf8');
}

function buildUstarHeader(name, size, typeflag = '0') {
  const header = Buffer.alloc(512, 0);
  let baseName = name;
  let prefix = '';

  const fullByteLen = Buffer.byteLength(name, 'utf8');
  if (fullByteLen > 100) {
    const slashIdx = name.lastIndexOf('/');
    if (slashIdx <= 0) {
      throw new Error(`Archive path exceeds 100-byte USTAR name limit: "${name}"`);
    }
    prefix = name.slice(0, slashIdx);
    baseName = name.slice(slashIdx + 1);
    if (Buffer.byteLength(prefix, 'utf8') > 155 || Buffer.byteLength(baseName, 'utf8') > 100) {
      throw new Error(`Archive path exceeds USTAR prefix+name limits: "${name}"`);
    }
  }

  header.write(baseName, 0, 100, 'utf8');
  writeTarOctal(header, 100, 8, typeflag === '5' ? 0o755 : 0o644);
  writeTarOctal(header, 108, 8, 0);
  writeTarOctal(header, 116, 8, 0);
  writeTarOctal(header, 124, 12, size);
  writeTarOctal(header, 136, 12, Math.floor(Date.now() / 1000));
  header.fill(0x20, 148, 156);
  header.write(typeflag, 156, 1, 'ascii');
  header.write('ustar\0', 257, 6, 'ascii');
  header.write('00', 263, 2, 'ascii');
  if (prefix) {
    header.write(prefix, 345, 155, 'utf8');
  }

  let checksum = 0;
  for (let i = 0; i < 512; i += 1) {
    checksum += header[i];
  }
  const checkOct = checksum.toString(8).padStart(6, '0');
  header.write(`${checkOct}\0 `, 148, 8, 'ascii');
  return header;
}

export function packFilesToTgzBuffer(files) {
  if (!Array.isArray(files) || files.length === 0) {
    throw new Error('Cannot create empty plugin archive');
  }
  if (files.length > MAX_PLUGIN_FILES) {
    throw new Error(`Plugin exceeds maximum of ${MAX_PLUGIN_FILES} files`);
  }

  const chunks = [];
  let totalBytes = 0;
  for (const file of files) {
    const cleanPath = sanitizeArchiveEntryPath(file.relativePath);
    const content = Buffer.isBuffer(file.content) ? file.content : Buffer.from(file.content, 'utf8');
    totalBytes += content.length;
    if (totalBytes > MAX_PLUGIN_UNCOMPRESSED_BYTES) {
      throw new Error(`Plugin uncompressed size exceeds ${MAX_PLUGIN_UNCOMPRESSED_BYTES} bytes`);
    }
    chunks.push(buildUstarHeader(cleanPath, content.length, '0'));
    chunks.push(content);
    const rem = content.length % 512;
    if (rem > 0) {
      chunks.push(Buffer.alloc(512 - rem, 0));
    }
  }
  chunks.push(Buffer.alloc(1024, 0));

  const tgz = gzipSync(Buffer.concat(chunks), { level: 9 });
  if (tgz.length > MAX_PLUGIN_ARCHIVE_BYTES) {
    throw new Error(`Compressed archive exceeds ${MAX_PLUGIN_ARCHIVE_BYTES} bytes`);
  }
  return tgz;
}

export function collectDirectoryFiles(dirPath, options = {}) {
  const maxFiles = options.maxFiles ?? MAX_PLUGIN_FILES;
  const maxBytes = options.maxBytes ?? MAX_PLUGIN_UNCOMPRESSED_BYTES;

  const dirStat = lstatSync(dirPath);
  if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
    throw new Error(`Plugin folder must be a real non-symlink directory: "${dirPath}"`);
  }
  const rootReal = realpathSync(dirPath);
  const files = [];
  let totalBytes = 0;

  function walk(currentDir, prefix) {
    const entries = readdirSync(currentDir, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name, 'en'),
    );
    for (const entry of entries) {
      if (IGNORED_NAMES.has(entry.name.toLowerCase())) continue;
      const absPath = join(currentDir, entry.name);
      const st = lstatSync(absPath);
      if (st.isSymbolicLink()) {
        throw new Error(`Forbidden symbolic link inside plugin package: "${prefix ? `${prefix}/` : ''}${entry.name}"`);
      }
      const realEntry = realpathSync(absPath);
      const baseCmp = process.platform === 'win32' ? rootReal.toLowerCase() : rootReal;
      const entryCmp = process.platform === 'win32' ? realEntry.toLowerCase() : realEntry;
      const relCheck = relative(baseCmp, entryCmp);
      if (!relCheck || relCheck.split(/[\\/]/)[0] === '..' || isAbsolute(relCheck)) {
        throw new Error(`Plugin entry resolves outside package directory: "${prefix ? `${prefix}/` : ''}${entry.name}"`);
      }
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (st.isDirectory()) {
        walk(realEntry, rel);
        continue;
      }
      if (!st.isFile()) {
        throw new Error(`Unsupported non-regular file inside plugin package: "${rel}"`);
      }
      if (files.length >= maxFiles) {
        throw new Error(`Plugin directory exceeds maximum of ${maxFiles} files`);
      }
      totalBytes += st.size;
      if (totalBytes > maxBytes) {
        throw new Error(`Plugin directory exceeds uncompressed limit of ${maxBytes} bytes`);
      }
      const content = readFileSync(realEntry);
      totalBytes = totalBytes - st.size + content.length;
      if (totalBytes > maxBytes) {
        throw new Error(`Plugin directory exceeds uncompressed limit of ${maxBytes} bytes`);
      }
      files.push({
        relativePath: sanitizeArchiveEntryPath(rel),
        content,
      });
    }
  }

  walk(rootReal, '');
  return { rootReal, files, totalBytes };
}

export function packDirectoryToTgzBuffer(dirPath, options = {}) {
  const { files, totalBytes } = collectDirectoryFiles(dirPath, options);
  const buffer = packFilesToTgzBuffer(files);
  return { buffer, files, totalBytes };
}

function readTarOctal(buf) {
  const str = buf.toString('utf8').replace(/\0.*$/g, '').trim();
  if (!str) return 0;
  if (!/^[0-7]+$/.test(str)) {
    throw new Error('Corrupt octal field in TAR header');
  }
  return Number.parseInt(str, 8);
}

export function extractTgzBuffer(buffer) {
  if (!Buffer.isBuffer(buffer)) {
    throw new Error('TGZ archive input must be a Buffer');
  }
  if (buffer.length > MAX_PLUGIN_ARCHIVE_BYTES) {
    throw new Error(`TGZ archive exceeds ${MAX_PLUGIN_ARCHIVE_BYTES} bytes limit`);
  }
  const tarBuffer = gunzipSync(buffer, {
    maxOutputLength: MAX_PLUGIN_UNCOMPRESSED_BYTES + 1024 * 1024,
  });

  const files = [];
  const seen = new Set();
  let offset = 0;
  let totalBytes = 0;
  let pendingLongName = null;

  while (offset + 512 <= tarBuffer.length) {
    const header = tarBuffer.subarray(offset, offset + 512);
    offset += 512;
    if (header.every((byte) => byte === 0)) break;

    const storedChecksum = readTarOctal(header.subarray(148, 156));
    let computed = 0;
    for (let i = 0; i < 512; i += 1) {
      computed += i >= 148 && i < 156 ? 32 : header[i];
    }
    if (storedChecksum !== computed) {
      throw new Error('Corrupt TAR header checksum');
    }

    const typeflag = String.fromCharCode(header[156]);
    const size = readTarOctal(header.subarray(124, 136));
    const paddedBytes = Math.ceil(size / 512) * 512;
    if (offset + paddedBytes > tarBuffer.length) {
      throw new Error('TAR entry extends past archive EOF');
    }
    const payload = tarBuffer.subarray(offset, offset + size);
    offset += paddedBytes;

    const baseName = header.subarray(0, 100).toString('utf8').replace(/\0.*$/g, '');
    const prefix = header.subarray(345, 500).toString('utf8').replace(/\0.*$/g, '');
    const headerName = prefix ? `${prefix}/${baseName}` : baseName;

    if (typeflag === 'L') {
      pendingLongName = payload.toString('utf8').replace(/\0.*$/g, '');
      continue;
    }
    if (typeflag === 'x' || typeflag === 'g') continue;

    const rawName = pendingLongName ?? headerName;
    pendingLongName = null;

    if (typeflag === '1' || typeflag === '2') {
      throw new Error(`TAR archive contains forbidden link: ${rawName}`);
    }
    if (typeflag === '5') continue;
    if (typeflag !== '0' && typeflag !== '\0') {
      throw new Error(`TAR archive contains unsupported entry type "${typeflag}"`);
    }
    if (files.length >= MAX_PLUGIN_FILES) {
      throw new Error(`TAR archive exceeds maximum of ${MAX_PLUGIN_FILES} files`);
    }

    const cleanPath = sanitizeArchiveEntryPath(rawName);
    const dedupeKey = cleanPath.toLowerCase();
    if (seen.has(dedupeKey)) {
      throw new Error(`TAR archive contains duplicate path "${cleanPath}"`);
    }
    seen.add(dedupeKey);
    totalBytes += size;
    if (totalBytes > MAX_PLUGIN_UNCOMPRESSED_BYTES) {
      throw new Error(`Archive exceeds uncompressed limit of ${MAX_PLUGIN_UNCOMPRESSED_BYTES} bytes`);
    }
    files.push({ relativePath: cleanPath, content: Buffer.from(payload) });
  }

  return files;
}
