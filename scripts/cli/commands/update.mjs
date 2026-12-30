import {
  formatCommandHint,
  formatStatusBadge,
  hyperlink,
  renderCard,
  styleText,
} from '../console-ui.mjs';
import {
  resolveSetupDefaultDataDir,
  validateCustomDataDirForSetup,
} from '../setup-wizard.mjs';
import { PKGSTEWARD_DEFAULTS } from '../../runtime/defaults-loader.mjs';
import { checkForUpdates } from '../../runtime/update-check.mjs';
import { applyPlainFlag, emitBanner, parseCommonFlags } from './shared.mjs';

/**
 * Checks for PkgSteward updates immediately on npm / GitHub Releases without starting services.
 */
export async function runUpdateCommand({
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
    knownFlags: ['--check', '--force'],
    valueFlags: ['--data-dir'],
    maxPositionals: 0,
  });
  if (!parsed.ok) {
    stderr.write(`[${cliName}] ${parsed.message}\n`);
    return parsed.exitCode;
  }
  if (parsed.flags.help) {
    stdout.write(
      `Usage: ${cliName} update [options]\n\n` +
        'Check npm registry and GitHub Releases for a newer PkgSteward release.\n\n' +
        'Options:\n' +
        '  --check             Check without modifying files (default)\n' +
        '  --data-dir <dir>    Target PKGSTEWARD_DATA_DIR for cache lookup/write\n' +
        '  --plain             Force plain text output without ANSI styling\n' +
        '  --json              Output machine-readable JSON\n' +
        '  -h, --help          Show this help message\n',
    );
    return 0;
  }

  caps = applyPlainFlag(caps, parsed.flags.plain);

  const explicitDataDir = parsed.flags['--data-dir'];
  if (explicitDataDir) {
    const valid = validateCustomDataDirForSetup(explicitDataDir, { env, pkgRoot: layout.pkgRoot });
    if (!valid.ok) {
      stderr.write(`[${cliName}] ${valid.message}\n`);
      return 2;
    }
  }

  let resolvedData;
  try {
    resolvedData = resolveSetupDefaultDataDir({
      explicitDataDir,
      env,
      pkgRoot: layout.pkgRoot,
    });
  } catch (err) {
    stderr.write(`[${cliName}] ${err instanceof Error ? err.message : String(err)}\n`);
    return 2;
  }

  const updater = deps.checkForUpdates ?? checkForUpdates;
  const result = await updater({
    pkgRoot: layout.pkgRoot,
    dataDir: resolvedData.dataDir,
    env,
    forceRefresh: true,
    ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
  });

  const pkgName = PKGSTEWARD_DEFAULTS.runtime.packageName;
  const globalUpgradeCommand = result.updateAvailable && result.latestVersion
    ? result.channel === 'latest'
      ? `npm install -g ${pkgName}@latest`
      : result.channel === 'beta'
        ? `npm install -g ${pkgName}@beta`
        : `npm install -g ${pkgName}@${result.latestVersion}`
    : null;

  const payload = {
    ok: result.status !== 'error',
    ...result,
    globalUpgradeCommand,
  };

  if (parsed.flags.json) {
    stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
    return result.status === 'error' ? 1 : 0;
  }

  if (caps.mode === 'branded') {
    emitBanner('UPDATE', 'Release Version Check', version, `Package: ${pkgName}`, caps, stdout);
    const tone = result.status === 'error' ? 'error' : result.updateAvailable ? 'warn' : 'success';
    const title = result.status === 'error'
      ? 'Update Check Failed'
      : result.status === 'disabled'
        ? 'Update Check Disabled'
        : result.updateAvailable
          ? 'Update Available'
          : 'Up to Date';

    const rows = [
      `${styleText('Current:  ', 'muted', caps)} v${result.currentVersion}`,
      `${styleText('Latest:   ', 'muted', caps)} ${result.latestVersion ? `v${result.latestVersion} (${result.channel ?? 'release'} via ${result.source})` : 'unavailable'}`,
    ];
    if (result.releaseUrl) {
      rows.push(`${styleText('Release:  ', 'muted', caps)} ${hyperlink(result.releaseUrl, result.releaseUrl, caps)}`);
    }
    if (globalUpgradeCommand) {
      rows.push(formatCommandHint(globalUpgradeCommand, 'Upgrade global installation', 30, caps));
    }
    if (result.upgradeCommand) {
      rows.push(formatCommandHint(result.upgradeCommand, 'Run latest directly with npx', 30, caps));
    }
    if (result.error) {
      rows.push(`${formatStatusBadge('fail', result.error, caps)}`);
    } else if (result.disabledByEnv) {
      rows.push(`${formatStatusBadge('warn', 'Disabled by PKGSTEWARD_NO_UPDATE_CHECK / CI', caps)}`);
    }

    stdout.write(
      `${renderCard({
        title,
        rightText: result.channel ?? '',
        tone,
        prefixFirst: '  ',
        prefixRest: '  ',
        rows,
        caps,
      })}\n\n`,
    );
  } else {
    stdout.write(`Current version: v${result.currentVersion}\n`);
    if (result.latestVersion) {
      stdout.write(`Latest version:  v${result.latestVersion} (${result.channel} via ${result.source})\n`);
    }
    if (result.disabledByEnv) stdout.write('Disabled by PKGSTEWARD_NO_UPDATE_CHECK / CI\n');
    if (globalUpgradeCommand) stdout.write(`Global upgrade:  ${globalUpgradeCommand}\n`);
    if (result.upgradeCommand) stdout.write(`NPX command:     ${result.upgradeCommand}\n`);
    if (result.error) stdout.write(`Error:           ${result.error}\n`);
  }

  return result.status === 'error' ? 1 : 0;
}
