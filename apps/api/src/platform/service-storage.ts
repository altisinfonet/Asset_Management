import type { Readable } from 'node:stream';
import type { AppConfig } from '../config/env.js';
import type {
  PresignedDownload,
  PresignedUpload,
  StorageAdapter,
  StorageObjectInfo,
} from '../ports/index.js';
import {
  type ServiceSettings,
  type StorageAccount,
  storageAddress,
} from '../service-settings/index.js';
import { createStorageAdapter, LocalStorageAdapter, S3StorageAdapter } from '../storage/index.js';

/** A replaced client is closed this long after the change: a download it is streaming gets that long to finish. */
export const CLOSE_REPLACED_AFTER_MS = 15 * 60_000;

/** How long a test of a bucket waits for an answer, instead of the SDK's own patience. */
const CHECK_LIMITS = { connectMs: 5_000, requestMs: 15_000, attempts: 2 };

/** The client of a storage account; `check`: one that gives up soon, for the console's test. */
export function openStorageAccount(
  { settings, secretAccessKey }: Pick<StorageAccount, 'settings' | 'secretAccessKey'>,
  config: AppConfig,
  check = false,
): S3StorageAdapter {
  const { endpoint, region, forcePathStyle } = storageAddress(settings, config);
  return new S3StorageAdapter({
    ...(endpoint ? { endpoint } : {}),
    region,
    forcePathStyle,
    bucket: settings.bucket,
    accessKeyId: settings.access_key_id,
    secretAccessKey,
    createBucket: false,
    ...(check ? { limits: CHECK_LIMITS } : {}),
  });
}

/** The server's own bucket for the console's test; null: the files are on the server's disk. */
export function openServerStorage(config: AppConfig): S3StorageAdapter | null {
  const adapter = createStorageAdapter(config, CHECK_LIMITS);
  return adapter instanceof S3StorageAdapter ? adapter : null;
}

type Settings = Pick<ServiceSettings, 'storageAccount' | 'storageFromConsole'>;

/**
 * The file storage of every process (ED-102), the one bound to `STORAGE_ADAPTER`: each call goes to the storage in
 * force AT THAT MOMENT, the account switched on in the operator console or else the server's own (`S3_*`, or its
 * disk). Nothing else in the code makes an adapter of its own (src/storage/boundaries.test.ts).
 *
 * A console account that cannot be read is an error, never a reason to use the server's bucket: files would be split
 * over two places. Actions on files fail with a message, and jobs are retried.
 */
export class ServiceStorageAdapter implements StorageAdapter {
  private console: { fingerprint: string; adapter: S3StorageAdapter } | null = null;
  private readonly replaced = new Map<S3StorageAdapter, NodeJS.Timeout>();

  constructor(
    private readonly settings: Settings,
    private readonly server: StorageAdapter,
    private readonly config: AppConfig,
    private readonly open: (account: StorageAccount) => S3StorageAdapter = (account) =>
      openStorageAccount(account, config),
  ) {}

  get driver(): StorageAdapter['driver'] {
    return this.settings.storageFromConsole ? 's3' : this.server.driver;
  }

  /** The files on the server's disk, whose links the api serves itself; null: they are in a bucket. */
  get localDisk(): LocalStorageAdapter | null {
    return !this.settings.storageFromConsole && this.server instanceof LocalStorageAdapter
      ? this.server
      : null;
  }

  private async current(): Promise<StorageAdapter> {
    const account = await this.settings.storageAccount();
    if (account !== 'server' && this.console?.fingerprint === account.fingerprint) {
      return this.console.adapter;
    }
    if (this.console) this.retire(this.console.adapter);
    this.console =
      account === 'server'
        ? null
        : { fingerprint: account.fingerprint, adapter: this.open(account) };
    return this.console?.adapter ?? this.server;
  }

  private retire(adapter: S3StorageAdapter): void {
    const timer = setTimeout(() => {
      this.replaced.delete(adapter);
      adapter.close();
    }, CLOSE_REPLACED_AFTER_MS);
    timer.unref();
    this.replaced.set(adapter, timer);
  }

  async ensureReady(): Promise<void> {
    return (await this.current()).ensureReady();
  }

  async presignUpload(
    input: Parameters<StorageAdapter['presignUpload']>[0],
  ): Promise<PresignedUpload> {
    return (await this.current()).presignUpload(input);
  }

  async presignDownload(
    input: Parameters<StorageAdapter['presignDownload']>[0],
  ): Promise<PresignedDownload> {
    return (await this.current()).presignDownload(input);
  }

  async head(key: string): Promise<StorageObjectInfo | null> {
    return (await this.current()).head(key);
  }

  async read(key: string, range?: { start: number; end: number }): Promise<Readable> {
    return (await this.current()).read(key, range);
  }

  async write(
    key: string,
    body: Buffer,
    opts: { contentType: string },
  ): Promise<{ etag: string | null }> {
    return (await this.current()).write(key, body, opts);
  }

  async writeFile(
    key: string,
    path: string,
    opts: { contentType: string },
  ): Promise<{ etag: string | null; sizeBytes: number }> {
    return (await this.current()).writeFile(key, path, opts);
  }

  async delete(key: string): Promise<void> {
    return (await this.current()).delete(key);
  }

  /** Shutdown: every connection, at once. */
  close(): void {
    for (const [adapter, timer] of this.replaced) {
      clearTimeout(timer);
      adapter.close();
    }
    this.replaced.clear();
    this.console?.adapter.close();
    this.console = null;
    if (this.server instanceof S3StorageAdapter) this.server.close();
  }
}

/** The storage in force, for a process: what `STORAGE_ADAPTER` is bound to, and what the command line uses. */
export const createServiceStorage = (
  settings: Settings,
  config: AppConfig,
): ServiceStorageAdapter =>
  new ServiceStorageAdapter(settings, createStorageAdapter(config), config);

/** The disk storage behind the port, if that is what is in use (`/v1/files/{token}`). */
export function localDiskOf(storage: StorageAdapter): LocalStorageAdapter | null {
  if (storage instanceof ServiceStorageAdapter) return storage.localDisk;
  return storage instanceof LocalStorageAdapter ? storage : null;
}
