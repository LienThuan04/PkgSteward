#!/usr/bin/env node
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_API_BASE_URL, findHarnessDir, resolveRuntimeDataDir } from '../lib/data-dir.mjs';
import {
  doctorPlugins,
  initPluginTemplate,
  installPlugin,
  listPlugins,
  loadHarnessCatalog,
  packPluginDirectory,
  setPluginEnabled,
  setupPlugins,
  uninstallPlugin,
} from '../lib/harness-ops.mjs';

const cliDir = dirname(fileURLToPath(import.meta.url));
const defaultHarnessDir = findHarnessDir(cliDir);

function resolvePluginCliHints() {
  const raw = String(process.env.PKGSTEWARD_CLI_NAME ?? '').trim().toLowerCase();
  if (raw === 'pstw' || raw === 'pkgsteward') {
    return {
      cliPrefix: `${raw} plugin`,
      setupHint: `${raw} setup`,
    };
  }
  return {
    cliPrefix: 'pnpm plugin',
    setupHint: 'pnpm plugins:setup',
  };
}

function isPublicProductionPluginCli(env = process.env) {
  const cliName = String(env.PKGSTEWARD_CLI_NAME ?? '').trim().toLowerCase();
  return (
    (cliName === 'pstw' || cliName === 'pkgsteward') &&
    env.PKGSTEWARD_VERBOSE !== '1' &&
    env.NODE_ENV !== 'development'
  );
}

async function loadConsoleUi() {
  for (const relPath of ['../../../scripts/cli/console-ui.mjs', '../../scripts/cli/console-ui.mjs']) {
    try {
      return await import(relPath);
    } catch {
      // Try next layout candidate.
    }
  }
  return null;
}

function parseCliArgs(argv) {
  const positionals = [];
  const flags = {
    json: false,
    yes: false,
    dryRun: false,
    restoreAll: false,
    ackHighRisk: [],
    dataDir: undefined,
    harnessDir: undefined,
    apiUrl: process.env.PKGSTEWARD_API_URL || undefined,
    template: 'ecosystem',
    id: undefined,
    name: undefined,
    out: undefined,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--json') flags.json = true;
    else if (arg === '--yes' || arg === '-y') flags.yes = true;
    else if (arg === '--dry-run') flags.dryRun = true;
    else if (arg === '--restore-all') flags.restoreAll = true;
    else if (arg === '--data-dir' && argv[i + 1]) flags.dataDir = argv[++i];
    else if (arg === '--harness-dir' && argv[i + 1]) flags.harnessDir = argv[++i];
    else if (arg === '--api-url' && argv[i + 1]) flags.apiUrl = argv[++i];
    else if (arg === '--template' && argv[i + 1]) flags.template = argv[++i];
    else if (arg === '--id' && argv[i + 1]) flags.id = argv[++i];
    else if (arg === '--name' && argv[i + 1]) flags.name = argv[++i];
    else if ((arg === '--out' || arg === '-o') && argv[i + 1]) flags.out = argv[++i];
    else if (arg === '--ack-high-risk' && argv[i + 1]) {
      flags.ackHighRisk.push(
        ...argv[++i]
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      );
    } else if (!arg.startsWith('-')) {
      positionals.push(arg);
    }
  }

  return { command: positionals[0] ?? 'help', rest: positionals.slice(1), flags };
}

function printPlainHelp() {
  const { cliPrefix, setupHint } = resolvePluginCliHints();
  const hideInternal = isPublicProductionPluginCli();
  const usageSetup = hideInternal
    ? `${setupHint} [--restore-all] [--data-dir <dir>]`
    : `${setupHint} [--restore-all] [--data-dir <dir>] [--api-url <url>]`;
  const catalogDesc = hideInternal
    ? 'List built-in catalog plugins'
    : 'List bundled catalog plugins in apps/plugins/catalog.json';
  const installDesc = hideInternal
    ? 'Install from catalog ID, catalog:<id>, local dir, or .tgz/.json/.html'
    : 'Install from catalog ID, catalog:<id>, local dir, .tgz/.json/.html, or API URL/npm:<pkg>';
  const developerOptions = hideInternal
    ? ''
    : `  --harness-dir <dir>         Override apps/plugins harness directory\n  --api-url <url>             Delegate to running loopback PkgSteward API (e.g. ${DEFAULT_API_BASE_URL})\n`;
  console.log(`PkgSteward Plugin Harness CLI

Usage:
  ${usageSetup}
  ${cliPrefix} <command> [args] [options]

Commands:
  setup                       Install/sync default catalog plugins (minimal user setup)
  catalog                     ${catalogDesc}
  list                        List installed plugins & bundled catalog status
  install <target>            ${installDesc}
  enable <pluginId>           Enable an installed plugin in settings.json
  disable <pluginId>          Disable an installed plugin without removing files
  uninstall <pluginId>        Uninstall a plugin cleanly (core features stay unaffected)
  init <dir>                  Scaffold a new plugin (--template ecosystem|wallpaper|theme --id <id> --name <name>)
  pack <dir> [--out <file>]   Validate & pack a plugin directory into a distributable .tgz
  doctor                      Validate catalog, JSON schema, and runtime plugins directory

Options:
  --dry-run                   Preview install risks without modifying files
  --ack-high-risk <codes>     Comma-separated risk codes to acknowledge
  --restore-all               Reinstall default catalog plugins even if previously removed
  --data-dir <dir>            Override PkgSteward runtime data directory
${developerOptions}  --json                      Output machine-readable JSON
`);
}

function printBrandedHeader(ui, caps, subtitle, meta) {
  console.log('');
  console.log(
    ui.renderHeroBanner({
      modeBadge: 'PLUGINS',
      subtitle,
      version: ui.readRootVersion(),
      meta: meta ?? `Node ${process.version} · Plugin Harness CLI`,
      caps,
    }),
  );
  console.log('');
  console.log(ui.renderDivider(caps));
  console.log('');
}

function printBrandedHelp(ui, caps) {
  const { cliPrefix, setupHint } = resolvePluginCliHints();
  const cmdWidth = Math.max(20, cliPrefix.length + 10, setupHint.length + 2);
  printBrandedHeader(ui, caps, 'Plugin Harness CLI', `Node ${process.version} · Zero-Dep Extension Store`);
  console.log(
    ui.renderCard({
      title: 'Plugin Harness CLI',
      tone: 'success',
      prefixFirst: '  ',
      prefixRest: '  ',
      rows: [
        ui.formatCommandHint(setupHint, 'Sync default bundled catalog plugins', cmdWidth, caps),
        ui.formatCommandHint(`${cliPrefix} catalog`, 'List bundled catalog packages', cmdWidth, caps),
        ui.formatCommandHint(`${cliPrefix} list`, 'List installed plugins and status', cmdWidth, caps),
        ui.formatCommandHint(
          `${cliPrefix} install`,
          isPublicProductionPluginCli()
            ? 'Install from catalog ID, local dir, or .tgz'
            : 'Install catalog, dir, .tgz, URL, or npm:<pkg>',
          cmdWidth,
          caps,
        ),
        ui.formatCommandHint(`${cliPrefix} init`, 'Scaffold a new plugin template', cmdWidth, caps),
        ui.formatCommandHint(`${cliPrefix} pack`, 'Pack a plugin directory into a .tgz', cmdWidth, caps),
        ui.formatCommandHint(`${cliPrefix} doctor`, 'Validate catalog, schema & runtime folder', cmdWidth, caps),
      ],
      footer: 'Add --json to any command for pure machine-readable output',
      caps,
    }),
  );
  console.log('');
}

function renderBrandedResult(command, result, ui, caps, flags = {}) {
  const subtitles = {
    setup: 'Workspace Plugin Setup',
    catalog: 'Bundled Extension Catalog',
    list: 'Installed Plugins',
    install: 'Plugin Installation',
    enable: 'Enable Plugin',
    disable: 'Disable Plugin',
    uninstall: 'Uninstall Plugin',
    init: 'Plugin Scaffold',
    pack: 'Package Plugin Archive',
    doctor: 'Harness Diagnostics',
  };
  printBrandedHeader(ui, caps, subtitles[command] ?? 'Plugin Harness CLI');

  if (command === 'setup') {
    const locationLabel = result.pluginsDir ? 'Directory:' : 'API Target:';
    const locationVal = result.pluginsDir ?? flags.apiUrl ?? 'loopback API';
    console.log(
      ui.renderCard({
        title: 'Plugins Setup',
        rightText: `${result.installed.length} installed`,
        tone: 'success',
        prefixFirst: '  ',
        prefixRest: '  ',
        rows: [
          `${ui.styleText(locationLabel, 'muted', caps)} ${locationVal}`,
          `${ui.styleText('Installed:', 'success', caps, { bold: true })} ${result.installed.join(', ') || 'none'}`,
          `${ui.styleText('Upgraded: ', 'api', caps, { bold: true })} ${result.upgraded.join(', ') || 'none'}`,
          `${ui.styleText('Skipped:  ', 'muted', caps)} ${result.skippedRemoved.join(', ') || 'none'}`,
        ],
        footer: 'Use --restore-all to reinstall previously removed default plugins',
        caps,
      }),
    );
    console.log('');
    return;
  }

  if (command === 'catalog') {
    const idWidth = Math.max(12, ...result.packages.map((p) => p.id.length)) + 2;
    console.log(
      ui.renderCard({
        title: 'Bundled Catalog',
        rightText: `${result.packages.length} packages`,
        tone: 'success',
        prefixFirst: '  ',
        prefixRest: '  ',
        rows: result.packages.map((p) => {
          const defLabel = (p.defaultPreinstalled ? 'default' : 'optional').padEnd(9, ' ');
          const defMark = p.defaultPreinstalled ? ui.styleText(defLabel, 'success', caps) : ui.styleText(defLabel, 'muted', caps);
          return `${ui.styleText(p.id.padEnd(idWidth, ' '), 'white', caps, { bold: true })} ${ui.styleText(`v${p.version}`.padEnd(8, ' '), 'api', caps)} ${defMark} · ${p.category}/${p.ecosystems.join(',')}`;
        }),
        footer: `Catalog: ${result.harnessDir}`,
        caps,
      }),
    );
    console.log('');
    return;
  }

  if (command === 'list') {
    const idWidth = Math.max(12, ...result.discovered.map((p) => p.id.length)) + 2;
    const enabledCount = result.discovered.filter((p) => p.enabled).length;
    const dotOn = caps.unicode ? '●' : '*';
    const dotOff = caps.unicode ? '○' : '-';
    const rows = result.discovered.length > 0
      ? result.discovered.map((p) => {
          const badge = p.enabled
            ? ui.styleText(`${dotOn} enabled`, 'success', caps, { bold: true })
            : ui.styleText(`${dotOff} disabled`, 'muted', caps);
          return `${ui.styleText(p.id.padEnd(idWidth, ' '), 'white', caps, { bold: true })} ${ui.styleText(`v${p.version}`.padEnd(8, ' '), 'api', caps)} ${badge}`;
        })
      : [ui.styleText(`No plugins installed yet. Run "${resolvePluginCliHints().setupHint}" to sync defaults.`, 'muted', caps)];
    console.log(
      ui.renderCard({
        title: 'Installed Plugins',
        rightText: `${enabledCount}/${result.discovered.length} active`,
        tone: 'success',
        prefixFirst: '  ',
        prefixRest: '  ',
        rows,
        footer: `Directory: ${result.pluginsDir}`,
        caps,
      }),
    );
    console.log('');
    return;
  }

  if (command === 'doctor') {
    const checkIcon = (status) => {
      if (caps.unicode) return status === 'ok' ? '✔' : status === 'warn' ? '⚠' : '✖';
      return status === 'ok' ? '[OK]' : status === 'warn' ? '[!]' : '[ERR]';
    };
    const toneFor = (status) => (status === 'ok' ? 'success' : status === 'warn' ? 'warn' : 'error');
    const rows = (result.checks ?? []).map((chk) => {
      const tag = ui.styleText(`${checkIcon(chk.status)} ${chk.scope.padEnd(8, ' ')}`, toneFor(chk.status), caps, { bold: true });
      return `${tag} ${chk.message}`;
    });
    const outputCard = ui.renderCard({
      title: 'Plugin Doctor',
      rightText: result.ok ? 'healthy' : 'issues found',
      tone: result.ok ? 'success' : 'error',
      prefixFirst: '  ',
      prefixRest: '  ',
      rows,
      caps,
    });
    if (result.ok) console.log(outputCard);
    else console.error(outputCard);
    console.log('');
    return;
  }

  if (command === 'install') {
    const riskLevel = result.risk?.level ?? 'low';
    const riskTone = riskLevel === 'high' ? 'error' : riskLevel === 'medium' ? 'warn' : 'success';
    const reasons = result.risk?.reasons ?? [];
    const rows = [
      `${ui.styleText('Plugin: ', 'muted', caps)} ${result.pluginId ?? '(unknown)'}${result.version ? ` v${result.version}` : ''}`,
      `${ui.styleText('Mode:   ', 'muted', caps)} ${result.dryRun ? 'dry-run preview (no files modified)' : (result.mode ?? 'installed')}`,
      `${ui.styleText('Risk:   ', 'muted', caps)} ${ui.styleText(riskLevel, riskTone, caps, { bold: true })}`,
    ];
    for (const reason of reasons) {
      rows.push(`${ui.styleText(`  ${reason.code}:`, 'warn', caps, { bold: true })} ${reason.message}`);
    }
    const ackCodes = reasons.map((r) => r.code).filter(Boolean);
    const footer = result.dryRun && ackCodes.length > 0
      ? `Re-run without --dry-run (add --ack-high-risk ${ackCodes.join(',')} if prompted)`
      : (result.pluginsDir ? `Directory: ${result.pluginsDir}` : '');
    console.log(
      ui.renderCard({
        title: result.dryRun ? 'Plugin Install Preview' : 'Plugin Installed',
        rightText: result.dryRun ? 'dry-run' : riskLevel,
        tone: result.dryRun && riskLevel === 'high' ? 'warn' : 'success',
        prefixFirst: '  ',
        prefixRest: '  ',
        rows,
        footer,
        caps,
      }),
    );
    console.log('');
    return;
  }

  const rows = Object.entries(result)
    .filter(([, val]) => val !== undefined)
    .slice(0, 8)
    .map(([key, val]) => {
      const display = typeof val === 'object' ? JSON.stringify(val) : String(val);
      return `${ui.styleText(`${key}:`, 'muted', caps)} ${display}`;
    });
  console.log(
    ui.renderCard({
      title: `Plugin ${command}`,
      tone: 'success',
      prefixFirst: '  ',
      prefixRest: '  ',
      rows,
      caps,
    }),
  );
  console.log('');
}

async function main() {
  const { command, rest, flags } = parseCliArgs(process.argv.slice(2));
  const harnessDir = flags.harnessDir ?? defaultHarnessDir;
  const ui = flags.json ? null : await loadConsoleUi();
  const caps = ui ? ui.detectTerminalCapabilities() : null;
  const useBranded = Boolean(!flags.json && ui && caps?.mode === 'branded');

  if (!harnessDir && command !== 'help' && command !== '--help' && command !== '-h') {
    throw new Error(
      isPublicProductionPluginCli()
        ? 'Could not locate the bundled plugins catalog directory.'
        : 'Could not locate apps/plugins/catalog.json harness directory.',
    );
  }

  if (command === 'help' || command === '--help' || command === '-h') {
    if (useBranded) printBrandedHelp(ui, caps);
    else printPlainHelp();
    return;
  }

  const runtimeData = harnessDir
    ? resolveRuntimeDataDir({ explicitDataDir: flags.dataDir, harnessDir })
    : { dataDir: flags.dataDir ?? process.cwd() };
  let result;

  switch (command) {
    case 'setup':
      result = await setupPlugins({
        harnessDir,
        dataDir: runtimeData.dataDir,
        restoreAll: flags.restoreAll,
        apiUrl: flags.apiUrl,
      });
      break;
    case 'catalog': {
      const cat = loadHarnessCatalog(harnessDir);
      result = {
        harnessDir: cat.harnessDir,
        packages: cat.packages.map((p) => ({
          id: p.id,
          name: p.manifest.name,
          version: p.manifest.version,
          category: p.manifest.category ?? 'utility',
          ecosystems: p.manifest.ecosystems ?? ['multi'],
          defaultPreinstalled: p.defaultPreinstalled,
          capabilities: p.manifest.capabilities,
        })),
      };
      break;
    }
    case 'list':
      result = await listPlugins({
        harnessDir,
        dataDir: runtimeData.dataDir,
        apiUrl: flags.apiUrl,
      });
      break;
    case 'install':
      result = await installPlugin({
        target: rest[0],
        harnessDir,
        dataDir: runtimeData.dataDir,
        ackHighRisk: flags.ackHighRisk,
        dryRun: flags.dryRun,
        apiUrl: flags.apiUrl,
      });
      break;
    case 'enable':
      result = await setPluginEnabled({
        pluginId: rest[0],
        enabled: true,
        harnessDir,
        dataDir: runtimeData.dataDir,
        apiUrl: flags.apiUrl,
      });
      break;
    case 'disable':
      result = await setPluginEnabled({
        pluginId: rest[0],
        enabled: false,
        harnessDir,
        dataDir: runtimeData.dataDir,
        apiUrl: flags.apiUrl,
      });
      break;
    case 'uninstall':
      result = await uninstallPlugin({
        pluginId: rest[0],
        dataDir: runtimeData.dataDir,
        apiUrl: flags.apiUrl,
      });
      break;
    case 'init':
      if (!rest[0]) throw new Error('Target folder path is required for init.');
      result = initPluginTemplate({
        targetDir: rest[0],
        template: flags.template,
        id: flags.id,
        name: flags.name,
      });
      break;
    case 'pack':
      if (!rest[0]) throw new Error('Source plugin folder path is required for pack.');
      result = packPluginDirectory({
        sourceDir: rest[0],
        outFile: flags.out,
      });
      break;
    case 'doctor':
      result = doctorPlugins({
        harnessDir,
        dataDir: runtimeData.dataDir,
      });
      if (!result.ok && !flags.json) {
        if (useBranded) renderBrandedResult('doctor', result, ui, caps, flags);
        else console.error(JSON.stringify(result, null, 2));
        process.exit(1);
      }
      break;
    default:
      throw new Error(`Unknown plugin CLI command "${command}". Run "${resolvePluginCliHints().cliPrefix} help" for usage.`);
  }

  if (flags.json) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  if (useBranded) {
    renderBrandedResult(command, result, ui, caps, flags);
    return;
  }

  if (command === 'setup') {
    console.log(`[plugins:setup] Plugins directory: ${result.pluginsDir}`);
    console.log(
      `[plugins:setup] Installed: ${result.installed.join(', ') || 'none'} | Upgraded: ${result.upgraded.join(', ') || 'none'} | Skipped (user-removed): ${result.skippedRemoved.join(', ') || 'none'}`,
    );
  } else if (command === 'catalog') {
    for (const p of result.packages) {
      console.log(`- ${p.id} v${p.version} [${p.category}/${p.ecosystems.join(',')}]${p.defaultPreinstalled ? ' (default)' : ''}: ${p.name}`);
    }
  } else if (command === 'list') {
    console.log(`Installed in ${result.pluginsDir}: ${result.discovered.length}`);
    for (const p of result.discovered) {
      console.log(`- ${p.id} v${p.version} (${p.enabled ? 'enabled' : 'disabled'})`);
    }
  } else {
    console.log(JSON.stringify(result, null, 2));
  }
}

main().catch(async (error) => {
  const message = error instanceof Error ? error.message : String(error);
  const hasJsonFlag = process.argv.includes('--json');
  if (!hasJsonFlag) {
    const ui = await loadConsoleUi();
    const errCaps = ui?.detectTerminalCapabilities({ stream: process.stderr });
    if (ui && errCaps?.mode === 'branded') {
      console.error(ui.renderErrorLine('plugin-cli', message, errCaps));
    }
  }
  console.error(`[plugin-cli] ${message}`);
  process.exit(1);
});
