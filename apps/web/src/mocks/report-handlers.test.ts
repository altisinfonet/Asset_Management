import { ApiError } from '@assettracker/api-client';
import { beforeEach, describe, expect, it } from 'vitest';
import { dashboardApi } from '@/lib/dashboard/api';
import { exportsApi, type ExportJob } from '@/lib/exports/api';
import {
  reportsApi,
  type ReportKey,
  type ReportPageQuery,
  type ReportResult,
} from '@/lib/reports/api';
import { seedSession } from '@/test/render';
import { MOCK_ACCOUNTS } from './fixtures';
import { uid } from './registry-fixtures';
import { mutateRegistry, registry } from './registry-state';
import { REPORTS, reportByKey } from './report-definitions';
import { SEED_USERS, updateState } from './state';
import { mutateStocktakes } from './stocktake-state';
import { setMockExportDelay } from './w2-misc-handlers';
import { XLSX_CONTENT_TYPE, crc32 } from './xlsx';

/**
 * The report and dashboard mock endpoints follow docs/engineering/openapi.yaml (tag Reports, M5-RPT-01..03,
 * ED-72) and apps/api/src/reports: the catalogue by permission, the eleven reports with their filters, sort,
 * cursor and per-currency totals, the dashboard widgets inside the caller's scope, and report exports as CSV
 * or XLSX.
 */
async function fails(promise: Promise<unknown>): Promise<ApiError> {
  try {
    await promise;
  } catch (err) {
    expect(err).toBeInstanceOf(ApiError);
    return err as ApiError;
  }
  throw new Error('expected the request to fail');
}
type ProblemBody = {
  code?: string;
  detail?: string;
  errors?: Array<{ pointer: string; code?: string }>;
};
const body = (error: ApiError) => error.body as ProblemBody;
const firstError = (error: ApiError) => body(error).errors?.[0];

const DAY = 86_400_000;
const today = () => new Date().toISOString().slice(0, 10);
const inDays = (days: number) =>
  new Date(Date.parse(`${today()}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);

const OWNER_ID = '0190a6b2-0000-7000-8000-000000000001';
const ROOM_101 = uid('location', 3);
const ROOM_204 = uid('location', 4);
const categoryId = (name: string) => registry().categories.find((c) => c.name === name)!.id;

/** A test-only account with exactly these permissions (org-wide). */
function seedAccount(permissions: string[]) {
  const email = 'rita.reports@example.org';
  updateState((state) => {
    state.users[email] = {
      id: '0190a6b2-0000-7000-8000-000000000099',
      email,
      display_name: 'Rita Reports',
      role: 'custom',
      permissions,
      mfa: false,
      tenantName: SEED_USERS[MOCK_ACCOUNTS.owner]!.tenantName,
    };
  });
  seedSession(email);
}

/** Moves the location-scoped administrator from Main building to Room 101 only. */
function scopeAdminToRoom101() {
  mutateRegistry((data) => {
    const user = data.users.find((u) => u.email === MOCK_ACCOUNTS.scopedAdmin)!;
    user.role_assignments = user.role_assignments.map((a) => ({ ...a, location_id: ROOM_101 }));
  });
}

/** Every page of a report, walking the cursor. */
async function allPages(key: ReportKey, q: Omit<ReportPageQuery, 'cursor'>) {
  const pages: ReportResult[] = [];
  let cursor: string | undefined;
  do {
    const page = await reportsApi.run(key, { ...q, ...(cursor ? { cursor } : {}) });
    pages.push(page);
    cursor = page.page.next_cursor ?? undefined;
  } while (cursor);
  return pages;
}

/** Puts every projector in EUR, so the seed has two currencies. */
function projectorsInEur(): number {
  const projector = categoryId('Projector');
  return mutateRegistry((data) => {
    let n = 0;
    for (const a of data.assets) {
      if (a.category_id === projector && a.purchase_cost) {
        a.purchase_cost = { amount_minor: a.purchase_cost.amount_minor, currency: 'EUR' };
        n += 1;
      }
    }
    return n;
  });
}

type Money = { amount_minor: number; currency: string };
const isMoney = (v: unknown): v is Money =>
  typeof v === 'object' && v !== null && 'amount_minor' in v && 'currency' in v;

/** A stocktake of Room 101 with a missing, a found, a misplaced and an unknown item. */
function seedStocktake(): string {
  const id = '0190a6b2-00c1-7000-8000-000000000001';
  const [a, b, c] = registry()
    .assets.filter((x) => x.location_id === ROOM_101 && !x.archived_at)
    .slice(0, 3);
  const at = '2026-12-01T09:00:00.000Z';
  const item = (n: number, fields: Record<string, unknown>) => ({
    id: `0190a6b2-00c2-7000-8000-00000000000${n}`,
    stocktake_id: id,
    asset_id: null,
    code: null,
    expected: true,
    result: null,
    method: null,
    expected_location_id: ROOM_101,
    scanned_location_id: null,
    counted_at: null,
    counted_by: null,
    resolution: null,
    resolution_status: null,
    resolution_error: null,
    resolved_at: null,
    ...fields,
  });
  mutateStocktakes((d) => {
    d.stocktakes.push({
      id,
      name: 'Room 101 count',
      status: 'in_progress',
      location_id: ROOM_101,
      include_sublocations: true,
      category_id: null,
      saved_view_id: null,
      saved_view_name: null,
      filters: {},
      note: null,
      started_at: at,
      started_by: OWNER_ID,
      completed_at: null,
      completed_by: null,
      cancelled_at: null,
      cancelled_by: null,
      created_at: at,
      updated_at: at,
      _v: 1,
    });
    d.items.push(
      item(1, { asset_id: a!.id, result: 'missing', counted_at: at, counted_by: OWNER_ID }),
      item(2, { asset_id: b!.id, result: 'found', scanned_location_id: ROOM_101, counted_at: at }),
      item(3, {
        asset_id: c!.id,
        result: 'found',
        scanned_location_id: ROOM_204,
        counted_at: at,
        counted_by: OWNER_ID,
      }),
      item(4, {
        code: 'XYZ-404',
        expected: false,
        result: 'unknown',
        scanned_location_id: ROOM_101,
        counted_at: at,
      }),
    );
  });
  return id;
}

// ================================================================================================ catalogue

describe('mock report catalogue', () => {
  it('lists the eleven reports for the owner, as the API describes them', async () => {
    seedSession(MOCK_ACCOUNTS.owner);
    const reports = await reportsApi.catalogue();
    expect(reports.map((r) => r.key)).toEqual([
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
    const cost = reports.find((r) => r.key === 'cost_summary')!;
    expect(cost).toMatchObject({
      name: 'Cost summary',
      requires: ['report:read', 'asset:read', 'repair:read'],
      default_sort: 'group_name,currency',
      has_totals: true,
    });
    expect(cost.columns.find((c) => c.key === 'average_cost')).toEqual({
      key: 'average_cost',
      label: 'Average cost',
      type: 'money',
      sortable: false,
      default_visible: false,
      labels: null,
    });
    // a column that holds a code gives the words of each code
    const aging = reports.find((r) => r.key === 'asset_aging')!;
    expect(aging.columns.find((c) => c.key === 'age_band')?.labels).toMatchObject({
      '3_to_5': '3 to 5 years',
      unknown: 'Unknown',
    });
    expect(cost.filters[0]).toEqual({
      key: 'group_by',
      label: 'Group by',
      type: 'enum',
      options: ['category', 'location', 'department', 'model', 'vendor', 'status'],
      default: 'category',
      min: null,
      max: null,
      ref: null,
    });
    const warranty = reports.find((r) => r.key === 'warranty_expiry')!;
    expect(warranty.filters.find((f) => f.key === 'within_days')).toMatchObject({
      type: 'integer',
      default: 90,
      min: 0,
      max: 3650,
    });
    expect(reports.find((r) => r.key === 'inventory')!.has_totals).toBe(false);
    expect(reports.find((r) => r.key === 'depreciation')!.has_totals).toBe(true);
  });

  it('is 403 without report:read and narrowed to the reports a role may run', async () => {
    seedSession(MOCK_ACCOUNTS.viewer);
    expect((await fails(reportsApi.catalogue())).status).toBe(403);
    expect((await fails(reportsApi.run('inventory', { filters: {} }))).status).toBe(403);
    // the (location-scoped) technician has no report:read either
    seedSession(MOCK_ACCOUNTS.scopedTechnician);
    expect((await fails(reportsApi.catalogue())).status).toBe(403);

    seedSession(MOCK_ACCOUNTS.manager);
    expect(await reportsApi.catalogue()).toHaveLength(11);
    seedSession(MOCK_ACCOUNTS.auditor);
    expect(await reportsApi.catalogue()).toHaveLength(11);
    // a location administrator keeps report:read (it is not organisation-only)
    seedSession(MOCK_ACCOUNTS.scopedAdmin);
    expect(await reportsApi.catalogue()).toHaveLength(11);

    seedAccount(['report:read', 'asset:read']);
    expect((await reportsApi.catalogue()).map((r) => r.key)).toEqual([
      'inventory',
      'assets_by_location',
      'assets_by_assignee',
      'asset_aging',
      'warranty_expiry',
      'checkout_history',
      'depreciation',
    ]);
    const refused = await fails(reportsApi.run('cost_summary', { filters: {} }));
    expect(refused.status).toBe(403);
    expect(body(refused).detail).toContain('report:read, asset:read, repair:read');
    expect((await fails(reportsApi.run('nope' as ReportKey, { filters: {} }))).status).toBe(404);
  });
});

// ================================================================================================ reports

describe('mock reports (owner)', () => {
  beforeEach(() => seedSession(MOCK_ACCOUNTS.owner));

  it('answers every report with rows of exactly its columns', async () => {
    seedStocktake();
    const wide: Partial<Record<ReportKey, Record<string, string>>> = {
      warranty_expiry: { within_days: '3650', include_expired: 'true' },
      license_expiry: { within_days: '3650', include_expired: 'true' },
    };
    for (const def of REPORTS) {
      const result = await reportsApi.run(def.key, { filters: wide[def.key] ?? {}, limit: 200 });
      expect(result.report).toBe(def.key);
      expect(result.as_of).toMatch(/^\d{4}-\d{2}-\d{2}T/);
      expect(result.data.length, def.key).toBeGreaterThan(0);
      for (const row of result.data) {
        expect(Object.keys(row.values).sort(), def.key).toEqual(
          def.columns.map((c) => c.key).sort(),
        );
        expect(typeof row.id).toBe('string');
      }
      expect(result.totals === null).toBe(!def.totalColumns);
    }
  });

  it('computes the rows from the mock data', async () => {
    const stocktake = seedStocktake();
    // assets by location: one row per place, the counts add up to the live assets
    const live = registry().assets.filter((a) => !a.archived_at);
    const places = await reportsApi.run('assets_by_location', { filters: {} });
    expect(places.data.reduce((n, r) => n + Number(r.values.total), 0)).toBe(live.length);
    const room = places.data.find((r) => r.ref_id === ROOM_101)!;
    expect(room.values.location).toBe('Room 101');
    expect(room.values.parent).toBe('Main building');
    expect(room.values.total).toBe(live.filter((a) => a.location_id === ROOM_101).length);

    // assets by assignee: every open custody, keyed by the assignment
    const held = registry().assets.filter((a) => a.current_assignment);
    const assignees = await reportsApi.run('assets_by_assignee', { filters: {}, limit: 200 });
    expect(assignees.data).toHaveLength(held.length);
    const overdue = await reportsApi.run('assets_by_assignee', {
      filters: { overdue: 'true' },
      limit: 200,
    });
    expect(overdue.data.length).toBeGreaterThan(0);
    expect(overdue.data.every((r) => r.values.overdue === true)).toBe(true);

    // stocktake differences: missing, misplaced and unknown (the found item is not a difference)
    const variance = await reportsApi.run('stocktake_variance', { filters: {} });
    expect(variance.data.map((r) => r.values.result).sort()).toEqual([
      'found',
      'missing',
      'unknown',
    ]);
    expect(variance.data.every((r) => r.ref_id === stocktake)).toBe(true);
    expect(variance.data.find((r) => r.values.result === 'found')!.values).toMatchObject({
      misplaced: true,
      expected_location: 'Room 101',
      counted_location: 'Room 204',
      stocktake_status: 'open',
    });
    const misplaced = await reportsApi.run('stocktake_variance', {
      filters: { misplaced: 'true' },
    });
    expect(misplaced.data).toHaveLength(1);

    // licence expiry: seats in use from the seats
    const licences = await reportsApi.run('license_expiry', {
      filters: { within_days: '3650', include_expired: 'true' },
    });
    expect(licences.data.length).toBeGreaterThan(0);
    for (const r of licences.data) {
      expect(r.values.seats_free).toBe(
        Math.max(Number(r.values.seats) - Number(r.values.seats_used), 0),
      );
    }

    // asset age: the bands follow the months
    const aging = await reportsApi.run('asset_aging', { filters: { age_band: '1_to_2' } });
    expect(
      aging.data.every(
        (r) => Number(r.values.age_months) >= 12 && Number(r.values.age_months) < 24,
      ),
    ).toBe(true);
  });

  it('narrows by its filters, with the defaults of the definition', async () => {
    const laptop = categoryId('Laptop');
    const laptops = registry().assets.filter((a) => a.category_id === laptop && !a.archived_at);
    const result = await reportsApi.run('inventory', {
      filters: { category_id: laptop },
      limit: 200,
      includeTotal: true,
    });
    expect(result.page.total).toBe(laptops.length);
    expect(result.data.every((r) => r.values.category === 'Laptop')).toBe(true);
    const withArchived = await reportsApi.run('inventory', {
      filters: { category_id: laptop, include_archived: 'true' },
      limit: 1,
      includeTotal: true,
    });
    expect(withArchived.page.total).toBe(
      registry().assets.filter((a) => a.category_id === laptop).length,
    );

    // warranty expiry: within 90 days by default, ended ones left out
    const until = inDays(90);
    const expected = registry().assets.filter(
      (a) =>
        !a.archived_at && a.warranty_end && a.warranty_end >= today() && a.warranty_end <= until,
    );
    const warranty = await reportsApi.run('warranty_expiry', {
      filters: {},
      limit: 200,
      includeTotal: true,
    });
    expect(warranty.page.total).toBe(expected.length);
    expect(
      warranty.data.every(
        (r) => Number(r.values.days_left) >= 0 && Number(r.values.days_left) <= 90,
      ),
    ).toBe(true);
    // soonest first (the default sort)
    const ends = warranty.data.map((r) => String(r.values.warranty_end));
    expect(ends).toEqual([...ends].sort());
  });

  it('refuses an unknown filter, a bad value and an unsortable key (400)', async () => {
    const unknown = await fails(reportsApi.run('inventory', { filters: { colour: 'red' } }));
    expect(unknown.status).toBe(400);
    expect(firstError(unknown)).toMatchObject({ pointer: 'query:colour', code: 'unknown-filter' });
    expect(body(unknown).detail).toBe('"colour" is not a filter of the Inventory report.');

    const range = await fails(
      reportsApi.run('warranty_expiry', { filters: { within_days: '5000' } }),
    );
    expect(range.status).toBe(400);
    expect(firstError(range)).toMatchObject({ pointer: 'query:within_days', code: 'invalid' });
    const date = await fails(
      reportsApi.run('checkout_history', { filters: { from: '2026-13-01' } }),
    );
    expect(firstError(date)).toMatchObject({ pointer: 'query:from', code: 'invalid' });
    const option = await fails(reportsApi.run('cost_summary', { filters: { group_by: 'colour' } }));
    expect(firstError(option)).toMatchObject({ pointer: 'query:group_by', code: 'invalid' });

    const sort = await fails(reportsApi.run('inventory', { filters: {}, sort: 'purchase_cost' }));
    expect(sort.status).toBe(400);
    expect(firstError(sort)).toMatchObject({ pointer: 'query:sort' });
    const limit = await fails(reportsApi.run('inventory', { filters: {}, limit: 500 }));
    expect(firstError(limit)).toMatchObject({ pointer: 'query:limit' });
  });

  it('sorts both ways with empty values last', async () => {
    for (const sort of ['assigned_to', '-assigned_to']) {
      const result = await reportsApi.run('inventory', {
        filters: { include_archived: 'true' },
        limit: 200,
        sort,
      });
      const values = result.data.map((r) => r.values.assigned_to as string | null);
      const firstEmpty = values.indexOf(null);
      expect(firstEmpty).toBeGreaterThan(0);
      expect(values.slice(firstEmpty).every((v) => v === null)).toBe(true);
      const named = values.slice(0, firstEmpty).map((v) => v!.toLowerCase());
      const ordered = [...named].sort((a, b) => a.localeCompare(b, 'en'));
      expect(named).toEqual(sort.startsWith('-') ? ordered.reverse() : ordered);
    }
    // a multi-key sort: by status, then newest purchase first
    const result = await reportsApi.run('inventory', {
      filters: {},
      limit: 200,
      sort: 'status,-purchase_date',
    });
    for (let i = 1; i < result.data.length; i += 1) {
      const [a, b] = [result.data[i - 1]!.values, result.data[i]!.values];
      if (a.status === b.status && a.purchase_date && b.purchase_date) {
        expect(String(a.purchase_date) >= String(b.purchase_date)).toBe(true);
      }
    }
  });

  it('pages with a cursor bound to the report, the sort and the filters', async () => {
    const first = await reportsApi.run('inventory', { filters: {}, limit: 50, includeTotal: true });
    const live = registry().assets.filter((a) => !a.archived_at).length;
    expect(first.page).toMatchObject({ has_more: true, total: live });
    expect(first.data).toHaveLength(50);
    const second = await reportsApi.run('inventory', {
      filters: {},
      limit: 50,
      cursor: first.page.next_cursor!,
    });
    expect(second.data).toHaveLength(50);
    const ids = new Set(first.data.map((r) => r.id));
    expect(second.data.some((r) => ids.has(r.id))).toBe(false);
    expect(second.page.total).toBeUndefined();

    const pages = await allPages('inventory', { filters: {}, limit: 50 });
    expect(pages.at(-1)!.page).toMatchObject({ has_more: false, next_cursor: null });
    expect(new Set(pages.flatMap((p) => p.data.map((r) => r.id))).size).toBe(live);

    const garbage = await fails(
      reportsApi.run('inventory', { filters: {}, limit: 50, cursor: 'not-a-cursor' }),
    );
    expect(garbage.status).toBe(400);
    expect(body(garbage).code).toBe('invalid-cursor');
    const otherSort = await fails(
      reportsApi.run('inventory', {
        filters: {},
        limit: 50,
        sort: 'name',
        cursor: first.page.next_cursor!,
      }),
    );
    expect(body(otherSort).code).toBe('invalid-cursor');
  });

  it('shows money in two currencies and totals each currency on the first page only', async () => {
    const eur = projectorsInEur();
    expect(eur).toBeGreaterThan(0);

    const inventory = await reportsApi.run('inventory', { filters: {}, limit: 200 });
    const currencies = new Set(
      inventory.data.map((r) =>
        isMoney(r.values.purchase_cost) ? r.values.purchase_cost.currency : null,
      ),
    );
    expect([...currencies].sort()).toEqual(['EUR', 'USD']);
    for (const r of inventory.data) {
      if (isMoney(r.values.purchase_cost)) {
        expect(r.values.purchase_cost.currency).toBe(r.values.currency);
      }
    }

    for (const key of ['cost_summary', 'depreciation'] as const) {
      const def = reportByKey(key)!;
      const pages = await allPages(key, { filters: {}, limit: 3 });
      expect(pages.length, key).toBeGreaterThan(1);
      expect(pages.slice(1).every((p) => p.totals === null)).toBe(true);
      const totals = pages[0]!.totals!;
      expect(totals.map((t) => t.currency)).toEqual(['EUR', 'USD']);
      const rows = pages.flatMap((p) => p.data);
      for (const total of totals) {
        const mine = rows.filter((r) => r.values.currency === total.currency);
        for (const column of def.totalColumns!) {
          const value = total.values[column];
          if (column === 'assets') {
            const expected =
              key === 'depreciation'
                ? mine.length
                : mine.reduce((n, r) => n + Number(r.values.assets), 0);
            expect(value, `${key} ${column}`).toBe(expected);
          } else {
            const amounts = mine
              .map((r) => r.values[column])
              .filter(isMoney)
              .map((m) => m.amount_minor);
            // like SQL `sum`: no amounts at all is empty, not zero
            expect(value, `${key} ${column}`).toEqual(
              amounts.length === 0
                ? null
                : { amount_minor: amounts.reduce((n, a) => n + a, 0), currency: total.currency },
            );
          }
        }
      }
    }

    // cost summary: one row per group and currency, never two currencies in one row
    const cost = await reportsApi.run('cost_summary', { filters: { group_by: 'category' } });
    const projector = cost.data.filter((r) => r.values.group_name === 'Projector');
    expect(projector.map((r) => r.values.currency)).toEqual(['EUR']);
    const laptops = cost.data.find((r) => r.values.group_name === 'Laptop')!;
    expect(laptops.id).toBe(`${categoryId('Laptop')}/USD`);
    expect(laptops.ref_id).toBe(categoryId('Laptop'));
  });

  it('keeps a location-scoped reader inside its locations', async () => {
    scopeAdminToRoom101();
    seedSession(MOCK_ACCOUNTS.scopedAdmin);
    const result = await reportsApi.run('inventory', {
      filters: {},
      limit: 200,
      includeTotal: true,
    });
    const mine = registry().assets.filter((a) => a.location_id === ROOM_101 && !a.archived_at);
    expect(result.page.total).toBe(mine.length);
    expect(result.data.every((r) => r.values.location === 'Room 101')).toBe(true);
    const places = await reportsApi.run('assets_by_location', { filters: {} });
    expect(places.data.map((r) => r.ref_id)).toEqual([ROOM_101]);
  });
});

// ================================================================================================ dashboard

describe('mock dashboard widgets', () => {
  beforeEach(() => seedSession(MOCK_ACCOUNTS.owner));

  it('counts the live assets by status, category and place', async () => {
    const counts = await dashboardApi.counts();
    const live = registry().assets.filter((a) => !a.archived_at);
    expect(counts.total).toBe(live.length);
    expect(counts.by_status.reduce((n, s) => n + s.count, 0)).toBe(live.length);
    expect(counts.by_status.map((s) => s.name)).toEqual(
      registry()
        .statusLabels.filter((s) => live.some((a) => a.status_id === s.id))
        .sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
        .map((s) => s.name),
    );
    expect(counts.by_status[0]).toMatchObject({ state_type: 'deployable', color: null });
    expect(counts.by_category.length).toBeLessThanOrEqual(8);
    const sizes = counts.by_category.map((c) => c.count);
    expect(sizes).toEqual([...sizes].sort((a, b) => b - a));
    expect(counts.by_location.reduce((n, l) => n + l.count, 0) + counts.other.locations).toBe(
      live.length,
    );
  });

  it('lists warranties and licences ending soon, licences only with license:read', async () => {
    const expiring = await dashboardApi.expiring();
    expect(expiring.days).toBe(30);
    const until = inDays(30);
    const ending = registry().assets.filter(
      (a) =>
        !a.archived_at && a.warranty_end && a.warranty_end >= today() && a.warranty_end <= until,
    );
    expect(expiring.warranties.count).toBe(ending.length);
    expect(expiring.warranties.items.length).toBe(Math.min(8, ending.length));
    const ends = expiring.warranties.items.map((w) => w.warranty_end);
    expect(ends).toEqual([...ends].sort());
    expect(expiring.licenses).not.toBeNull();
    expect(expiring.licenses!.items.every((l) => l.days_left >= 0 && l.days_left <= 30)).toBe(true);

    const year = await dashboardApi.expiring(365);
    expect(year.warranties.count).toBeGreaterThanOrEqual(expiring.warranties.count);
    expect((await fails(dashboardApi.expiring(0))).status).toBe(400);
    expect((await fails(dashboardApi.expiring(366))).status).toBe(400);

    seedAccount(['asset:read']);
    expect((await dashboardApi.expiring()).licenses).toBeNull();
  });

  it('lists the overdue check-outs, the latest activity and low stock', async () => {
    const overdue = await dashboardApi.overdue();
    expect(overdue.count).toBeGreaterThan(0);
    const dues = overdue.items.map((o) => o.expected_return);
    expect(dues).toEqual([...dues].sort());
    expect(overdue.items.every((o) => o.days_overdue > 0 && o.expected_return < today())).toBe(
      true,
    );

    const asset = registry().assets.find((a) => !a.archived_at)!;
    mutateRegistry((data) => {
      data.history.push({
        id: uid('history', 999_999),
        asset_id: asset.id,
        at: new Date().toISOString(),
        event_type: 'updated',
        actor_type: 'user',
        actor_id: OWNER_ID,
        assignment_id: null,
        transfer_id: null,
        summary: 'Notes changed',
        payload: {},
      });
    });
    const activity = await dashboardApi.activity();
    expect(activity.items.length).toBeLessThanOrEqual(10);
    expect(activity.items[0]).toMatchObject({
      asset_id: asset.id,
      asset_tag: asset.asset_tag,
      event_type: 'updated',
      actor_name: 'Alice Owner',
    });
    const at = activity.items.map((i) => i.at);
    expect(at).toEqual([...at].sort().reverse());
    expect(activity.items.every((i) => Date.parse(i.at) >= Date.now() - 30 * DAY)).toBe(true);

    const low = await dashboardApi.lowStock();
    expect(low.items.length).toBeLessThanOrEqual(8);
    expect(low.count).toBeGreaterThanOrEqual(low.items.length);
    expect(low.items.some((i) => i.kind === 'model' && i.name === 'EB-X49')).toBe(true);
    const gaps = low.items.map((i) => i.quantity - i.minimum);
    expect(gaps).toEqual([...gaps].sort((a, b) => a - b));
    expect(low.items.every((i) => i.quantity <= i.minimum)).toBe(true);
  });

  it('keeps every widget inside the caller scope and is 403 without asset:read', async () => {
    scopeAdminToRoom101();
    seedSession(MOCK_ACCOUNTS.scopedAdmin);
    const counts = await dashboardApi.counts();
    const mine = registry().assets.filter((a) => a.location_id === ROOM_101 && !a.archived_at);
    expect(counts.total).toBe(mine.length);
    expect(counts.by_location.map((l) => l.location_id)).toEqual([ROOM_101]);
    // the minimum in stock is organisation-wide: no models for a site-limited reader
    expect((await dashboardApi.lowStock()).items.some((i) => i.kind === 'model')).toBe(false);
    const overdue = await dashboardApi.overdue();
    const ids = new Set(mine.map((a) => a.id));
    expect(overdue.items.every((o) => ids.has(o.asset_id))).toBe(true);

    seedAccount(['report:read']);
    expect((await fails(dashboardApi.counts())).status).toBe(403);
  });
});

// ================================================================================================ exports

/** The bytes the download link of a finished job serves, with its headers. */
async function download(job: ExportJob) {
  const response = await fetch(`${window.location.origin}${job.download_url}`);
  return { response, bytes: new Uint8Array(await response.arrayBuffer()) };
}

/** The inline strings of the first row of the (stored, uncompressed) sheet. */
function xlsxHeader(bytes: Uint8Array): string[] {
  const text = new TextDecoder().decode(bytes);
  const row = /<row r="1">(.*?)<\/row>/.exec(text)![1]!;
  return [...row.matchAll(/<t xml:space="preserve">([^<]*)<\/t>/g)].map((m) => m[1]!);
}

describe('mock report exports', () => {
  beforeEach(() => {
    seedSession(MOCK_ACCOUNTS.owner);
    setMockExportDelay(0);
  });

  it('writes a report as CSV: the columns asked for, the currency with the money', async () => {
    const laptop = categoryId('Laptop');
    const job = await exportsApi.create({
      resource: 'report',
      format: 'csv',
      filters: { report: 'inventory', category_id: [laptop] },
      columns: ['asset_tag', 'purchase_cost', 'archived'],
    });
    expect(job).toMatchObject({
      resource: 'report',
      format: 'csv',
      status: 'queued',
      filters: { report: 'inventory', category_id: laptop },
      columns: ['asset_tag', 'purchase_cost', 'archived'],
    });
    const done = await exportsApi.get(job.id);
    const laptops = registry().assets.filter((a) => a.category_id === laptop && !a.archived_at);
    expect(done).toMatchObject({ status: 'succeeded', row_count: laptops.length });
    expect(done.filename).toMatch(/^inventory-.{6}\.csv$/);
    const { response, bytes } = await download(done);
    expect(response.headers.get('content-type')).toContain('text/csv');
    const lines = new TextDecoder().decode(bytes).trim().split('\r\n');
    expect(lines[0]).toBe('Asset tag,Purchase cost,Currency,Archived');
    expect(lines).toHaveLength(laptops.length + 1);
    // the default order (asset tag), money as a decimal, booleans as yes / no
    const first = [...laptops].sort((a, b) => a.asset_tag.localeCompare(b.asset_tag))[0]!;
    const cost = first.purchase_cost!.amount_minor;
    expect(lines[1]).toBe(
      `${first.asset_tag},${Math.floor(cost / 100)}.${String(cost % 100).padStart(2, '0')},USD,no`,
    );
  });

  it('writes the words of a code column, not the code', async () => {
    const job = await exportsApi.create({
      resource: 'report',
      format: 'csv',
      filters: { report: 'asset_aging' },
      columns: ['asset_tag', 'age_band'],
    });
    const done = await exportsApi.get(job.id);
    expect(done.status).toBe('succeeded');
    const { bytes } = await download(done);
    const lines = new TextDecoder().decode(bytes).trim().split('\r\n');
    expect(lines[0]).toBe('Asset tag,Age band');
    const bands = new Set(lines.slice(1).map((l) => l.split(',').at(-1)));
    expect(bands.size).toBeGreaterThan(0);
    for (const band of bands) {
      expect([
        'Under 1 year',
        '1 to 2 years',
        '2 to 3 years',
        '3 to 5 years',
        'Over 5 years',
        'Unknown',
      ]).toContain(band);
    }
  });

  it('writes a report as XLSX, headed by the labels in the order asked for', async () => {
    projectorsInEur();
    const job = await exportsApi.create({
      resource: 'report',
      format: 'xlsx',
      filters: { report: 'cost_summary', group_by: 'location' },
      columns: ['total_cost', 'group_name', 'assets'],
    });
    const done = await exportsApi.get(job.id);
    expect(done.status).toBe('succeeded');
    expect(done.filename).toMatch(/^cost-summary-.{6}\.xlsx$/);
    expect(done.download_url).toMatch(/\.xlsx$/);
    const { response, bytes } = await download(done);
    expect(response.headers.get('content-type')).toBe(XLSX_CONTENT_TYPE);
    expect(response.headers.get('content-disposition')).toContain(done.filename!);
    expect(String.fromCharCode(bytes[0]!, bytes[1]!)).toBe('PK');
    expect(done.size_bytes).toBe(bytes.length);
    // a money column brings the currency along, right after it
    expect(xlsxHeader(bytes)).toEqual(['Total cost', 'Currency', 'Group', 'Assets']);
    // the end of central directory record lists the six parts
    const end = new DataView(bytes.buffer, bytes.byteOffset + bytes.length - 22, 22);
    expect(end.getUint32(0, true)).toBe(0x06054b50);
    expect(end.getUint16(10, true)).toBe(6);
    const text = new TextDecoder().decode(bytes);
    for (const part of [
      '[Content_Types].xml',
      '_rels/.rels',
      'xl/workbook.xml',
      'xl/_rels/workbook.xml.rels',
      'xl/styles.xml',
      'xl/worksheets/sheet1.xml',
    ]) {
      expect(text).toContain(part);
    }
  });

  it('exports the lists as XLSX too', async () => {
    const job = await exportsApi.create({ resource: 'locations', format: 'xlsx' });
    const done = await exportsApi.get(job.id);
    expect(done).toMatchObject({ status: 'succeeded', format: 'xlsx', columns: [] });
    expect(done.filename).toMatch(/^locations-.{6}\.xlsx$/);
    const { bytes } = await download(done);
    expect(xlsxHeader(bytes)).toEqual(['name', 'kind']);
  });

  it('checks the report, its filters, its columns and the format (422)', async () => {
    const pointers = (error: ApiError) => body(error).errors?.map((e) => [e.pointer, e.code]);
    const unknown = await fails(
      exportsApi.create({ resource: 'report', filters: { report: 'inventory', colour: 'red' } }),
    );
    expect(unknown.status).toBe(422);
    expect(pointers(unknown)).toEqual([['/filters/colour', 'unknown-filter']]);
    const missing = await fails(exportsApi.create({ resource: 'report', filters: {} }));
    expect(pointers(missing)).toEqual([['/filters/report', 'required']]);
    const nope = await fails(
      exportsApi.create({ resource: 'report', filters: { report: 'nope' } }),
    );
    expect(pointers(nope)).toEqual([['/filters/report', 'not-found']]);
    const value = await fails(
      exportsApi.create({
        resource: 'report',
        filters: { report: 'warranty_expiry', within_days: 9999 },
      }),
    );
    expect(pointers(value)).toEqual([['/filters/within_days', 'invalid']]);
    const column = await fails(
      exportsApi.create({ resource: 'report', filters: { report: 'inventory' }, columns: ['x'] }),
    );
    expect(pointers(column)).toEqual([['/columns', 'invalid']]);
    const listColumns = await fails(exportsApi.create({ resource: 'assets', columns: ['name'] }));
    expect(pointers(listColumns)).toEqual([['/columns', 'invalid']]);
    const format = await fails(exportsApi.create({ resource: 'assets', format: 'pdf' as never }));
    expect(pointers(format)).toEqual([['/format', 'invalid_value']]);
  });

  it('needs export:run, report:read and what the report itself needs (403)', async () => {
    seedSession(MOCK_ACCOUNTS.viewer);
    expect(
      (await fails(exportsApi.create({ resource: 'report', filters: { report: 'inventory' } })))
        .status,
    ).toBe(403);
    seedAccount(['asset:read', 'export:run']);
    expect(
      (await fails(exportsApi.create({ resource: 'report', filters: { report: 'inventory' } })))
        .status,
    ).toBe(403);
    seedAccount(['asset:read', 'report:read', 'export:run']);
    expect(
      (
        await fails(
          exportsApi.create({ resource: 'report', filters: { report: 'license_expiry' } }),
        )
      ).status,
    ).toBe(403);
    expect(
      (await exportsApi.create({ resource: 'report', filters: { report: 'inventory' } })).status,
    ).toBe('queued');
    // the Auditor reads the reports and exports them (M5-RPT, ED-72)
    seedSession(MOCK_ACCOUNTS.auditor);
    const audit = await exportsApi.create({
      resource: 'report',
      format: 'xlsx',
      filters: { report: 'stocktake_variance' },
    });
    expect((await exportsApi.get(audit.id)).status).toBe('succeeded');
  });
});

describe('mock xlsx writer', () => {
  it('computes the CRC-32 that ZIP stores', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
  });
});
