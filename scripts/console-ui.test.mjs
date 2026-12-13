import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  EMBLEM_LINES_ASCII,
  EMBLEM_LINES_UNICODE,
  createSpinner,
  detectTerminalCapabilities,
  formatDuration,
  formatServicePrefix,
  hyperlink,
  renderCard,
  renderDivider,
  renderErrorLine,
  renderHeroBanner,
  renderProgressLine,
  renderRailStart,
  renderRailStep,
  renderShutdownLine,
  resolvePreviewUrls,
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

test('wider 19-col 3D package cube emblem has uniform visible width across all 6 rows', () => {
  assert.equal(EMBLEM_LINES_UNICODE.length, 6);
  for (const [idx, line] of EMBLEM_LINES_UNICODE.entries()) {
    assert.equal(visibleWidth(line), 19, `Unicode emblem row ${idx} width`);
  }

  assert.equal(EMBLEM_LINES_ASCII.length, 6);
  for (const [idx, line] of EMBLEM_LINES_ASCII.entries()) {
    assert.equal(visibleWidth(line), 19, `ASCII emblem row ${idx} width`);
  }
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

test('renderHeroBanner adapts between wide Unicode, narrow (<72 cols), and legacy Windows ASCII', () => {
  const wideCaps = detectTerminalCapabilities({
    stream: { isTTY: true, columns: 100 },
    env: { WT_SESSION: '1' },
    platform: 'win32',
  });
  const wideBanner = renderHeroBanner({
    modeBadge: 'DEV',
    subtitle: 'Local Package & Workspace Steward',
    version: '1.0.0',
    meta: 'Node v24.1.0 · pnpm 11 · Sequential Boot',
    caps: wideCaps,
  });
  const wideLines = wideBanner.split('\n');
  assert.equal(wideLines.length, 6);
  assert.ok(wideLines.some((line) => visibleWidth(line).toString() && line.includes('Local Package & Workspace Steward')));
  assert.ok(wideLines.some((line) => line.includes('DEV')));
  for (const line of wideLines) {
    assert.ok(visibleWidth(line) <= 100, `Wide hero line overflowed 100 cols: ${visibleWidth(line)}`);
  }

  const narrowCaps = detectTerminalCapabilities({
    stream: { isTTY: true, columns: 60 },
    env: { WT_SESSION: '1' },
    platform: 'win32',
  });
  const narrowBanner = renderHeroBanner({
    modeBadge: 'SETUP',
    subtitle: 'Workspace Bootstrap',
    version: '1.0.0',
    meta: 'Node v24.1.0 · pnpm 11 · Windows',
    caps: narrowCaps,
  });
  const narrowLines = narrowBanner.split('\n');
  assert.equal(narrowLines.length, 2);
  for (const line of narrowLines) {
    assert.ok(visibleWidth(line) <= 60, `Narrow hero overflowed: ${visibleWidth(line)}`);
  }
  const plainNarrow = stripFormatting(narrowBanner);
  assert.ok(plainNarrow.includes('PkgSteward'));
  assert.ok(plainNarrow.includes('SETUP'));

  const asciiCaps = detectTerminalCapabilities({
    stream: { isTTY: true, columns: 96 },
    env: { PKGSTEWARD_CONSOLE_UI: 'branded', NO_COLOR: '1' },
    platform: 'win32',
  });
  const asciiBanner = renderHeroBanner({
    modeBadge: 'BUILD',
    subtitle: 'Production Build',
    version: '1.0.0',
    meta: 'Node v24 · pnpm 11',
    caps: asciiCaps,
  });
  assert.doesNotMatch(asciiBanner, /[^\x00-\x7F]/);
  assert.ok(asciiBanner.includes('PKG STEWARD'));
  assert.ok(asciiBanner.includes('[BUILD]'));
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

  const asciiEnv = { ...process.env, NO_COLOR: '1', COLUMNS: '90' };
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
