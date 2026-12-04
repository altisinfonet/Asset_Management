import { once } from 'node:events';
import { type WriteStream, createWriteStream } from 'node:fs';
import type { Readable } from 'node:stream';
import { Zip, ZipDeflate, ZipPassThrough } from 'fflate';

/**
 * A zip archive written to a local file as it is produced (M4-SHA-02): nothing is held in memory but the
 * current chunk, so an archive can be far larger than the worker's heap. Entries are written one after the other
 * (an entry is finished before the next one starts). Built on fflate's streaming `Zip` (already a dependency of
 * the import templates), which writes the classic zip format: an archive is limited to 4 GiB and 65,535 entries
 * ({@link ArchiveLimitError} before either is reached; ED-63).
 */

/** The archive would pass a limit of the zip format (no zip64). */
export class ArchiveLimitError extends Error {}

/** Some room under 4 GiB for the central directory and the entries still to come. */
export const MAX_ARCHIVE_BYTES = 4 * 1024 ** 3 - 64 * 1024 ** 2;
export const MAX_ARCHIVE_ENTRIES = 65_000;

/** Small writes are gathered into chunks of this size before they are compressed. */
const CHUNK = 64 * 1024;

type Input = ZipDeflate | ZipPassThrough;

export class ZipArchive {
  private readonly out: WriteStream;
  private readonly zip: Zip;
  private failure: Error | null = null;
  private readonly closed: Promise<void>;
  /** Bytes of the archive written so far. */
  bytes = 0;
  entries = 0;

  constructor(
    path: string,
    private readonly mtime: Date,
  ) {
    this.out = createWriteStream(path, { flags: 'wx' });
    this.out.on('error', (err) => {
      this.failure ??= err;
    });
    this.closed = once(this.out, 'close').then(() => undefined);
    this.zip = new Zip((err, chunk, final) => {
      if (err) {
        this.failure ??= err;
        return;
      }
      this.bytes += chunk.length;
      this.out.write(chunk);
      if (final) this.out.end();
    });
  }

  /** Starts an entry; finish it with {@link ZipEntry.end} before the next one. */
  entry(name: string, opts: { compress?: boolean } = {}): ZipEntry {
    if (this.entries >= MAX_ARCHIVE_ENTRIES) {
      throw new ArchiveLimitError(
        `The archive would hold more than ${MAX_ARCHIVE_ENTRIES.toLocaleString('en')} files.`,
      );
    }
    const file: Input =
      opts.compress === false ? new ZipPassThrough(name) : new ZipDeflate(name, { level: 6 });
    file.mtime = this.mtime;
    this.zip.add(file);
    this.entries += 1;
    return new ZipEntry(file, this);
  }

  /** One entry from a stream (an attachment), stored as it is (pictures and PDFs do not compress). */
  async addStream(
    name: string,
    body: Readable,
    opts: { compress?: boolean } = {},
  ): Promise<number> {
    const entry = this.entry(name, { compress: opts.compress ?? false });
    for await (const chunk of body as AsyncIterable<Buffer | string>) {
      await entry.write(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
    }
    await entry.end();
    return entry.size;
  }

  /** One small entry from memory. */
  async addText(name: string, text: string): Promise<void> {
    const entry = this.entry(name);
    await entry.write(text);
    await entry.end();
  }

  /** Writes the central directory and closes the file. Returns the archive size. */
  async finish(): Promise<number> {
    this.check();
    this.zip.end();
    await this.closed;
    this.check();
    return this.bytes;
  }

  /** Stops writing after a failure (the caller deletes the file). */
  async abort(): Promise<void> {
    if (!this.out.destroyed) this.out.destroy();
    await this.closed.catch(() => undefined);
  }

  /** @internal backpressure and limits, after every push. */
  async settle(): Promise<void> {
    this.check();
    if (this.bytes > MAX_ARCHIVE_BYTES) {
      throw new ArchiveLimitError('The archive would be larger than 4 GiB.');
    }
    if (this.out.writableNeedDrain) await once(this.out, 'drain');
  }

  private check(): void {
    if (this.failure) throw this.failure;
  }
}

export class ZipEntry {
  private pending: Buffer[] = [];
  private pendingBytes = 0;
  /** Uncompressed bytes of the entry. */
  size = 0;

  constructor(
    private readonly file: Input,
    private readonly archive: ZipArchive,
  ) {}

  async write(data: string | Buffer): Promise<void> {
    const buf = typeof data === 'string' ? Buffer.from(data, 'utf8') : data;
    if (buf.length === 0) return;
    this.size += buf.length;
    this.pending.push(buf);
    this.pendingBytes += buf.length;
    if (this.pendingBytes >= CHUNK) await this.flush(false);
  }

  async end(): Promise<void> {
    await this.flush(true);
  }

  private async flush(final: boolean): Promise<void> {
    const chunk = this.pending.length === 1 ? this.pending[0]! : Buffer.concat(this.pending);
    this.pending = [];
    this.pendingBytes = 0;
    this.file.push(new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength), final);
    await this.archive.settle();
  }
}
