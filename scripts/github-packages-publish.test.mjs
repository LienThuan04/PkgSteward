import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  ALLOWED_DIST_TAGS,
  buildScopedNpmrcContent,
  deriveDistTagFromVersion,
  isPackageVersionNotFoundResult,
  publishGitHubPackage,
  validateReleaseTagMatchesVersion,
} from './github-packages-publish.mjs';

function makeTempDir(t, prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

function createValidPackageDir(t, overrides = {}) {
  const dir = makeTempDir(t, 'pkgsteward-ghpkg-pkg-');
  mkdirSync(dir, { recursive: true });
  const manifest = {
    name: '@lienthuan04/pkgsteward',
    version: '0.6.0-beta.1',
    bin: { pkgsteward: 'bin/pkgsteward.mjs' },
    publishConfig: { registry: 'https://npm.pkg.github.com' },
    ...overrides,
  };
  writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest, null, 2), 'utf8');
  return dir;
}

test('deriveDistTagFromVersion resolves SemVer channels and enforces override allowlist', () => {
  assert.deepEqual(ALLOWED_DIST_TAGS, ['latest', 'beta', 'alpha', 'next', 'rc']);
  assert.equal(deriveDistTagFromVersion('0.6.0'), 'latest');
  assert.equal(deriveDistTagFromVersion('0.6.0-beta.1'), 'beta');
  assert.equal(deriveDistTagFromVersion('0.6.0-alpha.3'), 'alpha');
  assert.equal(deriveDistTagFromVersion('0.6.0-rc.1+build.9'), 'rc');
  assert.equal(deriveDistTagFromVersion('0.6.0-canary.4'), 'next');
  assert.equal(deriveDistTagFromVersion('0.6.0', 'beta'), 'beta');
  assert.equal(deriveDistTagFromVersion('0.6.0-beta.1', 'AUTO'), 'beta');

  assert.throws(() => deriveDistTagFromVersion('0.6.0-beta.1', 'canary'), /Unsupported dist-tag/);
  assert.throws(() => deriveDistTagFromVersion(''), /non-empty string/);
});

test('validateReleaseTagMatchesVersion allows matching or blank tags and rejects mismatches', () => {
  assert.equal(validateReleaseTagMatchesVersion('', '0.6.0-beta.1'), true);
  assert.equal(validateReleaseTagMatchesVersion('v0.6.0-beta.1', '0.6.0-beta.1'), true);
  assert.equal(validateReleaseTagMatchesVersion('0.6.0-beta.1', '0.6.0-beta.1'), true);
  assert.throws(
    () => validateReleaseTagMatchesVersion('v0.6.0-beta.2', '0.6.0-beta.1'),
    /does not match package version/,
  );
});

test('buildScopedNpmrcContent uses env token indirection and validates scope and origin', () => {
  const withAuth = buildScopedNpmrcContent({
    scope: '@lienthuan04',
    registryOrigin: 'https://npm.pkg.github.com',
    includeAuthToken: true,
  });
  assert.equal(
    withAuth,
    '@lienthuan04:registry=https://npm.pkg.github.com/\n//npm.pkg.github.com/:_authToken=${NODE_AUTH_TOKEN}\n',
  );

  const withoutAuth = buildScopedNpmrcContent({
    scope: '@lienthuan04',
    registryOrigin: 'https://npm.pkg.github.com',
    includeAuthToken: false,
  });
  assert.equal(withoutAuth, '@lienthuan04:registry=https://npm.pkg.github.com/\n');

  assert.throws(
    () =>
      buildScopedNpmrcContent({
        scope: 'pkgsteward',
        registryOrigin: 'https://npm.pkg.github.com',
      }),
    /Invalid npm scope/,
  );
  assert.throws(
    () =>
      buildScopedNpmrcContent({
        scope: '@lienthuan04',
        registryOrigin: 'http://npm.pkg.github.com',
      }),
    /clean https:\/\/ origin/,
  );
});

test('isPackageVersionNotFoundResult distinguishes E404 from E401/E403 and network errors', () => {
  assert.equal(
    isPackageVersionNotFoundResult({ status: 1, stdout: '{"error":{"code":"E404"}}', stderr: '' }),
    true,
  );
  assert.equal(
    isPackageVersionNotFoundResult({ status: 1, stdout: '', stderr: 'npm error 404 Not Found' }),
    true,
  );
  assert.equal(
    isPackageVersionNotFoundResult({ status: 1, stdout: '{"error":{"code":"E403"}}', stderr: '' }),
    false,
  );
  assert.equal(
    isPackageVersionNotFoundResult({ status: 1, stdout: '', stderr: 'npm error code E401' }),
    false,
  );
  assert.equal(
    isPackageVersionNotFoundResult({ status: 1, stdout: '', stderr: 'getaddrinfo ENOTFOUND npm.pkg.github.com' }),
    false,
  );
});

test('publishGitHubPackage checks version existence, writes temporary .npmrc safely, publishes, and cleans up', (t) => {
  const pkgDir = createValidPackageDir(t);
  const summaryPath = join(makeTempDir(t, 'pkgsteward-summary-'), 'summary.md');
  const calls = [];
  let seenNpmrcPath = '';
  let seenNpmrcBody = '';

  const outcome = publishGitHubPackage({
    packageDir: pkgDir,
    distTagOverride: 'auto',
    dryRun: false,
    releaseTag: 'v0.6.0-beta.1',
    env: { NODE_AUTH_TOKEN: 'ghs_super_secret_token_value' },
    summaryPath,
    spawn: (_command, args, options) => {
      const userconfigIdx = args.indexOf('--userconfig');
      assert.notEqual(userconfigIdx, -1);
      seenNpmrcPath = args[userconfigIdx + 1];
      seenNpmrcBody = readFileSync(seenNpmrcPath, 'utf8');
      assert.equal(options.shell, false);
      calls.push(args);
      if (args.includes('view')) {
        return { status: 1, stdout: '{"error":{"code":"E404"}}', stderr: '' };
      }
      return { status: 0, stdout: '+ @lienthuan04/pkgsteward@0.6.0-beta.1\n', stderr: '' };
    },
  });

  assert.deepEqual(outcome, {
    status: 'published',
    name: '@lienthuan04/pkgsteward',
    version: '0.6.0-beta.1',
    distTag: 'beta',
    registryOrigin: 'https://npm.pkg.github.com',
  });
  assert.equal(calls.length, 2);
  assert.ok(calls[0].includes('view'));
  assert.ok(calls[1].includes('publish'));
  assert.ok(calls[1].includes('--tag'));
  assert.equal(calls[1][calls[1].indexOf('--tag') + 1], 'beta');
  assert.ok(calls[1].includes('--access'));
  assert.equal(calls[1][calls[1].indexOf('--access') + 1], 'public');
  assert.match(seenNpmrcBody, /_authToken=\$\{NODE_AUTH_TOKEN\}/);
  assert.equal(seenNpmrcBody.includes('ghs_super_secret_token_value'), false);
  assert.equal(existsSync(seenNpmrcPath), false);

  const summary = readFileSync(summaryPath, 'utf8');
  assert.match(summary, /`@lienthuan04\/pkgsteward` \| `0\.6\.0-beta\.1` \| `beta`/);
  assert.match(summary, /\*\*published\*\*/);
});

test('publishGitHubPackage skips publish idempotently when version already exists', (t) => {
  const pkgDir = createValidPackageDir(t);
  const calls = [];

  const outcome = publishGitHubPackage({
    packageDir: pkgDir,
    env: { NODE_AUTH_TOKEN: 'ghs_secret_123' },
    spawn: (_command, args) => {
      calls.push(args);
      return { status: 0, stdout: '"0.6.0-beta.1"\n', stderr: '' };
    },
  });

  assert.equal(outcome.status, 'skipped');
  assert.equal(calls.length, 1);
  assert.ok(calls[0].includes('view'));
});

test('publishGitHubPackage fails on E403 view error without attempting publish', (t) => {
  const pkgDir = createValidPackageDir(t);
  const calls = [];

  assert.throws(
    () =>
      publishGitHubPackage({
        packageDir: pkgDir,
        env: { NODE_AUTH_TOKEN: 'ghs_secret_123' },
        spawn: (_command, args) => {
          calls.push(args);
          return {
            status: 1,
            stdout: '',
            stderr: 'npm error code E403: token ghs_secret_123 rejected',
          };
        },
      }),
    (err) => {
      assert.match(err.message, /Failed to query GitHub Packages registry/);
      assert.match(err.message, /\[REDACTED\]/);
      assert.equal(err.message.includes('ghs_secret_123'), false);
      return true;
    },
  );
  assert.equal(calls.length, 1);
});

test('publishGitHubPackage enforces token unless dryRun, validates manifest registry, and cleans up temp dir on error', (t) => {
  const pkgDir = createValidPackageDir(t);
  assert.throws(
    () => publishGitHubPackage({ packageDir: pkgDir, env: {} }),
    /Missing NODE_AUTH_TOKEN/,
  );

  let seenDryNpmrc = '';
  let dryNpmrcPath = '';
  const dryOutcome = publishGitHubPackage({
    packageDir: pkgDir,
    dryRun: true,
    env: {},
    spawn: (_command, args) => {
      dryNpmrcPath = args[args.indexOf('--userconfig') + 1];
      seenDryNpmrc = readFileSync(dryNpmrcPath, 'utf8');
      assert.ok(args.includes('--dry-run'));
      return { status: 0, stdout: 'dry run ok', stderr: '' };
    },
  });
  assert.equal(dryOutcome.status, 'dry-run');
  assert.equal(seenDryNpmrc.includes('_authToken'), false);
  assert.equal(existsSync(dryNpmrcPath), false);

  const wrongRegistryDir = createValidPackageDir(t, {
    publishConfig: { registry: 'https://registry.npmjs.org' },
  });
  assert.throws(
    () =>
      publishGitHubPackage({
        packageDir: wrongRegistryDir,
        env: { NODE_AUTH_TOKEN: 'tok' },
      }),
    /does not match expected GitHub Packages registry/,
  );

  const unscopedDir = createValidPackageDir(t, { name: 'pkgsteward' });
  assert.throws(
    () =>
      publishGitHubPackage({
        packageDir: unscopedDir,
        env: { NODE_AUTH_TOKEN: 'tok' },
      }),
    /requires a lowercase scoped package name/,
  );

  const badVersionDir = createValidPackageDir(t, { version: '0.6.0|injected\nline' });
  assert.throws(
    () =>
      publishGitHubPackage({
        packageDir: badVersionDir,
        env: { NODE_AUTH_TOKEN: 'tok' },
      }),
    /Invalid SemVer version/,
  );

  let failedNpmrcPath = '';
  assert.throws(
    () =>
      publishGitHubPackage({
        packageDir: pkgDir,
        env: { NODE_AUTH_TOKEN: 'tok_value' },
        spawn: (_command, args) => {
          failedNpmrcPath = args[args.indexOf('--userconfig') + 1];
          if (args.includes('view')) return { status: 1, stdout: '{"error":{"code":"E404"}}', stderr: '' };
          return { status: 1, stdout: '', stderr: 'upload error tok_value' };
        },
      }),
    /GitHub Packages publish failed/,
  );
  assert.equal(existsSync(failedNpmrcPath), false);
});
