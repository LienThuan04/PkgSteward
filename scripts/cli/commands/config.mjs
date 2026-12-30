import { existsSync } from 'node:fs';
import * as path from 'node:path';
import { renderCard, styleText } from '../console-ui.mjs';
import {
  resolveSetupDefaultDataDir,
  validateCustomDataDirForSetup,
} from '../setup-wizard.mjs';
import { PKGSTEWARD_DEFAULTS } from '../../runtime/defaults-loader.mjs';
import { DEFAULT_WEB_PORT, FIXED_LOOPBACK_HOST } from '../../runtime/port-resolver.mjs';
import {
  CONFIG_SUBCOMMANDS,
  applyPlainFlag,
  emitBanner,
  parseCommonFlags,
  readRegularJson,
  suggestClosestToken,
} from './shared.mjs';

/**
 * Displays effective configuration precedence and data paths without starting services.
 */
export function runConfigCommand({
  restArgs = [],
  layout,
  version,
  cliName = PKGSTEWARD_DEFAULTS.runtime.packageName,
  caps,
  env = process.env,
  stdout = process.stdout,
  stderr = process.stderr,
} = {}) {
  const action = restArgs[0] && !restArgs[0].startsWith('-') ? restArgs[0] : 'show';
  const tailArgs = restArgs[0] && !restArgs[0].startsWith('-') ? restArgs.slice(1) : restArgs;

  const parsed = parseCommonFlags(tailArgs, {
    knownFlags: [],
    valueFlags: ['--data-dir'],
    maxPositionals: 0,
  });
  if (!parsed.ok) {
    stderr.write(`[${cliName}] ${parsed.message}\n`);
    return parsed.exitCode;
  }
  if (parsed.flags.help || action === 'help') {
    stdout.write(
      `Usage: ${cliName} config [show|path] [options]\n\n` +
        'Inspect resolved runtime data location, settings.json, and precedence.\n\n' +
        'Subcommands:\n' +
        '  show                Show effective configuration values and sources (default)\n' +
        '  path                Print the resolved runtime data directory path\n\n' +
        'Options:\n' +
        '  --data-dir <dir>    Inspect a custom PKGSTEWARD_DATA_DIR path\n' +
        '  --plain             Force plain text output without ANSI styling\n' +
        '  --json              Output machine-readable JSON\n' +
        '  -h, --help          Show this help message\n',
    );
    return 0;
  }

  caps = applyPlainFlag(caps, parsed.flags.plain);

  if (!CONFIG_SUBCOMMANDS.includes(action)) {
    const suggestion = suggestClosestToken(action, CONFIG_SUBCOMMANDS);
    const hint = suggestion ? ` Did you mean "${suggestion}"?` : '';
    stderr.write(`[${cliName}] Unknown config subcommand ${JSON.stringify(action)}.${hint}\n`);
    return 2;
  }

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
  const settingsPath = path.join(resolvedData.dataDir, PKGSTEWARD_DEFAULTS.paths.settingsFileName);
  let settingsExists = false;
  let settingsObj = {};
  let settingsError = null;
  try {
    if (existsSync(settingsPath)) {
      settingsExists = true;
      const parsedJson = readRegularJson(settingsPath);
      if (parsedJson && typeof parsedJson === 'object' && !Array.isArray(parsedJson)) {
        settingsObj = parsedJson;
      } else {
        settingsError = 'settings.json must be a JSON object';
      }
    }
  } catch (err) {
    settingsError = err instanceof Error ? err.message : String(err);
  }

  if (action === 'path') {
    if (parsed.flags.json) {
      stdout.write(
        `${JSON.stringify(
          {
            ok: !settingsError,
            dataDir: resolvedData.dataDir,
            tier: resolvedData.tier,
            settingsPath,
            settingsExists,
            ...(settingsError ? { settingsError } : {}),
          },
          null,
          2,
        )}\n`,
      );
      return settingsError ? 1 : 0;
    }
    stdout.write(`${resolvedData.dataDir}\n`);
    return settingsError ? 1 : 0;
  }

  const resolveField = (settingsVal, envKey, defVal) => {
    if (settingsVal !== undefined && settingsVal !== null && settingsVal !== '') {
      return { value: settingsVal, source: 'settings.json' };
    }
    const envRaw = envKey ? env[envKey] : undefined;
    if (typeof envRaw === 'string' && envRaw.trim() !== '') {
      return { value: envRaw.trim(), source: `env:${envKey}` };
    }
    return { value: defVal, source: 'default' };
  };

  const rt = settingsObj.runtime && typeof settingsObj.runtime === 'object' ? settingsObj.runtime : {};
  const bh = settingsObj.behavior && typeof settingsObj.behavior === 'object' ? settingsObj.behavior : {};
  const ep = settingsObj.endpoints && typeof settingsObj.endpoints === 'object' ? settingsObj.endpoints : {};

  const isTruthyEnvFlag = (raw) => {
    const norm = String(raw ?? '').trim().toLowerCase();
    return norm === '1' || norm === 'true' || norm === 'yes';
  };
  const updateDisabledByEnv =
    isTruthyEnvFlag(env[PKGSTEWARD_DEFAULTS.updateCheck.envKeys.disabled]) ||
    isTruthyEnvFlag(env.CI);

  const rtEnv = PKGSTEWARD_DEFAULTS.runtime.envKeys;
  const defaultScanRootPaths = PKGSTEWARD_DEFAULTS.runtime.defaultScanRootPaths;
  const defaultMaxScanDepth = PKGSTEWARD_DEFAULTS.runtime.defaultMaxScanDepth;
  const defaultLocale = PKGSTEWARD_DEFAULTS.runtime.defaultLocale;
  const effective = {
    scanRootPaths: resolveField(rt.scanRootPaths, rtEnv.scanRootPaths, defaultScanRootPaths),
    maxScanDepth: resolveField(rt.maxScanDepth, rtEnv.maxScanDepth, defaultMaxScanDepth),
    scanTimeoutMs: resolveField(rt.scanTimeoutMs, rtEnv.scanTimeoutMs, null),
    npmCommandTimeoutMs: resolveField(rt.npmCommandTimeoutMs, rtEnv.npmCommandTimeoutMs, null),
    locale: {
      value: bh.locale === 'en' ? 'en' : defaultLocale,
      source: bh.locale ? 'settings.json' : 'default',
    },
    checkForUpdates: {
      value: updateDisabledByEnv
        ? false
        : typeof bh.checkForUpdates === 'boolean'
          ? bh.checkForUpdates
          : PKGSTEWARD_DEFAULTS.updateCheck.defaultEnabled === true,
      source: updateDisabledByEnv
        ? 'env:disabled'
        : typeof bh.checkForUpdates === 'boolean'
          ? 'settings.json'
          : 'default',
    },
    server: {
      host: FIXED_LOOPBACK_HOST,
      port: DEFAULT_WEB_PORT,
    },
    customEndpointsCount: Object.keys(ep).length,
  };

  const payload = {
    ok: !settingsError,
    version,
    dataDir: resolvedData.dataDir,
    tier: resolvedData.tier,
    settingsPath,
    settingsExists,
    ...(settingsError ? { settingsError } : {}),
    effective,
  };

  if (parsed.flags.json) {
    stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
    return settingsError ? 1 : 0;
  }

  if (caps.mode === 'branded') {
    emitBanner('CONFIG', 'Effective Configuration & Paths', version, `Precedence: settings.json > env > default`, caps, stdout);
    stdout.write(
      `${renderCard({
        title: 'Runtime Configuration',
        rightText: settingsExists ? 'settings.json' : 'defaults',
        tone: settingsError ? 'error' : 'success',
        prefixFirst: '  ',
        prefixRest: '  ',
        rows: [
          `${styleText('Data dir:      ', 'muted', caps)} ${resolvedData.dataDir} (${resolvedData.tier})`,
          `${styleText('settings.json: ', 'muted', caps)} ${settingsError ? `ERROR: ${settingsError}` : settingsExists ? settingsPath : 'not created yet'}`,
          `${styleText('SCAN_ROOTS:    ', 'muted', caps)} ${effective.scanRootPaths.value} [${effective.scanRootPaths.source}]`,
          `${styleText('MAX_DEPTH:     ', 'muted', caps)} ${effective.maxScanDepth.value} [${effective.maxScanDepth.source}]`,
          `${styleText('Locale:        ', 'muted', caps)} ${effective.locale.value} [${effective.locale.source}]`,
          `${styleText('Update check:  ', 'muted', caps)} ${effective.checkForUpdates.value ? 'enabled' : 'disabled'} [${effective.checkForUpdates.source}]`,
          `${styleText('Server lock:   ', 'muted', caps)} ${FIXED_LOOPBACK_HOST} (port ${DEFAULT_WEB_PORT}; via --port or PORT)`,
          `${styleText('Endpoints:     ', 'muted', caps)} ${effective.customEndpointsCount > 0 ? `${effective.customEndpointsCount} custom override(s)` : 'default official origins'}`,
        ],
        footer: `Run "${cliName} setup" to edit · "${cliName} config path"`,
        caps,
      })}\n\n`,
    );
  } else {
    stdout.write(`Data directory (${resolvedData.tier}): ${resolvedData.dataDir}\n`);
    stdout.write(`settings.json: ${settingsError ? `ERROR: ${settingsError}` : settingsExists ? settingsPath : 'not initialized'}\n`);
    stdout.write(`SCAN_ROOT_PATHS: ${effective.scanRootPaths.value} (${effective.scanRootPaths.source})\n`);
    stdout.write(`MAX_SCAN_DEPTH:  ${effective.maxScanDepth.value} (${effective.maxScanDepth.source})\n`);
    stdout.write(`Locale:          ${effective.locale.value} (${effective.locale.source})\n`);
    stdout.write(`Update check:    ${effective.checkForUpdates.value} (${effective.checkForUpdates.source})\n`);
    stdout.write(`Server:          ${FIXED_LOOPBACK_HOST} (port ${DEFAULT_WEB_PORT}; via --port or PORT)\n`);
  }

  return settingsError ? 1 : 0;
}
