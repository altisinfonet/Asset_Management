import type { TypedClient } from '@assettracker/api-client';
import { t } from '@/i18n';
import { isLabelCode, knownTag, shownCode } from './label-names';
import type { DraftAction } from './outbox';
import type {
  CompleteBody,
  ListKey,
  Stocktake,
  StocktakeItem,
  StocktakeVariance,
} from './stocktake';
import { LIST_RESULTS } from './stocktake';

/**
 * The stocktake calls of the phone (M3-STK-02) over the stocktake API of M3-STK-01: the sessions
 * (`GET /v1/stocktakes`), one session and its variance, its items a page at a time, the saved asset
 * filters a stocktake can start from; and the drafts the retry queue sends (start, scan, mark, flag,
 * complete, cancel), each with the key made when the person acted. Every call carries the phone's bearer token:
 * `stocktake:read` / `stocktake:manage`, the location scope and RLS apply as on the web.
 *
 * All the writes of one stocktake share the queue's `assetId` `stocktake:<id>` and are sent strictly in
 * order (`inOrder`): a scan never overtakes an earlier one and the completion waits for every scan.
 */

/** The page size of the item lists (the API allows 200). */
export const ITEM_PAGE = 50;

export function stocktakeKey(id: string): string {
  return `stocktake:${id}`;
}

/** The sessions of one group: in progress (open, in progress) or completed (completed, cancelled). */
export async function listStocktakes(
  api: TypedClient,
  group: 'active' | 'closed',
): Promise<Stocktake[]> {
  const { data } = await api.GET('/v1/stocktakes', {
    params: {
      query: {
        status: group === 'active' ? ['open', 'in_progress'] : ['completed', 'cancelled'],
        limit: group === 'active' ? 50 : 20,
      } as never,
    },
  });
  return data?.data ?? [];
}

export async function getStocktake(api: TypedClient, id: string): Promise<Stocktake> {
  const { data } = await api.GET('/v1/stocktakes/{id}', { params: { path: { id } } });
  return data!;
}

export async function getVariance(api: TypedClient, id: string): Promise<StocktakeVariance> {
  const { data } = await api.GET('/v1/stocktakes/{id}/variance', { params: { path: { id } } });
  return data!;
}

/** One page of a session's list (by asset tag), and the cursor of the next page. */
export async function listItems(
  api: TypedClient,
  id: string,
  list: ListKey,
  cursor: string | null = null,
  limit = ITEM_PAGE,
): Promise<{ items: StocktakeItem[]; next: string | null }> {
  const { data } = await api.GET('/v1/stocktakes/{id}/items', {
    params: {
      path: { id },
      query: {
        result: LIST_RESULTS[list],
        limit,
        ...(cursor ? { cursor } : {}),
      } as never,
    },
  });
  return { items: data?.data ?? [], next: data?.page.next_cursor ?? null };
}

export interface SavedFilter {
  id: string;
  name: string;
  shared: boolean;
}

/** The asset list's saved views the person may use (their own and the shared ones). */
export async function listSavedFilters(api: TypedClient): Promise<SavedFilter[]> {
  const { data } = await api.GET('/v1/saved-views', {
    params: { query: { resource: 'assets', scope: 'all', limit: 100 } as never },
  });
  return (data?.data ?? []).map((v) => ({ id: v.id, name: v.name, shared: v.is_shared }));
}

// ---- the queue's drafts -------------------------------------------------------------------------------

export interface StartChoices {
  name?: string;
  locationId?: string | null;
  locationName?: string | null;
  includeSublocations?: boolean;
  savedViewId?: string | null;
  savedViewName?: string | null;
}

/** The body of `POST /v1/stocktakes` (a place with or without what is below it, or a saved filter). */
export function startBody(c: StartChoices): Record<string, unknown> {
  return {
    ...(c.name?.trim() ? { name: c.name.trim() } : {}),
    ...(c.locationId
      ? { location_id: c.locationId, include_sublocations: c.includeSublocations !== false }
      : {}),
    ...(c.savedViewId ? { saved_view_id: c.savedViewId } : {}),
  };
}

export function startDraft(c: StartChoices, key: string): DraftAction {
  const what = c.name?.trim() || c.locationName || c.savedViewName;
  return {
    kind: 'stocktake-start',
    // Each start is its own line of the queue (it has no id yet).
    assetId: `stocktake:new:${key}`,
    assetTag: what || t('stocktakes.start.title'),
    labelCode: null,
    summary: what ? t('stocktakes.queue.start', { what }) : t('stocktakes.queue.startUnnamed'),
    body: startBody(c),
    key,
    ifMatch: null,
    photos: [],
    inOrder: true,
  };
}

/** One scanned code (`POST .../scans`, the key made at the scan). */
export function scanDraft(args: {
  stocktakeId: string;
  stocktakeName: string;
  code: string;
  key: string;
}): DraftAction {
  return {
    kind: 'stocktake-scan',
    ref: args.stocktakeId,
    assetId: stocktakeKey(args.stocktakeId),
    // A label code is not shown (B.51): its tag if an answer told it, else "the scanned label".
    assetTag: isLabelCode(args.code) ? (knownTag(args.code) ?? '') : args.code,
    labelCode: null,
    summary: t('stocktakes.queue.scan', {
      code: shownCode(args.code),
      stocktake: args.stocktakeName,
    }),
    body: { code: args.code },
    key: args.key,
    ifMatch: null,
    photos: [],
    inOrder: true,
  };
}

/** Found / Missing by hand, or back to not counted (`POST .../items/{item}/mark`). */
export function markDraft(args: {
  stocktakeId: string;
  stocktakeName: string;
  item: Pick<StocktakeItem, 'id' | 'asset_tag' | 'code'>;
  result: 'found' | 'missing' | 'pending';
  key: string;
}): DraftAction {
  const tag = args.item.asset_tag ?? args.item.code ?? t('stocktakes.queue.anAsset');
  const summaryKey = {
    found: 'stocktakes.queue.markFound',
    missing: 'stocktakes.queue.markMissing',
    pending: 'stocktakes.queue.markPending',
  } as const;
  return {
    kind: 'stocktake-mark',
    ref: args.stocktakeId,
    ref2: args.item.id,
    assetId: stocktakeKey(args.stocktakeId),
    assetTag: tag,
    labelCode: null,
    summary: t(summaryKey[args.result], { tag, stocktake: args.stocktakeName }),
    body: { result: args.result },
    key: args.key,
    ifMatch: null,
    photos: [],
    inOrder: true,
  };
}

/**
 * Flag for review, or clear the flag (`POST .../items/{item}/flag`, ED-54): sent when the person chose
 * Flag (or chose something else for a flagged item), with the key made then.
 */
export function flagDraft(args: {
  stocktakeId: string;
  stocktakeName: string;
  item: Pick<StocktakeItem, 'id' | 'asset_tag' | 'code'>;
  flagged: boolean;
  key: string;
}): DraftAction {
  const tag = args.item.asset_tag ?? args.item.code ?? t('stocktakes.queue.anAsset');
  return {
    kind: 'stocktake-flag',
    ref: args.stocktakeId,
    ref2: args.item.id,
    assetId: stocktakeKey(args.stocktakeId),
    assetTag: tag,
    labelCode: null,
    summary: t(args.flagged ? 'stocktakes.queue.flag' : 'stocktakes.queue.clearFlag', {
      tag,
      stocktake: args.stocktakeName,
    }),
    body: { flagged: args.flagged },
    key: args.key,
    ifMatch: null,
    photos: [],
    inOrder: true,
  };
}

/** Submit (`POST .../complete`, the key made when Submit was pressed). */
export function completeDraft(args: {
  stocktakeId: string;
  stocktakeName: string;
  body: CompleteBody;
  key: string;
}): DraftAction {
  return {
    kind: 'stocktake-complete',
    ref: args.stocktakeId,
    assetId: stocktakeKey(args.stocktakeId),
    assetTag: args.stocktakeName,
    labelCode: null,
    summary: t('stocktakes.queue.complete', { stocktake: args.stocktakeName }),
    body: args.body as Record<string, unknown>,
    key: args.key,
    ifMatch: null,
    photos: [],
    inOrder: true,
  };
}

export function cancelDraft(args: {
  stocktakeId: string;
  stocktakeName: string;
  key: string;
}): DraftAction {
  return {
    kind: 'stocktake-cancel',
    ref: args.stocktakeId,
    assetId: stocktakeKey(args.stocktakeId),
    assetTag: args.stocktakeName,
    labelCode: null,
    summary: t('stocktakes.queue.cancel', { stocktake: args.stocktakeName }),
    body: {},
    key: args.key,
    ifMatch: null,
    photos: [],
    inOrder: true,
  };
}
