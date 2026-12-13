#!/usr/bin/env node
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findHarnessDir, resolveRuntimeDataDir } from '../lib/data-dir.mjs';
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

function printHelp() {
  console.log(`PkgSteward Plugin Harness CLI

Usage:
  pnpm plugins:setup [--restore-all] [--data-dir <dir>] [--api-url <url>]
  pnpm plugin <command> [args] [options]

Commands:
  setup                       Install/sync default catalog plugins (minimal user setup)
  catalog                     List bundled catalog plugins in apps/plugins/catalog.json
  list                        List installed plugins & bundled catalog status
  install <target>            Install from catalog ID, catalog:<id>, local dir, .tgz/.json/.html, or API URL/npm:<pkg>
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
  --harness-dir <dir>         Override apps/plugins harness directory
  --api-url <url>             Delegate to running loopback PkgSteward API (e.g. http://127.0.0.1:24681/api/v1)
  --json                      Output machine-readable JSON
`);
}

async function main() {
  const { command, rest, flags } = parseCliArgs(process.argv.slice(2));
  const harnessDir = flags.harnessDir ?? defaultHarnessDir;
  if (!harnessDir && command !== 'help') {
    throw new Error('Could not locate apps/plugins/catalog.json harness directory.');
  }

  if (command === 'help' || command === '--help' || command === '-h') {
    printHelp();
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
        console.error(JSON.stringify(result, null, 2));
        process.exit(1);
      }
      break;
    default:
      throw new Error(`Unknown plugin CLI command "${command}". Run "pnpm plugin help" for usage.`);
  }

  if (flags.json) {
    console.log(JSON.stringify(result, null, 2));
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

main().catch((error) => {
  console.error(`[plugin-cli] ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
