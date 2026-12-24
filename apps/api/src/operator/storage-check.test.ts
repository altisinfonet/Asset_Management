import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { newObjectKey, type S3StorageAdapter, STORAGE_TEST_OWNER } from '../storage/index.js';
import {
  checkFiles,
  checkServer,
  plainStorageError,
  STORAGE_ERRORS,
  testContent,
} from './storage-check.js';

/** The test of a bucket (ED-102). Against real S3 servers: test/files/storage-check.e2e.test.ts. */
const answered = (name: string, httpStatusCode: number, message = '') =>
  Object.assign(new Error(message), { name, $metadata: { httpStatusCode } });

describe('plainStorageError', () => {
  it('says what to correct, for the answers of Amazon S3, R2 and a dead network', () => {
    const cases: Array<[unknown, (typeof STORAGE_ERRORS)[number]]> = [
      [answered('InvalidAccessKeyId', 403), 'wrong-key'],
      [answered('SignatureDoesNotMatch', 403), 'wrong-key'],
      [answered('Unauthorized', 401), 'wrong-key'],
      [
        answered('InvalidArgument', 400, 'Credential access key has length 3, should be 32'),
        'wrong-key',
      ],
      [answered('NoSuchBucket', 404), 'no-bucket'],
      [answered('NotFound', 404), 'no-bucket'],
      [answered('AuthorizationHeaderMalformed', 400), 'wrong-region'],
      [answered('PermanentRedirect', 301), 'wrong-region'],
      [answered('AccessDenied', 403), 'not-allowed'],
      [answered('403', 403), 'not-allowed'],
      [answered('InternalError', 500), 'failed'],
      [Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' }), 'unreachable'],
      [null, 'unreachable'],
    ];
    for (const [err, code] of cases) expect(plainStorageError(err).code).toBe(code);
  });

  it("never repeats the provider's text", () => {
    const key = randomUUID();
    const { message } = plainStorageError(answered('SignatureDoesNotMatch', 403, `for ${key}`));
    expect(message).not.toContain(key);
  });
});

/** A bucket in memory. */
function bucket(files: Array<[key: string, content: string]> = []) {
  const stored = new Map(files);
  const info = (key: string) => ({ sizeBytes: stored.get(key)!.length });
  const adapter = {
    list: vi.fn((o: { prefix: string; startAfter?: string; limit: number }) => {
      const keys = [...stored.keys()]
        .sort()
        .filter((k) => k.startsWith(o.prefix) && k > (o.startAfter ?? ''));
      return Promise.resolve({
        files: keys.slice(0, o.limit).map((key) => ({ key, ...info(key) })),
        more: keys.length > o.limit,
      });
    }),
    listFolders: (prefix: string) =>
      Promise.resolve([
        ...new Set(
          [...stored.keys()]
            .filter((k) => k.startsWith(prefix) && k.slice(prefix.length).includes('/'))
            .map((k) => k.slice(prefix.length).split('/')[0]!),
        ),
      ]),
    head: vi.fn((key: string) => Promise.resolve(stored.has(key) ? info(key) : null)),
    read: vi.fn((key: string) => Promise.resolve([Buffer.from(stored.get(key)!)])),
    write: vi.fn((key: string, body: Buffer) => {
      stored.set(key, body.toString());
      return Promise.resolve({ etag: null });
    }),
    delete: vi.fn((key: string) => Promise.resolve(void stored.delete(key))),
  };
  return { stored, adapter, s3: adapter as unknown as S3StorageAdapter };
}
const filesOf = (org: string, count: number, year = 2026): Array<[string, string]> =>
  Array.from({ length: count }, () => [
    newObjectKey(org, { now: new Date(Date.UTC(year, 5)) }),
    'content',
  ]);

describe('checkServer', () => {
  it('leaves nothing behind, also what an earlier test left', async () => {
    const { stored, s3 } = bucket(filesOf(STORAGE_TEST_OWNER, 2));
    await expect(checkServer(s3)).resolves.toBeNull();
    expect(stored.size).toBe(0);
  });

  it('removes its file after a failure, and says when it may not', async () => {
    const reading = bucket();
    reading.adapter.read.mockRejectedValue(answered('AccessDenied', 403));
    await expect(checkServer(reading.s3)).resolves.toMatchObject({ code: 'not-allowed' });
    expect(reading.stored.size).toBe(0);

    const deleting = bucket();
    deleting.adapter.delete.mockRejectedValue(answered('AccessDenied', 403));
    await expect(checkServer(deleting.s3)).resolves.toMatchObject({ code: 'not-allowed' });
  });

  it('fails when other bytes come back', async () => {
    const { adapter, s3 } = bucket();
    adapter.read.mockResolvedValue([Buffer.from('something else')]);
    await expect(checkServer(s3)).resolves.toMatchObject({ code: 'failed' });
    expect(testContent(newObjectKey(STORAGE_TEST_OWNER))).toMatch(/^Storage test [0-9a-f-]{36}$/);
  });
});

describe('checkFiles', () => {
  it('looks at every file of a small storage, but not at test files or strange ones', async () => {
    const files = filesOf(randomUUID(), 150);
    const from = bucket([
      ...files,
      ...filesOf(STORAGE_TEST_OWNER, 3),
      ['tenants/notes.txt', 'not ours'],
    ]);
    await expect(checkFiles(from.s3, bucket(files).s3)).resolves.toEqual({
      checked: 150,
      missing: 0,
    });
    const short = bucket(files.map(([k, v], i) => [k, i < 12 ? `${v}!` : v]));
    await expect(checkFiles(from.s3, short.s3)).resolves.toEqual({ checked: 150, missing: 12 });
    await expect(checkFiles(bucket().s3, short.s3)).resolves.toEqual({ checked: 0, missing: 0 });
  });

  it('a file deleted in the old storage meanwhile is not missing', async () => {
    const from = bucket(filesOf(randomUUID(), 3));
    const gone = bucket();
    gone.adapter.head.mockImplementation((key) => {
      from.stored.delete(key);
      return Promise.resolve(null);
    });
    await expect(checkFiles(from.s3, gone.s3)).resolves.toEqual({ checked: 0, missing: 0 });
  });

  it('of a large storage: 200 different files, and one of every organisation at least', async () => {
    const big = randomUUID();
    const small = Array.from({ length: 5 }, () => filesOf(randomUUID(), 1)[0]!);
    const files = [...filesOf(big, 900), ...filesOf(big, 300, 2025), ...small];
    const from = bucket(files);
    for (const lost of small) {
      const to = bucket(files.filter((f) => f !== lost));
      await expect(checkFiles(from.s3, to.s3)).resolves.toEqual({ checked: 200, missing: 1 });
      expect(new Set(to.adapter.head.mock.calls.map(([k]) => k)).size).toBe(200);
    }
  });

  it('reaches both ends of a folder whose names begin with the time', async () => {
    // version 7 ids: all close together, where a random UUID would nearly always point behind the last one
    const org = randomUUID();
    // spread over the same span the check picks its moments from (2024 until now), so the far end is reached
    // whatever today's date is (files bunched in a few months made this fail about once in fifty runs)
    const from = Date.UTC(2024, 0, 1);
    const step = (Date.now() - from) / 3000;
    const at = (i: number) => {
      const ms = Math.floor(from + i * step)
        .toString(16)
        .padStart(12, '0');
      return `tenants/${org}/2026/${ms.slice(0, 8)}-${ms.slice(8)}-7${randomUUID().slice(15)}`;
    };
    const files = Array.from({ length: 3000 }, (_, i): [string, string] => [at(i), 'x']);
    const to = bucket(files);
    await checkFiles(bucket(files).s3, to.s3);
    const asked = to.adapter.head.mock.calls.map(([k]) => files.findIndex(([f]) => f === k));
    expect(Math.min(...asked)).toBeLessThan(1000);
    expect(Math.max(...asked)).toBeGreaterThan(2000);
  });
});
