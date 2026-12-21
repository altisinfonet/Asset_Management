import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppConfig } from '../config/env.js';
import type { StorageAdapter } from '../ports/index.js';
import { type StorageAccount, SettingsUnreadableError } from '../service-settings/index.js';
import type { S3StorageAdapter } from '../storage/index.js';
import {
  CLOSE_REPLACED_AFTER_MS,
  openServerStorage,
  openStorageAccount,
  ServiceStorageAdapter,
} from './service-storage.js';

const fake = (driver: 's3' | 'local' = 's3') => ({
  driver,
  ensureReady: vi.fn().mockResolvedValue(undefined),
  presignUpload: vi.fn().mockResolvedValue('upload'),
  presignDownload: vi.fn().mockResolvedValue('download'),
  head: vi.fn().mockResolvedValue(null),
  read: vi.fn().mockResolvedValue('stream'),
  write: vi.fn().mockResolvedValue({ etag: null }),
  writeFile: vi.fn().mockResolvedValue({ etag: null, sizeBytes: 1 }),
  delete: vi.fn().mockResolvedValue(undefined),
  close: vi.fn(),
});
const account = (fingerprint: string) => ({ fingerprint }) as StorageAccount;
const KEY = 'tenants/x';

function setup(driver: 's3' | 'local' = 'local') {
  const settings = {
    storageAccount: vi.fn<() => Promise<StorageAccount | 'server'>>().mockResolvedValue('server'),
    storageFromConsole: false,
  };
  const server = fake(driver);
  const opened: Array<ReturnType<typeof fake>> = [];
  const storage = new ServiceStorageAdapter(
    settings,
    server as unknown as StorageAdapter,
    {} as AppConfig,
    () => {
      opened.push(fake());
      return opened.at(-1) as unknown as S3StorageAdapter;
    },
  );
  const use = (value: StorageAccount | 'server') => {
    settings.storageAccount.mockResolvedValue(value);
    settings.storageFromConsole = value !== 'server';
  };
  return { settings, server, opened, storage, use };
}

/** Every method of the port, called once. */
const everyCall = (storage: StorageAdapter): Array<() => Promise<unknown>> => [
  () => storage.ensureReady(),
  () => storage.presignUpload({ key: KEY, contentType: 'a/b', sizeBytes: 1, ttlSeconds: 60 }),
  () =>
    storage.presignDownload({
      key: KEY,
      filename: 'f',
      contentType: 'a/b',
      disposition: 'inline',
      ttlSeconds: 60,
    }),
  () => storage.head(KEY),
  () => storage.read(KEY, { start: 0, end: 1 }),
  () => storage.write(KEY, Buffer.from('x'), { contentType: 'a/b' }),
  () => storage.writeFile(KEY, 'path', { contentType: 'a/b' }),
  () => storage.delete(KEY),
];
const calls = (adapter: ReturnType<typeof fake>) =>
  Object.values(adapter).reduce(
    (n, m) => n + (typeof m === 'function' ? m.mock.calls.length : 0),
    0,
  );

describe('ServiceStorageAdapter (ED-102)', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('sends each call to the storage in force', async () => {
    const { server, opened, storage, use } = setup();
    expect(storage.driver).toBe('local');
    for (const call of everyCall(storage)) await call();
    expect(calls(server)).toBe(8);

    use(account('one'));
    expect(storage.driver).toBe('s3');
    for (const call of everyCall(storage)) await call();
    expect(opened).toHaveLength(1);
    expect(calls(opened[0]!)).toBe(8);
    expect(opened[0]!.read).toHaveBeenCalledWith(KEY, { start: 0, end: 1 });

    use('server');
    await storage.head(KEY);
    expect(calls(server)).toBe(9);
    expect(storage.driver).toBe('local');
  });

  it('opens a new client for a changed account, and closes the old one after 15 minutes', async () => {
    const { opened, storage, use } = setup();
    use(account('one'));
    await storage.read(KEY);
    use(account('two'));
    await Promise.all([storage.head(KEY), storage.head(KEY)]);
    expect(opened).toHaveLength(2);
    vi.advanceTimersByTime(CLOSE_REPLACED_AFTER_MS - 1);
    expect(opened[0]!.close).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(opened[0]!.close).toHaveBeenCalledOnce();
    expect(opened[1]!.close).not.toHaveBeenCalled();
  });

  it('closes everything at once at the shutdown', async () => {
    const { opened, storage, use } = setup();
    use(account('one'));
    await storage.head(KEY);
    use(account('two'));
    await storage.head(KEY);
    storage.close();
    for (const adapter of opened) expect(adapter.close).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(CLOSE_REPLACED_AFTER_MS);
    expect(opened[0]!.close).toHaveBeenCalledOnce();
  });

  it("never touches the server's bucket when the account cannot be read", async () => {
    const { settings, server, storage } = setup('s3');
    settings.storageFromConsole = true;
    settings.storageAccount.mockRejectedValue(new SettingsUnreadableError('The file storage'));
    for (const call of everyCall(storage)) {
      await expect(call()).rejects.toThrow(SettingsUnreadableError);
    }
    expect(calls(server)).toBe(0);
    expect(storage.localDisk).toBeNull();
  });
});

describe('the clients', () => {
  const secret = crypto.randomUUID();
  const input = { key: '', contentType: 'image/png', sizeBytes: 1, ttlSeconds: 60 };
  input.key = `tenants/${crypto.randomUUID()}/2026/${crypto.randomUUID()}`;

  it('sign links for the address built from the settings', async () => {
    const r2 = openStorageAccount(
      {
        settings: {
          provider: 'r2',
          bucket: 'acme-files',
          access_key_id: 'key',
          account_id: 'ab'.repeat(16),
          jurisdiction: 'eu',
        },
        secretAccessKey: secret,
      },
      {} as AppConfig,
    );
    const { url } = await r2.presignUpload(input);
    expect(url).toContain(
      `https://${'ab'.repeat(16)}.eu.r2.cloudflarestorage.com/acme-files/${input.key}?`,
    );
    expect(url).not.toContain(secret);
    const s3 = openStorageAccount(
      {
        settings: {
          provider: 's3',
          bucket: 'acme-files',
          access_key_id: 'key',
          region: 'ap-south-1',
        },
        secretAccessKey: secret,
      },
      {} as AppConfig,
      true,
    );
    expect((await s3.presignUpload(input)).url).toContain(
      `https://acme-files.s3.ap-south-1.amazonaws.com/${input.key}?`,
    );
  });

  it("know when the server's files are on its disk", () => {
    const disk = { FILES_LOCAL_DIR: 'unused', PORT: 3000 } as AppConfig;
    expect(openServerStorage(disk)).toBeNull();
    expect(
      openServerStorage({ ...disk, S3_ENDPOINT: 'http://localhost:9', S3_REGION: 'auto' }),
    ).not.toBeNull();
  });
});
