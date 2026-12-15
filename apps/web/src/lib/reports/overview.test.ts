import { describe, expect, it } from 'vitest';
import {
  CHART_SERIES,
  addDays,
  cardTarget,
  changeOf,
  chartCsv,
  rangeDates,
  rangeFromParams,
  reportGroup,
  seriesColor,
  yTicks,
  type OverviewChart,
} from './overview';

const params = (q: string) => new URLSearchParams(q);

describe('reports overview state', () => {
  it('reads the period from the address; anything unknown is the last 30 days', () => {
    expect(rangeFromParams(params(''))).toEqual({ range: '30d' });
    expect(rangeFromParams(params('range=7d'))).toEqual({ range: '7d' });
    expect(rangeFromParams(params('range=12m'))).toEqual({ range: '12m' });
    expect(rangeFromParams(params('range=year'))).toEqual({ range: '30d' });
    expect(rangeFromParams(params('range=custom&from=2026-11-01&to=2026-11-30'))).toEqual({
      range: 'custom',
      from: '2026-11-01',
      to: '2026-11-30',
    });
    // a date that does not exist is dropped
    expect(rangeFromParams(params('range=custom&from=2026-02-30&to=2026-03-01'))).toEqual({
      range: 'custom',
      to: '2026-03-01',
    });
  });

  it('turns a preset into UTC days ending today, and checks a custom period', () => {
    const today = '2026-12-08';
    expect(rangeDates({ range: '7d' }, today)).toEqual({ from: '2026-12-02', to: today });
    expect(rangeDates({ range: '30d' }, today)).toEqual({ from: '2026-11-09', to: today });
    expect(rangeDates({ range: '90d' }, today)).toEqual({ from: '2026-09-10', to: today });
    expect(rangeDates({ range: '12m' }, today)).toEqual({ from: '2025-12-09', to: today });
    expect(rangeDates({ range: 'custom', from: '2026-11-01', to: '2026-11-30' }, today)).toEqual({
      from: '2026-11-01',
      to: '2026-11-30',
    });
    expect(rangeDates({ range: 'custom', from: '2026-11-30', to: '2026-11-01' }, today)).toBeNull();
    expect(rangeDates({ range: 'custom', from: '2026-11-01', to: '2026-12-09' }, today)).toBeNull();
    expect(rangeDates({ range: 'custom', from: '2024-12-01', to: today }, today)).toBeNull();
    expect(rangeDates({ range: 'custom', to: today }, today)).toBeNull();
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
  });

  it("the financial-year periods follow the organisation's start month (ED-86)", () => {
    const today = '2026-12-08';
    expect(rangeDates({ range: 'fy' }, today, 4)).toEqual({ from: '2026-04-01', to: today });
    expect(rangeDates({ range: 'last_fy' }, today, 4)).toEqual({
      from: '2025-04-01',
      to: '2026-03-31',
    });
    expect(rangeDates({ range: 'fy' }, today, 1)).toEqual({ from: '2026-01-01', to: today });
    expect(rangeDates({ range: 'last_fy' }, today, 1)).toEqual({
      from: '2025-01-01',
      to: '2025-12-31',
    });
    expect(rangeDates({ range: 'fy' }, '2026-03-31', 4)).toEqual({
      from: '2025-04-01',
      to: '2026-03-31',
    });
    expect(rangeFromParams(params('range=last_fy'))).toEqual({ range: 'last_fy' });
  });

  it('words the change, neutral when there is nothing to compare with', () => {
    expect(changeOf(12, 10)).toEqual({ kind: 'up', percent: 20 });
    expect(changeOf(5, 10)).toEqual({ kind: 'down', percent: 50 });
    expect(changeOf(7, 7)).toEqual({ kind: 'same' });
    expect(changeOf(3, 0)).toEqual({ kind: 'new' });
    expect(changeOf(0, 0)).toEqual({ kind: 'none' });
    expect(changeOf(1, 3)).toEqual({ kind: 'down', percent: 67 });
  });

  it('links each card to its report already filtered, or to the list', () => {
    expect(cardTarget('overdue_returns').href).toBe(
      '/reports/run?report=assets_by_assignee&overdue=true',
    );
    expect(cardTarget('warranties_ending').href).toBe(
      '/reports/run?report=warranty_expiry&within_days=30',
    );
    expect(cardTarget('licenses_expiring').href).toBe(
      '/reports/run?report=license_expiry&within_days=30',
    );
    expect(cardTarget('stocktake_missing').href).toBe(
      '/reports/run?report=stocktake_variance&result=missing&status=completed',
    );
    expect(cardTarget('open_repairs')).toEqual({ href: '/repairs', report: null });
    expect(cardTarget('licenses_full')).toEqual({ href: '/licenses', report: null });
  });

  it('groups the reports and keeps a series colour whatever else is shown', () => {
    expect(reportGroup('inventory')).toBe('assets');
    expect(reportGroup('checkout_history')).toBe('custody');
    expect(reportGroup('loaners_overdue')).toBe('custody');
    expect(reportGroup('license_expiry')).toBe('licenses');
    expect(reportGroup('depreciation')).toBe('money');
    expect(reportGroup('stocktake_variance')).toBe('stocktake');
    expect(reportGroup('a_future_report')).toBe('assets');
    expect(seriesColor('assets', 'repairs')).toBe('var(--color-chart-2)');
    expect(seriesColor('assets', 'checkouts')).toBe('var(--color-chart-1)');
    expect(CHART_SERIES.stock).toHaveLength(3);
  });

  it('gives whole-number y ticks from 0 past the largest value', () => {
    expect(yTicks(0)).toEqual([0, 1]);
    expect(yTicks(3)).toEqual([0, 1, 2, 3]);
    expect(yTicks(10)).toEqual([0, 5, 10]);
    expect(yTicks(97)).toEqual([0, 50, 100]);
    expect(yTicks(140)).toEqual([0, 50, 100, 150]);
    expect(yTicks(1234).at(-1)).toBeGreaterThanOrEqual(1234);
  });

  it('writes a chart as CSV: a row per bucket, each series and its previous period', () => {
    const chart: OverviewChart = {
      key: 'people',
      series: [
        { key: 'people_added', values: [2, 0], previous: [1, 1], total: 2, previous_total: 2 },
        { key: 'people_archived', values: [0, 1], previous: [0, 0], total: 1, previous_total: 0 },
      ],
    };
    const csv = chartCsv(
      {
        buckets: [
          { start: '2026-12-01', end: '2026-12-01' },
          { start: '2026-12-02', end: '2026-12-02' },
        ],
      },
      chart,
      {
        start: 'From',
        end: 'To',
        series: (k) => (k === 'people_added' ? 'Added' : '=Archived'),
        previous: 'previous period',
      },
    );
    expect(csv.split('\r\n')).toEqual([
      "From,To,Added,Added (previous period),'=Archived,'=Archived (previous period)",
      '2026-12-01,2026-12-01,2,1,0,0',
      '2026-12-02,2026-12-02,0,1,1,0',
      '',
    ]);
  });
});
