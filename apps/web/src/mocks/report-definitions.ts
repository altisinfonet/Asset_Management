import type { components } from '@assettracker/api-client';
import { hasPermission } from '@/lib/auth/permissions';

/**
 * The catalogue of the standard reports (M5-RPT-01, ED-72), copied from apps/api/src/reports/definitions.ts: keys,
 * names, descriptions, the permissions each needs, the columns (type, sortable, nullable, optional), the filters
 * (type, options, default, bounds, what a uuid points at), the default sort and the per-currency totals. The rows
 * are computed in `report-data.ts`. Mock-only; never part of the production bundle.
 */
type S = components['schemas'];
export type ReportKey = S['ReportDefinition']['key'];
export type ColumnType = S['ReportColumn']['type'];
export type FilterType = S['ReportFilter']['type'];
type FilterRef = NonNullable<S['ReportFilter']['ref']>;

export interface MockReportColumn {
  key: string;
  label: string;
  type: ColumnType;
  sortable?: boolean;
  /** The value can be empty (sorts last in both directions). */
  nullable?: boolean;
  /** Not shown until the user picks it (`default_visible: false`). */
  optional?: boolean;
  /** A column that holds a code: the words of each code (`labels`). */
  labels?: Readonly<Record<string, string>>;
}

export interface MockReportFilter {
  key: string;
  label: string;
  type: FilterType;
  options?: readonly string[];
  default?: string | number | boolean;
  min?: number;
  max?: number;
  ref?: FilterRef;
}

export interface MockReportDefinition {
  key: ReportKey;
  name: string;
  description: string;
  /** Read permissions needed besides `report:read`. */
  requires: readonly string[];
  columns: readonly MockReportColumn[];
  filters: readonly MockReportFilter[];
  defaultSort: string;
  /** The keys of a totals entry (per currency); absent: the report has no totals. */
  totalColumns?: readonly string[];
}

/** The permission every report needs. */
export const REPORT_PERMISSION = 'report:read';

export const STATE_TYPES = [
  'deployable',
  'deployed',
  'pending',
  'undeployable',
  'archived',
  'lost',
] as const;

// ------------------------------------------------------------------------------------------------ helpers

const col = (
  key: string,
  label: string,
  type: ColumnType,
  o: Partial<MockReportColumn> = {},
): MockReportColumn => ({ key, label, type, ...o });
const text = (key: string, label: string, o: Partial<MockReportColumn> = {}) =>
  col(key, label, 'text', { sortable: true, nullable: true, ...o });

const CURRENCY = col('currency', 'Currency', 'text', { nullable: true });

const ASSET_FILTERS: MockReportFilter[] = [
  { key: 'location_id', label: 'Location (and below)', type: 'uuid', ref: 'location' },
  { key: 'category_id', label: 'Category', type: 'uuid_list', ref: 'category' },
  { key: 'model_id', label: 'Model', type: 'uuid_list', ref: 'model' },
  { key: 'status_id', label: 'Status', type: 'uuid_list', ref: 'status' },
  { key: 'state_type', label: 'Status type', type: 'enum_list', options: STATE_TYPES },
  { key: 'department_id', label: 'Department', type: 'uuid', ref: 'department' },
  { key: 'include_archived', label: 'Include archived assets', type: 'boolean', default: false },
];
/** The asset filters of a report about assets that are or were checked out. */
const CUSTODY_ASSET_FILTERS = ASSET_FILTERS.filter(
  (f) => f.key === 'location_id' || f.key === 'category_id',
);

export const STATE_LABEL: Record<(typeof STATE_TYPES)[number], string> = {
  deployable: 'Ready',
  deployed: 'Deployed',
  pending: 'Pending',
  undeployable: 'Not deployable',
  archived: 'Retired',
  lost: 'Lost',
};

export const HOLDER_TYPES = ['person', 'location', 'asset'] as const;
export const AGE_BANDS = ['under_1', '1_to_2', '2_to_3', '3_to_5', 'over_5', 'unknown'] as const;
export const ITEM_RESULTS = ['pending', 'found', 'missing', 'unexpected', 'unknown'] as const;
export const STOCKTAKE_STATUSES = ['open', 'completed', 'cancelled'] as const;
export const GROUPS = ['category', 'location', 'department', 'model', 'vendor', 'status'] as const;
export const KINDS = ['loan', 'checkout'] as const;
export const SOURCES = ['asset', 'model'] as const;
const RESOLUTIONS = ['mark_lost', 'move', 'check_in', 'ignore'] as const;

/** The words of a code column, as in apps/api/src/reports/definitions.ts. */
const labelsOf = <T extends readonly string[]>(
  _codes: T,
  labels: Record<T[number], string>,
): Readonly<Record<string, string>> => labels;
const HOLDER_TYPE_LABELS = labelsOf(HOLDER_TYPES, {
  person: 'Person',
  location: 'Location',
  asset: 'Asset',
});
const AGE_BAND_LABELS = labelsOf(AGE_BANDS, {
  under_1: 'Under 1 year',
  '1_to_2': '1 to 2 years',
  '2_to_3': '2 to 3 years',
  '3_to_5': '3 to 5 years',
  over_5: 'Over 5 years',
  unknown: 'Unknown',
});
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
const KIND_LABELS = labelsOf(KINDS, { loan: 'Loan', checkout: 'Check-out' });
const SOURCE_LABELS = labelsOf(SOURCES, { asset: 'This asset', model: 'Its model' });

// ------------------------------------------------------------------------------------------------ the reports

const inventory: MockReportDefinition = {
  key: 'inventory',
  name: 'Inventory',
  description:
    'Every asset with its category, model, status, place, holder, purchase and warranty.',
  requires: ['asset:read'],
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
  defaultSort: 'asset_tag',
};

const assetsByLocation: MockReportDefinition = {
  key: 'assets_by_location',
  name: 'Assets by location',
  description:
    'How many assets each place holds, by status type, with the ones checked out and overdue. Assets with no place are one row.',
  requires: ['asset:read'],
  columns: [
    text('location', 'Location'),
    text('parent', 'Inside', { optional: true }),
    col('total', 'Assets', 'integer', { sortable: true }),
    ...STATE_TYPES.map((s) => col(s, STATE_LABEL[s], 'integer', { sortable: true })),
    col('checked_out', 'Checked out', 'integer', { sortable: true }),
    col('overdue', 'Overdue', 'integer', { sortable: true }),
  ],
  filters: ASSET_FILTERS,
  defaultSort: 'location',
};

const assetsByAssignee: MockReportDefinition = {
  key: 'assets_by_assignee',
  name: 'Assets by assignee',
  description:
    'Every asset checked out, grouped by who or what holds it (a person, a place or another asset), with the due date.',
  requires: ['asset:read'],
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
  defaultSort: 'holder,asset_tag',
};

const assetAging: MockReportDefinition = {
  key: 'asset_aging',
  name: 'Asset age',
  description:
    "How old each asset is, from its purchase date, in bands (under a year, 1-2, 2-3, 3-5, over 5 years), with the model's end of life.",
  requires: ['asset:read'],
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
  defaultSort: '-age_months',
};

const warrantyExpiry: MockReportDefinition = {
  key: 'warranty_expiry',
  name: 'Warranty expiry',
  description:
    'Assets whose warranty ends within the next days you choose (90 by default), soonest first; ended warranties on request.',
  requires: ['asset:read'],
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
  defaultSort: 'warranty_end',
};

const licenseExpiry: MockReportDefinition = {
  key: 'license_expiry',
  name: 'Licence expiry',
  description:
    'Software licences that end within the next days you choose (90 by default), with their seats in use; ended ones on request. Perpetual licences never appear.',
  requires: ['license:read'],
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
  defaultSort: 'expiration_date',
};

const checkoutHistory: MockReportDefinition = {
  key: 'checkout_history',
  name: 'Check-out history',
  description:
    'Every check-out of an asset (loans included) with who took it, when, when it came back and whether it was late.',
  requires: ['asset:read'],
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
  defaultSort: '-checked_out_at',
};

const stocktakeVariance: MockReportDefinition = {
  key: 'stocktake_variance',
  name: 'Stocktake differences',
  description:
    'What the stocktakes did not find where expected: missing and not yet counted assets, unexpected and unknown codes, assets found in another place and flagged items.',
  requires: ['stocktake:read'],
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
  defaultSort: '-started_at,asset_tag',
};

const costSummary: MockReportDefinition = {
  key: 'cost_summary',
  name: 'Cost summary',
  description:
    'Purchase and repair costs by category, location, department, model, vendor or status, one row per currency: amounts in different currencies are never added together.',
  requires: ['asset:read', 'repair:read'],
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
  defaultSort: 'group_name,currency',
  totalColumns: ['assets', 'purchase_total', 'repairs_total', 'total_cost'],
};

const loanersOverdue: MockReportDefinition = {
  key: 'loaners_overdue',
  name: 'Loaners and overdue',
  description:
    'Loaner devices out now and every check-out past its due date, with how many days late.',
  requires: ['asset:read', 'loaner:read'],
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
  defaultSort: 'expected_return',
};

const depreciation: MockReportDefinition = {
  key: 'depreciation',
  name: 'Depreciation',
  description:
    "Today's book value of every asset with a cost, a purchase date and a depreciation period (its own or its model's): straight line from the cost to the residual value over the months. Optional: what each asset lost in the organisation's current financial year (Settings > Organisation).",
  requires: ['asset:read'],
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
    // ED-86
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
  defaultSort: 'asset_tag',
  totalColumns: [
    'assets',
    'purchase_cost',
    'depreciated',
    'current_value',
    'depreciated_this_year',
  ],
};

/** The eleven standard reports, in the API's catalogue order. */
export const REPORTS: readonly MockReportDefinition[] = [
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
];

export function reportByKey(key: string): MockReportDefinition | undefined {
  return REPORTS.find((r) => r.key === key);
}

/** May the caller run this report (report:read and every permission the report requires)? */
export function mayRun(permissions: readonly string[], def: MockReportDefinition): boolean {
  return (
    hasPermission(permissions, REPORT_PERMISSION) &&
    def.requires.every((p) => hasPermission(permissions, p))
  );
}

/** Schema `ReportDefinition`, as `definitionDto` of the API writes it. */
export function definitionDto(def: MockReportDefinition): S['ReportDefinition'] {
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
    has_totals: Boolean(def.totalColumns),
  };
}
