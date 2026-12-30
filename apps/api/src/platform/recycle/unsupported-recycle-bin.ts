import type {
  IRecycleBin,
  RecycleResult,
} from '@/platform/interfaces/recycle-bin.interface';

export class UnsupportedRecycleBin implements IRecycleBin {
  constructor(private readonly platform: string) {}

  recycle(targetPath: string, apparentBytes: number): Promise<RecycleResult> {
    // Unsupported hosts do not inspect the target or attempt any operation.
    void targetPath;
    void apparentBytes;
    return Promise.resolve({
      status: 'failed',
      code: 'RECYCLE_UNAVAILABLE',
      message: `Trash / Recycle Bin deletion is only supported on Windows, macOS, and Linux (current platform: ${this.platform})`,
    });
  }
}
