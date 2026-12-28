import type { IRecycleBin } from '@/platform/interfaces/recycle-bin.interface';
import { PosixRecycleBin } from '@/platform/posix/posix-recycle-bin';
import { UnsupportedRecycleBin } from '@/platform/recycle/unsupported-recycle-bin';
import { WindowsRecycleBin } from '@/platform/windows/windows-recycle-bin';

export const createRecycleBin = (platform: NodeJS.Platform): IRecycleBin => {
  if (platform === 'win32') return new WindowsRecycleBin();
  if (platform === 'linux' || platform === 'darwin') {
    return new PosixRecycleBin({ platform });
  }
  return new UnsupportedRecycleBin(platform);
};
