import { execa } from 'execa';
import * as path from 'node:path';
import { PKGSTEWARD_DEFAULTS } from '@/config/pkgsteward-defaults';
import type {
  IProcessInfo,
  IProcessSnapshot,
  ProcessSnapshotResult,
} from '@/platform/interfaces/process-snapshot.interface';

export const POSIX_PROCESS_SNAPSHOT_TIMEOUT_MS =
  PKGSTEWARD_DEFAULTS.posixPlatform.processSnapshotTimeoutMs;
export const POSIX_PROCESS_SNAPSHOT_MAX_BYTES = 16 * 1024 * 1024;
export const POSIX_PROCESS_SNAPSHOT_MAX_ENTRIES = 100_000;

const MONTHS: Readonly<Record<string, number>> = {
  Jan: 0,
  Feb: 1,
  Mar: 2,
  Apr: 3,
  May: 4,
  Jun: 5,
  Jul: 6,
  Aug: 7,
  Sep: 8,
  Oct: 9,
  Nov: 10,
  Dec: 11,
};

// Matches GNU procps and macOS BSD `ps -ww -eo pid=,ppid=,lstart=,args=`.
const PS_LINE_REGEX =
  /^\s*(\d+)\s+(\d+)\s+[A-Z][a-z]{2}\s+([A-Z][a-z]{2})\s+(\d{1,2})\s+(\d{2}):(\d{2}):(\d{2})\s+(\d{4})\s*(.*)$/;

function parseUtcLstart(
  monthName: string,
  dayText: string,
  hourText: string,
  minuteText: string,
  secondText: string,
  yearText: string,
): string | null {
  const month = MONTHS[monthName];
  if (month === undefined) return null;
  const year = Number(yearText);
  const day = Number(dayText);
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const second = Number(secondText);
  if (day < 1 || day > 31 || hour > 23 || minute > 59 || second > 60) {
    return null;
  }
  const timestamp = Date.UTC(
    year,
    month,
    day,
    hour,
    minute,
    Math.min(second, 59),
  );
  const date = new Date(timestamp);
  if (
    !Number.isFinite(date.getTime()) ||
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return date.toISOString();
}

export function parsePosixPsOutput(
  stdout: string,
):
  | { status: 'ok'; processes: IProcessInfo[] }
  | { status: 'error'; reason: 'overflow' | 'bad_output' } {
  const nonEmptyLines = stdout
    .split(/\r?\n/)
    .filter((line) => line.trim() !== '');
  if (nonEmptyLines.length > POSIX_PROCESS_SNAPSHOT_MAX_ENTRIES) {
    return { status: 'error', reason: 'overflow' };
  }

  const processes: IProcessInfo[] = [];
  for (const line of nonEmptyLines) {
    const match = PS_LINE_REGEX.exec(line);
    if (!match) continue;
    const pid = Number(match[1]);
    const ppid = Number(match[2]);
    if (!Number.isSafeInteger(pid) || pid < 0) continue;

    const creationTime = parseUtcLstart(
      match[3],
      match[4],
      match[5],
      match[6],
      match[7],
      match[8],
    );
    const commandLine = match[9].trim() || null;
    const firstToken = (commandLine ?? '').split(/\s+/)[0] ?? '';
    const executablePath = firstToken.startsWith('/') ? firstToken : null;
    const rawName = firstToken
      ? path.posix.basename(firstToken).replace(/^-/, '') || firstToken
      : '';

    processes.push({
      pid,
      name: rawName,
      executablePath,
      commandLine,
      parentPid: Number.isSafeInteger(ppid) && ppid >= 0 ? ppid : null,
      creationTime,
    });
  }

  if (nonEmptyLines.length > 0 && processes.length === 0) {
    return { status: 'error', reason: 'bad_output' };
  }
  return { status: 'ok', processes };
}

export class PosixProcessSnapshot implements IProcessSnapshot {
  constructor(
    private readonly env: Readonly<
      Record<string, string | undefined>
    > = process.env,
  ) {}

  async capture(
    timeoutMs = POSIX_PROCESS_SNAPSHOT_TIMEOUT_MS,
  ): Promise<ProcessSnapshotResult> {
    const boundedTimeout =
      Number.isFinite(timeoutMs) && timeoutMs > 0
        ? Math.max(
            1,
            Math.min(Math.floor(timeoutMs), POSIX_PROCESS_SNAPSHOT_TIMEOUT_MS),
          )
        : POSIX_PROCESS_SNAPSHOT_TIMEOUT_MS;

    let stdout: string;
    try {
      ({ stdout } = await execa(
        'ps',
        ['-ww', '-eo', 'pid=,ppid=,lstart=,args='],
        {
          timeout: boundedTimeout,
          maxBuffer: POSIX_PROCESS_SNAPSHOT_MAX_BYTES,
          shell: false,
          preferLocal: false,
          stdin: 'ignore',
          encoding: 'utf8',
          all: false,
          verbose: 'none',
          env: {
            ...this.env,
            LC_ALL: 'C',
            LANG: 'C',
            TZ: 'UTC',
          },
        },
      ));
    } catch (error) {
      const timedOut =
        error !== null &&
        typeof error === 'object' &&
        'timedOut' in error &&
        error.timedOut === true;
      return { status: 'unknown', reason: timedOut ? 'timeout' : 'failed' };
    }

    if (Buffer.byteLength(stdout) > POSIX_PROCESS_SNAPSHOT_MAX_BYTES) {
      return { status: 'unknown', reason: 'overflow' };
    }

    const parsed = parsePosixPsOutput(stdout);
    if (parsed.status === 'error') {
      return { status: 'unknown', reason: parsed.reason };
    }
    return { status: 'ok', processes: parsed.processes };
  }
}
