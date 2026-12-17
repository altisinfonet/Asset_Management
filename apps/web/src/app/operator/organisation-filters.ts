import { isCountryCode } from '@assettracker/schemas';
import type { OperatorOrganisationQuery } from '@/lib/operator/api';

/**
 * The Organisations list's search, filters and sort (0.6.7, founder 2026-12-11) and how they live in
 * the address (`/operator?status=suspended&plan=lapsed&sort=-users`), so a filtered list can be
 * bookmarked and Back returns to the previous filters. An unknown value in a link is dropped, never
 * an error. Each filter takes one value here; the API also takes lists.
 */
export const STATUS_FILTERS = ['active', 'suspended'] as const;
export const PLAN_FILTERS = ['free', 'starter', 'pro', 'enterprise', 'lapsed'] as const;
export const PAYMENT_FILTERS = ['card', 'invoiced', 'none'] as const;
export const OWNER_FILTERS = ['pending', 'joined'] as const;
export const SETUP_FILTERS = ['not_offered', 'open', 'completed', 'dismissed'] as const;
export const SUPPORT_FILTERS = ['granted', 'none'] as const;
/** M6-TOPS-03 (ED-96): the usage of the last 24 hours, from the usage summary (refreshed every 5 minutes). */
export const USAGE_FILTERS = [
  'server_errors',
  'client_errors',
  'throttled',
  'active',
  'idle',
] as const;
export const SORT_KEYS = [
  'created_at',
  'name',
  'active_assets',
  'users',
  'requests_24h',
  'errors_24h',
  'p95_24h',
  'requests_7d',
  'errors_7d',
  'p95_7d',
] as const;

export type SortKey = (typeof SORT_KEYS)[number];
export type SortValue = SortKey | `-${SortKey}`;
export const DEFAULT_SORT: SortValue = '-created_at';

export interface OrganisationFilters {
  q: string;
  status: '' | (typeof STATUS_FILTERS)[number];
  plan: '' | (typeof PLAN_FILTERS)[number];
  payment: '' | (typeof PAYMENT_FILTERS)[number];
  owner: '' | (typeof OWNER_FILTERS)[number];
  setup: '' | (typeof SETUP_FILTERS)[number];
  support: '' | (typeof SUPPORT_FILTERS)[number];
  /** M6-TOPS-03: server errors, client errors or 429 in the last 24 hours; active or idle. */
  usage: '' | (typeof USAGE_FILTERS)[number];
  /** [ORG-INTL] ED-86: the organisation's country (ISO 3166-1 alpha-2). */
  country: string;
  /** [ORG-INTL] ED-86: the paying country (billing details), or `none` (not entered). */
  paying: string;
  /** `YYYY-MM-DD` (UTC day), inclusive. */
  from: string;
  to: string;
  sort: SortValue;
}

export const NO_FILTERS: OrganisationFilters = {
  q: '',
  status: '',
  plan: '',
  payment: '',
  owner: '',
  setup: '',
  support: '',
  usage: '',
  country: '',
  paying: '',
  from: '',
  to: '',
  sort: DEFAULT_SORT,
};

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const SORTS: readonly string[] = SORT_KEYS.flatMap((k) => [k, `-${k}`]);

function oneOf<T extends string>(values: readonly T[], raw: string | null): '' | T {
  return raw && (values as readonly string[]).includes(raw) ? (raw as T) : '';
}

/** A country code of a link (`none` too for the paying country), else empty. */
const countryParam = (raw: string | null, withNone: boolean) =>
  raw && (isCountryCode(raw) || (withNone && raw === 'none')) ? raw : '';

const day = (raw: string | null) =>
  raw && DAY.test(raw) && !Number.isNaN(Date.parse(`${raw}T00:00:00Z`)) ? raw : '';

/** The filters of an address (`URLSearchParams` of the page). */
export function filtersFromParams(params: URLSearchParams): OrganisationFilters {
  const sort = params.get('sort');
  return {
    q: (params.get('q') ?? '').trim().slice(0, 200),
    status: oneOf(STATUS_FILTERS, params.get('status')),
    plan: oneOf(PLAN_FILTERS, params.get('plan')),
    payment: oneOf(PAYMENT_FILTERS, params.get('payment')),
    owner: oneOf(OWNER_FILTERS, params.get('owner')),
    setup: oneOf(SETUP_FILTERS, params.get('setup')),
    support: oneOf(SUPPORT_FILTERS, params.get('support')),
    usage: oneOf(USAGE_FILTERS, params.get('usage')),
    country: countryParam(params.get('country'), false),
    paying: countryParam(params.get('paying'), true),
    from: day(params.get('from')),
    to: day(params.get('to')),
    sort: sort && SORTS.includes(sort) ? (sort as SortValue) : DEFAULT_SORT,
  };
}

/** The address of the filters (empty values and the default sort left out). */
export function paramsFromFilters(filters: OrganisationFilters): URLSearchParams {
  const params = new URLSearchParams();
  const keys = [
    'q',
    'status',
    'plan',
    'payment',
    'owner',
    'setup',
    'support',
    'usage',
    'country',
    'paying',
    'from',
    'to',
  ] as const;
  for (const key of keys) if (filters[key]) params.set(key, filters[key]);
  if (filters.sort !== DEFAULT_SORT) params.set('sort', filters.sort);
  return params;
}

/** Whether any filter (search included, the sort not) narrows the list. */
export function isFiltered(filters: OrganisationFilters): boolean {
  return (Object.keys(NO_FILTERS) as Array<keyof OrganisationFilters>).some(
    (key) => key !== 'sort' && filters[key] !== NO_FILTERS[key],
  );
}

export function sameFilters(a: OrganisationFilters, b: OrganisationFilters): boolean {
  return paramsFromFilters(a).toString() === paramsFromFilters(b).toString();
}

/** The API query of the filters (`GET /v1/operator/organisations`). */
export function apiQuery(filters: OrganisationFilters, cursor?: string): OperatorOrganisationQuery {
  // a "to" before "from" would be a 400: the two days are read the other way round
  const [from, to] =
    filters.from && filters.to && filters.from > filters.to
      ? [filters.to, filters.from]
      : [filters.from, filters.to];
  return {
    include_total: true,
    sort: filters.sort,
    ...(filters.q ? { q: filters.q } : {}),
    ...(filters.status ? { status: [filters.status] } : {}),
    ...(filters.plan === 'lapsed'
      ? { lapsed: true }
      : filters.plan
        ? { plan: [filters.plan] }
        : {}),
    ...(filters.payment ? { payment: [filters.payment] } : {}),
    ...(filters.owner ? { owner: [filters.owner] } : {}),
    ...(filters.setup ? { setup_guide: [filters.setup] } : {}),
    ...(filters.support ? { support: filters.support } : {}),
    ...(filters.usage ? { usage: [filters.usage] } : {}),
    ...(filters.country ? { country: [filters.country] } : {}),
    ...(filters.paying ? { paying_country: [filters.paying] } : {}),
    ...(from ? { created_from: from } : {}),
    ...(to ? { created_to: to } : {}),
    ...(cursor ? { cursor } : {}),
  };
}
