import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readRegularJsonFileStrict } from '@/config/settings/regular-json-file';

describe('readRegularJsonFileStrict', () => {
  it('reads regular UTF-8/BOM JSON files strictly and rejects directories or symlinks', () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'pkgsteward-strict-json-'));
    try {
      const bomFile = join(tempDir, 'with-bom.json');
      writeFileSync(bomFile, '\uFEFF{"ok":true}', 'utf8');
      expect(readRegularJsonFileStrict(bomFile)).toEqual({ ok: true });
      expect(() => readRegularJsonFileStrict(tempDir)).toThrow(/non-regular/);

      const linkPath = join(tempDir, 'sym.json');
      let linkCreated = false;
      try {
        symlinkSync(bomFile, linkPath, 'file');
        linkCreated = true;
      } catch (err) {
        if ((err as NodeJS.ErrnoException)?.code !== 'EPERM') throw err;
      }
      if (linkCreated) {
        expect(() => readRegularJsonFileStrict(linkPath)).toThrow(/symlinked/);
      }
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
