import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  EMBLEM_PIXELS,
  createLogRingBuffer,
  createSpinner,
  detectTerminalCapabilities,
  formatAge,
  formatBytes,
  formatDuration,
  formatPlatformName,
  formatServicePrefix,
  formatStatusBadge,
  hasGraphicalSession,
  hyperlink,
  isBootDiagnosticLine,
  parseEnvSafe,
  renderBar,
  renderCard,
  renderDivider,
  renderEmblem,
  renderErrorLine,
  renderHeroBanner,
  renderProgressLine,
  renderRailStart,
  renderRailStep,
  renderSectionHeader,
  renderShutdownLine,
  renderTable,
  resolvePreviewUrls,
  sanitizeChildOutputLine,
  stripFormatting,
  visibleWidth,
} from './console-ui.mjs';

test('detectTerminalCapabilities handles TTY, plain/CI flags, forced overrides, and Windows terminals', () => {
  const ttyStream = { isTTY: true, columns: 100 };
  const nonTtyStream = { isTTY: false, columns: 100 };

  const modernWin = detectTerminalCapabilities({
    stream: ttyStream,
    env: { WT_SESSION: '1' },
    platform: 'win32',
  });
  assert.equal(modernWin.mode, 'branded');
  assert.equal(modernWin.unicode, true);
  assert.equal(modernWin.colorLevel, 'truecolor');
  assert.equal(modernWin.hyperlinks, true);
  assert.equal(modernWin.columns, 100);

  const vscodeWin = detectTerminalCapabilities({
    stream: ttyStream,
    env: { TERM_PROGRAM: 'vscode' },
    platform: 'win32',
  });
  assert.equal(vscodeWin.mode, 'branded');
  assert.equal(vscodeWin.unicode, true);
  assert.equal(vscodeWin.colorLevel, 'truecolor');
  assert.equal(vscodeWin.hyperlinks, true);

  const legacyWin = detectTerminalCapabilities({
    stream: ttyStream,
    env: {},
    platform: 'win32',
  });
  assert.equal(legacyWin.mode, 'branded');
  assert.equal(legacyWin.unicode, false);
  assert.equal(legacyWin.hyperlinks, false);
  assert.equal(legacyWin.colorLevel, 'ansi16');

  const macTerm = detectTerminalCapabilities({
    stream: ttyStream,
    env: { TERM: 'xterm-256color' },
    platform: 'darwin',
  });
  assert.equal(macTerm.mode, 'branded');
  assert.equal(macTerm.unicode, true);

  const piped = detectTerminalCapabilities({
    stream: nonTtyStream,
    env: { WT_SESSION: '1' },
    platform: 'win32',
  });
  assert.equal(piped.mode, 'plain');
  assert.equal(piped.colorLevel, 'none');

  for (const envCase of [
    { NO_COLOR: '1' },
    { NO_COLOR: '' },
    { FORCE_COLOR: '0' },
    { TERM: 'dumb' },
    { CI: 'true' },
  ]) {
    const caps = detectTerminalCapabilities({ stream: ttyStream, env: envCase, platform: 'linux' });
    assert.equal(caps.mode, 'plain', JSON.stringify(envCase));
    assert.equal(caps.colorLevel, 'none', JSON.stringify(envCase));
  }

  const forcedBrandedNoColor = detectTerminalCapabilities({
    stream: nonTtyStream,
    env: { PKGSTEWARD_CONSOLE_UI: 'branded', NO_COLOR: '1', COLUMNS: '64' },
    platform: 'win32',
  });
  assert.equal(forcedBrandedNoColor.mode, 'branded');
  assert.equal(forcedBrandedNoColor.colorLevel, 'none');
  assert.equal(forcedBrandedNoColor.unicode, false);
  assert.equal(forcedBrandedNoColor.columns, 64);

  const forcedPlain = detectTerminalCapabilities({
    stream: ttyStream,
    env: { PKGSTEWARD_CONSOLE_UI: 'plain', WT_SESSION: '1' },
    platform: 'win32',
  });
  assert.equal(forcedPlain.mode, 'plain');
});

test('visibleWidth accurately strips SGR ANSI and OSC-8 hyperlink sequences', () => {
  const sgrText = '\x1b[31;1mPKG\x1b[0m \x1b[97mSTEWARD\x1b[0m';
  assert.equal(visibleWidth(sgrText), 11);

  const osc8Bel = '\x1b]8;;http://127.0.0.1:24680/\x07http://127.0.0.1:24680/\x1b]8;;\x07';
  assert.equal(visibleWidth(osc8Bel), 'http://127.0.0.1:24680/'.length);

  const osc8St = '\x1b]8;;https://github.com/LienThuan04/PkgSteward\x1b\\repo\x1b]8;;\x1b\\';
  assert.equal(visibleWidth(osc8St), 4);
});

test('26x22 borderless half-block pixel emblem renders 11 uniform 26-col rows matching logo.tsx colors across modes', () => {
  assert.equal(EMBLEM_PIXELS.length, 22);
  for (const [idx, row] of EMBLEM_PIXELS.entries()) {
    assert.equal(row.length, 26, `EMBLEM_PIXELS row ${idx} pixel width`);
    assert.match(row, /^[.RW]+$/, `EMBLEM_PIXELS row ${idx} palette keys`);
    assert.doesNotMatch(row, /[▓▒K]/);
  }

  const truecolorCaps = detectTerminalCapabilities({
    stream: { isTTY: true, columns: 100 },
    env: { WT_SESSION: '1' },
    platform: 'win32',
  });
  const tcRows = renderEmblem(truecolorCaps);
  assert.equal(tcRows.length, 11);
  for (const [idx, row] of tcRows.entries()) {
    assert.equal(visibleWidth(row), 26, `truecolor emblem row ${idx} width`);
    assert.doesNotMatch(row, /[▓▒]/);
  }
  const joinedTc = tcRows.join('\n');
  assert.ok(joinedTc.includes('230;0;35'), 'must use logo.tsx / default.css #e60023 crimson RGB');
  assert.ok(joinedTc.includes('255;255;255'), 'must use logo.tsx white cradle RGB');
  assert.doesNotMatch(joinedTc, /(?:30;31;38|15;16;20)/, 'borderless CLI emblem omits square tile background');

  const ansi16Caps = detectTerminalCapabilities({
    stream: { isTTY: true, columns: 100 },
    env: { TERM: 'xterm' },
    platform: 'linux',
  });
  assert.equal(ansi16Caps.colorLevel, 'ansi16');
  const ansiRows = renderEmblem(ansi16Caps);
  assert.equal(ansiRows.length, 11);
  for (const [idx, row] of ansiRows.entries()) {
    assert.equal(visibleWidth(row), 26, `ansi16 emblem row ${idx} width`);
  }

  const monoUnicodeCaps = detectTerminalCapabilities({
    stream: { isTTY: true, columns: 100 },
    env: { PKGSTEWARD_CONSOLE_UI: 'branded', NO_COLOR: '1', TERM: 'xterm' },
    platform: 'linux',
  });
  const monoRows = renderEmblem(monoUnicodeCaps);
  assert.equal(monoRows.length, 11);
  for (const [idx, row] of monoRows.entries()) {
    assert.equal(visibleWidth(row), 26, `mono unicode emblem row ${idx} width`);
    assert.doesNotMatch(row, /\x1b/);
  }
  assert.match(monoRows.join(''), /[█▀▄]/);

  const asciiCaps = detectTerminalCapabilities({
    stream: { isTTY: true, columns: 100 },
    env: { PKGSTEWARD_CONSOLE_UI: 'branded', NO_COLOR: '1' },
    platform: 'win32',
  });
  const asciiRows = renderEmblem(asciiCaps);
  assert.equal(asciiRows.length, 11);
  for (const [idx, row] of asciiRows.entries()) {
    assert.equal(visibleWidth(row), 26, `ASCII emblem row ${idx} width`);
    assert.doesNotMatch(row, /[^\x00-\x7F]/);
  }
  assert.match(asciiRows.join(''), /[@#:]/);
});

test('hyperlink wraps only valid http/https URLs when terminal supports OSC-8', () => {
  const supported = detectTerminalCapabilities({
    stream: { isTTY: true, columns: 100 },
    env: { WT_SESSION: '1' },
    platform: 'win32',
  });
  const unsupported = detectTerminalCapabilities({
    stream: { isTTY: true, columns: 100 },
    env: {},
    platform: 'win32',
  });

  const wrapped = hyperlink('http://127.0.0.1:24680', 'http://127.0.0.1:24680', supported);
  assert.ok(wrapped.includes('\x1b]8;;http://127.0.0.1:24680/\x07'));
  assert.equal(visibleWidth(wrapped), 'http://127.0.0.1:24680'.length);

  assert.equal(hyperlink('http://127.0.0.1:24680', 'local', unsupported), 'local');
  assert.equal(hyperlink('file:///C:/Windows/win.ini', 'local', supported), 'local');
  assert.equal(hyperlink('javascript:alert(1)', 'bad', supported), 'bad');
  assert.equal(hyperlink('not-a-url', 'raw', supported), 'raw');
});

test('renderHeroBanner adapts between 11-row wide Unicode (>=76), wide ASCII (>=82), and narrow compact modes', () => {
  const wide76Caps = detectTerminalCapabilities({
    stream: { isTTY: true, columns: 76 },
    env: { WT_SESSION: '1' },
    platform: 'win32',
  });
  const wide76Banner = renderHeroBanner({
    modeBadge: 'DEV',
    subtitle: 'Local Package & Workspace Steward',
    version: '1.0.0',
    meta: 'Node v24.1.0 · pnpm 11 · Sequential Boot',
    caps: wide76Caps,
  });
  const wide76Lines = wide76Banner.split('\n');
  assert.equal(wide76Lines.length, 11);
  for (const [idx, line] of wide76Lines.entries()) {
    assert.ok(visibleWidth(line) <= 76, `Wide 76 hero row ${idx} overflowed: ${visibleWidth(line)}`);
    if (idx < 3 || idx > 7) {
      assert.equal(visibleWidth(line), 28, `Row ${idx} outside right block must be indent + 26 cols`);
    }
  }
  assert.ok(stripFormatting(wide76Lines[6]).includes('Local Package & Workspace Steward'));
  assert.ok(stripFormatting(wide76Lines[7]).includes('DEV'));

  const narrow75Caps = detectTerminalCapabilities({
    stream: { isTTY: true, columns: 75 },
    env: { WT_SESSION: '1' },
    platform: 'win32',
  });
  const narrow75Lines = renderHeroBanner({
    modeBadge: 'DEV',
    subtitle: 'Workspace',
    version: '1.0.0',
    meta: 'Node v24',
    caps: narrow75Caps,
  }).split('\n');
  assert.equal(narrow75Lines.length, 2);
  for (const line of narrow75Lines) {
    assert.ok(visibleWidth(line) <= 75, `Narrow 75 hero overflowed: ${visibleWidth(line)}`);
  }

  const narrow60Caps = detectTerminalCapabilities({
    stream: { isTTY: true, columns: 60 },
    env: { WT_SESSION: '1' },
    platform: 'win32',
  });
  const narrowBanner = renderHeroBanner({
    modeBadge: 'SETUP',
    subtitle: 'Workspace Bootstrap',
    version: '1.0.0',
    meta: 'Node v24.1.0 · pnpm 11 · Windows',
    caps: narrow60Caps,
  });
  const narrowLines = narrowBanner.split('\n');
  assert.equal(narrowLines.length, 2);
  for (const line of narrowLines) {
    assert.ok(visibleWidth(line) <= 60, `Narrow 60 hero overflowed: ${visibleWidth(line)}`);
  }
  const plainNarrow = stripFormatting(narrowBanner);
  assert.ok(plainNarrow.includes('PkgSteward'));
  assert.ok(plainNarrow.includes('SETUP'));

  const ascii82Caps = detectTerminalCapabilities({
    stream: { isTTY: true, columns: 82 },
    env: { PKGSTEWARD_CONSOLE_UI: 'branded', NO_COLOR: '1' },
    platform: 'win32',
  });
  const asciiBanner = renderHeroBanner({
    modeBadge: 'BUILD',
    subtitle: 'Production Build',
    version: '1.0.0',
    meta: 'Node v24 · pnpm 11',
    caps: ascii82Caps,
  });
  const asciiLines = asciiBanner.split('\n');
  assert.equal(asciiLines.length, 11);
  assert.doesNotMatch(asciiBanner, /[^\x00-\x7F]/);
  for (const [idx, line] of asciiLines.entries()) {
    assert.ok(visibleWidth(line) <= 82, `ASCII 82 hero row ${idx} overflowed: ${visibleWidth(line)}`);
  }
  assert.ok(asciiBanner.includes('PKG STEWARD'));
  assert.ok(asciiBanner.includes('[BUILD]'));

  const ascii81Caps = detectTerminalCapabilities({
    stream: { isTTY: true, columns: 81 },
    env: { PKGSTEWARD_CONSOLE_UI: 'branded', NO_COLOR: '1' },
    platform: 'win32',
  });
  const ascii81Lines = renderHeroBanner({
    modeBadge: 'BUILD',
    subtitle: 'Production Build',
    version: '1.0.0',
    meta: 'Node v24',
    caps: ascii81Caps,
  }).split('\n');
  assert.equal(ascii81Lines.length, 2);
  for (const line of ascii81Lines) {
    assert.ok(visibleWidth(line) <= 81);
  }
});

test('sanitizeChildOutputLine, isBootDiagnosticLine, and createLogRingBuffer guard console streams', () => {
  assert.equal(sanitizeChildOutputLine('\x1b[2J\x1b[3J\x1b[H'), '');
  assert.equal(sanitizeChildOutputLine('\x1bc\x1b[?1049h\x1b[?25h'), '');
  assert.equal(
    sanitizeChildOutputLine('\r\x1b[32m[Nest]\x1b[39m ready\x1b[0K'),
    '\x1b[32m[Nest]\x1b[39m ready',
  );
  const osc8 = hyperlink('http://127.0.0.1:24680', 'web', { hyperlinks: true });
  assert.equal(sanitizeChildOutputLine(`${osc8}\x1b[2K`), osc8);

  assert.equal(isBootDiagnosticLine('src/main.ts(10,5): error TS2345: bad type'), true);
  assert.equal(isBootDiagnosticLine('Found 2 errors. Watching for file changes.'), true);
  assert.equal(isBootDiagnosticLine('[Nest] 123  ERROR [ExceptionHandler] listen EADDRINUSE'), true);
  assert.equal(isBootDiagnosticLine('[Nest] 123  LOG [RoutesResolver] HealthController'), false);
  assert.equal(isBootDiagnosticLine('Found 0 errors. Watching for file changes.'), false);

  const ring = createLogRingBuffer({ maxLines: 2, maxBytes: 20 });
  ring.push('stdout', 'line1');
  ring.push('stdout', 'line2');
  assert.equal(ring.isTruncated(), false);
  ring.push('stderr', 'line3');
  assert.equal(ring.isTruncated(), true);
  assert.deepEqual(ring.getEntries(), [
    { stream: 'stdout', line: 'line2' },
    { stream: 'stderr', line: 'line3' },
  ]);
  ring.clear();
  assert.deepEqual(ring.getEntries(), []);
  assert.equal(ring.isTruncated(), false);
});

test('renderCard maintains exact uniform box width for Unicode, ASCII, OSC-8 links, and rail prefixes', () => {
  const unicodeCaps = detectTerminalCapabilities({
    stream: { isTTY: true, columns: 100 },
    env: { WT_SESSION: '1' },
    platform: 'win32',
  });
  const url = hyperlink('http://127.0.0.1:24680', 'http://127.0.0.1:24680', unicodeCaps);
  const card = renderCard({
    title: 'PkgSteward Live',
    rightText: 'ready in 3.3s',
    rows: [
      `WEB   Web Studio   ${url}`,
      'API   REST API     http://127.0.0.1:24681/api/v1',
    ],
    footer: 'Ctrl+Click URL to open · Press Ctrl+C to stop',
    tone: 'success',
    width: 66,
    prefixFirst: '  ╰─ ',
    prefixRest: '     ',
    caps: unicodeCaps,
  });

  const lines = card.split('\n').map(stripFormatting);
  assert.ok(lines[0].startsWith('  ╰─ ╭'));
  for (let i = 1; i < lines.length; i += 1) {
    assert.ok(lines[i].startsWith('     │') || lines[i].startsWith('     ╰'));
  }
  for (const line of card.split('\n')) {
    assert.equal(visibleWidth(line), 5 + 66, `Misaligned card line width: ${visibleWidth(line)}`);
  }

  const asciiCaps = detectTerminalCapabilities({
    stream: { isTTY: true, columns: 90 },
    env: { NO_COLOR: '1' },
    platform: 'win32',
  });
  const asciiCard = renderCard({
    title: 'Workspace Ready',
    rightText: '6.5s',
    rows: ['pnpm dev   Start development servers'],
    width: 60,
    prefixFirst: '  +-- ',
    prefixRest: '      ',
    caps: asciiCaps,
  });
  assert.doesNotMatch(asciiCard, /[^\x00-\x7F]/);
  for (const line of asciiCard.split('\n')) {
    assert.equal(visibleWidth(line), 6 + 60);
  }

  // Important #1 & #2 & Minor #1/#3/#4: ASCII [ERR] top border alignment, multiline normalization, zero trailing OSC-8 past clip, narrow widths.
  const clippedAsciiErrCard = renderCard({
    title: 'Long Error Title Exceeding Compact Width',
    rightText: '12.3s',
    tone: 'error',
    rows: [
      `line1\r\nline2\tcol`,
      `${'A'.repeat(36)}${hyperlink('http://127.0.0.1:24680', 'http://127.0.0.1:24680', unicodeCaps)}`,
    ],
    width: 44,
    caps: asciiCaps,
  });
  for (const line of clippedAsciiErrCard.split('\n')) {
    assert.equal(visibleWidth(line), 44, `ASCII error card line misaligned: ${line}`);
  }
  assert.doesNotMatch(clippedAsciiErrCard, /\x1b\]8;;/);
  assert.ok(clippedAsciiErrCard.includes('line1 line2  col'));

  const ultraNarrowCaps = detectTerminalCapabilities({
    stream: { isTTY: true, columns: 38 },
    env: { WT_SESSION: '1', NO_COLOR: undefined },
    platform: 'linux',
  });
  assert.equal(ultraNarrowCaps.mode, 'branded');
  assert.ok(visibleWidth(renderDivider(ultraNarrowCaps)) <= 38);
  assert.ok(visibleWidth(renderRailStep('success', 'Very long label for narrow box', '1.2s', ultraNarrowCaps)) <= 38);
  for (const line of renderCard({ title: 'Compact', rightText: '1s', rows: ['item'], caps: ultraNarrowCaps }).split('\n')) {
    assert.ok(visibleWidth(line) <= 38, `Narrow card overflowed 38: ${visibleWidth(line)}`);
  }
});

test('progress bar, duration formatting, dividers, and service prefixes render cleanly', () => {
  const unicodeCaps = detectTerminalCapabilities({
    stream: { isTTY: true, columns: 88 },
    env: { WT_SESSION: '1' },
    platform: 'win32',
  });
  const plainCaps = detectTerminalCapabilities({
    stream: { isTTY: false },
    env: {},
    platform: 'win32',
  });

  assert.equal(formatDuration(450), '450ms');
  assert.equal(formatDuration(2410), '2.4s');
  assert.equal(formatDuration(65000), '1m 5s');

  const progress = renderProgressLine(1, 2, '4.2s', unicodeCaps);
  assert.ok(progress.includes('50%'));
  assert.ok(progress.includes('1/2 done'));

  assert.equal(formatServicePrefix('api', plainCaps), '[api]');
  assert.equal(formatServicePrefix('web', plainCaps), '[web]');

  const brandedApi = formatServicePrefix('api', unicodeCaps);
  const brandedWeb = formatServicePrefix('web', unicodeCaps);
  assert.equal(visibleWidth(brandedApi), visibleWidth(brandedWeb));
  assert.match(brandedApi, /API/);
  assert.match(brandedWeb, /WEB/);

  const asciiCaps = detectTerminalCapabilities({
    stream: { isTTY: true, columns: 88 },
    env: { NO_COLOR: '1' },
    platform: 'win32',
  });
  const divider = renderDivider(unicodeCaps);
  assert.ok(visibleWidth(divider) <= 88);
  assert.ok(renderRailStart('Installing', unicodeCaps).includes('Installing'));
  assert.ok(renderRailStep('success', 'Backend API', '2.4s', unicodeCaps).includes('2.4s'));
  assert.ok(stripFormatting(renderErrorLine('apps/api', 'exit code 1', unicodeCaps)).includes('apps/api: exit code 1'));
  assert.ok(stripFormatting(renderShutdownLine('success', 'Stopped · clean — done', asciiCaps)).includes('Stopped | clean - done'));
});

test('createSpinner updates TTY stream, pauses cleanly, clears on stop, and is no-op in plain mode', async () => {
  const chunks = [];
  const mockTty = {
    isTTY: true,
    columns: 90,
    write(chunk) {
      chunks.push(String(chunk));
      return true;
    },
  };
  const unicodeCaps = detectTerminalCapabilities({
    stream: mockTty,
    env: { WT_SESSION: '1' },
    platform: 'win32',
  });

  const spinner = createSpinner(mockTty, unicodeCaps);
  spinner.start('Installing Backend API');
  spinner.update('Installing Web Studio');
  await new Promise((r) => setTimeout(r, 110));
  spinner.pause();
  spinner.resume();
  spinner.stop();

  assert.ok(chunks.some((c) => c.includes('Installing Backend API')));
  assert.ok(chunks.some((c) => c.includes('Installing Web Studio')));
  assert.equal(chunks.at(-1), '\r\x1b[2K');

  const plainChunks = [];
  const plainSpinner = createSpinner(
    { isTTY: false, write(c) { plainChunks.push(String(c)); } },
    detectTerminalCapabilities({ stream: { isTTY: false }, env: {}, platform: 'linux' }),
  );
  plainSpinner.start('No-op');
  plainSpinner.stop();
  assert.equal(plainChunks.length, 0);
});

test('console-ui.mjs --preview runs cleanly in wide UTF-8, narrow 60-col, and legacy ASCII modes', () => {
  const scriptPath = new URL('./console-ui.mjs', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');

  const wide = spawnSync(process.execPath, [scriptPath, '--preview'], {
    env: { ...process.env, WT_SESSION: '1', COLUMNS: '100' },
    encoding: 'utf8',
    timeout: 5000,
  });
  assert.equal(wide.status, 0, wide.stderr);
  assert.ok(wide.stdout.includes('Workspace Ready'));
  assert.ok(wide.stdout.includes('PkgSteward Live'));

  const narrow = spawnSync(process.execPath, [scriptPath, '--preview'], {
    env: { ...process.env, WT_SESSION: '1', COLUMNS: '60' },
    encoding: 'utf8',
    timeout: 5000,
  });
  assert.equal(narrow.status, 0, narrow.stderr);

  const asciiEnv = { ...process.env, NO_COLOR: '1', TERM: 'dumb', COLUMNS: '90' };
  delete asciiEnv.WT_SESSION;
  delete asciiEnv.TERM_PROGRAM;
  delete asciiEnv.ConEmuPID;
  delete asciiEnv.ALACRITTY_LOG;
  delete asciiEnv.WEZTERM_EXECUTABLE;
  const ascii = spawnSync(process.execPath, [scriptPath, '--preview'], {
    env: asciiEnv,
    encoding: 'utf8',
    timeout: 5000,
  });
  assert.equal(ascii.status, 0, ascii.stderr);
  assert.ok(ascii.stdout.includes('PKG STEWARD'));
});

test('resolvePreviewUrls reads env and .env files dynamically, handles IPv6, and rejects non-loopback inputs', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'pkgsteward-preview-urls-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'apps/web'), { recursive: true });
  mkdirSync(join(root, 'apps/api'), { recursive: true });

  writeFileSync(join(root, 'apps/web/.env'), 'HOST=localhost\nPORT=31000\n');
  writeFileSync(join(root, 'apps/web/.env.local'), 'PORT=32000\n');
  writeFileSync(
    join(root, 'apps/api/.env'),
    'HOST=::1\nPORT=32001\nGLOBAL_PREFIX=api\nVERSION=2\n',
  );

  const fromFiles = resolvePreviewUrls({ rootDir: root, env: {} });
  assert.deepEqual(fromFiles, {
    webUrl: 'http://localhost:32000',
    apiUrl: 'http://[::1]:32001/api/v2',
    docsUrl: 'http://[::1]:32001/swagger',
  });

  const fromEnv = resolvePreviewUrls({
    rootDir: root,
    env: {
      HOST: '::1',
      PORT: '35555',
      API_BASE_URL: 'http://127.0.0.1:35556/api/v1',
    },
  });
  assert.deepEqual(fromEnv, {
    webUrl: 'http://[::1]:35555',
    apiUrl: 'http://127.0.0.1:35556/api/v1',
    docsUrl: 'http://127.0.0.1:35556/swagger',
  });

  const invalidRejected = resolvePreviewUrls({
    rootDir: join(root, 'missing'),
    env: {
      HOST: '0.0.0.0',
      PORT: '99999',
      API_BASE_URL: 'https://evil.example.com/api/v1',
    },
  });
  assert.deepEqual(invalidRejected, {
    webUrl: 'http://127.0.0.1:24680',
    apiUrl: 'http://127.0.0.1:24681/api/v1',
    docsUrl: 'http://127.0.0.1:24681/swagger',
  });

  const scriptPath = new URL('./console-ui.mjs', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
  const cliPreview = spawnSync(process.execPath, [scriptPath, '--preview'], {
    env: {
      ...process.env,
      WT_SESSION: '1',
      COLUMNS: '100',
      HOST: 'localhost',
      PORT: '39080',
      API_BASE_URL: 'http://localhost:39081/api/v1',
    },
    encoding: 'utf8',
    timeout: 5000,
  });
  assert.equal(cliPreview.status, 0, cliPreview.stderr);
  const plainCli = stripFormatting(cliPreview.stdout);
  assert.ok(plainCli.includes('http://localhost:39080'));
  assert.ok(plainCli.includes('http://localhost:39081/api/v1'));
  assert.ok(plainCli.includes('http://localhost:39081/swagger'));
});

test('formatBytes, renderBar, renderSectionHeader, formatStatusBadge, and renderTable handle Unicode, narrow, and ASCII modes', () => {
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(-5), '0 B');
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(14541), '14.2 KB');
  assert.equal(formatBytes(86.4 * 1024 * 1024), '86.4 MB');
  assert.equal(formatBytes(1.24 * 1024 * 1024 * 1024), '1.24 GB');
  assert.equal(formatBytes(2.1 * 1024 ** 4), '2.10 TB');

  // Explicit --size-unit support
  assert.equal(formatBytes(0, { unit: 'mb' }), '0.00 MB');
  assert.equal(formatBytes(512 * 1024, { unit: 'mb' }), '0.50 MB');
  assert.equal(formatBytes(142.5 * 1024 * 1024, { unit: 'mb' }), '142.5 MB');
  assert.equal(formatBytes(0, { unit: 'gb' }), '0.00 GB');
  assert.equal(formatBytes(150 * 1024 * 1024, { unit: 'gb' }), '0.15 GB');
  assert.equal(formatBytes(1.5 * 1024 ** 3, { unit: 'gb' }), '1.50 GB');

  // Compact workspace age formatter
  assert.equal(formatAge(null), '-');
  assert.equal(formatAge(undefined, { unknownLabel: 'unknown' }), 'unknown');
  assert.equal(formatAge(0), 'today');
  assert.equal(formatAge(0.8), 'today');
  assert.equal(formatAge(5), '5d');
  assert.equal(formatAge(21), '3w');
  assert.equal(formatAge(95), '3mo');
  assert.equal(formatAge(420), '1.2y');

  const truecolorCaps = detectTerminalCapabilities({
    stream: { isTTY: true, columns: 92 },
    env: { WT_SESSION: '1' },
    platform: 'win32',
  });
  const narrowCaps = detectTerminalCapabilities({
    stream: { isTTY: true, columns: 56 },
    env: { WT_SESSION: '1' },
    platform: 'win32',
  });
  const asciiNoColorCaps = detectTerminalCapabilities({
    stream: { isTTY: true, columns: 80 },
    env: { PKGSTEWARD_CONSOLE_UI: 'branded', NO_COLOR: '1' },
    platform: 'win32',
  });
  const plainCaps = detectTerminalCapabilities({
    stream: { isTTY: false, columns: 80 },
    env: {},
    platform: 'linux',
  });

  const barUni = renderBar(0.5, 10, truecolorCaps);
  assert.equal(visibleWidth(barUni), 10);
  assert.match(stripFormatting(barUni), /^█{5}░{5}$/);

  const barAsc = renderBar(1.8, 8, asciiNoColorCaps);
  assert.equal(visibleWidth(barAsc), 8);
  assert.equal(barAsc, '########');
  assert.doesNotMatch(barAsc, /[^\x00-\x7F]/);

  const secUni = renderSectionHeader('Inspect & Diagnostics', truecolorCaps);
  assert.ok(stripFormatting(secUni).includes('Inspect & Diagnostics'));
  const cleanBanner = stripFormatting(
    renderHeroBanner({ modeBadge: 'CLEAN', subtitle: 'Safe Cleanup', version: '0.6.0-beta.2', caps: truecolorCaps }),
  );
  assert.match(cleanBanner, /CLEAN/);
  const secAsc = renderSectionHeader('Inspect & Diagnostics · Quick', asciiNoColorCaps);
  assert.doesNotMatch(secAsc, /[^\x00-\x7F]/);
  assert.doesNotMatch(secAsc, /\x1b/);

  assert.match(stripFormatting(formatStatusBadge('ok', 'Ready', truecolorCaps)), /^✔ Ready$/);
  assert.match(stripFormatting(formatStatusBadge('warn', 'Port busy', asciiNoColorCaps)), /^\[!\] Port busy$/);
  assert.match(stripFormatting(formatStatusBadge('fail', 'Missing', asciiNoColorCaps)), /^\[ERR\] Missing$/);
  assert.match(stripFormatting(formatStatusBadge('info', 'Note', asciiNoColorCaps)), /^\[\*\] Note$/);
  assert.match(stripFormatting(formatStatusBadge('info', 'Note', plainCaps)), /^● Note$/);

  const cols = [
    { key: 'name', label: 'Project', minWidth: 10 },
    { key: 'pm', label: 'PM', minWidth: 6 },
    { key: 'size', label: 'Size', align: 'right', minWidth: 8 },
    { key: 'path', label: 'Path', flex: true, minWidth: 12 },
  ];
  const sampleRows = [
    {
      name: 'pkgsteward-monorepo',
      pm: 'pnpm',
      size: formatBytes(125 * 1024 * 1024),
      path: 'D:\\Projects\\VeryLongWorkspaceFolder\\SubFolder\\pkgsteward-monorepo',
    },
    {
      name: 'web',
      pm: 'npm',
      size: formatBytes(840 * 1024),
      path: 'apps/web',
    },
  ];

  const uniTable = renderTable({ columns: cols, rows: sampleRows, caps: truecolorCaps });
  for (const line of uniTable.split('\n')) {
    assert.ok(visibleWidth(line) <= 92, `Unicode table overflowed 92 cols: ${visibleWidth(line)}`);
  }

  const narrowTable = renderTable({ columns: cols, rows: sampleRows, caps: narrowCaps });
  for (const line of narrowTable.split('\n')) {
    assert.ok(visibleWidth(line) <= 56, `Narrow table overflowed 56 cols: ${visibleWidth(line)}`);
  }

  const asciiTable = renderTable({ columns: cols, rows: sampleRows, caps: asciiNoColorCaps });
  assert.doesNotMatch(asciiTable, /[^\x00-\x7F]/);
  assert.doesNotMatch(asciiTable, /\x1b/);
  for (const line of asciiTable.split('\n')) {
    assert.ok(visibleWidth(line) <= 80, `ASCII table overflowed 80 cols: ${visibleWidth(line)}`);
  }

  const plainTable = renderTable({ columns: cols, rows: sampleRows, caps: plainCaps });
  assert.doesNotMatch(plainTable, /\x1b/);
});

test('formatPlatformName translates Node platform IDs into user-friendly OS labels', () => {
  assert.equal(formatPlatformName('win32'), 'Windows');
  assert.equal(formatPlatformName('darwin'), 'macOS');
  assert.equal(formatPlatformName('linux'), 'Linux');
  assert.equal(formatPlatformName(' freebsd '), 'freebsd');
  assert.equal(formatPlatformName(''), 'Unknown');
  assert.equal(formatPlatformName(null), 'Unknown');
  assert.equal(formatPlatformName(undefined), 'Unknown');
});

test('hasGraphicalSession detects desktop sessions on non-Linux hosts and requires X11/Wayland on Linux', () => {
  assert.equal(hasGraphicalSession('win32', {}), true);
  assert.equal(hasGraphicalSession('darwin', {}), true);
  assert.equal(hasGraphicalSession('linux', {}), false);
  assert.equal(hasGraphicalSession('linux', { DISPLAY: '   ', WAYLAND_DISPLAY: '' }), false);
  assert.equal(hasGraphicalSession('linux', { DISPLAY: ':0' }), true);
  assert.equal(hasGraphicalSession('linux', { WAYLAND_DISPLAY: 'wayland-0' }), true);
});

test('parseEnvSafe parses .env content safely even when falling back without node:util parseEnv', () => {
  const sample = '# comment\nHOST=127.0.0.1\r\nPORT="24690"\nQUOTED=\'single=val\'\nEMPTY=\n';
  assert.deepEqual(
    { ...parseEnvSafe(sample) },
    { HOST: '127.0.0.1', PORT: '24690', QUOTED: 'single=val', EMPTY: '' },
  );
  assert.deepEqual(
    { ...parseEnvSafe(sample, { utilParseEnv: null }) },
    { HOST: '127.0.0.1', PORT: '24690', QUOTED: 'single=val', EMPTY: '' },
  );
});
