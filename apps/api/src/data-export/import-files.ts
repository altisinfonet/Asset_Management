import { decimalOf } from '../exports/index.js';
import { Prisma, type Tx } from '../tenancy/index.js';

/**
 * The re-importable CSVs of a data export (`import/*.csv`, M4-SHA-02, ED-63): the core entities in the column
 * layout of the M2 importers, one column per importer field with the field's own key as the header, so the import
 * wizard maps every column by itself. References are written the way the importer resolves them: names for the
 * catalogue (category, manufacturer, model, status, vendor, department), full paths for locations ("HQ > Building
 * 2 > Room 14"), and the holder of a checked-out asset by email, employee number or name. Only records that are
 * not archived are included (the importer creates live records). Import in this order: locations, departments,
 * people, assets.
 *
 * Every query runs in the export's tenant transaction (RLS) and pages by key; rows are handed to `emit` one at a
 * time, never collected.
 */

export type ImportFileName = 'locations' | 'departments' | 'people' | 'assets';
type Value = string | number | null;
type Emit = (values: Value[]) => Promise<void>;

const PAGE = 500;

/** Full path of the location whose id is `column`, root first, parts joined with " > ". */
const pathOf = (column: Prisma.Sql): Prisma.Sql => Prisma.sql`(
  select string_agg(p.name, ' > ' order by p.depth)
    from app.location l
    join app.location p on p.id = any(l.ancestor_ids) or p.id = l.id
   where l.id = ${column})`;

/** Pages a query by `id` and emits every row. */
async function byId<R extends { id: string }>(
  query: (after: Prisma.Sql) => Promise<R[]>,
  emit: (row: R) => Promise<void>,
): Promise<number> {
  let last: string | null = null;
  let n = 0;
  for (;;) {
    const rows = await query(last ? Prisma.sql`and x.id > ${last}::uuid` : Prisma.empty);
    for (const r of rows) {
      await emit(r);
      n += 1;
    }
    if (rows.length < PAGE) return n;
    last = rows[rows.length - 1]!.id;
  }
}

// ----------------------------------------------------------------------------------- locations

export const LOCATION_HEADER = [
  'name',
  'parent_path',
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
];

/** Parents before children (by depth), so every parent path exists when its children are imported. */
export async function writeLocations(tx: Tx, emit: Emit): Promise<number> {
  let last: { depth: number; id: string } | null = null;
  let n = 0;
  for (;;) {
    const after: Prisma.Sql = last
      ? Prisma.sql`and (x.depth, x.id) > (${last.depth}::int, ${last.id}::uuid)`
      : Prisma.empty;
    const rows: Array<{
      id: string;
      depth: number;
      name: string;
      parent_path: string | null;
      kind: string;
      code: string | null;
      address: Record<string, string | null> | null;
      latitude: string | null;
      longitude: string | null;
      notes: string | null;
    }> = await tx.$queryRaw`
      select x.id, x.depth, x.name, ${pathOf(Prisma.sql`x.parent_id`)} as parent_path, x.kind, x.code, x.address,
             x.latitude::text as latitude, x.longitude::text as longitude, x.notes
        from app.location x
       where x.archived_at is null ${after}
       order by x.depth, x.id
       limit ${PAGE}`;
    for (const r of rows) {
      const a = r.address ?? {};
      await emit([
        r.name,
        r.parent_path,
        r.kind,
        r.code,
        a.line1 ?? null,
        a.line2 ?? null,
        a.city ?? null,
        a.region ?? null,
        a.postal_code ?? null,
        a.country ?? null,
        r.latitude,
        r.longitude,
        r.notes,
      ]);
      n += 1;
    }
    if (rows.length < PAGE) return n;
    const tail = rows[rows.length - 1]!;
    last = { depth: tail.depth, id: tail.id };
  }
}

// ----------------------------------------------------------------------------------- departments

/** The manager is not included: people are imported after departments (it stays in `data/departments.csv`). */
export const DEPARTMENT_HEADER = ['name', 'code', 'description'];

export function writeDepartments(tx: Tx, emit: Emit): Promise<number> {
  return byId(
    (after) => tx.$queryRaw<
      Array<{ id: string; name: string; code: string | null; description: string | null }>
    >`
      select x.id, x.name, x.code, x.description
        from app.department x
       where x.archived_at is null ${after}
       order by x.id
       limit ${PAGE}`,
    (r) => emit([r.name, r.code, r.description]),
  );
}

// ----------------------------------------------------------------------------------- people

export const PERSON_HEADER = [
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
];

export function writePeople(tx: Tx, emit: Emit): Promise<number> {
  return byId(
    (after) => tx.$queryRaw<
      Array<{
        id: string;
        display_name: string;
        first_name: string | null;
        last_name: string | null;
        email: string | null;
        phone: string | null;
        employee_ref: string | null;
        department: string | null;
        job_title: string | null;
        kind: string;
        status: string;
        location: string | null;
        notes: string | null;
      }>
    >`
      select x.id, x.display_name, x.first_name, x.last_name, x.email, x.phone, x.employee_ref,
             coalesce(d.name, x.department) as department, x.job_title, x.kind, x.status,
             ${pathOf(Prisma.sql`x.location_id`)} as location, x.notes
        from app.person x
        left join app.department d on d.id = x.department_id
       where x.archived_at is null ${after}
       order by x.id
       limit ${PAGE}`,
    (r) =>
      emit([
        r.display_name,
        r.first_name,
        r.last_name,
        r.email,
        r.phone,
        r.employee_ref,
        r.department,
        r.job_title,
        r.kind,
        r.status,
        r.location,
        r.notes,
      ]),
  );
}

// ----------------------------------------------------------------------------------- assets

export const ASSET_HEADER = [
  'asset_tag',
  'name',
  'serial',
  'category',
  'manufacturer',
  'model',
  'status',
  'location',
  'department',
  'vendor',
  'assigned_to',
  'purchase_date',
  'purchase_cost',
  'currency',
  'order_number',
  'warranty_end',
  'notes',
];

/** The keys of the live custom fields: one `cf:<key>` column each after {@link ASSET_HEADER}. */
export async function customFieldKeys(tx: Tx): Promise<string[]> {
  const rows = await tx.$queryRaw<Array<{ key: string }>>`
    select distinct key from app.custom_field_def where archived_at is null order by key`;
  return rows.map((r) => r.key);
}

/** Display value of a custom field the importer reads back: lists joined with `|`. */
function customValue(value: unknown): Value {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string' || typeof value === 'number') return value;
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (Array.isArray(value)) return value.map((v) => String(v)).join('|');
  return JSON.stringify(value);
}

export function writeAssets(tx: Tx, keys: readonly string[], emit: Emit): Promise<number> {
  return byId(
    (after) => tx.$queryRaw<
      Array<{
        id: string;
        asset_tag: string;
        name: string | null;
        serial: string | null;
        category: string | null;
        manufacturer: string | null;
        model: string | null;
        status: string | null;
        location: string | null;
        department: string | null;
        vendor: string | null;
        holder: string | null;
        purchase_date: string | null;
        purchase_cost_minor: string | null;
        currency: string | null;
        order_number: string | null;
        warranty_end: string | null;
        notes: string | null;
        custom_data: Record<string, unknown> | null;
      }>
    >`
      select x.id, x.asset_tag, x.name, x.serial, c.name as category, mf.name as manufacturer, m.name as model,
             s.name as status, ${pathOf(Prisma.sql`x.location_id`)} as location, d.name as department,
             v.name as vendor,
             (select coalesce(p.email, p.employee_ref, p.display_name)
                from app.assignment g join app.person p on p.id = g.person_id
               where g.asset_id = x.id and g.checked_in_at is null
               order by g.checked_out_at desc limit 1) as holder,
             x.purchase_date::text as purchase_date, x.purchase_cost_minor::text as purchase_cost_minor,
             x.currency, x.order_number, x.warranty_end::text as warranty_end, x.notes, x.custom_data
        from app.asset x
        join app.category c on c.id = x.category_id
        left join app.asset_model m on m.id = x.model_id
        left join app.manufacturer mf on mf.id = m.manufacturer_id
        left join app.status_label s on s.id = x.status_id
        left join app.department d on d.id = x.department_id
        left join app.vendor v on v.id = x.vendor_id
       where x.archived_at is null ${after}
       order by x.id
       limit ${PAGE}`,
    (r) => {
      const custom = r.custom_data ?? {};
      const cost =
        r.purchase_cost_minor === null
          ? null
          : decimalOf(Number(r.purchase_cost_minor), r.currency ?? 'USD');
      return emit([
        r.asset_tag,
        r.name,
        r.serial,
        r.category,
        r.manufacturer,
        r.model,
        r.status,
        r.location,
        r.department,
        r.vendor,
        r.holder,
        r.purchase_date,
        cost,
        r.currency,
        r.order_number,
        r.warranty_end,
        r.notes,
        ...keys.map((k) => customValue(custom[k])),
      ]);
    },
  );
}
