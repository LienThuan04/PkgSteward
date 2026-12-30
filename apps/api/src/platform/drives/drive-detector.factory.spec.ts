jest.mock('execa', () => ({ execa: jest.fn() }));

import { InternalServerException } from '@/common/exceptions/app.exception';
import { createDriveDetector } from '@/platform/drives/drive-detector.factory';
import { UnsupportedDriveDetector } from '@/platform/drives/unsupported-drive-detector';
import { PosixDriveDetector } from '@/platform/posix/posix-drive-detector';
import { WindowsDriveDetector } from '@/platform/windows/windows-drive-detector';

describe('createDriveDetector', () => {
  it('uses PowerShell CIM on Windows', () =>
    expect(createDriveDetector('win32')).toBeInstanceOf(WindowsDriveDetector));

  it.each(['linux', 'darwin'] as const)(
    'uses PosixDriveDetector on %s',
    (platform) => {
      expect(createDriveDetector(platform)).toBeInstanceOf(PosixDriveDetector);
    },
  );

  it('uses UnsupportedDriveDetector on other non-POSIX/non-Windows platforms', () =>
    expect(createDriveDetector('freebsd')).toBeInstanceOf(
      UnsupportedDriveDetector,
    ));

  it('fails clearly only when drives are requested on unsupported platforms', async () => {
    const error = await createDriveDetector('freebsd')
      .listFixedDrives()
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(InternalServerException);
    expect((error as Error).message).toMatch(
      /only supported on Windows, macOS, and Linux.*freebsd/,
    );
  });
});
