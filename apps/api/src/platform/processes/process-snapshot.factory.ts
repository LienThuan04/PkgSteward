import type { IProcessSnapshot } from '@/platform/interfaces/process-snapshot.interface';
import { PosixProcessSnapshot } from '@/platform/posix/posix-process-snapshot';
import { UnsupportedProcessSnapshot } from '@/platform/processes/unsupported-process-snapshot';
import { WindowsProcessSnapshot } from '@/platform/windows/windows-process-snapshot';

export const createProcessSnapshot = (
  platform: NodeJS.Platform,
): IProcessSnapshot => {
  if (platform === 'win32') return new WindowsProcessSnapshot();
  if (platform === 'linux' || platform === 'darwin') {
    return new PosixProcessSnapshot(process.env, platform);
  }
  return new UnsupportedProcessSnapshot();
};
