import type { IDriveDetector } from '@/platform/interfaces/drive-detector.interface';
import { UnsupportedDriveDetector } from '@/platform/drives/unsupported-drive-detector';
import { PosixDriveDetector } from '@/platform/posix/posix-drive-detector';
import { WindowsDriveDetector } from '@/platform/windows/windows-drive-detector';

export const createDriveDetector = (
  platform: NodeJS.Platform,
): IDriveDetector => {
  if (platform === 'win32') return new WindowsDriveDetector();
  if (platform === 'linux' || platform === 'darwin') {
    return new PosixDriveDetector(platform);
  }
  return new UnsupportedDriveDetector(platform);
};
