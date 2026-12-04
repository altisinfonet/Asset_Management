import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { crc32 } from 'node:zlib';
import { strFromU8, unzipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FakeStorageAdapter } from '../ports/fakes.js';
import { FileTokenSigner, LocalStorageAdapter } from '../storage/index.js';
import { filePath, safeName } from './archive-builder.js';
import {
  AUDIT_WINDOW_DAYS,
  EXPORTED_TABLES,
  NOT_EXPORTED,
  SAFE_IDENT,
  SECRET_COLUMN,
  excludedColumns,
} from './catalogue.js';
import { readme } from './readme.js';
import { ArchiveLimitError, ZipArchive } from './zip-writer.js';

describe('the export catalogue (M4-SHA-02)', () => {
  it('names every table once, with safe identifiers, and never exports a table it lists as not exported', () => {
    const tables = EXPORTED_TABLES.map((t) => t.table);
    const files = EXPORTED_TABLES.map((t) => t.file);
    expect(new Set(tables).size).toBe(tables.length);
    expect(new Set(files).size).toBe(files.length);
    for (const t of EXPORTED_TABLES) {
      expect(t.table, t.table).toMatch(SAFE_IDENT);
      expect(t.file, t.file).toMatch(/^[a-z_]+$/);
      expect(NOT_EXPORTED[t.table], t.table).toBeUndefined();
      for (const k of t.key ?? []) expect(k.name).toMatch(SAFE_IDENT);
    }
  });

  it('includes the entities of the story and keeps credentials out', () => {
    const files = EXPORTED_TABLES.map((t) => t.file);
    for (const f of [
      'assets',
      'categories',
      'manufacturers',
      'models',
      'status_labels',
      'vendors',
      'locations',
      'departments',
      'people',
      'users',
      'role_assignments',
      'assignments',
      'loaner_pools',
      'repairs',
      'accessories',
      'consumables',
      'stock_movements',
      'stocktakes',
      'stocktake_items',
      'saved_views',
      'attachments',
      'audit_log',
      'notification_rules',
      'notification_preferences',
      'organisation',
    ]) {
      expect(files, f).toContain(f);
    }
    for (const t of ['api_key', 'invitation', 'mail_outbox']) expect(NOT_EXPORTED[t]).toBeTruthy();
    expect(EXPORTED_TABLES.find((t) => t.table === 'audit_log')?.window?.days).toBe(
      AUDIT_WINDOW_DAYS,
    );
  });

  it('drops generated, excluded and secret-looking columns', () => {
    const spec = EXPORTED_TABLES.find((t) => t.table === 'attachment')!;
    const out = excludedColumns(spec, [
      { name: 'id', generated: false },
      { name: 'storage_key', generated: false },
      { name: 'search_text', generated: true },
      { name: 'password_hash', generated: false },
      { name: 'reset_token', generated: false },
      { name: 'sha256', generated: false },
    ]);
    expect([...out].sort()).toEqual(
      ['etag', 'password_hash', 'reset_token', 'search_text', 'storage_key', 'thumb_key'].sort(),
    );
    for (const ok of ['sha256', 'notes', 'photo_attachment_id', 'label_code', 'email']) {
      expect(SECRET_COLUMN.test(ok), ok).toBe(false);
    }
  });
});

describe('archive paths', () => {
  it('keeps a file name in one safe path segment', () => {
    expect(safeName('warranty card.pdf')).toBe('warranty card.pdf');
    expect(safeName('../../etc/passwd')).toBe('_.._etc_passwd');
    expect(safeName('a\\b:c*?"<>|.txt')).toBe('a_b_c______.txt');
    expect(safeName('...')).toBe('file');
    expect(safeName('')).toBe('file');
    expect(safeName('x'.repeat(300))).toHaveLength(120);
    expect(filePath('id-1', 'r/éport.pdf')).toBe('files/id-1/r_éport.pdf');
  });
});

describe('ZipArchive', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'zip-test-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('streams entries (compressed text, stored files) into a valid zip', async () => {
    const path = join(dir, 'a.zip');
    const zip = new ZipArchive(path, new Date('2026-12-04T10:00:00Z'));
    const csv = zip.entry('data/rows.csv');
    for (let i = 0; i < 5_000; i++) await csv.write(`${i},row ${i}\r\n`);
    await csv.end();
    const bytes = randomBytes(200_000);
    await zip.addStream(
      'files/x/pic.bin',
      Readable.from([bytes.subarray(0, 1000), bytes.subarray(1000)]),
    );
    await zip.addText('README.md', '# hello\n');
    const size = await zip.finish();
    const buf = await readFile(path);
    expect(size).toBe(buf.length);
    const files = unzipSync(new Uint8Array(buf));
    expect(Object.keys(files)).toEqual(['data/rows.csv', 'files/x/pic.bin', 'README.md']);
    expect(strFromU8(files['data/rows.csv']!).split('\r\n')[4999]).toBe('4999,row 4999');
    expect(Buffer.from(files['files/x/pic.bin']!).equals(bytes)).toBe(true);
    expect(crc32(Buffer.from(files['README.md']!))).toBe(crc32('# hello\n'));
  });

  it('refuses more entries than the zip format holds', async () => {
    const zip = new ZipArchive(join(dir, 'b.zip'), new Date());
    zip.entries = 65_000;
    expect(() => zip.entry('one-too-many.txt')).toThrow(ArchiveLimitError);
    await zip.abort();
  });
});

describe('the README', () => {
  it('lists every file with its count, the import order and what is not included', () => {
    const text = readme({
      organisation: 'Acme Schools',
      createdAt: new Date('2026-12-04T10:00:00Z'),
      appVersion: '0.4.0',
      counts: { assets: 12 },
      customFieldKeys: ['tier'],
    });
    expect(text).toContain('# Data export of Acme Schools');
    expect(text).toContain('| `data/assets.csv` | 12 |');
    for (const t of EXPORTED_TABLES) expect(text).toContain(`data/${t.file}.csv`);
    expect(text.indexOf('import/locations.csv')).toBeLessThan(text.indexOf('import/assets.csv'));
    expect(text).toContain('`tier`');
    for (const table of Object.keys(NOT_EXPORTED)) expect(text).toContain(`\`${table}\``);
  });
});

describe('storing the archive and its link', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'store-test-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });
  const KEY =
    'tenants/0192a000-0000-7000-8000-000000000001/2026/0192a000-0000-7000-8000-0000000000aa.zip';

  it('the local adapter streams a file into place; the signed link expires with its TTL', async () => {
    let now = new Date('2026-12-04T10:00:00Z');
    const storage = new LocalStorageAdapter(
      join(dir, 'objects'),
      'http://files.test',
      new FileTokenSigner(randomBytes(32)),
      () => now,
    );
    await storage.ensureReady();
    const src = join(dir, 'export.zip');
    await writeFile(src, Buffer.from('PK fake archive'));
    const stored = await storage.writeFile(KEY, src, { contentType: 'application/zip' });
    expect(stored.sizeBytes).toBe(15);
    expect((await storage.head(KEY))?.sizeBytes).toBe(15);

    const link = await storage.presignDownload({
      key: KEY,
      filename: 'data-export-2026-12-04.zip',
      contentType: 'application/zip',
      disposition: 'attachment',
      ttlSeconds: 120,
    });
    expect(link.expiresAt.getTime() - now.getTime()).toBe(120_000);
    const token = new URL(link.url).pathname.replace('/v1/files/', '');
    expect(storage.verifyToken(token)).toMatchObject({ op: 'get', k: KEY });
    now = new Date(now.getTime() + 121_000);
    expect(() => storage.verifyToken(token)).toThrow(/expired/);
  });

  it('the fake adapter keeps the bytes of a written file', async () => {
    const storage = new FakeStorageAdapter();
    const src = join(dir, 'f.zip');
    await writeFile(src, Buffer.from('zip bytes'));
    await storage.writeFile(KEY, src, { contentType: 'application/zip' });
    expect(storage.objects.get(KEY)?.body.toString()).toBe('zip bytes');
  });
});
