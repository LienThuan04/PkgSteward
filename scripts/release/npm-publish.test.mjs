import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { publishNpmPackage } from './npm-publish.mjs';

function makeTempDir(t, prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

function createValidNpmPackageDir(t, overrides = {}) {
  const dir = makeTempDir(t, 'pkgsteward-npmpub-pkg-');
  mkdirSync(dir, { recursive: true });
  const manifest = {
    name: 'pkgsteward',
    version: '0.6.0-beta.5',
    bin: { pkgsteward: 'bin/pkgsteward.mjs', pstw: 'bin/pstw.mjs' },
    ...overrides,
  };
  writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest, null, 2), 'utf8');
  return dir;
}

test('publishNpmPackage publishes unscoped pkgsteward with provenance when OIDC is present and writes summary', (t) => {
  const pkgDir = createValidNpmPackageDir(t);
  const summaryPath = join(makeTempDir(t, 'pkgsteward-npm-summary-'), 'summary.md');
  const calls = [];

  const outcome = publishNpmPackage({
    packageDir: pkgDir,
    distTagOverride: 'auto',
    dryRun: false,
    releaseTag: 'v0.6.0-beta.5',
    provenance: true,
    env: {
      ACTIONS_ID_TOKEN_REQUEST_URL: 'https://oidc.example/token',
      ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'oidc-request-token',
    },
    summaryPath,
    spawn: (_command, args, options) => {
      assert.equal(options.shell, false);
      assert.equal(args.includes('--userconfig'), false);
      calls.push(args);
      if (args.includes('view')) {
        return { status: 1, stdout: '{"error":{"code":"E404"}}', stderr: '' };
      }
      return { status: 0, stdout: '+ pkgsteward@0.6.0-beta.5\n', stderr: '' };
    },
  });

  assert.deepEqual(outcome, {
    status: 'published',
    name: 'pkgsteward',
    version: '0.6.0-beta.5',
    distTag: 'beta',
    registryOrigin: 'https://registry.npmjs.org',
    provenance: true,
  });
  assert.equal(calls.length, 2);
  assert.ok(calls[0].includes('view'));
  assert.ok(calls[1].includes('publish'));
  assert.ok(calls[1].includes('--provenance'));
  assert.ok(calls[1].includes('--access'));
  assert.equal(calls[1][calls[1].indexOf('--access') + 1], 'public');
  assert.equal(calls[1][calls[1].indexOf('--tag') + 1], 'beta');

  const summary = readFileSync(summaryPath, 'utf8');
  assert.match(summary, /`pkgsteward` \| `0\.6\.0-beta\.5` \| `beta`/);
  assert.match(summary, /provenance=enabled/);
});

test('publishNpmPackage skips publish idempotently when version already exists on npm', (t) => {
  const pkgDir = createValidNpmPackageDir(t);
  const calls = [];

  const outcome = publishNpmPackage({
    packageDir: pkgDir,
    provenance: false,
    env: { NODE_AUTH_TOKEN: 'npm_secret_token' },
    spawn: (_command, args) => {
      calls.push(args);
      return { status: 0, stdout: '"0.6.0-beta.5"\n', stderr: '' };
    },
  });

  assert.equal(outcome.status, 'skipped');
  assert.equal(calls.length, 1);
  assert.ok(calls[0].includes('view'));
});

test('publishNpmPackage fails on non-E404 view error without calling publish and redacts NODE_AUTH_TOKEN', (t) => {
  const pkgDir = createValidNpmPackageDir(t);
  const calls = [];

  assert.throws(
    () =>
      publishNpmPackage({
        packageDir: pkgDir,
        provenance: false,
        env: { NODE_AUTH_TOKEN: 'npm_super_secret_987' },
        spawn: (_command, args) => {
          calls.push(args);
          return {
            status: 1,
            stdout: '',
            stderr: 'npm error code E403: token npm_super_secret_987 forbidden',
          };
        },
      }),
    (err) => {
      assert.match(err.message, /Failed to query npm registry/);
      assert.match(err.message, /\[REDACTED\]/);
      assert.equal(err.message.includes('npm_super_secret_987'), false);
      return true;
    },
  );
  assert.equal(calls.length, 1);
});

test('publishNpmPackage isolates NODE_AUTH_TOKEN via temporary .npmrc, redacts OIDC/token failures, and cleans up', (t) => {
  const pkgDir = createValidNpmPackageDir(t);
  let seenNpmrcPath = '';
  let seenNpmrcBody = '';

  const ok = publishNpmPackage({
    packageDir: pkgDir,
    provenance: false,
    env: { NODE_AUTH_TOKEN: 'npm_temp_secret_123' },
    spawn: (_command, args) => {
      const idx = args.indexOf('--userconfig');
      assert.notEqual(idx, -1);
      seenNpmrcPath = args[idx + 1];
      seenNpmrcBody = readFileSync(seenNpmrcPath, 'utf8');
      if (args.includes('view')) return { status: 1, stdout: '{"error":{"code":"E404"}}', stderr: '' };
      return { status: 0, stdout: '+ pkgsteward@0.6.0-beta.5\n', stderr: '' };
    },
  });
  assert.equal(ok.status, 'published');
  assert.equal(seenNpmrcBody, '//registry.npmjs.org/:_authToken=${NODE_AUTH_TOKEN}\n');
  assert.equal(seenNpmrcBody.includes('npm_temp_secret_123'), false);
  assert.equal(existsSync(seenNpmrcPath), false);

  let failedNpmrcPath = '';
  assert.throws(
    () =>
      publishNpmPackage({
        packageDir: pkgDir,
        provenance: true,
        env: {
          NODE_AUTH_TOKEN: 'npm_secret_fail_111',
          ACTIONS_ID_TOKEN_REQUEST_URL: 'https://oidc.example/token',
          ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'oidc_bearer_secret_222',
        },
        spawn: (_command, args) => {
          failedNpmrcPath = args[args.indexOf('--userconfig') + 1];
          if (args.includes('view')) return { status: 1, stdout: '{"error":{"code":"E404"}}', stderr: '' };
          return {
            status: 1,
            stdout: '',
            stderr: 'publish error npm_secret_fail_111 and oidc_bearer_secret_222',
          };
        },
      }),
    (err) => {
      assert.match(err.message, /npm publish failed/);
      assert.match(err.message, /\[REDACTED\]/);
      assert.equal(err.message.includes('npm_secret_fail_111'), false);
      assert.equal(err.message.includes('oidc_bearer_secret_222'), false);
      return true;
    },
  );
  assert.equal(existsSync(failedNpmrcPath), false);
});

test('publishNpmPackage enforces unscoped name, registry match, release tag, OIDC provenance, and dryRun', (t) => {
  const pkgDir = createValidNpmPackageDir(t);

  assert.throws(
    () => publishNpmPackage({ packageDir: pkgDir, provenance: true, env: { NODE_AUTH_TOKEN: 'tok' } }),
    /GitHub Actions OIDC/,
  );

  assert.throws(
    () => publishNpmPackage({ packageDir: pkgDir, provenance: false, env: {} }),
    /Missing authentication/,
  );

  assert.throws(
    () =>
      publishNpmPackage({
        packageDir: pkgDir,
        provenance: false,
        releaseTag: 'v0.6.0-beta.4',
        env: { NODE_AUTH_TOKEN: 'tok' },
      }),
    /does not match package version/,
  );

  const scopedDir = createValidNpmPackageDir(t, { name: '@lienthuan04/pkgsteward' });
  assert.throws(
    () =>
      publishNpmPackage({
        packageDir: scopedDir,
        provenance: false,
        env: { NODE_AUTH_TOKEN: 'tok' },
      }),
    /expected unscoped "pkgsteward"/,
  );

  const wrongRegDir = createValidNpmPackageDir(t, {
    publishConfig: { registry: 'https://npm.pkg.github.com' },
  });
  assert.throws(
    () =>
      publishNpmPackage({
        packageDir: wrongRegDir,
        provenance: false,
        env: { NODE_AUTH_TOKEN: 'tok' },
      }),
    /does not match expected npm registry/,
  );

  const calls = [];
  const dryOutcome = publishNpmPackage({
    packageDir: pkgDir,
    dryRun: true,
    provenance: 'auto',
    env: {},
    spawn: (_command, args) => {
      calls.push(args);
      if (args.includes('view')) return { status: 1, stdout: '{"error":{"code":"E404"}}', stderr: '' };
      return { status: 0, stdout: 'dry-run ok', stderr: '' };
    },
  });
  assert.equal(dryOutcome.status, 'dry-run');
  assert.equal(dryOutcome.provenance, false);
  assert.ok(calls[1].includes('--dry-run'));
  assert.equal(calls[1].includes('--provenance'), false);
});
