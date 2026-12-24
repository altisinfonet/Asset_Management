import { Inject, Injectable } from '@nestjs/common';
import { REDACTED, redactSensitive } from '../audit/index.js';
import { currentRequestId } from '../context/request-context.js';
import { csvRow } from '../exports/index.js';
import { uuidv7 } from '../ids/uuidv7.js';
import { DEFAULT_LIMIT, nextTsIdCursor, readTsIdCursor } from '../platform/index.js';
import { Prisma, type Tx } from '../tenancy/index.js';
import { type OperatorAuditAction } from './operator-actions.js';
import { OPERATOR_DB, type OperatorDb, operatorTx } from './operator-db.js';
import type { AuditFilters, AuditListQuery } from './operator.schemas.js';

/** What an operator did (identity.operator_audit.action): one of `OPERATOR_ACTIONS`. */
export type OperatorAction = OperatorAuditAction;

export interface OperatorAuditEntry {
  action: OperatorAction;
  outcome?: 'succeeded' | 'failed';
  operatorId?: string | null;
  /** The operator's email; for a failed sign-in, the email that was tried. */
  subject?: string | null;
  tenantId?: string | null;
  client?: { ip: string | null; userAgent: string | null } | null;
  detail?: Record<string, unknown>;
}

/** At most this many lines in one CSV export (newest first). */
export const AUDIT_EXPORT_MAX_ROWS = 100_000;
const EXPORT_BATCH = 1000;
const SUPPORT_REQUEST: OperatorAuditAction = 'operator.support.request';

/**
 * The control-plane operator audit log (M4-TOPS-01, ED-58): every operator action and every sign-in attempt,
 * with the operator, the action, the organisation, the time and the IP. Append-only for `app_operator` (SELECT
 * and INSERT only). Never the tenant audit log: an organisation's own log is written separately, as the system,
 * where the action changed something inside it (the resent invitation).
 */
@Injectable()
export class OperatorAuditService {
  constructor(@Inject(OPERATOR_DB) private readonly db: OperatorDb) {}

  /** Writes inside `trx` (an operator transaction) when given, otherwise in its own transaction. Answers its time. */
  async record(entry: OperatorAuditEntry, trx?: Tx): Promise<Date> {
    const write = (t: Tx) =>
      t.operator_audit.create({
        data: {
          id: uuidv7(),
          action: entry.action,
          outcome: entry.outcome ?? 'succeeded',
          operator_id: entry.operatorId ?? null,
          subject: entry.subject?.slice(0, 320) ?? null,
          tenant_id: entry.tenantId ?? null,
          ip: entry.client?.ip ?? null,
          user_agent: entry.client?.userAgent ?? null,
          request_id: currentRequestId() ?? null,
          detail: (entry.detail ?? {}) as Prisma.InputJsonValue,
        },
        select: { id: true, at: true },
      });
    const row = trx ? await write(trx) : await operatorTx(this.db, write);
    return row.at;
  }

  /**
   * `GET /v1/operator/audit-events`: newest first, keyset on (at, id), every filter bound to the cursor. With
   * `group=support_session` the requests of one support session (`operator.support.request`) come back as ONE
   * entry, placed at its latest request and carrying `group` (how many, how many refused, the first and last
   * time). The grouping runs over every matching request in the database, not over a page, so a session is never
   * split across pages and a page holds exactly `limit` entries. `support_session_id` lists the entries of one
   * session (a group expanded).
   */
  async list(query: AuditListQuery) {
    const limit = query.limit ?? DEFAULT_LIMIT;
    const filters = filtersOf(query);
    const grouped = query.group === 'support_session';
    const { binding, after } = readTsIdCursor(query.cursor, { ...filters, grouped });
    const rows = await operatorTx(this.db, (trx) =>
      selectPage(trx, filters, { grouped, after: after ?? null, limit: limit + 1 }),
    );
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    const hasMore = rows.length > limit && last !== undefined;
    return {
      data: page.map(eventDto),
      page: {
        next_cursor: hasMore ? nextTsIdCursor(binding, { k0: last.k0, k1: last.id }) : null,
        has_more: hasMore,
      },
    };
  }

  /**
   * `GET /v1/operator/audit-events/export`: the filtered log as CSV (UTF-8 with a byte order mark, RFC 4180, the
   * formula guard of the exports), one line per entry (never grouped), newest first, at most
   * {@link AUDIT_EXPORT_MAX_ROWS} lines. Read in pages of 1000 on the operator pool; the detail is redacted like
   * the list.
   */
  async *exportCsv(query: AuditFilters): AsyncGenerator<string> {
    const filters = filtersOf(query);
    yield '\uFEFF' + csvRow(CSV_HEADER) + '\r\n';
    let after: { ts: string; id: string } | null = null;
    let written = 0;
    while (written < AUDIT_EXPORT_MAX_ROWS) {
      const batch = Math.min(EXPORT_BATCH, AUDIT_EXPORT_MAX_ROWS - written);
      const cursor: { ts: string; id: string } | null = after;
      const rows: Row[] = await operatorTx(this.db, (trx) =>
        selectPage(trx, filters, { grouped: false, after: cursor, limit: batch }),
      );
      if (rows.length === 0) return;
      yield rows.map((r) => csvRow(csvCells(eventDto(r))) + '\r\n').join('');
      written += rows.length;
      if (rows.length < batch) return;
      const last = rows[rows.length - 1]!;
      after = { ts: last.k0, id: last.id };
    }
  }

  /** `GET /v1/operator/operators`: every operator account (the audit log's operator filter). */
  async operators() {
    const rows = await operatorTx(
      this.db,
      (trx) =>
        trx.$queryRaw<
          Array<{ id: string; email: string; display_name: string; last_login_at: Date | null }>
        >`
        select id::text as id, email, display_name, last_login_at
          from identity.operator_account
         order by lower(display_name), email`,
    );
    return {
      data: rows.map((r) => ({
        id: r.id,
        email: r.email,
        display_name: r.display_name,
        last_login_at: r.last_login_at?.toISOString() ?? null,
      })),
    };
  }
}

interface Filters {
  tenantId: string | null;
  operatorId: string | null;
  action: string | null;
  outcome: string | null;
  from: string | null;
  to: string | null;
  sessionId: string | null;
}

const filtersOf = (q: AuditFilters): Filters => ({
  tenantId: q.organisation_id ?? null,
  operatorId: q.operator_id ?? null,
  action: q.action ?? null,
  outcome: q.outcome ?? null,
  from: q.from ?? null,
  to: q.to ?? null,
  sessionId: q.support_session_id ?? null,
});

/** The filters, on `identity.operator_audit a`. */
function where(f: Filters): Prisma.Sql {
  return Prisma.sql`(${f.tenantId}::uuid is null or a.tenant_id = ${f.tenantId}::uuid)
     and (${f.operatorId}::uuid is null or a.operator_id = ${f.operatorId}::uuid)
     and (${f.action}::text is null or a.action = ${f.action}::text)
     and (${f.outcome}::text is null or a.outcome = ${f.outcome}::text)
     and (${f.from}::timestamptz is null or a.at >= ${f.from}::timestamptz)
     and (${f.to}::timestamptz is null or a.at < ${f.to}::timestamptz)
     and (${f.sessionId}::text is null
          or (a.action like 'operator.support.%' and a.detail ->> 'session_id' = ${f.sessionId}::text))`;
}

interface Row {
  id: string;
  k0: string;
  at: Date;
  operator_id: string | null;
  operator_email: string | null;
  action: string;
  outcome: string;
  tenant_id: string | null;
  organisation_name: string | null;
  ip: string | null;
  user_agent: string | null;
  request_id: string | null;
  detail: Record<string, unknown> | null;
  group_session: string | null;
  group_count: number | null;
  group_failed: number | null;
  group_first_at: Date | null;
}

/**
 * One page, newest first. Ungrouped: the entries. Grouped: the entries that are not support requests, and one row
 * per support session (its latest request, with the count, the refused count and the first time), merged in
 * (at, id) order. The keyset applies to the row's own (at, id), which for a group is its latest request, so the
 * cursor is exact either way.
 */
function selectPage(
  trx: Tx,
  f: Filters,
  opts: { grouped: boolean; after: { ts: string; id: string } | null; limit: number },
): Promise<Row[]> {
  const afterTs = opts.after?.ts ?? null;
  const afterId = opts.after?.id ?? null;
  const keyset = (t: 'a' | 'l') =>
    Prisma.sql`(${afterTs}::timestamptz is null
                or (${Prisma.raw(t)}.at, ${Prisma.raw(t)}.id) < (${afterTs}::timestamptz, ${afterId}::uuid))`;
  return trx.$queryRaw<Row[]>`
    select i.id::text as id,
           to_char(i.at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"+00"') as k0,
           i.at, i.operator_id::text as operator_id,
           coalesce(o.email, i.subject) as operator_email,
           i.action, i.outcome, i.tenant_id::text as tenant_id,
           v.name as organisation_name, host(i.ip) as ip, i.user_agent, i.request_id, i.detail,
           i.group_session, i.group_count::int as group_count, i.group_failed::int as group_failed,
           i.group_first_at
      from (
        (select a.id, a.at, a.operator_id, a.subject, a.action, a.outcome, a.tenant_id, a.ip, a.user_agent,
                a.request_id, a.detail, null::text as group_session, null::bigint as group_count,
                null::bigint as group_failed, null::timestamptz as group_first_at
           from identity.operator_audit a
          where ${where(f)}
            and not (${opts.grouped}::boolean and a.action = ${SUPPORT_REQUEST}::text and a.detail ? 'session_id')
            and ${keyset('a')}
          order by a.at desc, a.id desc
          limit ${opts.limit})
        union all
        (select l.id, l.at, l.operator_id, l.subject, l.action, l.outcome, l.tenant_id, l.ip, l.user_agent,
                l.request_id, l.detail, g.session_id, g.n, g.failed, g.first_at
           from (select a.detail ->> 'session_id' as session_id,
                        (array_agg(a.id order by a.at desc, a.id desc))[1] as last_id,
                        count(*) as n, count(*) filter (where a.outcome = 'failed') as failed,
                        min(a.at) as first_at
                   from identity.operator_audit a
                  where ${opts.grouped}::boolean and a.action = ${SUPPORT_REQUEST}::text
                    and a.detail ? 'session_id' and ${where(f)}
                  group by a.detail ->> 'session_id') g
           join identity.operator_audit l on l.id = g.last_id
          where ${keyset('l')}
          order by l.at desc, l.id desc
          limit ${opts.limit})
      ) i
      left join identity.operator_account o on o.id = i.operator_id
      left join identity.tenant_overview v on v.tenant_id = i.tenant_id
     order by i.at desc, i.id desc
     limit ${opts.limit}`;
}

/** A path segment that looks like a credential (long and not a uuid): never shown, even from an old entry. */
const TOKEN_SEGMENT = /^[A-Za-z0-9_\-.~]{32,}$/;
const UUID_SEGMENT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The detail as shown and exported: secrets redacted by their key, like the organisation's audit log
 * (`redactSensitive`), and a support request's path without token-like segments.
 */
export function redactDetail(detail: Record<string, unknown> | null): Record<string, unknown> {
  const out = redactSensitive(detail ?? {});
  if (typeof out.path === 'string') {
    out.path = out.path
      .split('/')
      .map((seg) => (TOKEN_SEGMENT.test(seg) && !UUID_SEGMENT.test(seg) ? REDACTED : seg))
      .join('/');
  }
  return out;
}

function eventDto(r: Row) {
  return {
    id: r.id,
    at: r.at.toISOString(),
    operator_id: r.operator_id,
    operator_email: r.operator_email,
    action: r.action,
    outcome: r.outcome,
    organisation_id: r.tenant_id,
    organisation_name: r.organisation_name,
    ip: r.ip,
    user_agent: r.user_agent,
    request_id: r.request_id,
    detail: redactDetail(r.detail),
    group:
      r.group_session !== null && r.group_first_at !== null
        ? {
            kind: 'support_session' as const,
            session_id: r.group_session,
            count: r.group_count ?? 0,
            failed: r.group_failed ?? 0,
            first_at: r.group_first_at.toISOString(),
            last_at: r.at.toISOString(),
          }
        : null,
  };
}

const CSV_HEADER = [
  'Time (UTC)',
  'Operator',
  'Operator id',
  'Action',
  'Outcome',
  'Organisation',
  'Organisation id',
  'IP address',
  'User agent',
  'Request id',
  'Support session',
  'Method',
  'Path',
  'Status',
  'Details',
] as const;

const text = (v: unknown): string | null =>
  typeof v === 'string' ? v : typeof v === 'number' ? String(v) : null;

/** One CSV line: the support request's fields in their own columns, the rest of the detail as JSON. */
export function csvCells(e: ReturnType<typeof eventDto>) {
  const isSupport = e.action.startsWith('operator.support.');
  const { session_id, method, path, status, ...rest } = isSupport
    ? e.detail
    : ({} as Record<string, unknown>);
  const details = isSupport ? rest : e.detail;
  return [
    e.at,
    e.operator_email,
    e.operator_id,
    e.action,
    e.outcome,
    e.organisation_name,
    e.organisation_id,
    e.ip,
    e.user_agent,
    e.request_id,
    isSupport ? text(session_id) : null,
    text(method),
    text(path),
    typeof status === 'number' ? status : null,
    Object.keys(details).length > 0 ? JSON.stringify(details) : null,
  ];
}
