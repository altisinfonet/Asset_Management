'use client';

import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/lib/auth/auth-context';
import { repairsApi, type Repair } from './api';
import { OPEN_STATUSES } from './helpers';

/**
 * Whether an asset has a repair that is still open (`open` or `in_progress`), from its repair summary
 * (the same query, and so the same cache entry, as the totals on the asset's Repairs tab). `known`
 * is false until the answer is in and for roles without `repair:read`: nobody can say "no repair is
 * logged" without being able to look.
 */
export function useAssetHasOpenRepair(assetId: string | undefined): {
  known: boolean;
  hasOpen: boolean;
} {
  const { can } = useAuth();
  const enabled = !!assetId && can('repair:read');
  const summary = useQuery({
    queryKey: ['repairs', 'summary', assetId],
    queryFn: () => repairsApi.summary(assetId!),
    enabled,
  });
  return {
    known: enabled && summary.isSuccess,
    hasOpen: (summary.data?.open_count ?? 0) > 0,
  };
}

/** Pages of the open-repair list read for a bulk check-out (200 each), at most. */
const OPEN_REPAIR_PAGES = 10;

/**
 * The newest open repair (`open` or `in_progress`) of each of `assetIds` (AT-014, ED-67 amendment):
 * the check-out dialog warns with it and never blocks. One asset reads `GET /v1/repairs?asset_id=`;
 * a selection reads the organisation's open repairs (few, as a rule) and keeps the selected assets'.
 */
export async function loadOpenRepairs(assetIds: readonly string[]): Promise<Map<string, Repair>> {
  const open = new Map<string, Repair>();
  const keep = (repair: Repair) => {
    const known = open.get(repair.asset_id);
    if (!known || (repair.reported_at ?? '') > (known.reported_at ?? '')) {
      open.set(repair.asset_id, repair);
    }
  };
  if (assetIds.length === 1) {
    const page = await repairsApi.list({
      asset_id: assetIds[0]!,
      status: OPEN_STATUSES,
      sort: ['-reported_at'],
      limit: 1,
    });
    page.data.forEach(keep);
    return open;
  }
  const wanted = new Set(assetIds);
  let next: string | undefined;
  for (let i = 0; i < OPEN_REPAIR_PAGES; i++) {
    const page = await repairsApi.list({
      status: OPEN_STATUSES,
      sort: ['-reported_at'],
      limit: 200,
      ...(next ? { cursor: next } : {}),
    });
    page.data.filter((r) => wanted.has(r.asset_id)).forEach(keep);
    if (!page.page.has_more || !page.page.next_cursor) break;
    next = page.page.next_cursor;
  }
  return open;
}

/**
 * The open repairs of the assets, by asset id. Nothing is read without `repair:read`, and a failed
 * read shows no warning: the check-out is allowed either way (only an In-repair status blocks it).
 */
export function useOpenRepairs(assetIds: readonly string[]): Map<string, Repair> {
  const { can } = useAuth();
  const ids = [...assetIds].sort();
  const query = useQuery({
    queryKey: ['repairs', 'open-of', ids],
    queryFn: () => loadOpenRepairs(ids),
    enabled: ids.length > 0 && can('repair:read'),
    retry: false,
  });
  return query.data ?? new Map<string, Repair>();
}
