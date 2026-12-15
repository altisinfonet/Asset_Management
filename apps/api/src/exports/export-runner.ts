import { Inject, Injectable } from '@nestjs/common';
import {
  DEFAULT_LOCALE,
  dayInZone,
  formatDayForFile,
  formatNumberForFile,
  formatUtcOffset,
  localeFormats,
  utcOffsetMinutes,
} from '@assettracker/schemas';
import { z } from 'zod';
import { AuditLogService, auditLogFilterSchema } from '../audit-log/index.js';
import type { TenantJobContext } from '../jobs/index.js';
import { LocationsService, locationListSchema } from '../locations/index.js';
import { ApiProblem } from '../platform/index.js';
import { PeopleService, personListSchema } from '../people/index.js';
import {
  AUDIT_WRITER,
  OUTBOX_PUBLISHER,
  STORAGE_ADAPTER,
  type AuditWriter,
  type OutboxPublisher,
  type StorageAdapter,
} from '../ports/index.js';
import { AssetsFacade, type TxScope, inSavepoint } from '../registry/index.js';
import { newObjectKey } from '../storage/index.js';
import { StocktakesService, itemListSchema } from '../stocktakes/index.js';
import { tenantTimeZone, type Tx } from '../tenancy/index.js';
import { type ReportDefinition, ReportsService, reportByKey } from '../reports/index.js';
import { type Cell, CsvWriter, decimalOf } from './csv.js';
import type { ExportFormat, ExportResource, ExportValueFormat } from './schemas.js';
import { XLSX_CONTENT_TYPE, type XlsxCell, XlsxWriter } from './xlsx.js';

/** Queue names (src/jobs/catalogue.ts). */
export const EXPORT_JOB = 'export.run';
export const EXPORT_SWEEP_JOB = 'export.sweep';

/** An export file is deleted this long after it was written. */
export const EXPORT_TTL_HOURS = 24;
/** The most rows one export may hold (the file is assembled in memory before it is stored). */
export const EXPORT_MAX_ROWS = 100_000;
const PAGE = 200;
const RETRY_LIMIT = 2;

/** A failure the user can act on (bad filters, too many rows): recorded on the job, never retried. */
export class ExportFailure extends Error {}

type Row = Record<string, unknown>;

/** A CSV or XLSX file being written (M5-RPT-02: the same builders write either). */
interface TableWriter {
  rows: number;
  add(values: readonly XlsxCell[]): void;
  toBuffer(): Buffer;
}
type Open = (header: readonly string[]) => TableWriter;

const CONTENT_TYPE: Record<ExportFormat, string> = {
  csv: 'text/csv; charset=utf-8',
  xlsx: XLSX_CONTENT_TYPE,
};
const uuid = z.uuid();

/**
 * ED-84: an instant in an export, in the organisation's time zone: in CSV the ISO 8601 local time with its offset
 * (`2026-12-11T23:30:00.000+05:30`, the same instant as `...18:00:00.000Z`), in XLSX the local wall clock (an Excel
 * date-time has no zone).
 */
export function datetimeCell(
  at: Date | string,
  xlsx: boolean,
  zone: string,
  values: CsvValues = ISO_VALUES,
): XlsxCell {
  const d = at instanceof Date ? at : new Date(at);
  if (Number.isNaN(d.getTime())) return null;
  const wall = new Date(d.getTime() + utcOffsetMinutes(zone, d) * 60_000);
  if (xlsx) return { date: wall, dateOnly: false };
  // ED-87: the regional format's day and a 24-hour time, in the organisation's zone (`15.12.2026 23:30`)
  if (values.regional) {
    const iso = wall.toISOString();
    return { raw: `${formatDayForFile(iso.slice(0, 10), values.locale)} ${iso.slice(11, 16)}` };
  }
  return `${wall.toISOString().slice(0, 23)}${formatUtcOffset(zone, d)}`;
}

/** Display value of a custom field: text and numbers as such, lists joined with `|`. */
function customValue(value: unknown): Cell {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  if (Array.isArray(value)) return value.map((v) => String(v)).join('|');
  return JSON.stringify(value);
}

const day = (v: unknown): string | null => (typeof v === 'string' ? v.slice(0, 10) : null);

/**
 * ED-87: how a CSV export writes dates and numbers: machine format (ISO 8601 days, a decimal point, as before 0.8.0)
 * or the organisation's regional format (its day order and separator, its decimal separator, never a thousands
 * separator; Latin digits). XLSX cells are typed and are never affected. Text is never touched (a serial number that
 * looks like a number stays as it is).
 */
export interface CsvValues {
  regional: boolean;
  locale: string;
}
export const ISO_VALUES: CsvValues = { regional: false, locale: DEFAULT_LOCALE };

/** A calendar day (`YYYY-MM-DD`) of a CSV in the value format. */
export function dayCell(v: string | null | undefined, values: CsvValues = ISO_VALUES): XlsxCell {
  if (v === null || v === undefined || v === '') return null;
  return values.regional ? { raw: formatDayForFile(v, values.locale) } : v;
}

/** A decimal written as text (`1234.50`) of a CSV in the value format. */
export function decimalCell(text: string | null, values: CsvValues = ISO_VALUES): XlsxCell {
  if (text === null) return null;
  return values.regional ? { raw: formatNumberForFile(text, values.locale) } : text;
}

/** A number of a CSV in the value format. */
export function numberCell(n: number | null, values: CsvValues = ISO_VALUES): XlsxCell {
  if (n === null || !Number.isFinite(n)) return null;
  return values.regional ? { raw: formatNumberForFile(n, values.locale) } : n;
}

/**
 * `export.run` { tenantId, exportId } (M2-REG-02): reads the list with the stored filters, page by page
 * through the same services the list endpoints use, builds the CSV and stores it through the
 * StorageAdapter under a tenant-prefixed key. Runs in the worker's tenant transaction as the user that
 * asked (their id scopes the queries; the permission was checked when the export was requested).
 *
 * A deterministic failure (a filter that no longer parses, more than {@link EXPORT_MAX_ROWS} rows) marks
 * the export `failed` with a sentence and is not retried; an unexpected one is retried by the queue and,
 * on the last attempt, also recorded as failed (the work runs in a savepoint so the transaction survives
 * to write that). The file is removed again when anything after writing it fails.
 */
@Injectable()
export class ExportRunner {
  constructor(
    private readonly assets: AssetsFacade,
    private readonly people: PeopleService,
    private readonly locations: LocationsService,
    private readonly stocktakes: StocktakesService,
    private readonly reports: ReportsService,
    private readonly auditLog: AuditLogService,
    @Inject(STORAGE_ADAPTER) private readonly storage: StorageAdapter,
    @Inject(AUDIT_WRITER) private readonly audit: AuditWriter,
    @Inject(OUTBOX_PUBLISHER) private readonly outbox: OutboxPublisher,
  ) {}

  async run(
    payload: { tenantId: string; exportId?: unknown },
    ctx: TenantJobContext,
  ): Promise<void> {
    const { tx } = ctx;
    const id = String(payload.exportId ?? '');
    if (!uuid.safeParse(id).success) {
      ctx.logger.warn('export.run payload has no valid exportId');
      return;
    }
    const [locked] = await tx.$queryRaw<Array<{ status: string }>>`
      select status from app.export_job where id = ${id}::uuid for update`;
    if (!locked || (locked.status !== 'queued' && locked.status !== 'running')) {
      ctx.logger.info({ export_id: id }, 'export skipped: not a queued export');
      return;
    }
    const job = await tx.export_job.findUniqueOrThrow({ where: { id } });
    const scope: TxScope = {
      tenantId: ctx.tenantId,
      principalId: job.requested_by,
      // M2-LOC-03 (ED-26): exactly the location scope the request had
      locationScope: job.location_scoped ? job.location_scope : null,
    };

    let key: string | null = null;
    const format: ExportFormat = job.format === 'xlsx' ? 'xlsx' : 'csv';
    const filters = job.filters as Record<string, string>;
    const report = job.resource === 'report' ? (reportByKey(filters.report ?? '') ?? null) : null;
    const zone = await tenantTimeZone(tx);
    // ED-87: the regional value format applies to CSV only (XLSX cells are typed)
    const tenantRow = await tx.tenant.findFirst({ select: { locale: true } });
    const values: CsvValues = {
      regional: format === 'csv' && (job.value_format as ExportValueFormat) === 'regional',
      locale: tenantRow?.locale ?? DEFAULT_LOCALE,
    };
    const delimiter =
      values.regional && localeFormats(values.locale).decimal === 'comma' ? ';' : ',';
    const open: Open = (header) =>
      format === 'xlsx'
        ? new XlsxWriter(header, report?.name ?? job.resource)
        : new CsvWriter(header, delimiter);
    try {
      const built = await inSavepoint(tx, () =>
        this.build(
          tx,
          scope,
          job.resource as ExportResource,
          filters,
          job.columns,
          open,
          zone,
          values,
        ),
      );
      key = newObjectKey(ctx.tenantId, { variant: format });
      const body = built.toBuffer();
      await this.storage.write(key, body, { contentType: CONTENT_TYPE[format] });
      const now = new Date();
      const base = report ? report.key.replace(/_/g, '-') : job.resource.replace(/_/g, '-');
      const filename = `${base}-${dayInZone(zone, now)}.${format}`;
      await tx.export_job.update({
        where: { id },
        data: {
          status: 'succeeded',
          row_count: built.rows,
          size_bytes: BigInt(body.length),
          filename,
          storage_key: key,
          completed_at: now,
          expires_at: new Date(now.getTime() + EXPORT_TTL_HOURS * 3_600_000),
          error: null,
        },
      });
      await this.audit.write(tx, {
        action: 'export.completed',
        entityType: 'export',
        entityId: id,
        meta: {
          resource: job.resource,
          format,
          ...(report ? { report: report.key } : {}),
          rows: built.rows,
          bytes: body.length,
          requested_by: job.requested_by,
        },
      });
      await this.outbox.publish(tx, {
        type: 'export.completed',
        aggregateType: 'export',
        aggregateId: id,
        payload: { requestedBy: job.requested_by, rows: built.rows },
      });
    } catch (err) {
      if (key) await this.storage.delete(key).catch(() => undefined);
      const message = failureMessage(err);
      if (message === null && ctx.retryCount < RETRY_LIMIT) throw err;
      await tx.export_job.update({
        where: { id },
        data: {
          status: 'failed',
          error: message ?? 'The export could not be produced. Try again later.',
          completed_at: new Date(),
        },
      });
      await this.audit.write(tx, {
        action: 'export.failed',
        entityType: 'export',
        entityId: id,
        meta: { resource: job.resource, requested_by: job.requested_by },
      });
      ctx.logger.warn({ export_id: id, err: String(err) }, 'export failed');
    }
  }

  /** `export.sweep` { tenantId }: deletes the files of exports past their retention. */
  async sweep(_payload: { tenantId: string }, ctx: TenantJobContext): Promise<void> {
    const { tx } = ctx;
    const due = await tx.export_job.findMany({
      where: { status: 'succeeded', expires_at: { lte: new Date() } },
      select: { id: true, storage_key: true },
      take: 200,
    });
    for (const job of due) {
      if (job.storage_key) await this.storage.delete(job.storage_key);
      await tx.export_job.update({
        where: { id: job.id },
        data: { status: 'expired', storage_key: null },
      });
    }
    if (due.length > 0) ctx.logger.info({ expired: due.length }, 'export files expired');
  }

  // ----------------------------------------------------------------------------- the builders

  private async build(
    tx: Tx,
    scope: TxScope,
    resource: ExportResource,
    filters: Record<string, string>,
    columns: readonly string[],
    open: Open,
    zone: string,
    values: CsvValues = ISO_VALUES,
  ): Promise<TableWriter> {
    switch (resource) {
      case 'assets':
        return this.buildAssets(tx, scope, filters, open, values);
      case 'people':
        return this.buildPeople(tx, scope, filters, open);
      case 'locations':
        return this.buildLocations(tx, scope, filters, open, values);
      case 'stocktake_items':
        return this.buildStocktakeItems(scope, filters, open, zone, values);
      case 'report':
        return this.buildReport(scope, filters, columns, open, zone, values);
      case 'audit_log':
        return this.buildAuditLog(tx, filters, open, zone, values);
    }
  }

  private add(csv: TableWriter, values: readonly XlsxCell[]): void {
    if (csv.rows >= EXPORT_MAX_ROWS) {
      throw new ExportFailure(
        `The export has more than ${EXPORT_MAX_ROWS.toLocaleString('en')} rows. Narrow the filters and try again.`,
      );
    }
    csv.add(values);
  }

  private async buildAssets(
    tx: Tx,
    scope: TxScope,
    filters: Record<string, string>,
    open: Open,
    values: CsvValues,
  ): Promise<TableWriter> {
    const defs = await tx.custom_field_def.findMany({
      where: { archived_at: null },
      orderBy: [{ position: 'asc' }, { key: 'asc' }],
      select: { key: true },
    });
    const keys = [...new Set(defs.map((d) => d.key))];
    const csv = open([
      'asset_tag',
      'name',
      'serial',
      'category',
      'model',
      'status',
      'location',
      'department',
      'assigned_to',
      'expected_return',
      'vendor',
      'purchase_date',
      'purchase_cost',
      'currency',
      'order_number',
      'warranty_end',
      'notes',
      'label_code',
      'archived',
      ...keys.map((k) => `cf:${k}`),
    ]);
    let cursor: string | null = null;
    do {
      const page: { data: Row[]; page: { next_cursor: string | null } } = await this.assets.list(
        scope,
        {
          ...filters,
          limit: String(PAGE),
          expand: 'model,category,location,vendor,department',
          ...(cursor ? { cursor } : {}),
        },
      );
      for (const a of page.data) {
        const ex = (a.expanded ?? {}) as Record<string, { name?: string } | null>;
        const status = a.status as { name: string } | undefined;
        const current = a.current_assignment as {
          target_name: string | null;
          expected_return: string | null;
        } | null;
        const cost = a.purchase_cost as { amount_minor: number; currency: string } | null;
        const custom = (a.custom_data ?? {}) as Record<string, unknown>;
        this.add(csv, [
          a.asset_tag as string,
          a.name as string | null,
          a.serial as string | null,
          ex.category?.name ?? null,
          ex.model?.name ?? null,
          status?.name ?? null,
          ex.location?.name ?? null,
          ex.department?.name ?? null,
          current?.target_name ?? null,
          dayCell(current?.expected_return, values),
          ex.vendor?.name ?? null,
          dayCell(day(a.purchase_date), values),
          decimalCell(cost ? decimalOf(cost.amount_minor, cost.currency) : null, values),
          cost?.currency ?? null,
          a.order_number as string | null,
          dayCell(day(a.warranty_end), values),
          a.notes as string | null,
          a.label_code as string | null,
          a.archived_at ? 'yes' : 'no',
          ...keys.map((k) => customValue(custom[k])),
        ]);
      }
      cursor = page.page.next_cursor;
    } while (cursor);
    return csv;
  }

  private async buildPeople(
    tx: Tx,
    scope: TxScope,
    filters: Record<string, string>,
    open: Open,
  ): Promise<TableWriter> {
    const parsed = personListSchema.safeParse({ ...filters, limit: String(PAGE) });
    if (!parsed.success) throw new ExportFailure(filterMessage(parsed.error.issues[0]));
    const places = new Map(
      (await tx.location.findMany({ select: { id: true, name: true } })).map((l) => [l.id, l.name]),
    );
    const csv = open([
      'display_name',
      'first_name',
      'last_name',
      'email',
      'phone',
      'employee_ref',
      'department',
      'job_title',
      'kind',
      'status',
      'location',
      'notes',
      'archived',
    ]);
    let cursor: string | undefined;
    do {
      const page = await this.people.list(scope, { ...parsed.data, ...(cursor ? { cursor } : {}) });
      for (const p of page.data) {
        this.add(csv, [
          p.display_name as string,
          p.first_name as string | null,
          p.last_name as string | null,
          p.email as string | null,
          p.phone as string | null,
          p.employee_ref as string | null,
          p.department as string | null,
          p.job_title as string | null,
          p.kind as string,
          p.status as string,
          p.location_id ? (places.get(p.location_id as string) ?? null) : null,
          p.notes as string | null,
          p.archived_at ? 'yes' : 'no',
        ]);
      }
      cursor = page.page.next_cursor ?? undefined;
    } while (cursor);
    return csv;
  }

  private async buildLocations(
    tx: Tx,
    scope: TxScope,
    filters: Record<string, string>,
    open: Open,
    values: CsvValues,
  ): Promise<TableWriter> {
    const parsed = locationListSchema.safeParse({ ...filters, limit: String(PAGE) });
    if (!parsed.success) throw new ExportFailure(filterMessage(parsed.error.issues[0]));
    const names = new Map(
      (await tx.location.findMany({ select: { id: true, name: true } })).map((l) => [l.id, l.name]),
    );
    const csv = open([
      'name',
      'path',
      'parent',
      'kind',
      'code',
      'address_line1',
      'address_line2',
      'city',
      'region',
      'postal_code',
      'country',
      'latitude',
      'longitude',
      'notes',
      'archived',
    ]);
    let cursor: string | undefined;
    do {
      const page = await this.locations.list(scope, {
        ...parsed.data,
        ...(cursor ? { cursor } : {}),
      });
      for (const l of page.data) {
        const address = (l.address ?? {}) as Record<string, string | null>;
        const ancestors = (l.ancestor_ids as string[] | undefined) ?? [];
        this.add(csv, [
          l.name as string,
          ancestors.map((a) => names.get(a) ?? '').join(' / '),
          l.parent_id ? (names.get(l.parent_id as string) ?? null) : null,
          l.kind as string,
          l.code as string | null,
          address.line1 ?? null,
          address.line2 ?? null,
          address.city ?? null,
          address.region ?? null,
          address.postal_code ?? null,
          address.country ?? null,
          numberCell(
            l.latitude === null || l.latitude === undefined ? null : Number(l.latitude),
            values,
          ),
          numberCell(
            l.longitude === null || l.longitude === undefined ? null : Number(l.longitude),
            values,
          ),
          l.notes as string | null,
          l.archived_at ? 'yes' : 'no',
        ]);
      }
      cursor = page.page.next_cursor ?? undefined;
    } while (cursor);
    return csv;
  }

  /**
   * M3-STK-03: one stocktake's items (the variance with `variance=true`), in the item list's order,
   * through the same reader as `GET /v1/stocktakes/{id}/items`, so the requester's scope applies the
   * same way.
   */
  private async buildStocktakeItems(
    scope: TxScope,
    filters: Record<string, string>,
    open: Open,
    zone: string,
    values: CsvValues,
  ): Promise<TableWriter> {
    const { stocktake_id: stocktakeId, ...rest } = filters;
    const parsed = itemListSchema.safeParse({ ...rest, limit: String(PAGE) });
    if (!parsed.success) throw new ExportFailure(filterMessage(parsed.error.issues[0]));
    if (!stocktakeId || !uuid.safeParse(stocktakeId).success) {
      throw new ExportFailure('The export does not name a stocktake.');
    }
    const csv = open([
      'asset_tag',
      'asset_name',
      'code',
      'expected',
      'result',
      'method',
      'registered_location',
      'counted_location',
      'misplaced',
      'counted_at',
      'counted_by',
      'status',
      'resolution',
      'resolution_status',
      'resolution_error',
      'checked_out_to',
      'checked_out_due',
      'flagged',
    ]);
    let cursor: string | undefined;
    do {
      const page = await this.stocktakes.listItems(scope, stocktakeId, {
        ...parsed.data,
        ...(cursor ? { cursor } : {}),
      });
      for (const i of page.data) {
        this.add(csv, [
          i.asset_tag,
          i.asset_name,
          i.asset_id ? null : i.code,
          i.expected ? 'yes' : 'no',
          i.result,
          i.method,
          i.expected_location_name,
          i.scanned_location_name,
          i.misplaced ? 'yes' : 'no',
          i.counted_at ? datetimeCell(i.counted_at, false, zone, values) : null,
          i.counted_by_name,
          i.asset_status_name,
          i.resolution,
          i.resolution_status,
          i.resolution_error,
          i.checked_out?.holder_name ?? null,
          dayCell(i.checked_out?.due_on, values),
          i.flagged ? 'yes' : 'no',
        ]);
      }
      cursor = page.page.next_cursor ?? undefined;
    } while (cursor);
    return csv;
  }

  /**
   * M5-RPT-02 (ED-72): a standard report, every row in the report's default order, the columns asked for (all of
   * them when none were), headed by their labels. A money column is written as a decimal number in its row's
   * currency and is never without the `currency` column (added after the first money column when it was not
   * chosen): an amount is never shown without its currency, and the export adds nothing up.
   */
  private async buildReport(
    scope: TxScope,
    filters: Record<string, string>,
    columns: readonly string[],
    open: Open,
    zone: string,
    values: CsvValues,
  ): Promise<TableWriter> {
    const { report: key, ...rest } = filters;
    const def = reportByKey(key ?? '');
    if (!def) throw new ExportFailure('The report of this export does not exist any more.');
    const cols = reportColumns(def, columns);
    const out = open(cols.map((c) => c.label));
    const xlsx = out instanceof XlsxWriter;
    await this.reports.exportRows(scope, def, rest, (row) => {
      this.add(
        out,
        cols.map((c) => exportCell(c, row, xlsx, zone, values)),
      );
    });
    return out;
  }

  /**
   * M5-AUD-01 (ED-73): the audit log with the list's filters, newest first, through the same reader as
   * `GET /v1/audit-log` (row-level security, the diff redacted again, the names as they are now). The changes are
   * one JSON cell; times are in the organisation's time zone (ED-84: with the offset in CSV, real date-times in XLSX).
   */
  private async buildAuditLog(
    tx: Tx,
    filters: Record<string, string>,
    open: Open,
    zone: string,
    values: CsvValues,
  ): Promise<TableWriter> {
    const parsed = auditLogFilterSchema.safeParse(filters);
    if (!parsed.success) throw new ExportFailure(filterMessage(parsed.error.issues[0]));
    const out = open([
      'at',
      'actor',
      'actor_type',
      'actor_user_id',
      'action',
      'entity_type',
      'entity_id',
      'entity_name',
      'ip',
      'user_agent',
      'request_id',
      'changes',
    ]);
    const xlsx = out instanceof XlsxWriter;
    let cursor: string | undefined;
    do {
      const page = await this.auditLog.page(tx, {
        ...parsed.data,
        limit: PAGE,
        ...(cursor ? { cursor } : {}),
      });
      for (const e of page.data) {
        this.add(out, [
          datetimeCell(e.at, xlsx, zone, values),
          e.actor_name,
          e.actor_type,
          e.actor_user_id,
          e.action,
          e.entity_type,
          e.entity_id,
          e.entity_name,
          e.ip,
          e.user_agent,
          e.request_id,
          e.diff ? JSON.stringify(e.diff) : null,
        ]);
      }
      cursor = page.page.next_cursor ?? undefined;
    } while (cursor);
    return out;
  }
}

type ReportColumn = ReportDefinition<unknown>['columns'][number];

/** The columns of a report export, in the order asked for; the currency follows the first money column. */
export function reportColumns(
  def: ReportDefinition<unknown>,
  keys: readonly string[],
): ReportColumn[] {
  const picked =
    keys.length > 0
      ? keys
          .map((k) => def.columns.find((c) => c.key === k))
          .filter((c): c is ReportColumn => c !== undefined)
      : [...def.columns];
  const currency = def.columns.find((c) => c.key === 'currency');
  if (currency && !picked.includes(currency) && picked.some((c) => c.type === 'money')) {
    const at = picked.findIndex((c) => c.type === 'money');
    picked.splice(at + 1, 0, currency);
  }
  return picked;
}

/**
 * One cell of a report row: dates as real dates in XLSX and ISO text in CSV, money as a decimal number, the words of
 * a code column.
 */
export function exportCell(
  col: ReportColumn,
  row: Row,
  xlsx: boolean,
  zone = 'UTC',
  values: CsvValues = ISO_VALUES,
): XlsxCell {
  const v = row[col.key];
  if (v === null || v === undefined) return null;
  switch (col.type) {
    case 'money': {
      const currency = typeof row.currency === 'string' ? row.currency : null;
      if (!currency) return null;
      const text = decimalOf(Number(v), currency);
      return xlsx ? Number(text) : decimalCell(text, values);
    }
    case 'date': {
      const d = v instanceof Date ? v : new Date(`${String(v).slice(0, 10)}T00:00:00Z`);
      return xlsx ? { date: d, dateOnly: true } : dayCell(d.toISOString().slice(0, 10), values);
    }
    case 'datetime': {
      return datetimeCell(v instanceof Date ? v : String(v), xlsx, zone, values);
    }
    case 'integer':
    case 'number':
      return xlsx ? Number(v) : numberCell(Number(v), values);
    case 'boolean':
      return v ? 'yes' : 'no';
    case 'text':
      // a code column writes its words (`Check-out`, not `checkout`)
      return col.labels?.[String(v)] ?? String(v);
  }
}

function filterMessage(issue: z.core.$ZodIssue | undefined): string {
  return `The filters are not valid any more (${issue ? `${issue.path.join('.')}: ${issue.message}` : 'unknown'}).`;
}

/** A sentence for a failure the user can act on; null for anything unexpected (retried). */
function failureMessage(err: unknown): string | null {
  if (err instanceof ExportFailure) return err.message;
  if (err instanceof ApiProblem && err.getStatus() < 500) {
    return `The filters are not valid any more: ${err.detail ?? err.message}`.slice(0, 400);
  }
  return null;
}
