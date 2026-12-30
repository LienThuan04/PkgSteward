import { readFileSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as nodeUtil from 'node:util';
import { PKGSTEWARD_DEFAULTS } from '../runtime/defaults-loader.mjs';

const stripVTControlCharacters =
  typeof nodeUtil.stripVTControlCharacters === 'function'
    ? nodeUtil.stripVTControlCharacters
    : (text) => String(text ?? '').replace(/\x1b\[[0-9;]*[A-Za-z]/g, '');

const ROOT_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const OSC8_PATTERN = /\x1b\]8;;[^\x07\x1b]*(?:\x07|\x1b\\)/g;
const ESCAPE_TOKEN_PATTERN = /(\x1b\]8;;[^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-9;]*m)/g;

const RIS_PATTERN = /\x1bc/g;
const DEC_PRIVATE_MODE_PATTERN = /\x1b\[\?[0-9;]*[hl]/g;
const CSI_DESTRUCTIVE_PATTERN = /\x1b\[\??[0-9;]*[HfABCDEFGJKsu]/g;
const BOOT_DIAGNOSTIC_PATTERN = /\berror TS\d+|\bFound [1-9]\d* error|\[Nest\].*\bERROR\b|\bDefault port \d+ is in use\b|\bEADDRINUSE\b|\bEACCES\b|\bENOENT\b|\bSyntaxError\b|\bTypeError\b|\bReferenceError\b|\bRangeError\b|\bUnhandledPromiseRejection\b|Failed to compile|\bELIFECYCLE\b/;

/**
 * 26x22 borderless half-block pixel emblem (11 terminal rows, 26 columns),
 * matching the Steward Cradle mark in `apps/web/components/layout/logo.tsx`.
 */
export const EMBLEM_PIXELS = [
  '..........RRRR............',
  '.........RRRRRR...........',
  '..........RRRRRR..........',
  '......RR...RRRRRR.........',
  '.....RRRR...RRRRRR........',
  '.....RRRRR..RRRRRR........',
  '.....RRRRRR.RRRRRR........',
  '......RRRRRRRRRRR.........',
  '.......RRRRRRRRR..........',
  '........RRRRRRR......WWW..',
  '..WWW....RRRRR.....WWWWW..',
  '.WWWWW....RRR.....WWWWWW..',
  '.WWWWWW..........WWWWWWW..',
  '.WWWWWWW........WWWWWWW...',
  '..WWWWWWW......WWWWWWW....',
  '...WWWWWWW....WWWWWWW.....',
  '....WWWWWW...WWWWWWW......',
  '.....WWWW...WWWWWWW.......',
  '...........WWWWWWW........',
  '..........WWWWWWW.........',
  '...........WWWWW..........',
  '............WWW...........',
];

// Synced to apps/web/styles/themes/default.css (--logo-core: #e60023, --logo-cradle dark: #ffffff).
const RGB = { R: [230, 0, 35], W: [255, 255, 255] };
const FG16 = { R: 31, W: 97 };
const BG16 = { R: 41, W: 107 };

const code = (px, isBg, level) =>
  level === 'truecolor'
    ? `${isBg ? 48 : 38};2;${RGB[px].join(';')}`
    : String((isBg ? BG16 : FG16)[px]);

function cell(t, b, caps) {
  const top = t === '.' ? null : t;
  const bot = b === '.' ? null : b;
  if (!caps.unicode) {
    if (t === 'R' || b === 'R') return t === 'R' && b === 'R' ? '@' : ':';
    if (t === 'W' && b === 'W') return '#';
    return t === 'W' || b === 'W' ? ':' : ' ';
  }
  if (caps.colorLevel === 'none') {
    const on = (p) => p === 'R' || p === 'W';
    return on(t) ? (on(b) ? '█' : '▀') : on(b) ? '▄' : ' ';
  }
  const lv = caps.colorLevel;
  if (!top && !bot) return ' ';
  if (top === bot) return `\x1b[${code(top, true, lv)}m \x1b[0m`;
  if (!top) return `\x1b[${code(bot, false, lv)}m▄\x1b[0m`;
  if (!bot) return `\x1b[${code(top, false, lv)}m▀\x1b[0m`;
  return `\x1b[${code(top, false, lv)};${code(bot, true, lv)}m▀\x1b[0m`;
}

/**
 * Renders the 26x22 borderless half-block PkgSteward emblem (11 lines, each exact 26 visible columns).
 */
export function renderEmblem(caps) {
  return Array.from({ length: EMBLEM_PIXELS.length / 2 }, (_, row) => {
    const top = EMBLEM_PIXELS[row * 2];
    const bot = EMBLEM_PIXELS[row * 2 + 1];
    return [...top].map((t, x) => cell(t, bot[x], caps)).join('');
  });
}

const WORDMARK_UNICODE = [
  { pkg: '█▀█ █▄▀ █▀▀▀', steward: '█▀▀ ▀█▀ █▀▀ █   █ ▄▀▄ █▀█ █▀▄' },
  { pkg: '█▀▀ █▀▄ █ ▀█', steward: '▀▀█  █  █▀▀ █▄█▄█ █▀█ █▀▄ █ █' },
  { pkg: '▀   ▀ ▀ ▀▀▀▀', steward: '▀▀▀  ▀  ▀▀▀  ▀ ▀  ▀ ▀ ▀ ▀ ▀▀ ' },
];

const WORDMARK_ASCII = [
  { pkg: '.__  .  . .___', steward: '.___ ___ ___ .   .  __  .__  .__ ' },
  { pkg: '|__] |_/  | __', steward: '[__   |  |__ | . | /__\\ |__/ |  |' },
  { pkg: '|    |  \\ |__|', steward: '.__]  |  |__ |/ \\| |  | |  \\ |__/' },
];

const BADGE_RGB = {
  SETUP: [230, 0, 35],
  DEV: [8, 145, 178],
  BUILD: [217, 119, 6],
  PROD: [5, 150, 105],
  PLUGINS: [147, 51, 234],
  CLI: [230, 0, 35],
  DOCTOR: [5, 150, 105],
  INSPECT: [8, 145, 178],
  SCAN: [8, 145, 178],
  DISK: [217, 119, 6],
  CONFIG: [109, 40, 217],
  UPDATE: [14, 116, 144],
  CLEAN: [234, 88, 12],
  ERROR: [220, 38, 38],
};

const BADGE_ANSI16 = {
  SETUP: '\x1b[41;97;1m',
  DEV: '\x1b[46;30;1m',
  BUILD: '\x1b[43;30;1m',
  PROD: '\x1b[42;30;1m',
  PLUGINS: '\x1b[45;97;1m',
  CLI: '\x1b[41;97;1m',
  DOCTOR: '\x1b[42;30;1m',
  INSPECT: '\x1b[46;30;1m',
  SCAN: '\x1b[46;30;1m',
  DISK: '\x1b[43;30;1m',
  CONFIG: '\x1b[45;97;1m',
  UPDATE: '\x1b[46;30;1m',
  CLEAN: '\x1b[43;30;1m',
  ERROR: '\x1b[41;97;1m',
};

const TONE_RGB = {
  brand: [230, 0, 35],
  brightBrand: [255, 42, 75],
  deepBrand: [184, 0, 28],
  coral: [255, 82, 109],
  cradle: [244, 244, 245],
  white: [250, 250, 250],
  api: [34, 211, 238],
  web: [251, 113, 133],
  docs: [167, 139, 250],
  success: [16, 185, 129],
  warn: [245, 158, 11],
  error: [239, 68, 68],
  plugins: [192, 132, 252],
  muted: [113, 113, 122],
  border: [82, 82, 91],
  subtle: [161, 161, 170],
};

const TONE_ANSI16 = {
  brand: '\x1b[31;1m',
  brightBrand: '\x1b[91;1m',
  deepBrand: '\x1b[31m',
  coral: '\x1b[91m',
  cradle: '\x1b[97;1m',
  white: '\x1b[97;1m',
  api: '\x1b[36;1m',
  web: '\x1b[91;1m',
  docs: '\x1b[35;1m',
  success: '\x1b[32;1m',
  warn: '\x1b[33;1m',
  error: '\x1b[31;1m',
  plugins: '\x1b[35;1m',
  muted: '\x1b[90m',
  border: '\x1b[90m',
  subtle: '\x1b[37m',
};

/**
 * Strips SGR ANSI and OSC-8 hyperlink escape codes from a string.
 */
export function stripFormatting(text) {
  return stripVTControlCharacters(String(text ?? '').replace(OSC8_PATTERN, ''));
}

/**
 * Returns printable column width after removing terminal control sequences.
 */
export function visibleWidth(text) {
  return Array.from(stripFormatting(text)).length;
}

/**
 * Reads root `package.json` version with a neutral dev fallback when unavailable.
 */
export function readRootVersion(rootDir = ROOT_DIR) {
  try {
    const manifest = JSON.parse(readFileSync(join(rootDir, 'package.json'), 'utf8'));
    if (typeof manifest?.version === 'string' && manifest.version.trim()) {
      return manifest.version.trim();
    }
  } catch {
    // Root package.json is optional in isolated test fixtures.
  }
  return '0.0.0-dev';
}

/**
 * Formats package manager identity from lifecycle user-agent strings.
 */
export function parseManagerDisplay(manager, managerVersion) {
  if (!managerVersion) return manager;
  const major = String(managerVersion).split('.')[0];
  return major ? `${manager} ${major}` : manager;
}

/**
 * Formats milliseconds into concise human-readable timings (`450ms`, `2.4s`, `1m 5s`).
 */
export function formatDuration(ms) {
  const safe = Math.max(0, Math.round(Number(ms) || 0));
  if (safe < 1000) return `${safe}ms`;
  const totalSeconds = safe / 1000;
  if (totalSeconds < 60) return `${totalSeconds.toFixed(1)}s`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = Math.round(totalSeconds % 60);
  return seconds === 60 ? `${minutes + 1}m 0s` : `${minutes}m ${seconds}s`;
}

/**
 * Detects UI mode (`branded` vs `plain`), color level, Unicode support, and hyperlink support.
 */
export function detectTerminalCapabilities({
  stream = process.stdout,
  env = process.env,
  platform = process.platform,
  columns,
} = {}) {
  const rawMode = String(env.PKGSTEWARD_CONSOLE_UI ?? '').trim().toLowerCase();
  const hasNoColor =
    env.NO_COLOR !== undefined ||
    env.FORCE_COLOR === '0' ||
    env.TERM === 'dumb';
  const isCI = Boolean(env.CI && env.CI !== '0' && env.CI !== 'false');
  const isTTY = Boolean(stream?.isTTY);

  let mode;
  if (rawMode === 'plain') mode = 'plain';
  else if (rawMode === 'branded') mode = 'branded';
  else mode = isTTY && !hasNoColor && !isCI ? 'branded' : 'plain';

  const unicode =
    platform !== 'win32'
      ? env.TERM !== 'dumb'
      : Boolean(
          env.WT_SESSION ||
            env.TERM_PROGRAM === 'vscode' ||
            env.ConEmuPID ||
            env.ALACRITTY_LOG ||
            env.WEZTERM_EXECUTABLE ||
            env.TERM_PROGRAM === 'WezTerm',
        );

  const supportsTrueColor =
    env.COLORTERM === 'truecolor' ||
    env.COLORTERM === '24bit' ||
    Boolean(env.WT_SESSION) ||
    env.TERM_PROGRAM === 'vscode' ||
    env.TERM_PROGRAM === 'WezTerm' ||
    env.TERM_PROGRAM === 'iTerm.app' ||
    Boolean(env.ALACRITTY_LOG);

  let colorLevel = 'none';
  if (!hasNoColor && (mode === 'branded' || (env.FORCE_COLOR && env.FORCE_COLOR !== '0'))) {
    colorLevel = supportsTrueColor ? 'truecolor' : 'ansi16';
  }

  const supportsOsc8 =
    colorLevel !== 'none' &&
    Boolean(
      env.WT_SESSION ||
        env.TERM_PROGRAM === 'vscode' ||
        env.TERM_PROGRAM === 'iTerm.app' ||
        env.TERM_PROGRAM === 'WezTerm' ||
        env.WEZTERM_EXECUTABLE,
    );

  const streamCols = Number(stream?.columns);
  const envCols = Number(env.COLUMNS);
  let resolvedCols = 80;
  if (Number.isFinite(columns) && columns >= 20) resolvedCols = Math.floor(columns);
  else if (Number.isFinite(envCols) && envCols >= 20) resolvedCols = Math.floor(envCols);
  else if (Number.isFinite(streamCols) && streamCols >= 20) resolvedCols = Math.floor(streamCols);

  return {
    mode,
    isTTY,
    unicode,
    colorLevel,
    hyperlinks: supportsOsc8,
    columns: resolvedCols,
  };
}

function paint(text, tone, caps, { bold = false } = {}) {
  if (!caps || caps.colorLevel === 'none') return String(text);
  if (caps.colorLevel === 'truecolor') {
    const rgb = TONE_RGB[tone];
    if (!rgb) return bold ? `\x1b[1m${text}\x1b[0m` : String(text);
    const weight = bold ? '1;' : '';
    return `\x1b[${weight}38;2;${rgb[0]};${rgb[1]};${rgb[2]}m${text}\x1b[0m`;
  }
  const code = TONE_ANSI16[tone] ?? '';
  if (!code) return bold ? `\x1b[1m${text}\x1b[0m` : String(text);
  return `${code}${text}\x1b[0m`;
}

/**
 * Applies a theme tone to inline text when terminal color is enabled.
 */
export function styleText(text, tone, caps, opts) {
  return paint(text, tone, caps, opts);
}

function paintBadge(label, caps, toneKey = label) {
  const clean = String(label).trim();
  if (!caps || caps.colorLevel === 'none') return `[${clean}]`;
  if (caps.colorLevel === 'truecolor') {
    const rgb = BADGE_RGB[toneKey] ?? BADGE_RGB.SETUP;
    return `\x1b[1;48;2;${rgb[0]};${rgb[1]};${rgb[2]};38;2;255;255;255m ${clean} \x1b[0m`;
  }
  const ansi = BADGE_ANSI16[toneKey] ?? BADGE_ANSI16.SETUP;
  return `${ansi} ${clean} \x1b[0m`;
}

function sanitizeForCharset(text, caps) {
  const normalized = String(text ?? '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\t/g, '  ');
  if (caps?.unicode) return normalized;
  return normalized
    .replace(/\s*·\s*/g, ' | ')
    .replace(/\s*—\s*/g, ' - ')
    .replace(/[^\x00-\x7F]/g, '');
}

function clipPlain(text, maxWidth, caps) {
  const plain = sanitizeForCharset(stripFormatting(text), caps);
  const chars = Array.from(plain);
  if (maxWidth <= 0) return '';
  if (chars.length <= maxWidth) return plain;
  const ellipsis = caps?.unicode ? '…' : '...';
  const ellLen = ellipsis.length;
  if (maxWidth <= ellLen) return chars.slice(0, maxWidth).join('');
  return `${chars.slice(0, maxWidth - ellLen).join('')}${ellipsis}`;
}

function clipStyled(text, maxWidth, caps) {
  if (maxWidth <= 0) return '';
  const sanitized = String(text ?? '')
    .split(ESCAPE_TOKEN_PATTERN)
    .map((part, idx) => (idx % 2 === 1 ? part : sanitizeForCharset(stripVTControlCharacters(part), caps)))
    .join('');
  if (visibleWidth(sanitized) <= maxWidth) return sanitized;

  const ellipsis = caps?.unicode ? '…' : '...';
  if (maxWidth <= ellipsis.length) return clipPlain(sanitized, maxWidth, caps);
  const budget = Math.max(0, maxWidth - ellipsis.length);
  const tokens = sanitized.split(ESCAPE_TOKEN_PATTERN);
  let out = '';
  let used = 0;
  let openOsc8 = false;
  let openSgr = false;

  for (let i = 0; i < tokens.length; i += 1) {
    if (used >= budget) break;
    const part = tokens[i];
    if (!part) continue;
    if (i % 2 === 1) {
      if (part.startsWith('\x1b]8;;')) {
        openOsc8 = !(part === '\x1b]8;;\x07' || part === '\x1b]8;;\x1b\\');
      } else if (part === '\x1b[0m') {
        openSgr = false;
      } else {
        openSgr = true;
      }
      out += part;
      continue;
    }
    const chars = Array.from(part);
    const slice = chars.slice(0, budget - used);
    out += slice.join('');
    used += slice.length;
  }

  out += ellipsis;
  if (openOsc8) out += '\x1b]8;;\x07';
  if (openSgr) out += '\x1b[0m';
  return out;
}

/**
 * Wraps only valid `http:`/`https:` URLs in OSC-8 hyperlinks when supported.
 */
export function hyperlink(rawUrl, label, caps) {
  const display = String(label ?? rawUrl ?? '');
  if (!caps?.hyperlinks) return display;
  let parsed;
  try {
    parsed = new URL(String(rawUrl));
  } catch {
    return display;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return display;
  const safeHref = parsed.href.replace(/[\x00-\x1f\x7f]/g, '');
  return `\x1b]8;;${safeHref}\x07${display}\x1b]8;;\x07`;
}

/**
 * Strips carriage returns, terminal resets (`ESC c`), DEC private screen/cursor switches,
 * and destructive CSI cursor/erase commands while preserving SGR colors and OSC-8 links.
 */
export function sanitizeChildOutputLine(line) {
  return String(line ?? '')
    .replace(/\r/g, '')
    .replace(RIS_PATTERN, '')
    .replace(DEC_PRIVATE_MODE_PATTERN, '')
    .replace(CSI_DESTRUCTIVE_PATTERN, '');
}

/**
 * Identifies high-signal compiler or runtime diagnostic lines that must surface immediately during compact boot.
 */
export function isBootDiagnosticLine(plainLine) {
  return BOOT_DIAGNOSTIC_PATTERN.test(String(plainLine ?? ''));
}

/**
 * Bounded line/byte ring buffer for retaining startup output cleanly without flooding interactive terminals.
 */
export function createLogRingBuffer({ maxLines = 200, maxBytes = 64 * 1024 } = {}) {
  const entries = [];
  let totalBytes = 0;
  let truncated = false;

  return {
    push(stream, line) {
      const text = String(line ?? '');
      const byteLen = Buffer.byteLength(text, 'utf8');
      const entry = { stream, line: text };
      entries.push(entry);
      totalBytes += byteLen;
      while (entries.length > maxLines || totalBytes > maxBytes) {
        const removed = entries.shift();
        if (!removed) break;
        totalBytes -= Buffer.byteLength(removed.line, 'utf8');
        truncated = true;
      }
      return entry;
    },
    getEntries() {
      return [...entries];
    },
    isTruncated() {
      return truncated;
    },
    clear() {
      entries.length = 0;
      totalBytes = 0;
      truncated = false;
    },
  };
}

/**
 * Renders the Style C Hero Banner:
 * 11-line 26-col borderless pixel-art emblem + 5-line vertically centered block wordmark (`>=76` Unicode / `>=82` ASCII),
 * or compact 2-line header when terminal width is narrow.
 */
export function renderHeroBanner({
  modeBadge,
  subtitle,
  version = readRootVersion(),
  meta = '',
  caps,
}) {
  const emblemWidth = EMBLEM_PIXELS[0].length;
  const wideThreshold = caps.unicode ? 76 : 82;
  if (caps.columns < wideThreshold) {
    const mark = caps.unicode ? paint('◆', 'brand', caps, { bold: true }) : paint('*', 'brand', caps, { bold: true });
    const brandName = `${paint('Pkg', 'brand', caps, { bold: true })}${paint('Steward', 'white', caps, { bold: true })}`;
    const line1Plain = `  * PkgSteward v${version}  [${modeBadge}]`;
    const badgePart = paintBadge(modeBadge, caps);
    const ver = paint(`v${version}`, 'muted', caps);
    const line1 = visibleWidth(line1Plain) <= caps.columns
      ? `  ${mark} ${brandName} ${ver}  ${badgePart}`
      : `  ${mark} ${brandName} ${badgePart}`;
    const metaText = clipPlain([subtitle, meta].filter(Boolean).join(' · '), Math.max(16, caps.columns - 4), caps);
    return `${line1}\n  ${paint(metaText, 'muted', caps)}`;
  }

  const wordmark = caps.unicode ? WORDMARK_UNICODE : WORDMARK_ASCII;
  const rightBudget = Math.max(24, caps.columns - (emblemWidth + 5));
  const sep = caps.unicode ? ' · ' : ' - ';
  const row3Plain = caps.unicode
    ? `${subtitle}${sep}v${version}`
    : `PKG STEWARD${sep}${subtitle}${sep}v${version}`;
  const row3Clipped = clipPlain(row3Plain, rightBudget, caps);

  const badge = paintBadge(modeBadge, caps);
  const badgeWidth = visibleWidth(badge);
  const metaBudget = Math.max(0, rightBudget - badgeWidth - 2);
  const metaClipped = metaBudget >= 4 ? clipPlain(meta, metaBudget, caps) : '';

  const rightColumn = [
    `${paint(wordmark[0].pkg, 'brand', caps, { bold: true })}   ${paint(wordmark[0].steward, 'white', caps, { bold: true })}`,
    `${paint(wordmark[1].pkg, 'brand', caps, { bold: true })}   ${paint(wordmark[1].steward, 'white', caps, { bold: true })}`,
    `${paint(wordmark[2].pkg, 'brand', caps, { bold: true })}   ${paint(wordmark[2].steward, 'white', caps, { bold: true })}`,
    paint(row3Clipped, 'subtle', caps),
    metaClipped ? `${badge}  ${paint(metaClipped, 'muted', caps)}` : badge,
  ];

  const emblemRows = renderEmblem(caps);
  const rightStart = Math.floor((emblemRows.length - rightColumn.length) / 2);

  return emblemRows
    .map((emblem, i) => {
      const rightIndex = i - rightStart;
      const right = rightIndex >= 0 && rightIndex < rightColumn.length ? rightColumn[rightIndex] : '';
      return right ? `  ${emblem}   ${right}` : `  ${emblem}`;
    })
    .join('\n');
}

/**
 * Renders the Crimson-to-Slate brand fade divider line.
 */
export function renderDivider(caps) {
  const width = Math.min(73, Math.max(20, caps.columns - 4));
  const accentLen = Math.min(18, Math.floor(width * 0.25));
  const restLen = Math.max(1, width - accentLen);
  if (!caps.unicode) {
    return `  ${paint('='.repeat(accentLen), 'brand', caps, { bold: true })}${paint('-'.repeat(restLen), 'border', caps)}`;
  }
  return `  ${paint('━'.repeat(accentLen), 'brand', caps, { bold: true })}${paint('─'.repeat(restLen), 'border', caps)}`;
}

/**
 * Renders a progress bar line such as `│  ██████████░░░░░░░░░░  50%  ·  1/2 done  ·  4.2s`.
 */
export function renderProgressLine(current, total, elapsedText, caps) {
  const ratio = total > 0 ? Math.min(1, Math.max(0, current / total)) : 0;
  const barWidth = caps.columns >= 64 ? 20 : 12;
  const filledCount = Math.round(barWidth * ratio);
  const emptyCount = barWidth - filledCount;
  const filledChar = caps.unicode ? '█' : '#';
  const emptyChar = caps.unicode ? '░' : '.';
  const pct = `${Math.round(ratio * 100)}%`;
  const sep = caps.unicode ? '·' : '|';
  const bar = `${paint(filledChar.repeat(filledCount), 'brand', caps, { bold: true })}${paint(emptyChar.repeat(emptyCount), 'border', caps)}`;
  const rail = paint(caps.unicode ? '│' : '|', 'border', caps);
  const bracketBar = caps.unicode ? bar : `[${bar}]`;
  const parts = [`${current}/${total} done`];
  if (elapsedText) parts.push(elapsedText);
  return `  ${rail}  ${bracketBar}  ${paint(pct, 'white', caps, { bold: true })}  ${paint(`${sep} ${parts.join(` ${sep} `)}`, 'muted', caps)}`;
}

/**
 * Renders the top rail node (`┌  Title`).
 */
export function renderRailStart(title, caps) {
  const corner = paint(caps.unicode ? '┌' : '+', 'border', caps);
  return `  ${corner}  ${paint(sanitizeForCharset(title, caps), 'white', caps, { bold: true })}`;
}

/**
 * Renders an empty vertical rail spacer (`│`).
 */
export function renderRailGap(caps) {
  return `  ${paint(caps.unicode ? '│' : '|', 'border', caps)}`;
}

/**
 * Renders a milestone step on the vertical rail (`├─ ✔  Label ... 2.4s`).
 */
export function renderRailStep(status, label, rightText, caps, { subline } = {}) {
  const tee = paint(caps.unicode ? '├─' : '|-', 'border', caps);
  const rail = paint(caps.unicode ? '│' : '|', 'border', caps);
  const glyphs = caps.unicode
    ? { success: '✔', error: '✖', warn: '⚠', info: '●', active: '●' }
    : { success: '[OK]', error: '[ERR]', warn: '[!]', info: '*', active: '*' };
  const toneMap = {
    success: 'success',
    error: 'error',
    warn: 'warn',
    info: 'api',
    active: 'brand',
  };
  const iconTone = toneMap[status] ?? 'info';
  const icon = paint(glyphs[status] ?? glyphs.info, iconTone, caps, { bold: true });
  const targetWidth = Math.min(74, Math.max(28, caps.columns - 4));
  const rightStr = rightText ? sanitizeForCharset(rightText, caps) : '';
  const rightWidth = visibleWidth(rightStr);
  const labelClean = clipPlain(label, Math.max(8, targetWidth - 10 - rightWidth), caps);
  const leftHead = `  ${tee} ${icon}  ${paint(labelClean, status === 'error' ? 'error' : 'subtle', caps)}`;
  const leftWidth = visibleWidth(leftHead);
  const pad = rightStr ? Math.max(2, targetWidth - leftWidth - rightWidth) : 0;
  const mainLine = rightStr
    ? `${leftHead}${' '.repeat(pad)}${paint(rightStr, status === 'error' ? 'error' : 'muted', caps)}`
    : leftHead;
  if (!subline) return mainLine;
  const hook = caps.unicode ? '╰─' : '\\-';
  const maxSub = Math.max(12, targetWidth - 12);
  return `${mainLine}\n  ${rail}     ${paint(`${hook} ${clipPlain(subline, maxSub, caps)}`, 'muted', caps)}`;
}

/**
 * Renders a single branded error diagnostic line.
 */
export function renderErrorLine(label, detail, caps) {
  const glyph = caps.unicode ? '✖' : '[ERR]';
  const cleanLabel = sanitizeForCharset(label, caps);
  const cleanDetail = sanitizeForCharset(detail, caps);
  return `  ${paint(glyph, 'error', caps, { bold: true })}  ${paint(cleanLabel, 'error', caps, { bold: true })}: ${cleanDetail}`;
}

/**
 * Renders a single branded shutdown or completion status line.
 */
export function renderShutdownLine(status, text, caps) {
  const glyphs = caps.unicode
    ? { success: '✔', warn: '⚠', info: '●' }
    : { success: '[OK]', warn: '[!]', info: '*' };
  const tone = status === 'success' ? 'success' : status === 'warn' ? 'warn' : 'muted';
  const glyph = glyphs[status] ?? glyphs.info;
  return `  ${paint(glyph, tone, caps, { bold: true })}  ${paint(sanitizeForCharset(text, caps), status === 'success' ? 'subtle' : 'muted', caps)}`;
}

/**
 * Renders a rounded/ASCII card with strictly aligned box width on every row.
 */
export function renderCard({
  title,
  tone = 'success',
  rightText = '',
  rows = [],
  footer = '',
  width,
  prefixFirst = '',
  prefixRest = '',
  caps,
}) {
  const prefixMax = Math.max(prefixFirst.length, prefixRest.length);
  const defaultWidth = Math.min(74, Math.max(24, caps.columns - 4 - prefixMax));
  const cardWidth = Math.max(24, width ?? defaultWidth);
  const innerWidth = cardWidth - 2;
  const b = caps.unicode
    ? { tl: '╭', tr: '╮', bl: '╰', br: '╯', h: '─', v: '│' }
    : { tl: '+', tr: '+', bl: '+', br: '+', h: '-', v: '|' };

  const borderTone = tone === 'error' ? 'error' : tone === 'warn' ? 'warn' : 'border';
  const titleTone = tone === 'error' ? 'error' : tone === 'warn' ? 'warn' : 'success';
  const titleGlyph = caps.unicode
    ? (tone === 'error' ? '✖' : tone === 'warn' ? '⚠' : '✔')
    : (tone === 'error' ? '[ERR]' : tone === 'warn' ? '[!]' : '[OK]');

  let rightClipped = rightText ? clipPlain(rightText, Math.max(4, Math.floor(innerWidth * 0.3)), caps) : '';
  let rightPlainPart = rightClipped ? ` ${rightClipped} ${b.h}` : b.h;
  let fixedTopOverhead = 2 + titleGlyph.length + 1 + 1 + visibleWidth(rightPlainPart) + 1;
  if (innerWidth - fixedTopOverhead < 4 && rightClipped) {
    rightClipped = '';
    rightPlainPart = b.h;
    fixedTopOverhead = 2 + titleGlyph.length + 1 + 1 + visibleWidth(rightPlainPart) + 1;
  }
  const titleBudget = Math.max(1, innerWidth - fixedTopOverhead);
  const titleClipped = clipPlain(title, titleBudget, caps);

  const styledTitle = `${paint(titleGlyph, titleTone, caps, { bold: true })} ${paint(titleClipped, 'white', caps, { bold: true })}`;
  const titlePlainLen = titleGlyph.length + 1 + visibleWidth(titleClipped);
  const fillCount = Math.max(1, innerWidth - (2 + titlePlainLen + 1) - visibleWidth(rightPlainPart));

  const topBorder =
    paint(`${b.tl}${b.h} `, borderTone, caps) +
    styledTitle +
    ' ' +
    paint(b.h.repeat(fillCount), borderTone, caps) +
    (rightClipped ? ` ${paint(rightClipped, 'muted', caps)} ${paint(`${b.h}${b.tr}`, borderTone, caps)}` : paint(`${b.h}${b.tr}`, borderTone, caps));

  const contentBudget = Math.max(10, innerWidth - 4);
  const wrapLine = (rawRow) => {
    if (!rawRow) return `${paint(b.v, borderTone, caps)}${' '.repeat(innerWidth)}${paint(b.v, borderTone, caps)}`;
    const clipped = clipStyled(rawRow, contentBudget, caps);
    const padRight = Math.max(0, innerWidth - 2 - visibleWidth(clipped));
    return `${paint(b.v, borderTone, caps)}  ${clipped}${' '.repeat(padRight)}${paint(b.v, borderTone, caps)}`;
  };

  const bodyLines = [];
  if (rows.length > 0 || footer) bodyLines.push(wrapLine(''));
  for (const row of rows) bodyLines.push(wrapLine(row));
  if (footer) {
    bodyLines.push(wrapLine(''));
    bodyLines.push(wrapLine(paint(clipPlain(footer, contentBudget, caps), 'muted', caps)));
  }

  const bottomBorder = paint(`${b.bl}${b.h.repeat(innerWidth)}${b.br}`, borderTone, caps);
  const allBoxLines = [topBorder, ...bodyLines, bottomBorder];

  return allBoxLines
    .map((line, index) => {
      const prefix = index === 0 ? prefixFirst : prefixRest;
      return `${paint(prefix, 'border', caps)}${line}`;
    })
    .join('\n');
}

/**
 * Formats streamed service log prefixes (`API ▕` / `WEB ▕` in branded mode, `[api]` / `[web]` in plain mode).
 */
export function formatServicePrefix(app, caps) {
  if (!caps || caps.mode === 'plain') return `[${app}]`;
  const tag = app === 'api' ? 'API' : 'WEB';
  const bar = caps.unicode ? '▕' : '|';
  const tone = app === 'api' ? 'api' : 'web';
  return ` ${paint(tag, tone, caps, { bold: true })} ${paint(bar, 'border', caps)}`;
}

/**
 * Creates an ANSI spinner for interactive TTYs; safe no-op in piped/plain terminals.
 */
export function createSpinner(stream, caps) {
  const frames = caps.unicode
    ? ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏']
    : ['-', '\\', '|', '/'];
  const animate = caps.mode === 'branded' && Boolean(stream?.isTTY);

  let timer = null;
  let frameIndex = 0;
  let activeText = '';
  let paused = false;

  const renderFrame = () => {
    if (!animate || paused) return;
    const glyph = paint(frames[frameIndex % frames.length], 'brand', caps, { bold: true });
    frameIndex += 1;
    const cols = Number.isFinite(stream?.columns) && stream.columns >= 20 ? stream.columns : caps.columns;
    const text = clipPlain(activeText, Math.max(12, cols - 10), caps);
    stream.write(`\r\x1b[2K  ${paint(caps.unicode ? '├─' : '|-', 'border', caps)} ${glyph}  ${text}`);
  };

  return {
    start(text) {
      activeText = text ?? '';
      paused = false;
      if (!animate) return;
      renderFrame();
      if (!timer) {
        timer = setInterval(renderFrame, 80);
        timer.unref?.();
      }
    },
    update(text) {
      activeText = text ?? '';
      if (animate && !paused) renderFrame();
    },
    pause() {
      if (!animate || paused) return;
      paused = true;
      stream.write('\r\x1b[2K');
    },
    resume() {
      if (!animate || !paused) return;
      paused = false;
      renderFrame();
    },
    stop() {
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
      if (animate) {
        paused = true;
        stream.write('\r\x1b[2K');
      }
    },
  };
}

/**
 * Formats an inline styled badge-like tag `[WEB]`, `[API]`, `[DOCS]` for cards.
 */
export function formatCardTag(label, tone, caps) {
  return paint(String(label).padEnd(5, ' '), tone, caps, { bold: true });
}

/**
 * Formats command text for Next-Step cards cleanly across color modes.
 */
export function formatCommandHint(cmd, description, cmdWidth, caps) {
  const paddedCmd = cmd.padEnd(cmdWidth, ' ');
  return `${paint(paddedCmd, 'white', caps, { bold: true })}  ${paint(description, 'muted', caps)}`;
}

/**
 * Formats a non-negative byte count into human-readable binary units (`auto`, `mb`, or `gb`).
 */
export function formatBytes(bytes, { unit = 'auto' } = {}) {
  const n = Number(bytes);
  const mode = String(unit ?? 'auto').trim().toLowerCase();
  if (mode === 'mb') {
    if (!Number.isFinite(n) || n <= 0) return '0.00 MB';
    const mb = n / (1024 * 1024);
    const decimals = mb >= 10 ? 1 : 2;
    return `${mb.toFixed(decimals)} MB`;
  }
  if (mode === 'gb') {
    if (!Number.isFinite(n) || n <= 0) return '0.00 GB';
    const gb = n / (1024 * 1024 * 1024);
    return `${gb.toFixed(2)} GB`;
  }
  if (!Number.isFinite(n) || n <= 0) return '0 B';
  if (n < 1024) return `${Math.round(n)} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = n / 1024;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  const decimals = value >= 100 ? 0 : idx >= 2 && value < 10 ? 2 : 1;
  return `${value.toFixed(decimals)} ${units[idx]}`;
}

/**
 * Formats an integer/fractional age in days into a compact human-readable label.
 */
export function formatAge(ageDays, { unknownLabel = '-' } = {}) {
  if (ageDays === null || ageDays === undefined) return unknownLabel;
  const d = Number(ageDays);
  if (!Number.isFinite(d) || d < 0) return unknownLabel;
  if (d < 1) return 'today';
  if (d < 14) return `${Math.floor(d)}d`;
  if (d < 60) return `${Math.floor(d / 7)}w`;
  if (d < 365) return `${Math.floor(d / 30)}mo`;
  return `${(d / 365).toFixed(1)}y`;
}

/**
 * Renders a proportional filled/empty progress bar clamped to `[0, 1]`.
 */
export function renderBar(ratio, width = 12, caps, { tone = 'brand' } = {}) {
  const num = Number(ratio);
  const clamped = Number.isFinite(num) ? Math.min(1, Math.max(0, num)) : 0;
  const barWidth = Math.max(4, Math.floor(Number(width) || 12));
  const filledCount = Math.round(barWidth * clamped);
  const emptyCount = barWidth - filledCount;
  const useUnicode = Boolean(caps?.unicode);
  const filledChar = useUnicode ? '█' : '#';
  const emptyChar = useUnicode ? '░' : '.';
  return `${paint(filledChar.repeat(filledCount), tone, caps, { bold: true })}${paint(emptyChar.repeat(emptyCount), 'border', caps)}`;
}

/**
 * Renders a clean uppercase/accented section header respecting terminal width and charset.
 */
export function renderSectionHeader(title, caps, { indent = '  ' } = {}) {
  const cols = Number.isFinite(caps?.columns) ? caps.columns : 80;
  const marker = caps?.unicode ? '▸' : '>';
  const prefixPlain = `${indent}${marker} `;
  const budget = Math.max(8, cols - prefixPlain.length);
  const cleanTitle = clipPlain(title, budget, caps);
  if (!caps || caps.mode === 'plain' || caps.colorLevel === 'none') {
    return `${prefixPlain}${cleanTitle}`;
  }
  return `${indent}${paint(marker, 'brand', caps, { bold: true })} ${paint(cleanTitle, 'white', caps, { bold: true })}`;
}

/**
 * Formats an inline status badge (`ok`/`pass`, `warn`, `fail`/`error`, `info`).
 */
export function formatStatusBadge(status, label, caps) {
  const key = String(status ?? '').trim().toLowerCase();
  const unicode = Boolean(caps?.unicode);
  let glyph;
  let tone;
  if (key === 'ok' || key === 'pass' || key === 'success') {
    glyph = unicode ? '✔' : '[OK]';
    tone = 'success';
  } else if (key === 'warn' || key === 'warning') {
    glyph = unicode ? '⚠' : '[!]';
    tone = 'warn';
  } else if (key === 'fail' || key === 'error') {
    glyph = unicode ? '✖' : '[ERR]';
    tone = 'error';
  } else {
    glyph = unicode ? '●' : '[*]';
    tone = 'api';
  }
  const cleanLabel = label ? sanitizeForCharset(stripFormatting(label), caps) : '';
  if (!caps || caps.mode === 'plain' || caps.colorLevel === 'none') {
    return cleanLabel ? `${glyph} ${cleanLabel}` : glyph;
  }
  const styledGlyph = paint(glyph, tone, caps, { bold: true });
  return cleanLabel ? `${styledGlyph} ${paint(cleanLabel, tone, caps, { bold: true })}` : styledGlyph;
}

/**
 * Renders an aligned terminal table whose total width strictly fits within `caps.columns`.
 */
export function renderTable({ columns = [], rows = [], caps, indent = '  ', maxWidth } = {}) {
  if (!Array.isArray(columns) || columns.length === 0) return '';
  const safeCols = Number.isFinite(caps?.columns) ? caps.columns : 80;
  const indentWidth = Array.from(String(indent)).length;
  const budget = Math.min(maxWidth ?? 96, Math.max(20, safeCols - indentWidth));
  const gap = 2;
  const gapStr = ' '.repeat(gap);
  const plainOnly = !caps || caps.mode === 'plain' || caps.colorLevel === 'none';

  const cellText = (val, width) =>
    plainOnly ? clipPlain(val ?? '', width, caps) : clipStyled(String(val ?? ''), width, caps);

  const rawWidth = (val) =>
    plainOnly ? visibleWidth(sanitizeForCharset(stripFormatting(val ?? ''), caps)) : visibleWidth(sanitizeForCharset(String(val ?? ''), caps));

  const headerLabels = columns.map((col) => clipPlain(col.label ?? col.key ?? '', 64, caps));
  const widths = columns.map((col, idx) => {
    const headerW = visibleWidth(headerLabels[idx]);
    let dataMax = 0;
    for (const row of rows) {
      const w = rawWidth(row?.[col.key] ?? '');
      if (w > dataMax) dataMax = w;
    }
    let w = Math.max(col.minWidth ?? 1, headerW, dataMax);
    if (typeof col.maxWidth === 'number' && col.maxWidth > 0) {
      w = Math.min(w, col.maxWidth);
    }
    return Math.max(1, w);
  });

  const totalWidth = () => widths.reduce((sum, w) => sum + w, 0) + gap * (columns.length - 1);

  const shrinkPass = (predicate, floorFn) => {
    while (totalWidth() > budget) {
      let bestIdx = -1;
      let bestExcess = 0;
      for (let i = 0; i < columns.length; i += 1) {
        if (!predicate(columns[i])) continue;
        const floor = floorFn(columns[i]);
        const excess = widths[i] - floor;
        if (excess > bestExcess) {
          bestExcess = excess;
          bestIdx = i;
        }
      }
      if (bestIdx === -1) break;
      widths[bestIdx] -= 1;
    }
  };

  shrinkPass((col) => Boolean(col.flex), (col) => Math.max(4, col.minWidth ?? 4));
  shrinkPass(() => true, (col) => Math.max(3, col.minWidth ?? 3));
  shrinkPass(() => true, () => 2);

  const formatCell = (text, width, align) => {
    const clipped = cellText(text, width);
    const pad = ' '.repeat(Math.max(0, width - visibleWidth(clipped)));
    return align === 'right' ? `${pad}${clipped}` : `${clipped}${pad}`;
  };

  const headerPlainCells = columns.map((col, i) => formatCell(headerLabels[i], widths[i], col.align));
  const headerLine = plainOnly
    ? `${indent}${headerPlainCells.join(gapStr)}`
    : `${indent}${headerPlainCells.map((cellStr) => paint(cellStr, 'white', caps, { bold: true })).join(gapStr)}`;

  const divLen = Math.min(budget, totalWidth());
  const divChar = caps?.unicode && caps?.mode !== 'plain' ? '─' : '-';
  const dividerLine = plainOnly
    ? `${indent}${divChar.repeat(divLen)}`
    : `${indent}${paint(divChar.repeat(divLen), 'border', caps)}`;

  const bodyLines = rows.map((row) => {
    const cells = columns.map((col, i) => formatCell(row?.[col.key] ?? '', widths[i], col.align));
    return `${indent}${cells.join(gapStr)}`;
  });

  return [headerLine, dividerLine, ...bodyLines].join('\n');
}

/**
 * Parses `.env` text safely using `node:util.parseEnv` when available, with a
 * lightweight fallback for older Node runtimes so pre-floor warnings print cleanly.
 */
export function parseEnvSafe(rawText, { utilParseEnv = nodeUtil.parseEnv } = {}) {
  const text = String(rawText ?? '');
  if (typeof utilParseEnv === 'function') {
    return utilParseEnv(text);
  }
  const result = Object.create(null);
  for (const rawLine of text.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIndex = trimmed.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = trimmed.slice(0, eqIndex).replace(/^export\s+/, '').trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    let val = trimmed.slice(eqIndex + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"') && val.length >= 2) ||
      (val.startsWith("'") && val.endsWith("'") && val.length >= 2)
    ) {
      val = val.slice(1, -1);
    } else {
      const commentIdx = val.indexOf(' #');
      if (commentIdx >= 0) val = val.slice(0, commentIdx).trim();
    }
    result[key] = val;
  }
  return result;
}

function readEnvFileSafe(filePath) {
  try {
    return parseEnvSafe(readFileSync(filePath, 'utf8'));
  } catch {
    return {};
  }
}

function pickEnvValue(sources, key) {
  for (const src of sources) {
    const val = src?.[key];
    if (typeof val === 'string' && val.trim()) return val.trim();
  }
  return undefined;
}

function normalizeLoopbackHost(raw, fallback = PKGSTEWARD_DEFAULTS.server.loopbackHost) {
  if (!raw) return fallback;
  const trimmed = raw.trim().replace(/^\[|\]$/g, '').toLowerCase();
  if (trimmed === '127.0.0.1' || trimmed === 'localhost') return trimmed;
  if (trimmed === '::1') return '[::1]';
  return fallback;
}

function normalizePort(raw, fallback) {
  if (!raw) return fallback;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 && n <= PKGSTEWARD_DEFAULTS.server.maxPort ? n : fallback;
}

function validateLoopbackBaseUrl(rawUrl) {
  if (!rawUrl) return undefined;
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return undefined;
  }
  if (parsed.protocol !== 'http:' || !PKGSTEWARD_DEFAULTS.server.loopbackHostnames.includes(parsed.hostname)) {
    return undefined;
  }
  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  return `${parsed.origin}${cleanPath}`;
}

/**
 * Resolves preview URLs dynamically from process env and workspace `.env` files,
 * falling back cleanly to validated loopback defaults when unconfigured.
 */
export function resolvePreviewUrls({ rootDir = ROOT_DIR, env = process.env } = {}) {
  const s = PKGSTEWARD_DEFAULTS.server;
  const webLocal = readEnvFileSafe(join(rootDir, 'apps', 'web', '.env.local'));
  const webBase = readEnvFileSafe(join(rootDir, 'apps', 'web', '.env'));
  const apiBase = readEnvFileSafe(join(rootDir, 'apps', 'api', '.env'));
  const webSources = [env, webLocal, webBase];

  const webHost = normalizeLoopbackHost(pickEnvValue(webSources, 'HOST'), s.loopbackHost);
  const webPort = normalizePort(pickEnvValue(webSources, 'PORT'), s.webPort);
  const webUrl = `http://${webHost}:${webPort}`;

  const overrideApiUrl = validateLoopbackBaseUrl(pickEnvValue(webSources, 'API_BASE_URL'));
  let apiUrl = overrideApiUrl;
  if (!apiUrl) {
    const apiHost = normalizeLoopbackHost(pickEnvValue([apiBase], 'HOST'), s.loopbackHost);
    const apiPort = normalizePort(pickEnvValue([apiBase], 'PORT'), s.apiPort);
    const prefix = (pickEnvValue([apiBase], 'GLOBAL_PREFIX') ?? s.apiPrefix).replace(/^\/+|\/+$/g, '') || s.apiPrefix;
    const ver = (pickEnvValue([apiBase], 'VERSION') ?? s.apiVersion).replace(/^v+/i, '') || s.apiVersion;
    apiUrl = `http://${apiHost}:${apiPort}/${prefix}/v${ver}`;
  }

  const docsUrl = new URL('/swagger', apiUrl).href;
  return { webUrl, apiUrl, docsUrl };
}

export function formatPlatformName(platform) {
  const trimmed = typeof platform === 'string' ? platform.trim() : '';
  if (!trimmed) return 'Unknown';
  if (trimmed === 'win32') return 'Windows';
  if (trimmed === 'darwin') return 'macOS';
  if (trimmed === 'linux') return 'Linux';
  return trimmed;
}

/**
 * Reports whether desktop GUI launchers are available (`DISPLAY` or `WAYLAND_DISPLAY` on Linux).
 */
export function hasGraphicalSession(platform = process.platform, env = process.env) {
  if (platform !== 'linux') return true;
  return Boolean(env?.DISPLAY?.trim() || env?.WAYLAND_DISPLAY?.trim());
}

function runPreview() {
  const caps = detectTerminalCapabilities({
    stream: process.stdout,
    env: { ...process.env, PKGSTEWARD_CONSOLE_UI: 'branded' },
  });
  const version = readRootVersion();
  const { webUrl, apiUrl, docsUrl } = resolvePreviewUrls();

  process.stdout.write('\n');
  process.stdout.write(
    `${renderHeroBanner({
      modeBadge: 'SETUP',
      subtitle: 'Workspace Bootstrap',
      version,
      meta: `Node ${process.version} · pnpm 11 · ${formatPlatformName(process.platform)}`,
      caps,
    })}\n\n`,
  );
  process.stdout.write(`${renderDivider(caps)}\n\n`);
  process.stdout.write(`${renderRailStart('Installing workspace dependencies (2 apps)', caps)}\n`);
  process.stdout.write(`${renderRailGap(caps)}\n`);
  process.stdout.write(`${renderProgressLine(2, 2, '6.5s', caps)}\n`);
  process.stdout.write(`${renderRailGap(caps)}\n`);
  process.stdout.write(`${renderRailStep('success', 'Backend API   apps/api', '2.4s', caps)}\n`);
  process.stdout.write(`${renderRailStep('success', 'Web Studio    apps/web', '4.1s', caps)}\n`);
  process.stdout.write(`${renderRailGap(caps)}\n`);
  process.stdout.write(
    `${renderCard({
      title: 'Workspace Ready',
      rightText: '6.5s',
      tone: 'success',
      prefixFirst: caps.unicode ? '  ╰─ ' : '  +- ',
      prefixRest: '     ',
      rows: [
        formatCommandHint('pnpm dev', 'Start API + Web in development mode', 18, caps),
        formatCommandHint('pnpm build', 'Build both apps for production', 18, caps),
        formatCommandHint('pnpm plugins:setup', 'Sync default bundled plugins', 18, caps),
      ],
      caps,
    })}\n\n`,
  );

  process.stdout.write(
    `${renderHeroBanner({
      modeBadge: 'DEV',
      subtitle: 'Local Package & Workspace Steward',
      version,
      meta: `Node ${process.version} · pnpm 11 · Sequential Boot (API -> Web)`,
      caps,
    })}\n\n`,
  );
  process.stdout.write(`${renderDivider(caps)}\n\n`);
  process.stdout.write(`${renderRailStart('Booting local workspace (API -> Web)', caps)}\n`);
  process.stdout.write(`${renderRailStep('info', 'Starting Backend API (apps/api)...', '', caps)}\n`);
  process.stdout.write(`${formatServicePrefix('api', caps)}  [Nest] Application is running on: ${apiUrl}\n`);
  process.stdout.write(`${renderRailStep('success', 'Backend API ready', '1.9s', caps)}\n`);
  process.stdout.write(`${renderRailStep('info', 'Starting Web Studio (apps/web)...', '', caps)}\n`);
  process.stdout.write(`${formatServicePrefix('web', caps)}  Local:   ${webUrl}\n`);
  process.stdout.write(`${renderRailStep('success', 'Web Studio ready', '1.4s', caps)}\n`);
  process.stdout.write(`${renderRailGap(caps)}\n`);
  const webLink = hyperlink(webUrl, webUrl, caps);
  const apiLink = hyperlink(apiUrl, apiUrl, caps);
  const docsLink = hyperlink(docsUrl, docsUrl, caps);
  process.stdout.write(
    `${renderCard({
      title: 'PkgSteward Live',
      rightText: 'ready in 3.3s',
      tone: 'success',
      prefixFirst: caps.unicode ? '  ╰─ ' : '  +- ',
      prefixRest: '     ',
      rows: [
        `${formatCardTag('WEB', 'web', caps)} ${webLink}`,
        `${formatCardTag('API', 'api', caps)} ${apiLink}`,
        `${formatCardTag('DOCS', 'docs', caps)} ${docsLink}`,
      ],
      footer: 'Ctrl+Click URL to open · Press Ctrl+C to stop cleanly',
      caps,
    })}\n`,
  );
  process.stdout.write(`${formatServicePrefix('api', caps)}  GET /api/v1/health 200 4ms\n`);
  process.stdout.write(`${formatServicePrefix('web', caps)}  GET / 200 in 38ms\n\n`);
}

function normalizeEntryPath(filePath) {
  try {
    return realpathSync(filePath);
  } catch {
    return resolve(filePath);
  }
}

const isMainModule =
  process.argv[1] !== undefined &&
  (process.platform === 'win32'
    ? normalizeEntryPath(process.argv[1]).toLowerCase() === normalizeEntryPath(fileURLToPath(import.meta.url)).toLowerCase()
    : normalizeEntryPath(process.argv[1]) === normalizeEntryPath(fileURLToPath(import.meta.url)));

if (isMainModule) {
  if (process.argv.includes('--preview')) {
    runPreview();
  } else {
    console.log('Usage: node scripts/cli/console-ui.mjs --preview');
  }
}
