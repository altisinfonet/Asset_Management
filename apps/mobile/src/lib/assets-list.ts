import type { components, TypedClient } from '@assettracker/api-client';
import { t } from '@/i18n';

export type ListedAsset = components['schemas']['Asset'];

/**
 * The Assets tab (0.3.6, ED-55): the assets in the person's scope through the existing list,
 * `GET /v1/assets` (the server applies the tenant, the role and the location scope), newest change
 * first, 25 a page with the cursor, `q` for the search. The filter chips are list filters the web
 * uses too, so each one's count matches the Home tiles (ED-55).
 */
export type AssetFilter = 'all' | 'ready' | 'out' | 'overdue' | 'repair';

export const ASSET_FILTERS: ReadonlyArray<{ key: AssetFilter; readonly label: string }> = [
  // getters: the label is read in the language of the moment, never frozen at import (0.8.0)
  {
    key: 'all',
    get label() {
      return t('assets.filter.all');
    },
  },
  {
    key: 'ready',
    get label() {
      return t('assets.filter.ready');
    },
  },
  {
    key: 'out',
    get label() {
      return t('assets.filter.out');
    },
  },
  {
    key: 'overdue',
    get label() {
      return t('assets.filter.overdue');
    },
  },
  {
    key: 'repair',
    get label() {
      return t('assets.filter.repair');
    },
  },
];

export const PAGE_SIZE = 25;

/** The list query of a filter (the same filters as the Home counts of `GET /v1/assets/summary`). */
export function filterQuery(filter: AssetFilter): Record<string, unknown> {
  switch (filter) {
    case 'ready':
      return { state_type: ['deployable'] };
    case 'out':
      return { assigned: true };
    case 'overdue':
      return { overdue: true };
    case 'repair':
      return { state_type: ['undeployable'] };
    default:
      return {};
  }
}

export interface AssetPage {
  items: ListedAsset[];
  next: string | null;
}

/** One page of the list; throws on a network error or an error answer (the screen says so). */
export async function fetchAssets(
  api: TypedClient,
  { q, filter, cursor }: { q: string; filter: AssetFilter; cursor?: string | null },
): Promise<AssetPage> {
  const query = {
    limit: PAGE_SIZE,
    sort: ['-updated_at'],
    ...(q.trim() ? { q: q.trim() } : {}),
    ...(cursor ? { cursor } : {}),
    ...filterQuery(filter),
  };
  // filterQuery uses the list's own query names (state_type, assigned, overdue); the cast keeps it one object.
  const { data, error } = await api.GET('/v1/assets', {
    params: { query: query as { limit: number } },
  });
  if (error || !data) throw new Error('assets-unavailable');
  return { items: data.data, next: data.page.has_more ? data.page.next_cursor : null };
}

/** Adds a page to what is shown, without an asset twice (a change while paging can move one). */
export function mergePages(shown: ListedAsset[], more: ListedAsset[]): ListedAsset[] {
  const seen = new Set(shown.map((a) => a.id));
  return [...shown, ...more.filter((a) => !seen.has(a.id))];
}
