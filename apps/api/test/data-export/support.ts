import { randomUUID } from 'node:crypto';
import { crc32 } from 'node:zlib';
import pino from 'pino';
import yauzl from 'yauzl';
import { DataExportRunner } from '../../src/data-export/index.js';
import { TenancyService } from '../../src/tenancy/index.js';
import type { FilesHarness } from '../files/support.js';

/** The entries of a zip archive by name, every one checked against its CRC-32. */
export async function unzip(buf: Buffer): Promise<Map<string, Buffer>> {
  const zip = await new Promise<yauzl.ZipFile>((resolve, reject) =>
    yauzl.fromBuffer(buf, { lazyEntries: true }, (err, z) => (err ? reject(err) : resolve(z))),
  );
  const out = new Map<string, Buffer>();
  await new Promise<void>((resolve, reject) => {
    zip.on('error', reject);
    zip.on('end', () => resolve());
    zip.on('entry', (entry: yauzl.Entry) => {
      zip.openReadStream(entry, (err, stream) => {
        if (err) return reject(err);
        const chunks: Buffer[] = [];
        stream.on('data', (c: Buffer) => chunks.push(c));
        stream.on('error', reject);
        stream.on('end', () => {
          const body = Buffer.concat(chunks);
          if (crc32(body) !== entry.crc32) {
            reject(new Error(`CRC mismatch in ${entry.fileName}`));
            return;
          }
          if (out.has(entry.fileName)) {
            reject(new Error(`duplicate entry ${entry.fileName}`));
            return;
          }
          out.set(entry.fileName, body);
          zip.readEntry();
        });
      });
    });
    zip.readEntry();
  });
  return out;
}

/** RFC 4180 CSV (BOM, quotes, CRLF) into rows of cells. */
export function parseCsv(text: string): string[][] {
  const src = text.startsWith('﻿') ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\r' && src[i + 1] === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      i++;
    } else field += c;
  }
  return rows;
}

/** A CSV as objects by header. */
export function csvObjects(buf: Buffer | undefined): Array<Record<string, string>> {
  if (!buf) throw new Error('missing csv');
  const [header, ...rows] = parseCsv(buf.toString('utf8'));
  return rows.map((r) => Object.fromEntries(header!.map((h, i) => [h, r[i] ?? ''])));
}

/** Plays the worker: runs `data_export.run` in a tenant transaction with the catalogue's time limit. */
export async function runExportJob(
  h: FilesHarness,
  tenantId: string,
  exportId: string,
  retryCount = 0,
): Promise<void> {
  const tenancy = h.app.get(TenancyService, { strict: false });
  const runner = h.app.get(DataExportRunner, { strict: false });
  const jobId = randomUUID();
  await tenancy.withTenantTx(
    { tenantId, actorId: jobId },
    (tx) =>
      runner.run(
        { tenantId, exportId },
        {
          tenantId,
          tx,
          jobId,
          queue: 'data_export.run',
          retryCount,
          logger: pino({ level: 'silent' }),
        },
      ),
    { timeoutMs: 10 * 60_000 },
  );
}

export async function runSweep(h: FilesHarness, tenantId: string): Promise<void> {
  const tenancy = h.app.get(TenancyService, { strict: false });
  const runner = h.app.get(DataExportRunner, { strict: false });
  const jobId = randomUUID();
  await tenancy.withTenantTx({ tenantId, actorId: jobId }, (tx) =>
    runner.sweep(
      { tenantId },
      {
        tenantId,
        tx,
        jobId,
        queue: 'data_export.sweep',
        retryCount: 0,
        logger: pino({ level: 'silent' }),
      },
    ),
  );
}
