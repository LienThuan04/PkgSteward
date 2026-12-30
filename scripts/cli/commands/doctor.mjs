import { existsSync, lstatSync } from 'node:fs';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import { formatPlatformName, formatStatusBadge, renderCard } from '../console-ui.mjs';
import { tryLstat } from '../cli-workspace.mjs';
import {
  resolveSetupDefaultDataDir,
  validateCustomDataDirForSetup,
} from '../setup-wizard.mjs';
import { PKGSTEWARD_DEFAULTS } from '../../runtime/defaults-loader.mjs';
import {
  DEFAULT_API_PORT,
  DEFAULT_WEB_PORT,
  FIXED_LOOPBACK_HOST,
  probePortAvailable,
} from '../../runtime/port-resolver.mjs';
import { checkForUpdates, compareSemver, parseSemver } from '../../runtime/update-check.mjs';
import {
  applyPlainFlag,
  detectPackageManagers,
  emitBanner,
  parseCommonFlags,
  readRegularJson,
} from './shared.mjs';

/**
 * Prints comprehensive environment, data-dir, plugin, port, and runtime diagnostics without starting services.
 */
export async function runDoctorCommand({
  restArgs = [],
  layout,
  version,
  cliName = PKGSTEWARD_DEFAULTS.runtime.packageName,
  caps,
  env = process.env,
  stdout = process.stdout,
  stderr = process.stderr,
  deps = {},
} = {}) {
  const parsed = parseCommonFlags(restArgs, {
    knownFlags: ['--check-update'],
    valueFlags: ['--data-dir'],
    maxPositionals: 0,
  });
  if (!parsed.ok) {
    stderr.write(`[${cliName}] ${parsed.message}\n`);
    return parsed.exitCode;
  }
  if (parsed.flags.help) {
    stdout.write(
      `Usage: ${cliName} doctor [options]\n\n` +
        'Check Node.js, package managers, runtime data directory, plugins, ports, and build readiness.\n\n' +
        'Options:\n' +
        '  --check-update      Also check npm registry / GitHub Releases for newer PkgSteward versions\n' +
        '  --data-dir <dir>    Inspect a custom PKGSTEWARD_DATA_DIR location\n' +
        '  --plain             Force plain text output without ANSI styling\n' +
        '  --json              Output machine-readable JSON\n' +
        '  -h, --help          Show this help message\n',
    );
    return 0;
  }

  caps = applyPlainFlag(caps, parsed.flags.plain);

  const explicitDataDir = parsed.flags['--data-dir'];
  if (explicitDataDir) {
    const validCustom = validateCustomDataDirForSetup(explicitDataDir, { env, pkgRoot: layout.pkgRoot });
    if (!validCustom.ok) {
      stderr.write(`[${cliName}] ${validCustom.message}\n`);
      return 2;
    }
  }

  const checks = [];
  const activeNode = deps.nodeVersion ?? process.versions.node;
  const minNode = PKGSTEWARD_DEFAULTS.runtime.supportedNodeMinimum;
  const nodeOk = parseSemver(activeNode) !== null && compareSemver(activeNode, minNode) >= 0;
  checks.push({
    id: 'node',
    scope: 'Node.js',
    status: nodeOk ? 'ok' : 'fail',
    message: nodeOk
      ? `v${activeNode} (meets >= ${minNode})`
      : `v${activeNode} is below required >= ${minNode}`,
  });

  const managers = (deps.detectManagers ?? detectPackageManagers)({ env });
  checks.push({
    id: 'managers',
    scope: 'Toolchain',
    status: managers.length > 0 ? 'ok' : 'warn',
    message: managers.length > 0
      ? managers.map((m) => `${m.name} ${m.version}`).join(' · ')
      : 'No npm, pnpm, or yarn executable found on PATH',
  });

  if (managers.some((m) => m.name === 'pnpm')) {
    const pnpmHome = typeof env.PNPM_HOME === 'string' && env.PNPM_HOME.trim() ? env.PNPM_HOME.trim() : null;
    let pnpmHomeOk = false;
    if (pnpmHome) {
      try {
        const st = lstatSync(pnpmHome);
        pnpmHomeOk = !st.isSymbolicLink() && st.isDirectory();
      } catch {
        pnpmHomeOk = false;
      }
    }
    checks.push({
      id: 'pnpm-home',
      scope: 'PNPM_HOME',
      status: pnpmHomeOk ? 'ok' : 'warn',
      message: pnpmHomeOk
        ? pnpmHome
        : 'Unset or missing (run "pnpm setup" for pnpm globals)',
    });
  }

  let resolvedData;
  try {
    resolvedData = resolveSetupDefaultDataDir({
      explicitDataDir,
      env,
      pkgRoot: layout.pkgRoot,
    });
  } catch (err) {
    resolvedData = { dataDir: explicitDataDir || '(unresolved)', tier: 'error', error: err.message };
  }

  if (resolvedData.error) {
    checks.push({
      id: 'data-dir',
      scope: 'Data dir',
      status: 'fail',
      message: resolvedData.error,
    });
  } else {
    const settingsPath = path.join(resolvedData.dataDir, PKGSTEWARD_DEFAULTS.paths.settingsFileName);
    let dataStatus = 'warn';
    let dataMsg = `Not initialized yet (${resolvedData.dataDir}). Run "${cliName} setup"`;
    try {
      const dirSt = tryLstat(resolvedData.dataDir);
      if (dirSt && (dirSt.isSymbolicLink() || !dirSt.isDirectory())) {
        dataStatus = 'fail';
        dataMsg = `Refusing symlinked or non-directory path: ${resolvedData.dataDir}`;
      } else {
        const settingsSt = tryLstat(settingsPath);
        if (settingsSt && (settingsSt.isSymbolicLink() || !settingsSt.isFile())) {
          dataStatus = 'fail';
          dataMsg = `Refusing symlinked or non-regular settings.json: ${settingsPath}`;
        } else if (settingsSt) {
          readRegularJson(settingsPath);
          dataStatus = 'ok';
          dataMsg = `${resolvedData.dataDir} (${resolvedData.tier})`;
        }
      }
    } catch (err) {
      dataStatus = 'fail';
      dataMsg = `Invalid settings.json: ${err instanceof Error ? err.message : String(err)}`;
    }
    checks.push({
      id: 'data-dir',
      scope: 'Data dir',
      status: dataStatus,
      message: dataMsg,
    });
  }

  try {
    let runDoctorPlugins = deps.doctorPlugins;
    if (!runDoctorPlugins) {
      const opsPath = path.join(layout.pluginsDir, 'lib', 'harness-ops.mjs');
      const opsMod = await import(pathToFileURL(opsPath).href);
      runDoctorPlugins = opsMod.doctorPlugins;
    }
    const plugRes = runDoctorPlugins({
      harnessDir: layout.pluginsDir,
      dataDir: resolvedData.error ? undefined : resolvedData.dataDir,
    });
    const badChecks = (plugRes.checks ?? []).filter((c) => c.status !== 'ok');
    checks.push({
      id: 'plugins',
      scope: 'Plugins',
      status: plugRes.ok ? (badChecks.length > 0 ? 'warn' : 'ok') : 'fail',
      message: badChecks.length === 0
        ? `Catalog, schema, and runtime plugins healthy`
        : badChecks.map((c) => c.message).join('; '),
    });
  } catch (err) {
    checks.push({
      id: 'plugins',
      scope: 'Plugins',
      status: 'warn',
      message: `Plugin check skipped (${err instanceof Error ? err.message : String(err)})`,
    });
  }

  const probe = deps.probePort ?? probePortAvailable;
  const [webProbe, apiProbe] = await Promise.all([
    probe(DEFAULT_WEB_PORT, FIXED_LOOPBACK_HOST),
    probe(DEFAULT_API_PORT, FIXED_LOOPBACK_HOST),
  ]);
  const busyPorts = [];
  if (!webProbe.available) busyPorts.push(DEFAULT_WEB_PORT);
  if (!apiProbe.available) busyPorts.push(DEFAULT_API_PORT);
  const portMessage = webProbe.available && apiProbe.available
    ? `Default port ${DEFAULT_WEB_PORT} free on ${FIXED_LOOPBACK_HOST}`
    : !webProbe.available
      ? `Port ${DEFAULT_WEB_PORT} in use on ${FIXED_LOOPBACK_HOST} (auto-probes next free port)`
      : `Default loopback port range partially in use on ${FIXED_LOOPBACK_HOST} (auto-probes next free port)`;
  checks.push({
    id: 'ports',
    scope: 'Loopback',
    status: busyPorts.length === 0 ? 'ok' : 'warn',
    message: portMessage,
  });

  const hasApi = existsSync(layout.apiMain);
  const hasWeb = existsSync(layout.webBuildId);
  checks.push({
    id: 'runtime',
    scope: 'Runtime',
    status: hasApi && hasWeb ? 'ok' : 'fail',
    message: hasApi && hasWeb
      ? 'Local runtime ready'
      : 'Missing build artifacts (run "pnpm build" in source checkout)',
  });

  let updateInfo = null;
  if (parsed.flags['--check-update']) {
    const updater = deps.checkForUpdates ?? checkForUpdates;
    updateInfo = await updater({
      pkgRoot: layout.pkgRoot,
      dataDir: resolvedData.error ? undefined : resolvedData.dataDir,
      env,
      forceRefresh: true,
    });
    if (updateInfo.status === 'update-available') {
      checks.push({
        id: 'update',
        scope: 'Update',
        status: 'warn',
        message: `v${updateInfo.currentVersion} -> v${updateInfo.latestVersion} available (${updateInfo.upgradeCommand})`,
      });
    } else if (updateInfo.status === 'up-to-date') {
      checks.push({
        id: 'update',
        scope: 'Update',
        status: 'ok',
        message: `Latest version v${updateInfo.currentVersion}`,
      });
    } else {
      checks.push({
        id: 'update',
        scope: 'Update',
        status: 'warn',
        message: updateInfo.disabledByEnv
          ? 'Disabled by environment (PKGSTEWARD_NO_UPDATE_CHECK / CI)'
          : `Check unavailable (${updateInfo.error || 'offline'})`,
      });
    }
  }

  const counts = {
    ok: checks.filter((c) => c.status === 'ok').length,
    warn: checks.filter((c) => c.status === 'warn').length,
    fail: checks.filter((c) => c.status === 'fail').length,
  };
  const healthy = counts.fail === 0;
  const payload = {
    ok: healthy,
    version,
    platform: process.platform,
    dataDir: resolvedData.dataDir,
    managers,
    counts,
    checks,
    ...(updateInfo ? { update: updateInfo } : {}),
  };

  if (parsed.flags.json) {
    stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
    return healthy ? 0 : 1;
  }

  if (caps.mode === 'branded') {
    emitBanner('DOCTOR', 'Workspace Health & Environment Diagnostics', version, `${formatPlatformName(process.platform)} · Node v${activeNode}`, caps, stdout);
    const scopeW = Math.max(10, ...checks.map((c) => c.scope.length)) + 1;
    const rows = checks.map((c) => {
      const badge = formatStatusBadge(c.status, c.scope.padEnd(scopeW, ' '), caps);
      return `${badge} ${c.message}`;
    });
    const summary = `${counts.ok} ok · ${counts.warn} warn${counts.fail ? ` · ${counts.fail} fail` : ''}`;
    stdout.write(
      `${renderCard({
        title: healthy ? 'Environment Healthy' : 'Environment Issues Found',
        rightText: summary,
        tone: healthy ? (counts.warn > 0 ? 'warn' : 'success') : 'error',
        prefixFirst: '  ',
        prefixRest: '  ',
        rows,
        footer: healthy
          ? `Run "${cliName}" to launch UI · Add "--check-update" to check updates`
          : `Resolve failed items above before starting ${cliName}`,
        caps,
      })}\n\n`,
    );
  } else {
    stdout.write(`PkgSteward Doctor v${version} (${formatPlatformName(process.platform)}, Node v${activeNode})\n`);
    for (const c of checks) {
      stdout.write(`  [${c.status.toUpperCase().padEnd(4, ' ')}] ${c.scope}: ${c.message}\n`);
    }
    stdout.write(`Summary: ${counts.ok} ok, ${counts.warn} warn, ${counts.fail} fail\n`);
  }

  return healthy ? 0 : 1;
}
