import type { components } from '@assettracker/api-client';
import { operatorHttp } from './api';

/**
 * Per-organisation usage and errors in the operator console (M6-TOPS-03, ED-96): an organisation's Usage page
 * (`GET /v1/operator/organisations/{id}/usage`, written to the operator audit log) and the busiest organisations (the
 * organisation list sorted by its usage summary). Counts, durations and route patterns only: no personal data.
 */
export type OperatorUsage = components['schemas']['OperatorOrganisationUsage'];
export type OperatorUsageSummary = components['schemas']['OperatorOrganisationUsageSummary'];
export type UsageRange = OperatorUsage['range'];
export type UsagePoint = OperatorUsage['series'][number];

export const USAGE_RANGES: readonly UsageRange[] = ['24h', '7d', '30d', '90d', '13m'];
export const DEFAULT_USAGE_RANGE: UsageRange = '7d';

/** The busiest organisations: the window and what they are ranked by (`errors` = 5xx answers). */
export const TOP_WINDOWS = ['24h', '7d'] as const;
export const TOP_METRICS = ['requests', 'errors', 'p95'] as const;
export type TopWindow = (typeof TOP_WINDOWS)[number];
export type TopMetric = (typeof TOP_METRICS)[number];

export const operatorUsageApi = {
  async organisation(id: string, range: UsageRange, signal?: AbortSignal): Promise<OperatorUsage> {
    const { data } = await operatorHttp().GET('/v1/operator/organisations/{id}/usage', {
      params: { path: { id }, query: { range } },
      signal,
    });
    return data as OperatorUsage;
  },
};

/** The organisation list's sort for a ranking, e.g. `-errors_24h`. */
export const topSort = (metric: TopMetric, window: TopWindow) =>
  `-${metric}_${window}` as `-${TopMetric}_${TopWindow}`;

/** The numbers of one window of a summary. */
export function windowOf(s: OperatorUsageSummary | undefined, window: TopWindow) {
  const day = window === '24h';
  return {
    requests: (day ? s?.requests_24h : s?.requests_7d) ?? 0,
    errors4xx: (day ? s?.errors_4xx_24h : s?.errors_4xx_7d) ?? 0,
    errors5xx: (day ? s?.errors_5xx_24h : s?.errors_5xx_7d) ?? 0,
    throttled: (day ? s?.throttled_24h : s?.throttled_7d) ?? 0,
    p95: (day ? s?.p95_ms_24h : s?.p95_ms_7d) ?? null,
  };
}

/** The share of answers that were errors (5xx), as a fraction; null without requests. */
export const errorRate = (requests: number, errors: number): number | null =>
  requests > 0 ? errors / requests : null;

/** The page's state as the address keeps it: `?organisation=<id>&range=30d`, or `?window=7d&by=errors`. */
export interface UsageView {
  organisation: string;
  range: UsageRange;
  window: TopWindow;
  by: TopMetric;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function usageViewFromParams(params: { get(name: string): string | null }): UsageView {
  const organisation = params.get('organisation') ?? '';
  const range = params.get('range') ?? '';
  const window = params.get('window') ?? '';
  const by = params.get('by') ?? '';
  return {
    organisation: UUID.test(organisation) ? organisation : '',
    range: (USAGE_RANGES as readonly string[]).includes(range)
      ? (range as UsageRange)
      : DEFAULT_USAGE_RANGE,
    window: (TOP_WINDOWS as readonly string[]).includes(window) ? (window as TopWindow) : '24h',
    by: (TOP_METRICS as readonly string[]).includes(by) ? (by as TopMetric) : 'requests',
  };
}

/** The address of a view (defaults left out). */
export function usageParamsFromView(view: UsageView): URLSearchParams {
  const params = new URLSearchParams();
  if (view.organisation) {
    params.set('organisation', view.organisation);
    if (view.range !== DEFAULT_USAGE_RANGE) params.set('range', view.range);
  } else {
    if (view.window !== '24h') params.set('window', view.window);
    if (view.by !== 'requests') params.set('by', view.by);
  }
  return params;
}
