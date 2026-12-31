import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  buildCycloneDxSbom,
  collectResolvedRuntimeDependencies,
  computeFileSha256,
  encodeNpmPurl,
  formatSha256Sums,
  generateReleaseArtifacts,
} from './release-artifacts.mjs';

const scriptsDir = dirname(fileURLToPath(import.meta.url));
const realRepoRoot = join(scriptsDir, '..', '..');

function makeTempDir(t, prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

test('encodeNpmPurl encodes unscoped and scoped npm packages properly', () => {
  assert.equal(encodeNpmPurl('pkgsteward', '0.6.0-beta.5'), 'pkg:npm/pkgsteward@0.6.0-beta.5');
  assert.equal(
    encodeNpmPurl('@nestjs/common', '12.7.6'),
    'pkg:npm/%40nestjs/common@12.7.6',
  );
  assert.throws(() => encodeNpmPurl('', '1.0.0'), /package name/);
  assert.throws(() => encodeNpmPurl('pkgsteward', ''), /version/);
});

test('computeFileSha256 and formatSha256Sums produce deterministic GNU sha256sum output and reject unsafe filenames', (t) => {
  const dir = makeTempDir(t, 'pkgsteward-sha256-');
  const filePath = join(dir, 'sample.txt');
  writeFileSync(filePath, 'pkgsteward-release-test\n', 'utf8');
  const expected = createHash('sha256').update('pkgsteward-release-test\n', 'utf8').digest('hex');

  assert.equal(computeFileSha256(filePath), expected);

  const formatted = formatSha256Sums([
    { filename: 'z-file.tgz', sha256: expected },
    { filename: 'a-file.cdx.json', sha256: expected.toUpperCase() },
  ]);
  assert.equal(
    formatted,
    `${expected}  a-file.cdx.json\n${expected}  z-file.tgz\n`,
  );

  for (const badName of ['../evil.tgz', 'sub/file.tgz', 'sub\\file.tgz', 'with space.tgz', 'line\nbreak.tgz']) {
    assert.throws(
      () => formatSha256Sums([{ filename: badName, sha256: expected }]),
      /Invalid checksum filename/,
    );
  }
  assert.throws(
    () => formatSha256Sums([{ filename: 'ok.tgz', sha256: 'not-a-sha256' }]),
    /Invalid SHA-256 digest/,
  );
});

test('collectResolvedRuntimeDependencies resolves installed package versions and licenses without path leaks', (t) => {
  const rootDir = makeTempDir(t, 'pkgsteward-deps-root-');
  const semverDir = join(rootDir, 'apps', 'api', 'node_modules', 'semver');
  const scopedDir = join(rootDir, 'apps', 'api', 'node_modules', '@nestjs', 'core');
  mkdirSync(semverDir, { recursive: true });
  mkdirSync(scopedDir, { recursive: true });
  writeFileSync(join(semverDir, 'package.json'), JSON.stringify({ name: 'semver', version: '7.8.6', license: 'ISC' }));
  writeFileSync(
    join(scopedDir, 'package.json'),
    JSON.stringify({ name: '@nestjs/core', version: '12.7.6', license: 'MIT' }),
  );

  const resolved = collectResolvedRuntimeDependencies({
    rootDir,
    manifest: {
      dependencies: {
        semver: '^7.8.6',
        '@nestjs/core': '^12.7.6',
        execa: '^10.2.1',
      },
    },
  });

  assert.deepEqual(resolved, [
    { name: '@nestjs/core', version: '12.7.6', license: 'MIT' },
    { name: 'execa', version: '10.2.1', license: null },
    { name: 'semver', version: '7.8.6', license: 'ISC' },
  ]);
  assert.equal(JSON.stringify(resolved).includes(rootDir), false);
});

test('collectResolvedRuntimeDependencies ignores symlinks escaping workspace node_modules', (t) => {
  const workspace = makeTempDir(t, 'pkgsteward-deps-escape-');
  const rootDir = join(workspace, 'repo');
  const outsideDir = join(workspace, 'outside-secret');
  mkdirSync(join(rootDir, 'apps', 'api', 'node_modules'), { recursive: true });
  mkdirSync(outsideDir, { recursive: true });
  writeFileSync(join(outsideDir, 'package.json'), JSON.stringify({ name: 'evil', version: '9.9.9', license: 'WTFPL' }));

  const targetLink = join(rootDir, 'apps', 'api', 'node_modules', 'escaped-pkg');
  symlinkSync(outsideDir, targetLink, process.platform === 'win32' ? 'junction' : 'dir');

  const resolved = collectResolvedRuntimeDependencies({
    rootDir,
    manifest: {
      dependencies: {
        'escaped-pkg': '^1.0.0',
      },
    },
  });
  assert.deepEqual(resolved, [{ name: 'escaped-pkg', version: '1.0.0', license: null }]);
});

test('buildCycloneDxSbom produces deterministic CycloneDX 1.5 metadata, sorted components, and dependency graph', () => {
  const digest = 'a'.repeat(64);
  const sbom = buildCycloneDxSbom({
    manifest: {
      name: 'pkgsteward',
      version: '0.6.0-beta.5',
      license: 'MIT',
      homepage: 'https://pkgsteward.js.org/',
      repository: { type: 'git', url: 'git+https://github.com/LienThuan04/PkgSteward.git' },
      bugs: { url: 'https://github.com/LienThuan04/PkgSteward/issues' },
    },
    tgzFilename: 'pkgsteward-0.6.0-beta.5.tgz',
    tgzSha256: digest,
    resolvedDependencies: [
      { name: 'semver', version: '7.8.6', license: 'ISC' },
      { name: '@nestjs/core', version: '12.7.6', license: 'MIT' },
      { name: 'dual-licensed', version: '1.2.3', license: 'Apache-2.0 OR MIT' },
    ],
  });

  assert.equal(sbom.bomFormat, 'CycloneDX');
  assert.equal(sbom.specVersion, '1.5');
  assert.equal(sbom.version, 1);
  assert.equal('timestamp' in sbom.metadata, false);
  assert.equal(sbom.metadata.component.type, 'application');
  assert.equal(sbom.metadata.component.name, 'pkgsteward');
  assert.equal(sbom.metadata.component.version, '0.6.0-beta.5');
  assert.equal(sbom.metadata.component['bom-ref'], 'pkg:npm/pkgsteward@0.6.0-beta.5');
  assert.deepEqual(sbom.metadata.component.hashes, [{ alg: 'SHA-256', content: digest }]);
  assert.deepEqual(
    sbom.components.map((c) => c.purl),
    [
      'pkg:npm/%40nestjs/core@12.7.6',
      'pkg:npm/dual-licensed@1.2.3',
      'pkg:npm/semver@7.8.6',
    ],
  );
  assert.deepEqual(sbom.components[1].licenses, [{ expression: 'Apache-2.0 OR MIT' }]);
  assert.deepEqual(sbom.dependencies, [
    {
      ref: 'pkg:npm/pkgsteward@0.6.0-beta.5',
      dependsOn: [
        'pkg:npm/%40nestjs/core@12.7.6',
        'pkg:npm/dual-licensed@1.2.3',
        'pkg:npm/semver@7.8.6',
      ],
    },
  ]);
});

test('generateReleaseArtifacts packs tarball, generates CycloneDX 1.5 SBOM + SHA256SUMS.txt, and validates release tags', (t) => {
  const workspace = makeTempDir(t, 'pkgsteward-rel-art-');
  const pkgDir = join(workspace, 'dist', 'npm-package');
  const outDir = join(workspace, 'dist', 'release-assets');
  mkdirSync(join(pkgDir, 'bin'), { recursive: true });
  writeFileSync(
    join(pkgDir, 'package.json'),
    JSON.stringify(
      {
        name: 'pkgsteward',
        version: '0.6.0-beta.5',
        license: 'MIT',
        homepage: 'https://pkgsteward.js.org/',
        repository: { type: 'git', url: 'git+https://github.com/LienThuan04/PkgSteward.git' },
        bugs: { url: 'https://github.com/LienThuan04/PkgSteward/issues' },
        bin: { pkgsteward: 'bin/pkgsteward.mjs', pstw: 'bin/pstw.mjs' },
        dependencies: { semver: '^7.8.6' },
      },
      null,
      2,
    ),
  );
  writeFileSync(join(pkgDir, 'bin', 'pkgsteward.mjs'), '#!/usr/bin/env node\nconsole.log("ok");\n');
  writeFileSync(join(pkgDir, 'bin', 'pstw.mjs'), '#!/usr/bin/env node\nconsole.log("pstw");\n');

  assert.throws(
    () =>
      generateReleaseArtifacts({
        packageDir: pkgDir,
        outDir: pkgDir,
        rootDir: realRepoRoot,
      }),
    /Refusing destructive reset/,
  );
  assert.throws(
    () =>
      generateReleaseArtifacts({
        packageDir: pkgDir,
        outDir: realRepoRoot,
        rootDir: realRepoRoot,
      }),
    /Refusing destructive reset/,
  );

  assert.throws(
    () =>
      generateReleaseArtifacts({
        packageDir: pkgDir,
        outDir,
        rootDir: realRepoRoot,
        releaseTag: 'v0.6.0-beta.4',
      }),
    /does not match package version/,
  );

  const result = generateReleaseArtifacts({
    packageDir: pkgDir,
    outDir,
    rootDir: realRepoRoot,
    releaseTag: 'v0.6.0-beta.5',
  });

  const produced = readdirSync(outDir).sort();
  assert.deepEqual(produced, [
    'SHA256SUMS.txt',
    'pkgsteward-0.6.0-beta.5.cdx.json',
    'pkgsteward-0.6.0-beta.5.tgz',
  ]);
  assert.equal(result.tgzFilename, 'pkgsteward-0.6.0-beta.5.tgz');
  assert.equal(result.sbomFilename, 'pkgsteward-0.6.0-beta.5.cdx.json');
  assert.equal(result.checksumsFilename, 'SHA256SUMS.txt');

  const sbom = JSON.parse(readFileSync(join(outDir, 'pkgsteward-0.6.0-beta.5.cdx.json'), 'utf8'));
  assert.equal(sbom.bomFormat, 'CycloneDX');
  assert.equal(sbom.specVersion, '1.5');
  assert.equal(sbom.components.length, 1);
  assert.equal(sbom.components[0].name, 'semver');
  assert.ok(existsSync(join(outDir, 'pkgsteward-0.6.0-beta.5.tgz')));

  const sums = readFileSync(join(outDir, 'SHA256SUMS.txt'), 'utf8').trim().split('\n');
  assert.equal(sums.length, 2);
  for (const line of sums) {
    const [hash, file] = line.split('  ');
    assert.equal(computeFileSha256(join(outDir, file)), hash);
  }
});

test('release-publish workflow places --clobber before -- on gh release upload and wires release_tag', () => {
  const workflowPath = join(realRepoRoot, '.github', 'workflows', 'release-publish.yml');
  const workflow = readFileSync(workflowPath, 'utf8');
  const uploadLines = workflow
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.startsWith('gh release upload '));

  assert.equal(uploadLines.length, 1);
  assert.match(uploadLines[0], /^gh release upload --clobber -- "\$RELEASE_TAG"\s/);
  assert.doesNotMatch(uploadLines[0], /--\s.*--clobber/);
  assert.match(workflow, /^\s+release_tag:\r?$/m);
  assert.match(workflow, /github\.event\.release\.tag_name \|\| inputs\.release_tag/);
});
