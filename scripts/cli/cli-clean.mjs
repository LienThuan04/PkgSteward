import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  appendFileSync,
  lstatSync,
  mkdirSync,
  realpathSync,
  rmSync,
} from 'node:fs';
import { homedir } from 'node:os';
import * as path from 'node:path';
import { createInterface, emitKeypressEvents } from 'node:readline';
import {
  applyPlainFlag,
  emitBanner,
  parseBoundedIntOption,
  parseCommonFlags,
} from './cli-commands.mjs';
import {
  CLI_DEFAULTS,
  discoverWorkspaceTargets,
  isProtectedTargetPath,
  isSameOrInsidePath,
  parseDurationDays,
  parseExcludePatterns,
  parseSizeThresholdBytes,
  parseSizeUnit,
  resolveTargetRules,
  tryLstat,
  tryLstatSoft,
  validateSafeInspectDir,
} from './cli-workspace.mjs';
import {
  createSpinner,
  formatAge,
  formatBytes,
  formatDuration,
  formatStatusBadge,
  hasGraphicalSession,
  renderCard,
  renderSectionHeader,
  renderTable,
  stripFormatting,
  styleText,
} from './console-ui.mjs';
import { PKGSTEWARD_DEFAULTS } from '../runtime/defaults-loader.mjs';
import {
  resolveSetupDefaultDataDir,
  validateCustomDataDirForSetup,
} from './setup-wizard.mjs';

// eslint-disable-next-line no-control-regex
const CONTROL_CHAR_REGEX = /[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g;
const MAX_AUDIT_TARGETS = PKGSTEWARD_DEFAULTS.recovery.defaults.auditLogMaxTargetsReturned;
const MAX_AUDIT_FIELD_CHARS = PKGSTEWARD_DEFAULTS.recovery.defaults.auditLogMaxFieldChars;
const AUDIT_LOG_FILE_NAME = PKGSTEWARD_DEFAULTS.paths.auditLogFileName;
const DEFAULT_CLEAN_TOP = CLI_DEFAULTS.defaultCleanTop ?? 100;

function sanitizeAuditText(raw, maxLen = MAX_AUDIT_FIELD_CHARS) {
  const cleaned = String(raw ?? '').replace(CONTROL_CHAR_REGEX, '');
  return cleaned.length > maxLen ? cleaned.slice(0, maxLen) : cleaned;
}

/**
 * Appends one sanitized JSONL audit entry to `<dataDir>/logs/dangerous-operations.jsonl`
 * matching the API AuditLogService schema, refusing symlinked dataDir, logsDir, or file targets.
 */
export function appendCliAuditRecord({
  dataDir,
  record,
  env = process.env,
  homeDir = homedir(),
  platform = process.platform,
} = {}) {
  try {
    if (!dataDir || typeof dataDir !== 'string') {
      return { ok: false, error: 'Missing runtime data directory for audit logging.' };
    }
    const resolvedData = path.resolve(dataDir);
    const dataSt = tryLstat(resolvedData);
    if (dataSt && (dataSt.isSymbolicLink() || !dataSt.isDirectory())) {
      return { ok: false, error: `Refusing non-directory or symlinked dataDir "${resolvedData}".` };
    }
    if (!dataSt) {
      mkdirSync(resolvedData, { recursive: true });
    }

    const logsDir = path.join(resolvedData, 'logs');
    const logsSt = tryLstat(logsDir);
    if (logsSt && (logsSt.isSymbolicLink() || !logsSt.isDirectory())) {
      return { ok: false, error: `Refusing non-directory or symlinked logs directory "${logsDir}".` };
    }
    if (!logsSt) {
      mkdirSync(logsDir, { recursive: true });
    }

    const auditFile = path.join(logsDir, PKGSTEWARD_DEFAULTS.paths.auditLogFileName);
    const auditSt = tryLstat(auditFile);
    if (auditSt && (auditSt.isSymbolicLink() || !auditSt.isFile())) {
      return { ok: false, error: `Refusing symlinked or non-regular audit log "${auditFile}".` };
    }

    const rawTargets = Array.isArray(record.targets) ? record.targets : [];
    const entry = {
      time: new Date().toISOString(),
      operation: sanitizeAuditText(record.operation || 'cli.clean', 128),
      operationId: sanitizeAuditText(record.operationId || randomUUID(), 128),
      phase: record.phase === 'intent' ? 'intent' : 'result',
      targets: rawTargets.slice(0, MAX_AUDIT_TARGETS).map((t) => sanitizeAuditText(t)),
      targetCount: rawTargets.length,
      method: sanitizeAuditText(record.method || 'permanent', 64),
      risk: {
        level: ['low', 'medium', 'high'].includes(record.risk?.level) ? record.risk.level : 'medium',
        codes: Array.isArray(record.risk?.codes)
          ? record.risk.codes.slice(0, 32).map((c) => sanitizeAuditText(c, 64))
          : [],
      },
      result: sanitizeAuditText(record.result || ''),
      errorCode: record.errorCode ? sanitizeAuditText(record.errorCode, 128) : null,
    };

    void env;
    void homeDir;
    void platform;
    appendFileSync(auditFile, `${JSON.stringify(entry)}\n`, { encoding: 'utf8', mode: 0o600 });
    return { ok: true, auditFile };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * Re-validates a target immediately before permanent deletion to stop symlink/junction
 * swaps, root escapes, and protected system folders cleanly.
 */
export function deleteCleanTargetSafe(
  target,
  {
    scanRoot,
    allowedTargetNames,
    platform = process.platform,
    env = process.env,
    homeDir = homedir(),
    rmImpl = rmSync,
  } = {},
) {
  const pathMod = platform === 'win32' ? path.win32 : path.posix;
  const targetPath = pathMod.resolve(String(target?.path ?? ''));
  const baseName = pathMod.basename(targetPath);
  const compBase = platform === 'win32' ? baseName.toLowerCase() : baseName;
  const allowedSet = new Set(
    [...(allowedTargetNames ?? [])].map((n) => (platform === 'win32' ? n.toLowerCase() : n)),
  );

  if (!baseName || baseName === '.' || baseName === '..' || !allowedSet.has(compBase)) {
    return { status: 'failed', errorCode: 'INVALID_TARGET', mayBePartial: false };
  }

  let st;
  try {
    st = lstatSync(targetPath);
  } catch (err) {
    return {
      status: 'failed',
      errorCode: err?.code === 'ENOENT' ? 'TARGET_GONE' : 'ACCESS_DENIED',
      mayBePartial: false,
    };
  }

  if (st.isSymbolicLink() || !st.isDirectory()) {
    return { status: 'failed', errorCode: 'ACCESS_DENIED', mayBePartial: false };
  }

  const parentDir = pathMod.dirname(targetPath);
  let parentStat;
  let realParent;
  let realRoot;
  try {
    parentStat = lstatSync(parentDir);
    if (parentStat.isSymbolicLink() || !parentStat.isDirectory()) {
      return { status: 'failed', errorCode: 'ACCESS_DENIED', mayBePartial: false };
    }
    realParent = pathMod.resolve(realpathSync(parentDir));
    realRoot = pathMod.resolve(realpathSync(scanRoot));
  } catch {
    return { status: 'failed', errorCode: 'ACCESS_DENIED', mayBePartial: false };
  }

  const canonicalTarget = pathMod.join(realParent, baseName);
  if (
    !isSameOrInsidePath(realParent, realRoot, platform) ||
    isProtectedTargetPath(realParent, { platform, env, homeDir }) !== null ||
    isProtectedTargetPath(canonicalTarget, { platform, env, homeDir }) !== null ||
    isProtectedTargetPath(targetPath, { platform, env, homeDir }) !== null
  ) {
    return { status: 'failed', errorCode: 'ACCESS_DENIED', mayBePartial: false };
  }

  try {
    rmImpl(canonicalTarget, { recursive: true, force: false, maxRetries: 0 });
    return { status: 'success', errorCode: null, mayBePartial: false };
  } catch (err) {
    const code = err && typeof err === 'object' ? err.code : undefined;
    let mapped = 'DELETE_FAILED';
    if (code === 'EBUSY') mapped = 'FILE_IN_USE';
    else if (code === 'EPERM' || code === 'EACCES') mapped = 'ACCESS_DENIED';
    else if (code === 'ENOENT') mapped = 'TARGET_GONE';
    else if (code === 'ENAMETOOLONG') mapped = 'PATH_TOO_LONG';
    return {
      status: 'failed',
      errorCode: mapped,
      mayBePartial: code !== 'ENOENT',
    };
  }
}

/**
 * Opens the parent folder of a cleanable target in the OS file manager when a desktop session is active.
 */
export function openParentFolderSafe(
  parentDir,
  { platform = process.platform, env = process.env, spawnImpl = spawn } = {},
) {
  try {
    if (!parentDir) return false;
    if (!hasGraphicalSession(platform, env)) return false;
    const st = tryLstatSoft(parentDir);
    if (!st || st.isSymbolicLink() || !st.isDirectory()) return false;
    if (isProtectedTargetPath(parentDir, { platform, env }) !== null) return false;
    const [cmd, args] =
      platform === 'win32'
        ? ['explorer.exe', [parentDir]]
        : [platform === 'darwin' ? 'open' : 'xdg-open', [parentDir]];
    const child = spawnImpl(cmd, args, {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
      shell: false,
    });
    child.once('error', () => {});
    child.unref();
    return true;
  } catch {
    return false;
  }
}

/**
 * Creates immutable-style initial state for the interactive terminal cleanup picker.
 */
export function createCleanTuiState({
  targets = [],
  rootDir,
  sizeUnit = 'auto',
  sort = 'size',
  allowSensitive = false,
  pageSize = 10,
} = {}) {
  return {
    items: [...targets],
    rootDir,
    sizeUnit,
    sort,
    allowSensitive,
    pageSize: Math.max(3, pageSize),
    filterQuery: '',
    cursor: 0,
    scrollOffset: 0,
    selectedPaths: new Set(),
    mode: 'browse',
    statusMessage: '',
  };
}

/**
 * Returns filtered & sorted target items visible under the current TUI filter and sort order.
 */
export function getVisibleCleanTuiItems(state) {
  const q = state.filterQuery.trim().toLowerCase();
  const filtered = q
    ? state.items.filter(
        (t) =>
          t.relativePath.toLowerCase().includes(q) ||
          t.name.toLowerCase().includes(q) ||
          t.kind.toLowerCase().includes(q),
      )
    : [...state.items];

  filtered.sort((a, b) => {
    if (state.sort === 'size') {
      const diff = (b.bytes ?? 0) - (a.bytes ?? 0);
      if (diff !== 0) return diff;
    } else if (state.sort === 'age') {
      const diff = (b.ageDays ?? -1) - (a.ageDays ?? -1);
      if (diff !== 0) return diff;
      const sizeDiff = (b.bytes ?? 0) - (a.bytes ?? 0);
      if (sizeDiff !== 0) return sizeDiff;
    }
    return a.relativePath.localeCompare(b.relativePath, 'en');
  });

  return filtered;
}

function clampViewport(cursor, scrollOffset, total, pageSize) {
  if (total <= 0) return { cursor: 0, scrollOffset: 0 };
  const c = Math.max(0, Math.min(total - 1, cursor));
  let offset = Math.max(0, Math.min(scrollOffset, Math.max(0, total - pageSize)));
  if (c < offset) offset = c;
  else if (c >= offset + pageSize) offset = c - pageSize + 1;
  return { cursor: c, scrollOffset: offset };
}

/**
 * Pure state-machine transition function for the interactive `pstw clean` TUI.
 */
export function applyCleanTuiKey(state, rawStr = '', key = {}) {
  const name = String(key?.name ?? '').toLowerCase();
  const visible = getVisibleCleanTuiItems(state);
  const total = visible.length;
  const ch = typeof rawStr === 'string' ? rawStr : '';

  if (key?.ctrl && name === 'c') {
    return { nextState: { ...state, mode: 'cancelled', statusMessage: 'Cancelled by Ctrl+C.' }, action: null };
  }

  if (state.mode === 'confirm') {
    if (name === 'y' || name === 'return' || name === 'enter' || ch === 'y' || ch === 'Y') {
      return { nextState: { ...state, mode: 'done', statusMessage: '' }, action: null };
    }
    if (name === 'n' || name === 'escape' || name === 'q' || ch === 'n' || ch === 'N') {
      return { nextState: { ...state, mode: 'browse', statusMessage: 'Confirmation cancelled.' }, action: null };
    }
    return { nextState: state, action: null };
  }

  if (state.mode === 'filter') {
    if (name === 'escape') {
      return {
        nextState: { ...state, filterQuery: '', cursor: 0, scrollOffset: 0, mode: 'browse', statusMessage: 'Filter cleared.' },
        action: null,
      };
    }
    if (name === 'return' || name === 'enter') {
      return {
        nextState: { ...state, cursor: 0, scrollOffset: 0, mode: 'browse', statusMessage: state.filterQuery ? `Filter active: "${state.filterQuery}"` : '' },
        action: null,
      };
    }
    if (name === 'backspace') {
      const nextFilter = state.filterQuery.slice(0, -1);
      return {
        nextState: { ...state, filterQuery: nextFilter, cursor: 0, scrollOffset: 0 },
        action: null,
      };
    }
    if (ch && ch.length === 1 && !key.ctrl && !key.meta && ch >= ' ') {
      return {
        nextState: { ...state, filterQuery: state.filterQuery + ch, cursor: 0, scrollOffset: 0 },
        action: null,
      };
    }
    return { nextState: state, action: null };
  }

  // browse mode
  if (name === 'q' || name === 'escape') {
    return { nextState: { ...state, mode: 'cancelled', statusMessage: 'Exited without deleting.' }, action: null };
  }
  if (ch === '/') {
    return { nextState: { ...state, mode: 'filter', statusMessage: '' }, action: null };
  }
  if (name === 's' || ch === 's') {
    const order = ['size', 'age', 'path'];
    const nextSort = order[(order.indexOf(state.sort) + 1) % order.length];
    return {
      nextState: { ...state, sort: nextSort, cursor: 0, scrollOffset: 0, statusMessage: `Sorted by ${nextSort}.` },
      action: null,
    };
  }
  if (name === 'up' || name === 'k') {
    const v = clampViewport(state.cursor - 1, state.scrollOffset, total, state.pageSize);
    return { nextState: { ...state, ...v, statusMessage: '' }, action: null };
  }
  if (name === 'down' || name === 'j') {
    const v = clampViewport(state.cursor + 1, state.scrollOffset, total, state.pageSize);
    return { nextState: { ...state, ...v, statusMessage: '' }, action: null };
  }
  if (name === 'pageup') {
    const v = clampViewport(state.cursor - state.pageSize, state.scrollOffset, total, state.pageSize);
    return { nextState: { ...state, ...v, statusMessage: '' }, action: null };
  }
  if (name === 'pagedown') {
    const v = clampViewport(state.cursor + state.pageSize, state.scrollOffset, total, state.pageSize);
    return { nextState: { ...state, ...v, statusMessage: '' }, action: null };
  }
  if (name === 'home') {
    const v = clampViewport(0, state.scrollOffset, total, state.pageSize);
    return { nextState: { ...state, ...v, statusMessage: '' }, action: null };
  }
  if (name === 'end') {
    const v = clampViewport(total - 1, state.scrollOffset, total, state.pageSize);
    return { nextState: { ...state, ...v, statusMessage: '' }, action: null };
  }
  if (name === 'space' || ch === ' ') {
    const focused = visible[state.cursor];
    if (!focused) return { nextState: state, action: null };
    if (focused.isSensitive && !state.allowSensitive) {
      return {
        nextState: {
          ...state,
          statusMessage: 'Sensitive path protected (rerun with --allow-sensitive to select it).',
        },
        action: null,
      };
    }
    const nextSel = new Set(state.selectedPaths);
    if (nextSel.has(focused.path)) {
      nextSel.delete(focused.path);
    } else {
      nextSel.add(focused.path);
    }
    return {
      nextState: {
        ...state,
        selectedPaths: nextSel,
        statusMessage:
          focused.isSensitive && nextSel.has(focused.path)
            ? `Warning: sensitive target selected (${focused.sensitivityReason}).`
            : '',
      },
      action: null,
    };
  }
  if (name === 'a' || ch === 'a') {
    const selectable = visible.filter((t) => !t.isSensitive);
    if (selectable.length === 0) {
      return {
        nextState: { ...state, statusMessage: 'No non-sensitive folders in current view.' },
        action: null,
      };
    }
    const nextSel = new Set(state.selectedPaths);
    const allSelected = selectable.every((t) => nextSel.has(t.path));
    if (allSelected) {
      for (const t of selectable) nextSel.delete(t.path);
    } else {
      for (const t of selectable) nextSel.add(t.path);
    }
    return {
      nextState: {
        ...state,
        selectedPaths: nextSel,
        statusMessage: allSelected ? 'Cleared non-sensitive selections.' : `Selected ${selectable.length} safe folder(s).`,
      },
      action: null,
    };
  }
  if (name === 'o' || ch === 'o') {
    const focused = visible[state.cursor];
    if (!focused) return { nextState: state, action: null };
    return {
      nextState: { ...state, statusMessage: `Opening ${focused.parentPath}` },
      action: { type: 'open', dir: focused.parentPath },
    };
  }
  if (name === 'return' || name === 'enter') {
    if (state.selectedPaths.size === 0) {
      return {
        nextState: { ...state, statusMessage: 'Press Space to select at least one folder first.' },
        action: null,
      };
    }
    return { nextState: { ...state, mode: 'confirm', statusMessage: '' }, action: null };
  }

  return { nextState: state, action: null };
}

/**
 * Renders one bounded frame for the interactive `pstw clean` TUI.
 */
export function renderCleanTuiFrame(state, { caps, width = 88 } = {}) {
  const safeCaps = caps ? { ...caps, columns: Math.min(width, caps.columns || width) } : null;
  const visible = getVisibleCleanTuiItems(state);
  const selectedTargets = state.items.filter((t) => state.selectedPaths.has(t.path));
  const selectedBytes = selectedTargets.reduce((sum, t) => sum + (t.bytes ?? 0), 0);
  const fmtSize = (b) => (b === null ? '-' : formatBytes(b, { unit: state.sizeUnit }));

  if (state.mode === 'confirm') {
    const hasSensitive = selectedTargets.some((t) => t.isSensitive);
    const previewRows = [
      `Selected targets: ${selectedTargets.length} (${fmtSize(selectedBytes)} reclaimable)`,
      `Method: Permanent removal (recorded in ${AUDIT_LOG_FILE_NAME})`,
      ...(hasSensitive ? ['WARNING: Sensitive application folder(s) included!'] : []),
      ...selectedTargets.slice(0, 10).map((t) => `  - ${t.relativePath} (${fmtSize(t.bytes)})`),
      ...(selectedTargets.length > 10 ? [`  ...and ${selectedTargets.length - 10} more target(s)`] : []),
    ];
    return [
      '',
      renderCard({
        title: 'Confirm Cleanup Selection',
        rightText: fmtSize(selectedBytes),
        tone: hasSensitive ? 'error' : 'warn',
        prefixFirst: '  ',
        prefixRest: '  ',
        rows: previewRows,
        footer: 'Press [y] or [Enter] to execute cleanup · [n]/[Esc] to go back',
        caps: safeCaps,
      }),
      '',
    ].join('\n');
  }

  const start = state.scrollOffset;
  const end = Math.min(visible.length, start + state.pageSize);
  const slice = visible.slice(start, end);

  const header = renderSectionHeader(
    `PkgSteward Clean · Root: ${state.rootDir} · Sort: ${state.sort} · Selected: ${selectedTargets.length} (${fmtSize(selectedBytes)})`,
    safeCaps,
  );
  const clipLine = (raw) => {
    const clean = stripFormatting(String(raw ?? '')).replace(/[\r\n\t]+/g, ' ');
    const budget = Math.max(20, safeCaps?.columns ?? width);
    const chars = Array.from(clean);
    return chars.length <= budget ? clean : `${chars.slice(0, budget - 3).join('')}...`;
  };

  const filterLine =
    state.mode === 'filter'
      ? clipLine(`  Filter: /${state.filterQuery}_ (Enter keep | Esc clear)`)
      : state.filterQuery
        ? clipLine(`  Filter: "${state.filterQuery}" (/ edit)`)
        : clipLine('  Filter: (none - press / to search)');

  const body =
    slice.length > 0
      ? renderTable({
          columns: [
            { key: 'pick', label: 'Sel', minWidth: 5, maxWidth: 6 },
            { key: 'size', label: 'Size', align: 'right', minWidth: 9, maxWidth: 11 },
            { key: 'age', label: 'Age', align: 'right', minWidth: 5, maxWidth: 6 },
            { key: 'rel', label: 'Path', flex: true, minWidth: 16 },
          ],
          rows: slice.map((t, idx) => {
            const absIdx = start + idx;
            const pointer = absIdx === state.cursor ? '>' : ' ';
            const check = state.selectedPaths.has(t.path) ? '[x]' : '[ ]';
            const warn = t.isSensitive ? (safeCaps?.unicode ? '⚠ ' : '[!] ') : '';
            return {
              pick: `${pointer}${check}`,
              size: fmtSize(t.bytes),
              age: formatAge(t.ageDays),
              rel: `${warn}${t.relativePath}`,
            };
          }),
          caps: safeCaps,
        })
      : '  (No targets match current filter)';

  const statusLine = state.statusMessage ? clipLine(`  ${state.statusMessage}`) : '';
  const footer = clipLine('  [j/k] Move  [Space] Pick  [a] Safe-all  [/] Find  [s] Sort  [o] Open  [Enter] Clean  [q] Quit');

  return ['', header, filterLine, '', body, '', ...(statusLine ? [statusLine] : []), footer, ''].join('\n');
}

async function runInteractiveCleanTui({
  targets,
  rootDir,
  sizeUnit,
  sort,
  allowSensitive,
  caps,
  stdin = process.stdin,
  stdout = process.stdout,
}) {
  let state = createCleanTuiState({ targets, rootDir, sizeUnit, sort, allowSensitive });

  return new Promise((resolveOutcome) => {
    const canRaw = typeof stdin.setRawMode === 'function';
    if (!canRaw) {
      resolveOutcome({ confirmed: false, fallbackPrompt: true, selectedTargets: [] });
      return;
    }

    let settled = false;
    emitKeypressEvents(stdin);
    try {
      stdin.setRawMode(true);
    } catch {
      resolveOutcome({ confirmed: false, fallbackPrompt: true, selectedTargets: [] });
      return;
    }
    stdin.resume();

    const draw = () => {
      const frame = renderCleanTuiFrame(state, { caps, width: stdout.columns || 88 });
      stdout.write(`\x1b[2J\x1b[H${frame}`);
    };

    const cleanup = () => {
      stdin.off('keypress', onKeypress);
      process.off('SIGINT', onSigint);
      try {
        stdin.setRawMode(false);
      } catch {
        // Ignore raw mode restore error on closed stream.
      }
      try {
        stdin.pause();
      } catch {
        // Ignore pause error.
      }
      stdout.write('\x1b[?25h\n');
    };

    const finish = (confirmed) => {
      if (settled) return;
      settled = true;
      cleanup();
      const selectedTargets = confirmed
        ? state.items.filter((t) => state.selectedPaths.has(t.path))
        : [];
      resolveOutcome({ confirmed, fallbackPrompt: false, selectedTargets });
    };

    const onSigint = () => finish(false);
    const onKeypress = (str, key) => {
      const { nextState, action } = applyCleanTuiKey(state, str, key);
      state = nextState;
      if (action?.type === 'open') {
        if (!hasGraphicalSession()) {
          state = {
            ...state,
            statusMessage: 'Headless Linux session: cannot open folder automatically.',
          };
        } else {
          try {
            if (!openParentFolderSafe(action.dir)) {
              state = { ...state, statusMessage: `Could not open ${action.dir}` };
            }
          } catch {
            // Never allow opener failure to bypass TUI cleanup.
          }
        }
      }
      if (state.mode === 'done') {
        finish(true);
        return;
      }
      if (state.mode === 'cancelled') {
        finish(false);
        return;
      }
      draw();
    };

    stdout.write('\x1b[?25l');
    stdin.on('keypress', onKeypress);
    process.once('SIGINT', onSigint);
    draw();
  });
}

async function promptTextConfirmation(question, { stdin = process.stdin, stdout = process.stdout } = {}) {
  stdout.write(question);
  const rl = createInterface({ input: stdin, crlfDelay: Infinity });
  try {
    const answer = await new Promise((resolveAns) => {
      let settled = false;
      rl.once('close', () => {
        if (!settled) {
          settled = true;
          resolveAns('');
        }
      });
      rl.once('line', (line) => {
        if (!settled) {
          settled = true;
          resolveAns(line);
        }
      });
    });
    const norm = String(answer ?? '').trim().toLowerCase();
    return norm === 'y' || norm === 'yes';
  } finally {
    rl.close();
  }
}

function renderCleanPreviewTable(targets, rootDir, sizeUnit, caps, stdout) {
  if (targets.length === 0) return;
  const fmtSize = (b) => (b === null ? '-' : formatBytes(b, { unit: sizeUnit }));
  stdout.write(`${renderSectionHeader(`Matched Cleanup Targets (${targets.length})`, caps)}\n\n`);
  stdout.write(
    `${renderTable({
      columns: [
        { key: 'kind', label: 'Kind', minWidth: 11, maxWidth: 13 },
        { key: 'age', label: 'Age', align: 'right', minWidth: 4, maxWidth: 7 },
        { key: 'size', label: 'Size', align: 'right', minWidth: 9, maxWidth: 11 },
        { key: 'rel', label: 'Path', flex: true, minWidth: 14 },
      ],
      rows: targets.map((t) => ({
        kind: t.isSensitive ? (caps?.unicode ? `⚠ ${t.kind}` : `[!] ${t.kind}`) : t.kind,
        age: formatAge(t.ageDays),
        size: fmtSize(t.bytes),
        rel: t.relativePath,
      })),
      caps,
    })}\n\n`,
  );
}

/**
 * Discovers and safely removes regenerable `node_modules` and framework caches with mandatory
 * Preview -> Confirm -> Audit Log safeguards.
 */
export async function runCleanCommand({
  restArgs = [],
  layout,
  version,
  cliName = PKGSTEWARD_DEFAULTS.runtime.packageName,
  caps,
  env = process.env,
  cwd = process.cwd(),
  stdin = process.stdin,
  stdout = process.stdout,
  stderr = process.stderr,
  deps = {},
} = {}) {
  const parsed = parseCommonFlags(restArgs, {
    knownFlags: [
      '--full',
      '--no-size',
      '--no-age',
      '--no-stats',
      '--include-sensitive',
      '--allow-sensitive',
      '--dry-run',
      '--yes',
      '--no-tui',
      '--hide-errors',
    ],
    valueFlags: ['--depth', '--top', '--sort', '--older-than', '--min-size', '--size-unit', '--profile', '--directory', '--data-dir'],
    multiValueFlags: ['--exclude', '--target'],
    aliases: {
      '-d': '--directory',
      '-f': '--full',
      '-s': '--sort',
      '-p': '--profile',
      '-t': '--target',
      '--targets': '--target',
      '-E': '--exclude',
      '-e': '--hide-errors',
      '-y': '--yes',
    },
    maxPositionals: 1,
  });
  if (!parsed.ok) {
    stderr.write(`[${cliName}] ${parsed.message}\n`);
    return parsed.exitCode;
  }
  if (parsed.flags.help) {
    stdout.write(
      `Usage: ${cliName} clean [path] [options]\n\n` +
        'Safely preview and remove regenerable node_modules and framework caches with audit logging.\n\n' +
        'Options:\n' +
        '  -d, --directory <dir>    Target root directory (alternative to positional [path])\n' +
        '  -f, --full               Start scanning from your home directory ($HOME)\n' +
        '  -p, --profile <name>     Clean profile: "node" (default), "caches", or "node,caches"\n' +
        '  -t, --target <names>     Allowed regenerable folder names (e.g. node_modules,.next)\n' +
        '  -E, --exclude <dirs>     Exclude directory names or paths (comma-separated or repeatable)\n' +
        `  --depth <n>              Maximum recursion depth below root (0-${CLI_DEFAULTS.maxScanDepth}, default: ${CLI_DEFAULTS.defaultScanDepth})\n` +
        `  --top <n>                Max matched targets shown in preview/table (1-${CLI_DEFAULTS.maxDiskTop}, default: ${DEFAULT_CLEAN_TOP})\n` +
        '  -s, --sort <key>         Sort by "size" (default), "age", or "path"\n' +
        '  --older-than <dur>       Match folders whose project was untouched >= duration (e.g. 90d, 6m)\n' +
        '  --min-size <size>        Match folders >= threshold (e.g. 50MB, 1GB)\n' +
        '  --size-unit <unit>       Display bytes in "auto" (default), "mb", or "gb"\n' +
        '  --dry-run                Preview matched folders without deleting anything\n' +
        '  -y, --yes                Confirm deletion without interactive prompt (required for non-TTY)\n' +
        '  --no-tui                 Use plain Preview + [y/N] confirmation instead of TUI\n' +
        '  --include-sensitive      Display hidden home or app folders during discovery\n' +
        '  --allow-sensitive        Explicitly permit deleting sensitive folders after confirmation\n' +
        `  --data-dir <dir>         Custom PKGSTEWARD_DATA_DIR for ${AUDIT_LOG_FILE_NAME} audit log\n` +
        '  --no-size / --no-age / --no-stats   Skip size and/or age checks\n' +
        '  --plain / --json         Force plain output or emit JSON report\n' +
        '  -h, --help               Show this help message\n',
    );
    return 0;
  }

  caps = applyPlainFlag(caps, parsed.flags.plain);
  if (parsed.flags['--directory'] && parsed.positionals[0]) {
    stderr.write(`[${cliName}] Cannot combine positional [path] with "--directory".\n`);
    return 2;
  }

  const ruleRes = resolveTargetRules({
    profileRaw: parsed.flags['--profile'],
    targetRaw: parsed.flags['--target'],
    mode: 'clean',
  });
  if (!ruleRes.ok) {
    stderr.write(`[${cliName}] ${ruleRes.message}\n`);
    return ruleRes.exitCode;
  }
  if (ruleRes.listProfiles) {
    const entries = Object.entries(ruleRes.profiles)
      .filter(([, prof]) => Boolean(prof.cleanable))
      .map(([name, prof]) => ({ name, targetCount: prof.targets.length, description: prof.description }));
    if (parsed.flags.json) {
      stdout.write(`${JSON.stringify({ ok: true, profiles: entries }, null, 2)}\n`);
      return 0;
    }
    for (const e of entries) stdout.write(`  ${e.name.padEnd(8, ' ')} (${e.targetCount} targets) - ${e.description}\n`);
    return 0;
  }

  const depthRes = parseBoundedIntOption(parsed.flags['--depth'], '--depth', 0, CLI_DEFAULTS.maxScanDepth, CLI_DEFAULTS.defaultScanDepth);
  if (!depthRes.ok) {
    stderr.write(`[${cliName}] ${depthRes.message}\n`);
    return depthRes.exitCode;
  }
  const topRes = parseBoundedIntOption(parsed.flags['--top'], '--top', 1, CLI_DEFAULTS.maxDiskTop, DEFAULT_CLEAN_TOP);
  if (!topRes.ok) {
    stderr.write(`[${cliName}] ${topRes.message}\n`);
    return topRes.exitCode;
  }
  const olderRes = parseDurationDays(parsed.flags['--older-than']);
  if (!olderRes.ok) {
    stderr.write(`[${cliName}] ${olderRes.message}\n`);
    return olderRes.exitCode;
  }
  const minSizeRes = parseSizeThresholdBytes(parsed.flags['--min-size']);
  if (!minSizeRes.ok) {
    stderr.write(`[${cliName}] ${minSizeRes.message}\n`);
    return minSizeRes.exitCode;
  }
  const sizeUnitRes = parseSizeUnit(parsed.flags['--size-unit']);
  if (!sizeUnitRes.ok) {
    stderr.write(`[${cliName}] ${sizeUnitRes.message}\n`);
    return sizeUnitRes.exitCode;
  }
  const excludeRes = parseExcludePatterns(parsed.flags['--exclude']);
  if (!excludeRes.ok) {
    stderr.write(`[${cliName}] ${excludeRes.message}\n`);
    return excludeRes.exitCode;
  }

  const explicitDataDir = parsed.flags['--data-dir'];
  if (explicitDataDir) {
    const valid = validateCustomDataDirForSetup(explicitDataDir, { env, pkgRoot: layout?.pkgRoot });
    if (!valid.ok) {
      stderr.write(`[${cliName}] ${valid.message}\n`);
      return 2;
    }
  }
  let resolvedData;
  try {
    resolvedData = resolveSetupDefaultDataDir({ explicitDataDir, env, pkgRoot: layout?.pkgRoot });
  } catch (err) {
    stderr.write(`[${cliName}] ${err instanceof Error ? err.message : String(err)}\n`);
    return 2;
  }

  const allowSensitive = Boolean(parsed.flags['--allow-sensitive']);
  const includeSensitive = Boolean(parsed.flags['--include-sensitive'] || allowSensitive);
  const noSize = Boolean(parsed.flags['--no-size'] || parsed.flags['--no-stats']);
  const noAge = Boolean(parsed.flags['--no-age'] || parsed.flags['--no-stats']);
  if (noSize && minSizeRes.value !== null) {
    stderr.write(`[${cliName}] Cannot combine "--min-size" with "--no-size" or "--no-stats".\n`);
    return 2;
  }
  if (noAge && olderRes.value !== null) {
    stderr.write(`[${cliName}] Cannot combine "--older-than" with "--no-age" or "--no-stats".\n`);
    return 2;
  }
  const dryRun = Boolean(parsed.flags['--dry-run']);
  const yesFlag = Boolean(parsed.flags['--yes']);
  const noTui = Boolean(parsed.flags['--no-tui']);

  const sortRaw = parsed.flags['--sort']
    ? String(parsed.flags['--sort']).trim().toLowerCase()
    : noSize
      ? (noAge ? 'path' : 'age')
      : 'size';
  if (!['size', 'age', 'path'].includes(sortRaw)) {
    stderr.write(`[${cliName}] --sort must be "size", "age", or "path" (got ${JSON.stringify(parsed.flags['--sort'])}).\n`);
    return 2;
  }

  const rawRoot = parsed.flags['--directory'] ?? parsed.positionals[0];
  const targetRes = validateSafeInspectDir(rawRoot, {
    cwd,
    env,
    ...(deps.homeDir ? { homeDir: deps.homeDir } : {}),
    useHome: Boolean(parsed.flags['--full']),
  });
  if (!targetRes.ok) {
    stderr.write(`[${cliName}] ${targetRes.message}\n`);
    return targetRes.exitCode;
  }

  const spinner = !parsed.flags.json && caps.mode === 'branded' && stdout.isTTY ? createSpinner(stdout, caps) : null;
  spinner?.start(`Scanning cleanable targets under ${targetRes.dir}...`);

  const discovered = discoverWorkspaceTargets({
    rootDir: targetRes.dir,
    depth: depthRes.value,
    rules: ruleRes.rules,
    excludes: excludeRes.patterns,
    includeSensitive,
    includeSize: !noSize,
    includeAge: !noAge,
    olderThanDays: olderRes.value,
    minSizeBytes: minSizeRes.value,
    env,
    ...(deps.homeDir ? { homeDir: deps.homeDir } : {}),
    ...(deps.nowMs !== undefined ? { nowMs: deps.nowMs } : {}),
  });

  spinner?.stop();
  const { targets, errors, elapsedMs, skippedSensitive } = discovered;

  targets.sort((a, b) => {
    if (sortRaw === 'size' && !noSize) {
      const diff = (b.bytes ?? 0) - (a.bytes ?? 0);
      if (diff !== 0) return diff;
    } else if (sortRaw === 'age' && !noAge) {
      const diff = (b.ageDays ?? -1) - (a.ageDays ?? -1);
      if (diff !== 0) return diff;
    }
    return a.relativePath.localeCompare(b.relativePath, 'en');
  });

  const shown = targets.slice(0, topRes.value);
  const totalBytes = noSize ? null : shown.reduce((sum, t) => sum + (t.bytes ?? 0), 0);
  const fmtSize = (b) => (b === null ? '-' : formatBytes(b, { unit: sizeUnitRes.value }));

  if (shown.length === 0) {
    const emptyPayload = {
      ok: true,
      dryRun,
      root: targetRes.dir,
      profile: ruleRes.profileLabel,
      matchedCount: 0,
      deletedCount: 0,
      failedCount: 0,
      reclaimedBytes: 0,
      skippedSensitive,
      elapsedMs,
      results: [],
    };
    if (parsed.flags.json) {
      stdout.write(`${JSON.stringify(emptyPayload, null, 2)}\n`);
    } else if (caps.mode === 'branded') {
      emitBanner('CLEAN', 'Safe Workspace Cleanup', version, targetRes.dir, caps, stdout);
      stdout.write(
        `${renderCard({
          title: 'Nothing to Clean',
          rightText: formatDuration(elapsedMs),
          tone: 'success',
          prefixFirst: '  ',
          prefixRest: '  ',
          rows: [
            `No matching cleanable folders found (${ruleRes.profileLabel}).`,
            ...(skippedSensitive > 0 ? [`${skippedSensitive} sensitive path(s) protected by default.`] : []),
          ],
          caps,
        })}\n\n`,
      );
    } else {
      stdout.write(`[${cliName}] No matching cleanable folders found in "${targetRes.dir}".\n`);
    }
    return 0;
  }

  // Dry-run preview guarantees zero filesystem deletion and zero audit records.
  if (dryRun) {
    const dryPayload = {
      ok: true,
      dryRun: true,
      root: targetRes.dir,
      profile: ruleRes.profileLabel,
      matchedCount: shown.length,
      deletedCount: 0,
      failedCount: 0,
      reclaimedBytes: 0,
      estimatedBytes: totalBytes,
      targets: shown,
    };
    if (parsed.flags.json) {
      stdout.write(`${JSON.stringify(dryPayload, null, 2)}\n`);
      return 0;
    }
    if (caps.mode === 'branded') {
      emitBanner('CLEAN', 'Cleanup Preview (Dry Run)', version, targetRes.dir, caps, stdout);
    }
    renderCleanPreviewTable(shown, targetRes.dir, sizeUnitRes.value, caps, stdout);
    stdout.write(`[${cliName}] DRY RUN: ${shown.length} target(s) matched (${fmtSize(totalBytes)}). 0 files deleted.\n`);
    return 0;
  }

  let selectedTargets = [];
  const interactivePossible = Boolean(stdin.isTTY && stdout.isTTY && !parsed.flags.json);

  if (yesFlag) {
    selectedTargets = allowSensitive ? [...shown] : shown.filter((t) => !t.isSensitive);
    if (selectedTargets.length === 0) {
      const msg =
        'All matched targets are inside sensitive folders. Pass "--allow-sensitive" together with "--yes" if you explicitly intend to remove them.';
      stderr.write(`[${cliName}] ${msg}\n`);
      return 2;
    }
  } else if (!interactivePossible) {
    const refuseMsg = 'Refusing non-interactive permanent deletion without "--yes". Review above and re-run with "--dry-run" or "--yes".';
    if (parsed.flags.json) {
      stdout.write(
        `${JSON.stringify(
          {
            ok: false,
            dryRun: false,
            error: refuseMsg,
            root: targetRes.dir,
            profile: ruleRes.profileLabel,
            matchedCount: shown.length,
            deletedCount: 0,
            failedCount: 0,
            reclaimedBytes: 0,
            targets: shown,
            results: [],
          },
          null,
          2,
        )}\n`,
      );
      stderr.write(`[${cliName}] ${refuseMsg}\n`);
    } else {
      renderCleanPreviewTable(shown, targetRes.dir, sizeUnitRes.value, caps, stdout);
      stderr.write(`[${cliName}] ${refuseMsg}\n`);
    }
    return 2;
  } else {
    let usedFallback = noTui || caps.mode === 'plain';
    if (!usedFallback) {
      const tuiRes = await (deps.runTui ?? runInteractiveCleanTui)({
        targets: shown,
        rootDir: targetRes.dir,
        sizeUnit: sizeUnitRes.value,
        sort: sortRaw,
        allowSensitive,
        caps,
        stdin,
        stdout,
      });
      if (tuiRes.fallbackPrompt) {
        usedFallback = true;
      } else if (!tuiRes.confirmed || tuiRes.selectedTargets.length === 0) {
        stdout.write(`[${cliName}] Cleanup cancelled. No files deleted.\n`);
        return 0;
      } else {
        selectedTargets = tuiRes.selectedTargets;
      }
    }

    if (usedFallback) {
      const promptCandidates = allowSensitive ? [...shown] : shown.filter((t) => !t.isSensitive);
      if (promptCandidates.length === 0) {
        stderr.write(
          `[${cliName}] All matched targets are sensitive. Re-run with "--allow-sensitive" if intended.\n`,
        );
        return 2;
      }
      renderCleanPreviewTable(promptCandidates, targetRes.dir, sizeUnitRes.value, caps, stdout);
      const est = noSize ? '' : ` (~${fmtSize(promptCandidates.reduce((s, t) => s + (t.bytes ?? 0), 0))})`;
      const confirmed = await promptTextConfirmation(
        `Permanently delete ${promptCandidates.length} folder(s)${est}? [y/N]: `,
        { stdin, stdout },
      );
      if (!confirmed) {
        stdout.write(`[${cliName}] Cleanup cancelled. No files deleted.\n`);
        return 0;
      }
      selectedTargets = promptCandidates;
    }
  }

  const operationId = randomUUID();
  const hasSensitiveSelected = selectedTargets.some((t) => t.isSensitive);
  const risk = {
    level: hasSensitiveSelected ? 'high' : 'medium',
    codes: [
      'PERMANENT_DELETE',
      ...(hasSensitiveSelected ? ['SENSITIVE_PATH'] : []),
    ],
  };

  const intentAudit = appendCliAuditRecord({
    dataDir: resolvedData.dataDir,
    record: {
      operation: 'cli.clean',
      operationId,
      phase: 'intent',
      targets: selectedTargets.map((t) => t.path),
      method: 'permanent',
      risk,
      result: 'started',
      errorCode: null,
    },
    env,
    ...(deps.homeDir ? { homeDir: deps.homeDir } : {}),
  });
  if (!intentAudit.ok) {
    const auditErrMsg = `Refusing permanent deletion because audit log could not be written: ${intentAudit.error}`;
    stderr.write(`[${cliName}] ${auditErrMsg}\n`);
    if (parsed.flags.json) {
      stdout.write(
        `${JSON.stringify(
          {
            ok: false,
            dryRun: false,
            error: auditErrMsg,
            operationId,
            root: targetRes.dir,
            profile: ruleRes.profileLabel,
            matchedCount: shown.length,
            selectedCount: selectedTargets.length,
            deletedCount: 0,
            failedCount: 0,
            reclaimedBytes: 0,
            auditLogPath: null,
            results: [],
          },
          null,
          2,
        )}\n`,
      );
    }
    return 1;
  }

  const allowedNames = new Set(ruleRes.rules.map((r) => r.name));
  const execSpinner = !parsed.flags.json && caps.mode === 'branded' && stdout.isTTY ? createSpinner(stdout, caps) : null;
  execSpinner?.start(`Deleting ${selectedTargets.length} selected folder(s)...`);

  const results = [];
  let deletedCount = 0;
  let failedCount = 0;
  let reclaimedBytes = 0;

  for (const target of selectedTargets) {
    const outcome = deleteCleanTargetSafe(target, {
      scanRoot: targetRes.dir,
      allowedTargetNames: allowedNames,
      env,
      ...(deps.homeDir ? { homeDir: deps.homeDir } : {}),
      ...(deps.rmImpl ? { rmImpl: deps.rmImpl } : {}),
    });
    if (outcome.status === 'success') {
      deletedCount += 1;
      reclaimedBytes += target.bytes ?? 0;
    } else {
      failedCount += 1;
    }
    results.push({
      path: target.path,
      relativePath: target.relativePath,
      kind: target.kind,
      bytes: target.bytes,
      status: outcome.status,
      errorCode: outcome.errorCode,
    });
  }

  execSpinner?.stop();

  const overallResult =
    failedCount === 0 ? 'success' : deletedCount > 0 ? 'partial' : 'failed';
  const firstError = results.find((r) => r.errorCode)?.errorCode ?? null;

  const resultAudit = appendCliAuditRecord({
    dataDir: resolvedData.dataDir,
    record: {
      operation: 'cli.clean',
      operationId,
      phase: 'result',
      targets: selectedTargets.map((t) => t.path),
      method: 'permanent',
      risk,
      result: overallResult,
      errorCode: firstError,
    },
    env,
    ...(deps.homeDir ? { homeDir: deps.homeDir } : {}),
  });

  const payload = {
    ok: failedCount === 0,
    dryRun: false,
    operationId,
    root: targetRes.dir,
    profile: ruleRes.profileLabel,
    matchedCount: shown.length,
    selectedCount: selectedTargets.length,
    deletedCount,
    failedCount,
    reclaimedBytes: noSize ? null : reclaimedBytes,
    auditLogPath: resultAudit.auditFile ?? intentAudit.auditFile ?? null,
    auditWarning: !intentAudit.ok ? intentAudit.error : !resultAudit.ok ? resultAudit.error : null,
    results,
    scanErrors: errors,
  };

  if (parsed.flags.json) {
    stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
    return failedCount > 0 ? 1 : 0;
  }

  if (caps.mode === 'branded') {
    const rows = [
      `${styleText('Deleted:   ', 'muted', caps)} ${deletedCount}/${selectedTargets.length} folder(s)`,
      ...(!noSize ? [`${styleText('Reclaimed: ', 'muted', caps)} ${styleText(fmtSize(reclaimedBytes), 'success', caps, { bold: true })}`] : []),
      ...(payload.auditLogPath ? [`${styleText('Audit log: ', 'muted', caps)} ${payload.auditLogPath}`] : []),
      ...results
        .filter((r) => r.status !== 'success')
        .slice(0, 5)
        .map((r) => `${formatStatusBadge('fail', `${r.relativePath} (${r.errorCode})`, caps)}`),
    ];
    stdout.write(
      `\n${renderCard({
        title: failedCount === 0 ? 'Cleanup Complete' : 'Cleanup Finished with Errors',
        rightText: noSize ? `${deletedCount} removed` : fmtSize(reclaimedBytes),
        tone: failedCount === 0 ? 'success' : 'error',
        prefixFirst: '  ',
        prefixRest: '  ',
        rows,
        caps,
      })}\n\n`,
    );
  } else {
    stdout.write(
      `PkgSteward Clean: removed ${deletedCount}/${selectedTargets.length} folder(s)` +
        `${noSize ? '' : ` (reclaimed ${fmtSize(reclaimedBytes)})`}` +
        `${failedCount > 0 ? `, ${failedCount} failed` : ''}.\n`,
    );
    for (const r of results) {
      if (r.status !== 'success') {
        stderr.write(`[${cliName}] Failed: ${r.relativePath} (${r.errorCode})\n`);
      }
    }
  }

  return failedCount > 0 ? 1 : 0;
}
