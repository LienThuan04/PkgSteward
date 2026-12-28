import type { IProcessSnapshot } from '@/platform/interfaces/process-snapshot.interface';
import type { IRunnerProcess } from '@/platform/interfaces/runner-process.interface';
import { createPosixRunnerProcess } from '@/platform/posix/posix-runner-process';
import { createWindowsRunnerProcess } from '@/platform/windows/windows-runner-process';

export const createRunnerProcess = (
  platform: NodeJS.Platform,
  snapshot: IProcessSnapshot,
): IRunnerProcess | null => {
  const sleep = (milliseconds: number) =>
    new Promise<void>((resolve) => setTimeout(resolve, milliseconds));

  if (platform === 'win32') {
    return createWindowsRunnerProcess({
      snapshot,
      systemRoot: process.env.SystemRoot,
      now: Date.now,
      sleep,
    });
  }
  if (platform === 'linux' || platform === 'darwin') {
    return createPosixRunnerProcess({
      snapshot,
      kill: (pid, signal) => {
        process.kill(pid, signal);
      },
      now: Date.now,
      sleep,
    });
  }
  return null;
};
