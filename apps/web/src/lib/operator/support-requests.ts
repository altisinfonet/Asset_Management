import type { components, paths } from '@assettracker/api-client';
import { operatorHttp } from './api';

/**
 * The operator console's Support requests page (M6-TOPS-06 follow-up, ED-83): the Contact support messages of every
 * organisation, newest first (`GET /v1/operator/support-requests`, read from their control-plane copy; the console
 * never reads an organisation's own tables). The filters are kept in the address like the audit log's.
 */
export type OperatorSupportRequest = components['schemas']['OperatorSupportRequest'];
export type OperatorSupportRequestList = components['schemas']['OperatorSupportRequestList'];
export type OperatorSupportRequestQuery = NonNullable<
  paths['/v1/operator/support-requests']['get']['parameters']['query']
>;
export type SupportRequestCategory = OperatorSupportRequest['category'];

export const SUPPORT_REQUEST_CATEGORIES: readonly SupportRequestCategory[] = [
  'question',
  'problem',
  'billing',
  'other',
];

export const operatorSupportRequestsApi = {
  async list(
    query: OperatorSupportRequestQuery = {},
    signal?: AbortSignal,
  ): Promise<OperatorSupportRequestList> {
    const { data } = await operatorHttp().GET('/v1/operator/support-requests', {
      params: { query },
      signal,
    });
    return data as OperatorSupportRequestList;
  },
};

/** The page's filters as the address keeps them: an organisation, one category, and UTC days (both inclusive). */
export interface SupportRequestsView {
  organisation: string;
  category: '' | SupportRequestCategory;
  from: string;
  to: string;
}

export const EMPTY_SUPPORT_REQUESTS_VIEW: SupportRequestsView = {
  organisation: '',
  category: '',
  from: '',
  to: '',
};

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Reads the filters from the address; values that cannot be right are dropped. */
export function supportRequestsViewFromParams(params: {
  get(name: string): string | null;
}): SupportRequestsView {
  const organisation = params.get('organisation') ?? '';
  const category = params.get('category') ?? '';
  const from = params.get('from') ?? '';
  const to = params.get('to') ?? '';
  return {
    organisation: UUID.test(organisation) ? organisation : '',
    category: (SUPPORT_REQUEST_CATEGORIES as readonly string[]).includes(category)
      ? (category as SupportRequestCategory)
      : '',
    from: DAY.test(from) ? from : '',
    to: DAY.test(to) ? to : '',
  };
}

/** The address (query string) of a view; empty filters are left out. */
export function supportRequestsParamsFromView(view: SupportRequestsView): URLSearchParams {
  const params = new URLSearchParams();
  for (const key of ['organisation', 'category', 'from', 'to'] as const) {
    if (view[key]) params.set(key, view[key]);
  }
  return params;
}

/** The filters of `GET /v1/operator/support-requests`. */
export function supportRequestsQuery(view: SupportRequestsView): OperatorSupportRequestQuery {
  const q: OperatorSupportRequestQuery = {};
  if (view.organisation) q.organisation_id = view.organisation;
  if (view.category) q.category = [view.category];
  if (view.from) q.from = view.from;
  if (view.to) q.to = view.to;
  return q;
}

export const hasSupportRequestFilters = (view: SupportRequestsView): boolean =>
  (['organisation', 'category', 'from', 'to'] as const).some((key) => view[key] !== '');
