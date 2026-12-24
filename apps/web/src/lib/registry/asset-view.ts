import type { AssetListQuery } from './api';

/**
 * State of the assets list: free-text search, filters, sort and the visible columns. It is what a
 * "saved view" stores (in this browser only for now: `localStorage`, never state that matters).
 */
export type ArchivedFilter = 'exclude' | 'include' | 'only';
export type AssignedFilter = '' | 'yes' | 'no';
/** V1.1-6: hand-overs waiting for the receiver's confirmation, or reported as not right. */
export type ConfirmationFilter = '' | 'waiting' | 'reported';

const confirmationOf = (value: unknown): ConfirmationFilter =>
  value === 'waiting' || value === 'reported' ? value : '';

/** State types the list can filter by (`state_type`); archived assets have their own filter. */
export const STATE_TYPE_FILTERS = [
  'deployable',
  'deployed',
  'pending',
  'undeployable',
  'lost',
] as const;
/**
 * "Not deployable" of a model's stock (ED-42): in repair or broken, pending, and retired by hand
 * (a status of state type `archived` on an asset that is not archived). One choice of the filter.
 */
export const NOT_DEPLOYABLE_STATE_TYPES = 'undeployable,pending,archived' as const;
export type StateTypeFilter =
  '' | (typeof STATE_TYPE_FILTERS)[number] | typeof NOT_DEPLOYABLE_STATE_TYPES;

export const isStateTypeFilter = (value: unknown): value is Exclude<StateTypeFilter, ''> =>
  typeof value === 'string' &&
  ((STATE_TYPE_FILTERS as readonly string[]).includes(value) ||
    value === NOT_DEPLOYABLE_STATE_TYPES);

/** A `state_type` of a link: one state type, or the not-deployable group in any order. */
export function stateTypeFromLink(value: string | null): StateTypeFilter {
  if (!value) return '';
  if (isStateTypeFilter(value)) return value;
  const parts = new Set(value.split(',').map((part) => part.trim()));
  const group = NOT_DEPLOYABLE_STATE_TYPES.split(',');
  return parts.size === group.length && group.every((part) => parts.has(part))
    ? NOT_DEPLOYABLE_STATE_TYPES
    : '';
}

export type AssetSortKey =
  | 'asset_tag'
  | 'name'
  | 'purchase_date'
  | 'warranty_end'
  | 'created_at'
  | 'updated_at'
  | 'location'
  | 'assignee'
  | 'due';

export interface AssetViewState {
  q: string;
  status_id: string;
  /** Any status label of this state type (the dashboard tiles link here). */
  state_type: StateTypeFilter;
  category_id: string;
  /** Units of this model (the model stock counts link here, ED-42). */
  model_id: string;
  location_id: string;
  /** Owned by this department (ED-17). */
  department_id: string;
  /** With a location: include its sublocations (the API default). */
  include_sublocations: boolean;
  /** Checked out (`yes`), in stock (`no`) or either (``). */
  assigned: AssignedFilter;
  /** Only checked-out assets that are past their expected return date. */
  overdue: boolean;
  /** By the receiver's confirmation of the current hand-over, or either (``). */
  confirmation: ConfirmationFilter;
  /** Currently checked out to this person. */
  person_id: string;
  person_name: string;
  archived: ArchivedFilter;
  /**
   * The assets one receipt created (ED-42, "View assets" after receiving units). Comes only from a
   * link and is never part of a saved view.
   */
  receipt_id: string;
  /** One custom field filter (`cf[key]=value`, exact match). */
  cf: { key: string; value: string } | null;
  /** Sort key with `-` for descending, or `''` for the default (newest first). */
  sort: string;
  /** Column ids in display order: standard ids plus `cf:<key>` for custom fields. */
  columns: string[];
}

export const STANDARD_COLUMNS = [
  'tag',
  'name',
  'model',
  'category',
  'status',
  'assignee',
  'due',
  'location',
  'department',
  'serial',
  'vendor',
  'purchase_date',
  'warranty_end',
  'created_at',
] as const;

export const DEFAULT_COLUMNS = [
  'tag',
  'name',
  'model',
  'status',
  'assignee',
  'location',
  'warranty_end',
];

/** Which columns the server can sort by, and the API sort key behind each. */
export const SORT_KEY_BY_COLUMN: Record<string, AssetSortKey> = {
  tag: 'asset_tag',
  name: 'name',
  purchase_date: 'purchase_date',
  warranty_end: 'warranty_end',
  created_at: 'created_at',
  // M2-REG-03: empty values (in stock, no location, no expected return) are listed last either way
  location: 'location',
  assignee: 'assignee',
  due: 'due',
};

export const COLUMN_BY_SORT_KEY: Record<string, string> = Object.fromEntries(
  Object.entries(SORT_KEY_BY_COLUMN).map(([column, key]) => [key, column]),
);

export const PAGE_SIZE = 50;

export function defaultViewState(): AssetViewState {
  return {
    q: '',
    status_id: '',
    state_type: '',
    category_id: '',
    model_id: '',
    location_id: '',
    department_id: '',
    include_sublocations: true,
    assigned: '',
    overdue: false,
    confirmation: '',
    person_id: '',
    person_name: '',
    archived: 'exclude',
    receipt_id: '',
    cf: null,
    sort: '',
    columns: [...DEFAULT_COLUMNS],
  };
}

/**
 * The filters a link can open the list with: `?location=`, `?person=` (locations tree, a person's
 * page), `?state_type=`, `?assigned=yes`, `?overdue=1` (the dashboard tiles) and `?model_id=`,
 * `?archived=only`, `?receipt_id=` (the model stock counts and a receipt, ED-42).
 */
export function stateFromLink(params: { get(name: string): string | null }): AssetViewState {
  const overdue = params.get('overdue');
  const archived = params.get('archived');
  const assigned = params.get('assigned');
  const cfKey = params.get('cf') ?? '';
  const sort = params.get('sort') ?? '';
  return {
    ...defaultViewState(),
    // AT-019: what the list writes back to its address (search, filters, sort; `linkFromState`)
    q: (params.get('q') ?? '').slice(0, 200),
    status_id: params.get('status') ?? '',
    category_id: params.get('category') ?? '',
    location_id: params.get('location') ?? '',
    include_sublocations: params.get('sublocations') !== '0',
    department_id: params.get('department') ?? '',
    person_id: params.get('person') ?? '',
    model_id: params.get('model_id') ?? '',
    state_type: stateTypeFromLink(params.get('state_type')),
    assigned: assigned === 'yes' || assigned === 'no' ? assigned : '',
    overdue: overdue === '1' || overdue === 'true',
    confirmation: confirmationOf(params.get('confirmation')),
    archived: archived === 'only' || archived === 'include' ? archived : 'exclude',
    receipt_id: params.get('receipt_id') ?? '',
    cf: /^[a-z0-9_]{1,40}$/.test(cfKey)
      ? { key: cfKey, value: params.get('cf_value') ?? '' }
      : null,
    sort: SORTABLE_KEYS.has(sort.replace(/^-/, '')) ? sort : '',
  };
}

const SORTABLE_KEYS = new Set<string>(Object.values(SORT_KEY_BY_COLUMN));

/** The deepest page a link restores (each page before it is read once to find its cursor). */
export const MAX_LINKED_PAGE = 100;

/** The page of a list link (`?page=3`), 1 when absent or not a sensible number. */
export function pageFromLink(params: { get(name: string): string | null }): number {
  const page = Number(params.get('page'));
  return Number.isInteger(page) && page > 1 ? Math.min(page, MAX_LINKED_PAGE) : 1;
}

/**
 * The address of the list as it is now (AT-019): search, filters, sort and page, so a reload or a
 * copied link opens the same rows. The columns and the density are this browser's layout, not part of
 * the address (`readListLayout`). The parameter names are those of `stateFromLink`.
 */
export function linkFromState(state: AssetViewState, page = 1): URLSearchParams {
  const params = new URLSearchParams();
  const set = (name: string, value: string | false | null | undefined) => {
    if (value) params.set(name, value);
  };
  set('q', state.q.trim());
  set('status', state.status_id);
  set('category', state.category_id);
  // then in the order of `routes.assetsFiltered`, so the links into the list are already its address
  set('location', state.location_id);
  set('sublocations', !!state.location_id && !state.include_sublocations && '0');
  set('department', state.department_id);
  set('person', state.person_id);
  set('model_id', state.model_id);
  set('state_type', state.state_type);
  set('assigned', state.assigned);
  set('overdue', state.overdue && '1');
  set('confirmation', state.confirmation);
  set('archived', state.archived !== 'exclude' && state.archived);
  set('receipt_id', state.receipt_id);
  if (state.cf?.key) {
    params.set('cf', state.cf.key);
    set('cf_value', state.cf.value);
  }
  set('sort', state.sort);
  set('page', page > 1 && String(page));
  return params;
}

// ---- the columns and density this browser keeps (AT-024) ---------------------------------------------

export type ListDensity = 'comfortable' | 'compact';

export interface ListLayout {
  columns: string[];
  density: ListDensity;
}

/**
 * Where this browser keeps the list's columns and density (AT-024), a convenience like the sidebar
 * state: a saved view still carries its own columns. Custom field columns are organisation data, so
 * the key is forgotten on Switch organisation (`ORGANISATION_LOCAL_KEYS`).
 */
export const LIST_LAYOUT_KEY = 'at-asset-list-layout';

/** The stored layout, or null when there is none (or storage is unavailable or tampered with). */
export function readListLayout(): ListLayout | null {
  try {
    const raw: unknown = JSON.parse(window.localStorage.getItem(LIST_LAYOUT_KEY) ?? 'null');
    if (typeof raw !== 'object' || raw === null) return null;
    const record = raw as Record<string, unknown>;
    return {
      columns: sanitiseState({ columns: record.columns }).columns,
      density: record.density === 'compact' ? 'compact' : 'comfortable',
    };
  } catch {
    return null;
  }
}

export function writeListLayout(layout: ListLayout): void {
  try {
    window.localStorage.setItem(LIST_LAYOUT_KEY, JSON.stringify(layout));
  } catch {
    // storage unavailable: the layout lasts until the page is left
  }
}

export function hasActiveFilters(state: AssetViewState): boolean {
  return !!(
    state.q ||
    state.status_id ||
    state.state_type ||
    state.category_id ||
    state.model_id ||
    state.receipt_id ||
    state.location_id ||
    state.department_id ||
    state.assigned ||
    state.overdue ||
    state.confirmation ||
    state.person_id ||
    state.archived !== 'exclude' ||
    state.cf
  );
}

/** The `GET /v1/assets` query for a view state and cursor. */
export function toAssetQuery(state: AssetViewState, cursor?: string): AssetListQuery {
  const query: AssetListQuery = {
    limit: PAGE_SIZE,
    include_total: true,
    expand: ['model', 'category', 'location', 'vendor', 'department'],
    archived: state.archived,
  };
  if (cursor) query.cursor = cursor;
  if (state.q.trim()) query.q = state.q.trim();
  if (state.status_id) query.status_id = [state.status_id];
  if (state.state_type) {
    query.state_type = state.state_type.split(',') as NonNullable<AssetListQuery['state_type']>;
  }
  if (state.category_id) query.category_id = [state.category_id];
  if (state.model_id) query.model_id = [state.model_id];
  if (state.receipt_id) query.receipt_id = state.receipt_id;
  if (state.location_id) {
    query.location_id = state.location_id;
    query.include_sublocations = state.include_sublocations;
  }
  if (state.department_id) query.department_id = state.department_id;
  if (state.assigned) query.assigned = state.assigned === 'yes';
  if (state.overdue) query.overdue = true;
  if (state.confirmation) query.confirmation = [state.confirmation];
  if (state.person_id) query.assigned_person_id = state.person_id;
  if (state.cf?.key && state.cf.value !== '') query.cf = { [state.cf.key]: state.cf.value };
  if (state.sort) query.sort = [state.sort as NonNullable<AssetListQuery['sort']>[number]];
  return query;
}

// ---- the views the earlier version kept in this browser ----------------------------------------

export interface SavedView {
  id: string;
  name: string;
  state: AssetViewState;
}

/** Where the earlier version kept saved views; they move to the server on first load (`lib/views`). */
export const SAVED_VIEWS_KEY = 'at-asset-views';
const MAX_VIEWS = 20;

const str = (value: unknown, fallback = ''): string =>
  typeof value === 'string' ? value : fallback;

/** Accept only well-formed stored state: a tampered or outdated value falls back to defaults. */
export function sanitiseState(value: unknown): AssetViewState {
  const base = defaultViewState();
  if (typeof value !== 'object' || value === null) return base;
  const raw = value as Record<string, unknown>;
  const archived = raw.archived;
  const cf = raw.cf as { key?: unknown; value?: unknown } | null | undefined;
  const columns = Array.isArray(raw.columns)
    ? raw.columns.filter(
        (c): c is string => typeof c === 'string' && /^(cf:)?[a-z0-9_]{1,40}$/.test(c),
      )
    : [];
  return {
    q: str(raw.q),
    status_id: str(raw.status_id),
    state_type: isStateTypeFilter(raw.state_type) ? raw.state_type : '',
    category_id: str(raw.category_id),
    model_id: str(raw.model_id),
    location_id: str(raw.location_id),
    department_id: str(raw.department_id),
    include_sublocations: raw.include_sublocations !== false,
    assigned: raw.assigned === 'yes' || raw.assigned === 'no' ? raw.assigned : '',
    overdue: raw.overdue === true,
    confirmation: confirmationOf(raw.confirmation),
    person_id: str(raw.person_id),
    person_name: str(raw.person_name).slice(0, 200),
    archived: archived === 'include' || archived === 'only' ? archived : 'exclude',
    // a receipt is a one-off link, never stored
    receipt_id: '',
    cf:
      cf && typeof cf.key === 'string' && typeof cf.value === 'string'
        ? { key: cf.key, value: cf.value }
        : null,
    sort: /^-?[a-z_]{1,20}$/.test(str(raw.sort)) ? str(raw.sort) : '',
    columns: columns.length > 0 ? columns.slice(0, 30) : base.columns,
  };
}

export function readSavedViews(): SavedView[] {
  try {
    const data: unknown = JSON.parse(window.localStorage.getItem(SAVED_VIEWS_KEY) ?? '[]');
    if (!Array.isArray(data)) return [];
    return data
      .flatMap((entry): SavedView[] => {
        if (typeof entry !== 'object' || entry === null) return [];
        const record = entry as Record<string, unknown>;
        if (typeof record.id !== 'string' || typeof record.name !== 'string') return [];
        return [
          { id: record.id, name: record.name.slice(0, 60), state: sanitiseState(record.state) },
        ];
      })
      .slice(0, MAX_VIEWS);
  } catch {
    return [];
  }
}
