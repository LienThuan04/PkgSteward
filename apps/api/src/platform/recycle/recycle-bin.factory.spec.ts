jest.mock('execa', () => ({ execa: jest.fn() }));

import { execa } from 'execa';
import { PosixRecycleBin } from '@/platform/posix/posix-recycle-bin';
import { createRecycleBin } from '@/platform/recycle/recycle-bin.factory';
import { UnsupportedRecycleBin } from '@/platform/recycle/unsupported-recycle-bin';
import { WindowsRecycleBin } from '@/platform/windows/windows-recycle-bin';

describe('createRecycleBin', () => {
  beforeEach(() => jest.clearAllMocks());

  it('selects the Windows adapter without running a command at startup', () => {
    expect(createRecycleBin('win32')).toBeInstanceOf(WindowsRecycleBin);
    expect(execa).not.toHaveBeenCalled();
  });

  it.each<NodeJS.Platform>(['linux', 'darwin'])(
    'selects the PosixRecycleBin adapter on %s without running a command at startup',
    (platform) => {
      expect(createRecycleBin(platform)).toBeInstanceOf(PosixRecycleBin);
      expect(execa).not.toHaveBeenCalled();
    },
  );

  it('selects the unsupported adapter on non-Windows non-POSIX platforms', async () => {
    const bin = createRecycleBin('freebsd');
    expect(bin).toBeInstanceOf(UnsupportedRecycleBin);
    expect(execa).not.toHaveBeenCalled();

    await expect(bin.recycle('/project', 1)).resolves.toEqual({
      status: 'failed',
      code: 'RECYCLE_UNAVAILABLE',
      message:
        'Trash / Recycle Bin deletion is only supported on Windows, macOS, and Linux (current platform: freebsd)',
    });
  });
});
