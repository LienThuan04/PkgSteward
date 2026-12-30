import { execa } from 'execa';
import { readdir, readFile, readlink } from 'node:fs/promises';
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
const LINUX_DEFAULT_CLK_TCK = 100;
const LINUX_PROC_CONCURRENCY = 32;
const LINUX_CMDLINE_MAX_CHARS = 32_768;

export interface ILinuxProcFs {
  readdir(dirPath: string): Promise<string[]>;
  readFile(filePath: string, encoding: 'utf8'): Promise<string | Buffer>;
  readlink(linkPath: string): Promise<string>;
}

export interface ILinuxProcSnapshotDeps {
  procFs?: ILinuxProcFs;
  clockTicksPerSec?: number;
}

const DEFAULT_LINUX_PROC_FS: ILinuxProcFs = {
  readdir: (dirPath) => readdir(dirPath),
  readFile: (filePath, encoding) => readFile(filePath, encoding),
  readlink: (linkPath) => readlink(linkPath),
};

export interface IParsedLinuxProcStat {
  pid: number;
  parentPid: number;
  name: string;
  creationTime: string;
}

/** Extracts kernel boot epoch seconds (`btime`) from `/proc/stat`. */
export function parseLinuxProcBtime(statContent: string): number | null {
  for (const rawLine of String(statContent).split(/\r?\n/)) {
    const match = /^btime\s+(\d+)\s*$/.exec(rawLine.trim());
    if (!match) continue;
    const value = Number(match[1]);
    if (Number.isSafeInteger(value) && value >= 0) {
      return value;
    }
  }
  return null;
}

/** Parses one Linux `/proc/<pid>/stat` row while handling spaces and nested parens in `comm`. */
export function parseLinuxProcStat(
  statContent: string,
  btimeSeconds: number,
  clockTicksPerSec = LINUX_DEFAULT_CLK_TCK,
): IParsedLinuxProcStat | null {
  if (
    !Number.isSafeInteger(btimeSeconds) ||
    btimeSeconds < 0 ||
    !Number.isFinite(clockTicksPerSec) ||
    clockTicksPerSec <= 0
  ) {
    return null;
  }
  const line = String(statContent).trim();
  const firstParen = line.indexOf('(');
  const lastParen = line.lastIndexOf(')');
  if (firstParen <= 0 || lastParen <= firstParen) return null;

  const pid = Number(line.slice(0, firstParen).trim());
  if (!Number.isSafeInteger(pid) || pid <= 0) return null;

  const name = line.slice(firstParen + 1, lastParen);
  const rest = line
    .slice(lastParen + 1)
    .trim()
    .split(/\s+/);
  if (rest.length <= 19) return null;

  const state = rest[0];
  if (state === 'Z' || state === 'X' || state === 'x') {
    return null;
  }

  const parentPid = Number(rest[1]);
  const startTicks = Number(rest[19]);
  if (
    !Number.isSafeInteger(parentPid) ||
    parentPid < 0 ||
    !Number.isFinite(startTicks) ||
    startTicks < 0
  ) {
    return null;
  }

  const creationMs = Math.round(
    (btimeSeconds + startTicks / clockTicksPerSec) * 1000,
  );
  const date = new Date(creationMs);
  if (!Number.isFinite(date.getTime())) return null;

  return {
    pid,
    parentPid,
    name,
    creationTime: date.toISOString(),
  };
}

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
  private readonly procFs: ILinuxProcFs;
  private readonly clockTicksPerSec: number;

  constructor(
    private readonly env: Readonly<
      Record<string, string | undefined>
    > = process.env,
    private readonly platform: NodeJS.Platform = process.platform,
    procDeps: ILinuxProcSnapshotDeps = {},
  ) {
    this.procFs = procDeps.procFs ?? DEFAULT_LINUX_PROC_FS;
    this.clockTicksPerSec =
      typeof procDeps.clockTicksPerSec === 'number' &&
      Number.isFinite(procDeps.clockTicksPerSec) &&
      procDeps.clockTicksPerSec > 0
        ? procDeps.clockTicksPerSec
        : LINUX_DEFAULT_CLK_TCK;
  }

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
      if (timedOut) {
        return { status: 'unknown', reason: 'timeout' };
      }
      if (this.platform === 'linux') {
        return this.captureLinuxProc(boundedTimeout);
      }
      return { status: 'unknown', reason: 'failed' };
    }

    if (Buffer.byteLength(stdout) > POSIX_PROCESS_SNAPSHOT_MAX_BYTES) {
      return { status: 'unknown', reason: 'overflow' };
    }

    const parsed = parsePosixPsOutput(stdout);
    if (parsed.status === 'error') {
      if (this.platform === 'linux' && parsed.reason === 'bad_output') {
        return this.captureLinuxProc(boundedTimeout);
      }
      return { status: 'unknown', reason: parsed.reason };
    }
    return { status: 'ok', processes: parsed.processes };
  }

  private async captureLinuxProc(
    timeoutMs: number,
  ): Promise<ProcessSnapshotResult> {
    const deadlineMs = Date.now() + timeoutMs;
    try {
      const entries = await this.procFs.readdir('/proc');
      const pidNames = entries.filter((entry) => /^\d+$/.test(entry));
      if (pidNames.length > POSIX_PROCESS_SNAPSHOT_MAX_ENTRIES) {
        return { status: 'unknown', reason: 'overflow' };
      }

      const statRaw = await this.procFs.readFile('/proc/stat', 'utf8');
      const statText = Buffer.isBuffer(statRaw)
        ? statRaw.toString('utf8')
        : String(statRaw);
      const btime = parseLinuxProcBtime(statText);
      if (btime === null) {
        return { status: 'unknown', reason: 'failed' };
      }

      const processes: IProcessInfo[] = [];
      for (let i = 0; i < pidNames.length; i += LINUX_PROC_CONCURRENCY) {
        if (Date.now() > deadlineMs) {
          return { status: 'unknown', reason: 'timeout' };
        }
        const batch = pidNames.slice(i, i + LINUX_PROC_CONCURRENCY);
        const batchResults = await Promise.all(
          batch.map((pidDir) => this.readLinuxProcPid(pidDir, btime)),
        );
        for (const info of batchResults) {
          if (info) processes.push(info);
        }
      }

      return { status: 'ok', processes };
    } catch {
      return { status: 'unknown', reason: 'failed' };
    }
  }

  private async readLinuxProcPid(
    pidDir: string,
    btime: number,
  ): Promise<IProcessInfo | null> {
    try {
      const rawStat = await this.procFs.readFile(
        `/proc/${pidDir}/stat`,
        'utf8',
      );
      const statText = Buffer.isBuffer(rawStat)
        ? rawStat.toString('utf8')
        : String(rawStat);
      const parsed = parseLinuxProcStat(statText, btime, this.clockTicksPerSec);
      if (!parsed) return null;

      let commandLine: string | null = null;
      let firstArg = '';
      try {
        const rawCmd = await this.procFs.readFile(
          `/proc/${pidDir}/cmdline`,
          'utf8',
        );
        const cmdText = (
          Buffer.isBuffer(rawCmd) ? rawCmd.toString('utf8') : String(rawCmd)
        ).slice(0, LINUX_CMDLINE_MAX_CHARS);
        const args = cmdText
          .split('\0')
          .map((token) => token.trim())
          .filter(Boolean);
        if (args.length > 0) {
          firstArg = args[0];
          commandLine = args.join(' ');
        }
      } catch {
        // Processes may vanish or restrict cmdline between directory read and open.
      }

      let executablePath: string | null = null;
      try {
        const linked = (
          await this.procFs.readlink(`/proc/${pidDir}/exe`)
        ).trim();
        if (linked.startsWith('/')) {
          executablePath = linked.endsWith(' (deleted)')
            ? linked.slice(0, -' (deleted)'.length)
            : linked;
        }
      } catch {
        if (firstArg.startsWith('/')) {
          executablePath = firstArg;
        }
      }

      const rawName = parsed.name.trim()
        ? parsed.name
        : firstArg
          ? path.posix.basename(firstArg).replace(/^-/, '') || firstArg
          : '';

      return {
        pid: parsed.pid,
        name: rawName,
        executablePath,
        commandLine,
        parentPid: parsed.parentPid,
        creationTime: parsed.creationTime,
      };
    } catch {
      return null;
    }
  }
}
