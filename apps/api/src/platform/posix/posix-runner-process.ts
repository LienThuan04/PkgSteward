import { PKGSTEWARD_DEFAULTS } from '@/config/pkgsteward-defaults';
import type { IProcessInfo } from '@/platform/interfaces/process-snapshot.interface';
import type {
  IPosixRunnerProcessDeps,
  IRunnerProcess,
  IRunnerProcessIdentity,
  RunnerIdentityResult,
  RunnerStopAttempt,
  RunnerStopOutcome,
  RunnerTreeResult,
} from '@/platform/interfaces/runner-process.interface';

const MAX_SNAPSHOT_PROCESSES = 100_000;
const POLL_INTERVAL_MS = 250;

const errnoCode = (error: unknown): string | undefined =>
  error !== null && typeof error === 'object' && 'code' in error
    ? typeof (error as { code?: unknown }).code === 'string'
      ? (error as { code: string }).code
      : undefined
    : undefined;

export function createPosixRunnerProcess(
  deps: IPosixRunnerProcessDeps,
): IRunnerProcess {
  const selfPid = deps.selfPid ?? process.pid;
  const gracePeriodMs =
    deps.gracePeriodMs ?? PKGSTEWARD_DEFAULTS.posixPlatform.processStopGraceMs;
  const verifyTimeoutMs =
    deps.verifyTimeoutMs ??
    PKGSTEWARD_DEFAULTS.posixPlatform.processVerifyTimeoutMs;

  const valid = (identity: IRunnerProcessIdentity): boolean =>
    Number.isSafeInteger(identity.pid) &&
    identity.pid > 1 &&
    identity.pid !== selfPid &&
    typeof identity.creationTime === 'string' &&
    Number.isFinite(Date.parse(identity.creationTime));

  const coherent = (identities: readonly IRunnerProcessIdentity[]): boolean => {
    const seen = new Map<number, string>();
    for (const identity of identities) {
      if (
        !valid(identity) ||
        (seen.has(identity.pid) &&
          seen.get(identity.pid) !== identity.creationTime)
      ) {
        return false;
      }
      seen.set(identity.pid, identity.creationTime);
    }
    return true;
  };

  const identityOf = (
    processInfo: IProcessInfo,
  ): IRunnerProcessIdentity | null => {
    if (typeof processInfo.creationTime !== 'string') return null;
    const identity = {
      pid: processInfo.pid,
      creationTime: processInfo.creationTime,
    };
    return valid(identity) ? identity : null;
  };

  const read = async (
    timeoutMs?: number,
  ): Promise<Map<number, IProcessInfo> | null> => {
    try {
      const result = await deps.snapshot.capture(timeoutMs);
      if (
        result.status !== 'ok' ||
        result.processes.length > MAX_SNAPSHOT_PROCESSES
      ) {
        return null;
      }
      const byPid = new Map<number, IProcessInfo>();
      for (const proc of result.processes) {
        if (byPid.has(proc.pid)) return null;
        byPid.set(proc.pid, proc);
      }
      return byPid;
    } catch {
      return null;
    }
  };

  const sendSignal = (
    targetPid: number,
    signal: NodeJS.Signals,
  ): 'ok' | 'gone' | 'failed' => {
    try {
      deps.kill(targetPid, signal);
      return 'ok';
    } catch (error) {
      if (errnoCode(error) === 'ESRCH') {
        return 'gone';
      }
      return 'failed';
    }
  };

  const signalTargetOrGroup = (
    pid: number,
    signal: NodeJS.Signals,
    preferProcessGroup: boolean,
  ): 'ok' | 'gone' | 'failed' => {
    if (preferProcessGroup) {
      const pgidResult = sendSignal(-pid, signal);
      if (pgidResult !== 'gone') return pgidResult;
    }
    return sendSignal(pid, signal);
  };

  const filterLiveMatching = (
    snapshot: Map<number, IProcessInfo>,
    identities: readonly IRunnerProcessIdentity[],
  ): { ok: true; live: IRunnerProcessIdentity[] } | { ok: false } => {
    const live: IRunnerProcessIdentity[] = [];
    for (const identity of identities) {
      const present = snapshot.get(identity.pid);
      if (!present) continue;
      if (!identityOf(present)) return { ok: false };
      if (present.creationTime === identity.creationTime) {
        live.push(identity);
      }
    }
    return { ok: true, live };
  };

  const capture = async (rootPid: number): Promise<RunnerIdentityResult> => {
    if (!Number.isSafeInteger(rootPid) || rootPid <= 1 || rootPid === selfPid) {
      return { status: 'unknown' };
    }
    const snapshot = await read();
    const processInfo = snapshot?.get(rootPid);
    const identity = processInfo ? identityOf(processInfo) : null;
    return identity ? { status: 'ok', identity } : { status: 'unknown' };
  };

  const descendants = async (
    root: IRunnerProcessIdentity,
    tracked: readonly IRunnerProcessIdentity[] = [],
  ): Promise<RunnerTreeResult> => {
    if (!coherent([root, ...tracked])) return { status: 'unknown' };
    const snapshot = await read();
    if (!snapshot) return { status: 'unknown' };

    const seeds = [root, ...tracked];
    const found = new Map<number, IRunnerProcessIdentity>();
    for (const identity of seeds) {
      const present = snapshot.get(identity.pid);
      if (present && present.creationTime !== identity.creationTime) {
        return { status: 'unknown' };
      }
      if (present && identity.pid !== root.pid) {
        found.set(identity.pid, identity);
      }
    }

    const children = new Map<number, IProcessInfo[]>();
    for (const proc of snapshot.values()) {
      if (typeof proc.parentPid !== 'number') continue;
      const group = children.get(proc.parentPid) ?? [];
      group.push(proc);
      children.set(proc.parentPid, group);
    }

    const visited = new Set(seeds.map(({ pid }) => pid));
    const queue = [...visited];
    for (let index = 0; index < queue.length; index += 1) {
      for (const proc of children.get(queue[index]) ?? []) {
        if (visited.has(proc.pid)) continue;
        const identity = identityOf(proc);
        if (!identity) return { status: 'unknown' };
        if (Date.parse(identity.creationTime) < Date.parse(root.creationTime)) {
          continue;
        }
        visited.add(proc.pid);
        found.set(proc.pid, identity);
        queue.push(proc.pid);
      }
    }
    return { status: 'ok', identities: [...found.values()] };
  };

  const stopTree = async (
    root: IRunnerProcessIdentity,
    tracked: readonly IRunnerProcessIdentity[],
  ): Promise<RunnerStopAttempt> => {
    if (!coherent([root, ...tracked])) return 'unconfirmed';

    const uniqueTargets = [
      ...new Map([root, ...tracked].map((item) => [item.pid, item])).values(),
    ];

    let snapshot = await read();
    if (!snapshot) return 'unconfirmed';
    const initialLive = filterLiveMatching(snapshot, uniqueTargets);
    if (!initialLive.ok) return 'unconfirmed';
    if (initialLive.live.length === 0) return 'attempted';

    let outcome: RunnerStopAttempt = 'attempted';
    for (const identity of initialLive.live) {
      const res = signalTargetOrGroup(
        identity.pid,
        'SIGTERM',
        identity.pid === root.pid,
      );
      if (res === 'failed') outcome = 'unconfirmed';
    }

    const graceStart = deps.now();
    let remaining: IRunnerProcessIdentity[] = initialLive.live;
    let polledInGrace = false;
    while (deps.now() - graceStart < gracePeriodMs) {
      const elapsed = deps.now() - graceStart;
      const delay = Math.min(POLL_INTERVAL_MS, gracePeriodMs - elapsed);
      if (delay > 0) {
        try {
          await deps.sleep(delay);
        } catch {
          return 'unconfirmed';
        }
      }
      polledInGrace = true;
      snapshot = await read();
      if (!snapshot) return 'unconfirmed';
      const checked = filterLiveMatching(snapshot, uniqueTargets);
      if (!checked.ok) return 'unconfirmed';
      remaining = checked.live;
      if (remaining.length === 0) {
        return outcome;
      }
    }
    if (!polledInGrace) {
      snapshot = await read();
      if (!snapshot) return 'unconfirmed';
      const checked = filterLiveMatching(snapshot, uniqueTargets);
      if (!checked.ok) return 'unconfirmed';
      remaining = checked.live;
      if (remaining.length === 0) {
        return outcome;
      }
    }

    for (const identity of remaining) {
      const res = signalTargetOrGroup(
        identity.pid,
        'SIGKILL',
        identity.pid === root.pid,
      );
      if (res === 'failed') outcome = 'unconfirmed';
    }
    return outcome;
  };

  const verifyGone = async (
    tracked: readonly IRunnerProcessIdentity[],
  ): Promise<RunnerStopOutcome> => {
    if (!tracked.length || !coherent(tracked)) return 'unconfirmed';
    const start = deps.now();
    let emptyAt: number | null = null;
    while (deps.now() - start < verifyTimeoutMs) {
      const snapshot = await read(verifyTimeoutMs - (deps.now() - start));
      if (!snapshot || deps.now() - start >= verifyTimeoutMs) {
        return 'unconfirmed';
      }
      const checked = filterLiveMatching(snapshot, tracked);
      if (!checked.ok) return 'unconfirmed';
      const empty = checked.live.length === 0;
      const now = deps.now();
      if (empty && emptyAt !== null && now - emptyAt >= POLL_INTERVAL_MS) {
        return 'verified';
      }
      emptyAt = empty ? (emptyAt ?? now) : null;
      try {
        await deps.sleep(
          Math.min(POLL_INTERVAL_MS, verifyTimeoutMs - (now - start)),
        );
      } catch {
        return 'unconfirmed';
      }
    }
    return 'unconfirmed';
  };

  return { capture, descendants, stopTree, verifyGone };
}
