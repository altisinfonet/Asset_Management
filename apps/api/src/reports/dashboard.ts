import { type AssetListQuery, assetConditions } from '../registry/index.js';
import { Prisma, type Tx, isLocationScoped, locationScopeSql } from '../tenancy/index.js';

/**
 * The fixed dashboard widgets (M5-RPT-03, ED-72). Each widget is its own request (the web loads them one by one,
 * lazily), reads only what the caller may read (the location scope of the request is in every asset condition, the
 * same as the asset list's) and is a handful of grouped statements: no per-row correlated subquery inside an
 * aggregate (AUDIT B.49). Archived assets are left out, as the list does by default.
 */

const TODAY = Prisma.sql`(now() at time zone 'UTC')::date`;
/** How many entries a list widget shows; the rest is a count ("and 12 more"). */
export const WIDGET_ITEMS = 8;

const live = (): Prisma.Sql => {
  const c = assetConditions(
    { limit: 1, include_total: false, archived: 'exclude' } as AssetListQuery,
    [],
  );
  return c.length > 0 ? Prisma.join(c, ' and ') : Prisma.sql`true`;
};
const n = (v: unknown): number => Number(v ?? 0);
const day = (d: Date | string | null): string | null =>
  d === null ? null : d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10);

// ------------------------------------------------------------------------------------------------ counts

export interface DashboardCounts {
  as_of: string;
  total: number;
  by_status: Array<{
    status_id: string;
    name: string;
    color: string | null;
    state_type: string;
    count: number;
  }>;
  by_category: Array<{ category_id: string; name: string; count: number }>;
  by_location: Array<{ location_id: string | null; name: string | null; count: number }>;
  /** Assets in the categories and places past the first {@link WIDGET_ITEMS}. */
  other: { categories: number; locations: number };
}

export async function dashboardCounts(trx: Tx): Promise<DashboardCounts> {
  const where = live();
  const [clock] = await trx.$queryRaw<Array<{ now: Date }>>`select now() as now`;
  const statuses = await trx.$queryRaw<
    Array<{ id: string; name: string; color: string | null; state_type: string; n: bigint }>
  >`
    select st.id, st.name, st.color, st.state_type, t.n
      from (select a.status_id, count(*) as n from app.asset a where ${where} group by a.status_id) t
      join app.status_label st on st.id = t.status_id
     order by st.position, st.name`;
  const categories = await trx.$queryRaw<Array<{ id: string; name: string; n: bigint }>>`
    select c.id, c.name, t.n
      from (select a.category_id, count(*) as n from app.asset a where ${where} group by a.category_id) t
      join app.category c on c.id = t.category_id
     order by t.n desc, c.name`;
  const places = await trx.$queryRaw<Array<{ id: string | null; name: string | null; n: bigint }>>`
    select t.location_id as id, l.name, t.n
      from (select a.location_id, count(*) as n from app.asset a where ${where} group by a.location_id) t
      left join app.location l on l.id = t.location_id
     order by t.n desc, l.name nulls last`;
  const sum = (rows: Array<{ n: bigint }>) => rows.reduce((s, r) => s + n(r.n), 0);
  return {
    as_of: clock!.now.toISOString(),
    total: sum(statuses),
    by_status: statuses.map((s) => ({
      status_id: s.id,
      name: s.name,
      color: s.color,
      state_type: s.state_type,
      count: n(s.n),
    })),
    by_category: categories
      .slice(0, WIDGET_ITEMS)
      .map((c) => ({ category_id: c.id, name: c.name, count: n(c.n) })),
    by_location: places
      .slice(0, WIDGET_ITEMS)
      .map((p) => ({ location_id: p.id, name: p.name, count: n(p.n) })),
    other: {
      categories: sum(categories.slice(WIDGET_ITEMS)),
      locations: sum(places.slice(WIDGET_ITEMS)),
    },
  };
}

// ------------------------------------------------------------------------------------------------ expiring

export interface DashboardExpiring {
  days: number;
  warranties: {
    count: number;
    items: Array<{
      asset_id: string;
      asset_tag: string;
      name: string | null;
      warranty_end: string;
      days_left: number;
    }>;
  };
  /** Null when the caller may not read licences. */
  licenses: {
    count: number;
    items: Array<{
      license_id: string;
      name: string;
      expiration_date: string;
      days_left: number;
      seats: number;
    }>;
  } | null;
}

export async function dashboardExpiring(
  trx: Tx,
  days: number,
  withLicenses: boolean,
): Promise<DashboardExpiring> {
  const window = Prisma.sql`between ${TODAY} and ${TODAY} + ${days}::integer`;
  const warranties = await trx.$queryRaw<
    Array<{
      id: string;
      asset_tag: string;
      name: string | null;
      warranty_end: Date;
      left: number;
      total: bigint;
    }>
  >`
    select a.id, a.asset_tag, a.name, a.warranty_end, (a.warranty_end - ${TODAY}) as left,
           count(*) over () as total
      from app.asset a
     where ${live()} and a.warranty_end ${window}
     order by a.warranty_end, a.asset_tag_key
     limit ${WIDGET_ITEMS}`;
  let licenses: DashboardExpiring['licenses'] = null;
  if (withLicenses) {
    const rows = await trx.$queryRaw<
      Array<{
        id: string;
        name: string;
        expiration_date: Date;
        left: number;
        seats: number;
        total: bigint;
      }>
    >`
      select li.id, li.name, li.expiration_date, (li.expiration_date - ${TODAY}) as left, li.seats,
             count(*) over () as total
        from app.license li
       where li.archived_at is null and li.expiration_date ${window}
       order by li.expiration_date, li.name
       limit ${WIDGET_ITEMS}`;
    licenses = {
      count: n(rows[0]?.total),
      items: rows.map((r) => ({
        license_id: r.id,
        name: r.name,
        expiration_date: day(r.expiration_date)!,
        days_left: n(r.left),
        seats: r.seats,
      })),
    };
  }
  return {
    days,
    warranties: {
      count: n(warranties[0]?.total),
      items: warranties.map((w) => ({
        asset_id: w.id,
        asset_tag: w.asset_tag,
        name: w.name,
        warranty_end: day(w.warranty_end)!,
        days_left: n(w.left),
      })),
    },
    licenses,
  };
}

// ------------------------------------------------------------------------------------------------ overdue

export interface DashboardOverdue {
  count: number;
  items: Array<{
    asset_id: string;
    asset_tag: string;
    name: string | null;
    holder_name: string | null;
    holder_type: string;
    expected_return: string;
    days_overdue: number;
    loan: boolean;
  }>;
}

export async function dashboardOverdue(trx: Tx): Promise<DashboardOverdue> {
  const rows = await trx.$queryRaw<
    Array<{
      id: string;
      asset_tag: string;
      name: string | null;
      holder_name: string | null;
      holder_type: string;
      expected_return: Date;
      late: number;
      loan: boolean;
      total: bigint;
    }>
  >`
    select a.id, a.asset_tag, a.name, oc.holder_name, oc.holder_type, oc.expected_return,
           (${TODAY} - oc.expected_return) as late, (oc.loaner_pool_id is not null) as loan,
           count(*) over () as total
      from app.v_open_custody oc
      join app.asset a on a.tenant_id = oc.tenant_id and a.id = oc.asset_id
     where oc.expected_return < ${TODAY} and ${live()}
     order by oc.expected_return, a.asset_tag_key
     limit ${WIDGET_ITEMS}`;
  return {
    count: n(rows[0]?.total),
    items: rows.map((r) => ({
      asset_id: r.id,
      asset_tag: r.asset_tag,
      name: r.name,
      holder_name: r.holder_name,
      holder_type: r.holder_type,
      expected_return: day(r.expected_return)!,
      days_overdue: n(r.late),
      loan: r.loan,
    })),
  };
}

// ------------------------------------------------------------------------------------------------ activity

/** How far back recent activity looks (the history is partitioned by month: older partitions are not read). */
export const ACTIVITY_DAYS = 30;
export const ACTIVITY_ITEMS = 10;

export interface DashboardActivity {
  items: Array<{
    id: string;
    at: string;
    event_type: string;
    summary: string | null;
    asset_id: string;
    asset_tag: string;
    asset_name: string | null;
    actor_name: string | null;
  }>;
}

export async function dashboardActivity(trx: Tx): Promise<DashboardActivity> {
  const scope = isLocationScoped() ? locationScopeSql(Prisma.sql`a.location_id`) : Prisma.sql`true`;
  const rows = await trx.$queryRaw<
    Array<{
      id: string;
      at: Date;
      event_type: string;
      summary: string | null;
      asset_id: string;
      asset_tag: string;
      asset_name: string | null;
      actor_name: string | null;
    }>
  >`
    select h.id, h.at, h.event_type, h.summary, h.asset_id, a.asset_tag, a.name as asset_name,
           u.display_name as actor_name
      from app.asset_history h
      join app.asset a on a.tenant_id = h.tenant_id and a.id = h.asset_id
      left join app.user_account u on u.tenant_id = h.tenant_id and u.id = h.actor_id
     where h.at >= now() - make_interval(days => ${ACTIVITY_DAYS}) and ${scope}
     order by h.at desc, h.id desc
     limit ${ACTIVITY_ITEMS}`;
  return {
    items: rows.map((r) => ({
      id: r.id,
      at: r.at.toISOString(),
      event_type: r.event_type,
      summary: r.summary,
      asset_id: r.asset_id,
      asset_tag: r.asset_tag,
      asset_name: r.asset_name,
      actor_name: r.actor_name,
    })),
  };
}

// ------------------------------------------------------------------------------------------------ low stock

export type LowStockKind = 'consumable' | 'accessory' | 'model';

export interface DashboardLowStock {
  count: number;
  items: Array<{ kind: LowStockKind; id: string; name: string; quantity: number; minimum: number }>;
}

type LowRow = { kind: LowStockKind; id: string; name: string; quantity: number; minimum: number };

/** Consumables (on hand) and accessories (available) at or below their minimum, inside the scope. */
export async function lowStockItems(trx: Tx, kind: 'consumable' | 'accessory'): Promise<LowRow[]> {
  if (kind === 'consumable') {
    return trx.$queryRaw<LowRow[]>`
      select 'consumable' as kind, c.id, c.name, c.qty_on_hand as quantity, c.min_qty as minimum
        from app.consumable c
       where c.archived_at is null and c.min_qty > 0 and c.qty_on_hand <= c.min_qty
         and ${locationScopeSql(Prisma.sql`c.location_id`)}`;
  }
  return trx.$queryRaw<LowRow[]>`
    select 'accessory' as kind, x.id, x.name, v.qty_available as quantity, v.min_qty as minimum
      from app.v_accessory_availability v
      join app.accessory x on x.tenant_id = v.tenant_id and x.id = v.accessory_id
     where v.min_qty > 0 and v.qty_available <= v.min_qty
       and ${locationScopeSql(Prisma.sql`x.location_id`)}`;
}

/**
 * Models at or below their minimum in stock (M2-REG-04, ED-42: assets of the model, not archived, in a `deployable`
 * status). The minimum is organisation-wide, so a site-limited reader does not get this list.
 */
export async function lowStockModels(trx: Tx): Promise<LowRow[]> {
  if (isLocationScoped()) return [];
  return trx.$queryRaw<LowRow[]>`
    select 'model' as kind, m.id, m.name, coalesce(t.n, 0)::integer as quantity, m.min_in_stock as minimum
      from app.asset_model m
      left join (select a.model_id, count(*) as n
                   from app.asset a
                   join app.status_label st on st.tenant_id = a.tenant_id and st.id = a.status_id
                  where a.archived_at is null and a.model_id is not null and st.state_type = 'deployable'
                  group by a.model_id) t on t.model_id = m.id
     where m.archived_at is null and m.min_in_stock is not null and coalesce(t.n, 0) <= m.min_in_stock`;
}

export function lowStockDto(rows: LowRow[]): DashboardLowStock {
  const sorted = [...rows].sort(
    (a, b) => a.quantity - a.minimum - (b.quantity - b.minimum) || a.name.localeCompare(b.name),
  );
  return {
    count: rows.length,
    items: sorted.slice(0, WIDGET_ITEMS).map((r) => ({
      kind: r.kind,
      id: r.id,
      name: r.name,
      quantity: n(r.quantity),
      minimum: n(r.minimum),
    })),
  };
}
