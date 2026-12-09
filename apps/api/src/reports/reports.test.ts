import { describe, expect, it } from 'vitest';
import { exportCell, reportColumns } from '../exports/export-runner.js';
import { REPORTS, REPORT_KEYS, reportByKey } from './definitions.js';
import {
  cellValue,
  parseReportFilters,
  reportPageSql,
  reportSortTerms,
  unknownReportParams,
} from './engine.js';
import { REPORT_EXPORT_PAGE_ROWS, mayRun, withHashJoins } from './reports.service.js';
import type { Tx } from '../tenancy/index.js';
import { ApiProblem } from '../platform/index.js';

/** M5-RPT-01..04 (ED-72): the report catalogue and the engine, without a database. */
describe('report catalogue', () => {
  it('has the ten standard reports and the depreciation report, each once', () => {
    expect(REPORT_KEYS).toEqual([
      'inventory',
      'assets_by_location',
      'assets_by_assignee',
      'asset_aging',
      'warranty_expiry',
      'license_expiry',
      'checkout_history',
      'stocktake_variance',
      'cost_summary',
      'loaners_overdue',
      'depreciation',
    ]);
  });

  it.each(REPORTS.map((r) => [r.key, r] as const))(
    '%s: unique columns, a sortable default sort, filters the schema accepts, money with a currency',
    (_key, def) => {
      const keys = def.columns.map((c) => c.key);
      expect(new Set(keys).size).toBe(keys.length);
      expect(() => reportSortTerms(def, undefined)).not.toThrow();
      const filterKeys = def.filters.map((f) => f.key);
      expect(new Set(filterKeys).size).toBe(filterKeys.length);
      // every catalogued filter is a key of the schema, and the schema has nothing the catalogue hides
      const shape = Object.keys(
        (def.schema as unknown as { shape: Record<string, unknown> }).shape,
      );
      expect([...filterKeys].sort()).toEqual([...shape].sort());
      if (def.columns.some((c) => c.type === 'money')) expect(keys).toContain('currency');
      // the defaults parse
      expect(() => parseReportFilters(def, {}, 'query')).not.toThrow();
      // the statement builds (no filter, every filter's default)
      expect(
        reportPageSql(
          def,
          parseReportFilters(def, {}, 'query'),
          reportSortTerms(def, undefined),
          null,
          51,
        ).sql,
      ).toMatch(/^select r\.\*/);
      expect(def.requires.length).toBeGreaterThan(0);
    },
  );

  it('refuses a name that is neither a filter nor a paging parameter', () => {
    const def = reportByKey('inventory')!;
    expect(
      unknownReportParams(def, ['location_id', 'limit', 'locaton_id', 'expand'], true),
    ).toEqual(['locaton_id', 'expand']);
    // an export takes no paging parameter
    expect(unknownReportParams(def, ['limit'], false)).toEqual(['limit']);
  });

  it('a bad filter value is 400 for a query and 422 at /filters for an export', () => {
    const def = reportByKey('warranty_expiry')!;
    const q = (() => {
      try {
        parseReportFilters(def, { within_days: '-1' }, 'query');
      } catch (e) {
        return e as ApiProblem;
      }
      return undefined;
    })();
    expect(q?.getStatus()).toBe(400);
    expect(q?.errors?.[0]?.pointer).toBe('query:within_days');
    const b = (() => {
      try {
        parseReportFilters(def, { within_days: 'x' }, 'body');
      } catch (e) {
        return e as ApiProblem;
      }
      return undefined;
    })();
    expect(b?.getStatus()).toBe(422);
    expect(b?.errors?.[0]?.pointer).toBe('/filters/within_days');
  });

  it('sorts by sortable columns only; empty values last; the row key breaks ties in the first direction', () => {
    const def = reportByKey('warranty_expiry')!;
    const terms = reportSortTerms(def, '-days_left');
    expect(terms.map((t) => [t.expr, t.direction])).toEqual([
      ['coalesce(r.days_left::numeric, 0)', 'desc'],
      ['r.row_key', 'desc'],
    ]);
    const nullable = reportSortTerms(reportByKey('inventory')!, '-purchase_date');
    expect(nullable.map((t) => t.direction)).toEqual(['asc', 'desc', 'desc']);
    expect(nullable[0]!.expr).toBe('(r.purchase_date is null)');
    expect(() => reportSortTerms(def, 'serial')).toThrow(/not sortable/);
    expect(() => reportSortTerms(def, 'purchase_cost')).toThrow(/not sortable/);
  });

  it('permission: report:read and every permission the report requires', () => {
    const lic = reportByKey('license_expiry')!;
    expect(mayRun({ permissions: ['*'] }, lic)).toBe(true);
    expect(mayRun({ permissions: ['report:read', 'license:read'] }, lic)).toBe(true);
    expect(mayRun({ permissions: ['report:read'] }, lic)).toBe(false);
    expect(mayRun({ permissions: ['license:read', 'asset:read'] }, lic)).toBe(false);
    const cost = reportByKey('cost_summary')!;
    expect(mayRun({ permissions: ['report:read', 'asset:read'] }, cost)).toBe(false);
    expect(mayRun({ permissions: ['report:read', 'asset:read', 'repair:read'] }, cost)).toBe(true);
  });

  it('a money value carries its row currency; dates and numbers as the API shows them', () => {
    const def = reportByKey('inventory')!;
    const col = (k: string) => def.columns.find((c) => c.key === k)!;
    const row = {
      purchase_cost: 123456n,
      currency: 'EUR',
      purchase_date: new Date('2026-01-31T00:00:00Z'),
      created_at: new Date('2026-01-31T10:00:00Z'),
      archived: false,
    };
    expect(cellValue(col('purchase_cost'), row)).toEqual({ amount_minor: 123456, currency: 'EUR' });
    expect(cellValue(col('purchase_cost'), { purchase_cost: 5n, currency: null })).toBeNull();
    expect(cellValue(col('purchase_date'), row)).toBe('2026-01-31');
    expect(cellValue(col('created_at'), row)).toBe('2026-01-31T10:00:00.000Z');
    expect(cellValue(col('archived'), row)).toBe(false);
  });

  it('an export keeps the currency next to the money, writes decimals in the currency and real dates in XLSX', () => {
    const def = reportByKey('depreciation')!;
    const cols = reportColumns(def, ['asset_tag', 'current_value', 'purchase_date']);
    expect(cols.map((c) => c.key)).toEqual([
      'asset_tag',
      'current_value',
      'currency',
      'purchase_date',
    ]);
    expect(reportColumns(def, []).map((c) => c.key)).toEqual(def.columns.map((c) => c.key));
    const money = def.columns.find((c) => c.key === 'current_value')!;
    expect(exportCell(money, { current_value: 123456n, currency: 'JPY' }, false)).toBe('123456');
    expect(exportCell(money, { current_value: 123456n, currency: 'EUR' }, false)).toBe('1234.56');
    expect(exportCell(money, { current_value: 123456n, currency: 'EUR' }, true)).toBe(1234.56);
    expect(exportCell(money, { current_value: 1n, currency: null }, true)).toBeNull();
    const day = def.columns.find((c) => c.key === 'purchase_date')!;
    const d = new Date('2025-02-03T00:00:00Z');
    expect(exportCell(day, { purchase_date: d }, false)).toBe('2025-02-03');
    expect(exportCell(day, { purchase_date: d }, true)).toEqual({ date: d, dateOnly: true });
    const flag = def.columns.find((c) => c.key === 'fully_depreciated')!;
    expect(exportCell(flag, { fully_depreciated: true }, false)).toBe('yes');
    // a code column writes its words; a code it does not know stays as it is
    const source = def.columns.find((c) => c.key === 'months_source')!;
    expect(exportCell(source, { months_source: 'model' }, false)).toBe('Its model');
    expect(exportCell(source, { months_source: 'model' }, true)).toBe('Its model');
    expect(exportCell(source, { months_source: 'other' }, false)).toBe('other');
  });

  it('every column that holds a code has words for each code (M5 run 2026-12-09, bug 3)', () => {
    const coded: Record<string, Record<string, readonly string[]>> = {
      assets_by_assignee: { holder_type: ['person', 'location', 'asset'] },
      asset_aging: { age_band: ['under_1', '1_to_2', '2_to_3', '3_to_5', 'over_5', 'unknown'] },
      checkout_history: { holder_type: ['person', 'location', 'asset'] },
      stocktake_variance: {
        stocktake_status: ['open', 'completed', 'cancelled'],
        result: ['pending', 'found', 'missing', 'unexpected', 'unknown'],
        resolution: ['mark_lost', 'move', 'check_in', 'ignore'],
      },
      loaners_overdue: { kind: ['loan', 'checkout'], holder_type: ['person', 'location', 'asset'] },
      depreciation: { months_source: ['asset', 'model'] },
    };
    for (const def of REPORTS) {
      for (const c of def.columns) {
        const codes = coded[def.key]?.[c.key];
        if (!codes) {
          expect(c.labels, `${def.key}.${c.key}`).toBeUndefined();
          continue;
        }
        expect(c.type).toBe('text');
        expect(Object.keys(c.labels ?? {}).sort(), `${def.key}.${c.key}`).toEqual(
          [...codes].sort(),
        );
        for (const words of Object.values(c.labels ?? {})) expect(words).not.toMatch(/_/);
      }
    }
  });
});

/** M5-QA-01 (AUDIT B.76): the nested-loop switch around report statements and the export page size. */
describe('report statements', () => {
  function fakeTx() {
    const sent: string[] = [];
    const trx = {
      $executeRaw: (parts: TemplateStringsArray) => {
        sent.push(parts.join(''));
        return Promise.resolve(0);
      },
    } as unknown as Tx;
    return { trx, sent };
  }

  it('turns nested loops off for the statements and back on after them', async () => {
    const { trx, sent } = fakeTx();
    expect(await withHashJoins(trx, () => Promise.resolve(42))).toBe(42);
    expect(sent).toEqual(['set local enable_nestloop = off', 'set local enable_nestloop = on']);
  });

  it('lets the real error of a failed statement through and sends nothing after it', async () => {
    const { trx, sent } = fakeTx();
    const failure = new Error('could not resize shared memory segment');
    await expect(withHashJoins(trx, () => Promise.reject(failure))).rejects.toBe(failure);
    // a statement after the failure would fail with 25P02 (transaction aborted) and hide this error
    expect(sent).toEqual(['set local enable_nestloop = off']);
  });

  it('reads an export in pages of 5,000 rows', () => {
    expect(REPORT_EXPORT_PAGE_ROWS).toBe(5_000);
  });
});
