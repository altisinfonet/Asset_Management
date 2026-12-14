import { createHash } from 'node:crypto';
import { z } from 'zod';
import { ApiProblem, type FieldError, MAX_LIMIT } from '../platform/index.js';
import { Prisma, type Tx } from '../tenancy/index.js';

/**
 * The report engine (M5-RPT-01, ED-72). A report is a SELECT over the tenant's tables (or the `security_invoker`
 * report views) written in its definition (`definitions.ts`); every row has a unique `row_key`, an optional `ref_id`
 * (the record the row is about) and one column per {@link ReportColumn}. The engine wraps it:
 *
 *   select r.*, <sort keys as text> from (<the report's select>) r where <after the cursor> order by <sort> limit n+1
 *
 * Tenant isolation is the transaction's row-level security (every table and view the SELECT reads); the location
 * scope is in the report's own WHERE (the asset list's conditions). Sorting: any sortable column, empty values LAST in
 * both directions (a leading "is empty" term, as the asset list does, ED-22), then `row_key` as the unique
 * tiebreaker. The cursor carries the sort-key values of the last row and is bound to the report, the sort and the
 * filters (a cursor of another report or filter is `400 invalid-cursor`).
 *
 * Money: a money column holds minor units; every report with money has ONE `currency` column for the row, so an
 * amount is always shown with its currency and nothing is ever added up across currencies (the per-currency totals
 * are separate rows, ED-72).
 */

export type ColumnType = 'text' | 'integer' | 'number' | 'money' | 'date' | 'datetime' | 'boolean';

export interface ReportColumn {
  key: string;
  label: string;
  type: ColumnType;
  sortable?: boolean;
  /** The value can be empty (sorts last in both directions). */
  nullable?: boolean;
  /** Not shown until the user picks it (the web's column chooser). */
  optional?: boolean;
  /**
   * A text column that holds a code: the words of each code. The rows keep the code; the web shows the words and
   * the CSV and XLSX exports write them.
   */
  labels?: Readonly<Record<string, string>>;
}

export type FilterType =
  'uuid' | 'uuid_list' | 'enum' | 'enum_list' | 'boolean' | 'date' | 'integer' | 'text';

/** What a uuid filter points at (the web offers a picker of that kind). */
export type FilterRef =
  | 'location'
  | 'category'
  | 'model'
  | 'status'
  | 'department'
  | 'person'
  | 'vendor'
  | 'manufacturer'
  | 'loaner_pool'
  | 'stocktake'
  | 'asset';

export interface ReportFilter {
  key: string;
  label: string;
  type: FilterType;
  options?: readonly string[];
  default?: string | number | boolean;
  min?: number;
  max?: number;
  ref?: FilterRef;
}

export type RowRef = 'asset' | 'license' | 'location' | 'stocktake' | 'category' | null;

export interface ReportDefinition<F = Record<string, unknown>> {
  key: string;
  name: string;
  description: string;
  /** Read permissions needed besides `report:read`; the location scope is the intersection of their scopes. */
  requires: readonly string[];
  /** What `ref_id` points at. */
  ref: RowRef;
  columns: readonly ReportColumn[];
  filters: readonly ReportFilter[];
  /** Parses the query-string record (unknown keys are refused before). */
  schema: z.ZodType<F>;
  defaultSort: string;
  /** The SELECT: `row_key`, `ref_id`, one column per {@link columns} (money in minor units, plus `currency`). */
  select(f: F): Prisma.Sql;
  /** Totals per currency: rows of `currency` and the money columns named in {@link totalColumns}. */
  totals?(f: F): Prisma.Sql;
  totalColumns?: readonly string[];
  /**
   * The column of {@link totals} that counts the report's rows, when the totals cover exactly the rows of
   * {@link select}: a first page asked with `include_total` then takes its total from the totals it reads anyway,
   * instead of evaluating the whole report a third time (the depreciation report, AUDIT B.92).
   */
  countColumn?: string;
}

/** Query parameters every report takes besides its filters. */
export const PAGING_PARAMS = ['limit', 'cursor', 'sort', 'include_total'] as const;

export const pagingSchema = z.object({
  limit: z.coerce.number().int().min(1).max(MAX_LIMIT).default(50),
  cursor: z.string().min(1).max(2048).optional(),
  sort: z.string().max(200).optional(),
  include_total: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
});
export type Paging = z.output<typeof pagingSchema>;

// ------------------------------------------------------------------------------------------------ filters

/**
 * The names in `keys` that are neither a filter of the report nor (when `paging` is set) a paging parameter. A list
 * ignores an unknown query parameter; a report refuses it, so a misspelled filter never shows every row (AT-006).
 */
export function unknownReportParams(
  def: ReportDefinition<unknown>,
  keys: readonly string[],
  paging: boolean,
): string[] {
  const known = new Set<string>([
    ...def.filters.map((f) => f.key),
    ...(paging ? PAGING_PARAMS : []),
  ]);
  return keys.filter((k) => !known.has(k));
}

/** Parses the filters; a bad value is `400` (query) or `422` (an export body) with the pointer prefix given. */
export function parseReportFilters<F>(
  def: ReportDefinition<F>,
  record: Record<string, string>,
  where: 'query' | 'body',
): F {
  const result = def.schema.safeParse(record);
  if (result.success) return result.data;
  const errors: FieldError[] = result.error.issues.map((i) => ({
    pointer:
      where === 'query'
        ? `query:${String(i.path[0] ?? '')}`
        : `/filters/${String(i.path[0] ?? '')}`,
    message: i.message,
    code: 'invalid',
  }));
  throw where === 'query'
    ? new ApiProblem({
        code: 'bad-request',
        detail: `Filter "${errors[0]?.pointer.split(':')[1] ?? ''}": ${errors[0]?.message ?? 'invalid'}`,
        errors,
      })
    : new ApiProblem({ code: 'validation', detail: 'The filters are not valid.', errors });
}

// ------------------------------------------------------------------------------------------------ sorting

interface SortTerm {
  /** SQL over the wrapped row `r`. */
  expr: string;
  /** The same as text (carried in the cursor). */
  text: string;
  cast: 'text' | 'numeric' | 'date' | 'timestamptz' | 'boolean';
  direction: 'asc' | 'desc';
  /** The leading "is empty" term of a nullable column (always ascending). */
  flag?: boolean;
}

const TS_TEXT = (e: string) =>
  `to_char(${e} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"+00"')`;

function valueTerm(col: ReportColumn, direction: 'asc' | 'desc'): SortTerm {
  const c = `r.${col.key}`;
  switch (col.type) {
    case 'text':
      return {
        expr: `coalesce(lower(${c}), '')`,
        text: `coalesce(lower(${c}), '')`,
        cast: 'text',
        direction,
      };
    case 'integer':
    case 'number':
    case 'money':
      return {
        expr: `coalesce(${c}::numeric, 0)`,
        text: `coalesce(${c}::numeric, 0)::text`,
        cast: 'numeric',
        direction,
      };
    case 'date':
      return {
        expr: `coalesce(${c}, date '0001-01-01')`,
        text: `coalesce(${c}, date '0001-01-01')::text`,
        cast: 'date',
        direction,
      };
    case 'datetime':
      return {
        expr: `coalesce(${c}, timestamptz '0001-01-01 00:00:00+00')`,
        text: TS_TEXT(`coalesce(${c}, timestamptz '0001-01-01 00:00:00+00')`),
        cast: 'timestamptz',
        direction,
      };
    case 'boolean':
      return {
        expr: `coalesce(${c}, false)`,
        text: `coalesce(${c}, false)::text`,
        cast: 'boolean',
        direction,
      };
  }
}

/** `?sort=` of a report: sortable columns only, `-` = descending; the report's default otherwise. */
export function reportSortTerms(
  def: ReportDefinition<unknown>,
  raw: string | undefined,
): SortTerm[] {
  const source = raw && raw.trim() ? raw : def.defaultSort;
  const terms: SortTerm[] = [];
  const seen = new Set<string>();
  for (const part of source.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const direction = trimmed.startsWith('-') ? 'desc' : 'asc';
    const key = trimmed.replace(/^[-+]/, '');
    const col = def.columns.find((c) => c.key === key && c.sortable);
    if (!col) {
      const allowed = def.columns.filter((c) => c.sortable).map((c) => c.key);
      throw new ApiProblem({
        code: 'bad-request',
        detail: `Query parameter "sort": "${key}" is not sortable. Allowed: ${allowed.join(', ')}.`,
        errors: [
          { pointer: 'query:sort', message: `unknown sort key "${key}"`, code: 'invalid_value' },
        ],
      });
    }
    if (seen.has(key)) continue;
    seen.add(key);
    if (col.nullable) {
      terms.push({
        expr: `(r.${col.key} is null)`,
        text: `(r.${col.key} is null)::text`,
        cast: 'boolean',
        direction: 'asc',
        flag: true,
      });
    }
    terms.push(valueTerm(col, direction));
  }
  const first = terms.find((t) => !t.flag);
  terms.push({
    expr: 'r.row_key',
    text: 'r.row_key',
    cast: 'text',
    direction: first?.direction ?? 'asc',
  });
  return terms;
}

// ------------------------------------------------------------------------------------------------ cursor

interface CursorPayload {
  v: 1;
  b: string;
  k: string[];
}

function binding(report: string, terms: SortTerm[], filters: unknown): string {
  const canonical = JSON.stringify([
    report,
    terms.map((t) => `${t.direction}:${t.expr}`),
    sorted(filters),
  ]);
  return createHash('sha256').update(canonical).digest('hex').slice(0, 16);
}

function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted);
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([, v]) => v !== undefined)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, v]) => [k, sorted(v)]),
    );
  }
  return value;
}

const SHAPE: Record<SortTerm['cast'], RegExp> = {
  // any text up to 600 characters (a NUL, which PostgreSQL text cannot hold, is refused in decode)
  text: /^[\s\S]{0,600}$/,
  numeric: /^-?\d{1,30}(\.\d{1,30})?$/,
  date: /^\d{4}-\d{2}-\d{2}$/,
  timestamptz: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}\+00$/,
  boolean: /^(true|false)$/,
};

function realDate(v: string): boolean {
  const d = new Date(`${v.slice(0, 10)}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v.slice(0, 10);
}

function invalidCursor(): ApiProblem {
  return new ApiProblem({
    code: 'invalid-cursor',
    detail: 'The cursor is not valid for this report. Start again without a cursor.',
    errors: [{ pointer: 'query:cursor', message: 'invalid cursor', code: 'invalid_cursor' }],
  });
}

function decode(cursor: string, terms: SortTerm[], bound: string): string[] {
  let payload: CursorPayload;
  try {
    payload = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as CursorPayload;
  } catch {
    throw invalidCursor();
  }
  if (
    !payload ||
    payload.v !== 1 ||
    payload.b !== bound ||
    !Array.isArray(payload.k) ||
    payload.k.length !== terms.length
  ) {
    throw invalidCursor();
  }
  payload.k.forEach((v, i) => {
    const cast = terms[i]!.cast;
    if (typeof v !== 'string' || !SHAPE[cast].test(v) || v.includes('\u0000')) {
      throw invalidCursor();
    }
    if ((cast === 'date' || cast === 'timestamptz') && !realDate(v)) throw invalidCursor();
  });
  return payload.k;
}

function keyset(terms: SortTerm[], values: string[]): Prisma.Sql {
  const alternatives = terms.map((term, i) => {
    const parts: Prisma.Sql[] = [];
    for (let j = 0; j < i; j++) {
      const t = terms[j]!;
      parts.push(Prisma.sql`${Prisma.raw(t.expr)} = ${values[j]}::${Prisma.raw(t.cast)}`);
    }
    const op = term.direction === 'asc' ? '>' : '<';
    parts.push(
      Prisma.sql`${Prisma.raw(term.expr)} ${Prisma.raw(op)} ${values[i]}::${Prisma.raw(term.cast)}`,
    );
    return Prisma.sql`(${Prisma.join(parts, ' and ')})`;
  });
  return Prisma.sql`(${Prisma.join(alternatives, ' or ')})`;
}

// ------------------------------------------------------------------------------------------------ rows

export type Money = { amount_minor: number; currency: string };
export type ReportValue = string | number | boolean | Money | null;

export interface ReportRowDto {
  id: string;
  ref_id: string | null;
  values: Record<string, ReportValue>;
}

type RawRow = Record<string, unknown>;

const num = (v: unknown): number | null => {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number') return v;
  if (typeof v === 'bigint') return Number(v);
  if (typeof v === 'object' && v !== null && 'toNumber' in v) {
    return (v as { toNumber(): number }).toNumber();
  }
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** One column's value of a raw row, as the API shows it. */
export function cellValue(col: ReportColumn, row: RawRow): ReportValue {
  const v = row[col.key];
  if (v === null || v === undefined) return null;
  switch (col.type) {
    case 'text':
      return String(v);
    case 'integer':
    case 'number':
      return num(v);
    case 'money': {
      const amount = num(v);
      const currency = row.currency;
      return amount === null || typeof currency !== 'string'
        ? null
        : { amount_minor: amount, currency };
    }
    case 'date':
      return v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10);
    case 'datetime':
      return v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString();
    case 'boolean':
      return Boolean(v);
  }
}

export function rowDto(def: ReportDefinition<unknown>, row: RawRow): ReportRowDto {
  const values: Record<string, ReportValue> = {};
  for (const col of def.columns) values[col.key] = cellValue(col, row);
  return {
    id: String(row.row_key),
    ref_id: row.ref_id === null || row.ref_id === undefined ? null : String(row.ref_id),
    values,
  };
}

export interface ReportPage {
  data: ReportRowDto[];
  page: { next_cursor: string | null; has_more: boolean; total?: number | null };
}

/** The statement of one page (exported for the performance suite's EXPLAIN). */
export function reportPageSql(
  def: ReportDefinition<unknown>,
  filters: unknown,
  terms: SortTerm[],
  after: string[] | null,
  take: number,
): Prisma.Sql {
  const keys = Prisma.raw(terms.map((t, i) => `, ${t.text} as k${i}`).join(''));
  const order = Prisma.raw(terms.map((t) => `${t.expr} ${t.direction}`).join(', '));
  const cond = after ? keyset(terms, after) : Prisma.sql`true`;
  return Prisma.sql`select r.* ${keys} from (${def.select(filters)}) r
    where ${cond} order by ${order} limit ${take}`;
}

/** One page of a report, in the caller's transaction. */
export async function reportPage(
  trx: Tx,
  def: ReportDefinition<unknown>,
  filters: unknown,
  paging: Paging,
  /** The number of rows of the whole report when the caller already knows it ({@link ReportDefinition.countColumn}). */
  knownTotal?: number,
): Promise<ReportPage> {
  const terms = reportSortTerms(def, paging.sort);
  const bound = binding(def.key, terms, filters);
  const after = paging.cursor ? decode(paging.cursor, terms, bound) : null;
  const rows = await trx.$queryRaw<RawRow[]>(
    reportPageSql(def, filters, terms, after, paging.limit + 1),
  );
  const hasMore = rows.length > paging.limit;
  const data = hasMore ? rows.slice(0, paging.limit) : rows;
  const last = data.at(-1);
  const page: ReportPage['page'] = {
    next_cursor:
      hasMore && last
        ? Buffer.from(
            JSON.stringify({ v: 1, b: bound, k: terms.map((_, i) => String(last[`k${i}`])) }),
            'utf8',
          ).toString('base64url')
        : null,
    has_more: hasMore,
  };
  if (paging.include_total && knownTotal !== undefined) {
    page.total = knownTotal;
  } else if (paging.include_total) {
    const [count] = await trx.$queryRaw<Array<{ n: bigint }>>`
      select count(*) as n from (${def.select(filters)}) r`;
    page.total = Number(count?.n ?? 0);
  }
  return { data: data.map((r) => rowDto(def, r)), page };
}

/** Every row of a report in the default or given sort, page by page (exports). */
export async function* reportRows(
  trx: Tx,
  def: ReportDefinition<unknown>,
  filters: unknown,
  sort: string | undefined,
  pageSize = 500,
): AsyncGenerator<RawRow> {
  const terms = reportSortTerms(def, sort);
  let after: string[] | null = null;
  for (;;) {
    const rows: RawRow[] = await trx.$queryRaw<RawRow[]>(
      reportPageSql(def, filters, terms, after, pageSize),
    );
    for (const r of rows) yield r;
    if (rows.length < pageSize) return;
    const last: RawRow = rows.at(-1)!;
    after = terms.map((_, i) => String(last[`k${i}`]));
  }
}

export interface CurrencyTotal {
  currency: string | null;
  values: Record<string, Money | number | null>;
}

/** Per-currency totals (never one sum across currencies); null when the report has none. */
export async function reportTotals(
  trx: Tx,
  def: ReportDefinition<unknown>,
  filters: unknown,
): Promise<CurrencyTotal[] | null> {
  if (!def.totals || !def.totalColumns) return null;
  const rows = await trx.$queryRaw<RawRow[]>(def.totals(filters));
  return rows.map((r) => {
    const currency = typeof r.currency === 'string' ? r.currency : null;
    const values: Record<string, Money | number | null> = {};
    for (const key of def.totalColumns!) {
      const amount = num(r[key]);
      values[key] =
        key === 'assets' || key === 'rows'
          ? amount
          : amount === null || currency === null
            ? null
            : { amount_minor: amount, currency };
    }
    return { currency, values };
  });
}
