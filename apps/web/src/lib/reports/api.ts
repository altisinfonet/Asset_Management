import type { components } from '@assettracker/api-client';
import { getApi } from '@/lib/api';

/**
 * The standard reports (M5-RPT-01..02, ED-72) over the generated client. A report is a definition
 * (columns, filters, default sort, whether it has per-currency totals) and pages of rows; its filters
 * are plain query parameters (lists comma-separated), so they are sent as a flat string record (a
 * report refuses a name it does not know, `400 unknown-filter`).
 */
type S = components['schemas'];
export type ReportKey = S['ReportDefinition']['key'];
export type ReportDefinition = S['ReportDefinition'];
export type ReportColumn = S['ReportColumn'];
export type ReportFilter = S['ReportFilter'];
export type ReportRow = S['ReportRow'];
export type ReportValue = S['ReportValue'];
export type ReportResult = S['ReportResult'];
export type ReportCurrencyTotal = S['ReportCurrencyTotal'];

/** The permission every report needs (the Administrator, the Asset manager and the Auditor hold it). */
export const REPORT_PERMISSION = 'report:read';

export interface ReportPageQuery {
  /** The report's filters in query-string form (lists already comma-separated). */
  filters: Record<string, string>;
  limit?: number;
  cursor?: string;
  /** Comma-separated sortable column keys, `-` for descending. */
  sort?: string;
  includeTotal?: boolean;
}

/** The query string of one page: the filters, then the paging parameters. */
export function reportQuery(q: ReportPageQuery): Record<string, string> {
  const query: Record<string, string> = {};
  for (const [key, value] of Object.entries(q.filters)) {
    if (value !== '') query[key] = value;
  }
  if (q.limit !== undefined) query.limit = String(q.limit);
  if (q.cursor) query.cursor = q.cursor;
  if (q.sort) query.sort = q.sort;
  if (q.includeTotal) query.include_total = 'true';
  return query;
}

const http = () => getApi().http;

export const reportsApi = {
  async catalogue(): Promise<ReportDefinition[]> {
    const { data } = await http().GET('/v1/reports');
    return (data as S['ReportCatalogue']).data;
  },
  async run(key: ReportKey, q: ReportPageQuery): Promise<ReportResult> {
    const { data } = await http().GET('/v1/reports/{key}', {
      // the filters are top-level query parameters (not a `filters[...]` object)
      params: { path: { key }, query: reportQuery(q) as never },
    });
    return data as ReportResult;
  },
};
