import { Inject, Injectable } from '@nestjs/common';
import { type AuthContext, locationScopeFor, permits } from '../auth/index.js';
import { ApiProblem, problem } from '../platform/index.js';
import {
  AUDIT_WRITER,
  OUTBOX_PUBLISHER,
  type AuditWriter,
  type OutboxPublisher,
} from '../ports/index.js';
import { RegistryBase, type TxScope, assetScopeSql } from '../registry/index.js';
import { dayInZone } from '@assettracker/schemas';
import {
  TENANT_ZONE,
  TenancyService,
  type Tx,
  intersectLocationScopes,
  runWithLocationScope,
} from '../tenancy/index.js';
import {
  type DashboardActivity,
  type DashboardCounts,
  type DashboardExpiring,
  type DashboardLowStock,
  type DashboardOverdue,
  dashboardActivity,
  dashboardCounts,
  dashboardExpiring,
  dashboardOverdue,
  lowStockDto,
  lowStockItems,
  lowStockModels,
} from './dashboard.js';
import { REPORTS, reportByKey } from './definitions.js';
import {
  CARDS,
  CARD_KEYS,
  CHART_KEYS,
  type ChartKey,
  type OverviewCard,
  type OverviewQuery,
  type OverviewSeries,
  SERIES,
  SERIES_KEYS,
  resolvePeriod,
  seriesCounts,
} from './overview.js';
import {
  type CurrencyTotal,
  type ReportDefinition,
  type ReportPage,
  pagingSchema,
  parseReportFilters,
  reportPage,
  reportRows,
  reportTotals,
  unknownReportParams,
} from './engine.js';

/** The permission every report needs; each report also needs the read permissions of what it shows. */
export const REPORT_PERMISSION = 'report:read';

/**
 * Rows per statement when an export job reads a whole report (M5-QA-01, AUDIT B.76). Every page of a report
 * evaluates the report over the organisation and keeps the rows after the cursor, so the page count is the cost:
 * 500-row pages took 98 statements and about 13 s for 48,682 assets; 5,000-row pages take 10. Each page is handed
 * to the file writer before the next is read (an export holds at most `EXPORT_MAX_ROWS`, 100,000 rows).
 */
export const REPORT_EXPORT_PAGE_ROWS = 5_000;

/** May the caller run this report (report:read and every permission the report requires)? */
export function mayRun(
  auth: Pick<AuthContext, 'permissions'>,
  def: ReportDefinition<unknown>,
): boolean {
  return (
    permits(auth.permissions, REPORT_PERMISSION) &&
    def.requires.every((p) => permits(auth.permissions, p))
  );
}

/** Schema `ReportDefinition`. */
function definitionDto(def: ReportDefinition<unknown>) {
  return {
    key: def.key,
    name: def.name,
    description: def.description,
    requires: [REPORT_PERMISSION, ...def.requires],
    columns: def.columns.map((c) => ({
      key: c.key,
      label: c.label,
      type: c.type,
      sortable: Boolean(c.sortable),
      default_visible: !c.optional,
      labels: c.labels ? { ...c.labels } : null,
    })),
    filters: def.filters.map((f) => ({
      key: f.key,
      label: f.label,
      type: f.type,
      options: f.options ? [...f.options] : null,
      default: f.default ?? null,
      min: f.min ?? null,
      max: f.max ?? null,
      ref: f.ref ?? null,
    })),
    default_sort: def.defaultSort,
    has_totals: Boolean(def.totals),
  };
}

/**
 * Runs the report statements with nested-loop joins off (ED-72). Under row-level security the planner cannot know the
 * tenant (`tenant_id = current_setting(...)`), estimates a few hundred rows where an organisation has 50,000 and
 * picks nested loops that run once per asset (a report reads most of the organisation); hash joins of the small
 * reference tables are right for every report. `SET LOCAL` lasts until the end of the transaction, so it is put
 * back afterwards (PgBouncer transaction pooling keeps it inside the transaction).
 *
 * Put back only after success (M5-QA-01, AUDIT B.76): when a statement fails the transaction is aborted and rolls
 * back (the setting with it); a `finally` would send one more statement, fail with `25P02` and hide the real error.
 */
export async function withHashJoins<T>(trx: Tx, fn: () => Promise<T>): Promise<T> {
  await trx.$executeRaw`set local enable_nestloop = off`;
  const result = await fn();
  await trx.$executeRaw`set local enable_nestloop = on`;
  return result;
}

/** A query string as the router hands it: a repeated parameter is an array, which no report filter takes. */
type RawQuery = Record<string, string | string[] | undefined>;

function flatQuery(query: RawQuery): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined) continue;
    if (Array.isArray(v)) {
      throw new ApiProblem({
        code: 'bad-request',
        detail: `Query parameter "${k}" must be given once (a list is comma-separated).`,
        errors: [{ pointer: `query:${k}`, message: 'must be a single value', code: 'invalid' }],
      });
    }
    out[k] = v;
  }
  return out;
}

export interface ReportResult extends ReportPage {
  report: string;
  as_of: string;
  totals: CurrencyTotal[] | null;
}

/**
 * The standard reports and the dashboard (M5-RPT-01..04, ED-72). Reads only: every statement runs in the caller's
 * tenant transaction (row-level security) with the location scope of the request narrowed to the scope of each
 * permission the report needs (a site-limited Asset manager's reports cover their sites only).
 */
@Injectable()
export class ReportsService extends RegistryBase {
  constructor(
    tenancy: TenancyService,
    @Inject(AUDIT_WRITER) audit: AuditWriter,
    @Inject(OUTBOX_PUBLISHER) outbox: OutboxPublisher,
  ) {
    super(tenancy, audit, outbox);
  }

  catalogue(auth: AuthContext) {
    return { data: REPORTS.filter((r) => mayRun(auth, r)).map(definitionDto) };
  }

  /** The report the caller may run, or 404 (no such report) / 403 (a permission is missing). */
  definition(auth: Pick<AuthContext, 'permissions'>, key: string): ReportDefinition<unknown> {
    const def = reportByKey(key);
    if (!def) throw problem.notFound('No such report.');
    if (!mayRun(auth, def)) {
      throw problem.forbidden(
        `The ${def.name} report needs the ${[REPORT_PERMISSION, ...def.requires].join(', ')} permissions.`,
      );
    }
    return def;
  }

  /**
   * Parses and checks the filters of a report for an export (`POST /v1/exports`, resource `report`): unknown names
   * and bad values are `422` at `/filters/<name>`.
   */
  exportFilters(
    auth: Pick<AuthContext, 'permissions'>,
    filters: Record<string, string>,
    columns: readonly string[],
  ): { def: ReportDefinition<unknown>; filters: Record<string, string> } {
    const { report, ...rest } = filters;
    if (!report) {
      throw problem.validation([
        { pointer: '/filters/report', message: 'is required (a report key)', code: 'required' },
      ]);
    }
    const def = reportByKey(report);
    if (!def) {
      throw problem.validation([
        { pointer: '/filters/report', message: 'No such report.', code: 'not-found' },
      ]);
    }
    if (!mayRun(auth, def)) {
      throw problem.forbidden(
        `Exporting the ${def.name} report needs the ${[REPORT_PERMISSION, ...def.requires].join(', ')} permissions.`,
      );
    }
    const unknown = unknownReportParams(def, Object.keys(rest), false);
    if (unknown.length > 0) {
      throw problem.validation(
        unknown.map((k) => ({
          pointer: `/filters/${k}`,
          message: `is not a filter of the ${def.name} report`,
          code: 'unknown-filter',
        })),
      );
    }
    parseReportFilters(def, rest, 'body');
    const badColumns = columns.filter((c) => !def.columns.some((d) => d.key === c));
    if (badColumns.length > 0) {
      throw problem.validation(
        badColumns.map((c) => ({
          pointer: '/columns',
          message: `"${c}" is not a column of the ${def.name} report`,
          code: 'invalid',
        })),
      );
    }
    return { def, filters: rest };
  }

  /** `GET /v1/reports/{key}`: one page, with the per-currency totals of the whole report. */
  async run(auth: AuthContext, key: string, query: RawQuery): Promise<ReportResult> {
    const def = this.definition(auth, key);
    const flat = flatQuery(query);
    const unknown = unknownReportParams(def, Object.keys(flat), true);
    if (unknown.length > 0) {
      throw new ApiProblem({
        code: 'bad-request',
        detail: `"${unknown[0]}" is not a filter of the ${def.name} report.`,
        errors: unknown.map((k) => ({
          pointer: `query:${k}`,
          message: `is not a filter of the ${def.name} report`,
          code: 'unknown-filter',
        })),
      });
    }
    const paging = pagingSchema.safeParse({
      limit: flat.limit,
      cursor: flat.cursor,
      sort: flat.sort,
      include_total: flat.include_total,
    });
    if (!paging.success) {
      const issue = paging.error.issues[0]!;
      throw new ApiProblem({
        code: 'bad-request',
        detail: `Query parameter "${String(issue.path[0])}": ${issue.message}`,
        errors: paging.error.issues.map((i) => ({
          pointer: `query:${String(i.path[0] ?? '')}`,
          message: i.message,
          code: 'invalid',
        })),
      });
    }
    const filterRecord = Object.fromEntries(
      Object.entries(flat).filter(
        ([k]) => !['limit', 'cursor', 'sort', 'include_total'].includes(k),
      ),
    );
    const filters = parseReportFilters(def, filterRecord, 'query');
    return this.tx(auth, (trx) =>
      this.inReportScope(auth, def, async () => {
        const [clock] = await trx.$queryRaw<Array<{ now: Date }>>`select now() as now`;
        return withHashJoins(trx, async () => {
          // totals belong to the whole report, not the page: only on the first page
          const totals = paging.data.cursor ? null : await reportTotals(trx, def, filters);
          // a report whose totals count its rows answers include_total from them (one evaluation fewer)
          const counted =
            totals && def.countColumn
              ? totals.reduce((n, t) => n + Number(t.values[def.countColumn!] ?? 0), 0)
              : undefined;
          const page = await reportPage(trx, def, filters, paging.data, counted);
          return { report: def.key, as_of: clock!.now.toISOString(), totals, ...page };
        });
      }),
    );
  }

  /**
   * Runs `fn` with the request's location scope narrowed to the scope of every permission the report needs (a role
   * bundle never widens what its holder reads, ED-26).
   */
  async inReportScope<T>(
    auth: Pick<AuthContext, 'grants'>,
    def: ReportDefinition<unknown>,
    fn: () => Promise<T>,
  ): Promise<T> {
    const scopes = def.requires.map((p) => locationScopeFor(auth.grants, p));
    const run = (i: number): Promise<T> =>
      i >= scopes.length ? fn() : runWithLocationScope(scopes[i]!, () => run(i + 1));
    return run(0);
  }

  /** The scope an export of `def` keeps (the request's, narrowed by report:read and every required permission). */
  async exportScope(
    trx: Tx,
    auth: Pick<AuthContext, 'grants'>,
    def: ReportDefinition<unknown>,
    current: readonly string[] | null,
  ): Promise<readonly string[] | null> {
    let scope = current;
    for (const p of [REPORT_PERMISSION, ...def.requires]) {
      scope = await intersectLocationScopes(trx, scope, locationScopeFor(auth.grants, p));
    }
    return scope;
  }

  /**
   * Every row of a report for an export job (`export.run`), in the report's default order, as the requester with
   * the scope stored at request time (`scope.locationScope`). Unparseable filters throw (the job records them).
   */
  async exportRows(
    scope: TxScope,
    def: ReportDefinition<unknown>,
    filters: Record<string, string>,
    onRow: (row: Record<string, unknown>) => void,
  ): Promise<void> {
    const parsed = parseReportFilters(def, filters, 'body');
    await this.tx(scope, async (trx) => {
      await withHashJoins(trx, async () => {
        for await (const row of reportRows(trx, def, parsed, undefined, REPORT_EXPORT_PAGE_ROWS)) {
          onRow(row);
        }
      });
    });
  }

  // ---------------------------------------------------------------------------------------------- overview

  /**
   * `GET /v1/reports/overview` (schema `ReportOverview`, founder request 2026-12-08): the cards and series the caller
   * may read, each with the location scope of `report:read` (the request's) narrowed to its own permission's scope.
   * Statements run with nested loops off, like the reports (ED-72): under RLS the planner cannot see the tenant.
   */
  overview(auth: AuthContext, query: OverviewQuery) {
    return this.tx(auth, async (trx) => {
      const [clock] = await trx.$queryRaw<
        Array<{ now: Date; zone: string; first_day: number | null }>
      >`
        select now() as now, ${TENANT_ZONE} as zone,
               (select t.first_day_of_week from app.tenant t
                 where t.id = nullif(current_setting('app.tenant_id', true), '')::uuid) as first_day`;
      const now = clock!.now;
      // ED-84: the days of the period are the organisation's days; ED-86: its weeks start on its first day
      const zone = clock!.zone;
      const firstDay = clock!.first_day ?? 1;
      const period = resolvePeriod(query, dayInZone(zone, now), zone, firstDay);
      const scoped = <T>(permission: string, fn: () => Promise<T>): Promise<T> =>
        runWithLocationScope(locationScopeFor(auth.grants, permission), fn);
      return withHashJoins(trx, async () => {
        const cards: OverviewCard[] = [];
        for (const key of CARD_KEYS) {
          const card = CARDS[key];
          if (!permits(auth.permissions, card.permission)) continue;
          const counted = await scoped(card.permission, () => card.count(trx, period, now));
          cards.push({ key, kind: card.kind, ...counted });
        }
        const charts: Array<{ key: ChartKey; series: OverviewSeries[] }> = [];
        for (const chart of CHART_KEYS) {
          const series: OverviewSeries[] = [];
          for (const key of SERIES_KEYS) {
            const spec = SERIES[key];
            if (spec.chart !== chart || !permits(auth.permissions, spec.permission)) continue;
            series.push(await scoped(spec.permission, () => seriesCounts(trx, key, period)));
          }
          if (series.length > 0) charts.push({ key: chart, series });
        }
        return {
          from: period.from,
          to: period.to,
          previous_from: period.previousFrom,
          previous_to: period.previousTo,
          days: period.days,
          interval: period.interval,
          time_zone: zone,
          // [ORG-INTL] ED-86
          first_day_of_week: firstDay,
          as_of: now.toISOString(),
          buckets: period.buckets.map((b) => ({ start: b.start, end: b.end })),
          cards,
          charts,
        };
      });
    });
  }

  // ---------------------------------------------------------------------------------------------- dashboard

  counts(auth: AuthContext): Promise<DashboardCounts> {
    return this.tx(auth, (trx) => dashboardCounts(trx));
  }

  expiring(auth: AuthContext, days: number): Promise<DashboardExpiring> {
    const withLicenses = permits(auth.permissions, 'license:read');
    return this.tx(auth, (trx) => dashboardExpiring(trx, days, withLicenses));
  }

  overdue(auth: AuthContext): Promise<DashboardOverdue> {
    return this.tx(auth, (trx) => dashboardOverdue(trx));
  }

  activity(auth: AuthContext): Promise<DashboardActivity> {
    return this.tx(auth, (trx) => dashboardActivity(trx));
  }

  lowStock(auth: AuthContext): Promise<DashboardLowStock> {
    return this.tx(auth, async (trx) => {
      const rows = await lowStockModels(trx);
      for (const kind of ['consumable', 'accessory'] as const) {
        const permission = `${kind}:read`;
        if (!permits(auth.permissions, permission)) continue;
        rows.push(
          ...(await runWithLocationScope(locationScopeFor(auth.grants, permission), () =>
            lowStockItems(trx, kind),
          )),
        );
      }
      return lowStockDto(rows);
    });
  }

  // ---------------------------------------------------------------------------------------------- depreciation

  /** `GET /v1/assets/{id}/depreciation` (schema `AssetDepreciation`): today's book value, computed on read. */
  depreciationOf(auth: AuthContext, id: string) {
    return this.tx(auth, async (trx) => {
      const [row] = await trx.$queryRaw<
        Array<{
          cost_minor: bigint | null;
          currency: string | null;
          purchase_date: Date | null;
          months: number | null;
          months_source: string | null;
          residual_minor: bigint | null;
          elapsed_months: number | null;
          current_value_minor: bigint | null;
          fully_depreciated_on: Date | null;
          fy_start: Date | null;
          fy_start_value_minor: bigint | null;
        }>
      >`
        select a.purchase_cost_minor as cost_minor, a.currency, a.purchase_date, a.dep_months as months,
               a.dep_months_source as months_source, a.dep_residual_minor as residual_minor,
               a.dep_elapsed_months as elapsed_months, a.dep_value_minor as current_value_minor,
               a.dep_end_date as fully_depreciated_on, fy.start as fy_start,
               app.straight_line_value(a.purchase_cost_minor, a.dep_residual_minor, a.dep_months, a.purchase_date,
                                       fy.start) as fy_start_value_minor
          from app.v_asset_depreciation a
          cross join (select app.tenant_financial_year_start() as start) fy
         where a.id = ${id}::uuid and ${assetScopeSql()}`;
      if (!row) throw problem.notFound('Asset not found.');
      const money = (v: bigint | null) =>
        v === null || row.currency === null
          ? null
          : { amount_minor: Number(v), currency: row.currency };
      const schedule = row.months !== null && row.cost_minor !== null && row.purchase_date !== null;
      return {
        asset_id: id,
        purchase_cost: money(row.cost_minor),
        purchase_date: row.purchase_date ? row.purchase_date.toISOString().slice(0, 10) : null,
        months: row.months,
        months_source: row.months_source as 'asset' | 'model' | null,
        residual_value: schedule ? money(row.residual_minor) : null,
        elapsed_months: schedule ? row.elapsed_months : null,
        current_value: schedule ? money(row.current_value_minor) : null,
        depreciated:
          schedule && row.cost_minor !== null && row.current_value_minor !== null
            ? money(row.cost_minor - row.current_value_minor)
            : null,
        fully_depreciated_on:
          schedule && row.fully_depreciated_on
            ? row.fully_depreciated_on.toISOString().slice(0, 10)
            : null,
        fully_depreciated: schedule ? (row.elapsed_months ?? 0) >= (row.months ?? 0) : null,
        // [ORG-INTL] ED-86: the organisation's financial year (its start month) and this year's depreciation so far
        financial_year_start: row.fy_start ? row.fy_start.toISOString().slice(0, 10) : null,
        depreciated_this_financial_year:
          schedule && row.fy_start_value_minor !== null && row.current_value_minor !== null
            ? money(row.fy_start_value_minor - row.current_value_minor)
            : null,
      };
    });
  }
}
