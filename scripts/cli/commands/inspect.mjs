import { existsSync } from 'node:fs';
import * as path from 'node:path';
import {
  formatAge,
  formatBytes,
  formatStatusBadge,
  renderCard,
  renderErrorLine,
  styleText,
} from '../console-ui.mjs';
import { parseSizeUnit, validateSafeInspectDir } from '../cli-workspace.mjs';
import { PKGSTEWARD_DEFAULTS } from '../../runtime/defaults-loader.mjs';
import {
  applyPlainFlag,
  emitBanner,
  inspectProjectDir,
  parseCommonFlags,
} from './shared.mjs';

/**
 * Inspects a single Node.js project directory without starting the web server.
 */
export function runInspectCommand({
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
    knownFlags: ['--no-size', '--no-age', '--no-stats'],
    valueFlags: ['--size-unit'],
    maxPositionals: 1,
  });
  if (!parsed.ok) {
    stderr.write(`[${cliName}] ${parsed.message}\n`);
    return parsed.exitCode;
  }
  if (parsed.flags.help) {
    stdout.write(
      `Usage: ${cliName} inspect [path] [options]\n` +
        `Alias: ${cliName} info [path] [options]\n\n` +
        'Inspect package metadata, lockfile, Node compatibility, workspace activity, and disk footprint.\n\n' +
        'Options:\n' +
        '  --no-size             Skip node_modules and cache byte measurement\n' +
        '  --no-age              Skip last workspace activity time lookup\n' +
        '  --no-stats            Skip both byte measurement and workspace age\n' +
        '  --size-unit <unit>    Display sizes in "auto" (default), "mb", or "gb"\n' +
        '  --plain               Force plain text output without ANSI styling\n' +
        '  --json                Output machine-readable JSON\n' +
        '  -h, --help            Show this help message\n',
    );
    return 0;
  }

  caps = applyPlainFlag(caps, parsed.flags.plain);
  const sizeUnitRes = parseSizeUnit(parsed.flags['--size-unit']);
  if (!sizeUnitRes.ok) {
    stderr.write(`[${cliName}] ${sizeUnitRes.message}\n`);
    return sizeUnitRes.exitCode;
  }
  const includeSize = !parsed.flags['--no-size'] && !parsed.flags['--no-stats'];
  const includeAge = !parsed.flags['--no-age'] && !parsed.flags['--no-stats'];

  const targetRes = validateSafeInspectDir(parsed.positionals[0] || '.', {
    cwd,
    env,
    ...(deps.homeDir ? { homeDir: deps.homeDir } : {}),
  });
  if (!targetRes.ok) {
    stderr.write(`[${cliName}] ${targetRes.message}\n`);
    return targetRes.exitCode;
  }

  const pkgJsonPath = path.join(targetRes.dir, 'package.json');
  if (!existsSync(pkgJsonPath)) {
    const msg = `No package.json found in "${targetRes.dir}". Try "${cliName} scan" to discover projects.`;
    if (caps.mode === 'branded' && !parsed.flags.json) {
      stderr.write(`\n${renderErrorLine('inspect', msg, caps)}\n\n`);
    } else {
      stderr.write(`[${cliName}] ${msg}\n`);
    }
    return 1;
  }

  let report;
  try {
    report = inspectProjectDir(targetRes.dir, {
      includeSize,
      includeAge,
      ...(deps.nowMs !== undefined ? { nowMs: deps.nowMs } : {}),
    });
  } catch (err) {
    stderr.write(`[${cliName}] ${err instanceof Error ? err.message : String(err)}\n`);
    return 1;
  }

  const payload = { ok: true, sizeUnit: sizeUnitRes.value, ...report };
  if (parsed.flags.json) {
    stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
    return 0;
  }

  const fmtSize = (b) => formatBytes(b, { unit: sizeUnitRes.value });
  const ageText = report.ageDays !== null
    ? `${formatAge(report.ageDays)} (${report.lastModifiedIso.slice(0, 10)})`
    : 'unknown';

  if (caps.mode === 'branded') {
    emitBanner('INSPECT', 'Project Metadata & Dependency Snapshot', version, report.path, caps, stdout);
    const verLabel = report.version ? `v${report.version}` : 'unversioned';
    const visLabel = report.private ? 'private' : 'public';
    const lockLabel = report.lockfiles.length > 0 ? report.lockfiles.join(', ') : 'none';
    const compatLine = report.nodeRequirements.checks.length > 0
      ? report.nodeRequirements.checks.map((c) => `${c.source}=${c.spec} (${c.status})`).join(' · ')
      : `no constraint declared (running v${report.nodeRequirements.activeNode})`;

    const rows = [
      `${styleText('Package:     ', 'muted', caps)} ${styleText(report.name, 'white', caps, { bold: true })} ${styleText(`${verLabel} · ${visLabel} · ${report.type}`, 'subtle', caps)}`,
      `${styleText('Manager:     ', 'muted', caps)} ${report.packageManager ?? `${report.inferredManager} (inferred)`}`,
      `${styleText('Lockfile:    ', 'muted', caps)} ${lockLabel}`,
      `${styleText('Workspace:   ', 'muted', caps)} ${report.isMonorepo ? `monorepo (${report.workspacePatterns.join(', ')})` : 'single package'}`,
      ...(includeAge ? [`${styleText('Last active: ', 'muted', caps)} ${ageText}`] : []),
      `${styleText('Node reqs:   ', 'muted', caps)} ${compatLine}`,
      `${styleText('Packages:    ', 'muted', caps)} ${report.dependencies.total} (${report.dependencies.dependencies} prod, ${report.dependencies.devDependencies} dev, ${report.dependencies.peerDependencies} peer)`,
      `${styleText('Scripts:     ', 'muted', caps)} ${report.scripts.length > 0 ? report.scripts.slice(0, 8).join(', ') + (report.scripts.length > 8 ? ` (+${report.scripts.length - 8} more)` : '') : 'none'}`,
    ];

    if (report.disk) {
      rows.push(
        `${styleText('Footprint:   ', 'muted', caps)} ${styleText(fmtSize(report.disk.totalReclaimableBytes), 'warn', caps, { bold: true })} (node_modules ${fmtSize(report.disk.nodeModulesBytes)} · caches ${fmtSize(report.disk.buildCacheBytes)} · outputs ${fmtSize(report.disk.buildOutputBytes)})`,
      );
    }
    for (const w of report.warnings) {
      rows.push(`${formatStatusBadge('warn', w, caps)}`);
    }

    stdout.write(
      `${renderCard({
        title: `${report.name}`,
        rightText: verLabel,
        tone: report.warnings.length > 0 ? 'warn' : 'success',
        prefixFirst: '  ',
        prefixRest: '  ',
        rows,
        footer: `Run "${cliName}" to inspect full dependency tree & advisories in browser`,
        caps,
      })}\n\n`,
    );
  } else {
    stdout.write(`${report.name} (${report.version ?? 'unversioned'}) — ${report.path}\n`);
    stdout.write(`  Manager:   ${report.packageManager ?? `${report.inferredManager} (inferred)`}\n`);
    stdout.write(`  Lockfile:  ${report.lockfiles.join(', ') || 'none'}\n`);
    if (includeAge) stdout.write(`  Active:    ${ageText}\n`);
    stdout.write(`  Packages:  ${report.dependencies.total} (${report.dependencies.dependencies} prod, ${report.dependencies.devDependencies} dev)\n`);
    if (report.disk) {
      stdout.write(`  Footprint: ${fmtSize(report.disk.totalReclaimableBytes)} (node_modules ${fmtSize(report.disk.nodeModulesBytes)})\n`);
    }
    for (const w of report.warnings) stdout.write(`  Warning:   ${w}\n`);
  }

  return 0;
}
