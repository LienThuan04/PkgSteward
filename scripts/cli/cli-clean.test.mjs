import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import {
  appendCliAuditRecord,
  applyCleanTuiKey,
  createCleanTuiState,
  deleteCleanTargetSafe,
  getVisibleCleanTuiItems,
  openParentFolderSafe,
  renderCleanTuiFrame,
  runCleanCommand,
} from './cli-clean.mjs';
import { detectTerminalCapabilities, stripFormatting } from './console-ui.mjs';

function makeTempDir(t, prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function makeCaptureStream({ isTTY = false, columns = 88 } = {}) {
  let text = '';
  return {
    stream: {
      isTTY,
      columns,
      write(chunk) {
        text += String(chunk);
        return true;
      },
    },
    read: () => text,
  };
}

function makeSampleTargets() {
  return [
    {
      kind: 'node_modules',
      name: 'node_modules',
      path: 'D:\\Ws\\app-a\\node_modules',
      parentPath: 'D:\\Ws\\app-a',
      relativePath: 'app-a/node_modules',
      bytes: 50 * 1024 * 1024,
      ageDays: 120,
      isSensitive: false,
      sensitivityReason: null,
    },
    {
      kind: 'node_modules',
      name: 'node_modules',
      path: 'D:\\Ws\\app-b\\node_modules',
      parentPath: 'D:\\Ws\\app-b',
      relativePath: 'app-b/node_modules',
      bytes: 120 * 1024 * 1024,
      ageDays: 5,
      isSensitive: false,
      sensitivityReason: null,
    },
    {
      kind: 'node_modules',
      name: 'node_modules',
      path: 'D:\\Ws\\.vscode\\ext\\node_modules',
      parentPath: 'D:\\Ws\\.vscode\\ext',
      relativePath: '.vscode/ext/node_modules',
      bytes: 30 * 1024 * 1024,
      ageDays: 200,
      isSensitive: true,
      sensitivityReason: 'Inside sensitive home folder (.vscode)',
    },
  ];
}

test('clean TUI reducer handles navigation, multi-select, filter, sort cycle, open action, confirm cancel, and quit', () => {
  const targets = makeSampleTargets();
  let state = createCleanTuiState({ targets, rootDir: 'D:\\Ws', sort: 'size' });
  const visible0 = getVisibleCleanTuiItems(state);
  assert.equal(visible0[0].relativePath, 'app-b/node_modules');

  // Pressing Enter with empty selection stays in browse with guidance
  state = applyCleanTuiKey(state, '', { name: 'return' }).nextState;
  assert.equal(state.mode, 'browse');
  assert.match(state.statusMessage, /Press Space/);

  // Move down to app-a (cursor 1), toggle Space
  state = applyCleanTuiKey(state, 'j', { name: 'j' }).nextState;
  assert.equal(state.cursor, 1);
  state = applyCleanTuiKey(state, ' ', { name: 'space' }).nextState;
  assert.equal(state.selectedPaths.has('D:\\Ws\\app-a\\node_modules'), true);

  // Move down to sensitive item (.vscode), Space is blocked without allowSensitive
  state = applyCleanTuiKey(state, 'j', { name: 'j' }).nextState;
  assert.equal(state.cursor, 2);
  state = applyCleanTuiKey(state, ' ', { name: 'space' }).nextState;
  assert.equal(state.selectedPaths.has('D:\\Ws\\.vscode\\ext\\node_modules'), false);
  assert.match(state.statusMessage, /--allow-sensitive/);

  // `o` emits open parent directory action
  const openStep = applyCleanTuiKey(state, 'o', { name: 'o' });
  assert.deepEqual(openStep.action, { type: 'open', dir: 'D:\\Ws\\.vscode\\ext' });

  // `a` selects all safe visible items (only app-a and app-b, NOT .vscode)
  state = applyCleanTuiKey(state, 'a', { name: 'a' }).nextState;
  assert.equal(state.selectedPaths.has('D:\\Ws\\app-a\\node_modules'), true);
  assert.equal(state.selectedPaths.has('D:\\Ws\\app-b\\node_modules'), true);
  assert.equal(state.selectedPaths.has('D:\\Ws\\.vscode\\ext\\node_modules'), false);

  // `/` filter mode -> type "app-a" -> Enter keeps filter -> `/` -> Esc clears filter
  state = applyCleanTuiKey(state, '/', {}).nextState;
  assert.equal(state.mode, 'filter');
  for (const ch of 'app-a') state = applyCleanTuiKey(state, ch, { name: ch }).nextState;
  state = applyCleanTuiKey(state, '', { name: 'return' }).nextState;
  assert.equal(state.mode, 'browse');
  assert.equal(getVisibleCleanTuiItems(state).length, 1);
  state = applyCleanTuiKey(state, '/', {}).nextState;
  state = applyCleanTuiKey(state, '', { name: 'escape' }).nextState;
  assert.equal(getVisibleCleanTuiItems(state).length, 3);

  // `s` cycles sort size -> age -> path
  state = applyCleanTuiKey(state, 's', { name: 's' }).nextState;
  assert.equal(state.sort, 'age');
  assert.equal(getVisibleCleanTuiItems(state)[0].ageDays, 200);

  // Render browse frame and confirm transition -> `n` goes back -> Enter -> `y` completes
  const plainCaps = detectTerminalCapabilities({ stream: { isTTY: true, columns: 88 }, env: { NO_COLOR: '1' }, platform: 'win32' });
  const browseFrame = stripFormatting(renderCleanTuiFrame(state, { caps: plainCaps }));
  assert.match(browseFrame, /app-a\/node_modules/);
  assert.match(browseFrame, /Sort: age/);

  state = applyCleanTuiKey(state, '', { name: 'return' }).nextState;
  assert.equal(state.mode, 'confirm');
  const confirmFrame = stripFormatting(renderCleanTuiFrame(state, { caps: plainCaps }));
  assert.match(confirmFrame, /Confirm Cleanup Selection/);

  state = applyCleanTuiKey(state, 'n', { name: 'n' }).nextState;
  assert.equal(state.mode, 'browse');

  state = applyCleanTuiKey(state, '', { name: 'return' }).nextState;
  state = applyCleanTuiKey(state, 'y', { name: 'y' }).nextState;
  assert.equal(state.mode, 'done');

  // Ctrl+C cancels anywhere
  const cancelled = applyCleanTuiKey(createCleanTuiState({ targets, rootDir: 'D:\\Ws' }), '', { name: 'c', ctrl: true }).nextState;
  assert.equal(cancelled.mode, 'cancelled');
});

test('runCleanCommand enforces dry-run, non-TTY gate, --yes audit-logged cleanup, symlink safety, and locked-file error mapping', async (t) => {
  const base = makeTempDir(t, 'pkgsteward-clean-run-');
  const fakeHome = join(base, 'Home');
  const ws = join(fakeHome, 'Workspace');
  const dataDir = makeTempDir(t, 'pkgsteward-clean-data-');
  const outside = makeTempDir(t, 'pkgsteward-clean-outside-');

  const staleProj = join(ws, 'Dự án cũ');
  const activeProj = join(ws, 'active-app');
  const juncProj = join(ws, 'junction-app');

  mkdirSync(join(staleProj, 'src'), { recursive: true });
  mkdirSync(join(staleProj, 'node_modules', 'dep'), { recursive: true });
  mkdirSync(join(staleProj, '.next'), { recursive: true });
  mkdirSync(join(activeProj, 'src'), { recursive: true });
  mkdirSync(join(activeProj, 'node_modules', 'dep'), { recursive: true });
  mkdirSync(join(activeProj, 'dist'), { recursive: true });
  mkdirSync(juncProj, { recursive: true });
  mkdirSync(outside, { recursive: true });

  writeFileSync(join(staleProj, 'package.json'), '{"name":"stale"}');
  writeFileSync(join(staleProj, 'src', 'index.js'), 'export default 1;\n');
  writeFileSync(join(staleProj, 'node_modules', 'dep', 'a.js'), 'a'.repeat(4096));
  writeFileSync(join(staleProj, '.next', 'c.bin'), 'b'.repeat(2048));

  writeFileSync(join(activeProj, 'package.json'), '{"name":"active"}');
  writeFileSync(join(activeProj, 'src', 'index.js'), 'export default 2;\n');
  writeFileSync(join(activeProj, 'node_modules', 'dep', 'b.js'), 'c'.repeat(2048));
  writeFileSync(join(activeProj, 'dist', 'bundle.js'), 'keep me');

  writeFileSync(join(juncProj, 'package.json'), '{"name":"junc"}');
  writeFileSync(join(outside, 'sentinel.txt'), 'DO_NOT_DELETE');
  let junctionMade = false;
  try {
    symlinkSync(outside, join(juncProj, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
    junctionMade = true;
  } catch {
    // Symlink/junction creation might be restricted on some CI accounts.
  }

  const nowMs = Date.now();
  const past = new Date(nowMs - 95 * 86_400_000);
  utimesSync(join(staleProj, 'package.json'), past, past);
  utimesSync(join(staleProj, 'src', 'index.js'), past, past);

  const plainCaps = detectTerminalCapabilities({ stream: { isTTY: false }, env: {} });
  const nonTtyIn = new PassThrough();
  nonTtyIn.isTTY = false;

  // 1. Disallowed build_output target & profile `all` fail with exit code 2
  assert.equal(
    await runCleanCommand({
      restArgs: [ws, '--target', 'dist', '--yes'],
      version: '0.6.0-beta.2',
      cliName: 'pstw',
      caps: plainCaps,
      stdin: nonTtyIn,
      stdout: makeCaptureStream().stream,
      stderr: makeCaptureStream().stream,
      deps: { homeDir: fakeHome, nowMs },
    }),
    2,
  );
  assert.equal(
    await runCleanCommand({
      restArgs: [ws, '--profile', 'all', '--yes'],
      version: '0.6.0-beta.2',
      cliName: 'pstw',
      caps: plainCaps,
      stdin: nonTtyIn,
      stdout: makeCaptureStream().stream,
      stderr: makeCaptureStream().stream,
      deps: { homeDir: fakeHome, nowMs },
    }),
    2,
  );

  // 2. --dry-run deletes nothing and writes NO audit log
  const dryOut = makeCaptureStream();
  assert.equal(
    await runCleanCommand({
      restArgs: [ws, '--older-than', '30d', '--dry-run', '--data-dir', dataDir, '--json'],
      version: '0.6.0-beta.2',
      cliName: 'pstw',
      caps: plainCaps,
      stdin: nonTtyIn,
      stdout: dryOut.stream,
      stderr: makeCaptureStream().stream,
      deps: { homeDir: fakeHome, nowMs },
    }),
    0,
  );
  const dryJson = JSON.parse(dryOut.read());
  assert.equal(dryJson.dryRun, true);
  assert.equal(dryJson.deletedCount, 0);
  assert.equal(existsSync(join(staleProj, 'node_modules')), true);
  assert.equal(existsSync(join(dataDir, 'logs', 'dangerous-operations.jsonl')), false);

  // 3. Non-interactive without --yes refuses with exit code 2 (and emits valid JSON when --json is set)
  const errGate = makeCaptureStream();
  assert.equal(
    await runCleanCommand({
      restArgs: [ws, '--older-than', '30d', '--data-dir', dataDir],
      version: '0.6.0-beta.2',
      cliName: 'pstw',
      caps: plainCaps,
      stdin: nonTtyIn,
      stdout: makeCaptureStream().stream,
      stderr: errGate.stream,
      deps: { homeDir: fakeHome, nowMs },
    }),
    2,
  );
  assert.match(errGate.read(), /--yes/);
  assert.equal(existsSync(join(staleProj, 'node_modules')), true);

  const jsonGateOut = makeCaptureStream();
  assert.equal(
    await runCleanCommand({
      restArgs: [ws, '--older-than', '30d', '--data-dir', dataDir, '--json'],
      version: '0.6.0-beta.2',
      cliName: 'pstw',
      caps: plainCaps,
      stdin: nonTtyIn,
      stdout: jsonGateOut.stream,
      stderr: makeCaptureStream().stream,
      deps: { homeDir: fakeHome, nowMs },
    }),
    2,
  );
  const jsonGatePayload = JSON.parse(jsonGateOut.read());
  assert.equal(jsonGatePayload.ok, false);
  assert.equal(jsonGatePayload.deletedCount, 0);

  // 4. --yes cleans ONLY stale node_modules + caches (.next), keeps activeProj & source & junction target, and writes intent+result audit log!
  const cleanOut = makeCaptureStream();
  const cleanErr = makeCaptureStream();
  assert.equal(
    await runCleanCommand({
      restArgs: [ws, '-p', 'node,caches', '--older-than', '30d', '-y', '--data-dir', dataDir, '--json'],
      version: '0.6.0-beta.2',
      cliName: 'pstw',
      caps: plainCaps,
      stdin: nonTtyIn,
      stdout: cleanOut.stream,
      stderr: cleanErr.stream,
      deps: { homeDir: fakeHome, nowMs },
    }),
    0,
    cleanErr.read(),
  );
  const cleanJson = JSON.parse(cleanOut.read());
  assert.equal(cleanJson.ok, true);
  assert.equal(cleanJson.deletedCount, 2);
  assert.equal(cleanJson.reclaimedBytes, 6144);
  assert.equal(existsSync(join(staleProj, 'node_modules')), false);
  assert.equal(existsSync(join(staleProj, '.next')), false);
  assert.equal(existsSync(join(staleProj, 'src', 'index.js')), true);
  assert.equal(existsSync(join(activeProj, 'node_modules')), true);
  assert.equal(existsSync(join(activeProj, 'dist', 'bundle.js')), true);
  if (junctionMade) {
    assert.equal(existsSync(join(outside, 'sentinel.txt')), true);
  }

  const auditLines = readFileSync(join(dataDir, 'logs', 'dangerous-operations.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  assert.equal(auditLines.length, 2);
  assert.equal(auditLines[0].operation, 'cli.clean');
  assert.equal(auditLines[0].phase, 'intent');
  assert.equal(auditLines[1].phase, 'result');
  assert.equal(auditLines[0].operationId, auditLines[1].operationId);
  assert.equal(auditLines[1].result, 'success');
  assert.equal(auditLines[1].targetCount, 2);

  // 5. Direct TOCTOU check: deleteCleanTargetSafe refuses symlink/junction targets & maps EBUSY to FILE_IN_USE
  if (junctionMade) {
    const juncOutcome = deleteCleanTargetSafe(
      { path: join(juncProj, 'node_modules') },
      { scanRoot: ws, allowedTargetNames: new Set(['node_modules']), homeDir: fakeHome },
    );
    assert.equal(juncOutcome.status, 'failed');
    assert.equal(juncOutcome.errorCode, 'ACCESS_DENIED');
    assert.equal(existsSync(join(outside, 'sentinel.txt')), true);
  }

  const lockedOutcome = deleteCleanTargetSafe(
    { path: join(activeProj, 'node_modules') },
    {
      scanRoot: ws,
      allowedTargetNames: new Set(['node_modules']),
      homeDir: fakeHome,
      rmImpl: () => {
        const err = new Error('Resource busy');
        err.code = 'EBUSY';
        throw err;
      },
    },
  );
  assert.equal(lockedOutcome.status, 'failed');
  assert.equal(lockedOutcome.errorCode, 'FILE_IN_USE');

  // 6. --no-tui interactive prompt cancellation & confirmation
  const ttyInNo = new PassThrough();
  ttyInNo.isTTY = true;
  const ttyOutNo = makeCaptureStream({ isTTY: true, columns: 88 });
  const promptNoPromise = runCleanCommand({
    restArgs: [ws, '--no-tui', '--data-dir', dataDir],
    version: '0.6.0-beta.2',
    cliName: 'pstw',
    caps: detectTerminalCapabilities({ stream: ttyOutNo.stream, env: { WT_SESSION: '1' }, platform: 'win32' }),
    stdin: ttyInNo,
    stdout: ttyOutNo.stream,
    stderr: cleanErr.stream,
    deps: { homeDir: fakeHome, nowMs },
  });
  setTimeout(() => ttyInNo.end('n\n'), 20);
  assert.equal(await promptNoPromise, 0);
  assert.match(ttyOutNo.read(), /Cleanup cancelled/);
  assert.equal(existsSync(join(activeProj, 'node_modules')), true);

  // 7. Symlinked audit log destination fails closed BEFORE any permanent deletion
  const symAuditDir = makeTempDir(t, 'pkgsteward-clean-symaudit-');
  mkdirSync(join(symAuditDir, 'logs'), { recursive: true });
  const fakeLogTarget = join(base, 'decoy-log.txt');
  writeFileSync(fakeLogTarget, 'nope');
  let logSymMade = false;
  try {
    symlinkSync(fakeLogTarget, join(symAuditDir, 'logs', 'dangerous-operations.jsonl'));
    logSymMade = true;
  } catch {
    // Symlinks may require elevated privileges on Windows.
  }
  if (logSymMade) {
    const auditRes = appendCliAuditRecord({
      dataDir: symAuditDir,
      record: { operationId: 'op-1', phase: 'intent', targets: ['a'], risk: { level: 'medium', codes: [] }, result: 'started' },
    });
    assert.equal(auditRes.ok, false);

    const failClosedOut = makeCaptureStream();
    const failClosedErr = makeCaptureStream();
    const failClosedCode = await runCleanCommand({
      restArgs: [ws, '-y', '--data-dir', symAuditDir, '--json'],
      version: '0.6.0-beta.2',
      cliName: 'pstw',
      caps: plainCaps,
      stdin: nonTtyIn,
      stdout: failClosedOut.stream,
      stderr: failClosedErr.stream,
      deps: { homeDir: fakeHome, nowMs },
    });
    assert.equal(failClosedCode, 1);
    assert.equal(JSON.parse(failClosedOut.read()).deletedCount, 0);
    assert.equal(existsSync(join(activeProj, 'node_modules')), true);
  }

  // 8. Flag conflicts (--min-size + --no-size / --older-than + --no-age) return exit code 2
  assert.equal(
    await runCleanCommand({
      restArgs: [ws, '--min-size', '1MB', '--no-size'],
      version: '0.6.0-beta.2',
      cliName: 'pstw',
      caps: plainCaps,
      stdin: nonTtyIn,
      stdout: makeCaptureStream().stream,
      stderr: makeCaptureStream().stream,
      deps: { homeDir: fakeHome, nowMs },
    }),
    2,
  );
  assert.equal(
    await runCleanCommand({
      restArgs: [ws, '--older-than', '30d', '--no-stats'],
      version: '0.6.0-beta.2',
      cliName: 'pstw',
      caps: plainCaps,
      stdin: nonTtyIn,
      stdout: makeCaptureStream().stream,
      stderr: makeCaptureStream().stream,
      deps: { homeDir: fakeHome, nowMs },
    }),
    2,
  );
});

test('openParentFolderSafe skips spawning xdg-open on headless Linux and opens folders when a desktop session exists', (t) => {
  const dir = makeTempDir(t, 'pkgsteward-clean-open-');
  const spawned = [];
  const fakeSpawn = (cmd, args, opts) => {
    spawned.push({ cmd, args, opts });
    return { once() {}, unref() {} };
  };

  assert.equal(openParentFolderSafe(dir, { platform: 'linux', env: {}, spawnImpl: fakeSpawn }), false);
  assert.equal(spawned.length, 0);

  assert.equal(openParentFolderSafe(dir, { platform: 'linux', env: { DISPLAY: ':0' }, spawnImpl: fakeSpawn }), true);
  assert.equal(spawned.length, 1);
  assert.equal(spawned[0].cmd, 'xdg-open');
  assert.deepEqual(spawned[0].args, [dir]);
});

test('deleteCleanTargetSafe rejects symlinked parentDir and checks canonical join(realParent, basename)', (t) => {
  const root = makeTempDir(t, 'pkgsteward-clean-parent-');
  const fakeHome = join(root, 'home');
  const realProject = join(root, 'real-project');
  const realTarget = join(realProject, '.cache');
  const linkParent = join(root, 'via-link');
  mkdirSync(fakeHome, { recursive: true });
  mkdirSync(realTarget, { recursive: true });
  writeFileSync(join(realTarget, 'keep.txt'), 'keep');

  let linkCreated = false;
  try {
    symlinkSync(realProject, linkParent, process.platform === 'win32' ? 'junction' : 'dir');
    linkCreated = true;
  } catch (err) {
    if (err?.code !== 'EPERM') throw err;
  }

  if (linkCreated) {
    const res = deleteCleanTargetSafe(
      { path: join(linkParent, '.cache') },
      {
        scanRoot: root,
        allowedTargetNames: ['.cache'],
        homeDir: fakeHome,
      },
    );
    assert.deepEqual(res, { status: 'failed', errorCode: 'ACCESS_DENIED', mayBePartial: false });
    assert.equal(existsSync(join(realTarget, 'keep.txt')), true);
  }
});
