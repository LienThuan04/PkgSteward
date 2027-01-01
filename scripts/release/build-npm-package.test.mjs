import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { PKGSTEWARD_DEFAULTS } from '../runtime/defaults-loader.mjs';
import {
  DEFAULT_GITHUB_PACK_OUT_REL,
  PERMISSIVE_OSI_LICENSES,
  RUNTIME_SCRIPTS,
  SUPPORTED_PUBLISH_REGISTRIES,
  TARGET_ENGINES,
  TARGET_OS,
  assembleNpmPackage,
  buildBundledThirdPartyNotices,
  buildPublishedPackageManifest,
  extractTarball,
  mergeRuntimeDependencies,
  normalizePublishRegistry,
  packAndVerifyTarball,
  resolvePublishedPackageTarget,
  resolveRepoGithubUrls,
  rewriteReadmeForNpm,
  sanitizeNextServerFilesManifest,
  scanDirectoryForLeaks,
} from './build-npm-package.mjs';

const scriptsDir = dirname(fileURLToPath(import.meta.url));
const realRepoRoot = join(scriptsDir, '..', '..');

function makeTempDir(t, prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

test('mergeRuntimeDependencies merges API + Web dependencies, strips build-only UI deps, and rejects conflicts or forbidden packages', () => {
  const merged = mergeRuntimeDependencies(
    { dependencies: { semver: '^7.8.6', execa: '^10.2.1' } },
    {
      dependencies: {
        react: '19.3.1',
        next: '16.5.1',
        'next-intl': '^4.17.4',
        'lucide-react': '^1.94.0',
        'radix-ui': '^1.9.1',
        sonner: '^2.0.8',
      },
    },
  );
  assert.deepEqual(merged, {
    execa: '^10.2.1',
    next: '16.5.1',
    react: '19.3.1',
    semver: '^7.8.6',
  });

  assert.throws(
    () =>
      mergeRuntimeDependencies(
        { dependencies: { semver: '^7.8.6' } },
        { dependencies: { semver: '^6.3.2' } },
      ),
    /Conflicting runtime dependency/,
  );

  for (const forbidden of [
    'node-pty',
    '@nestjs/swagger',
    'swagger-ui-dist',
    '@scarf/scarf',
    '@parcel/watcher',
    '@swc/core',
    '@yarnpkg/lockfile',
    'next-intl',
  ]) {
    assert.throws(
      () =>
        mergeRuntimeDependencies(
          { dependencies: { [forbidden]: '^1.0.0' } },
          { dependencies: {} },
        ),
      new RegExp(forbidden.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
    );
  }
});

test('buildPublishedPackageManifest configures single pkgsteward npm package with cross-OS beta policy', () => {
  const manifest = buildPublishedPackageManifest({
    rootManifest: { name: 'pkgsteward', version: '0.6.0-beta.1', private: true, license: 'MIT' },
    apiManifest: {
      author: { name: 'Test Author', url: 'https://example.com' },
      dependencies: { execa: '^10.2.1' },
    },
    webManifest: { dependencies: { next: '16.5.1', react: '19.3.1' } },
    hasWebPublic: false,
  });

  assert.equal(manifest.name, 'pkgsteward');
  assert.equal(manifest.version, '0.6.0-beta.1');
  assert.equal('private' in manifest, false);
  assert.equal('publishConfig' in manifest, false);
  assert.deepEqual(manifest.bin, {
    pkgsteward: 'bin/pkgsteward.mjs',
    pstw: 'bin/pstw.mjs',
  });
  assert.equal(manifest.keywords.includes('pstw'), true);
  assert.deepEqual(TARGET_OS, ['win32', 'darwin', 'linux']);
  assert.deepEqual(manifest.os, ['win32', 'darwin', 'linux']);
  assert.deepEqual(manifest.engines, TARGET_ENGINES);
  assert.equal(manifest.homepage, PKGSTEWARD_DEFAULTS.endpoints.homepageUrl);
  assert.equal(manifest.homepage, 'https://pkgsteward.js.org/');
  assert.equal(manifest.files.includes('web/public/'), false);
  assert.ok(manifest.files.includes('api/dist/'));
  assert.ok(manifest.files.includes('web/.next/'));
  assert.ok(manifest.files.includes('plugins/'));
});

test('buildPublishedPackageManifest derives scoped mirror manifest for GitHub Packages and rejects invalid registries', () => {
  assert.deepEqual(SUPPORTED_PUBLISH_REGISTRIES, ['npm', 'github']);
  assert.equal(normalizePublishRegistry('GitHub'), 'github');
  assert.throws(() => normalizePublishRegistry('unknown'), /Unsupported publish registry/);

  assert.equal(DEFAULT_GITHUB_PACK_OUT_REL.replaceAll('\\', '/'), 'dist/github-package');

  const manifest = buildPublishedPackageManifest({
    rootManifest: {
      name: 'pkgsteward',
      version: '0.6.0-beta.1',
      private: true,
      license: 'MIT',
      repository: { type: 'git', url: 'git+https://github.com/AcmeOwner/PkgSteward.git' },
    },
    apiManifest: { dependencies: { execa: '^10.2.1' } },
    webManifest: { dependencies: { next: '16.5.1', react: '19.3.1' } },
    hasWebPublic: true,
    registry: 'github',
  });

  assert.equal(manifest.name, '@acmeowner/pkgsteward');
  assert.deepEqual(manifest.bin, {
    pkgsteward: 'bin/pkgsteward.mjs',
    pstw: 'bin/pstw.mjs',
  });
  assert.equal(manifest.keywords.includes('pstw'), true);
  assert.deepEqual(manifest.publishConfig, { registry: 'https://npm.pkg.github.com' });
  assert.deepEqual(manifest.repository, {
    type: 'git',
    url: 'git+https://github.com/AcmeOwner/PkgSteward.git',
  });
  assert.deepEqual(manifest.os, TARGET_OS);
  assert.deepEqual(manifest.engines, TARGET_ENGINES);
  assert.equal(manifest.homepage, PKGSTEWARD_DEFAULTS.endpoints.homepageUrl);
  assert.equal(manifest.files.includes('web/public/'), true);

  assert.throws(
    () =>
      buildPublishedPackageManifest({
        rootManifest: { name: 'pkgsteward', version: '0.6.0-beta.1' },
        apiManifest: { dependencies: {} },
        webManifest: { dependencies: {} },
        registry: 'invalid',
      }),
    /Unsupported publish registry/,
  );

  assert.throws(
    () =>
      resolvePublishedPackageTarget({
        registry: 'github',
        repoUrls: { repoOwner: '../bad', githubPackagesRegistryOrigin: 'https://npm.pkg.github.com' },
      }),
    /Invalid repository owner/,
  );
});

test('resolveRepoGithubUrls and buildPublishedPackageManifest follow endpoints.homepageUrl SSOT dynamically and reject unsafe URLs', (t) => {
  const customRoot = makeTempDir(t, 'pkgsteward-custom-homepage-');
  const defaultsDir = join(customRoot, 'apps', 'api', 'src', 'config');
  mkdirSync(defaultsDir, { recursive: true });
  const customDefaults = JSON.parse(
    readFileSync(join(realRepoRoot, 'apps', 'api', 'src', 'config', 'pkgsteward.defaults.json'), 'utf8'),
  );
  customDefaults.endpoints.homepageUrl = 'https://docs.pkgsteward.example/welcome';
  writeFileSync(join(defaultsDir, 'pkgsteward.defaults.json'), JSON.stringify(customDefaults, null, 2), 'utf8');

  const resolvedUrls = resolveRepoGithubUrls(customRoot);
  assert.equal(resolvedUrls.homepageUrl, 'https://docs.pkgsteward.example/welcome');

  const builtManifest = buildPublishedPackageManifest({
    rootManifest: { name: 'pkgsteward', version: '0.6.0-beta.4', private: true, license: 'MIT' },
    apiManifest: { dependencies: { execa: '^10.2.1' } },
    webManifest: { dependencies: { next: '16.5.3' } },
    repoUrls: resolvedUrls,
  });
  assert.equal(builtManifest.homepage, 'https://docs.pkgsteward.example/welcome');

  for (const unsafeUrl of [
    'http://pkgsteward.js.org/',
    'https://user:secret@pkgsteward.js.org/',
    'https://pkgsteward.js.org/?ref=1',
    'https://pkgsteward.js.org/?',
    'https://pkgsteward.js.org/#section',
    'https://pkgsteward.js.org/#',
    'not-a-url',
  ]) {
    assert.throws(
      () =>
        buildPublishedPackageManifest({
          rootManifest: { name: 'pkgsteward', version: '0.6.0-beta.4' },
          apiManifest: { dependencies: {} },
          webManifest: { dependencies: {} },
          repoUrls: { ...resolvedUrls, homepageUrl: unsafeUrl },
        }),
      /endpoints\.homepageUrl/,
    );
  }
});

test('sanitizeNextServerFilesManifest normalizes appDir, outputFileTracingRoot, repoRoot, and turbopack.root', () => {
  const scrubbed = sanitizeNextServerFilesManifest({
    version: 1,
    appDir: 'C:\\Work\\Repo\\apps\\web',
    relativeAppDir: 'apps\\web',
    config: {
      outputFileTracingRoot: 'C:\\Work\\Repo',
      repoRoot: 'C:\\Work\\Repo',
      turbopack: { resolveAlias: { 'next-intl/config': './i18n/request.ts' }, root: 'C:\\Work\\Repo' },
    },
    files: ['.next\\BUILD_ID', '.next\\routes-manifest.json'],
  });

  assert.equal(scrubbed.appDir, '.');
  assert.equal(scrubbed.relativeAppDir, '.');
  assert.equal(scrubbed.config.outputFileTracingRoot, '.');
  assert.equal(scrubbed.config.repoRoot, '.');
  assert.equal(scrubbed.config.turbopack.root, '.');
  assert.deepEqual(scrubbed.files, ['.next/BUILD_ID', '.next/routes-manifest.json']);
});

test('rewriteReadmeForNpm converts relative links to GitHub URLs while preserving anchors and HTTPS URLs', () => {
  const md = [
    '[License](LICENSE)',
    '[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)',
    '[Guide](CONTRIBUTING.md#dev)',
    '<picture><source media="(prefers-color-scheme: dark)" srcset=".github/assets/logo-wordmark-dark.svg"><source media="(prefers-color-scheme: light)" srcset=".github/assets/logo-wordmark.svg 1x, .github/assets/logo-wordmark.png 2x"><img src=".github/assets/logo-wordmark.svg" alt="logo"></picture>',
    '[Site](https://example.com)',
    '[Section](#quick-start)',
  ].join('\n');

  const out = rewriteReadmeForNpm(md, {
    webBase: 'https://github.com/Acme/App/blob/main',
    rawBase: 'https://raw.githubusercontent.com/Acme/App/main',
  });
  assert.match(out, /\[License\]\(https:\/\/github\.com\/Acme\/App\/blob\/main\/LICENSE\)/);
  assert.match(
    out,
    /\[!\[License: MIT\]\(https:\/\/img\.shields\.io\/badge\/License-MIT-blue\.svg\)\]\(https:\/\/github\.com\/Acme\/App\/blob\/main\/LICENSE\)/,
  );
  assert.match(out, /\(https:\/\/github\.com\/Acme\/App\/blob\/main\/CONTRIBUTING\.md#dev\)/);
  assert.match(
    out,
    /srcset="https:\/\/raw\.githubusercontent\.com\/Acme\/App\/main\/\.github\/assets\/logo-wordmark-dark\.svg"/,
  );
  assert.match(
    out,
    /srcset="https:\/\/raw\.githubusercontent\.com\/Acme\/App\/main\/\.github\/assets\/logo-wordmark\.svg 1x, https:\/\/raw\.githubusercontent\.com\/Acme\/App\/main\/\.github\/assets\/logo-wordmark\.png 2x"/,
  );
  assert.match(out, /src="https:\/\/raw\.githubusercontent\.com\/Acme\/App\/main\/\.github\/assets\/logo-wordmark\.svg"/);
  assert.match(out, /\(https:\/\/example\.com\)/);
  assert.match(out, /\(#quick-start\)/);
});

test('scanDirectoryForLeaks catches leaked machine paths, env files, tokens, internal docs, and runtime handles', (t) => {
  const cleanDir = makeTempDir(t, 'pkgsteward-scan-clean-');
  mkdirSync(join(cleanDir, 'api', 'dist'), { recursive: true });
  writeFileSync(join(cleanDir, 'package.json'), JSON.stringify({ name: 'pkgsteward', author: 'Test Owner' }));
  writeFileSync(join(cleanDir, 'README.md'), 'Public user README for pkgsteward CLI.\n');
  writeFileSync(join(cleanDir, 'api', 'dist', 'main.js'), 'console.log("http://127.0.0.1:24681 /home/user/projects");\n');
  assert.deepEqual(
    scanDirectoryForLeaks(cleanDir, {
      repoRoot: 'Z:\\SecretRepo\\PkgSteward',
      homeDir: 'C:\\Users\\FakePerson',
      username: 'FakePerson',
      host: 'DEV-BOX-99',
    }),
    [],
  );

  const dirtyDir = makeTempDir(t, 'pkgsteward-scan-dirty-');
  mkdirSync(join(dirtyDir, 'api', 'dist'), { recursive: true });
  writeFileSync(join(dirtyDir, '.env'), 'SECRET=1\n');
  writeFileSync(join(dirtyDir, 'api', 'dist', 'main.js.map'), '{}');
  writeFileSync(join(dirtyDir, 'api', 'dist', 'leak1.js'), 'const p = "C:\\\\Users\\\\Someone\\\\file";\n');
  writeFileSync(join(dirtyDir, 'api', 'dist', 'leak2.js'), 'const mail = "lienthuan2004@gmail.com";\n');
  writeFileSync(join(dirtyDir, 'api', 'dist', 'leak3.js'), 'const tok = "ghp_12345678901234567890123456";\n');
  writeFileSync(join(dirtyDir, 'api', 'dist', 'leak4.js'), 'const note = "see docs/ai-team for state";\n');
  writeFileSync(join(dirtyDir, 'api', 'dist', 'leak5.js'), 'const author = "lianharman";\n');

  const violations = scanDirectoryForLeaks(dirtyDir, {
    repoRoot: 'Z:\\SecretRepo\\PkgSteward',
    homeDir: 'C:\\Users\\FakePerson',
    username: 'FakePerson',
    host: 'DEV-BOX-99',
  });
  const reasons = violations.map((v) => `${v.path}:${v.reason}`).join('\n');
  assert.match(reasons, /\.env:forbidden packaged path/);
  assert.match(reasons, /main\.js\.map:forbidden packaged path/);
  assert.match(reasons, /leak1\.js:disallowed content \(Windows personal path\)/);
  assert.match(reasons, /leak2\.js:disallowed content \(personal email\)/);
  assert.match(reasons, /leak3\.js:disallowed content \(GitHub PAT token\)/);
  assert.match(reasons, /leak4\.js:disallowed content \(internal workflow marker\)/);
  assert.match(reasons, /leak5\.js:disallowed owner handle in runtime asset/);
});

test('extractTarball uses cwd and drive-letter-free relative paths for GNU tar and bsdtar portability', (t) => {
  const dir = makeTempDir(t, 'pkgsteward-extract-spy-');
  const tgzPath = join(dir, 'pkgsteward-0.5.0-alpha.tgz');
  const extractDir = join(dir, 'extracted');

  const calls = [];
  extractTarball({
    tgzPath,
    extractDir,
    spawn: (command, args, options) => {
      calls.push({ command, args, options });
      return { status: 0, stdout: '', stderr: '' };
    },
  });

  assert.equal(calls.length, 1);
  assert.equal(calls[0].command, 'tar');
  assert.deepEqual(calls[0].args, ['-xzf', 'pkgsteward-0.5.0-alpha.tgz', '-C', 'extracted']);
  for (const arg of calls[0].args) {
    assert.equal(arg.includes(':'), false);
    assert.equal(arg.includes('\\'), false);
  }
  assert.equal(calls[0].options.cwd, dir);
  assert.equal(calls[0].options.shell, false);
  assert.equal(existsSync(extractDir), true);

  assert.throws(
    () =>
      extractTarball({
        tgzPath,
        extractDir,
        spawn: () => ({ error: new Error('ENOENT'), status: null, stdout: '', stderr: '' }),
      }),
    /tar extract failed \(spawn\): ENOENT/,
  );

  assert.throws(
    () =>
      extractTarball({
        tgzPath,
        extractDir,
        spawn: () => ({ status: 2, stdout: '', stderr: 'bad archive' }),
      }),
    /tar extract failed \(2\): bad archive/,
  );
});

test('assembleNpmPackage + packAndVerifyTarball produces a clean unpacked tarball from synthetic monorepo', (t) => {
  const repo = makeTempDir(t, 'pkgsteward-synth-repo-');
  const outDir = join(repo, 'dist', 'npm-package');

  mkdirSync(join(repo, 'bin'), { recursive: true });
  mkdirSync(join(repo, 'scripts'), { recursive: true });
  mkdirSync(join(repo, 'apps', 'api', 'dist'), { recursive: true });
  mkdirSync(join(repo, 'apps', 'web', '.next', 'dev'), { recursive: true });
  mkdirSync(join(repo, 'apps', 'web', '.next', 'cache'), { recursive: true });
  mkdirSync(join(repo, 'apps', 'web', '.next', 'server'), { recursive: true });
  mkdirSync(join(repo, 'apps', 'web', 'messages'), { recursive: true });
  mkdirSync(join(repo, 'apps', 'web', 'i18n'), { recursive: true });
  mkdirSync(join(repo, 'apps', 'plugins', 'cli'), { recursive: true });
  mkdirSync(join(repo, 'apps', 'plugins', '__tests__'), { recursive: true });

  writeFileSync(join(repo, 'package.json'), JSON.stringify({ name: 'pkgsteward', version: '0.6.0-beta.1', private: true, license: 'MIT' }));
  writeFileSync(join(repo, 'apps', 'api', 'package.json'), JSON.stringify({ name: '@pkgsteward/api', dependencies: { semver: '^7.8.6' } }));
  writeFileSync(
    join(repo, 'apps', 'web', 'package.json'),
    JSON.stringify({
      name: '@pkgsteward/web',
      dependencies: {
        next: '16.5.1',
        'lucide-react': '^1.96.0',
        'next-intl': '^4.17.5',
      },
    }),
  );
  writeFileSync(join(repo, 'README.md'), '# PkgSteward\n\nSee [LICENSE](LICENSE).\n');
  writeFileSync(join(repo, 'LICENSE'), 'MIT\n');
  writeFileSync(join(repo, 'CHANGELOG.md'), '# Changelog\n');
  writeFileSync(
    join(repo, 'THIRD_PARTY_NOTICES.md'),
    '# Notices\n| sharp | 0.35.6 | LGPL-3.0-or-later |\n| caniuse-lite | 1.0.30001835 | CC-BY-4.0 |\n',
  );
  writeFileSync(join(repo, 'bin', 'pkgsteward.mjs'), '#!/usr/bin/env node\nconsole.log("ok");\n');
  writeFileSync(join(repo, 'bin', 'pstw.mjs'), '#!/usr/bin/env node\nconsole.log("pstw");\n');
  for (const relPath of RUNTIME_SCRIPTS) {
    const dst = join(repo, 'scripts', relPath);
    mkdirSync(dirname(dst), { recursive: true });
    writeFileSync(dst, `export const ok = true; // ${relPath}\n`);
  }
  mkdirSync(join(repo, 'apps', 'api', 'src', 'config'), { recursive: true });
  mkdirSync(join(repo, 'apps', 'api', 'dist', 'config'), { recursive: true });
  writeFileSync(
    join(repo, 'apps', 'api', 'src', 'config', 'pkgsteward.defaults.json'),
    readFileSync(join(realRepoRoot, 'apps', 'api', 'src', 'config', 'pkgsteward.defaults.json'), 'utf8'),
  );
  writeFileSync(
    join(repo, 'apps', 'api', 'dist', 'config', 'pkgsteward.defaults.json'),
    readFileSync(join(realRepoRoot, 'apps', 'api', 'src', 'config', 'pkgsteward.defaults.json'), 'utf8'),
  );
  writeFileSync(join(repo, 'apps', 'api', 'dist', 'main.js'), 'console.log("api");\n//# sourceMappingURL=main.js.map\n');
  writeFileSync(join(repo, 'apps', 'api', 'dist', 'main.js.map'), '{"sources":["C:\\\\Users\\\\Secret"]}');
  writeFileSync(join(repo, 'apps', 'api', 'dist', 'main.d.ts'), 'export {};');
  writeFileSync(join(repo, 'apps', 'web', '.next', 'BUILD_ID'), 'build-synth-1');
  writeFileSync(join(repo, 'apps', 'web', '.next', 'dev', 'should-skip.js'), 'C:\\\\Users\\\\Secret');
  writeFileSync(join(repo, 'apps', 'web', '.next', 'cache', 'should-skip.bin'), 'C:\\\\Users\\\\Secret');
  writeFileSync(join(repo, 'apps', 'web', '.next', 'server', 'page.js'), 'exports.ok = true;\n');
  writeFileSync(join(repo, 'apps', 'web', '.next', 'trace'), 'trace');
  writeFileSync(
    join(repo, 'apps', 'web', '.next', 'required-server-files.json'),
    JSON.stringify({
      version: 1,
      appDir: join(repo, 'apps', 'web'),
      relativeAppDir: 'apps\\web',
      config: { outputFileTracingRoot: repo, repoRoot: repo, turbopack: { root: repo } },
      files: ['.next\\BUILD_ID'],
    }),
  );
  writeFileSync(join(repo, 'apps', 'web', 'next.config.ts'), 'export default {};\n');
  writeFileSync(join(repo, 'apps', 'web', 'messages', 'en.json'), '{"title":"PkgSteward"}\n');
  writeFileSync(join(repo, 'apps', 'web', 'i18n', 'request.ts'), 'export default {};\n');
  writeFileSync(join(repo, 'apps', 'plugins', 'catalog.json'), '{"schemaVersion":1,"packages":[]}\n');
  writeFileSync(join(repo, 'apps', 'plugins', 'cli', 'index.mjs'), 'console.log("plugins");\n');
  writeFileSync(join(repo, 'apps', 'plugins', '__tests__', 'skip.test.mjs'), '// skip\n');

  const built = assembleNpmPackage({ rootDir: repo, outDir, requireBuild: true });
  assert.equal(built.version, '0.6.0-beta.1');
  assert.equal(existsSync(join(outDir, 'scripts', 'runtime', 'defaults-loader.mjs')), true);
  assert.equal(existsSync(join(outDir, 'scripts', 'cli', 'setup-wizard.mjs')), true);
  assert.equal(existsSync(join(outDir, 'scripts', 'runtime', 'update-check.mjs')), true);
  assert.equal(existsSync(join(outDir, 'bin', 'pstw.mjs')), true);
  for (const relPath of RUNTIME_SCRIPTS) {
    assert.equal(existsSync(join(outDir, 'scripts', relPath)), true);
  }
  assert.equal(existsSync(join(outDir, 'api', 'dist', 'config', 'pkgsteward.defaults.json')), true);
  assert.equal(existsSync(join(outDir, 'web', 'next.config.mjs')), true);
  assert.equal(existsSync(join(outDir, 'web', 'next.config.ts')), false);
  const prodNextConfig = readFileSync(join(outDir, 'web', 'next.config.mjs'), 'utf8');
  assert.doesNotMatch(prodNextConfig, /next-intl/);
  assert.match(prodNextConfig, /frame-ancestors 'none'/);
  assert.match(prodNextConfig, /X-Frame-Options/);
  assert.equal(existsSync(join(outDir, 'api', 'dist', 'main.js.map')), false);
  assert.equal(existsSync(join(outDir, 'api', 'dist', 'main.d.ts')), false);
  assert.equal(existsSync(join(outDir, 'web', '.next', 'dev')), false);
  assert.equal(existsSync(join(outDir, 'web', '.next', 'cache')), false);
  assert.equal(existsSync(join(outDir, 'web', '.next', 'trace')), false);
  assert.equal(existsSync(join(outDir, 'plugins', '__tests__')), false);
  assert.doesNotMatch(readFileSync(join(outDir, 'api', 'dist', 'main.js'), 'utf8'), /sourceMappingURL/);

  const packagedNotice = readFileSync(join(outDir, 'THIRD_PARTY_NOTICES.md'), 'utf8');
  assert.match(packagedNotice, /\blucide-react\b/);
  assert.match(packagedNotice, /\bnext-intl\b/);
  assert.match(packagedNotice, /LienThuan04\/PkgSteward\/blob\/main\/THIRD_PARTY_NOTICES\.md/);
  assert.doesNotMatch(packagedNotice, /LGPL|CC-BY|AGPL|GPL|Copyleft/i);

  const verified = packAndVerifyTarball({
    outDir,
    keepArtifacts: false,
    repoRoot: realRepoRoot,
    homeDir: 'C:\\Users\\FakePerson',
    username: 'FakePerson',
    host: 'DEV-BOX-99',
  });
  assert.equal(verified.ok, true, JSON.stringify(verified.violations));

  const ghOutDir = join(repo, 'dist', 'github-package');
  const builtGithub = assembleNpmPackage({
    rootDir: repo,
    outDir: ghOutDir,
    registry: 'github',
    requireBuild: true,
  });
  assert.equal(builtGithub.registry, 'github');
  assert.equal(builtGithub.manifest.name, '@lienthuan04/pkgsteward');
  assert.deepEqual(builtGithub.manifest.publishConfig, {
    registry: 'https://npm.pkg.github.com',
  });
  const verifiedGithub = packAndVerifyTarball({
    outDir: ghOutDir,
    keepArtifacts: false,
    repoRoot: realRepoRoot,
    homeDir: 'C:\\Users\\FakePerson',
    username: 'FakePerson',
    host: 'DEV-BOX-99',
  });
  assert.equal(verifiedGithub.ok, true, JSON.stringify(verifiedGithub.violations));

  const gitBashGnuTar = 'C:\\Program Files\\Git\\usr\\bin\\tar.exe';
  if (process.platform === 'win32' && existsSync(gitBashGnuTar)) {
    const prevPath = process.env.PATH;
    process.env.PATH = `${dirname(gitBashGnuTar)};${prevPath ?? ''}`;
    try {
      const verifiedGnu = packAndVerifyTarball({
        outDir,
        keepArtifacts: false,
        tarCommand: gitBashGnuTar,
        repoRoot: realRepoRoot,
        homeDir: 'C:\\Users\\FakePerson',
        username: 'FakePerson',
        host: 'DEV-BOX-99',
      });
      assert.equal(verifiedGnu.ok, true, JSON.stringify(verifiedGnu.violations));
    } finally {
      if (prevPath === undefined) {
        delete process.env.PATH;
      } else {
        process.env.PATH = prevPath;
      }
    }
  }
});

test('buildBundledThirdPartyNotices resolves permissive licenses, strips author emails, and rejects copyleft or non-OSI packages', (t) => {
  const repo = makeTempDir(t, 'pkgsteward-bundled-notices-');
  mkdirSync(join(repo, 'apps', 'api', 'src', 'config'), { recursive: true });
  mkdirSync(join(repo, 'apps', 'web', 'node_modules', 'next-intl'), { recursive: true });
  mkdirSync(join(repo, 'apps', 'web', 'node_modules', 'lucide-react'), { recursive: true });
  writeFileSync(
    join(repo, 'apps', 'api', 'src', 'config', 'pkgsteward.defaults.json'),
    readFileSync(join(realRepoRoot, 'apps', 'api', 'src', 'config', 'pkgsteward.defaults.json'), 'utf8'),
  );
  writeFileSync(
    join(repo, 'package.json'),
    JSON.stringify({ name: 'pkgsteward', repository: { type: 'git', url: 'git+https://github.com/Acme/App.git' } }),
  );
  writeFileSync(
    join(repo, 'apps', 'web', 'node_modules', 'next-intl', 'package.json'),
    JSON.stringify({
      name: 'next-intl',
      version: '4.17.5',
      license: 'MIT',
      author: 'Example Author <author@example.invalid>',
      homepage: 'https://next-intl.dev',
    }),
  );
  writeFileSync(
    join(repo, 'apps', 'web', 'node_modules', 'lucide-react', 'package.json'),
    JSON.stringify({
      name: 'lucide-react',
      version: '1.96.0',
      license: 'ISC',
    }),
  );

  assert.equal(PERMISSIVE_OSI_LICENSES.has('MIT'), true);
  assert.equal(PERMISSIVE_OSI_LICENSES.has('LGPL-3.0-or-later'), false);

  const md = buildBundledThirdPartyNotices({
    rootDir: repo,
    webManifest: {
      dependencies: {
        next: '16.5.3',
        'next-intl': '^4.17.5',
        'lucide-react': '^1.96.0',
      },
    },
    repoUrls: resolveRepoGithubUrls(repo),
  });
  assert.match(md, /\| next-intl \| 4\.17\.5 \| MIT \| Example Author \| https:\/\/next-intl\.dev \|/);
  assert.match(md, /\| lucide-react \| 1\.96\.0 \| ISC \| — \| https:\/\/www\.npmjs\.com\/package\/lucide-react \|/);
  assert.doesNotMatch(md, /author@example\.invalid/);
  assert.doesNotMatch(md, /\bnext\b \|/);
  assert.doesNotMatch(md, /LGPL|CC-BY|AGPL|GPL|Copyleft/i);

  for (const badLicense of ['LGPL-3.0-or-later', 'CC-BY-4.0']) {
    writeFileSync(
      join(repo, 'apps', 'web', 'node_modules', 'lucide-react', 'package.json'),
      JSON.stringify({ name: 'lucide-react', version: '1.96.0', license: badLicense }),
    );
    assert.throws(
      () =>
        buildBundledThirdPartyNotices({
          rootDir: repo,
          webManifest: { dependencies: { 'lucide-react': '^1.96.0' } },
          repoUrls: resolveRepoGithubUrls(repo),
        }),
      /non-permissive or unrecognized license/,
    );
  }
});
