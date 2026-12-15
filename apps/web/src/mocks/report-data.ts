import type { components } from '@assettracker/api-client';
import { wholeMonths, depreciationOf } from './depreciation';
import { licenseData } from './license-handlers';
import type { MockAsset } from './registry-fixtures';
import { assetFilter, nowIso } from './registry-handlers';
import { registry } from './registry-state';
import {
  AGE_BANDS,
  GROUPS,
  STATE_TYPES,
  type MockReportColumn,
  type MockReportDefinition,
  type ReportKey,
} from './report-definitions';
import { inScope, type ScopedUser } from './scope';
import { stocktakeData, type MockStocktakeItem } from './stocktake-state';
import { w2 } from './w2-state';
import { w3 } from './w3-state';

/**
 * The rows of the standard reports (M5-RPT-01, ED-72) computed from the mock stores, the way the API's report engine
 * (apps/api/src/reports/engine.ts) shapes them: every row has a unique `row_key`, a `ref_id` and one raw value per
 * column (money in minor units next to ONE `currency` of the row). Filters are parsed from the query-string form
 * (lists comma-separated), sorting puts empty values last in both directions with the row key as the tiebreaker,
 * and the totals are per currency (never one sum across currencies). Mock-only.
 */
type S = components['schemas'];
type Money = S['Money'];
export type ReportValue = string | number | boolean | Money | null;

/** A row as the report's SELECT returns it. */
export type RawRow = { row_key: string; ref_id: string | null } & Record<string, unknown>;

/** Parsed filter values (defaults applied). */
export type ParsedFilters = Record<string, string | string[] | number | boolean | undefined>;

export interface FilterError {
  key: string;
  message: string;
}

const DAY = 86_400_000;
const today = () => nowIso().slice(0, 10);
const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function realDate(v: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v && v >= '0001-01-01';
}

const list = (v: string) =>
  v
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

// ------------------------------------------------------------------------------------------------ filters

/** The names in `keys` that are neither a filter of the report nor (with `paging`) a paging parameter. */
export function unknownParams(
  def: MockReportDefinition,
  keys: readonly string[],
  paging: boolean,
): string[] {
  const known = new Set<string>([
    ...def.filters.map((f) => f.key),
    ...(paging ? ['limit', 'cursor', 'sort', 'include_total'] : []),
  ]);
  return keys.filter((k) => !known.has(k));
}

/** Parses the filters of a report (query-string form); defaults filled in. */
export function parseFilters(
  def: MockReportDefinition,
  record: Record<string, string>,
): { ok: true; filters: ParsedFilters } | { ok: false; errors: FilterError[] } {
  const filters: ParsedFilters = {};
  const errors: FilterError[] = [];
  for (const f of def.filters) {
    const raw = record[f.key];
    if (raw === undefined || raw === '') {
      if (f.default !== undefined) filters[f.key] = f.default;
      continue;
    }
    const bad = (message: string) => errors.push({ key: f.key, message });
    switch (f.type) {
      case 'uuid':
        if (UUID.test(raw)) filters[f.key] = raw;
        else bad('Invalid UUID');
        break;
      case 'uuid_list': {
        const ids = list(raw);
        if (ids.every((id) => UUID.test(id)) && ids.length <= 50) filters[f.key] = ids;
        else bad('must be a comma-separated list of UUIDs');
        break;
      }
      case 'enum':
        if (f.options?.includes(raw)) filters[f.key] = raw;
        else bad(`must be one of ${f.options?.join(', ')}`);
        break;
      case 'enum_list': {
        const values = list(raw);
        if (values.length <= 20 && values.every((v) => f.options?.includes(v))) {
          filters[f.key] = values;
        } else bad(`must be a comma-separated list of ${f.options?.join(', ')}`);
        break;
      }
      case 'boolean':
        if (raw === 'true' || raw === 'false') filters[f.key] = raw === 'true';
        else bad('must be true or false');
        break;
      case 'date':
        if (realDate(raw)) filters[f.key] = raw;
        else bad('must be a date (YYYY-MM-DD)');
        break;
      case 'integer': {
        const n = Number(raw);
        if (!/^-?\d+$/.test(raw.trim()) || !Number.isSafeInteger(n)) bad('must be a whole number');
        else if (f.min !== undefined && n < f.min) bad(`must be at least ${f.min}`);
        else if (f.max !== undefined && n > f.max) bad(`must be at most ${f.max}`);
        else filters[f.key] = n;
        break;
      }
      case 'text':
        if (raw.length <= 200) filters[f.key] = raw;
        else bad('must be at most 200 characters');
        break;
    }
  }
  return errors.length > 0 ? { ok: false, errors } : { ok: true, filters };
}

// ------------------------------------------------------------------------------------------------ lookups

function lookups() {
  const d = registry();
  const byId = <T extends { id: string }>(items: readonly T[]) =>
    new Map(items.map((x) => [x.id, x]));
  return {
    d,
    categories: byId(d.categories),
    models: byId(d.models),
    manufacturers: byId(d.manufacturers),
    statuses: byId(d.statusLabels),
    locations: byId(d.locations),
    departments: byId(d.departments),
    vendors: byId(d.vendors),
    people: byId(d.people),
    users: byId(d.users),
    assets: byId(d.assets),
  };
}
type Lookups = ReturnType<typeof lookups>;

const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);
const arr = (v: unknown): string[] => (Array.isArray(v) ? (v as string[]) : []);

/**
 * The assets of the asset list's conditions for these filters, inside the caller's location scope. Archived assets
 * are left out unless the report includes them (`include_archived`) or always does (`archived: 'include'`).
 */
function assetsFor(f: ParsedFilters, user: ScopedUser, archived?: 'include'): MockAsset[] {
  const params = new URLSearchParams();
  for (const k of ['location_id', 'department_id', 'vendor_id']) {
    const v = str(f[k]);
    if (v) params.set(k, v);
  }
  for (const k of ['category_id', 'model_id', 'status_id', 'state_type']) {
    const v = arr(f[k]);
    if (v.length > 0) params.set(k, v.join(','));
  }
  const withArchived = archived === 'include' || f.include_archived === true;
  const q = str(f.q)?.trim().toLowerCase();
  const from = str(f.purchase_date_from);
  const to = str(f.purchase_date_to);
  return registry().assets.filter(
    (a) =>
      inScope(user.locationScope, a.location_id) &&
      (withArchived || !a.archived_at) &&
      (!q ||
        [a.asset_tag, a.serial, a.name, a.order_number].some((v) =>
          v?.toLowerCase().includes(q),
        )) &&
      (!from || (!!a.purchase_date && a.purchase_date >= from)) &&
      (!to || (!!a.purchase_date && a.purchase_date <= to)) &&
      assetFilter(a, params),
  );
}

/** The open custody of an asset (`v_open_custody`), with the holder's email and department. */
function custodyOf(asset: MockAsset, L: Lookups) {
  const c = asset.current_assignment;
  if (!c) return null;
  const person = c.target_type === 'person' ? L.people.get(c.target_id) : undefined;
  return {
    assignment_id: c.assignment_id,
    holder_name: c.target_name ?? null,
    holder_type: c.target_type,
    holder_id: c.target_id,
    holder_email: person?.email ?? null,
    holder_department_id: person?.department_id ?? null,
    checked_out_at: c.checked_out_at,
    expected_return: c.expected_return ?? null,
    loaner_pool_id: c.loaner_pool_id ?? null,
  };
}

const nameOf = <T extends { name: string }>(map: Map<string, T>, id: string | null | undefined) =>
  (id ? map.get(id)?.name : undefined) ?? null;
const userName = (L: Lookups, id: string | null | undefined) =>
  (id ? L.users.get(id)?.display_name : undefined) ?? null;

// ------------------------------------------------------------------------------------------------ the reports

type Builder = (f: ParsedFilters, user: ScopedUser) => RawRow[];

const inventory: Builder = (f, user) => {
  const L = lookups();
  return assetsFor(f, user).map((a) => {
    const model = a.model_id ? L.models.get(a.model_id) : undefined;
    return {
      row_key: a.id,
      ref_id: a.id,
      asset_tag: a.asset_tag,
      name: a.name ?? null,
      serial: a.serial ?? null,
      category: nameOf(L.categories, a.category_id),
      model: model?.name ?? null,
      manufacturer: nameOf(L.manufacturers, model?.manufacturer_id),
      status: nameOf(L.statuses, a.status_id),
      location: nameOf(L.locations, a.location_id),
      department: nameOf(L.departments, a.department_id),
      assigned_to: a.current_assignment?.target_name ?? null,
      purchase_date: a.purchase_date ?? null,
      purchase_cost: a.purchase_cost?.amount_minor ?? null,
      currency: a.purchase_cost?.currency ?? null,
      warranty_end: a.warranty_end ?? null,
      created_at: a.created_at ?? null,
      archived: !!a.archived_at,
    };
  });
};

const assetsByLocation: Builder = (f, user) => {
  const L = lookups();
  const t = today();
  const groups = new Map<string, RawRow>();
  for (const a of assetsFor(f, user)) {
    const key = a.location_id ?? 'none';
    let row = groups.get(key);
    if (!row) {
      const place = a.location_id ? L.locations.get(a.location_id) : undefined;
      row = {
        row_key: key,
        ref_id: a.location_id ?? null,
        location: place?.name ?? null,
        parent: nameOf(L.locations, place?.parent_id),
        total: 0,
        ...Object.fromEntries(STATE_TYPES.map((s) => [s, 0])),
        checked_out: 0,
        overdue: 0,
      };
      groups.set(key, row);
    }
    const inc = (k: string) => (row[k] = (row[k] as number) + 1);
    inc('total');
    const state = L.statuses.get(a.status_id)?.state_type;
    if (state) inc(state);
    const due = a.current_assignment?.expected_return;
    if (a.current_assignment) inc('checked_out');
    if (due && due < t) inc('overdue');
  }
  return [...groups.values()];
};

const assetsByAssignee: Builder = (f, user) => {
  const L = lookups();
  const t = today();
  const types = arr(f.holder_type);
  const person = str(f.person_id);
  const dept = str(f.holder_department_id);
  const rows: RawRow[] = [];
  for (const a of assetsFor(f, user, 'include')) {
    const c = custodyOf(a, L);
    if (!c) continue;
    const overdue = !!c.expected_return && c.expected_return < t;
    if (types.length > 0 && !types.includes(c.holder_type)) continue;
    if (person && !(c.holder_type === 'person' && c.holder_id === person)) continue;
    if (dept && c.holder_department_id !== dept) continue;
    if (f.overdue === true && !overdue) continue;
    if (f.overdue === false && overdue) continue;
    rows.push({
      row_key: c.assignment_id,
      ref_id: a.id,
      holder: c.holder_name,
      holder_type: c.holder_type,
      holder_email: c.holder_email,
      holder_department: nameOf(L.departments, c.holder_department_id),
      asset_tag: a.asset_tag,
      asset_name: a.name ?? null,
      category: nameOf(L.categories, a.category_id),
      location: nameOf(L.locations, a.location_id),
      checked_out_at: c.checked_out_at,
      expected_return: c.expected_return,
      overdue,
    });
  }
  return rows;
};

function bandOf(months: number | null): (typeof AGE_BANDS)[number] {
  if (months === null) return 'unknown';
  if (months < 12) return 'under_1';
  if (months < 24) return '1_to_2';
  if (months < 36) return '2_to_3';
  if (months < 60) return '3_to_5';
  return 'over_5';
}

const assetAging: Builder = (f, user) => {
  const L = lookups();
  const t = today();
  const bands = arr(f.age_band);
  const min = typeof f.min_age_months === 'number' ? f.min_age_months : undefined;
  const max = typeof f.max_age_months === 'number' ? f.max_age_months : undefined;
  const rows: RawRow[] = [];
  for (const a of assetsFor(f, user)) {
    const age = a.purchase_date ? wholeMonths(a.purchase_date, t) : null;
    const band = bandOf(age);
    if (bands.length > 0 && !bands.includes(band)) continue;
    // like SQL: a comparison with an unknown age is not true
    if (min !== undefined && !(age !== null && age >= min)) continue;
    if (max !== undefined && !(age !== null && age <= max)) continue;
    const model = a.model_id ? L.models.get(a.model_id) : undefined;
    const eol = model?.eol_date ?? null;
    rows.push({
      row_key: a.id,
      ref_id: a.id,
      asset_tag: a.asset_tag,
      name: a.name ?? null,
      category: nameOf(L.categories, a.category_id),
      model: model?.name ?? null,
      status: nameOf(L.statuses, a.status_id),
      location: nameOf(L.locations, a.location_id),
      purchase_date: a.purchase_date ?? null,
      age_months: age,
      age_band: band,
      eol_date: eol,
      past_eol: !!eol && eol < t,
    });
  }
  return rows;
};

const warrantyExpiry: Builder = (f, user) => {
  const L = lookups();
  const t = today();
  const until = addDays(t, Number(f.within_days ?? 90));
  return assetsFor(f, user)
    .filter(
      (a) =>
        !!a.warranty_end &&
        a.warranty_end <= until &&
        (f.include_expired === true || a.warranty_end >= t),
    )
    .map((a) => ({
      row_key: a.id,
      ref_id: a.id,
      asset_tag: a.asset_tag,
      name: a.name ?? null,
      category: nameOf(L.categories, a.category_id),
      model: nameOf(L.models, a.model_id),
      vendor: nameOf(L.vendors, a.vendor_id),
      status: nameOf(L.statuses, a.status_id),
      location: nameOf(L.locations, a.location_id),
      assigned_to: a.current_assignment?.target_name ?? null,
      warranty_end: a.warranty_end!,
      days_left: daysBetween(t, a.warranty_end!),
      expired: a.warranty_end! < t,
    }));
};

const licenseExpiry: Builder = (f) => {
  const L = lookups();
  const t = today();
  const until = addDays(t, Number(f.within_days ?? 90));
  const categories = arr(f.category_id);
  const { licenses, seats } = licenseData();
  return licenses
    .filter(
      (li) =>
        (f.include_archived === true || !li.archived_at) &&
        !!li.expiration_date &&
        li.expiration_date <= until &&
        (f.include_expired === true || li.expiration_date >= t) &&
        (categories.length === 0 || (!!li.category_id && categories.includes(li.category_id))) &&
        (!str(f.manufacturer_id) || li.manufacturer_id === f.manufacturer_id) &&
        (!str(f.vendor_id) || li.vendor_id === f.vendor_id),
    )
    .map((li) => {
      const used = seats.filter((s) => s.license_id === li.id && !s.unassigned_at).length;
      return {
        row_key: li.id,
        ref_id: li.id,
        name: li.name,
        publisher: nameOf(L.manufacturers, li.manufacturer_id),
        vendor: nameOf(L.vendors, li.vendor_id),
        category: nameOf(L.categories, li.category_id),
        seats: li.seats,
        seats_used: used,
        seats_free: Math.max(li.seats - used, 0),
        expiration_date: li.expiration_date!,
        days_left: daysBetween(t, li.expiration_date!),
        expired: li.expiration_date! < t,
        purchase_cost: li.purchase_cost?.amount_minor ?? null,
        currency: li.purchase_cost?.currency ?? null,
        licensed_to: li.licensed_to ?? null,
      };
    });
};

const checkoutHistory: Builder = (f, user) => {
  const L = lookups();
  const t = today();
  const now = Date.now();
  const visible = new Set(assetsFor(f, user, 'include').map((a) => a.id));
  const from = str(f.from);
  const to = str(f.to);
  const rows: RawRow[] = [];
  for (const s of L.d.assignments) {
    if (!s.asset_id || !visible.has(s.asset_id)) continue;
    const a = L.assets.get(s.asset_id)!;
    const outDay = s.checked_out_at.slice(0, 10);
    const back = s.checked_in_at ?? null;
    const late = !!s.expected_return && (back ? back.slice(0, 10) : t) > s.expected_return;
    if (from && outDay < from) continue;
    if (to && outDay > to) continue;
    if (str(f.person_id) && s.person_id !== f.person_id) continue;
    if (str(f.asset_id) && s.asset_id !== f.asset_id) continue;
    if (f.open === true && back) continue;
    if (f.open === false && !back) continue;
    if (f.late === true && !late) continue;
    if (f.late === false && late) continue;
    if (f.loan === true && !s.loaner_pool_id) continue;
    if (f.loan === false && s.loaner_pool_id) continue;
    const holder = s.person_id
      ? (L.people.get(s.person_id)?.display_name ?? null)
      : s.location_id
        ? nameOf(L.locations, s.location_id)
        : s.target_asset_id
          ? (L.assets.get(s.target_asset_id)?.asset_tag ?? null)
          : null;
    const end = back ? Date.parse(back) : now;
    rows.push({
      row_key: s.id,
      ref_id: a.id,
      asset_tag: a.asset_tag,
      asset_name: a.name ?? null,
      category: nameOf(L.categories, a.category_id),
      holder,
      holder_type: s.person_id ? 'person' : s.location_id ? 'location' : 'asset',
      checked_out_at: s.checked_out_at,
      checked_out_by: userName(L, s.checked_out_by),
      expected_return: s.expected_return ?? null,
      checked_in_at: back,
      checked_in_by: userName(L, s.checked_in_by),
      days_out: Math.max(0, Math.floor((end - Date.parse(s.checked_out_at)) / DAY)),
      late,
      loan: !!s.loaner_pool_id,
    });
  }
  return rows;
};

const stocktakeVariance: Builder = (f, user) => {
  const L = lookups();
  const scope = user.locationScope;
  const { stocktakes, items } = stocktakeData();
  const placeOf = (id: string | null) => (id ? L.locations.get(id) : undefined);
  const misplaced = (i: MockStocktakeItem) => {
    if (i.result !== 'found' || !i.scanned_location_id) return false;
    return !(placeOf(i.expected_location_id)?.ancestor_ids ?? []).includes(i.scanned_location_id);
  };
  const isVariance = (i: MockStocktakeItem) =>
    (i.expected && (i.result === null || i.result === 'missing')) ||
    i.result === 'unexpected' ||
    i.result === 'unknown' ||
    misplaced(i) ||
    !!i.flagged_at;
  const statuses = arr(f.status);
  const results = arr(f.result);
  const from = str(f.from);
  const to = str(f.to);
  const rows: RawRow[] = [];
  for (const i of items) {
    const s = stocktakes.find((x) => x.id === i.stocktake_id);
    if (!s || !isVariance(i)) continue;
    // the stocktake and the item inside the caller's locations (an unknown code has no asset)
    if (scope !== null && !(s.location_id && inScope(scope, s.location_id))) continue;
    const asset = i.asset_id ? L.assets.get(i.asset_id) : undefined;
    if (i.asset_id && !inScope(scope, asset?.location_id)) continue;
    // the API's stocktake is open, completed or cancelled (the mock's `in_progress` is open)
    const status = s.status === 'in_progress' ? 'open' : s.status;
    const result = i.result ?? (i.expected ? 'pending' : null);
    if (str(f.stocktake_id) && s.id !== f.stocktake_id) continue;
    if (statuses.length > 0 && !statuses.includes(status)) continue;
    if (results.length > 0 && !(result && results.includes(result))) continue;
    if (f.misplaced === true && !misplaced(i)) continue;
    if (f.misplaced === false && misplaced(i)) continue;
    if (from && s.started_at.slice(0, 10) < from) continue;
    if (to && s.started_at.slice(0, 10) > to) continue;
    rows.push({
      row_key: i.id,
      ref_id: s.id,
      stocktake: s.name,
      stocktake_status: status,
      started_at: s.started_at,
      asset_tag: asset?.asset_tag ?? i.code,
      asset_name: asset?.name ?? null,
      expected: i.expected,
      result,
      expected_location: nameOf(L.locations, i.expected_location_id),
      counted_location: nameOf(L.locations, i.scanned_location_id),
      misplaced: misplaced(i),
      flagged: !!i.flagged_at,
      counted_at: i.counted_at,
      counted_by: userName(L, i.counted_by),
      resolution: i.resolution,
    });
  }
  return rows;
};

/** The asset field a cost summary groups by, and the names of the groups. */
function groupOf(
  group: (typeof GROUPS)[number],
  L: Lookups,
): { id: (a: MockAsset) => string | null; name: (id: string) => string | null } {
  switch (group) {
    case 'category':
      return { id: (a) => a.category_id, name: (id) => nameOf(L.categories, id) };
    case 'location':
      return { id: (a) => a.location_id ?? null, name: (id) => nameOf(L.locations, id) };
    case 'department':
      return { id: (a) => a.department_id ?? null, name: (id) => nameOf(L.departments, id) };
    case 'model':
      return { id: (a) => a.model_id ?? null, name: (id) => nameOf(L.models, id) };
    case 'vendor':
      return { id: (a) => a.vendor_id ?? null, name: (id) => nameOf(L.vendors, id) };
    case 'status':
      return { id: (a) => a.status_id, name: (id) => nameOf(L.statuses, id) };
  }
}

/** Sum that stays empty when nothing was added (SQL `sum` of no values is null). */
const addTo = (total: number | null, v: number | null | undefined): number | null =>
  v === null || v === undefined ? total : (total ?? 0) + v;

/**
 * One row per group AND currency: purchase and repair costs are summed only within one currency; assets without a
 * cost are a row with no currency.
 */
const costSummary: Builder = (f, user) => {
  const L = lookups();
  const group = groupOf((str(f.group_by) ?? 'category') as (typeof GROUPS)[number], L);
  const base = assetsFor(f, user);
  const gidOf = new Map(base.map((a) => [a.id, group.id(a)]));
  type Acc = {
    gid: string | null;
    currency: string | null;
    assets: number;
    with_cost: number;
    purchase_total: number | null;
    repairs: number;
    repairs_total: number | null;
  };
  const acc = new Map<string, Acc>();
  const slot = (gid: string | null, currency: string | null) => {
    const key = `${gid ?? 'none'}/${currency ?? '-'}`;
    let a = acc.get(key);
    if (!a) {
      a = {
        gid,
        currency,
        assets: 0,
        with_cost: 0,
        purchase_total: null,
        repairs: 0,
        repairs_total: null,
      };
      acc.set(key, a);
    }
    return a;
  };
  for (const a of base) {
    const s = slot(gidOf.get(a.id) ?? null, a.purchase_cost?.currency ?? null);
    s.assets += 1;
    if (a.purchase_cost) {
      s.with_cost += 1;
      s.purchase_total = addTo(s.purchase_total, a.purchase_cost.amount_minor);
    }
  }
  for (const r of w2().repairs) {
    if (!r.cost || r.archived_at || !gidOf.has(r.asset_id)) continue;
    const s = slot(gidOf.get(r.asset_id) ?? null, r.cost.currency);
    s.repairs += 1;
    s.repairs_total = addTo(s.repairs_total, r.cost.amount_minor);
  }
  return [...acc.entries()].map(([key, t]) => ({
    row_key: key,
    ref_id: t.gid,
    group_name: t.gid ? group.name(t.gid) : null,
    currency: t.currency,
    assets: t.assets,
    with_cost: t.with_cost,
    purchase_total: t.purchase_total,
    average_cost:
      t.purchase_total !== null && t.with_cost > 0
        ? Math.round(t.purchase_total / t.with_cost)
        : null,
    repairs: t.repairs,
    repairs_total: t.repairs_total,
    total_cost: t.currency === null ? null : (t.purchase_total ?? 0) + (t.repairs_total ?? 0),
  }));
};

const loanersOverdue: Builder = (f, user) => {
  const L = lookups();
  const t = today();
  const pools = new Map(w3().pools.map((p) => [p.id, p.name]));
  const rows: RawRow[] = [];
  for (const a of assetsFor(f, user, 'include')) {
    const c = custodyOf(a, L);
    if (!c) continue;
    const overdue = !!c.expected_return && c.expected_return < t;
    if (!c.loaner_pool_id && !overdue) continue;
    if (f.kind === 'loan' && !c.loaner_pool_id) continue;
    if (f.kind === 'checkout' && c.loaner_pool_id) continue;
    if (str(f.loaner_pool_id) && c.loaner_pool_id !== f.loaner_pool_id) continue;
    if (f.overdue === true && !overdue) continue;
    if (f.overdue === false && overdue) continue;
    rows.push({
      row_key: c.assignment_id,
      ref_id: a.id,
      asset_tag: a.asset_tag,
      asset_name: a.name ?? null,
      kind: c.loaner_pool_id ? 'loan' : 'checkout',
      pool: c.loaner_pool_id ? (pools.get(c.loaner_pool_id) ?? null) : null,
      holder: c.holder_name,
      holder_type: c.holder_type,
      checked_out_at: c.checked_out_at,
      expected_return: c.expected_return,
      overdue,
      days_overdue: overdue ? daysBetween(c.expected_return!, t) : null,
    });
  }
  return rows;
};

const depreciation: Builder = (f, user) => {
  const L = lookups();
  const models = L.d.models;
  const rows: RawRow[] = [];
  for (const a of assetsFor(f, user)) {
    const dep = depreciationOf(a, models);
    if (dep.months === null || !dep.purchase_cost || !dep.purchase_date || !dep.current_value) {
      continue;
    }
    if (f.fully_depreciated === true && !dep.fully_depreciated) continue;
    if (f.fully_depreciated === false && dep.fully_depreciated) continue;
    if (str(f.months_source) && dep.months_source !== f.months_source) continue;
    rows.push({
      row_key: a.id,
      ref_id: a.id,
      asset_tag: a.asset_tag,
      name: a.name ?? null,
      category: nameOf(L.categories, a.category_id),
      model: nameOf(L.models, a.model_id),
      purchase_date: dep.purchase_date,
      purchase_cost: dep.purchase_cost.amount_minor,
      currency: dep.purchase_cost.currency,
      months: dep.months,
      months_source: dep.months_source,
      residual_value: dep.residual_value?.amount_minor ?? null,
      elapsed_months: dep.elapsed_months,
      depreciated: dep.depreciated?.amount_minor ?? null,
      current_value: dep.current_value.amount_minor,
      fully_depreciated_on: dep.fully_depreciated_on,
      fully_depreciated: dep.fully_depreciated,
      depreciated_this_year: dep.depreciated_this_financial_year?.amount_minor ?? null,
    });
  }
  return rows;
};

const BUILDERS: Record<ReportKey, Builder> = {
  inventory,
  assets_by_location: assetsByLocation,
  assets_by_assignee: assetsByAssignee,
  asset_aging: assetAging,
  warranty_expiry: warrantyExpiry,
  license_expiry: licenseExpiry,
  checkout_history: checkoutHistory,
  stocktake_variance: stocktakeVariance,
  cost_summary: costSummary,
  loaners_overdue: loanersOverdue,
  depreciation,
};

/** Every row of a report for these (parsed) filters, inside the caller's scope, unsorted. */
export function reportRows(
  def: MockReportDefinition,
  filters: ParsedFilters,
  user: ScopedUser,
): RawRow[] {
  return BUILDERS[def.key](filters, user);
}

// ------------------------------------------------------------------------------------------------ sorting

export interface SortTerm {
  col: MockReportColumn;
  direction: 'asc' | 'desc';
}

/** `?sort=` of a report: sortable columns only, `-` = descending; the default sort otherwise. */
export function sortTerms(
  def: MockReportDefinition,
  raw: string | undefined,
): { ok: true; terms: SortTerm[] } | { ok: false; key: string; allowed: string[] } {
  const source = raw && raw.trim() ? raw : def.defaultSort;
  const terms: SortTerm[] = [];
  for (const part of source.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const direction = trimmed.startsWith('-') ? 'desc' : 'asc';
    const key = trimmed.replace(/^[-+]/, '');
    const col = def.columns.find((c) => c.key === key && c.sortable);
    if (!col) {
      return { ok: false, key, allowed: def.columns.filter((c) => c.sortable).map((c) => c.key) };
    }
    if (terms.some((t) => t.col.key === key)) continue;
    terms.push({ col, direction });
  }
  return { ok: true, terms };
}

const empty = (v: unknown) => v === null || v === undefined;

function compareValue(col: MockReportColumn, a: unknown, b: unknown): number {
  switch (col.type) {
    case 'text': {
      const x = empty(a) ? '' : String(a).toLowerCase();
      const y = empty(b) ? '' : String(b).toLowerCase();
      return x === y ? 0 : x.localeCompare(y, 'en');
    }
    case 'integer':
    case 'number':
    case 'money':
      return Number(a ?? 0) - Number(b ?? 0);
    case 'date': {
      const x = empty(a) ? '0001-01-01' : String(a);
      const y = empty(b) ? '0001-01-01' : String(b);
      return x < y ? -1 : x > y ? 1 : 0;
    }
    case 'datetime':
      return (
        (empty(a) ? -Infinity : Date.parse(String(a))) -
          (empty(b) ? -Infinity : Date.parse(String(b))) || 0
      );
    case 'boolean':
      return Number(Boolean(a)) - Number(Boolean(b));
  }
}

/** Sorts the rows: empty values of a nullable column last in both directions, then the row key. */
export function sortRows(rows: RawRow[], terms: SortTerm[]): RawRow[] {
  const tie = terms[0]?.direction ?? 'asc';
  return [...rows].sort((a, b) => {
    for (const { col, direction } of terms) {
      const av = a[col.key];
      const bv = b[col.key];
      if (col.nullable && empty(av) !== empty(bv)) return empty(av) ? 1 : -1;
      const cmp = compareValue(col, av, bv);
      if (cmp !== 0) return direction === 'desc' ? -cmp : cmp;
    }
    const cmp = a.row_key < b.row_key ? -1 : a.row_key > b.row_key ? 1 : 0;
    return tie === 'desc' ? -cmp : cmp;
  });
}

// ------------------------------------------------------------------------------------------------ values

/** One column's value of a raw row, as the API shows it (`cellValue` of the engine). */
export function cellValue(col: MockReportColumn, row: RawRow): ReportValue {
  const v = row[col.key];
  if (v === null || v === undefined) return null;
  switch (col.type) {
    case 'text':
      return String(v);
    case 'integer':
    case 'number':
      return Number(v);
    case 'money':
      return typeof row.currency === 'string'
        ? { amount_minor: Number(v), currency: row.currency }
        : null;
    case 'date':
      return String(v).slice(0, 10);
    case 'datetime':
      return new Date(String(v)).toISOString();
    case 'boolean':
      return Boolean(v);
  }
}

/** Schema `ReportRow`. */
export function rowDto(def: MockReportDefinition, row: RawRow): S['ReportRow'] {
  const values: Record<string, ReportValue> = {};
  for (const col of def.columns) values[col.key] = cellValue(col, row);
  return { id: row.row_key, ref_id: row.ref_id, values };
}

/** Per-currency totals of the rows (rows without a currency are left out); null when the report has none. */
export function reportTotals(
  def: MockReportDefinition,
  rows: RawRow[],
): S['ReportCurrencyTotal'][] | null {
  if (!def.totalColumns) return null;
  const byCurrency = new Map<string, Record<string, number | null>>();
  for (const row of rows) {
    if (typeof row.currency !== 'string') continue;
    let sums = byCurrency.get(row.currency);
    if (!sums) {
      sums = Object.fromEntries(def.totalColumns.map((k) => [k, k === 'assets' ? 0 : null]));
      byCurrency.set(row.currency, sums);
    }
    for (const key of def.totalColumns) {
      if (key === 'assets') {
        // the depreciation report counts its rows; the cost summary sums its `assets` column
        sums.assets = (sums.assets ?? 0) + (def.key === 'depreciation' ? 1 : Number(row.assets));
      } else {
        sums[key] = addTo(sums[key] ?? null, row[key] as number | null);
      }
    }
  }
  return [...byCurrency.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([currency, sums]) => ({
      currency,
      values: Object.fromEntries(
        def.totalColumns!.map((key) => {
          const amount = sums[key] ?? null;
          return [
            key,
            key === 'assets' || amount === null ? amount : { amount_minor: amount, currency },
          ];
        }),
      ),
    }));
}

// ------------------------------------------------------------------------------------------------ export cells

/** Minor units as a plain decimal in the currency's own number of decimals (`decimalOf` of the API). */
export function decimalOf(amountMinor: number, currency: string): string {
  let digits = 2;
  try {
    digits =
      new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions()
        .maximumFractionDigits ?? 2;
  } catch {
    // unknown code: two decimals
  }
  if (digits === 0) return String(amountMinor);
  const negative = amountMinor < 0;
  const s = String(Math.abs(amountMinor)).padStart(digits + 1, '0');
  return `${negative ? '-' : ''}${s.slice(0, -digits)}.${s.slice(-digits)}`;
}

/** A typed export cell: a date is `{ date, dateOnly }` (a real date in XLSX, ISO text in CSV). */
export type ExportCell = string | number | null | { date: string; dateOnly: boolean };

/** The columns of a report export, in the order asked for; the currency follows the first money column. */
export function exportColumns(
  def: MockReportDefinition,
  keys: readonly string[],
): MockReportColumn[] {
  const picked =
    keys.length > 0
      ? keys
          .map((k) => def.columns.find((c) => c.key === k))
          .filter((c): c is MockReportColumn => c !== undefined)
      : [...def.columns];
  const currency = def.columns.find((c) => c.key === 'currency');
  if (currency && !picked.includes(currency) && picked.some((c) => c.type === 'money')) {
    const at = picked.findIndex((c) => c.type === 'money');
    picked.splice(at + 1, 0, currency);
  }
  return picked;
}

/** One cell of a report row (`exportCell` of the API's export runner). */
export function exportCell(col: MockReportColumn, row: RawRow, xlsx: boolean): ExportCell {
  const v = row[col.key];
  if (v === null || v === undefined) return null;
  switch (col.type) {
    case 'money': {
      if (typeof row.currency !== 'string') return null;
      const decimal = decimalOf(Number(v), row.currency);
      return xlsx ? Number(decimal) : decimal;
    }
    case 'date': {
      const day = String(v).slice(0, 10);
      return xlsx ? { date: `${day}T00:00:00.000Z`, dateOnly: true } : day;
    }
    case 'datetime': {
      const iso = new Date(String(v)).toISOString();
      return xlsx ? { date: iso, dateOnly: false } : iso;
    }
    case 'integer':
    case 'number':
      return Number(v);
    case 'boolean':
      return v ? 'yes' : 'no';
    case 'text':
      // a code column writes its words (`Check-out`, not `checkout`)
      return col.labels?.[String(v)] ?? String(v);
  }
}
