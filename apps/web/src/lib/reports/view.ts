import type { ReportColumn, ReportDefinition, ReportFilter, ReportKey } from './api';

/**
 * What the Reports page shows, kept in its address (like the asset list, AT-019) so a reload or a
 * copied link opens the same report: `report` picks it, every filter of the report is its own
 * parameter (lists comma-separated, exactly the API's query form), `sort` the order and `cols` the
 * shown columns when they differ from the report's defaults.
 */
export interface ReportViewState {
  report: string;
  /** The report's filters in query-string form; empty values are left out. */
  filters: Record<string, string>;
  /** Comma-separated sortable column keys, `-` for descending; '' = the report's default order. */
  sort: string;
  /** The shown columns in order; null = the report's default columns. */
  columns: string[] | null;
}

/** Parameters of the page that are not filters. */
const RESERVED = ['report', 'sort', 'cols'];

export const EMPTY_REPORT_VIEW: ReportViewState = {
  report: '',
  filters: {},
  sort: '',
  columns: null,
};

/** Reads the page's state from its address. Filters a report does not have are dropped later. */
export function viewFromParams(params: {
  get(name: string): string | null;
  keys(): IterableIterator<string> | Iterable<string>;
}): ReportViewState {
  const filters: Record<string, string> = {};
  for (const key of params.keys()) {
    if (RESERVED.includes(key)) continue;
    const value = params.get(key);
    if (value) filters[key] = value.slice(0, 2000);
  }
  const cols = params.get('cols');
  return {
    report: params.get('report') ?? '',
    filters,
    sort: (params.get('sort') ?? '').slice(0, 200),
    columns: cols ? cols.split(',').filter(Boolean) : null,
  };
}

/** The address (query string) of a state. */
export function paramsFromView(state: ReportViewState): URLSearchParams {
  const params = new URLSearchParams();
  if (state.report) params.set('report', state.report);
  for (const [key, value] of Object.entries(state.filters)) {
    if (value !== '' && !RESERVED.includes(key)) params.set(key, value);
  }
  if (state.sort) params.set('sort', state.sort);
  if (state.columns) params.set('cols', state.columns.join(','));
  return params;
}

/** Only the filters the report has (a link to another report, or an old link, may carry others). */
export function knownFilters(
  def: ReportDefinition,
  filters: Record<string, string>,
): Record<string, string> {
  const keys = new Set(def.filters.map((f) => f.key));
  return Object.fromEntries(Object.entries(filters).filter(([k, v]) => keys.has(k) && v !== ''));
}

/** The shown columns: the chosen ones the report has, else its default ones (never none). */
export function shownColumns(def: ReportDefinition, chosen: string[] | null): ReportColumn[] {
  const byKey = new Map(def.columns.map((c) => [c.key, c]));
  const picked = (chosen ?? []).map((k) => byKey.get(k)).filter((c): c is ReportColumn => !!c);
  if (picked.length > 0) return picked;
  return def.columns.filter((c) => c.default_visible);
}

/** Shows or hides a column, keeping the report's column order; null when that is the default set. */
export function toggleColumn(
  def: ReportDefinition,
  chosen: string[] | null,
  key: string,
  on: boolean,
): string[] | null {
  const shown = new Set(shownColumns(def, chosen).map((c) => c.key));
  if (on) shown.add(key);
  else shown.delete(key);
  if (shown.size === 0) return chosen;
  const next = def.columns.filter((c) => shown.has(c.key)).map((c) => c.key);
  const defaults = def.columns.filter((c) => c.default_visible).map((c) => c.key);
  return next.join(',') === defaults.join(',') ? null : next;
}

/** The sort the table shows: the first term of the chosen sort, else of the report's default. */
export function currentSort(
  def: ReportDefinition,
  sort: string,
): { key: string; direction: 'asc' | 'desc' } | null {
  const first = (sort || def.default_sort).split(',')[0]?.trim() ?? '';
  if (!first) return null;
  const desc = first.startsWith('-');
  return { key: desc ? first.slice(1) : first, direction: desc ? 'desc' : 'asc' };
}

/** The `sort` parameter for a column heading choice (null = back to the report's default order). */
export function sortParam(next: { key: string; direction: 'asc' | 'desc' } | null): string {
  if (!next) return '';
  return `${next.direction === 'desc' ? '-' : ''}${next.key}`;
}

/** What a row's `ref_id` points at in each report, for the link of its first column. */
export type RowTarget = 'asset' | 'license' | 'location' | 'stocktake' | null;

export function rowTarget(report: ReportKey | string): RowTarget {
  switch (report) {
    case 'assets_by_location':
      return 'location';
    case 'license_expiry':
      return 'license';
    case 'stocktake_variance':
      return 'stocktake';
    case 'cost_summary':
      return null;
    default:
      return 'asset';
  }
}

/** A list filter's chosen values (comma-separated in the address). */
export const listValues = (value: string | undefined): string[] =>
  value ? value.split(',').filter(Boolean) : [];

/** Is this a filter whose value is a list? */
export const isListFilter = (filter: Pick<ReportFilter, 'type'>) =>
  filter.type === 'uuid_list' || filter.type === 'enum_list';
