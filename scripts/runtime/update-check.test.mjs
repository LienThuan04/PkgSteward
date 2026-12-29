import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  checkForUpdates,
  compareSemver,
  formatStartupUpdateNotice,
  parseGitHubRepoSlug,
  parseSemver,
  resolveUpdateCheckConfig,
  selectLatestUpdateCandidate,
} from './update-check.mjs';

const scriptsDir = dirname(fileURLToPath(import.meta.url));
const realRepoRoot = join(scriptsDir, '..', '..');

function makeTempDir(t, prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

function makeFakePkgRoot(t, version = '0.5.0-alpha') {
  const root = makeTempDir(t, 'pkgsteward-upd-root-');
  mkdirSync(join(root, 'apps', 'api', 'src', 'config'), { recursive: true });
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({
      name: 'pkgsteward',
      version,
      repository: { type: 'git', url: 'git+https://github.com/ExampleOrg/ExampleRepo.git' },
    }),
  );
  writeFileSync(
    join(root, 'apps', 'api', 'src', 'config', 'pkgsteward.defaults.json'),
    readFileSync(join(realRepoRoot, 'apps', 'api', 'src', 'config', 'pkgsteward.defaults.json'), 'utf8'),
  );
  return root;
}

test('parseGitHubRepoSlug, parseSemver, and compareSemver handle prerelease precedence cleanly', () => {
  assert.equal(parseGitHubRepoSlug('git+https://github.com/Owner/Repo.git'), 'Owner/Repo');
  assert.equal(parseGitHubRepoSlug({ url: 'https://github.com/Owner-1/Repo_2' }), 'Owner-1/Repo_2');
  assert.equal(parseGitHubRepoSlug('https://gitlab.com/Owner/Repo.git'), null);

  assert.deepEqual(parseSemver('v0.6.0-beta.10+build1'), {
    major: 0,
    minor: 6,
    patch: 0,
    prerelease: ['beta', 10],
  });
  assert.equal(parseSemver('not-a-version'), null);

  const ordered = [
    '0.5.0-alpha',
    '0.5.0-alpha.1',
    '0.6.0-beta.1',
    '0.6.0-beta.2',
    '0.6.0-beta.10',
    '0.6.0-rc.1',
    '0.6.0',
    '1.0.0',
  ];
  for (let i = 0; i < ordered.length - 1; i += 1) {
    assert.equal(compareSemver(ordered[i], ordered[i + 1]), -1, `${ordered[i]} < ${ordered[i + 1]}`);
    assert.equal(compareSemver(ordered[i + 1], ordered[i]), 1, `${ordered[i + 1]} > ${ordered[i]}`);
    assert.equal(compareSemver(ordered[i], ordered[i]), 0);
  }
});

test('checkForUpdates is enabled by default with 24h cache, allows explicit false opt-out, and honors PKGSTEWARD_NO_UPDATE_CHECK / CI', async (t) => {
  const pkgRoot = makeFakePkgRoot(t, '0.5.0-alpha');
  const dataDir = makeTempDir(t, 'pkgsteward-upd-data-');
  let fetchCalls = 0;
  const fetchSpy = async () => {
    fetchCalls += 1;
    throw new Error('should not fetch');
  };

  // No settings.json yet -> default ON (enabled: true)
  const enabledDefault = await checkForUpdates({
    pkgRoot,
    dataDir,
    env: {},
    fetchImpl: async () =>
      new Response(JSON.stringify({ latest: '0.5.0-alpha' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
  });
  assert.equal(enabledDefault.status, 'up-to-date');
  assert.equal(enabledDefault.enabled, true);
  assert.equal(enabledDefault.disabledByEnv, false);

  // Explicit opt-out in settings.json disables automatic network checks
  writeFileSync(join(dataDir, 'settings.json'), JSON.stringify({ schemaVersion: 1, behavior: { checkForUpdates: false } }));
  const optedOut = await checkForUpdates({ pkgRoot, dataDir, env: {}, fetchImpl: fetchSpy });
  assert.equal(optedOut.status, 'disabled');
  assert.equal(optedOut.enabled, false);
  assert.equal(optedOut.updateAvailable, false);
  assert.equal(fetchCalls, 0);

  // Enabled in settings.json, but disabled by PKGSTEWARD_NO_UPDATE_CHECK=1
  writeFileSync(join(dataDir, 'settings.json'), JSON.stringify({ schemaVersion: 1, behavior: { checkForUpdates: true } }));
  const noCheckRes = await checkForUpdates({
    pkgRoot,
    dataDir,
    env: { PKGSTEWARD_NO_UPDATE_CHECK: '1' },
    fetchImpl: fetchSpy,
  });
  assert.equal(noCheckRes.status, 'disabled');
  assert.equal(noCheckRes.disabledByEnv, true);
  assert.equal(fetchCalls, 0);

  // Disabled by CI=true even on forceRefresh
  const ciRes = await checkForUpdates({
    pkgRoot,
    dataDir,
    env: { CI: 'true' },
    forceRefresh: true,
    fetchImpl: fetchSpy,
  });
  assert.equal(ciRes.status, 'disabled');
  assert.equal(ciRes.disabledByEnv, true);
  assert.equal(fetchCalls, 0);
});

test('checkForUpdates caches for 24h, falls back from npm 404 to GitHub Releases, and detects prerelease beta update', async (t) => {
  const pkgRoot = makeFakePkgRoot(t, '0.5.0-alpha');
  const dataDir = makeTempDir(t, 'pkgsteward-upd-cache-');
  writeFileSync(join(dataDir, 'settings.json'), JSON.stringify({ schemaVersion: 1, behavior: { checkForUpdates: true } }));

  const requestedUrls = [];
  const fetchImpl = async (url, init) => {
    requestedUrls.push({ url: String(url), redirect: init?.redirect });
    if (new URL(String(url)).hostname === 'registry.npmjs.org') {
      return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
    }
    return new Response(
      JSON.stringify([
        { tag_name: 'v0.7.0-alpha', draft: true, prerelease: true, html_url: 'https://github.com/ExampleOrg/ExampleRepo/releases/tag/v0.7.0-alpha' },
        { tag_name: 'v0.6.0-beta.2', draft: false, prerelease: true, html_url: 'https://github.com/ExampleOrg/ExampleRepo/releases/tag/v0.6.0-beta.2' },
        { tag_name: 'v0.5.0-alpha', draft: false, prerelease: true, html_url: 'https://evil.example/phish' },
      ]),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  };

  let nowMs = 1_700_000_000_000;
  const first = await checkForUpdates({ pkgRoot, dataDir, env: {}, fetchImpl, now: () => nowMs });
  assert.equal(first.status, 'update-available');
  assert.equal(first.enabled, true);
  assert.equal(first.updateAvailable, true);
  assert.equal(first.latestVersion, '0.6.0-beta.2');
  assert.equal(first.source, 'github');
  assert.equal(first.channel, 'beta');
  assert.equal(first.upgradeCommand, 'npx pkgsteward@beta');
  assert.equal(first.releaseUrl, 'https://github.com/ExampleOrg/ExampleRepo/releases/tag/v0.6.0-beta.2');
  assert.equal(first.fromCache, false);
  assert.equal(requestedUrls.length, 2);
  assert.equal(requestedUrls[0].redirect, 'error');
  assert.ok(existsSync(join(dataDir, 'cache', 'update-check.json')));

  const noticePlain = formatStartupUpdateNotice(first, { mode: 'plain', colorLevel: 'none', unicode: false });
  assert.match(noticePlain, /0\.5\.0-alpha -> v0\.6\.0-beta\.2/);
  assert.match(noticePlain, /npx pkgsteward@beta/);

  // Within 24h -> served from cache without hitting network
  nowMs += 3_600_000;
  const cached = await checkForUpdates({ pkgRoot, dataDir, env: {}, fetchImpl, now: () => nowMs });
  assert.equal(cached.status, 'update-available');
  assert.equal(cached.fromCache, true);
  assert.equal(requestedUrls.length, 2);

  // Force refresh hits network even inside 24h
  const forced = await checkForUpdates({ pkgRoot, dataDir, env: {}, forceRefresh: true, fetchImpl, now: () => nowMs });
  assert.equal(forced.fromCache, false);
  assert.equal(requestedUrls.length, 4);
});

test('selectLatestUpdateCandidate ignores prereleases when running stable version and sanitizes untrusted URLs', () => {
  const picked = selectLatestUpdateCandidate({
    currentVersion: '0.6.0',
    npmDistTags: { latest: '0.6.0', beta: '0.7.0-beta.1' },
    githubReleases: [
      { tag_name: 'v0.7.0-beta.2', draft: false, prerelease: true, html_url: 'https://github.com/ExampleOrg/ExampleRepo/releases/tag/v0.7.0-beta.2' },
    ],
    packageName: 'pkgsteward',
    githubRepoSlug: 'ExampleOrg/ExampleRepo',
    allowedHosts: ['api.github.com', 'github.com', 'registry.npmjs.org'],
    preferPrereleaseChannelForPrereleaseVersion: true,
  });
  assert.equal(picked.updateAvailable, false);
  assert.equal(picked.latestVersion, '0.6.0');
  assert.equal(picked.upgradeCommand, null);

  const untrusted = selectLatestUpdateCandidate({
    currentVersion: '0.5.0-alpha',
    npmDistTags: null,
    githubReleases: [
      { tag_name: 'v0.6.0', draft: false, prerelease: false, html_url: 'https://evil.example/steal' },
    ],
    packageName: 'pkgsteward',
    githubRepoSlug: 'ExampleOrg/ExampleRepo',
    allowedHosts: ['api.github.com', 'github.com', 'registry.npmjs.org'],
    preferPrereleaseChannelForPrereleaseVersion: true,
  });
  assert.equal(untrusted.updateAvailable, true);
  assert.equal(untrusted.latestVersion, '0.6.0');
  assert.equal(untrusted.upgradeCommand, 'npx pkgsteward@latest');
  assert.equal(untrusted.releaseUrl, null);
});

test('checkForUpdates enforces HTTPS allowlist, timeout, body size cap, and symlinked cache refusal without throwing', async (t) => {
  const pkgRoot = makeFakePkgRoot(t, '0.5.0-alpha');
  const dataDir = makeTempDir(t, 'pkgsteward-upd-sec-');
  writeFileSync(join(dataDir, 'settings.json'), JSON.stringify({ schemaVersion: 1, behavior: { checkForUpdates: true } }));

  // Changing pkgsteward.defaults.json alone switches all derived origins/hosts/links.
  const customRoot = makeFakePkgRoot(t, '0.5.0-alpha');
  writeFileSync(
    join(customRoot, 'package.json'),
    JSON.stringify({
      name: 'pkgsteward',
      version: '0.5.0-alpha',
      repository: { type: 'git', url: 'https://git.corp.example/Corp/Pkg.git' },
    }),
  );
  const customDefaults = JSON.parse(
    readFileSync(join(realRepoRoot, 'apps', 'api', 'src', 'config', 'pkgsteward.defaults.json'), 'utf8'),
  );
  customDefaults.endpoints = {
    ...customDefaults.endpoints,
    npmRegistryOrigin: 'https://npm.corp.example',
    yarnRegistryOrigin: 'https://yarn.corp.example',
    npmWebHosts: ['web.npm.corp.example'],
    githubOrigin: 'https://git.corp.example',
    githubApiOrigin: 'https://api.git.corp.example',
    githubRawOrigin: 'https://raw.git.corp.example',
    githubCodeloadOrigin: 'https://codeload.git.corp.example',
    advisoryAllowedHosts: ['git.corp.example', 'web.npm.corp.example'],
  };
  writeFileSync(
    join(customRoot, 'apps', 'api', 'src', 'config', 'pkgsteward.defaults.json'),
    JSON.stringify(customDefaults),
  );
  const customResolved = resolveUpdateCheckConfig({ pkgRoot: customRoot, env: {} });
  assert.equal(customResolved.githubOrigin, 'https://git.corp.example');
  assert.equal(customResolved.githubApiOrigin, 'https://api.git.corp.example');
  assert.equal(customResolved.npmRegistryOrigin, 'https://npm.corp.example');
  assert.equal(customResolved.npmWebOrigin, 'https://web.npm.corp.example');
  assert.equal(customResolved.githubRepoSlug, 'Corp/Pkg');
  assert.ok(new Set(customResolved.allowedHosts).has('web.npm.corp.example'));

  assert.throws(
    () =>
      resolveUpdateCheckConfig({
        pkgRoot,
        env: { PKGSTEWARD_UPDATE_CHECK_NPM_REGISTRY_URL: 'http://registry.npmjs.org' },
      }),
    /https:\/\//,
  );

  assert.throws(
    () =>
      resolveUpdateCheckConfig({
        pkgRoot,
        env: { PKGSTEWARD_UPDATE_CHECK_GITHUB_API_URL: 'https://evil.example' },
      }),
    /allowedHosts/,
  );

  const badEnvResult = await checkForUpdates({
    pkgRoot,
    dataDir,
    env: { PKGSTEWARD_UPDATE_CHECK_GITHUB_API_URL: 'https://evil.example' },
    fetchImpl: async () => {
      throw new Error('should not be called');
    },
  });
  assert.equal(badEnvResult.status, 'error');
  assert.match(badEnvResult.error, /allowedHosts/);

  // Oversized response fails gracefully
  const hugeResult = await checkForUpdates({
    pkgRoot,
    dataDir,
    env: {},
    fetchImpl: async () => new Response('x'.repeat(300_000), { status: 200 }),
  });
  assert.equal(hugeResult.status, 'error');
  assert.match(hugeResult.error, /size limit/i);

  // Aborted / timed-out fetch never throws
  const abortResult = await checkForUpdates({
    pkgRoot,
    dataDir,
    env: { PKGSTEWARD_UPDATE_CHECK_TIMEOUT_MS: '500' },
    fetchImpl: async () => {
      const err = new Error('The operation was aborted');
      err.name = 'AbortError';
      throw err;
    },
  });
  assert.equal(abortResult.status, 'error');
  assert.equal(abortResult.updateAvailable, false);

  // Symlink cache protection (skip on Windows if unprivileged symlink creation fails)
  mkdirSync(join(dataDir, 'cache'), { recursive: true });
  const targetOutside = join(pkgRoot, 'outside.json');
  writeFileSync(targetOutside, '{"schemaVersion":1}');
  const cachePath = join(dataDir, 'cache', 'update-check.json');
  let symlinkCreated = false;
  try {
    symlinkSync(targetOutside, cachePath);
    symlinkCreated = true;
  } catch {
    // Windows without Developer Mode may disallow file symlinks for standard users.
  }
  if (symlinkCreated) {
    const res = await checkForUpdates({
      pkgRoot,
      dataDir,
      env: {},
      fetchImpl: async () => new Response(JSON.stringify({ latest: '0.6.0' }), { status: 200 }),
    });
    assert.equal(res.status, 'error');
    assert.match(res.error, /symlink/i);
  }
});
