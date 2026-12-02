import { expect, test, type Page } from '@playwright/test';
import { api, runId, signInAsOwner } from './support';

/**
 * Stocktake against the REAL stack (M3-STK-01 / M3-STK-03): a site with two rooms and four assets is
 * set up through the API (three in room A, one in room B). The web starts a stocktake of room A,
 * scans by typing two of its tags, the tag from room B and an unknown code, marks the third asset
 * missing, then finishes with "mark them lost" and "move them here". The assets' history, the counts
 * and the resolutions agree, and the variance exports as CSV. Every name carries a per-run suffix.
 */
const id = runId();

test.describe.configure({ mode: 'serial' });

let page: Page;
const roomA = { id: '', name: `Stock room A ${id}` };
const roomB = { id: '', name: `Stock room B ${id}` };
const inA: Array<{ id: string; tag: string }> = [];
let stray = { id: '', tag: '' };
const stocktakeName = `Real stocktake ${id}`;
let stocktakeId = '';

test.beforeAll(async ({ browser }) => {
  page = await (await browser.newContext()).newPage();
});
test.afterAll(async () => {
  await page.context().close();
});

test('signs in and sets up two rooms with four assets', async () => {
  await signInAsOwner(page);
  const site = await api<{ id: string }>(page, 'POST', '/v1/locations', {
    name: `Stocktake site ${id}`,
    kind: 'site',
  });
  expect(site.status).toBe(201);
  for (const room of [roomA, roomB]) {
    const made = await api<{ id: string }>(page, 'POST', '/v1/locations', {
      name: room.name,
      kind: 'room',
      parent_id: site.json.id,
    });
    expect(made.status).toBe(201);
    room.id = made.json.id;
  }
  const category = (
    await api<{ data: Array<{ id: string }> }>(page, 'GET', '/v1/categories?kind=asset&limit=1')
  ).json.data[0]!.id;
  const asset = async (name: string, locationId: string) => {
    const made = await api<{ id: string; asset_tag: string }>(page, 'POST', '/v1/assets', {
      category_id: category,
      name,
      location_id: locationId,
    });
    expect(made.status).toBe(201);
    return { id: made.json.id, tag: made.json.asset_tag };
  };
  for (let i = 0; i < 3; i++) inA.push(await asset(`Shelf device ${id} ${i}`, roomA.id));
  stray = await asset(`Wandering device ${id}`, roomB.id);
});

test('starts a stocktake of room A from the web', async () => {
  // a fresh load: the location lookups of the earlier page do not know the new rooms yet
  await page.goto('/');
  await page
    .getByRole('navigation', { name: 'Primary' })
    .getByRole('link', { name: 'Stocktakes' })
    .click();
  await expect(page.getByRole('heading', { level: 1, name: 'Stocktakes' })).toBeVisible();
  await page.getByRole('button', { name: 'New stocktake' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'New stocktake' });
  await dialog.getByRole('combobox', { name: 'Place' }).fill(roomA.name);
  await page.getByRole('option', { name: new RegExp(roomA.name) }).click();
  await dialog.getByLabel('Name').fill(stocktakeName);
  await dialog.getByRole('button', { name: 'Start stocktake' }).click();
  await expect(page).toHaveURL(/\/stocktakes\/view\/?\?id=/);
  stocktakeId = new URL(page.url()).searchParams.get('id')!;
  await expect(page.getByRole('heading', { level: 1, name: stocktakeName })).toBeVisible();
  await expect(page.getByTestId('stocktake-counts')).toContainText('Expected 3');
});

test('scans by typing: two of the room, one from room B, an unknown code; marks one missing', async () => {
  const field = page.getByRole('textbox', { name: 'Scan or type tag to confirm' });
  const result = page.getByTestId('stocktake-scan-result');
  for (const a of inA.slice(0, 2)) {
    await field.fill(a.tag);
    await field.press('Enter');
    await expect(result).toContainText(`Found ${a.tag}`);
  }
  await field.fill(stray.tag);
  await field.press('Enter');
  await expect(result).toContainText(`Not expected here: ${stray.tag}`);
  await expect(result).toContainText(roomB.name);
  const unknown = `NO-SUCH-${id}`;
  await field.fill(unknown);
  await field.press('Enter');
  await expect(result).toContainText(`Unknown code: ${unknown}`);
  // the same tag again changes nothing
  await field.fill(inA[0]!.tag);
  await field.press('Enter');
  await expect(result).toContainText('was already counted');

  await page.getByRole('button', { name: `Mark ${inA[2]!.tag} missing` }).click();
  await expect(page.getByTestId('stocktake-counts')).toContainText('Missing 1');
  await expect(page.getByTestId('stocktake-counts')).toContainText('Found 2');

  const s = await api<{
    status: string;
    progress_percent: number;
    counts: Record<string, number>;
  }>(page, 'GET', `/v1/stocktakes/${stocktakeId}`);
  expect(s.json.status).toBe('in_progress');
  expect(s.json.progress_percent).toBe(100);
  expect(s.json.counts).toMatchObject({
    expected: 3,
    found: 2,
    missing: 1,
    pending: 0,
    unexpected: 1,
    unknown: 1,
  });
});

test('finishes with mark lost and move: the assets change and their history says so', async () => {
  await page.getByRole('button', { name: 'Finish stocktake...' }).click();
  const finish = page.getByRole('dialog', { name: `Finish ${stocktakeName}` });
  await expect(finish.getByTestId('finish-plan')).toContainText('Completing will');
  await finish.getByRole('combobox', { name: 'Missing and not counted assets' }).click();
  await page.getByRole('option', { name: 'Mark them lost' }).click();
  await finish.getByRole('combobox', { name: 'Assets found here that belong elsewhere' }).click();
  await page.getByRole('option', { name: 'Move them here' }).click();
  await expect(finish.getByTestId('finish-plan')).toContainText('mark 1 lost, move 1');
  await finish.getByRole('button', { name: 'Complete stocktake' }).click();
  await expect(finish.getByTestId('finish-result')).toContainText('2 applied, 0 failed');
  await finish.getByRole('button', { name: 'Close' }).last().click();
  await expect(page.getByTestId('stocktake-resolutions')).toContainText('1 marked lost, 1 moved');

  // the real API agrees
  const variance = await api<{ status: string; resolutions: Record<string, number> }>(
    page,
    'GET',
    `/v1/stocktakes/${stocktakeId}/variance`,
  );
  expect(variance.json.status).toBe('completed');
  expect(variance.json.resolutions).toMatchObject({ marked_lost: 1, moved: 1, failed: 0 });
  const moved = await api<{ location_id: string }>(page, 'GET', `/v1/assets/${stray.id}`);
  expect(moved.json.location_id).toBe(roomA.id);

  // the missing asset: marked lost, in its History tab
  await page.goto(`/assets/view?id=${inA[2]!.id}&tab=history`);
  await expect(page.getByText(/Marked lost/).first()).toBeVisible();
  // the asset from room B: moved here
  await page.goto(`/assets/view?id=${stray.id}&tab=history`);
  await expect(
    page.getByText(new RegExp(`Moved from ${roomB.name} to ${roomA.name}`)).first(),
  ).toBeVisible();
});

test('lists it as completed and exports its variance as CSV', async () => {
  await page.goto('/stocktakes');
  await page.getByRole('tab', { name: 'Completed' }).click();
  const row = page.getByRole('row', { name: new RegExp(stocktakeName) });
  await expect(row).toContainText('Completed');
  await row.getByRole('link', { name: stocktakeName }).click();
  await expect(page.getByRole('heading', { level: 1, name: stocktakeName })).toBeVisible();

  await page.getByRole('button', { name: 'Export variance (CSV)' }).click();
  const dialog = page.getByRole('dialog', { name: 'Export to CSV' });
  const download = dialog.getByRole('link', { name: 'Download CSV' });
  await expect(download).toBeVisible({ timeout: 45_000 });
  // missing (marked lost), unexpected (moved) and unknown need attention
  await expect(dialog.getByTestId('export-status')).toContainText('3 rows exported');
  const href = (await download.getAttribute('href'))!;
  const file = await page.request.get(new URL(href, page.url()).toString());
  expect(file.status()).toBe(200);
  const csv = await file.text();
  expect(csv).toContain('asset_tag,asset_name,code,expected,result');
  expect(csv).toContain(inA[2]!.tag);
  expect(csv).toContain(stray.tag);
  expect(csv).toContain(`NO-SUCH-${id}`);
});
