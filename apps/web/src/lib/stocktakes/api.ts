import type { components, operations } from '@assettracker/api-client';
import { getApi } from '@/lib/api';
import type { Page } from '@/lib/registry/types';

/**
 * Stocktakes (M3-STK-01 / M3-STK-03) over the generated client: start one (a place, a saved filter
 * or a category), read it with its counts and variance, list its items, count by scanning or by
 * hand, flag items for review, and close it (complete with resolutions, or cancel).
 */
type S = components['schemas'];
export type Stocktake = S['Stocktake'];
export type StocktakeStatus = Stocktake['status'];
export type StocktakeCounts = S['StocktakeCounts'];
export type StocktakeCreate = S['StocktakeCreate'];
export type StocktakeItem = S['StocktakeItem'];
export type ItemResult = StocktakeItem['result'];
export type StocktakeScanResult = S['StocktakeScanResult'];
export type StocktakeMarkResult = S['StocktakeMarkResult'];
export type StocktakeVariance = S['StocktakeVariance'];
export type StocktakeCompleteRequest = S['StocktakeCompleteRequest'];
export type StocktakeCompleteResult = S['StocktakeCompleteResult'];
export type Resolution = NonNullable<StocktakeItem['resolution']>;
export type MarkResult = S['StocktakeItemMark']['result'];
export type UnexpectedReason = NonNullable<StocktakeItem['unexpected_reason']>;
export type CheckedOutHolder = NonNullable<StocktakeItem['checked_out']>;

type Query<K extends keyof operations> = operations[K]['parameters'] extends {
  query?: infer Q;
}
  ? Q
  : never;
export type StocktakeQuery = Query<'listStocktakes'>;
export type ItemQuery = NonNullable<Query<'listStocktakeItems'>>;

/** Who may see stocktakes, and who may start, count and close them (ED-51: never a Viewer). */
export const STOCKTAKE_READ = 'stocktake:read';
export const STOCKTAKE_MANAGE = 'stocktake:manage';
/** Marking lost and moving change assets: completing with them needs this too (an Auditor ignores). */
export const ASSET_UPDATE = 'asset:update';
/** "Check in here" (ED-54) checks a checked-out asset in through the custody service: it needs this. */
export const ASSET_CHECKIN = 'asset:checkin';

const http = () => getApi().http;

export const stocktakesApi = {
  async list(query: StocktakeQuery = {}): Promise<Page<Stocktake>> {
    const { data } = await http().GET('/v1/stocktakes', { params: { query } });
    return data as Page<Stocktake>;
  },
  async get(id: string): Promise<Stocktake> {
    const { data } = await http().GET('/v1/stocktakes/{id}', { params: { path: { id } } });
    return data as Stocktake;
  },
  async create(body: StocktakeCreate): Promise<Stocktake> {
    const { data } = await http().POST('/v1/stocktakes', { body });
    return data as Stocktake;
  },
  async variance(id: string): Promise<StocktakeVariance> {
    const { data } = await http().GET('/v1/stocktakes/{id}/variance', {
      params: { path: { id } },
    });
    return data as StocktakeVariance;
  },
  async items(id: string, query: ItemQuery = {}): Promise<Page<StocktakeItem>> {
    const { data } = await http().GET('/v1/stocktakes/{id}/items', {
      params: { path: { id }, query },
    });
    return data as Page<StocktakeItem>;
  },
  /** Every item of a query, page by page (the finish dialog needs the whole variance). */
  async allItems(id: string, query: ItemQuery = {}, maxPages = 50): Promise<StocktakeItem[]> {
    const items: StocktakeItem[] = [];
    let cursor: string | undefined;
    for (let n = 0; n < maxPages; n += 1) {
      const page = await stocktakesApi.items(id, { ...query, limit: 200, cursor });
      items.push(...page.data);
      if (!page.page.has_more || !page.page.next_cursor) break;
      cursor = page.page.next_cursor;
    }
    return items;
  },
  /** One scan; the key is fresh per scan so a resent scan (lost answer) is not counted twice. */
  async scan(
    id: string,
    body: { code: string; location_id?: string },
    idempotencyKey: string,
  ): Promise<StocktakeScanResult> {
    const { data } = await http().POST('/v1/stocktakes/{id}/scans', {
      params: { path: { id }, header: { 'Idempotency-Key': idempotencyKey } },
      body,
    });
    return data as StocktakeScanResult;
  },
  async mark(id: string, itemId: string, result: MarkResult): Promise<StocktakeMarkResult> {
    const { data } = await http().POST('/v1/stocktakes/{id}/items/{item_id}/mark', {
      params: { path: { id, item_id: itemId } },
      body: { result },
    });
    return data as StocktakeMarkResult;
  },
  /** Flag an item for review, or clear the flag (any item of an open stocktake). */
  async flag(id: string, itemId: string, flagged: boolean): Promise<StocktakeMarkResult> {
    const { data } = await http().POST('/v1/stocktakes/{id}/items/{item_id}/flag', {
      params: { path: { id, item_id: itemId } },
      body: { flagged },
    });
    return data as StocktakeMarkResult;
  },
  async complete(
    id: string,
    body: StocktakeCompleteRequest,
    idempotencyKey: string,
  ): Promise<StocktakeCompleteResult> {
    // no `If-Match`: other phones keep counting while the page is open, and the key makes a resend safe
    const { data } = await http().POST('/v1/stocktakes/{id}/complete', {
      params: { path: { id }, header: { 'Idempotency-Key': idempotencyKey } },
      body,
    });
    return data as StocktakeCompleteResult;
  },
  async cancel(id: string, note?: string): Promise<Stocktake> {
    const { data } = await http().POST('/v1/stocktakes/{id}/cancel', {
      params: { path: { id } },
      body: note ? { note } : {},
    });
    return data as Stocktake;
  },
};
