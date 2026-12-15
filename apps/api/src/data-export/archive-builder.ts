import { createReadStream, createWriteStream, type WriteStream } from 'node:fs';
import { once } from 'node:events';
import { join } from 'node:path';
import { csvRow } from '../exports/index.js';
import { StorageNotFoundError, type StorageAdapter } from '../ports/index.js';
import { Prisma, type Tx } from '../tenancy/index.js';
import {
  type ColumnInfo,
  type ExportedTable,
  EXPORTED_TABLES,
  NOT_EXPORTED,
  SAFE_IDENT,
  excludedColumns,
  AUDIT_WINDOW_DAYS,
} from './catalogue.js';
import {
  ASSET_HEADER,
  DEPARTMENT_HEADER,
  LOCATION_HEADER,
  PERSON_HEADER,
  customFieldKeys,
  writeAssets,
  writeDepartments,
  writeLocations,
  writePeople,
} from './import-files.js';
import { readme } from './readme.js';
import { ZipArchive } from './zip-writer.js';

/**
 * Builds the archive of a full data export (M4-SHA-02, ED-63) into a local zip file, reading in the given tenant
 * transaction (RLS: only the organisation's own rows exist for it):
 *
 *   README.md                 what every file is, how to import it again, what is not included and why
 *   manifest.json             format and schema versions, app version, created at, counts, columns, files
 *   data/<entity>.csv         every exported table, all of its columns (ids and references by id)
 *   data.json                 the same rows as one JSON document ({"entities": {"<entity>": [ ... ]}})
 *   import/<entity>.csv       locations, departments, people and assets in the layout of the importers
 *   files/<id>/<filename>     the original of every clean file and picture
 *
 * Tables are read page by page by key (never `offset`) and every row goes straight into the archive; the JSON
 * bundle is written to a temporary file next to the archive while the CSVs are written, then copied into it.
 */

/** Version of the archive layout (manifest `format_version`): changes when a file or column meaning changes. */
export const FORMAT_VERSION = 1;
const PAGE = 1_000;
const BOM = '﻿';

export interface BuildInput {
  tx: Tx;
  storage: StorageAdapter;
  /** A directory of its own (removed by the caller). */
  workDir: string;
  createdAt: Date;
  appVersion: string;
  exportId: string;
  requestedBy: { id: string; email: string | null };
  /** Phase and progress (0-99), called often; the caller throttles what it records. */
  onProgress: (phase: string, progress: number) => Promise<void>;
}

export interface BuildResult {
  path: string;
  sizeBytes: number;
  /** Rows per entity (`data/<entity>.csv`) and `files` (originals in the archive). */
  counts: Record<string, number>;
  fileCount: number;
  missingFiles: string[];
  /** Attachments whose stored object is not the one that was scanned (its ETag changed): left out, listed. */
  changedFiles: string[];
}

interface FileRow {
  id: string;
  filename: string;
  storage_key: string;
  /** The ETag of the object as confirmed and scanned (or as the server re-wrote it). */
  etag: string | null;
}

/** A name that is safe as one path segment of a zip entry on every system (no separators, no dots only). */
export function safeName(name: string): string {
  const cleaned = name
    .normalize('NFC')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f/\\:*?"<>|]/g, '_')
    .replace(/^[.\s]+/, '')
    .trim()
    .slice(0, 120);
  return cleaned === '' ? 'file' : cleaned;
}

/** Path of an attachment's original inside the archive. */
export const filePath = (id: string, filename: string): string =>
  `files/${id}/${safeName(filename)}`;

/** Which attachments have their original in the archive (the same rule for the CSV column and the copy). */
const INCLUDED_FILE = Prisma.sql`x.archived_at is null and x.purged_at is null and x.scan_status = 'clean'
  and x.uploaded_at is not null and not x.pending_picture and x.kind <> 'import_file' and x.entity_type <> 'import_job'`;

const ident = (name: string): Prisma.Sql => {
  if (!SAFE_IDENT.test(name)) throw new Error(`unsafe identifier ${name}`);
  return Prisma.raw(name);
};

export async function buildArchive(input: BuildInput): Promise<BuildResult> {
  const { workDir } = input;
  const path = join(workDir, 'export.zip');
  const bundlePath = join(workDir, 'data.json.part');
  const zip = new ZipArchive(path, input.createdAt);
  const bundle = createWriteStream(bundlePath, { flags: 'wx' });
  try {
    return await build(input, zip, bundle, path, bundlePath);
  } catch (err) {
    await zip.abort();
    if (!bundle.destroyed) bundle.destroy();
    throw err;
  }
}

async function build(
  input: BuildInput,
  zip: ZipArchive,
  bundle: WriteStream,
  path: string,
  bundlePath: string,
): Promise<BuildResult> {
  const { tx } = input;
  const columns = await columnsOf(tx);
  const fileTotal = await countFiles(tx);
  // progress: one unit per table and import file, the files weighted by count (at least one unit)
  const units = EXPORTED_TABLES.length + 4 + Math.max(1, Math.ceil(fileTotal / 25));
  let done = 0;
  const step = async (phase: string, n = 1) => {
    done += n;
    await input.onProgress(phase, Math.min(99, Math.floor((done / units) * 100)));
  };

  const counts: Record<string, number> = {};
  const manifestEntities: Record<string, unknown> = {};
  const [org] = await tx.$queryRaw<Array<{ id: string; name: string }>>`
    select id, name from app.tenant limit 1`;
  const [migration] = await tx.$queryRaw<Array<{ id: string | null }>>`
    select max(id) as id from public.schema_migrations`;

  await writeBundle(
    bundle,
    `{"format":"asset-tracker-data-export","format_version":${FORMAT_VERSION},"created_at":${JSON.stringify(
      input.createdAt.toISOString(),
    )},"entities":{`,
  );

  // ---- data/<entity>.csv and the JSON bundle
  let firstEntity = true;
  for (const spec of EXPORTED_TABLES) {
    await input.onProgress(`data/${spec.file}.csv`, Math.min(99, Math.floor((done / units) * 100)));
    const cols = columns.get(spec.table) ?? [];
    if (cols.length === 0) throw new Error(`table app.${spec.table} has no readable columns`);
    const excluded = excludedColumns(spec, cols);
    const names = cols.map((c) => c.name).filter((c) => !excluded.has(c));
    const isFiles = spec.table === 'attachment';
    const header = isFiles ? [...names, 'file'] : names;

    const entry = zip.entry(`data/${spec.file}.csv`);
    await entry.write(BOM + csvRow(header) + '\r\n');
    await writeBundle(bundle, `${firstEntity ? '' : ','}${JSON.stringify(spec.file)}:[`);
    firstEntity = false;
    let rows = 0;
    const included = isFiles ? await includedFileIds(tx) : null;
    await pageTable(tx, spec, [...excluded], async (row) => {
      if (included) {
        row.file = included.has(row.id as string)
          ? filePath(row.id as string, String(row.filename ?? 'file'))
          : null;
      }
      await entry.write(csvRow(header.map((c) => cellOf(row[c]))) + '\r\n');
      await writeBundle(bundle, `${rows === 0 ? '\n' : ',\n'}${JSON.stringify(row)}`);
      rows += 1;
    });
    await entry.end();
    await writeBundle(bundle, rows === 0 ? ']' : '\n]');
    counts[spec.file] = rows;
    manifestEntities[spec.file] = {
      file: `data/${spec.file}.csv`,
      table: spec.table,
      rows,
      columns: header,
      ...(spec.window ? { window_days: spec.window.days } : {}),
    };
    await step(`data/${spec.file}.csv`);
  }
  await writeBundle(bundle, '}}\n');
  bundle.end();
  await once(bundle, 'close');

  // ---- data.json (copied from the temporary file)
  await zip.addStream('data.json', createReadStream(bundlePath), { compress: true });

  // ---- import/<entity>.csv
  const importFiles: Record<string, unknown> = {};
  const keys = await customFieldKeys(tx);
  const imports: Array<{
    name: string;
    entity: string;
    header: string[];
    write: (emit: (v: Array<string | number | null>) => Promise<void>) => Promise<number>;
  }> = [
    {
      name: 'locations',
      entity: 'location',
      header: LOCATION_HEADER,
      write: (e) => writeLocations(tx, e),
    },
    {
      name: 'departments',
      entity: 'department',
      header: DEPARTMENT_HEADER,
      write: (e) => writeDepartments(tx, e),
    },
    { name: 'people', entity: 'person', header: PERSON_HEADER, write: (e) => writePeople(tx, e) },
    {
      name: 'assets',
      entity: 'asset',
      header: [...ASSET_HEADER, ...keys.map((k) => `cf:${k}`)],
      write: (e) => writeAssets(tx, keys, e),
    },
  ];
  for (const f of imports) {
    const entry = zip.entry(`import/${f.name}.csv`);
    await entry.write(BOM + csvRow(f.header) + '\r\n');
    const rows = await f.write((values) => entry.write(csvRow(values) + '\r\n'));
    await entry.end();
    importFiles[f.name] = {
      file: `import/${f.name}.csv`,
      entity_type: f.entity,
      rows,
      columns: f.header,
    };
    await step(`import/${f.name}.csv`);
  }

  // ---- files/<id>/<filename>
  const missing: string[] = [];
  const changed: string[] = [];
  let fileCount = 0;
  let fileBytes = 0;
  let sinceStep = 0;
  await pageFiles(tx, async (f) => {
    try {
      // only the object that was scanned (security review 2026-12-16): one replaced after its scan is left out
      const info = f.etag ? await input.storage.head(f.storage_key) : null;
      if (f.etag && !info) throw new StorageNotFoundError(f.storage_key);
      if (info?.etag && info.etag !== f.etag) {
        changed.push(f.id);
      } else {
        const body = await input.storage.read(f.storage_key);
        fileBytes += await zip.addStream(filePath(f.id, f.filename), body);
        fileCount += 1;
      }
    } catch (err) {
      if (!(err instanceof StorageNotFoundError)) throw err;
      missing.push(f.id);
    }
    sinceStep += 1;
    if (sinceStep === 25) {
      sinceStep = 0;
      await step('files');
    }
  });
  counts.files = fileCount;

  // ---- manifest.json and README.md
  const manifest = {
    format: 'asset-tracker-data-export',
    format_version: FORMAT_VERSION,
    app_version: input.appVersion,
    database_schema: migration?.id ?? null,
    created_at: input.createdAt.toISOString(),
    export_id: input.exportId,
    organisation: { id: org?.id ?? null, name: org?.name ?? null },
    requested_by: input.requestedBy,
    encoding: 'CSV: UTF-8 with a byte order mark, CRLF, a header row; JSON: UTF-8',
    audit_log_window_days: AUDIT_WINDOW_DAYS,
    entities: manifestEntities,
    import_files: importFiles,
    files: { count: fileCount, bytes: fileBytes, missing, changed },
    not_exported: NOT_EXPORTED,
  };
  await zip.addText('manifest.json', JSON.stringify(manifest, null, 2) + '\n');
  await zip.addText(
    'README.md',
    readme({
      organisation: org?.name ?? '',
      createdAt: input.createdAt,
      appVersion: input.appVersion,
      counts,
      customFieldKeys: keys,
    }),
  );
  const sizeBytes = await zip.finish();
  return { path, sizeBytes, counts, fileCount, missingFiles: missing, changedFiles: changed };
}

/** A JSON value as one CSV cell: text as is, objects and arrays as JSON. */
function cellOf(v: unknown): string | number | boolean | null {
  if (v === null || v === undefined) return null;
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return v;
  return JSON.stringify(v);
}

async function writeBundle(stream: WriteStream, text: string): Promise<void> {
  if (!stream.write(text)) await once(stream, 'drain');
}

/** Readable columns of every exported table, in table order, with whether each is generated. */
async function columnsOf(tx: Tx): Promise<Map<string, ColumnInfo[]>> {
  const tables = EXPORTED_TABLES.map((t) => t.table);
  const rows = await tx.$queryRaw<
    Array<{ table_name: string; column_name: string; generated: boolean }>
  >`
    select table_name::text, column_name::text, (is_generated = 'ALWAYS') as generated
      from information_schema.columns
     where table_schema = 'app' and table_name = any(${tables}::text[])
     order by table_name, ordinal_position`;
  const out = new Map<string, ColumnInfo[]>();
  for (const r of rows) {
    const list = out.get(r.table_name) ?? [];
    list.push({ name: r.column_name, generated: r.generated });
    out.set(r.table_name, list);
  }
  return out;
}

/** Every row of one table (minus `excluded` columns) as a JSON object, by key, a page at a time. */
async function pageTable(
  tx: Tx,
  spec: ExportedTable,
  excluded: string[],
  emit: (row: Record<string, unknown>) => Promise<void>,
): Promise<void> {
  const key = spec.key ?? [{ name: 'id', type: 'uuid' as const }];
  const table = ident(spec.table);
  const order = Prisma.join(key.map((k) => Prisma.sql`t.${ident(k.name)}`));
  const window = spec.window
    ? Prisma.sql`and t.${ident(spec.window.column)} >= now() - make_interval(days => ${spec.window.days}::int)`
    : Prisma.empty;
  let last: unknown[] | null = null;
  for (;;) {
    const after: Prisma.Sql = last
      ? Prisma.sql`and (${order}) > (${Prisma.join(
          key.map((k, i) => Prisma.sql`${String(last![i])}::${ident(k.type)}`),
        )})`
      : Prisma.empty;
    const rows = await tx.$queryRaw<Array<{ r: Record<string, unknown> }>>`
      select to_jsonb(t) - ${excluded}::text[] as r
        from app.${table} t
       where true ${window} ${after}
       order by ${order}
       limit ${PAGE}`;
    for (const { r } of rows) await emit(r);
    if (rows.length < PAGE) return;
    const tail = rows[rows.length - 1]!.r;
    // the key columns are never excluded (they are ids, prefixes and times)
    last = key.map((k) => tail[k.name]);
  }
}

async function includedFileIds(tx: Tx): Promise<Set<string>> {
  const out = new Set<string>();
  let last: string | null = null;
  for (;;) {
    const after: Prisma.Sql = last ? Prisma.sql`and x.id > ${last}::uuid` : Prisma.empty;
    const rows = await tx.$queryRaw<Array<{ id: string }>>`
      select x.id from app.attachment x where ${INCLUDED_FILE} ${after} order by x.id limit ${PAGE}`;
    for (const r of rows) out.add(r.id);
    if (rows.length < PAGE) return out;
    last = rows[rows.length - 1]!.id;
  }
}

async function countFiles(tx: Tx): Promise<number> {
  const [row] = await tx.$queryRaw<Array<{ n: number }>>`
    select count(*)::int as n from app.attachment x where ${INCLUDED_FILE}`;
  return row?.n ?? 0;
}

async function pageFiles(tx: Tx, emit: (f: FileRow) => Promise<void>): Promise<void> {
  let last: string | null = null;
  for (;;) {
    const after: Prisma.Sql = last ? Prisma.sql`and x.id > ${last}::uuid` : Prisma.empty;
    const rows = await tx.$queryRaw<FileRow[]>`
      select x.id, x.filename, x.storage_key, x.etag
        from app.attachment x
       where ${INCLUDED_FILE} ${after}
       order by x.id
       limit 200`;
    for (const r of rows) await emit(r);
    if (rows.length < 200) return;
    last = rows[rows.length - 1]!.id;
  }
}
