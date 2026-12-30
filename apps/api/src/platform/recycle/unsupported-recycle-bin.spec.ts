jest.mock('execa', () => ({ execa: jest.fn() }));

import { execa } from 'execa';
import { UnsupportedRecycleBin } from '@/platform/recycle/unsupported-recycle-bin';

describe('UnsupportedRecycleBin', () => {
  beforeEach(() => jest.clearAllMocks());

  it.each(['freebsd', 'sunos'])(
    'returns unavailable on %s without running a command',
    async (platform) => {
      await expect(
        new UnsupportedRecycleBin(platform).recycle('/project', 123),
      ).resolves.toEqual({
        status: 'failed',
        code: 'RECYCLE_UNAVAILABLE',
        message: `Trash / Recycle Bin deletion is only supported on Windows, macOS, and Linux (current platform: ${platform})`,
      });
      expect(execa).not.toHaveBeenCalled();
    },
  );
});
