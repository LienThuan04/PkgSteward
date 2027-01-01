#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PKGSTEWARD_DEFAULTS } from '../runtime/defaults-loader.mjs';
import { compareSemver } from '../runtime/update-check.mjs';
import { readRootPackageVersion } from './sync-version.mjs';

const ROOT_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SEMVER_PATTERN =
  /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const CONVENTIONAL_HEADER_PATTERN = /^([A-Za-z][A-Za-z0-9-]*)(?:\(([^)\r\n]+)\))?(!)?:\s+(.+)$/;
const BREAKING_FOOTER_PATTERN = /^BREAKING[ -]CHANGE:\s*/m;
const SECURITY_IMPACT_PATTERN = /^Security-Impact:\s*(low|medium|high|critical)\b/im;
const RELEASE_IMPACT_PATTERN = /^Release-Impact:\s*(user|internal)\b/im;
const ISO_DATE_PREFIX_PATTERN = /^(\d{4})-(\d{2})-(\d{2})(?:$|T)/;

function getChannelConfig(policy = PKGSTEWARD_DEFAULTS.releasePolicy) {
  const prereleaseChannels = (policy.prereleaseChannels ?? ['alpha', 'beta', 'rc']).map((c) =>
    String(c).trim().toLowerCase(),
  );
  const channelSet = new Set(prereleaseChannels);
  const rankMap = {};
  prereleaseChannels.forEach((ch, idx) => {
    rankMap[ch] = idx + 1;
  });
  rankMap.stable = prereleaseChannels.length + 1;
  return { prereleaseChannels, channelSet, rankMap };
}

/**
 * Parses a SemVer 2.0.0 version string (with optional leading `v`) into components and channel metadata.
 */
export function parseSemver(version, policy = PKGSTEWARD_DEFAULTS.releasePolicy) {
  const input = typeof version === 'string' ? version.trim() : '';
  const match = SEMVER_PATTERN.exec(input);
  if (!match) {
    throw new Error(`Invalid SemVer version string: ${JSON.stringify(version)}`);
  }

  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  const prerelease = match[4] ?? null;
  const { channelSet } = getChannelConfig(policy);

  let channel = 'stable';
  let prereleaseNumber = null;

  if (prerelease !== null) {
    const parts = prerelease.split('.');
    const head = parts[0].toLowerCase();
    if (channelSet.has(head)) {
      if (parts.length === 1) {
        channel = head;
        prereleaseNumber = 0;
      } else if (parts.length === 2 && /^(0|[1-9]\d*)$/.test(parts[1])) {
        channel = head;
        prereleaseNumber = Number(parts[1]);
      } else {
        channel = 'prerelease';
      }
    } else {
      channel = 'prerelease';
    }
  }

  return {
    raw: input.startsWith('v') ? input.slice(1) : input,
    major,
    minor,
    patch,
    prerelease,
    channel,
    prereleaseNumber,
  };
}

function parseStrictTimestamp(value, label, { allowNull = false } = {}) {
  if (value === null || value === undefined || value === '') {
    if (allowNull) return null;
    throw new Error(`Invalid ${label} timestamp: ${JSON.stringify(value)}`);
  }

  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) {
      throw new Error(`Invalid ${label} timestamp: Invalid Date`);
    }
    return value;
  }

  if (typeof value !== 'string') {
    throw new Error(`Invalid ${label} timestamp: ${JSON.stringify(value)}`);
  }

  const trimmed = value.trim();
  if (!trimmed) {
    if (allowNull) return null;
    throw new Error(`Invalid ${label} timestamp: ${JSON.stringify(value)}`);
  }

  const isoMatch = ISO_DATE_PREFIX_PATTERN.exec(trimmed);
  if (isoMatch) {
    const year = Number(isoMatch[1]);
    const month = Number(isoMatch[2]);
    const day = Number(isoMatch[3]);
    const utcCheck = new Date(Date.UTC(year, month - 1, day));
    if (
      utcCheck.getUTCFullYear() !== year ||
      utcCheck.getUTCMonth() + 1 !== month ||
      utcCheck.getUTCDate() !== day
    ) {
      throw new Error(`Invalid calendar date in ${label} timestamp: ${JSON.stringify(value)}`);
    }
  }

  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error(`Invalid ${label} timestamp: ${JSON.stringify(value)}`);
  }
  return parsed;
}

function isInternalScope(scope, internalScopes) {
  if (!scope) return false;
  const normalized = scope.trim().toLowerCase();
  if (internalScopes.has(normalized)) return true;
  const parts = normalized
    .split(/[,/]/)
    .map((part) => part.trim())
    .filter(Boolean);
  return parts.length > 0 && parts.every((part) => internalScopes.has(part));
}

function compilePolicyContext(policy) {
  return {
    internalTypes: new Set((policy.internalOnlyTypes ?? []).map((t) => t.toLowerCase())),
    internalScopes: new Set((policy.internalOnlyScopes ?? []).map((s) => s.toLowerCase())),
    userFacingTypes: new Set((policy.userFacingTypes ?? []).map((t) => t.toLowerCase())),
    impactLevels: new Set((policy.expeditedSecurityImpactLevels ?? []).map((x) => x.toLowerCase())),
    securityRegexes: (policy.securityPatterns ?? []).map((pattern) => new RegExp(pattern, 'i')),
  };
}

function matchesSecurityAdvisory(subject, body, impactLevel, compiledPolicy) {
  if (impactLevel && compiledPolicy.impactLevels.has(impactLevel.toLowerCase())) {
    return true;
  }
  const combined = `${subject}\n${body}`;
  return compiledPolicy.securityRegexes.some((regex) => regex.test(combined));
}

function classifyCommitWithContext(commit, compiledPolicy) {
  const hash = String(commit?.hash ?? '').slice(0, 7);
  const subject = String(commit?.subject ?? '').trim();
  const body = String(commit?.body ?? '');

  const headerMatch = CONVENTIONAL_HEADER_PATTERN.exec(subject);
  const hasBreakingFooter = BREAKING_FOOTER_PATTERN.test(body);
  const releaseImpactMatch = RELEASE_IMPACT_PATTERN.exec(body);
  const releaseImpact = releaseImpactMatch ? releaseImpactMatch[1].toLowerCase() : null;
  const securityImpactMatch = SECURITY_IMPACT_PATTERN.exec(body);
  const securityImpact = securityImpactMatch ? securityImpactMatch[1].toLowerCase() : null;

  if ((headerMatch && headerMatch[3] === '!') || hasBreakingFooter) {
    return {
      hash,
      subject,
      type: headerMatch ? headerMatch[1].toLowerCase() : null,
      scope: headerMatch?.[2] ?? null,
      category: 'breaking',
    };
  }

  if (!headerMatch) {
    if (releaseImpact === 'user') {
      const category = matchesSecurityAdvisory(subject, body, securityImpact, compiledPolicy)
        ? 'security'
        : 'fix';
      return { hash, subject, type: null, scope: null, category };
    }
    return { hash, subject, type: null, scope: null, category: 'unconventional' };
  }

  const type = headerMatch[1].toLowerCase();
  const scope = headerMatch[2]?.trim() || null;

  if (releaseImpact === 'internal') {
    return { hash, subject, type, scope, category: 'internal' };
  }

  if (compiledPolicy.internalTypes.has(type) && releaseImpact !== 'user') {
    return { hash, subject, type, scope, category: 'internal' };
  }

  if (isInternalScope(scope, compiledPolicy.internalScopes) && releaseImpact !== 'user') {
    return { hash, subject, type, scope, category: 'internal' };
  }

  if (type === 'feat') {
    return { hash, subject, type, scope, category: 'feat' };
  }

  if (compiledPolicy.userFacingTypes.has(type) || releaseImpact === 'user') {
    const category = matchesSecurityAdvisory(subject, body, securityImpact, compiledPolicy) ? 'security' : 'fix';
    return { hash, subject, type, scope, category };
  }

  return { hash, subject, type, scope, category: 'unconventional' };
}

/**
 * Classifies one git commit against Conventional Commits 1.0.0 and PKGSTEWARD_DEFAULTS.releasePolicy.
 */
export function classifyCommit(commit, policy = PKGSTEWARD_DEFAULTS.releasePolicy) {
  return classifyCommitWithContext(commit, compilePolicyContext(policy));
}

function buildGates({ targetChannel, bumpKind, targetVersion, policy }) {
  const gates = [
    'Verify CI is green across Windows, Linux, and macOS workflows',
    'Confirm explicit owner approval before bumping, tagging, or publishing',
    'Update package manifests with pnpm version:sync and add dated CHANGELOG.md notes',
    'Run pnpm pack:verify after pnpm build to verify tarball cleanliness and notices',
  ];
  if (targetChannel === 'rc') {
    gates.unshift(`Enforce RC code freeze: allow only critical/security fixes during >= ${policy.rcSoakDays}-day soak`);
  }
  if (bumpKind === 'ga-promotion' || bumpKind === 'channel-promotion-rc') {
    gates.push(`Verify ${targetVersion} milestone sign-off and cross-OS stability checklist`);
  }
  return gates;
}

function makeDecision(base) {
  return {
    action: base.action,
    currentVersion: base.currentVersion,
    recommendedVersion: base.recommendedVersion ?? null,
    channel: base.channel,
    targetChannel: base.targetChannel,
    npmDistTag: base.npmDistTag ?? null,
    bumpKind: base.bumpKind,
    baselineTag: base.baselineTag ?? null,
    daysSinceLastTag: base.daysSinceLastTag,
    counts: base.counts,
    reasons: base.reasons,
    gates: base.gates ?? [],
    commits: base.commits,
  };
}

function handlePromotion({
  parsed,
  promoteTarget,
  daysSinceLastTag,
  counts,
  commits,
  baselineTag,
  waveComplete,
  policy,
  rankMap,
}) {
  const currentRank = rankMap[parsed.channel] ?? 0;
  const targetRank = rankMap[promoteTarget] ?? 0;
  if (!targetRank || targetRank <= currentRank) {
    throw new Error(`Cannot promote version ${parsed.raw} (channel=${parsed.channel}) to ${promoteTarget}.`);
  }

  const distTags = policy.npmDistTags ?? {};
  const shared = {
    currentVersion: parsed.raw,
    channel: parsed.channel,
    baselineTag,
    daysSinceLastTag,
    counts,
    commits,
  };

  if (promoteTarget === 'beta') {
    let nextMajor = parsed.major;
    let nextMinor = parsed.minor;
    let nextPatch = parsed.patch;
    if (counts.breaking > 0) {
      if (parsed.major === 0) {
        nextMinor += 1;
      } else {
        nextMajor += 1;
        nextMinor = 0;
      }
      nextPatch = 0;
    } else if (counts.feat > 0 && !waveComplete) {
      nextMinor += 1;
      nextPatch = 0;
    }
    const recommendedVersion = `${nextMajor}.${nextMinor}.${nextPatch}-beta.1`;
    return makeDecision({
      ...shared,
      action: 'RECOMMEND',
      recommendedVersion,
      targetChannel: 'beta',
      npmDistTag: distTags.beta ?? 'beta',
      bumpKind: 'channel-promotion-beta',
      reasons: [`Promoting ${parsed.channel} line to ${recommendedVersion} beta channel.`],
      gates: buildGates({ targetChannel: 'beta', bumpKind: 'channel-promotion-beta', targetVersion: recommendedVersion, policy }),
    });
  }

  if (promoteTarget === 'rc') {
    let nextMajor = parsed.major;
    let nextMinor = parsed.minor;
    let nextPatch = parsed.patch;
    if (parsed.major === 0) {
      nextMajor = 1;
      nextMinor = 0;
      nextPatch = 0;
    } else if (counts.breaking > 0) {
      nextMajor += 1;
      nextMinor = 0;
      nextPatch = 0;
    } else if (counts.feat > 0 && !waveComplete) {
      nextMinor += 1;
      nextPatch = 0;
    }
    const recommendedVersion = `${nextMajor}.${nextMinor}.${nextPatch}-rc.1`;
    return makeDecision({
      ...shared,
      action: 'RECOMMEND',
      recommendedVersion,
      targetChannel: 'rc',
      npmDistTag: distTags.rc ?? 'rc',
      bumpKind: 'channel-promotion-rc',
      reasons: [`Promoting ${parsed.raw} to release candidate ${recommendedVersion} under code freeze.`],
      gates: buildGates({ targetChannel: 'rc', bumpKind: 'channel-promotion-rc', targetVersion: recommendedVersion, policy }),
    });
  }

  if (promoteTarget === 'stable') {
    if (parsed.channel !== 'rc') {
      return makeDecision({
        ...shared,
        action: 'BLOCK',
        targetChannel: 'stable',
        bumpKind: 'blocked',
        reasons: [
          `Cannot promote directly from ${parsed.channel} (${parsed.raw}) to stable GA without a release candidate soak.`,
          `Run with "--promote rc" first and soak for >= ${policy.rcSoakDays} days with 0 regressions.`,
        ],
        gates: ['Promote to rc channel first before attempting stable GA promotion'],
      });
    }

    if (counts.breaking > 0 || counts.feat > 0) {
      return makeDecision({
        ...shared,
        action: 'BLOCK',
        targetChannel: 'stable',
        bumpKind: 'blocked',
        reasons: [
          `RC code freeze violation: found ${counts.breaking} breaking and ${counts.feat} feature commits since ${baselineTag ?? parsed.raw}.`,
          'Revert or defer feature/breaking changes before promoting RC to stable.',
        ],
      });
    }

    if (counts.security > 0 || counts.fix > 0) {
      const nextRc = `${parsed.major}.${parsed.minor}.${parsed.patch}-rc.${(parsed.prereleaseNumber ?? 0) + 1}`;
      return makeDecision({
        ...shared,
        action: 'RECOMMEND',
        recommendedVersion: nextRc,
        targetChannel: 'rc',
        npmDistTag: distTags.rc ?? 'rc',
        bumpKind: 'rc-stabilization',
        reasons: [
          `Found ${counts.security + counts.fix} unsoaked fix(es) during RC; cut ${nextRc} and restart the ${policy.rcSoakDays}-day soak before GA.`,
        ],
        gates: buildGates({ targetChannel: 'rc', bumpKind: 'rc-stabilization', targetVersion: nextRc, policy }),
      });
    }

    if (daysSinceLastTag === null || daysSinceLastTag < policy.rcSoakDays) {
      return makeDecision({
        ...shared,
        action: 'HOLD',
        targetChannel: 'rc',
        bumpKind: 'none',
        reasons: [
          `RC soak window incomplete (${daysSinceLastTag ?? 0}/${policy.rcSoakDays} days elapsed with 0 regressions).`,
        ],
      });
    }

    const gaVersion = `${parsed.major}.${parsed.minor}.${parsed.patch}`;
    return makeDecision({
      ...shared,
      action: 'RECOMMEND',
      recommendedVersion: gaVersion,
      targetChannel: 'stable',
      npmDistTag: distTags.stable ?? 'latest',
      bumpKind: 'ga-promotion',
      reasons: [
        `RC soak complete (${daysSinceLastTag}/${policy.rcSoakDays} days, 0 regressions); ready to promote to stable ${gaVersion}.`,
      ],
      gates: buildGates({ targetChannel: 'stable', bumpKind: 'ga-promotion', targetVersion: gaVersion, policy }),
    });
  }

  throw new Error(
    `Direct promotion to intermediate prerelease "${promoteTarget}" is unsupported via --promote.`,
  );
}

/**
 * Computes an enterprise release recommendation (`HOLD`, `RECOMMEND`, or `BLOCK`) from commits and tag age.
 */
export function recommendRelease({
  currentVersion,
  commits = [],
  lastTagDate = null,
  now = new Date(),
  promote = null,
  waveComplete = false,
  expediteSecurity = false,
  baselineTag = null,
  policy = PKGSTEWARD_DEFAULTS.releasePolicy,
}) {
  const { prereleaseChannels, channelSet, rankMap } = getChannelConfig(policy);
  const parsed = parseSemver(currentVersion, policy);
  if (parsed.prerelease !== null && (!channelSet.has(parsed.channel) || parsed.prereleaseNumber === null)) {
    throw new Error(
      `Unsupported prerelease channel in "${parsed.raw}". Supported channels: ${prereleaseChannels.join(', ')}.`,
    );
  }

  const nowDate = parseStrictTimestamp(now, 'reference');
  const tagDate = parseStrictTimestamp(lastTagDate, 'lastTagDate', { allowNull: true });
  const daysSinceLastTag = tagDate
    ? Math.max(0, Math.floor((nowDate.getTime() - tagDate.getTime()) / 86400000))
    : null;

  const compiledPolicy = compilePolicyContext(policy);
  const classified = commits.map((c) => classifyCommitWithContext(c, compiledPolicy));
  const counts = {
    total: classified.length,
    breaking: 0,
    security: 0,
    feat: 0,
    fix: 0,
    internal: 0,
    unconventional: 0,
  };
  for (const item of classified) {
    counts[item.category] += 1;
  }

  const promoteTargets = new Set([...prereleaseChannels, 'stable']);
  if (promote !== null && promote !== undefined) {
    const normalizedPromote = String(promote).trim().toLowerCase();
    if (!promoteTargets.has(normalizedPromote)) {
      throw new Error(
        `Unsupported --promote channel "${promote}". Expected: ${[...promoteTargets].join(', ')}.`,
      );
    }
    return handlePromotion({
      parsed,
      promoteTarget: normalizedPromote,
      daysSinceLastTag,
      counts,
      commits: classified,
      baselineTag,
      waveComplete,
      policy,
      rankMap,
    });
  }

  const distTags = policy.npmDistTags ?? {};
  const shared = {
    currentVersion: parsed.raw,
    channel: parsed.channel,
    baselineTag,
    daysSinceLastTag,
    counts,
    commits: classified,
  };

  if (parsed.channel === 'rc') {
    if (counts.breaking > 0 || counts.feat > 0) {
      return makeDecision({
        ...shared,
        action: 'BLOCK',
        targetChannel: 'rc',
        bumpKind: 'blocked',
        reasons: [
          `RC code freeze violation: ${counts.breaking} breaking and ${counts.feat} feature commits found on rc line.`,
        ],
      });
    }
    if (counts.security > 0 || counts.fix > 0) {
      const nextVer = `${parsed.major}.${parsed.minor}.${parsed.patch}-rc.${(parsed.prereleaseNumber ?? 0) + 1}`;
      return makeDecision({
        ...shared,
        action: 'RECOMMEND',
        recommendedVersion: nextVer,
        targetChannel: 'rc',
        npmDistTag: distTags.rc ?? 'rc',
        bumpKind: 'rc-stabilization',
        reasons: [
          counts.security > 0
            ? `Expedited RC stabilization: ${counts.security} runtime security fix(es) detected.`
            : `RC stabilization: ${counts.fix} bug fix(es) queued; cut ${nextVer} and reset soak timer.`,
        ],
        gates: buildGates({ targetChannel: 'rc', bumpKind: 'rc-stabilization', targetVersion: nextVer, policy }),
      });
    }
    if (daysSinceLastTag !== null && daysSinceLastTag >= policy.rcSoakDays) {
      const gaVer = `${parsed.major}.${parsed.minor}.${parsed.patch}`;
      return makeDecision({
        ...shared,
        action: 'RECOMMEND',
        recommendedVersion: gaVer,
        targetChannel: 'stable',
        npmDistTag: distTags.stable ?? 'latest',
        bumpKind: 'ga-promotion',
        reasons: [
          `RC soak window complete (${daysSinceLastTag}/${policy.rcSoakDays} days, 0 regressions); ready for stable GA ${gaVer}.`,
        ],
        gates: buildGates({ targetChannel: 'stable', bumpKind: 'ga-promotion', targetVersion: gaVer, policy }),
      });
    }
    return makeDecision({
      ...shared,
      action: 'HOLD',
      targetChannel: 'rc',
      bumpKind: 'none',
      reasons: [
        `RC line holding steady (${daysSinceLastTag ?? 0}/${policy.rcSoakDays} soak days elapsed, 0 regressions).`,
      ],
    });
  }

  if (channelSet.has(parsed.channel)) {
    const distTag = distTags[parsed.channel] ?? parsed.channel;
    const nextPrerelease = `${parsed.major}.${parsed.minor}.${parsed.patch}-${parsed.channel}.${(parsed.prereleaseNumber ?? 0) + 1}`;

    if (counts.breaking > 0) {
      const recommendedVersion =
        parsed.major === 0
          ? `0.${parsed.minor + 1}.0-${parsed.channel}.1`
          : `${parsed.major + 1}.0.0-${parsed.channel}.1`;
      const bumpKind = parsed.major === 0 ? 'preminor-breaking' : 'premajor-breaking';
      return makeDecision({
        ...shared,
        action: 'RECOMMEND',
        recommendedVersion,
        targetChannel: parsed.channel,
        npmDistTag: distTag,
        bumpKind,
        reasons: [
          parsed.major === 0
            ? `Breaking change(s) (${counts.breaking}) in 0.x advance minor prerelease line to ${recommendedVersion}.`
            : `Breaking change(s) (${counts.breaking}) advance major prerelease line to ${recommendedVersion}.`,
        ],
        gates: buildGates({ targetChannel: parsed.channel, bumpKind, targetVersion: recommendedVersion, policy }),
      });
    }
    if (counts.feat > 0) {
      const nextMinorPrerelease = `${parsed.major}.${parsed.minor + 1}.0-${parsed.channel}.1`;
      const recommendedVersion = waveComplete ? nextPrerelease : nextMinorPrerelease;
      const bumpKind = waveComplete ? 'prerelease-wave' : 'preminor-feature';
      return makeDecision({
        ...shared,
        action: 'RECOMMEND',
        recommendedVersion,
        targetChannel: parsed.channel,
        npmDistTag: distTag,
        bumpKind,
        reasons: [
          waveComplete
            ? `Completed milestone wave (${counts.feat} feat) increments ${parsed.channel} build cleanly.`
            : `${counts.feat} new user-facing feature(s) advance prerelease line to ${nextMinorPrerelease}.`,
        ],
        gates: buildGates({ targetChannel: parsed.channel, bumpKind, targetVersion: recommendedVersion, policy }),
      });
    }
    if (counts.security > 0 || (expediteSecurity && counts.fix > 0)) {
      return makeDecision({
        ...shared,
        action: 'RECOMMEND',
        recommendedVersion: nextPrerelease,
        targetChannel: parsed.channel,
        npmDistTag: distTag,
        bumpKind: 'prerelease-security',
        reasons: [
          counts.security > 0
            ? `Expedited release: ${counts.security} high/critical runtime security advisory fix(es) detected.`
            : `Expedited release requested via --expedite-security for ${counts.fix} user-facing fix(es).`,
        ],
        gates: buildGates({ targetChannel: parsed.channel, bumpKind: 'prerelease-security', targetVersion: nextPrerelease, policy }),
      });
    }
    if (counts.fix >= policy.batchFixThreshold) {
      return makeDecision({
        ...shared,
        action: 'RECOMMEND',
        recommendedVersion: nextPrerelease,
        targetChannel: parsed.channel,
        npmDistTag: distTag,
        bumpKind: 'prerelease-fix-batch',
        reasons: [
          `Fix batch threshold reached (${counts.fix}/${policy.batchFixThreshold} user-facing fixes since baseline).`,
        ],
        gates: buildGates({ targetChannel: parsed.channel, bumpKind: 'prerelease-fix-batch', targetVersion: nextPrerelease, policy }),
      });
    }
    if (counts.fix >= 1 && daysSinceLastTag !== null && daysSinceLastTag >= policy.releaseTrainDays) {
      return makeDecision({
        ...shared,
        action: 'RECOMMEND',
        recommendedVersion: nextPrerelease,
        targetChannel: parsed.channel,
        npmDistTag: distTag,
        bumpKind: 'prerelease-train',
        reasons: [
          `Weekly release train ready (${counts.fix} user-facing fix(es), ${daysSinceLastTag}/${policy.releaseTrainDays} days since baseline).`,
        ],
        gates: buildGates({ targetChannel: parsed.channel, bumpKind: 'prerelease-train', targetVersion: nextPrerelease, policy }),
      });
    }
    return makeDecision({
      ...shared,
      action: 'HOLD',
      targetChannel: parsed.channel,
      bumpKind: 'none',
      reasons: [
        counts.fix === 0
          ? `Only internal/unclassified commits (${counts.internal} internal, ${counts.unconventional} unconventional); keep holding on ${parsed.raw}.`
          : `Holding on ${parsed.raw}: ${counts.fix}/${policy.batchFixThreshold} user-facing fixes queued, ${daysSinceLastTag ?? '?'}/${policy.releaseTrainDays} days since baseline, 0 expedited CVEs.`,
      ],
    });
  }

  // Stable >= 1.0.0 OR 0.x non-prerelease
  const targetChannel = parsed.channel;
  const stableDistTag = distTags.stable ?? 'latest';

  if (counts.breaking > 0) {
    if (parsed.major >= 1) {
      const nextRc = `${parsed.major + 1}.0.0-rc.1`;
      return makeDecision({
        ...shared,
        action: 'RECOMMEND',
        recommendedVersion: nextRc,
        targetChannel: 'rc',
        npmDistTag: distTags.rc ?? 'rc',
        bumpKind: 'major-rc',
        reasons: [`${counts.breaking} breaking change(s) require entering ${nextRc} RC soak before major GA.`],
        gates: buildGates({ targetChannel: 'rc', bumpKind: 'major-rc', targetVersion: nextRc, policy }),
      });
    }
    const next0x = `0.${parsed.minor + 1}.0`;
    return makeDecision({
      ...shared,
      action: 'RECOMMEND',
      recommendedVersion: next0x,
      targetChannel: 'stable',
      npmDistTag: stableDistTag,
      bumpKind: 'minor-breaking',
      reasons: [`${counts.breaking} breaking change(s) in 0.x increment minor version to ${next0x}.`],
      gates: buildGates({ targetChannel: 'stable', bumpKind: 'minor-breaking', targetVersion: next0x, policy }),
    });
  }

  if (counts.feat > 0) {
    const nextMinor = `${parsed.major}.${parsed.minor + 1}.0`;
    return makeDecision({
      ...shared,
      action: 'RECOMMEND',
      recommendedVersion: nextMinor,
      targetChannel,
      npmDistTag: stableDistTag,
      bumpKind: 'minor',
      reasons: [`${counts.feat} backwards-compatible feature(s) trigger minor bump to ${nextMinor}.`],
      gates: buildGates({ targetChannel, bumpKind: 'minor', targetVersion: nextMinor, policy }),
    });
  }

  if (counts.security > 0 || (expediteSecurity && counts.fix > 0)) {
    const nextPatch = `${parsed.major}.${parsed.minor}.${parsed.patch + 1}`;
    return makeDecision({
      ...shared,
      action: 'RECOMMEND',
      recommendedVersion: nextPatch,
      targetChannel,
      npmDistTag: stableDistTag,
      bumpKind: 'patch-security',
      reasons: [
        counts.security > 0
          ? `Expedited patch: ${counts.security} runtime security advisory fix(es) detected.`
          : `Expedited patch requested via --expedite-security for ${counts.fix} user-facing fix(es).`,
      ],
      gates: buildGates({ targetChannel, bumpKind: 'patch-security', targetVersion: nextPatch, policy }),
    });
  }

  if (
    counts.fix >= policy.batchFixThreshold ||
    (counts.fix >= 1 && daysSinceLastTag !== null && daysSinceLastTag >= policy.releaseTrainDays)
  ) {
    const nextPatch = `${parsed.major}.${parsed.minor}.${parsed.patch + 1}`;
    const bumpKind = counts.fix >= policy.batchFixThreshold ? 'patch-batch' : 'patch-train';
    return makeDecision({
      ...shared,
      action: 'RECOMMEND',
      recommendedVersion: nextPatch,
      targetChannel,
      npmDistTag: stableDistTag,
      bumpKind,
      reasons: [
        bumpKind === 'patch-batch'
          ? `Fix batch threshold reached (${counts.fix}/${policy.batchFixThreshold} fixes); bump patch to ${nextPatch}.`
          : `Weekly release train ready (${counts.fix} fix(es), ${daysSinceLastTag}/${policy.releaseTrainDays}d); bump patch to ${nextPatch}.`,
      ],
      gates: buildGates({ targetChannel, bumpKind, targetVersion: nextPatch, policy }),
    });
  }

  return makeDecision({
    ...shared,
    action: 'HOLD',
    targetChannel,
    bumpKind: 'none',
    reasons: [
      counts.fix === 0
        ? `Only internal/unclassified commits (${counts.internal} internal, ${counts.unconventional} unconventional); keep holding on ${parsed.raw}.`
        : `Holding on ${parsed.raw}: ${counts.fix}/${policy.batchFixThreshold} fixes queued, ${daysSinceLastTag ?? '?'}/${policy.releaseTrainDays} days elapsed, 0 expedited CVEs.`,
    ],
  });
}

function validateGitRef(ref, label) {
  if (typeof ref !== 'string') {
    throw new Error(`Invalid ${label} git ref: ${JSON.stringify(ref)}`);
  }
  const trimmed = ref.trim();
  if (!trimmed || trimmed.startsWith('-') || /[\s\x00-\x1f\x7f]/.test(trimmed) || trimmed.includes('..')) {
    throw new Error(`Invalid or unsafe ${label} git ref: ${JSON.stringify(ref)}`);
  }
  return trimmed;
}

function runGit(rootDir, args) {
  return execFileSync('git', args, {
    cwd: rootDir,
    encoding: 'utf8',
    shell: false,
  });
}

/**
 * Collects the baseline release tag, tag creation timestamp, and non-merge commit list from git.
 */
export function collectGitReleaseContext({
  rootDir = ROOT_DIR,
  fromRef = null,
  toRef = 'HEAD',
  policy = PKGSTEWARD_DEFAULTS.releasePolicy,
} = {}) {
  const safeToRef = validateGitRef(toRef, 'toRef');
  let baselineTag = fromRef !== null && fromRef !== undefined ? validateGitRef(fromRef, 'fromRef') : null;

  if (!baselineTag) {
    const rawTags = runGit(rootDir, ['tag', `--merged=${safeToRef}`, '--list', 'v*']);
    const parsedTags = rawTags
      .split(/\r?\n/)
      .map((tag) => tag.trim())
      .filter(Boolean)
      .map((tag) => {
        try {
          return { tag, parsed: parseSemver(tag, policy) };
        } catch {
          return null;
        }
      })
      .filter(Boolean)
      .sort((a, b) => compareSemver(b.parsed.raw, a.parsed.raw));

    baselineTag = parsedTags[0]?.tag ?? null;
  }

  let lastTagDate = null;
  if (baselineTag) {
    const tagCreatorDate = runGit(rootDir, [
      'for-each-ref',
      '--format=%(creatordate:iso-strict)',
      `refs/tags/${baselineTag}`,
    ]).trim();
    lastTagDate =
      tagCreatorDate || runGit(rootDir, ['log', '-1', '--format=%cI', baselineTag, '--']).trim() || null;
  }

  const range = baselineTag ? `${baselineTag}..${safeToRef}` : safeToRef;
  const rawLog = runGit(rootDir, ['log', '--no-merges', '--format=%H%x1f%s%x1f%b%x1e', range, '--']);
  const commits = rawLog
    .split('\x1e')
    .map((entry) => entry.replace(/^\r?\n+|\r?\n+$/g, ''))
    .filter(Boolean)
    .map((entry) => {
      const [hash = '', subject = '', body = ''] = entry.split('\x1f');
      return { hash, subject, body };
    });

  return { baselineTag, lastTagDate, commits };
}

/**
 * Formats a recommendation decision object into a readable CLI summary.
 */
export function formatRecommendationText(result) {
  const ageLabel = result.daysSinceLastTag === null ? 'unknown age' : `${result.daysSinceLastTag}d ago`;
  const baselineText = result.baselineTag ? `${result.baselineTag} (${ageLabel})` : 'no reachable SemVer tag';
  const lines = [
    `PkgSteward Version Advisor`,
    `Current version : ${result.currentVersion} (${result.channel})`,
    `Baseline tag    : ${baselineText}`,
    `Commit summary  : total=${result.counts.total} (breaking=${result.counts.breaking}, security=${result.counts.security}, feat=${result.counts.feat}, fix=${result.counts.fix}, internal=${result.counts.internal}, unconventional=${result.counts.unconventional})`,
    result.action === 'RECOMMEND'
      ? `Decision        : RECOMMEND ${result.recommendedVersion} (npm --tag ${result.npmDistTag}) [${result.bumpKind}]`
      : `Decision        : ${result.action} (keep ${result.currentVersion})`,
    `Rationale:`,
    ...result.reasons.map((r) => `  - ${r}`),
  ];

  if (result.gates.length > 0) {
    lines.push('Release Gates (owner confirmation required):');
    for (const gate of result.gates) {
      lines.push(`  - [ ] ${gate}`);
    }
  }
  return lines.join('\n');
}

function parseCliArgs(argv) {
  const opts = {
    rootDir: ROOT_DIR,
    fromRef: null,
    toRef: 'HEAD',
    now: new Date(),
    promote: null,
    waveComplete: false,
    expediteSecurity: false,
    json: false,
    help: false,
  };

  const valueFlags = new Set(['--root', '--from', '--to', '--now', '--promote']);

  for (let i = 0; i < argv.length; i += 1) {
    const rawArg = argv[i];
    if (rawArg === '--') {
      continue;
    }

    const eqIndex = rawArg.indexOf('=');
    const flag = eqIndex !== -1 ? rawArg.slice(0, eqIndex) : rawArg;
    const inlineValue = eqIndex !== -1 ? rawArg.slice(eqIndex + 1) : null;

    if (flag === '--json' && inlineValue === null) {
      opts.json = true;
    } else if (flag === '--wave-complete' && inlineValue === null) {
      opts.waveComplete = true;
    } else if (flag === '--expedite-security' && inlineValue === null) {
      opts.expediteSecurity = true;
    } else if ((flag === '--help' || flag === '-h') && inlineValue === null) {
      opts.help = true;
    } else if (valueFlags.has(flag)) {
      let value = inlineValue;
      if (value === null) {
        value = argv[i + 1];
        if (!value || value.startsWith('--')) {
          throw new Error(`Option ${flag} requires a value.`);
        }
        i += 1;
      } else if (!value) {
        throw new Error(`Option ${flag} requires a non-empty value.`);
      }
      if (flag === '--root') opts.rootDir = resolve(value);
      else if (flag === '--from') opts.fromRef = validateGitRef(value, 'fromRef');
      else if (flag === '--to') opts.toRef = validateGitRef(value, 'toRef');
      else if (flag === '--now') opts.now = value;
      else if (flag === '--promote') opts.promote = value;
    } else {
      throw new Error(`Unknown option "${rawArg}". Run with --help for usage.`);
    }
  }
  return opts;
}

function printHelp() {
  console.log(
    [
      'Usage: pnpm version:recommend [-- <options>]',
      '',
      'Inspect commits since the latest reachable SemVer tag and output HOLD, RECOMMEND, or BLOCK.',
      '',
      'Options:',
      '  --json                 Output machine-readable JSON',
      '  --from <ref>           Compare starting from a specific git tag/ref',
      '  --to <ref>             Compare up to target ref (default: HEAD)',
      '  --now <iso-date>       Override evaluation timestamp for release-train / RC soak checks',
      '  --promote <channel>    Evaluate channel promotion (beta | rc | stable)',
      '  --wave-complete        Keep current minor line and bump prerelease counter when closing a milestone wave',
      '  --expedite-security    Force expedited release when >= 1 user-facing fix exists',
      '  --root <dir>           Evaluate another repository root (for testing)',
      '  -h, --help             Show this help message',
    ].join('\n'),
  );
}

function runCli(argv = process.argv.slice(2)) {
  const opts = parseCliArgs(argv);
  if (opts.help) {
    printHelp();
    return 0;
  }

  const currentVersion = readRootPackageVersion(opts.rootDir);
  const { baselineTag, lastTagDate, commits } = collectGitReleaseContext({
    rootDir: opts.rootDir,
    fromRef: opts.fromRef,
    toRef: opts.toRef,
  });

  const decision = recommendRelease({
    currentVersion,
    commits,
    lastTagDate,
    now: opts.now,
    promote: opts.promote,
    waveComplete: opts.waveComplete,
    expediteSecurity: opts.expediteSecurity,
    baselineTag,
  });

  if (opts.json) {
    console.log(JSON.stringify(decision, null, 2));
  } else {
    console.log(formatRecommendationText(decision));
  }

  return decision.action === 'BLOCK' ? 2 : 0;
}

function normalizeEntryPath(filePath) {
  try {
    return realpathSync(filePath);
  } catch {
    return resolve(filePath);
  }
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  (process.platform === 'win32'
    ? normalizeEntryPath(process.argv[1]).toLowerCase() === normalizeEntryPath(fileURLToPath(import.meta.url)).toLowerCase()
    : normalizeEntryPath(process.argv[1]) === normalizeEntryPath(fileURLToPath(import.meta.url)));

if (isEntrypoint) {
  try {
    process.exitCode = runCli();
  } catch (error) {
    console.error(`[version:recommend] ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
