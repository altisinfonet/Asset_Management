import type { Page } from '@playwright/test';
import { uid } from '../src/mocks/registry-fixtures';
import { expect } from './fixtures';
import { api, loadApp } from './w3-helpers';

/** Helpers of the stocktake specs (M3-STK-03): the mock API lives in the page, so set-up goes through it. */
export const ROOM_101 = uid('location', 3);
export const ROOM_204 = uid('location', 4);

/** Tags of ready assets of one room that nobody holds: a stocktake of the room expects them. */
export async function shelfTags(page: Page, locationId: string, count = 6): Promise<string[]> {
  const res = await api<{ data: Array<{ asset_tag: string }> }>(
    page,
    'GET',
    `/v1/assets?location_id=${locationId}&include_sublocations=false&state_type=deployable&assigned=false&sort=asset_tag&limit=${count}`,
  );
  expect(res.status).toBe(200);
  return res.json.data.map((a) => a.asset_tag);
}

export interface StocktakeRef {
  id: string;
  name: string;
}

/** A stocktake of a place started through the API (the app must be loaded). */
export async function startStocktake(
  page: Page,
  name: string,
  locationId = ROOM_101,
): Promise<StocktakeRef> {
  const res = await api<StocktakeRef>(page, 'POST', '/v1/stocktakes', {
    location_id: locationId,
    name,
  });
  expect(res.status).toBe(201);
  return res.json;
}

/** One scan through the API. */
export async function scan(page: Page, id: string, code: string): Promise<void> {
  const res = await api(page, 'POST', `/v1/stocktakes/${id}/scans`, { code });
  expect(res.status).toBe(200);
}

/** Loads the app and opens one stocktake page. */
export async function openStocktake(page: Page, id: string, tab?: string): Promise<void> {
  await page.goto(`/stocktakes/view?id=${id}${tab ? `&tab=${tab}` : ''}`);
  await expect(page.getByTestId('stocktake-counts')).toBeVisible();
}

export { api, loadApp };
