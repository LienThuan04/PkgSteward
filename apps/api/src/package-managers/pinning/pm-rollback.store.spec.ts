import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Logger } from '@nestjs/common';
import { toPathPlatform } from '@/common/utils/path.util';
import {
  PmRollbackStore,
  type IPmRollbackRecord,
} from '@/package-managers/pinning/pm-rollback.store';

describe('PmRollbackStore', () => {
  let root: string;
  let storePath: string;
  let store: PmRollbackStore;
  const platform = toPathPlatform();

  const makeRecord = (
    path: string,
    beforePin: string | null,
    afterPin: string,
    extraBytes?: Buffer,
  ): IPmRollbackRecord => ({
    rollbackId: '00000000-0000-4000-8000-000000000001',
    path,
    beforePin,
    afterPin,
    beforeBytes:
      extraBytes ??
      Buffer.from(
        JSON.stringify(
          beforePin === null
            ? { name: 'demo' }
            : { name: 'demo', packageManager: beforePin },
        ),
      ),
    afterSha256: 'a'.repeat(64),
    afterIdentity: { dev: 1, ino: 2, size: 30, mtimeMs: 100, ctimeMs: 100 },
    savedAt: '2026-12-18T10:00:00.000Z',
  });

  beforeEach(() => {
    root = realpathSync.native(
      mkdtempSync(join(tmpdir(), 'pkgsteward-pm-rb-')),
    );
    storePath = join(root, 'cache', 'pm-pin-rollback.json');
    store = new PmRollbackStore({
      filePath: storePath,
      platform,
      logger: new Logger('PmRollbackStoreTest'),
      maxEntries: 3,
      maxTotalBytes: 200,
    });
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('persists and retrieves rollback records case-insensitively on Windows and deletes cleanly', async () => {
    const p = platform === 'win32' ? 'D:\\TEST\\Demo' : '/test/demo';
    const record = makeRecord(
      p,
      'npm@11.0.0+sha256.' + '0'.repeat(64),
      'npm@11.2.0',
    );
    await store.save(record);

    const lookupPath = platform === 'win32' ? 'd:\\test\\demo' : '/test/demo';
    const loaded = await store.get(lookupPath);
    expect(loaded).not.toBeNull();
    expect(loaded?.beforePin).toBe('npm@11.0.0+sha256.' + '0'.repeat(64));
    expect(loaded?.beforeBytes.equals(record.beforeBytes)).toBe(true);

    await store.delete(lookupPath);
    expect(await store.get(lookupPath)).toBeNull();
  });

  it('supports null beforePin removal rollback and enforces maxEntries & maxTotalBytes LRU eviction', async () => {
    await store.save(makeRecord('/test/p1', null, 'npm@11.2.0'));
    await store.save(makeRecord('/test/p2', 'npm@11.0.0', 'npm@11.2.0'));
    await store.save(makeRecord('/test/p3', 'npm@11.1.0', 'npm@11.2.0'));
    await store.save(makeRecord('/test/p4', 'npm@11.1.1', 'npm@11.2.0'));

    expect(await store.get('/test/p1')).toBeNull();
    expect(await store.get('/test/p4')).not.toBeNull();

    // Large entry exceeding maxTotalBytes evicts older entries and refuses if single entry > maxTotalBytes
    await store.save(
      makeRecord(
        '/test/huge',
        null,
        'npm@11.2.0',
        Buffer.from(JSON.stringify({ name: 'h', pad: 'x'.repeat(300) })),
      ),
    );
    expect(await store.get('/test/huge')).toBeNull();
  });

  it('recovers gracefully from corrupt pm-pin-rollback.json', async () => {
    mkdirSync(join(root, 'cache'), { recursive: true });
    writeFileSync(storePath, '{bad json', 'utf8');
    expect(await store.get('/test/any')).toBeNull();
  });

  it('reads maxEntries dynamically from a resolver function', async () => {
    let limit = 1;
    const liveStore = new PmRollbackStore({
      filePath: storePath,
      platform,
      logger: new Logger('PmRollbackStoreLiveTest'),
      maxEntries: () => limit,
      maxTotalBytes: 2_000,
    });

    await liveStore.save(makeRecord('/test/a', null, 'npm@11.1.0'));
    await liveStore.save(makeRecord('/test/b', null, 'npm@11.2.0'));
    expect(await liveStore.get('/test/a')).toBeNull();
    expect(await liveStore.get('/test/b')).not.toBeNull();

    limit = 2;
    await liveStore.save(makeRecord('/test/c', null, 'npm@11.3.0'));
    expect(await liveStore.get('/test/b')).not.toBeNull();
    expect(await liveStore.get('/test/c')).not.toBeNull();
  });
});
