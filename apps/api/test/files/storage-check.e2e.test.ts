import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFiles, checkServer, type StepResult } from '../../src/operator/storage-check.js';
import { newObjectKey, type S3StorageAdapter } from '../../src/storage/index.js';
import {
  emptyBucket,
  storageClient,
  storageKey,
  storageServers,
  wrongSecret,
} from '../support/storage-servers.js';

/** The console's test of a bucket (ED-102) against two real S3 servers. */
describe.skipIf(!storageServers)('the test of a storage account, on MinIO', () => {
  let from: S3StorageAdapter;
  let to: S3StorageAdapter;

  beforeAll(async () => {
    from = await emptyBucket('first', 'e2e-check-from');
    to = await emptyBucket('second', 'e2e-check-to');
  }, 60_000);
  afterAll(() => {
    from?.close();
    to?.close();
  });

  it('passes on a good account and leaves nothing behind', async () => {
    await expect(checkServer(to)).resolves.toBeNull();
    expect(await to.list({ prefix: 'tenants/', limit: 10 })).toEqual({ files: [], more: false });
  });

  it('says what is wrong: the key, the bucket, the region, or that nobody answers', async () => {
    const secret = wrongSecret();
    const limits = { connectMs: 1_000, requestMs: 5_000, attempts: 1 };
    const cases: Array<[string, Parameters<typeof storageClient>[2], string?]> = [
      ['wrong-key', { secretAccessKey: secret }],
      ['wrong-key', { accessKeyId: 'nobody-has-this-id' }],
      ['no-bucket', {}, 'e2e-check-does-not-exist'],
      ['wrong-region', { region: 'eu-west-1' }],
      ['unreachable', { endpoint: 'http://localhost:1' }],
    ];
    const seen = new Set<string>();
    for (const [code, options, bucket = 'e2e-check-to'] of cases) {
      const client = storageClient('second', bucket, { limits, ...options });
      const result: StepResult = await checkServer(client);
      client.close();
      expect(result?.code, JSON.stringify(result)).toBe(code);
      expect(result!.message).not.toContain(secret);
      expect(result!.message).not.toContain(storageKey.id);
      seen.add(result!.message);
    }
    expect(seen.size).toBe(4);
  });

  it('finds one small organisation that was forgotten next to a big one', async () => {
    const put = (store: S3StorageAdapter, key: string) =>
      store.write(key, Buffer.from('content'), { contentType: 'text/plain' });
    const big = randomUUID();
    const bigKeys = Array.from({ length: 250 }, () => newObjectKey(big));
    const small = Array.from({ length: 5 }, () => newObjectKey(randomUUID()));
    await Promise.all([...bigKeys, ...small].map((key) => put(from, key)));
    await Promise.all([...bigKeys, ...small.slice(1)].map((key) => put(to, key)));
    await expect(checkFiles(from, to)).resolves.toEqual({ checked: 200, missing: 1 });
    await put(to, small[0]!);
    await expect(checkFiles(from, to)).resolves.toEqual({ checked: 200, missing: 0 });
    // another size is not the same file
    await to.write(small[1]!, Buffer.from('cut'), { contentType: 'text/plain' });
    await expect(checkFiles(from, to)).resolves.toEqual({ checked: 200, missing: 1 });
  }, 60_000);
});
