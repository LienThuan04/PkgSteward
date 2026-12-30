import * as path from 'node:path';
import {
  createSpinner,
  formatAge,
  formatBytes,
  formatDuration,
  formatStatusBadge,
  renderBar,
  renderCard,
  renderSectionHeader,
  renderTable,
  styleText,
} from '../console-ui.mjs';
import {
  CLI_DEFAULTS,
  discoverWorkspaceTargets,
  parseDurationDays,
  parseExcludePatterns,
  parseSizeThresholdBytes,
  parseSizeUnit,
  resolveTargetRules,
  validateSafeInspectDir,
} from '../cli-workspace.mjs';
import { PKGSTEWARD_DEFAULTS } from '../../runtime/defaults-loader.mjs';
import {
  applyPlainFlag,
  emitBanner,
  parseBoundedIntOption,
  parseCommonFlags,
} from './shared.mjs';

/**
 * Measures reclaimable node_modules, framework cache, and build output bytes (strictly read-only).
 */
export function runDiskCommand({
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
    valueFlags: ['--depth', '--top', '--sort', '--older-than', '--min-size', '--size-unit', '--profile', '--directory'],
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
    },
    maxPositionals: 1,
  });
  if (!parsed.ok) {
    stderr.write(`[${cliName}] ${parsed.message}\n`);
    return parsed.exitCode;
  }
  if (parsed.flags.help) {
    stdout.write(
      `Usage: ${cliName} disk [path] [options]\n\n` +
        'Measure reclaimable node_modules, framework caches, and build outputs (read-only).\n\n' +
        'Options:\n' +
        '  -d, --directory <dir>    Target root directory (alternative to positional [path])\n' +
        '  -f, --full               Start scanning from your home directory ($HOME)\n' +
        '  -p, --profile <name>     Target profile: "all" (default), "node", "caches", or "list"\n' +
        '  -t, --target <names>     Custom folder names (comma-separated, e.g. node_modules,.next)\n' +
        '  -E, --exclude <dirs>     Exclude directory names or paths (comma-separated or repeatable)\n' +
        `  --depth <n>              Maximum recursion depth below root (0-${CLI_DEFAULTS.maxScanDepth}, default: ${CLI_DEFAULTS.defaultScanDepth})\n` +
        `  --top <n>                Number of largest folders to show (1-${CLI_DEFAULTS.maxDiskTop}, default: ${CLI_DEFAULTS.defaultDiskTop})\n` +
        '  -s, --sort <key>         Sort by "size", "age", or "path" (default: size)\n' +
        '  --older-than <dur>       Show artifacts whose workspace was untouched >= duration\n' +
        '  --min-size <size>        Show artifacts >= size threshold (e.g. 50MB, 1GB)\n' +
        '  --size-unit <unit>       Display bytes in "auto" (default), "mb", or "gb"\n' +
        '  --include-sensitive      Include hidden home or application directories\n' +
        '  -e, --hide-errors        Suppress unreadable-folder notes in summary output\n' +
        '  --no-size                Skip directory byte counting\n' +
        '  --no-age                 Skip workspace last-modified calculation\n' +
        '  --no-stats               Skip both size and age calculation\n' +
        '  --json-stream            Stream one NDJSON line per discovered target\n' +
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

  const ruleRes = resolveTargetRules({
    profileRaw: parsed.flags['--profile'],
    targetRaw: parsed.flags['--target'],
    mode: 'disk',
  });
  if (!ruleRes.ok) {
    stderr.write(`[${cliName}] ${ruleRes.message}\n`);
    return ruleRes.exitCode;
  }
  if (ruleRes.listProfiles) {
    const entries = Object.entries(ruleRes.profiles).map(([name, prof]) => ({
      name,
      cleanable: Boolean(prof.cleanable),
      targetCount: prof.includesProfiles
        ? resolveTargetRules({ profileRaw: name, mode: 'disk' }).rules.length
        : (prof.targets ?? []).length,
      description: prof.description,
    }));
    if (parsed.flags.json) {
      stdout.write(`${JSON.stringify({ ok: true, profiles: entries }, null, 2)}\n`);
      return 0;
    }
    if (caps.mode === 'branded') {
      emitBanner('DISK', 'Available Target Profiles', version, `Use "--profile <name>" or "-p <name>"`, caps, stdout);
      stdout.write(
        `${renderTable({
          columns: [
            { key: 'name', label: 'Profile', minWidth: 8, maxWidth: 12 },
            { key: 'cleanable', label: 'Clean CLI', minWidth: 9, maxWidth: 11 },
            { key: 'targets', label: 'Targets', align: 'right', minWidth: 7, maxWidth: 8 },
            { key: 'description', label: 'Description', flex: true, minWidth: 18 },
          ],
          rows: entries.map((e) => ({
            name: e.name,
            cleanable: e.cleanable ? 'yes' : 'read-only',
            targets: String(e.targetCount),
            description: e.description,
          })),
          caps,
        })}\n\n`,
      );
    } else {
      stdout.write('Available profiles:\n');
      for (const e of entries) {
        stdout.write(`  ${e.name.padEnd(8, ' ')} (${e.targetCount} targets, ${e.cleanable ? 'cleanable' : 'read-only'}) - ${e.description}\n`);
      }
    }
    return 0;
  }

  const depthRes = parseBoundedIntOption(parsed.flags['--depth'], '--depth', 0, CLI_DEFAULTS.maxScanDepth, CLI_DEFAULTS.defaultScanDepth);
  if (!depthRes.ok) {
    stderr.write(`[${cliName}] ${depthRes.message}\n`);
    return depthRes.exitCode;
  }
  const topRes = parseBoundedIntOption(parsed.flags['--top'], '--top', 1, CLI_DEFAULTS.maxDiskTop, CLI_DEFAULTS.defaultDiskTop);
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

  const spinner = !parsed.flags.json && !jsonStream && caps.mode === 'branded' && stdout.isTTY ? createSpinner(stdout, caps) : null;
  spinner?.start(`Measuring reclaimable footprint under ${targetRes.dir}...`);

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
    onTarget: jsonStream
      ? (item) => stdout.write(`${JSON.stringify({ type: 'target', target: item })}\n`)
      : undefined,
  });

  spinner?.stop();
  const { targets, errors, elapsedMs, skippedSensitive, skippedFiltered } = discovered;

  targets.sort((a, b) => {
    if (sortRaw === 'size' && !noSize) {
      const diff = (b.bytes ?? 0) - (a.bytes ?? 0);
      if (diff !== 0) return diff;
    } else if (sortRaw === 'age' && !noAge) {
      const diff = (b.ageDays ?? -1) - (a.ageDays ?? -1);
      if (diff !== 0) return diff;
      const sizeDiff = (b.bytes ?? 0) - (a.bytes ?? 0);
      if (sizeDiff !== 0) return sizeDiff;
    }
    return a.relativePath.localeCompare(b.relativePath, 'en');
  });

  const shown = targets.slice(0, topRes.value);
  const summary = {
    nodeModulesBytes: noSize ? null : 0,
    buildCacheBytes: noSize ? null : 0,
    buildOutputBytes: noSize ? null : 0,
    customTargetBytes: noSize ? null : 0,
    totalBytes: noSize ? null : 0,
    targetCount: targets.length,
    skippedSensitive,
    skippedFiltered,
    errorCount: errors.length,
  };
  if (!noSize) {
    for (const t of targets) {
      const b = t.bytes ?? 0;
      summary.totalBytes += b;
      if (t.kind === 'node_modules') summary.nodeModulesBytes += b;
      else if (t.kind === 'build_cache') summary.buildCacheBytes += b;
      else if (t.kind === 'build_output') summary.buildOutputBytes += b;
      else summary.customTargetBytes += b;
    }
  }

  if (jsonStream) {
    stdout.write(
      `${JSON.stringify({
        type: 'summary',
        ok: true,
        readOnly: true,
        root: targetRes.dir,
        profile: ruleRes.profileLabel,
        elapsedMs,
        summary,
        errors: hideErrors ? [] : errors,
      })}\n`,
    );
    return 0;
  }

  const payload = {
    ok: true,
    readOnly: true,
    root: targetRes.dir,
    profile: ruleRes.profileLabel,
    depth: depthRes.value,
    top: topRes.value,
    sort: sortRaw,
    sizeUnit: sizeUnitRes.value,
    elapsedMs,
    summary,
    targets: shown,
    errors: hideErrors ? [] : errors,
  };

  if (parsed.flags.json) {
    stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
    return 0;
  }

  const maxBytes = shown[0]?.bytes > 0 ? shown[0].bytes : 1;
  const fmtSize = (b) => (noSize || b === null ? '-' : formatBytes(b, { unit: sizeUnitRes.value }));

  if (caps.mode === 'branded') {
    emitBanner('DISK', 'Reclaimable Disk Footprint (Read-Only)', version, `${targetRes.dir} (${ruleRes.profileLabel})`, caps, stdout);
    if (shown.length > 0) {
      const columns = [
        { key: 'kind', label: 'Kind', minWidth: 11, maxWidth: 13 },
        ...(noAge ? [] : [{ key: 'age', label: 'Age', align: 'right', minWidth: 4, maxWidth: 7 }]),
        { key: 'size', label: 'Size', align: 'right', minWidth: 9, maxWidth: 11 },
        ...(noSize ? [] : [{ key: 'bar', label: 'Share', minWidth: 10, maxWidth: 12 }]),
        { key: 'rel', label: 'Path', flex: true, minWidth: 12 },
      ];
      const table = renderTable({
        columns,
        rows: shown.map((t) => ({
          kind: t.isSensitive ? `⚠ ${t.kind}` : t.kind,
          ...(noAge ? {} : { age: formatAge(t.ageDays) }),
          size: fmtSize(t.bytes),
          ...(noSize ? {} : { bar: renderBar((t.bytes ?? 0) / maxBytes, 10, caps, { tone: t.kind === 'node_modules' ? 'brand' : 'warn' }) }),
          rel: t.relativePath,
        })),
        caps,
      });
      stdout.write(`${renderSectionHeader(`Top ${shown.length} of ${targets.length} Reclaimable Targets`, caps)}\n\n`);
      stdout.write(`${table}\n\n`);
    }

    const cardRows = [
      `${styleText('Targets:      ', 'muted', caps)} ${summary.targetCount} matched (${ruleRes.profileLabel}${skippedSensitive > 0 ? ` · ${skippedSensitive} sensitive skipped` : ''})`,
      ...(!noSize
        ? [
            `${styleText('Total:        ', 'muted', caps)} ${styleText(fmtSize(summary.totalBytes), 'white', caps, { bold: true })}`,
            `${styleText('node_modules: ', 'muted', caps)} ${fmtSize(summary.nodeModulesBytes)} · caches ${fmtSize(summary.buildCacheBytes)} · outputs ${fmtSize(summary.buildOutputBytes)}`,
          ]
        : []),
      ...(!hideErrors && errors.length > 0
        ? [`${formatStatusBadge('warn', `${errors.length} unreadable path(s) skipped`, caps)}`]
        : []),
    ];

    stdout.write(
      `${renderCard({
        title: targets.length > 0 ? 'Reclaimable Footprint' : 'No Reclaimable Artifacts Found',
        rightText: formatDuration(elapsedMs),
        tone: targets.length > 0 ? 'warn' : 'success',
        prefixFirst: '  ',
        prefixRest: '  ',
        rows: cardRows,
        footer: `Read-only · Run "${cliName} clean" to select & prune safely`,
        caps,
      })}\n\n`,
    );
  } else {
    stdout.write(
      `PkgSteward Disk (read-only): ${targetRes.dir} — ${summary.targetCount} target(s)${noSize ? '' : `, Total ${fmtSize(summary.totalBytes)}`}\n`,
    );
    if (shown.length > 0) {
      stdout.write(
        `${renderTable({
          columns: [
            { key: 'kind', label: 'Kind', minWidth: 11, maxWidth: 13 },
            ...(noAge ? [] : [{ key: 'age', label: 'Age', align: 'right', minWidth: 4, maxWidth: 7 }]),
            { key: 'size', label: 'Size', align: 'right', minWidth: 9, maxWidth: 11 },
            { key: 'rel', label: 'Path', flex: true, minWidth: 12 },
          ],
          rows: shown.map((t) => ({
            kind: t.isSensitive ? `[!] ${t.kind}` : t.kind,
            ...(noAge ? {} : { age: formatAge(t.ageDays) }),
            size: fmtSize(t.bytes),
            rel: t.relativePath,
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
