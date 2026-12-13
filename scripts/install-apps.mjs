#!/usr/bin/env node
// Runs after `npm install`, `pnpm install` or `yarn install` at the repository root and installs
// apps/api and apps/web with that same package manager, so one command sets up both apps.
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildInstallArgs, resolvePackageManagerContext } from './package-manager.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const apps = ['apps/api', 'apps/web'];

// Every supported package manager sets these for lifecycle scripts:
// npm_config_user_agent = "<name>/<version> ..." and npm_execpath = the CLI file that is running.
const context = resolvePackageManagerContext({
  scriptLabel: 'install-apps',
  commandForManager: (pm) => `${pm} install`,
});
if (!context.ok) {
  console.error(context.message);
  process.exit(1);
}

const { manager, cli, isScript, command } = context;
const args = buildInstallArgs(manager, isScript, cli);

for (const app of apps) {
  console.log(`\n[install-apps] ${manager} install in ${app}`);
  const result = spawnSync(command, args, { cwd: join(root, app), stdio: 'inherit' });
  if (result.status !== 0) {
    const reason = result.error ? `: ${result.error.message}` : ` (exit code ${result.status})`;
    console.error(`[install-apps] ${manager} install failed in ${app}${reason}`);
    process.exit(result.status || 1);
  }
}
