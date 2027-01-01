import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { PKGSTEWARD_DEFAULTS } from '../runtime/defaults-loader.mjs';
import {
  classifyCommit,
  collectGitReleaseContext,
  formatRecommendationText,
  parseSemver,
  recommendRelease,
} from './recommend-version.mjs';

const scriptsDir = dirname(fileURLToPath(import.meta.url));
const advisorScriptPath = join(scriptsDir, 'recommend-version.mjs');

test('parseSemver parses stable, standard prerelease, and generic SemVer prerelease tags', () => {
  assert.deepEqual(parseSemver('0.6.0-beta.5'), {
    raw: '0.6.0-beta.5',
    major: 0,
    minor: 6,
    patch: 0,
    prerelease: 'beta.5',
    channel: 'beta',
    prereleaseNumber: 5,
  });

  assert.deepEqual(parseSemver('v1.2.3-rc.1'), {
    raw: '1.2.3-rc.1',
    major: 1,
    minor: 2,
    patch: 3,
    prerelease: 'rc.1',
    channel: 'rc',
    prereleaseNumber: 1,
  });

  assert.deepEqual(parseSemver('0.5.0-alpha'), {
    raw: '0.5.0-alpha',
    major: 0,
    minor: 5,
    patch: 0,
    prerelease: 'alpha',
    channel: 'alpha',
    prereleaseNumber: 0,
  });

  assert.deepEqual(parseSemver('1.0.0'), {
    raw: '1.0.0',
    major: 1,
    minor: 0,
    patch: 0,
    prerelease: null,
    channel: 'stable',
    prereleaseNumber: null,
  });

  assert.deepEqual(parseSemver('1.0.0-canary.1'), {
    raw: '1.0.0-canary.1',
    major: 1,
    minor: 0,
    patch: 0,
    prerelease: 'canary.1',
    channel: 'prerelease',
    prereleaseNumber: null,
  });

  assert.deepEqual(parseSemver('0.6.0-beta.1.1'), {
    raw: '0.6.0-beta.1.1',
    major: 0,
    minor: 6,
    patch: 0,
    prerelease: 'beta.1.1',
    channel: 'prerelease',
    prereleaseNumber: null,
  });

  assert.throws(() => parseSemver('1.0'), /Invalid SemVer/);
  assert.throws(() => parseSemver('01.0.0'), /Invalid SemVer/);
  assert.throws(() => parseSemver('0.6.0-beta.01'), /Invalid SemVer/);
});

test('classifyCommit separates breaking, feat, Option A security vs normal fix, multi-scope internal, and unconventional', () => {
  const policy = PKGSTEWARD_DEFAULTS.releasePolicy;

  assert.equal(
    classifyCommit({ hash: 'a1', subject: 'feat(cli)!: drop Node 20', body: '' }, policy).category,
    'breaking',
  );
  assert.equal(
    classifyCommit(
      { hash: 'a2', subject: 'refactor(api): reshape config', body: 'BREAKING CHANGE: key renamed' },
      policy,
    ).category,
    'breaking',
  );
  assert.equal(
    classifyCommit({ hash: 'a3', subject: 'feat(scanner): add monorepo detector', body: '' }, policy).category,
    'feat',
  );
  assert.equal(
    classifyCommit(
      { hash: 'a3b', subject: 'feat(internal): prototype flag', body: 'Release-Impact: internal' },
      policy,
    ).category,
    'internal',
  );

  // Option A: proactive fix(security): without CVE/GHSA/Security-Impact stays normal fix; low/medium stay fix
  assert.equal(
    classifyCommit(
      { hash: 'a4', subject: 'fix(security): harden plugin trash, replace yarn v1 parser', body: '' },
      policy,
    ).category,
    'fix',
  );
  assert.equal(
    classifyCommit(
      { hash: 'a4b', subject: 'fix(security): tighten validation', body: 'Security-Impact: medium' },
      policy,
    ).category,
    'fix',
  );

  // Option A: runtime fix with GHSA / CVE / Security-Impact: high|critical -> expedited security
  assert.equal(
    classifyCommit(
      { hash: 'a5', subject: 'fix(deps): upgrade runtime parser (GHSA-abcd-1234-efgh)', body: '' },
      policy,
    ).category,
    'security',
  );
  assert.equal(
    classifyCommit(
      { hash: 'a6', subject: 'fix(api): patch path traversal CVE-2027-0001', body: '' },
      policy,
    ).category,
    'security',
  );
  assert.equal(
    classifyCommit(
      { hash: 'a7', subject: 'fix(security): guard symlink race', body: 'Security-Impact: critical' },
      policy,
    ).category,
    'security',
  );

  // Internal scopes & multi-scope handling
  assert.equal(
    classifyCommit(
      { hash: 'a8', subject: 'chore(deps-dev): override minimatch (GHSA-abcd-1234-efgh)', body: '' },
      policy,
    ).category,
    'internal',
  );
  assert.equal(
    classifyCommit(
      { hash: 'a9', subject: 'fix(ci,docs): fix release workflow notes', body: '' },
      policy,
    ).category,
    'internal',
  );
  assert.equal(
    classifyCommit(
      { hash: 'a9b', subject: 'fix(ci,api): guard route prefix and workflow', body: '' },
      policy,
    ).category,
    'fix',
  );
  assert.equal(
    classifyCommit(
      { hash: 'a10', subject: 'docs: rewrite contributing guide', body: '' },
      policy,
    ).category,
    'internal',
  );
  assert.equal(
    classifyCommit(
      { hash: 'a11', subject: 'refactor(core): tidy internal helper', body: 'Release-Impact: user' },
      policy,
    ).category,
    'fix',
  );
  assert.equal(
    classifyCommit(
      { hash: 'a12', subject: 'Update funding sources in FUNDING.yml', body: '' },
      policy,
    ).category,
    'unconventional',
  );
  assert.equal(
    classifyCommit(
      {
        hash: 'a13',
        subject: 'Hotfix advisory patch',
        body: 'Release-Impact: user\nCVE-2027-9999',
      },
      policy,
    ).category,
    'security',
  );
});

test('recommendRelease enforces 0.x beta/alpha HOLD vs batch, train, expedited CVE, feat, breaking, and waveComplete', () => {
  const policy = PKGSTEWARD_DEFAULTS.releasePolicy;
  const tagDate = '2026-12-31T10:00:00+07:00';

  const internalHold = recommendRelease({
    currentVersion: '0.6.0-beta.5',
    lastTagDate: tagDate,
    now: '2027-01-10T10:00:00+07:00',
    commits: [
      { hash: '1', subject: 'docs: update contributing', body: '' },
      { hash: '2', subject: 'fix(ci): tweak workflow', body: '' },
    ],
    policy,
  });
  assert.equal(internalHold.action, 'HOLD');
  assert.equal(internalHold.recommendedVersion, null);

  const singleFixHold = recommendRelease({
    currentVersion: '0.6.0-beta.5',
    lastTagDate: tagDate,
    now: '2027-01-02T01:00:00+07:00',
    commits: [
      { hash: '1', subject: 'fix(ci): place --clobber before --', body: '' },
      { hash: '2', subject: 'Update funding sources in FUNDING.yml', body: '' },
      { hash: '3', subject: 'fix(security): harden plugin trash, replace yarn v1 parser', body: '' },
    ],
    policy,
  });
  assert.equal(singleFixHold.action, 'HOLD');
  assert.equal(singleFixHold.counts.fix, 1);
  assert.equal(singleFixHold.counts.security, 0);

  const manualExpedite = recommendRelease({
    currentVersion: '0.6.0-beta.5',
    lastTagDate: tagDate,
    now: '2027-01-02T01:00:00+07:00',
    commits: [{ hash: '3', subject: 'fix(security): harden plugin trash', body: '' }],
    expediteSecurity: true,
    policy,
  });
  assert.equal(manualExpedite.action, 'RECOMMEND');
  assert.equal(manualExpedite.recommendedVersion, '0.6.0-beta.6');
  assert.equal(manualExpedite.npmDistTag, 'beta');

  const batchBump = recommendRelease({
    currentVersion: '0.6.0-beta.5',
    lastTagDate: tagDate,
    now: '2027-01-01T12:00:00+07:00',
    commits: [
      { hash: '1', subject: 'fix(scanner): one', body: '' },
      { hash: '2', subject: 'fix(ui): two', body: '' },
      { hash: '3', subject: 'perf(api): three', body: '' },
    ],
    policy,
  });
  assert.equal(batchBump.action, 'RECOMMEND');
  assert.equal(batchBump.recommendedVersion, '0.6.0-beta.6');
  assert.equal(batchBump.bumpKind, 'prerelease-fix-batch');

  const trainBump = recommendRelease({
    currentVersion: '0.6.0-beta.5',
    lastTagDate: tagDate,
    now: '2027-01-07T10:00:00+07:00',
    commits: [{ hash: '1', subject: 'fix(cli): one fix', body: '' }],
    policy,
  });
  assert.equal(trainBump.action, 'RECOMMEND');
  assert.equal(trainBump.recommendedVersion, '0.6.0-beta.6');
  assert.equal(trainBump.bumpKind, 'prerelease-train');

  const securityBump = recommendRelease({
    currentVersion: '0.6.0-beta.5',
    lastTagDate: tagDate,
    now: '2026-12-31T12:00:00+07:00',
    commits: [{ hash: '1', subject: 'fix(deps): patch CVE-2027-12345', body: '' }],
    policy,
  });
  assert.equal(securityBump.action, 'RECOMMEND');
  assert.equal(securityBump.recommendedVersion, '0.6.0-beta.6');
  assert.equal(securityBump.bumpKind, 'prerelease-security');

  const featureBump = recommendRelease({
    currentVersion: '0.6.0-beta.5',
    lastTagDate: tagDate,
    now: '2027-01-02T00:00:00+07:00',
    commits: [{ hash: '1', subject: 'feat(plugins): support signature checks', body: '' }],
    policy,
  });
  assert.equal(featureBump.action, 'RECOMMEND');
  assert.equal(featureBump.recommendedVersion, '0.7.0-beta.1');
  assert.equal(featureBump.bumpKind, 'preminor-feature');

  const waveBump = recommendRelease({
    currentVersion: '0.6.0-beta.5',
    lastTagDate: tagDate,
    now: '2027-01-02T00:00:00+07:00',
    commits: [{ hash: '1', subject: 'feat(plugins): final beta milestone item', body: '' }],
    waveComplete: true,
    policy,
  });
  assert.equal(waveBump.action, 'RECOMMEND');
  assert.equal(waveBump.recommendedVersion, '0.6.0-beta.6');
  assert.equal(waveBump.bumpKind, 'prerelease-wave');

  const breaking0x = recommendRelease({
    currentVersion: '0.6.0-beta.5',
    lastTagDate: tagDate,
    now: '2027-01-02T00:00:00+07:00',
    commits: [{ hash: '1', subject: 'feat(cli)!: remove legacy flag', body: '' }],
    policy,
  });
  assert.equal(breaking0x.action, 'RECOMMEND');
  assert.equal(breaking0x.recommendedVersion, '0.7.0-beta.1');
  assert.equal(breaking0x.bumpKind, 'preminor-breaking');

  // 0.x non-prerelease (0.6.0)
  const zeroStableFeat = recommendRelease({
    currentVersion: '0.6.0',
    lastTagDate: tagDate,
    now: '2027-01-02T00:00:00+07:00',
    commits: [{ hash: '1', subject: 'feat(cli): add inspect summary', body: '' }],
    policy,
  });
  assert.equal(zeroStableFeat.recommendedVersion, '0.7.0');
  assert.equal(zeroStableFeat.bumpKind, 'minor');

  const zeroStableBreak = recommendRelease({
    currentVersion: '0.6.0',
    lastTagDate: tagDate,
    now: '2027-01-02T00:00:00+07:00',
    commits: [{ hash: '1', subject: 'feat!: remove old config', body: '' }],
    policy,
  });
  assert.equal(zeroStableBreak.recommendedVersion, '0.7.0');
  assert.equal(zeroStableBreak.bumpKind, 'minor-breaking');
});

test('recommendRelease handles channel promotions, >=1.0.0 prereleases, RC freeze/soak/GA, stable, and strict validation', () => {
  const policy = PKGSTEWARD_DEFAULTS.releasePolicy;
  const rcDate = '2027-02-01T00:00:00Z';

  // alpha -> beta preserves 0.6.1 / 1.0.0 instead of downgrading to 0.x.0
  const alphaToBeta = recommendRelease({
    currentVersion: '0.5.0-alpha',
    lastTagDate: rcDate,
    now: '2027-02-02T00:00:00Z',
    commits: [],
    promote: 'beta',
    policy,
  });
  assert.equal(alphaToBeta.recommendedVersion, '0.5.0-beta.1');
  assert.equal(alphaToBeta.npmDistTag, 'beta');

  const patchAlphaToBeta = recommendRelease({
    currentVersion: '0.6.1-alpha.1',
    lastTagDate: rcDate,
    now: '2027-02-02T00:00:00Z',
    commits: [],
    promote: 'beta',
    policy,
  });
  assert.equal(patchAlphaToBeta.recommendedVersion, '0.6.1-beta.1');

  const v1AlphaToBeta = recommendRelease({
    currentVersion: '1.0.0-alpha.1',
    lastTagDate: rcDate,
    now: '2027-02-02T00:00:00Z',
    commits: [],
    promote: 'beta',
    policy,
  });
  assert.equal(v1AlphaToBeta.recommendedVersion, '1.0.0-beta.1');

  // >= 1.0.0 beta breaking advances major prerelease; --promote rc preserves 1.2.0 when fix-only
  const v1BetaBreaking = recommendRelease({
    currentVersion: '1.1.0-beta.1',
    lastTagDate: rcDate,
    now: '2027-02-02T00:00:00Z',
    commits: [{ hash: '1', subject: 'feat!: break v2 contract', body: '' }],
    policy,
  });
  assert.equal(v1BetaBreaking.recommendedVersion, '2.0.0-beta.1');
  assert.equal(v1BetaBreaking.bumpKind, 'premajor-breaking');

  const v1BetaToRc = recommendRelease({
    currentVersion: '1.2.0-beta.2',
    lastTagDate: rcDate,
    now: '2027-02-02T00:00:00Z',
    commits: [{ hash: '1', subject: 'fix(cli): stabilize flag', body: '' }],
    promote: 'rc',
    policy,
  });
  assert.equal(v1BetaToRc.recommendedVersion, '1.2.0-rc.1');

  const promoteRcFrom0x = recommendRelease({
    currentVersion: '0.7.0-beta.2',
    lastTagDate: rcDate,
    now: '2027-02-02T00:00:00Z',
    commits: [{ hash: '1', subject: 'docs: prepare rc', body: '' }],
    promote: 'rc',
    policy,
  });
  assert.equal(promoteRcFrom0x.recommendedVersion, '1.0.0-rc.1');
  assert.equal(promoteRcFrom0x.npmDistTag, 'rc');

  // beta -> stable directly is blocked
  const skipRc = recommendRelease({
    currentVersion: '0.7.0-beta.2',
    lastTagDate: rcDate,
    now: '2027-02-10T00:00:00Z',
    commits: [],
    promote: 'stable',
    policy,
  });
  assert.equal(skipRc.action, 'BLOCK');

  // RC + feat -> BLOCK; RC + Security-Impact: critical -> RC.2; RC + 7d auto-GA without --promote -> 1.0.0
  assert.equal(
    recommendRelease({
      currentVersion: '1.0.0-rc.1',
      lastTagDate: rcDate,
      now: '2027-02-03T00:00:00Z',
      commits: [{ hash: '1', subject: 'feat(ui): new dashboard', body: '' }],
      policy,
    }).action,
    'BLOCK',
  );

  const rcSec = recommendRelease({
    currentVersion: '1.0.0-rc.1',
    lastTagDate: rcDate,
    now: '2027-02-03T00:00:00Z',
    commits: [{ hash: '1', subject: 'fix(security): patch critical path escape', body: 'Security-Impact: critical' }],
    policy,
  });
  assert.equal(rcSec.recommendedVersion, '1.0.0-rc.2');
  assert.equal(rcSec.npmDistTag, 'rc');

  const rcAutoGa = recommendRelease({
    currentVersion: '2.0.0-rc.1',
    lastTagDate: rcDate,
    now: '2027-02-08T00:00:00Z',
    commits: [{ hash: '1', subject: 'docs: final changelog pass', body: '' }],
    policy,
  });
  assert.equal(rcAutoGa.action, 'RECOMMEND');
  assert.equal(rcAutoGa.recommendedVersion, '2.0.0');
  assert.equal(rcAutoGa.npmDistTag, 'latest');
  assert.match(rcAutoGa.gates.join('\n'), /Verify 2\.0\.0 milestone sign-off/);

  assert.equal(
    recommendRelease({
      currentVersion: '1.0.0-rc.1',
      lastTagDate: rcDate,
      now: '2027-02-04T00:00:00Z',
      commits: [],
      policy,
    }).action,
    'HOLD',
  );

  // Stable >= 1.0.0 matrix
  const stableMinor = recommendRelease({
    currentVersion: '1.0.0',
    lastTagDate: rcDate,
    now: '2027-02-02T00:00:00Z',
    commits: [{ hash: '1', subject: 'feat(api): batch scan', body: '' }],
    policy,
  });
  assert.equal(stableMinor.recommendedVersion, '1.1.0');
  assert.equal(stableMinor.npmDistTag, 'latest');

  const stableMajor = recommendRelease({
    currentVersion: '1.2.3',
    lastTagDate: rcDate,
    now: '2027-02-02T00:00:00Z',
    commits: [{ hash: '1', subject: 'feat!: remove v1 schema', body: '' }],
    policy,
  });
  assert.equal(stableMajor.recommendedVersion, '2.0.0-rc.1');
  assert.equal(stableMajor.npmDistTag, 'rc');

  const stablePatchSecurity = recommendRelease({
    currentVersion: '1.2.3',
    lastTagDate: rcDate,
    now: '2027-02-02T00:00:00Z',
    commits: [{ hash: '1', subject: 'fix(api): patch CVE-2027-8888', body: '' }],
    policy,
  });
  assert.equal(stablePatchSecurity.recommendedVersion, '1.2.4');
  assert.equal(stablePatchSecurity.bumpKind, 'patch-security');

  const stablePatchTrain = recommendRelease({
    currentVersion: '1.2.3',
    lastTagDate: rcDate,
    now: '2027-02-09T00:00:00Z',
    commits: [{ hash: '1', subject: 'fix(cli): one bug', body: '' }],
    policy,
  });
  assert.equal(stablePatchTrain.recommendedVersion, '1.2.4');
  assert.equal(stablePatchTrain.bumpKind, 'patch-train');

  // Unsupported prerelease channel MUST NOT fall through to stable latest
  assert.throws(
    () =>
      recommendRelease({
        currentVersion: '1.0.0-canary.1',
        lastTagDate: rcDate,
        now: '2027-02-02T00:00:00Z',
        commits: [{ hash: '1', subject: 'feat: unsafe', body: '' }],
        policy,
      }),
    /Unsupported prerelease channel/i,
  );

  // Strict timestamp and promotion rejections
  assert.throws(() => recommendRelease({ currentVersion: '1.0.0', now: null, policy }), /Invalid reference timestamp/);
  assert.throws(() => recommendRelease({ currentVersion: '1.0.0', now: 0, policy }), /Invalid reference timestamp/);
  assert.throws(() => recommendRelease({ currentVersion: '1.0.0', now: false, policy }), /Invalid reference timestamp/);
  assert.throws(() => recommendRelease({ currentVersion: '1.0.0', now: '2027-02-31', policy }), /Invalid calendar date/);
  assert.throws(() => recommendRelease({ currentVersion: '1.0.0', lastTagDate: false, policy }), /Invalid lastTagDate timestamp/);
  assert.throws(() => recommendRelease({ currentVersion: '1.0.0', commits: [], promote: 'beta', policy }), /Cannot promote/i);

  const formatted = formatRecommendationText(stableMinor);
  assert.match(formatted, /RECOMMEND 1\.1\.0 \(npm --tag latest\)/);
});

test('recommend-version CLI reads multi-tag/0-tag git repos, prevents flag injection, and handles flags cleanly', (t) => {
  const repoDir = mkdtempSync(join(tmpdir(), 'pkgsteward-version-advisor-'));
  t.after(() => rmSync(repoDir, { recursive: true, force: true }));

  const git = (args, dateIso) =>
    execFileSync('git', args, {
      cwd: repoDir,
      encoding: 'utf8',
      shell: false,
      env: {
        ...process.env,
        ...(dateIso ? { GIT_AUTHOR_DATE: dateIso, GIT_COMMITTER_DATE: dateIso } : {}),
      },
    });

  git(['init', '-b', 'main']);
  git(['config', 'user.name', 'Test User']);
  git(['config', 'user.email', 'test@example.invalid']);

  // Help flag returns 0 without requiring repo state
  const helpRes = spawnSync(process.execPath, [advisorScriptPath, '--help'], { encoding: 'utf8', shell: false });
  assert.equal(helpRes.status, 0);
  assert.match(helpRes.stdout, /Usage: pnpm version:recommend/);

  // 0-tag repo still reads commits and yields baselineTag=null
  writeFileSync(
    join(repoDir, 'package.json'),
    `${JSON.stringify({ name: 'pkgsteward', version: '0.6.0-beta.2' }, null, 2)}\n`,
  );
  git(['add', 'package.json']);
  git(['commit', '-m', 'chore(release): prepare v0.6.0-beta.2'], '2027-01-01T10:00:00Z');
  const zeroTagCtx = collectGitReleaseContext({ rootDir: repoDir });
  assert.equal(zeroTagCtx.baselineTag, null);
  assert.equal(zeroTagCtx.commits.length, 1);

  git(['tag', '-a', 'v0.6.0-beta.2', '-m', 'beta 2'], '2027-01-01T10:00:00Z');

  // Create unmerged side branch tag v0.9.0-beta.1 that MUST NOT be selected on main
  git(['checkout', '-b', 'side-experiment']);
  writeFileSync(join(repoDir, 'exp.txt'), 'exp\n');
  git(['add', 'exp.txt']);
  git(['commit', '-m', 'feat: side experiment'], '2027-01-01T11:00:00Z');
  git(['tag', 'v0.9.0-beta.1'], '2027-01-01T11:00:00Z');
  git(['checkout', 'main']);

  // Advance main through beta.10 (tests SemVer precedence v0.6.0-beta.10 > v0.6.0-beta.2!)
  writeFileSync(
    join(repoDir, 'package.json'),
    `${JSON.stringify({ name: 'pkgsteward', version: '0.6.0-beta.10' }, null, 2)}\n`,
  );
  git(['add', 'package.json']);
  git(['commit', '-m', 'chore(release): prepare v0.6.0-beta.10'], '2027-01-01T12:00:00Z');
  git(['tag', '-a', 'v0.6.0-beta.10', '-m', 'beta 10'], '2027-01-01T15:00:00Z');

  // 1 normal hardening fix -> HOLD (exit 0), supports `--` separator & --flag=value syntax
  writeFileSync(join(repoDir, 'fix1.txt'), 'fix1\n');
  git(['add', 'fix1.txt']);
  git(['commit', '-m', 'fix(security): tighten local check'], '2027-01-02T10:00:00Z');

  const holdRes = spawnSync(
    process.execPath,
    [advisorScriptPath, '--', `--root=${repoDir}`, '--now=2027-01-02T12:00:00Z', '--json'],
    { encoding: 'utf8', shell: false },
  );
  assert.equal(holdRes.status, 0, holdRes.stderr);
  const holdJson = JSON.parse(holdRes.stdout);
  assert.equal(holdJson.action, 'HOLD');
  assert.equal(holdJson.baselineTag, 'v0.6.0-beta.10');

  // --expedite-security promotes that 1 fix immediately -> exit 0
  const expediteRes = spawnSync(
    process.execPath,
    [advisorScriptPath, '--root', repoDir, '--now', '2027-01-02T12:00:00Z', '--expedite-security', '--json'],
    { encoding: 'utf8', shell: false },
  );
  assert.equal(expediteRes.status, 0, expediteRes.stderr);
  assert.equal(JSON.parse(expediteRes.stdout).recommendedVersion, '0.6.0-beta.11');

  // Explicit --from & --to & --promote rc
  const promoteRes = spawnSync(
    process.execPath,
    [
      advisorScriptPath,
      '--root',
      repoDir,
      '--from',
      'v0.6.0-beta.2',
      '--to',
      'HEAD',
      '--promote',
      'rc',
      '--json',
    ],
    { encoding: 'utf8', shell: false },
  );
  assert.equal(promoteRes.status, 0, promoteRes.stderr);
  assert.equal(JSON.parse(promoteRes.stdout).recommendedVersion, '1.0.0-rc.1');

  // Error exit code 1 checks: leading dash git flag injection, unknown flag, invalid --now, missing value
  assert.equal(
    spawnSync(process.execPath, [advisorScriptPath, '--root', repoDir, '--from', '-n1'], {
      encoding: 'utf8',
      shell: false,
    }).status,
    1,
  );
  assert.equal(
    spawnSync(process.execPath, [advisorScriptPath, '--root', repoDir, '--to=-p'], {
      encoding: 'utf8',
      shell: false,
    }).status,
    1,
  );
  assert.throws(() => collectGitReleaseContext({ rootDir: repoDir, fromRef: '-n1' }), /Invalid or unsafe/);
  assert.equal(
    spawnSync(process.execPath, [advisorScriptPath, '--unknown-flag'], { encoding: 'utf8', shell: false }).status,
    1,
  );
  assert.equal(
    spawnSync(process.execPath, [advisorScriptPath, '--root', repoDir, '--now', 'not-a-date'], {
      encoding: 'utf8',
      shell: false,
    }).status,
    1,
  );
  assert.equal(
    spawnSync(process.execPath, [advisorScriptPath, '--from'], { encoding: 'utf8', shell: false }).status,
    1,
  );

  // Move to 1.0.0-rc.1 and add a feat -> BLOCK (exit 2)
  writeFileSync(
    join(repoDir, 'package.json'),
    `${JSON.stringify({ name: 'pkgsteward', version: '1.0.0-rc.1' }, null, 2)}\n`,
  );
  git(['add', 'package.json']);
  git(['commit', '-m', 'chore(release): prepare v1.0.0-rc.1'], '2027-01-03T10:00:00Z');
  git(['tag', 'v1.0.0-rc.1'], '2027-01-03T10:00:00Z');

  writeFileSync(join(repoDir, 'feat.txt'), 'feat\n');
  git(['add', 'feat.txt']);
  git(['commit', '-m', 'feat(cli): violate rc freeze'], '2027-01-04T10:00:00Z');

  const blockRes = spawnSync(
    process.execPath,
    [advisorScriptPath, '--root', repoDir, '--now', '2027-01-04T12:00:00Z', '--json'],
    { encoding: 'utf8', shell: false },
  );
  assert.equal(blockRes.status, 2, blockRes.stderr);
  assert.equal(JSON.parse(blockRes.stdout).action, 'BLOCK');
});
