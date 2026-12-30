import * as semver from 'semver';
import { PKGSTEWARD_DEFAULTS } from '@/config/pkgsteward-defaults';

export const SUPPORTED_RUNNER_MAJORS =
  PKGSTEWARD_DEFAULTS.toolchain.runnerMajors;

const RUNNER_PRERELEASE_MAJORS =
  PKGSTEWARD_DEFAULTS.toolchain.runnerPrereleaseMajors;

/** Pure installed-runner policy; pin targets apply their stricter checks too. */
export function isSupportedRunnerVersion(
  manager: string,
  version: string,
): boolean {
  if (manager !== 'npm' && manager !== 'pnpm') return false;
  const parsed = semver.parse(version);
  if (!parsed) return false;
  const canonical =
    parsed.version + (parsed.build.length ? `+${parsed.build.join('.')}` : '');
  if (canonical !== version) return false;
  const majors: readonly number[] = SUPPORTED_RUNNER_MAJORS[manager];
  const preMajors: readonly number[] = RUNNER_PRERELEASE_MAJORS[manager];
  return (
    majors.includes(parsed.major) &&
    (parsed.prerelease.length === 0 || preMajors.includes(parsed.major))
  );
}
