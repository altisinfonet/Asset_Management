import { z } from 'zod';
import {
  type AssetListQuery,
  STATE_TYPES,
  assetConditions,
  assetListSchema,
} from '../registry/index.js';
import { RESOLUTIONS, STOCKTAKE_SQL } from '../stocktakes/index.js';
import { Prisma, TENANT_TODAY, dayStartSql, tenantDayOf } from '../tenancy/index.js';
import type { ReportColumn, ReportDefinition, ReportFilter } from './engine.js';

/**
 * The standard reports (M5-RPT-01, ED-72): ten from the backlog and the depreciation report (M5-RPT-04). Each is ONE
 * statement over the tenant's tables and the `security_invoker` report views (`v_open_custody`,
 * `v_asset_depreciation`): no per-row correlated subquery inside an aggregate (AUDIT B.49), so the planner can use
 * hash joins and the indexes of the asset list. Assets are filtered with the asset list's own conditions
 * (`assetConditions`: the location scope of the request is one of them, ED-26).
 */

/** Today in UTC, the same "today" as the asset list's `overdue` (the transaction's start). */
/** The organisation's day (its time zone, ED-84). */
const TODAY = TENANT_TODAY;

const bool = z
  .enum(['true', 'false'])
  .transform((v) => v === 'true')
  .optional();
const isoDate = z.iso
  .date()
  .refine((v) => new Date(`${v}T00:00:00Z`).getUTCFullYear() >= 1, 'year must be 1 or later');
const intIn = (min: number, max: number) => z.coerce.number().int().min(min).max(max);
const csvEnum = <T extends readonly [string, ...string[]]>(values: T) =>
  z
    .string()
    .max(500)
    .transform((v) =>
      v
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    )
    .pipe(z.array(z.enum(values)).max(20));

// ------------------------------------------------------------------------------------------------ asset filters

const L = assetListSchema.shape;
const assetShape = {
  location_id: L.location_id,
  category_id: L.category_id,
  model_id: L.model_id,
  status_id: L.status_id,
  state_type: L.state_type,
  department_id: L.department_id,
  include_archived: bool,
};
type AssetFilterValues = {
  location_id?: string | undefined;
  category_id?: string[] | undefined;
  model_id?: string[] | undefined;
  status_id?: string[] | undefined;
  state_type?: AssetListQuery['state_type'];
  department_id?: string | undefined;
  include_archived?: boolean | undefined;
  q?: string | undefined;
  vendor_id?: string | undefined;
  purchase_date_from?: string | undefined;
  purchase_date_to?: string | undefined;
};

const ASSET_FILTERS: ReportFilter[] = [
  { key: 'location_id', label: 'Location (and below)', type: 'uuid', ref: 'location' },
  { key: 'category_id', label: 'Category', type: 'uuid_list', ref: 'category' },
  { key: 'model_id', label: 'Model', type: 'uuid_list', ref: 'model' },
  { key: 'status_id', label: 'Status', type: 'uuid_list', ref: 'status' },
  { key: 'state_type', label: 'Status type', type: 'enum_list', options: STATE_TYPES },
  { key: 'department_id', label: 'Department', type: 'uuid', ref: 'department' },
  { key: 'include_archived', label: 'Include archived assets', type: 'boolean', default: false },
];
/** The asset filters of a report about assets that are or were checked out (archived ones always included). */
const CUSTODY_ASSET_FILTERS = ASSET_FILTERS.filter(
  (f) => f.key === 'location_id' || f.key === 'category_id',
);

/**
 * The asset list's WHERE for the filters (alias `a`), location scope included. `archived` is `exclude` unless the
 * report asks to include them (`include_archived`) or always includes them (history).
 */
function assetWhere(f: AssetFilterValues, archived?: 'include'): Prisma.Sql {
  const q = {
    limit: 1,
    include_total: false,
    archived: archived ?? (f.include_archived ? 'include' : 'exclude'),
    ...(f.location_id ? { location_id: f.location_id } : {}),
    ...(f.category_id?.length ? { category_id: f.category_id } : {}),
    ...(f.model_id?.length ? { model_id: f.model_id } : {}),
    ...(f.status_id?.length ? { status_id: f.status_id } : {}),
    ...(f.state_type?.length ? { state_type: f.state_type } : {}),
    ...(f.department_id ? { department_id: f.department_id } : {}),
    ...(f.q ? { q: f.q } : {}),
    ...(f.vendor_id ? { vendor_id: f.vendor_id } : {}),
    ...(f.purchase_date_from ? { purchase_date_from: f.purchase_date_from } : {}),
    ...(f.purchase_date_to ? { purchase_date_to: f.purchase_date_to } : {}),
  } as AssetListQuery;
  const c = assetConditions(q, []);
  return c.length > 0 ? Prisma.join(c, ' and ') : Prisma.sql`true`;
}

const and = (parts: Array<Prisma.Sql | null | false | undefined>): Prisma.Sql => {
  const kept = parts.filter((p): p is Prisma.Sql => Boolean(p));
  return kept.length > 0 ? Prisma.join(kept, ' and ') : Prisma.sql`true`;
};

const ASSET_JOINS = Prisma.sql`
  join app.status_label st on st.tenant_id = a.tenant_id and st.id = a.status_id
  join app.category c on c.tenant_id = a.tenant_id and c.id = a.category_id
  left join app.asset_model m on m.tenant_id = a.tenant_id and m.id = a.model_id
  left join app.location l on l.tenant_id = a.tenant_id and l.id = a.location_id`;

const col = (
  key: string,
  label: string,
  type: ReportColumn['type'],
  o: Partial<ReportColumn> = {},
): ReportColumn => ({ key, label, type, ...o });
const text = (key: string, label: string, o: Partial<ReportColumn> = {}) =>
  col(key, label, 'text', { sortable: true, nullable: true, ...o });

const CURRENCY = col('currency', 'Currency', 'text', { nullable: true });

/**
 * The words of a column that holds a code (`checkout`, `person`, `3_to_5` ...): the rows of the API keep the code
 * (the filters take it, and programs read it), the column's `labels` give the words the web shows and the CSV and
 * XLSX exports write (M5 run of 2026-12-09, bug 3). Every code of the list must have its words.
 */
const labelsOf = <T extends readonly string[]>(
  _codes: T,
  labels: Record<T[number], string>,
): Readonly<Record<string, string>> => labels;

// ================================================================================================ 1. inventory

const inventorySchema = z.object({ ...assetShape, q: L.q });
type InventoryFilters = z.output<typeof inventorySchema>;

const inventory: ReportDefinition<InventoryFilters> = {
  key: 'inventory',
  name: 'Inventory',
  description:
    'Every asset with its category, model, status, place, holder, purchase and warranty.',
  requires: ['asset:read'],
  ref: 'asset',
  columns: [
    text('asset_tag', 'Asset tag', { nullable: false }),
    text('name', 'Name'),
    text('serial', 'Serial'),
    text('category', 'Category', { nullable: false }),
    text('model', 'Model'),
    text('manufacturer', 'Manufacturer', { optional: true }),
    text('status', 'Status', { nullable: false }),
    text('location', 'Location'),
    text('department', 'Department', { optional: true }),
    text('assigned_to', 'Assigned to'),
    col('purchase_date', 'Purchase date', 'date', { sortable: true, nullable: true }),
    col('purchase_cost', 'Purchase cost', 'money', { nullable: true }),
    CURRENCY,
    col('warranty_end', 'Warranty ends', 'date', { sortable: true, nullable: true }),
    col('created_at', 'Added', 'datetime', { sortable: true, optional: true }),
    col('archived', 'Archived', 'boolean', { optional: true }),
  ],
  filters: [{ key: 'q', label: 'Tag, serial or name contains', type: 'text' }, ...ASSET_FILTERS],
  schema: inventorySchema,
  defaultSort: 'asset_tag',
  select: (f) => Prisma.sql`
    select a.id::text as row_key, a.id as ref_id, a.asset_tag, a.name, a.serial, c.name as category,
           m.name as model, mf.name as manufacturer, st.name as status, l.name as location,
           d.name as department, oc.holder_name as assigned_to, a.purchase_date,
           a.purchase_cost_minor as purchase_cost, a.currency, a.warranty_end, a.created_at,
           (a.archived_at is not null) as archived
      from app.asset a ${ASSET_JOINS}
      left join app.manufacturer mf on mf.tenant_id = m.tenant_id and mf.id = m.manufacturer_id
      left join app.department d on d.tenant_id = a.tenant_id and d.id = a.department_id
      left join app.v_open_custody oc on oc.tenant_id = a.tenant_id and oc.asset_id = a.id
     where ${assetWhere(f)}`,
};
// ================================================================================================ 2. by location

const byLocationSchema = z.object(assetShape);
type ByLocationFilters = z.output<typeof byLocationSchema>;

const COUNT_BY_STATE = STATE_TYPES.map(
  (s) => Prisma.sql`count(*) filter (where st.state_type = ${s}) as ${Prisma.raw(s)}`,
);
const STATE_LABEL: Record<(typeof STATE_TYPES)[number], string> = {
  deployable: 'Ready',
  deployed: 'Deployed',
  pending: 'Pending',
  undeployable: 'Not deployable',
  archived: 'Retired',
  lost: 'Lost',
};

const assetsByLocation: ReportDefinition<ByLocationFilters> = {
  key: 'assets_by_location',
  name: 'Assets by location',
  description:
    'How many assets each place holds, by status type, with the ones checked out and overdue. Assets with no place are one row.',
  requires: ['asset:read'],
  ref: 'location',
  columns: [
    text('location', 'Location'),
    text('parent', 'Inside', { optional: true }),
    col('total', 'Assets', 'integer', { sortable: true }),
    ...STATE_TYPES.map((s) => col(s, STATE_LABEL[s], 'integer', { sortable: true })),
    col('checked_out', 'Checked out', 'integer', { sortable: true }),
    col('overdue', 'Overdue', 'integer', { sortable: true }),
  ],
  filters: ASSET_FILTERS,
  schema: byLocationSchema,
  defaultSort: 'location',
  select: (f) => Prisma.sql`
    select coalesce(l.id::text, 'none') as row_key, l.id as ref_id, l.name as location,
           pl.name as parent, count(*) as total, ${Prisma.join(COUNT_BY_STATE, ', ')},
           count(oc.assignment_id) as checked_out,
           count(*) filter (where oc.expected_return < ${TODAY}) as overdue
      from app.asset a
      join app.status_label st on st.tenant_id = a.tenant_id and st.id = a.status_id
      left join app.location l on l.tenant_id = a.tenant_id and l.id = a.location_id
      left join app.location pl on pl.tenant_id = l.tenant_id and pl.id = l.parent_id
      left join app.v_open_custody oc on oc.tenant_id = a.tenant_id and oc.asset_id = a.id
     where ${assetWhere(f)}
     group by l.id, l.name, pl.name`,
};

// ================================================================================================ 3. by assignee

const HOLDER_TYPES = ['person', 'location', 'asset'] as const;
const HOLDER_TYPE_LABELS = labelsOf(HOLDER_TYPES, {
  person: 'Person',
  location: 'Location',
  asset: 'Asset',
});
const byAssigneeSchema = z.object({
  location_id: L.location_id,
  category_id: L.category_id,
  holder_type: csvEnum(HOLDER_TYPES).optional(),
  person_id: z.uuid().optional(),
  holder_department_id: z.uuid().optional(),
  overdue: bool,
});
type ByAssigneeFilters = z.output<typeof byAssigneeSchema>;

const assetsByAssignee: ReportDefinition<ByAssigneeFilters> = {
  key: 'assets_by_assignee',
  name: 'Assets by assignee',
  description:
    'Every asset checked out, grouped by who or what holds it (a person, a place or another asset), with the due date.',
  requires: ['asset:read'],
  ref: 'asset',
  columns: [
    text('holder', 'Held by', { nullable: false }),
    text('holder_type', 'Holder type', { nullable: false, labels: HOLDER_TYPE_LABELS }),
    text('holder_email', 'Email', { optional: true }),
    text('holder_department', 'Holder department', { optional: true }),
    text('asset_tag', 'Asset tag', { nullable: false }),
    text('asset_name', 'Asset name'),
    text('category', 'Category', { nullable: false }),
    text('location', 'Location', { optional: true }),
    col('checked_out_at', 'Checked out', 'datetime', { sortable: true }),
    col('expected_return', 'Due back', 'date', { sortable: true, nullable: true }),
    col('overdue', 'Overdue', 'boolean', { sortable: true }),
  ],
  filters: [
    ...CUSTODY_ASSET_FILTERS,
    { key: 'holder_type', label: 'Holder type', type: 'enum_list', options: HOLDER_TYPES },
    { key: 'person_id', label: 'Person', type: 'uuid', ref: 'person' },
    {
      key: 'holder_department_id',
      label: "Holder's department",
      type: 'uuid',
      ref: 'department',
    },
    { key: 'overdue', label: 'Overdue only', type: 'boolean' },
  ],
  schema: byAssigneeSchema,
  defaultSort: 'holder,asset_tag',
  select: (f) => Prisma.sql`
    select oc.assignment_id::text as row_key, a.id as ref_id, oc.holder_name as holder, oc.holder_type,
           oc.holder_email, hd.name as holder_department, a.asset_tag, a.name as asset_name,
           c.name as category, l.name as location, oc.checked_out_at, oc.expected_return,
           coalesce(oc.expected_return < ${TODAY}, false) as overdue
      from app.v_open_custody oc
      join app.asset a on a.tenant_id = oc.tenant_id and a.id = oc.asset_id
      join app.category c on c.tenant_id = a.tenant_id and c.id = a.category_id
      left join app.location l on l.tenant_id = a.tenant_id and l.id = a.location_id
      left join app.department hd on hd.tenant_id = oc.tenant_id and hd.id = oc.holder_department_id
     where ${and([
       assetWhere(f, 'include'),
       f.holder_type?.length ? Prisma.sql`oc.holder_type in (${Prisma.join(f.holder_type)})` : null,
       f.person_id
         ? Prisma.sql`oc.holder_type = 'person' and oc.holder_id = ${f.person_id}::uuid`
         : null,
       f.holder_department_id
         ? Prisma.sql`oc.holder_department_id = ${f.holder_department_id}::uuid`
         : null,
       f.overdue === true ? Prisma.sql`oc.expected_return < ${TODAY}` : null,
       f.overdue === false
         ? Prisma.sql`(oc.expected_return is null or oc.expected_return >= ${TODAY})`
         : null,
     ])}`,
};

// ================================================================================================ 4. aging

const AGE_BANDS = ['under_1', '1_to_2', '2_to_3', '3_to_5', 'over_5', 'unknown'] as const;
const AGE_BAND_LABELS = labelsOf(AGE_BANDS, {
  under_1: 'Under 1 year',
  '1_to_2': '1 to 2 years',
  '2_to_3': '2 to 3 years',
  '3_to_5': '3 to 5 years',
  over_5: 'Over 5 years',
  unknown: 'Unknown',
});
const agingSchema = z.object({
  ...assetShape,
  age_band: csvEnum(AGE_BANDS).optional(),
  min_age_months: intIn(0, 1200).optional(),
  max_age_months: intIn(0, 1200).optional(),
});
type AgingFilters = z.output<typeof agingSchema>;

const AGE_MONTHS = Prisma.sql`case when a.purchase_date is null then null
  else greatest(0, (extract(year from age(${TODAY}, a.purchase_date)) * 12
                  + extract(month from age(${TODAY}, a.purchase_date)))::integer) end`;
const BAND_KEY = Prisma.sql`case when ag.age_months is null then 'unknown'
  when ag.age_months < 12 then 'under_1' when ag.age_months < 24 then '1_to_2'
  when ag.age_months < 36 then '2_to_3' when ag.age_months < 60 then '3_to_5' else 'over_5' end`;

const assetAging: ReportDefinition<AgingFilters> = {
  key: 'asset_aging',
  name: 'Asset age',
  description:
    "How old each asset is, from its purchase date, in bands (under a year, 1-2, 2-3, 3-5, over 5 years), with the model's end of life.",
  requires: ['asset:read'],
  ref: 'asset',
  columns: [
    text('asset_tag', 'Asset tag', { nullable: false }),
    text('name', 'Name'),
    text('category', 'Category', { nullable: false }),
    text('model', 'Model'),
    text('status', 'Status', { nullable: false }),
    text('location', 'Location'),
    col('purchase_date', 'Purchase date', 'date', { sortable: true, nullable: true }),
    col('age_months', 'Age (months)', 'integer', { sortable: true, nullable: true }),
    text('age_band', 'Age band', { nullable: false, labels: AGE_BAND_LABELS }),
    col('eol_date', 'Model end of life', 'date', {
      sortable: true,
      nullable: true,
      optional: true,
    }),
    col('past_eol', 'Past end of life', 'boolean', { optional: true }),
  ],
  filters: [
    ...ASSET_FILTERS,
    { key: 'age_band', label: 'Age band', type: 'enum_list', options: AGE_BANDS },
    { key: 'min_age_months', label: 'At least (months)', type: 'integer', min: 0, max: 1200 },
    { key: 'max_age_months', label: 'At most (months)', type: 'integer', min: 0, max: 1200 },
  ],
  schema: agingSchema,
  defaultSort: '-age_months',
  select: (f) => Prisma.sql`
    select a.id::text as row_key, a.id as ref_id, a.asset_tag, a.name, c.name as category,
           m.name as model, st.name as status, l.name as location, a.purchase_date, ag.age_months,
           ${BAND_KEY} as age_band, m.eol_date, coalesce(m.eol_date < ${TODAY}, false) as past_eol
      from app.asset a ${ASSET_JOINS}
      cross join lateral (select ${AGE_MONTHS} as age_months) ag
     where ${and([
       assetWhere(f),
       f.age_band?.length ? Prisma.sql`${BAND_KEY} in (${Prisma.join(f.age_band)})` : null,
       f.min_age_months !== undefined ? Prisma.sql`ag.age_months >= ${f.min_age_months}` : null,
       f.max_age_months !== undefined ? Prisma.sql`ag.age_months <= ${f.max_age_months}` : null,
     ])}`,
};

// ================================================================================================ 5. warranty expiry

const warrantySchema = z.object({
  ...assetShape,
  vendor_id: L.vendor_id,
  within_days: intIn(0, 3650).default(90),
  include_expired: bool,
});
type WarrantyFilters = z.output<typeof warrantySchema>;

const warrantyExpiry: ReportDefinition<WarrantyFilters> = {
  key: 'warranty_expiry',
  name: 'Warranty expiry',
  description:
    'Assets whose warranty ends within the next days you choose (90 by default), soonest first; ended warranties on request.',
  requires: ['asset:read'],
  ref: 'asset',
  columns: [
    text('asset_tag', 'Asset tag', { nullable: false }),
    text('name', 'Name'),
    text('category', 'Category', { nullable: false }),
    text('model', 'Model'),
    text('vendor', 'Vendor'),
    text('status', 'Status', { nullable: false }),
    text('location', 'Location'),
    text('assigned_to', 'Assigned to', { optional: true }),
    col('warranty_end', 'Warranty ends', 'date', { sortable: true }),
    col('days_left', 'Days left', 'integer', { sortable: true }),
    col('expired', 'Ended', 'boolean', { optional: true }),
  ],
  filters: [
    ...ASSET_FILTERS,
    { key: 'vendor_id', label: 'Vendor', type: 'uuid', ref: 'vendor' },
    {
      key: 'within_days',
      label: 'Ends within (days)',
      type: 'integer',
      default: 90,
      min: 0,
      max: 3650,
    },
    { key: 'include_expired', label: 'Include ended warranties', type: 'boolean', default: false },
  ],
  schema: warrantySchema,
  defaultSort: 'warranty_end',
  select: (f) => Prisma.sql`
    select a.id::text as row_key, a.id as ref_id, a.asset_tag, a.name, c.name as category,
           m.name as model, v.name as vendor, st.name as status, l.name as location,
           oc.holder_name as assigned_to, a.warranty_end, (a.warranty_end - ${TODAY}) as days_left,
           (a.warranty_end < ${TODAY}) as expired
      from app.asset a ${ASSET_JOINS}
      left join app.vendor v on v.tenant_id = a.tenant_id and v.id = a.vendor_id
      left join app.v_open_custody oc on oc.tenant_id = a.tenant_id and oc.asset_id = a.id
     where ${and([
       assetWhere(f),
       Prisma.sql`a.warranty_end is not null`,
       Prisma.sql`a.warranty_end <= ${TODAY} + ${f.within_days}::integer`,
       f.include_expired ? null : Prisma.sql`a.warranty_end >= ${TODAY}`,
     ])}`,
};

// ================================================================================================ 6. licence expiry

const licenseSchema = z.object({
  category_id: L.category_id,
  manufacturer_id: z.uuid().optional(),
  vendor_id: z.uuid().optional(),
  within_days: intIn(0, 3650).default(90),
  include_expired: bool,
  include_archived: bool,
});
type LicenseFilters = z.output<typeof licenseSchema>;

const licenseExpiry: ReportDefinition<LicenseFilters> = {
  key: 'license_expiry',
  name: 'Licence expiry',
  description:
    'Software licences that end within the next days you choose (90 by default), with their seats in use; ended ones on request. Perpetual licences never appear.',
  requires: ['license:read'],
  ref: 'license',
  columns: [
    text('name', 'Licence', { nullable: false }),
    text('publisher', 'Publisher'),
    text('vendor', 'Vendor', { optional: true }),
    text('category', 'Category', { optional: true }),
    col('seats', 'Seats', 'integer', { sortable: true }),
    col('seats_used', 'In use', 'integer', { sortable: true }),
    col('seats_free', 'Free', 'integer', { sortable: true }),
    col('expiration_date', 'Ends', 'date', { sortable: true }),
    col('days_left', 'Days left', 'integer', { sortable: true }),
    col('expired', 'Ended', 'boolean', { optional: true }),
    col('purchase_cost', 'Cost', 'money', { nullable: true, optional: true }),
    { ...CURRENCY, optional: true },
    text('licensed_to', 'Licensed to', { optional: true }),
  ],
  filters: [
    { key: 'category_id', label: 'Category', type: 'uuid_list', ref: 'category' },
    { key: 'manufacturer_id', label: 'Publisher', type: 'uuid', ref: 'manufacturer' },
    { key: 'vendor_id', label: 'Vendor', type: 'uuid', ref: 'vendor' },
    {
      key: 'within_days',
      label: 'Ends within (days)',
      type: 'integer',
      default: 90,
      min: 0,
      max: 3650,
    },
    { key: 'include_expired', label: 'Include ended licences', type: 'boolean', default: false },
    {
      key: 'include_archived',
      label: 'Include archived licences',
      type: 'boolean',
      default: false,
    },
  ],
  schema: licenseSchema,
  defaultSort: 'expiration_date',
  select: (f) => Prisma.sql`
    select li.id::text as row_key, li.id as ref_id, li.name, mf.name as publisher, v.name as vendor,
           c.name as category, li.seats, coalesce(su.n, 0) as seats_used,
           greatest(li.seats - coalesce(su.n, 0), 0) as seats_free, li.expiration_date,
           (li.expiration_date - ${TODAY}) as days_left, (li.expiration_date < ${TODAY}) as expired,
           li.purchase_cost_minor as purchase_cost, li.currency, li.licensed_to
      from app.license li
      left join app.manufacturer mf on mf.tenant_id = li.tenant_id and mf.id = li.manufacturer_id
      left join app.vendor v on v.tenant_id = li.tenant_id and v.id = li.vendor_id
      left join app.category c on c.tenant_id = li.tenant_id and c.id = li.category_id
      left join (select s.license_id, count(*) as n from app.license_seat s
                  where s.unassigned_at is null group by s.license_id) su on su.license_id = li.id
     where ${and([
       f.include_archived ? null : Prisma.sql`li.archived_at is null`,
       Prisma.sql`li.expiration_date is not null`,
       Prisma.sql`li.expiration_date <= ${TODAY} + ${f.within_days}::integer`,
       f.include_expired ? null : Prisma.sql`li.expiration_date >= ${TODAY}`,
       f.category_id?.length
         ? Prisma.sql`li.category_id in (${Prisma.join(f.category_id.map((id) => Prisma.sql`${id}::uuid`))})`
         : null,
       f.manufacturer_id ? Prisma.sql`li.manufacturer_id = ${f.manufacturer_id}::uuid` : null,
       f.vendor_id ? Prisma.sql`li.vendor_id = ${f.vendor_id}::uuid` : null,
     ])}`,
};

// ================================================================================================ 7. checkout history

const historySchema = z.object({
  location_id: L.location_id,
  category_id: L.category_id,
  from: isoDate.optional(),
  to: isoDate.optional(),
  person_id: z.uuid().optional(),
  asset_id: z.uuid().optional(),
  open: bool,
  late: bool,
  loan: bool,
});
type HistoryFilters = z.output<typeof historySchema>;

const LATE = Prisma.sql`(s.expected_return is not null
  and coalesce(${tenantDayOf(Prisma.sql`s.checked_in_at`)}, ${TODAY}) > s.expected_return)`;

const checkoutHistory: ReportDefinition<HistoryFilters> = {
  key: 'checkout_history',
  name: 'Check-out history',
  description:
    'Every check-out of an asset (loans included) with who took it, when, when it came back and whether it was late.',
  requires: ['asset:read'],
  ref: 'asset',
  columns: [
    text('asset_tag', 'Asset tag', { nullable: false }),
    text('asset_name', 'Asset name'),
    text('category', 'Category', { optional: true }),
    text('holder', 'Checked out to'),
    text('holder_type', 'Holder type', {
      nullable: false,
      optional: true,
      labels: HOLDER_TYPE_LABELS,
    }),
    col('checked_out_at', 'Checked out', 'datetime', { sortable: true }),
    text('checked_out_by', 'By', { optional: true }),
    col('expected_return', 'Due back', 'date', { sortable: true, nullable: true }),
    col('checked_in_at', 'Returned', 'datetime', { sortable: true, nullable: true }),
    text('checked_in_by', 'Returned by', { optional: true }),
    col('days_out', 'Days out', 'integer', { sortable: true }),
    col('late', 'Late', 'boolean', { sortable: true }),
    col('loan', 'Loan', 'boolean', { optional: true }),
  ],
  filters: [
    ...CUSTODY_ASSET_FILTERS,
    { key: 'from', label: 'Checked out from', type: 'date' },
    { key: 'to', label: 'Checked out until', type: 'date' },
    { key: 'person_id', label: 'Person', type: 'uuid', ref: 'person' },
    { key: 'asset_id', label: 'Asset', type: 'uuid', ref: 'asset' },
    { key: 'open', label: 'Still out', type: 'boolean' },
    { key: 'late', label: 'Late', type: 'boolean' },
    { key: 'loan', label: 'Loans', type: 'boolean' },
  ],
  schema: historySchema,
  defaultSort: '-checked_out_at',
  select: (f) => Prisma.sql`
    select s.id::text as row_key, a.id as ref_id, a.asset_tag, a.name as asset_name, c.name as category,
           coalesce(p.display_name, hl.name, ta.asset_tag) as holder,
           case when s.person_id is not null then 'person' when s.location_id is not null then 'location'
                else 'asset' end as holder_type,
           s.checked_out_at, ou.display_name as checked_out_by, s.expected_return, s.checked_in_at,
           iu.display_name as checked_in_by,
           greatest(0, floor(extract(epoch from (coalesce(s.checked_in_at, now()) - s.checked_out_at)) / 86400))::integer as days_out,
           ${LATE} as late, (s.loaner_pool_id is not null) as loan
      from app.assignment s
      join app.asset a on a.tenant_id = s.tenant_id and a.id = s.asset_id
      join app.category c on c.tenant_id = a.tenant_id and c.id = a.category_id
      left join app.person p on p.tenant_id = s.tenant_id and p.id = s.person_id
      left join app.location hl on hl.tenant_id = s.tenant_id and hl.id = s.location_id
      left join app.asset ta on ta.tenant_id = s.tenant_id and ta.id = s.target_asset_id
      left join app.user_account ou on ou.tenant_id = s.tenant_id and ou.id = s.checked_out_by
      left join app.user_account iu on iu.tenant_id = s.tenant_id and iu.id = s.checked_in_by
     where ${and([
       Prisma.sql`s.asset_id is not null`,
       assetWhere(f, 'include'),
       f.from ? Prisma.sql`s.checked_out_at >= ${dayStartSql(f.from)}` : null,
       f.to ? Prisma.sql`s.checked_out_at < ${dayStartSql(f.to, 1)}` : null,
       f.person_id ? Prisma.sql`s.person_id = ${f.person_id}::uuid` : null,
       f.asset_id ? Prisma.sql`s.asset_id = ${f.asset_id}::uuid` : null,
       f.open === true ? Prisma.sql`s.checked_in_at is null` : null,
       f.open === false ? Prisma.sql`s.checked_in_at is not null` : null,
       f.late === true ? LATE : null,
       f.late === false ? Prisma.sql`not ${LATE}` : null,
       f.loan === true ? Prisma.sql`s.loaner_pool_id is not null` : null,
       f.loan === false ? Prisma.sql`s.loaner_pool_id is null` : null,
     ])}`,
};

// ================================================================================================ 8. stocktake variance

const ITEM_RESULTS = ['pending', 'found', 'missing', 'unexpected', 'unknown'] as const;
const STOCKTAKE_STATUSES = ['open', 'completed', 'cancelled'] as const;
const RESULT_LABELS = labelsOf(ITEM_RESULTS, {
  pending: 'Not counted',
  found: 'Found',
  missing: 'Missing',
  unexpected: 'Unexpected',
  unknown: 'Unknown',
});
const STOCKTAKE_STATUS_LABELS = labelsOf(STOCKTAKE_STATUSES, {
  open: 'Open',
  completed: 'Completed',
  cancelled: 'Cancelled',
});
const RESOLUTION_LABELS = labelsOf(RESOLUTIONS, {
  mark_lost: 'Marked lost',
  move: 'Moved here',
  check_in: 'Checked in here',
  ignore: 'Ignored',
});
const varianceSchema = z.object({
  stocktake_id: z.uuid().optional(),
  status: csvEnum(STOCKTAKE_STATUSES).optional(),
  result: csvEnum(ITEM_RESULTS).optional(),
  misplaced: bool,
  from: isoDate.optional(),
  to: isoDate.optional(),
});
type VarianceFilters = z.output<typeof varianceSchema>;
const RESULT = Prisma.sql`coalesce(i.result, case when i.expected then 'pending' end)`;

const stocktakeVariance: ReportDefinition<VarianceFilters> = {
  key: 'stocktake_variance',
  name: 'Stocktake differences',
  description:
    'What the stocktakes did not find where expected: missing and not yet counted assets, unexpected and unknown codes, assets found in another place and flagged items.',
  requires: ['stocktake:read'],
  ref: 'stocktake',
  columns: [
    text('stocktake', 'Stocktake', { nullable: false }),
    text('stocktake_status', 'Stocktake status', {
      nullable: false,
      optional: true,
      labels: STOCKTAKE_STATUS_LABELS,
    }),
    col('started_at', 'Started', 'datetime', { sortable: true }),
    text('asset_tag', 'Asset tag or code'),
    text('asset_name', 'Asset name'),
    col('expected', 'Expected', 'boolean', { optional: true }),
    text('result', 'Result', { labels: RESULT_LABELS }),
    text('expected_location', 'Expected at'),
    text('counted_location', 'Counted at'),
    col('misplaced', 'Elsewhere', 'boolean'),
    col('flagged', 'Flagged', 'boolean', { optional: true }),
    col('counted_at', 'Counted', 'datetime', { sortable: true, nullable: true, optional: true }),
    text('counted_by', 'Counted by', { optional: true }),
    text('resolution', 'Resolution', { optional: true, labels: RESOLUTION_LABELS }),
  ],
  filters: [
    { key: 'stocktake_id', label: 'Stocktake', type: 'uuid', ref: 'stocktake' },
    { key: 'status', label: 'Stocktake status', type: 'enum_list', options: STOCKTAKE_STATUSES },
    { key: 'result', label: 'Result', type: 'enum_list', options: ITEM_RESULTS },
    { key: 'misplaced', label: 'Found elsewhere', type: 'boolean' },
    { key: 'from', label: 'Started from', type: 'date' },
    { key: 'to', label: 'Started until', type: 'date' },
  ],
  schema: varianceSchema,
  defaultSort: '-started_at,asset_tag',
  select: (f) => Prisma.sql`
    select i.id::text as row_key, s.id as ref_id, s.name as stocktake, s.status as stocktake_status,
           s.started_at, coalesce(a.asset_tag, i.code) as asset_tag, a.name as asset_name, i.expected,
           ${RESULT} as result, el.name as expected_location, sl.name as counted_location,
           ${STOCKTAKE_SQL.misplaced} as misplaced, (i.flagged_at is not null) as flagged,
           i.counted_at, u.display_name as counted_by, i.resolution
      from app.stocktake_item i
      join app.stocktake s on s.tenant_id = i.tenant_id and s.id = i.stocktake_id
      left join app.asset a on a.tenant_id = i.tenant_id and a.id = i.asset_id
      left join app.location el on el.tenant_id = i.tenant_id and el.id = i.expected_location_id
      left join app.location sl on sl.tenant_id = i.tenant_id and sl.id = i.scanned_location_id
      left join app.user_account u on u.tenant_id = i.tenant_id and u.id = i.counted_by
     where ${and([
       STOCKTAKE_SQL.variance,
       STOCKTAKE_SQL.stocktakeScope(),
       STOCKTAKE_SQL.itemScope(),
       f.stocktake_id ? Prisma.sql`s.id = ${f.stocktake_id}::uuid` : null,
       f.status?.length ? Prisma.sql`s.status in (${Prisma.join(f.status)})` : null,
       f.result?.length ? Prisma.sql`${RESULT} in (${Prisma.join(f.result)})` : null,
       f.misplaced === true ? STOCKTAKE_SQL.misplaced : null,
       f.misplaced === false ? Prisma.sql`not ${STOCKTAKE_SQL.misplaced}` : null,
       f.from ? Prisma.sql`s.started_at >= ${dayStartSql(f.from)}` : null,
       f.to ? Prisma.sql`s.started_at < ${dayStartSql(f.to, 1)}` : null,
     ])}`,
};

// ================================================================================================ 9. cost summary

const GROUPS = ['category', 'location', 'department', 'model', 'vendor', 'status'] as const;
type Group = (typeof GROUPS)[number];
const costSchema = z.object({
  ...assetShape,
  group_by: z.enum(GROUPS).default('category'),
  purchase_date_from: isoDate.optional(),
  purchase_date_to: isoDate.optional(),
});
type CostFilters = z.output<typeof costSchema>;

/** The asset column a cost summary groups by, and the table holding the group's name (joined after grouping). */
const GROUP_SQL: Record<Group, { fk: string; table: string }> = {
  category: { fk: 'a.category_id', table: 'app.category' },
  location: { fk: 'a.location_id', table: 'app.location' },
  department: { fk: 'a.department_id', table: 'app.department' },
  model: { fk: 'a.model_id', table: 'app.asset_model' },
  vendor: { fk: 'a.vendor_id', table: 'app.vendor' },
  status: { fk: 'a.status_id', table: 'app.status_label' },
};

/**
 * One row per group AND currency: purchase costs and repair costs are summed only within one currency (the
 * repairs footer rule, "each currency counted separately"); assets without a cost are a row with no currency.
 * The assets are grouped by the foreign key alone and the group's name is joined to the (few) groups afterwards.
 */
function costSelect(f: CostFilters): Prisma.Sql {
  const g = GROUP_SQL[f.group_by];
  return Prisma.sql`
    with base as (
      select a.id, ${Prisma.raw(g.fk)} as gid, a.purchase_cost_minor, a.currency
        from app.asset a
       where ${assetWhere(f)}),
    p as (
      select gid, currency, count(*) as assets, count(purchase_cost_minor) as with_cost,
             sum(purchase_cost_minor) as purchase_total
        from base group by gid, currency),
    r as (
      select b.gid, mr.currency, count(*) as repairs, sum(mr.cost_minor) as repairs_total
        from app.maintenance_record mr
        join base b on b.id = mr.asset_id
       where mr.cost_minor is not null and mr.archived_at is null
       group by b.gid, mr.currency),
    t as (
      select coalesce(p.gid, r.gid) as gid, coalesce(p.currency, r.currency) as currency,
             coalesce(p.assets, 0) as assets, coalesce(p.with_cost, 0) as with_cost, p.purchase_total,
             coalesce(r.repairs, 0) as repairs, r.repairs_total
        from p
        full join r on coalesce(p.gid::text, '') = coalesce(r.gid::text, '')
                   and coalesce(p.currency, '') = coalesce(r.currency, ''))
    select coalesce(t.gid::text, 'none') || '/' || coalesce(t.currency, '-') as row_key,
           t.gid as ref_id, gn.name as group_name, t.currency, t.assets, t.with_cost, t.purchase_total,
           round(t.purchase_total::numeric / nullif(t.with_cost, 0))::bigint as average_cost,
           t.repairs, t.repairs_total,
           case when t.currency is null then null
                else coalesce(t.purchase_total, 0) + coalesce(t.repairs_total, 0) end as total_cost
      from t
      left join ${Prisma.raw(g.table)} gn on gn.id = t.gid`;
}

const costSummary: ReportDefinition<CostFilters> = {
  key: 'cost_summary',
  name: 'Cost summary',
  description:
    'Purchase and repair costs by category, location, department, model, vendor or status, one row per currency: amounts in different currencies are never added together.',
  requires: ['asset:read', 'repair:read'],
  ref: null,
  columns: [
    text('group_name', 'Group'),
    { ...CURRENCY, sortable: true },
    col('assets', 'Assets', 'integer', { sortable: true }),
    col('with_cost', 'With a cost', 'integer', { optional: true }),
    col('purchase_total', 'Purchase cost', 'money', { sortable: true, nullable: true }),
    col('average_cost', 'Average cost', 'money', { nullable: true, optional: true }),
    col('repairs', 'Repairs', 'integer', { optional: true }),
    col('repairs_total', 'Repair cost', 'money', { sortable: true, nullable: true }),
    col('total_cost', 'Total cost', 'money', { sortable: true, nullable: true }),
  ],
  filters: [
    {
      key: 'group_by',
      label: 'Group by',
      type: 'enum',
      options: GROUPS,
      default: 'category',
    },
    ...ASSET_FILTERS,
    { key: 'purchase_date_from', label: 'Bought from', type: 'date' },
    { key: 'purchase_date_to', label: 'Bought until', type: 'date' },
  ],
  schema: costSchema,
  defaultSort: 'group_name,currency',
  select: costSelect,
  totalColumns: ['assets', 'purchase_total', 'repairs_total', 'total_cost'],
  totals: (f) => Prisma.sql`
    select t.currency, sum(t.assets) as assets, sum(t.purchase_total) as purchase_total,
           sum(t.repairs_total) as repairs_total, sum(t.total_cost) as total_cost
      from (${costSelect(f)}) t
     where t.currency is not null
     group by t.currency order by t.currency`,
};

// ================================================================================================ 10. loaners and overdue

const KINDS = ['loan', 'checkout'] as const;
const KIND_LABELS = labelsOf(KINDS, { loan: 'Loan', checkout: 'Check-out' });
const loanerSchema = z.object({
  location_id: L.location_id,
  category_id: L.category_id,
  kind: z.enum(KINDS).optional(),
  loaner_pool_id: z.uuid().optional(),
  overdue: bool,
});
type LoanerFilters = z.output<typeof loanerSchema>;

const loanersOverdue: ReportDefinition<LoanerFilters> = {
  key: 'loaners_overdue',
  name: 'Loaners and overdue',
  description:
    'Loaner devices out now and every check-out past its due date, with how many days late.',
  requires: ['asset:read', 'loaner:read'],
  ref: 'asset',
  columns: [
    text('asset_tag', 'Asset tag', { nullable: false }),
    text('asset_name', 'Asset name'),
    text('kind', 'Kind', { nullable: false, labels: KIND_LABELS }),
    text('pool', 'Loaner pool'),
    text('holder', 'Held by'),
    text('holder_type', 'Holder type', {
      nullable: false,
      optional: true,
      labels: HOLDER_TYPE_LABELS,
    }),
    col('checked_out_at', 'Checked out', 'datetime', { sortable: true }),
    col('expected_return', 'Due back', 'date', { sortable: true, nullable: true }),
    col('overdue', 'Overdue', 'boolean', { sortable: true }),
    col('days_overdue', 'Days overdue', 'integer', { sortable: true, nullable: true }),
  ],
  filters: [
    ...CUSTODY_ASSET_FILTERS,
    { key: 'kind', label: 'Kind', type: 'enum', options: KINDS },
    { key: 'loaner_pool_id', label: 'Loaner pool', type: 'uuid', ref: 'loaner_pool' },
    { key: 'overdue', label: 'Overdue only', type: 'boolean' },
  ],
  schema: loanerSchema,
  defaultSort: 'expected_return',
  select: (f) => Prisma.sql`
    select oc.assignment_id::text as row_key, a.id as ref_id, a.asset_tag, a.name as asset_name,
           case when oc.loaner_pool_id is not null then 'loan' else 'checkout' end as kind,
           lp.name as pool, oc.holder_name as holder, oc.holder_type, oc.checked_out_at,
           oc.expected_return, coalesce(oc.expected_return < ${TODAY}, false) as overdue,
           case when oc.expected_return < ${TODAY} then ${TODAY} - oc.expected_return end as days_overdue
      from app.v_open_custody oc
      join app.asset a on a.tenant_id = oc.tenant_id and a.id = oc.asset_id
      left join app.loaner_pool lp on lp.tenant_id = oc.tenant_id and lp.id = oc.loaner_pool_id
     where ${and([
       Prisma.sql`(oc.loaner_pool_id is not null or oc.expected_return < ${TODAY})`,
       assetWhere(f, 'include'),
       f.kind === 'loan' ? Prisma.sql`oc.loaner_pool_id is not null` : null,
       f.kind === 'checkout' ? Prisma.sql`oc.loaner_pool_id is null` : null,
       f.loaner_pool_id ? Prisma.sql`oc.loaner_pool_id = ${f.loaner_pool_id}::uuid` : null,
       f.overdue === true ? Prisma.sql`oc.expected_return < ${TODAY}` : null,
       f.overdue === false
         ? Prisma.sql`(oc.expected_return is null or oc.expected_return >= ${TODAY})`
         : null,
     ])}`,
};

// ================================================================================================ 11. depreciation

const SOURCES = ['asset', 'model'] as const;
const SOURCE_LABELS = labelsOf(SOURCES, { asset: 'This asset', model: 'Its model' });
const depreciationSchema = z.object({
  ...assetShape,
  fully_depreciated: bool,
  months_source: z.enum(SOURCES).optional(),
});
type DepreciationFilters = z.output<typeof depreciationSchema>;

/** The WHERE of the depreciation report (alias `a`: the asset row of `v_asset_depreciation`). */
function depreciationWhere(f: DepreciationFilters): Prisma.Sql {
  return and([
    assetWhere(f),
    Prisma.sql`a.dep_months is not null and a.purchase_cost_minor is not null and a.purchase_date is not null`,
    f.fully_depreciated === true ? Prisma.sql`a.dep_elapsed_months >= a.dep_months` : null,
    f.fully_depreciated === false ? Prisma.sql`a.dep_elapsed_months < a.dep_months` : null,
    f.months_source ? Prisma.sql`a.dep_months_source = ${f.months_source}` : null,
  ]);
}

/**
 * [ORG-INTL] ED-86: what an asset lost since the start of the organisation's financial year (its book value then, or
 * its cost when bought later, minus today's): the year's depreciation charge so far.
 */
const DEPRECIATED_THIS_YEAR = Prisma.sql`(app.straight_line_value(a.purchase_cost_minor, a.dep_residual_minor,
    a.dep_months, a.purchase_date, (select app.tenant_financial_year_start())) - a.dep_value_minor)`;

function depreciationSelect(f: DepreciationFilters): Prisma.Sql {
  return Prisma.sql`
    select a.id::text as row_key, a.id as ref_id, a.asset_tag, a.name, c.name as category, m.name as model,
           a.purchase_date, a.purchase_cost_minor as purchase_cost, a.currency, a.dep_months as months,
           a.dep_months_source as months_source, a.dep_residual_minor as residual_value,
           a.dep_elapsed_months as elapsed_months,
           (a.purchase_cost_minor - a.dep_value_minor) as depreciated,
           a.dep_value_minor as current_value, a.dep_end_date as fully_depreciated_on,
           (a.dep_elapsed_months >= a.dep_months) as fully_depreciated,
           ${DEPRECIATED_THIS_YEAR} as depreciated_this_year
      from app.v_asset_depreciation a
      join app.category c on c.tenant_id = a.tenant_id and c.id = a.category_id
      left join app.asset_model m on m.tenant_id = a.tenant_id and m.id = a.model_id
     where ${depreciationWhere(f)}`;
}

const depreciation: ReportDefinition<DepreciationFilters> = {
  key: 'depreciation',
  name: 'Depreciation',
  description:
    "Today's book value of every asset with a cost, a purchase date and a depreciation period (its own or its model's): straight line from the cost to the residual value over the months. Optional: what each asset lost in the organisation's current financial year (Settings > Organisation).",
  requires: ['asset:read'],
  ref: 'asset',
  columns: [
    text('asset_tag', 'Asset tag', { nullable: false }),
    text('name', 'Name'),
    text('category', 'Category', { nullable: false }),
    text('model', 'Model'),
    col('purchase_date', 'Purchase date', 'date', { sortable: true }),
    col('purchase_cost', 'Cost', 'money', { sortable: true }),
    CURRENCY,
    col('months', 'Months', 'integer', { sortable: true }),
    text('months_source', 'Period from', { optional: true, labels: SOURCE_LABELS }),
    col('residual_value', 'Residual value', 'money', { optional: true }),
    col('elapsed_months', 'Months elapsed', 'integer', { optional: true }),
    col('depreciated', 'Depreciated', 'money', { sortable: true }),
    col('current_value', 'Book value', 'money', { sortable: true }),
    col('fully_depreciated_on', 'Fully depreciated on', 'date', { sortable: true }),
    col('fully_depreciated', 'Fully depreciated', 'boolean', { optional: true }),
    // [ORG-INTL] ED-86
    col('depreciated_this_year', 'Depreciated this financial year', 'money', {
      optional: true,
      sortable: true,
    }),
  ],
  filters: [
    ...ASSET_FILTERS,
    { key: 'fully_depreciated', label: 'Fully depreciated', type: 'boolean' },
    { key: 'months_source', label: 'Period from', type: 'enum', options: SOURCES },
  ],
  schema: depreciationSchema,
  defaultSort: 'asset_tag',
  select: depreciationSelect,
  totalColumns: [
    'assets',
    'purchase_cost',
    'depreciated',
    'current_value',
    'depreciated_this_year',
  ],
  // the totals read the rows of `select` (same WHERE; its category join never drops an asset: category_id is not null
  // with a foreign key), so their `assets` add up to the report's row count
  countColumn: 'assets',
  totals: (f) => Prisma.sql`
    select a.currency, count(*) as assets, sum(a.purchase_cost_minor) as purchase_cost,
           sum(a.purchase_cost_minor - a.dep_value_minor) as depreciated,
           sum(a.dep_value_minor) as current_value,
           sum(${DEPRECIATED_THIS_YEAR}) as depreciated_this_year
      from app.v_asset_depreciation a
     where ${depreciationWhere(f)}
     group by a.currency order by a.currency`,
};

// ================================================================================================ catalogue

export const REPORTS: ReadonlyArray<ReportDefinition<unknown>> = [
  inventory,
  assetsByLocation,
  assetsByAssignee,
  assetAging,
  warrantyExpiry,
  licenseExpiry,
  checkoutHistory,
  stocktakeVariance,
  costSummary,
  loanersOverdue,
  depreciation,
] as unknown as ReadonlyArray<ReportDefinition<unknown>>;

export const REPORT_KEYS = REPORTS.map((r) => r.key);

export function reportByKey(key: string): ReportDefinition<unknown> | undefined {
  return REPORTS.find((r) => r.key === key);
}
