import {
  licenseCreateSchema,
  licenseUpdateSchema,
  type LicensesService,
} from '../../licenses/index.js';
import type { RefResolver } from '../refs.js';
import { secretColumns } from '../secrets.js';
import type { MappedRecord } from '../types.js';
import { normKey } from '../values.js';
import { type Existing, type Prep, ServiceHandler } from './service-handler.js';
import { type HandlerEnv, type WorkRow, plainPointer } from './shared.js';

/** Plain fields of a licence row (the same key in the import and in the API body). */
const FIELDS = [
  'name',
  'seats',
  'key',
  'order_number',
  'purchase_date',
  'purchase_cost',
  'expiration_date',
  'licensed_to',
  'notes',
] as const;
/** What an update with `blank_cells: clear` may empty (never the name, the seats or the key). */
const CLEARABLE = [
  'order_number',
  'purchase_date',
  'purchase_cost',
  'expiration_date',
  'licensed_to',
  'notes',
] as const;
const REFS = [
  ['category', 'category_id'],
  ['manufacturer', 'manufacturer_id'],
  ['vendor', 'vendor_id'],
] as const;

/**
 * Licence imports (M5-LIC-04, ED-66): matched by product name (ignoring case and spaces) among the live licences;
 * written by `LicensesService` (the key is encrypted there, the audit never sees it). Categories are licence-kind
 * categories (the resolver looks them up and creates them as such). An empty key cell never removes a stored key.
 *
 * The key in the importer's own copy of the rows: when the commit writes a batch, the key cells of its rows and of
 * every row the dry run decided not to write are blanked in `import_row.raw` and removed from `import_row.mapped`,
 * so the row report, the error CSV and the 30-day import retention (ED-25) no longer hold them; the same for every
 * key-named column (`secretColumns`). Before the commit (analysis and dry run) the rows hold them, as every cell of
 * the file, but no response shows them (masked `[hidden]`, B.64); the uploaded file itself is kept for the import
 * retention like any import file, downloadable only with `license:reveal`. No verdict or message ever quotes the key.
 */
export class LicenseHandler extends ServiceHandler {
  protected readonly label = 'licence';
  protected readonly pointer = plainPointer({ manufacturer_id: 'manufacturer' });
  protected readonly createSchema = licenseCreateSchema;
  protected readonly updateSchema = licenseUpdateSchema;
  protected readonly identity = ['name'] as const;

  constructor(private readonly licenses: LicensesService) {
    super();
  }

  keys(rec: MappedRecord): { k1: string | null; k2: string | null } {
    const name = typeof rec.f.name === 'string' ? normKey(rec.f.name) : '';
    return { k1: name ? `name:${name}` : null, k2: null };
  }

  protected async prepare(
    env: HandlerEnv,
    resolver: RefResolver,
    rec: MappedRecord,
  ): Promise<Prep> {
    const prep: Prep = { issues: [], warnings: [], create: {}, update: {}, pending: false };
    for (const key of FIELDS) {
      if (rec.f[key] !== undefined) {
        prep.create[key] = rec.f[key];
        if (key !== 'name') prep.update[key] = rec.f[key];
      }
    }
    for (const [target, field] of REFS) {
      const text = rec.r[target];
      if (!text) continue;
      const res = await resolver.resolve(target, text);
      if (res.kind === 'found') {
        prep.create[field] = res.id;
        prep.update[field] = res.id;
        const made = resolver.createdName(res.id);
        if (made !== undefined)
          prep.warnings.push({
            field: target,
            code: 'will-create',
            message: `Will create ${target === 'manufacturer' ? 'publisher' : target} "${made}"`,
          });
      } else if (res.kind === 'create') {
        prep.pending = true;
        prep.warnings.push({
          field: target,
          code: 'will-create',
          message: `Will create ${target === 'manufacturer' ? 'publisher' : target} "${res.name}"`,
        });
      } else if (res.kind === 'error') prep.issues.push({ ...res.issue, field: target });
    }
    if (env.options.blank_cells === 'clear') {
      for (const target of rec.b) {
        if ((CLEARABLE as readonly string[]).includes(target)) prep.update[target] = null;
        for (const [ref, field] of REFS) if (target === ref) prep.update[field] = null;
      }
    }
    if (prep.create.name === undefined)
      prep.issues.push({ field: 'name', code: 'required', message: 'The row has no product.' });
    if (prep.create.seats === undefined)
      prep.issues.push({
        field: 'seats',
        code: 'required',
        message: 'The row has no number of seats.',
      });
    return prep;
  }

  protected async lookup(env: HandlerEnv, recs: MappedRecord[]) {
    const names = new Set<string>();
    for (const r of recs) if (typeof r.f.name === 'string') names.add(normKey(r.f.name));
    const rows = names.size
      ? await env.tx.$queryRaw<Array<{ id: string; name: string; version: number; k: string }>>`
          select id, name, version, lower(regexp_replace(btrim(name), '\\s+', ' ', 'g')) as k
            from app.license
           where archived_at is null
             and lower(regexp_replace(btrim(name), '\\s+', ' ', 'g')) = any(${[...names]}::text[])`
      : [];
    return (i: number): { hit: Existing | null } => {
      const r = recs[i]!;
      const n = typeof r.f.name === 'string' ? normKey(r.f.name) : '';
      const hit = n ? rows.find((x) => x.k === n) : undefined;
      return { hit: hit ? { id: hit.id, version: hit.version, label: hit.name } : null };
    };
  }

  protected async doCreate(
    env: HandlerEnv,
    body: Record<string, unknown>,
    meta: Record<string, unknown>,
  ): Promise<string> {
    const res = await this.licenses.create(env.auth, body as never, meta);
    return res.data.id;
  }

  protected async doUpdate(
    env: HandlerEnv,
    id: string,
    body: Record<string, unknown>,
    meta: Record<string, unknown>,
  ): Promise<number> {
    const res = await this.licenses.update(env.auth, id, { kind: 'any' }, body as never, meta);
    return res.version;
  }

  protected async currentOf(env: HandlerEnv, id: string) {
    const row = await env.tx.license.findUnique({ where: { id } });
    if (!row || row.archived_at) return null;
    // the before-image of an update never carries the encrypted key
    const { key_secret: _k, ...rest } = row;
    return { version: row.version, row: rest as unknown as Record<string, unknown> };
  }

  /**
   * Before a commit batch is written: the key cells of its rows (already read into memory) and of the rows the
   * dry run decided not to write are blanked in the importer's copy. Runs outside the row savepoints, so a row
   * that fails keeps nothing either.
   */
  async begin(env: HandlerEnv, rows: WorkRow[]): Promise<void> {
    await forgetKeys(
      env,
      rows.map((r) => r.row_no),
    );
  }
}

/**
 * Blanks the key cells in the importer's copy of these rows and of every row the commit will not write: the column
 * mapped to the key and every key-named column (`secretColumns`, ED-66).
 */
async function forgetKeys(env: HandlerEnv, rowNos: number[]): Promise<void> {
  await env.tx.$executeRaw`
    update app.import_row set mapped = mapped #- '{f,key}'
     where job_id = ${env.job.id}::uuid and mapped is not null
       and (row_no = any(${rowNos}::int[]) or plan in ('skip', 'error'))`;
  const indexes = new Set(secretColumns(env.job));
  const col = env.columns.find((c) => c.target === 'key');
  if (col) indexes.add(col.index);
  for (const i of indexes) {
    const index = String(i);
    await env.tx.$executeRaw`
      update app.import_row
         set raw = jsonb_set(raw, array[${index}::text], '""'::jsonb, false)
       where job_id = ${env.job.id}::uuid
         and (row_no = any(${rowNos}::int[]) or plan in ('skip', 'error'))
         and jsonb_array_length(raw) > ${i}::int`;
  }
}
