#!/usr/bin/env node
// Writes THIRD_PARTY_NOTICES.md at the repository root from `pnpm licenses list --prod --json`
// of each app. Run from anywhere after installing both apps: node scripts/release/third-party-notices.mjs
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, writeSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPkgStewardDefaults } from '../runtime/defaults-loader.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const externalEndpoints = loadPkgStewardDefaults(root).endpoints;
const npmWebHosts = Array.isArray(externalEndpoints.npmWebHosts)
  ? externalEndpoints.npmWebHosts.map((h) => String(h).trim().toLowerCase()).filter(Boolean)
  : [];
const preferredNpmWebHost = npmWebHosts.find((h) => h.startsWith('www.')) ?? npmWebHosts[0];
const npmWebOrigin = `https://${preferredNpmWebHost}`;
const apps = [
  { name: '@pkgsteward/api', dir: 'apps/api' },
  { name: '@pkgsteward/web', dir: 'apps/web' },
];

const PERMISSIVE = new Set(['MIT', 'ISC', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', '0BSD']);

// Notes for licenses outside the permissive set above; the first matching rule wins.
const ATTENTION_NOTES = [
  [/LGPL/, 'Contains LGPL-3.0-or-later code (libvips, loaded dynamically by sharp). A bundled release must ship the LGPL text and keep the library replaceable.'],
  [/CC-BY-4\.0/, 'Data under CC BY 4.0: keep the attribution (author, source and license) in every redistribution.'],
  [/PSF-2\.0/, 'Python Software Foundation License 2.0 (permissive): keep the copyright notice and the license text.'],
  [/BlueOak-1\.0\.0/, 'Blue Oak Model License 1.0.0 (permissive): keep the license text.'],
  [/ OR /, 'Dual license: either may be chosen; PkgSteward uses the package under the first one listed.'],
  [/ AND /, 'Every listed license applies: keep each notice.'],
];

const oneLine = (value) => String(value ?? '').replace(/[\r\n]+/g, ' ').trim();

const describeListingFailure = (result) => {
  try {
    const message = JSON.parse(result.stdout ?? '')?.error?.message;
    if (typeof message === 'string' && message.trim()) return oneLine(message);
  } catch {
    // Older pnpm versions and shell failures may not provide structured output.
  }
  if (typeof result.status === 'number') return `exit code ${result.status}`;
  return oneLine(result.error?.message ?? 'unknown failure');
};

function failListing(dir, reason) {
  // Write before exiting even when stderr is piped.
  writeSync(process.stderr.fd, `[third-party-notices] ${dir}: ${reason}\n`);
  process.exit(1);
}

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

function validateLicenseReport(dir, report) {
  if (!isPlainObject(report)) {
    failListing(dir, 'pnpm license listing returned invalid report: root must be a JSON object.');
  }
  for (const [license, pkgs] of Object.entries(report)) {
    const label = oneLine(license);
    if (!Array.isArray(pkgs)) {
      failListing(dir, `pnpm license listing returned invalid report: license group "${label}" (packages) must be an array.`);
    }
    for (let index = 0; index < pkgs.length; index += 1) {
      const pkg = pkgs[index];
      if (!isPlainObject(pkg)) {
        failListing(dir, `pnpm license listing returned invalid report: entry ${label}[${index}] must be an object.`);
      }
      if (typeof pkg.name !== 'string' || pkg.name.trim() === '') {
        failListing(dir, `pnpm license listing returned invalid report: ${label}[${index}].name must be a non-empty string.`);
      }
      if (
        !Array.isArray(pkg.versions) ||
        pkg.versions.length === 0 ||
        pkg.versions.some((version) => typeof version !== 'string' || version.trim() === '')
      ) {
        failListing(
          dir,
          `pnpm license listing returned invalid report: ${label}[${index}].versions must be an array of non-empty strings.`,
        );
      }
    }
  }
}

const listLicenses = (dir) => {
  const pnpmCmd = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';
  const result = spawnSync(pnpmCmd, ['licenses', 'list', '--prod', '--json'], {
    cwd: join(root, dir),
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
    maxBuffer: 64 * 1024 * 1024,
    // Constant command + fixed args only: needed on Windows so `.cmd`/`.bat` shims execute cleanly.
    shell: process.platform === 'win32',
  });
  if (result.error || result.status !== 0) {
    failListing(dir, `pnpm license listing failed: ${describeListingFailure(result)}`);
  }
  let parsed;
  try {
    parsed = JSON.parse(result.stdout);
  } catch {
    failListing(dir, 'pnpm license listing returned invalid JSON.');
  }
  validateLicenseReport(dir, parsed);
  return parsed;
};

// Escape "\" too, so a value ending in "\" cannot escape the next "|".
const cell = (value) => oneLine(value).replace(/[\\|]/g, '\\$&');
// Keep the author's name only: npm writes "Name <email> (url)", so take the text before the first "<" or "(".
const authorName = (author) => cell(String(author ?? '').split(/[<(]/, 1)[0]) || '—';
const homepage = (pkg) => pkg.homepage || `${npmWebOrigin}/package/${pkg.name}`;
const byName = (a, b) => a.name.localeCompare(b.name, 'en');

const lines = [
  '# Third-party notices',
  '',
  'PkgSteward is Copyright (c) 2026 LianHarman (LienThuan04), licensed under the [MIT License](LICENSE).',
  '',
  'PkgSteward depends on the open-source packages listed below. Each package is the work of its own',
  'authors and is used under its own license; the copyright in each package belongs to its authors,',
  'not to PkgSteward.',
  '',
  'The list covers production dependencies only (`pnpm licenses list --prod`), as installed on Windows.',
  'Platform-specific packages (for example `@img/sharp-win32-x64`) differ on other systems. A release that',
  'bundles these packages must ship their full license texts and any Apache-2.0 `NOTICE` files.',
  '',
  'Generated by `node scripts/release/third-party-notices.mjs`; regenerate it after any dependency change.',
];

const attention = [];
const sections = [];

for (const app of apps) {
  const groups = Object.entries(listLicenses(app.dir))
    .map(([license, pkgs]) => ({ license, pkgs: [...pkgs].sort(byName) }))
    .sort((a, b) => b.pkgs.length - a.pkgs.length || a.license.localeCompare(b.license, 'en'));
  const total = groups.reduce((sum, g) => sum + g.pkgs.length, 0);

  sections.push('', `## ${app.name} (\`${app.dir}\`)`, '', `${total} packages.`);
  for (const { license, pkgs } of groups) {
    sections.push('', `### ${oneLine(license)} (${pkgs.length})`, '', '| Package | Version | Author | Homepage |', '|---|---|---|---|');
    for (const pkg of pkgs) {
      sections.push(`| ${cell(pkg.name)} | ${cell(pkg.versions.join(', '))} | ${authorName(pkg.author)} | ${cell(homepage(pkg))} |`);
    }
    if (!PERMISSIVE.has(license)) {
      const note = ATTENTION_NOTES.find(([pattern]) => pattern.test(license))?.[1] ?? 'Not a common permissive license: review it before a release.';
      for (const pkg of pkgs) {
        attention.push(`| ${cell(pkg.name)} | ${cell(pkg.versions.join(', '))} | ${app.name} | ${cell(license)} | ${note} |`);
      }
    }
  }
}

if (attention.length > 0) {
  lines.push('', '## Needs attention', '', '| Package | Version | App | License | Note |', '|---|---|---|---|---|', ...attention);
}
lines.push(...sections, '');

const noticePath = join(root, 'THIRD_PARTY_NOTICES.md');
const content = lines.join('\n');

if (process.argv.includes('--check', 2)) {
  let current;
  try {
    current = readFileSync(noticePath, 'utf8').replaceAll('\r\n', '\n');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  if (current === content) {
    console.log('THIRD_PARTY_NOTICES.md is up to date.');
  } else {
    const reason = current === undefined ? 'missing' : 'out of date';
    console.error(`THIRD_PARTY_NOTICES.md is ${reason}. Run "node scripts/release/third-party-notices.mjs" on Windows to regenerate it.`);
    process.exitCode = 1;
  }
} else {
  writeFileSync(noticePath, content);
  console.log(`THIRD_PARTY_NOTICES.md written (${attention.length} packages need attention).`);
}
