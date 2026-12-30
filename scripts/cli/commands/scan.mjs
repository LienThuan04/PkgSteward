import { readdirSync, realpathSync } from 'node:fs';
import * as path from 'node:path';
import {
  createSpinner,
  formatAge,
  formatBytes,
  formatDuration,
  formatStatusBadge,
  renderCard,
  renderSectionHeader,
  renderTable,
  styleText,
} from '../console-ui.mjs';
import {
  CLI_DEFAULTS,
  analyzeTargetSensitivity,
  isExcludedByPatterns,
  isProtectedTargetPath,
  normalizePathKey,
  parseDurationDays,
  parseExcludePatterns,
  parseSizeThresholdBytes,
  parseSizeUnit,
  validateSafeInspectDir,
} from '../cli-workspace.mjs';
import { PKGSTEWARD_DEFAULTS } from '../../runtime/defaults-loader.mjs';
import {
  BUILD_CACHE_DIR_NAMES,
  PRUNE_SCAN_DIR_NAMES,
  applyPlainFlag,
  emitBanner,
  inspectProjectDir,
  parseBoundedIntOption,
  parseCommonFlags,
} from './shared.mjs';

/**
 * Scans a workspace directory cleanly without following symlinks and renders a compact summary table.
 */
export function runScanCommand({
  restArgs = [],
  version,
  cliName = PKGSTEWARD_DEFAULTS.runtime.packageName,
  caps,
  env = process.env,
  cwd = process.cwd(),
  stdout = process.stdout,
  stderr = process.stderr,
  deps = {},
} = {}) {
  const parsed = parseCommonFlags(restArgs, {
    knownFlags: ['--no-size', '--no-age', '--no-stats', '--full', '--include-sensitive', '--json-stream', '--hide-errors'],
    valueFlags: ['--depth', '--sort', '--limit', '--older-than', '--min-size', '--size-unit', '--directory'],
    multiValueFlags: ['--exclude'],
    aliases: {
      '-d': '--directory',
      '-f': '--full',
      '-s': '--sort',
      '-E': '--exclude',
      '-e': '--hide-errors',
    },
    maxPositionals: 1,
  });
  if (!parsed.ok) {
    stderr.write(`[${cliName}] ${parsed.message}\n`);
    return parsed.exitCode;
  }
  if (parsed.flags.help) {
    stdout.write(
      `Usage: ${cliName} scan [path] [options]\n\n` +
        'Discover Node.js projects inside a workspace directory (symlink-safe, read-only).\n\n' +
        'Options:\n' +
        '  -d, --directory <dir>    Target root directory (alternative to positional [path])\n' +
        '  -f, --full               Start scanning from your home directory ($HOME)\n' +
        '  -E, --exclude <dirs>     Exclude directory names or paths (comma-separated or repeatable)\n' +
        `  --depth <n>              Maximum recursion depth below root (0-${CLI_DEFAULTS.maxScanDepth}, default: ${CLI_DEFAULTS.defaultScanDepth})\n` +
        '  -s, --sort <key>         Sort by "size", "age", "name", or "path" (default: size)\n' +
        '  --older-than <dur>       Show projects untouched for >= duration (e.g. 30d, 4w, 6m, 1y)\n' +
        '  --min-size <size>        Show projects with node_modules >= threshold (e.g. 50MB, 1GB)\n' +
        '  --size-unit <unit>       Display bytes in "auto" (default), "mb", or "gb"\n' +
        `  --limit <n>              Max projects shown (0-${CLI_DEFAULTS.maxScanLimit}, default: ${CLI_DEFAULTS.defaultScanLimit}; 0 = unlimited)\n` +
        '  --include-sensitive      Include hidden home or application directories\n' +
        '  -e, --hide-errors        Suppress unreadable-folder notes in summary output\n' +
        '  --no-size                Skip node_modules byte counting\n' +
        '  --no-age                 Skip workspace last-modified calculation\n' +
        '  --no-stats               Skip both size and age calculation\n' +
        '  --json-stream            Stream one NDJSON line per discovered project\n' +
        '  --plain                  Force plain text output without ANSI styling\n' +
        '  --json                   Output machine-readable JSON\n' +
        '  -h, --help               Show this help message\n',
    );
    return 0;
  }

  caps = applyPlainFlag(caps, parsed.flags.plain);
  if (parsed.flags.json && parsed.flags['--json-stream']) {
    stderr.write(`[${cliName}] Cannot combine "--json" with "--json-stream".\n`);
    return 2;
  }
  if (parsed.flags['--directory'] && parsed.positionals[0]) {
    stderr.write(`[${cliName}] Cannot combine positional [path] with "--directory".\n`);
    return 2;
  }

  const depthRes = parseBoundedIntOption(parsed.flags['--depth'], '--depth', 0, CLI_DEFAULTS.maxScanDepth, CLI_DEFAULTS.defaultScanDepth);
  if (!depthRes.ok) {
    stderr.write(`[${cliName}] ${depthRes.message}\n`);
    return depthRes.exitCode;
  }
  const limitRes = parseBoundedIntOption(parsed.flags['--limit'], '--limit', 0, CLI_DEFAULTS.maxScanLimit, CLI_DEFAULTS.defaultScanLimit);
  if (!limitRes.ok) {
    stderr.write(`[${cliName}] ${limitRes.message}\n`);
    return limitRes.exitCode;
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
  const includeSensitive = Boolean(parsed.flags['--include-sensitive']);
  const hideErrors = Boolean(parsed.flags['--hide-errors']);
  const jsonStream = Boolean(parsed.flags['--json-stream']);
  const sortRaw = parsed.flags['--sort']
    ? String(parsed.flags['--sort']).trim().toLowerCase()
    : noSize
      ? (noAge ? 'name' : 'age')
      : 'size';
  if (!['size', 'age', 'name', 'path'].includes(sortRaw)) {
    stderr.write(`[${cliName}] --sort must be "size", "age", "name", or "path" (got ${JSON.stringify(parsed.flags['--sort'])}).\n`);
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

  const startedAt = Date.now();
  const spinner = !parsed.flags.json && !jsonStream && caps.mode === 'branded' && stdout.isTTY ? createSpinner(stdout, caps) : null;
  spinner?.start(`Scanning ${targetRes.dir}...`);

  const ignoredScanSet = new Set((CLI_DEFAULTS.defaultIgnoredScanDirs ?? []).map((n) => n.toLowerCase()));
  const visitedKeys = new Set();
  const projects = [];
  const errors = [];
  let visitedDirs = 0;
  let skippedCount = 0;
  let skippedSensitive = 0;
  let skippedFiltered = 0;
  let streamedCount = 0;
  const stack = [{ dir: targetRes.dir, depth: 0 }];
  const nowMs = deps.nowMs ?? Date.now();
  const effectiveHome = deps.homeDir;

  while (stack.length > 0) {
    const { dir, depth } = stack.pop();
    let real;
    try {
      real = path.resolve(realpathSync(dir));
    } catch (err) {
      skippedCount += 1;
      errors.push({ path: dir, code: err?.code ?? 'ERR_REALPATH', message: err?.message ?? String(err) });
      continue;
    }
    const key = normalizePathKey(real);
    if (visitedKeys.has(key)) continue;
    visitedKeys.add(key);

    if (depth > 0 && isProtectedTargetPath(real, { env, ...(effectiveHome ? { homeDir: effectiveHome } : {}) }) !== null) {
      skippedCount += 1;
      continue;
    }

    const relFromRoot = (path.relative(targetRes.dir, real) || '.').replaceAll('\\', '/');
    if (depth > 0 && isExcludedByPatterns(path.basename(real), relFromRoot, excludeRes.patterns)) {
      skippedFiltered += 1;
      continue;
    }

    const sens = analyzeTargetSensitivity(real, { env, ...(effectiveHome ? { homeDir: effectiveHome } : {}) });
    if (depth > 0 && sens.isSensitive && !includeSensitive) {
      skippedSensitive += 1;
      continue;
    }

    visitedDirs += 1;
    let entries;
    try {
      entries = readdirSync(real, { withFileTypes: true });
    } catch (err) {
      skippedCount += 1;
      errors.push({ path: real, code: err?.code ?? 'ERR_READDIR', message: err?.message ?? String(err) });
      continue;
    }

    const hasPkg = entries.some((e) => !e.isSymbolicLink() && e.isFile() && e.name === 'package.json');
    if (hasPkg) {
      try {
        const info = inspectProjectDir(real, { includeSize: !noSize, includeAge: !noAge, nowMs });
        const enriched = {
          ...info,
          relativePath: relFromRoot,
          isSensitive: sens.isSensitive,
          sensitivityReason: sens.reason,
        };
        const sizeOk = minSizeRes.value === null || (!noSize && (enriched.disk?.nodeModulesBytes ?? 0) >= minSizeRes.value);
        const ageOk = olderRes.value === null || (enriched.ageDays !== null && enriched.ageDays >= olderRes.value);
        if (sizeOk && ageOk) {
          projects.push(enriched);
          if (jsonStream && (limitRes.value === 0 || streamedCount < limitRes.value)) {
            streamedCount += 1;
            stdout.write(`${JSON.stringify({ type: 'project', project: enriched })}\n`);
          }
        } else {
          skippedFiltered += 1;
        }
      } catch (err) {
        errors.push({ path: real, message: err instanceof Error ? err.message : String(err) });
      }
    }

    if (depth >= depthRes.value) continue;

    for (const entry of entries) {
      if (entry.isSymbolicLink() || !entry.isDirectory()) continue;
      const lower = entry.name.toLowerCase();
      if (
        PRUNE_SCAN_DIR_NAMES.has(lower) ||
        ignoredScanSet.has(lower) ||
        BUILD_CACHE_DIR_NAMES.has(entry.name)
      ) {
        continue;
      }
      if (entry.name.startsWith('.') && !includeSensitive) {
        continue;
      }
      stack.push({ dir: path.join(real, entry.name), depth: depth + 1 });
    }
  }

  spinner?.stop();
  const elapsedMs = Date.now() - startedAt;

  projects.sort((a, b) => {
    if (sortRaw === 'size' && !noSize) {
      const diff = (b.disk?.nodeModulesBytes ?? 0) - (a.disk?.nodeModulesBytes ?? 0);
      if (diff !== 0) return diff;
    } else if (sortRaw === 'age' && !noAge) {
      const diff = (b.ageDays ?? -1) - (a.ageDays ?? -1);
      if (diff !== 0) return diff;
    } else if (sortRaw === 'path') {
      return a.relativePath.localeCompare(b.relativePath, 'en');
    }
    return a.name.localeCompare(b.name, 'en');
  });

  const totalProjects = projects.length;
  const shown = limitRes.value > 0 ? projects.slice(0, limitRes.value) : projects;
  const totalNodeModulesBytes = noSize
    ? null
    : projects.reduce((sum, p) => sum + (p.disk?.nodeModulesBytes ?? 0), 0);
  const totalWarnings = projects.reduce((sum, p) => sum + p.warnings.length, 0);

  const summaryPayload = {
    ok: true,
    root: targetRes.dir,
    depth: depthRes.value,
    sort: sortRaw,
    sizeUnit: sizeUnitRes.value,
    totalProjects,
    shownProjects: shown.length,
    visitedDirs,
    skippedCount,
    skippedSensitive,
    skippedFiltered,
    totalNodeModulesBytes,
    totalWarnings,
    elapsedMs,
    errorCount: errors.length,
  };

  if (jsonStream) {
    stdout.write(`${JSON.stringify({ type: 'summary', ...summaryPayload, errors: hideErrors ? [] : errors })}\n`);
    return 0;
  }

  const payload = {
    ...summaryPayload,
    projects: shown,
    errors: hideErrors ? [] : errors,
  };

  if (parsed.flags.json) {
    stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
    return 0;
  }

  const fmtSize = (b) => formatBytes(b, { unit: sizeUnitRes.value });
  const nameWithFlag = (p) => {
    const sensPrefix = p.isSensitive ? (caps.unicode ? '⚠ ' : '[!] ') : '';
    return `${sensPrefix}${p.isMonorepo ? `${p.name} *` : p.name}`;
  };

  if (caps.mode === 'branded') {
    emitBanner('SCAN', 'Workspace Discovery Snapshot', version, `${targetRes.dir} (depth ${depthRes.value})`, caps, stdout);
    if (shown.length > 0) {
      const columns = [
        { key: 'name', label: 'Project', minWidth: 12, maxWidth: 24 },
        { key: 'pm', label: 'PM', minWidth: 5, maxWidth: 8 },
        ...(noAge ? [] : [{ key: 'age', label: 'Age', align: 'right', minWidth: 4, maxWidth: 7 }]),
        { key: 'deps', label: 'Deps', align: 'right', minWidth: 4, maxWidth: 6 },
        { key: 'size', label: 'node_modules', align: 'right', minWidth: 9, maxWidth: 12 },
        { key: 'rel', label: 'Path', flex: true, minWidth: 10 },
      ];
      const table = renderTable({
        columns,
        rows: shown.map((p) => ({
          name: nameWithFlag(p),
          pm: p.inferredManager,
          ...(noAge ? {} : { age: formatAge(p.ageDays) }),
          deps: String(p.dependencies.total),
          size: noSize ? '-' : fmtSize(p.disk?.nodeModulesBytes ?? 0),
          rel: p.relativePath,
        })),
        caps,
      });
      stdout.write(`${renderSectionHeader(`Discovered Projects (${shown.length}/${totalProjects})`, caps)}\n\n`);
      stdout.write(`${table}\n\n`);
    }

    const cardRows = [
      `${styleText('Projects:     ', 'muted', caps)} ${totalProjects} found (${visitedDirs} directories visited)`,
      ...(totalNodeModulesBytes !== null
        ? [`${styleText('node_modules: ', 'muted', caps)} ${styleText(fmtSize(totalNodeModulesBytes), 'warn', caps, { bold: true })}`]
        : []),
      `${styleText('Warnings:     ', 'muted', caps)} ${totalWarnings}${skippedSensitive > 0 ? ` · ${skippedSensitive} sensitive skipped` : ''}`,
      ...(!hideErrors && errors.length > 0
        ? [`${formatStatusBadge('warn', `${errors.length} unreadable path(s) skipped`, caps)}`]
        : []),
    ];

    stdout.write(
      `${renderCard({
        title: totalProjects > 0 ? 'Scan Summary' : 'No Node.js Projects Found',
        rightText: formatDuration(elapsedMs),
        tone: totalProjects > 0 ? 'success' : 'warn',
        prefixFirst: '  ',
        prefixRest: '  ',
        rows: cardRows,
        footer: `Run "${cliName} clean" to prune interactively or "${cliName}" for UI`,
        caps,
      })}\n\n`,
    );
  } else {
    stdout.write(`PkgSteward Scan: ${targetRes.dir} (${totalProjects} projects in ${formatDuration(elapsedMs)})\n`);
    if (shown.length > 0) {
      stdout.write(
        `${renderTable({
          columns: [
            { key: 'name', label: 'Project', minWidth: 10, maxWidth: 24 },
            { key: 'pm', label: 'PM', minWidth: 4, maxWidth: 8 },
            ...(noAge ? [] : [{ key: 'age', label: 'Age', align: 'right', minWidth: 4, maxWidth: 6 }]),
            { key: 'deps', label: 'Deps', align: 'right', minWidth: 4, maxWidth: 6 },
            { key: 'size', label: 'Size', align: 'right', minWidth: 8, maxWidth: 12 },
            { key: 'rel', label: 'Path', flex: true, minWidth: 10 },
          ],
          rows: shown.map((p) => ({
            name: nameWithFlag(p),
            pm: p.inferredManager,
            ...(noAge ? {} : { age: formatAge(p.ageDays) }),
            deps: String(p.dependencies.total),
            size: noSize ? '-' : fmtSize(p.disk?.nodeModulesBytes ?? 0),
            rel: p.relativePath,
          })),
          caps,
        })}\n`,
      );
    }
    if (!hideErrors && errors.length > 0) {
      stdout.write(`Note: skipped ${errors.length} unreadable folder(s).\n`);
    }
  }

  return 0;
}
