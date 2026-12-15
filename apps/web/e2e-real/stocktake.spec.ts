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
let siteId = '';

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
  siteId = site.json.id;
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

// ---- ED-54: an asset registered in the room and checked out to a person, found there -------------

const roomC = { id: '', name: `Stock room C ${id}` };
const holderName = `Julie Dahl ${id}`;
const heldName = `Held device ${id}`;
const heldStocktake = `Held stocktake ${id}`;
let held = { id: '', tag: '' };
let heldStocktakeId = '';

test('a checked-out asset found in its own room reads as checked out, found here: holder, no Move', async () => {
  const room = await api<{ id: string }>(page, 'POST', '/v1/locations', {
    name: roomC.name,
    kind: 'room',
    parent_id: siteId,
  });
  expect(room.status).toBe(201);
  roomC.id = room.json.id;
  const category = (
    await api<{ data: Array<{ id: string }> }>(page, 'GET', '/v1/categories?kind=asset&limit=1')
  ).json.data[0]!.id;
  const made = await api<{ id: string; asset_tag: string }>(page, 'POST', '/v1/assets', {
    category_id: category,
    name: heldName,
    location_id: roomC.id,
  });
  expect(made.status).toBe(201);
  held = { id: made.json.id, tag: made.json.asset_tag };
  const person = await api<{ id: string }>(page, 'POST', '/v1/people', {
    display_name: holderName,
  });
  expect(person.status).toBe(201);
  const out = await api(page, 'POST', `/v1/assets/${held.id}/checkout`, {
    person_id: person.json.id,
    expected_return: '2099-01-15',
  });
  expect(out.status).toBe(201);

  const started = await api<{ id: string; counts: { expected: number } }>(
    page,
    'POST',
    '/v1/stocktakes',
    { location_id: roomC.id, name: heldStocktake },
  );
  expect(started.status).toBe(201);
  // checked out to a person: not on the shelf list
  expect(started.json.counts.expected).toBe(0);
  heldStocktakeId = started.json.id;

  await page.goto(`/stocktakes/view?id=${heldStocktakeId}`);
  const field = page.getByRole('textbox', { name: 'Scan or type tag to confirm' });
  await field.fill(held.tag);
  await field.press('Enter');
  const result = page.getByTestId('stocktake-scan-result');
  await expect(result).toContainText(`Checked out, found here: ${held.tag}`);
  await expect(result).toContainText(`checked out to ${holderName}`);

  const tab = page.getByRole('tab', { name: /Checked out, found here/ });
  await expect(tab).toContainText('1');
  await tab.click();
  const row = page.getByRole('row', { name: new RegExp(held.tag) });
  // the organisation's regional format (en-IN for organisations from before 0.8.0, ED-87)
  await expect(row).toContainText(`Checked out to ${holderName}, due 15 Jan 2099`);
  await expect(row).toContainText(roomC.name);
  await page.getByRole('combobox', { name: `When finishing, ${held.tag}` }).click();
  await expect(page.getByRole('option', { name: 'Check in here' })).toBeVisible();
  await expect(page.getByRole('option', { name: /Move here/ })).toHaveCount(0);
  await page.getByRole('option', { name: 'Check in here' }).click();

  const item = await api<{
    data: Array<{ unexpected_reason: string; checked_out: { holder_name: string } | null }>;
  }>(page, 'GET', `/v1/stocktakes/${heldStocktakeId}/items?checked_out=true`);
  expect(item.json.data).toHaveLength(1);
  expect(item.json.data[0]).toMatchObject({
    unexpected_reason: 'checked_out',
    checked_out: { holder_name: holderName },
  });
});

test('flags the item for review from the web and clears the flag', async () => {
  await page.getByRole('button', { name: `Flag ${held.tag} for review` }).click();
  await expect(page.getByRole('button', { name: `Unflag ${held.tag}` })).toBeVisible();
  await expect(page.getByRole('row', { name: new RegExp(held.tag) })).toContainText('Flagged');
  await expect(page.getByRole('tab', { name: /Flagged/ })).toContainText('1');
  const flagged = await api<{ data: Array<{ flagged: boolean; flagged_by_name: string | null }> }>(
    page,
    'GET',
    `/v1/stocktakes/${heldStocktakeId}/items?flagged=true`,
  );
  expect(flagged.json.data).toHaveLength(1);
  expect(flagged.json.data[0]!.flagged).toBe(true);
  await page.getByRole('button', { name: `Unflag ${held.tag}` }).click();
  await expect(page.getByRole('button', { name: `Flag ${held.tag} for review` })).toBeVisible();
  await expect(page.getByRole('tab', { name: /Flagged/ })).toContainText('0');
  const s = await api<{ counts: { flagged: number } }>(
    page,
    'GET',
    `/v1/stocktakes/${heldStocktakeId}`,
  );
  expect(s.json.counts.flagged).toBe(0);
});

test('finishes with Check in here: the asset is checked in at the room, its history says so', async () => {
  await page.getByRole('button', { name: 'Finish stocktake...' }).click();
  const finish = page.getByRole('dialog', { name: `Finish ${heldStocktake}` });
  await expect(finish.getByTestId('finish-plan')).toContainText('move 0, check in 1');
  await finish.getByRole('button', { name: 'Complete stocktake' }).click();
  await expect(finish.getByTestId('finish-result')).toContainText('1 applied, 0 failed');
  await finish.getByRole('button', { name: 'Close' }).last().click();
  await expect(page.getByTestId('stocktake-resolutions')).toContainText('1 checked in');

  const variance = await api<{ resolutions: Record<string, number> }>(
    page,
    'GET',
    `/v1/stocktakes/${heldStocktakeId}/variance`,
  );
  expect(variance.json.resolutions).toMatchObject({ checked_in: 1, moved: 0, failed: 0 });
  const asset = await api<{ location_id: string; current_assignment: unknown }>(
    page,
    'GET',
    `/v1/assets/${held.id}`,
  );
  expect(asset.json.current_assignment).toBeNull();
  expect(asset.json.location_id).toBe(roomC.id);
  const history = await api<{
    data: Array<{ event_type: string; payload: Record<string, unknown> }>;
  }>(page, 'GET', `/v1/assets/${held.id}/history?limit=20`);
  const checkIn = history.json.data.find((e) => e.event_type === 'checked_in');
  expect(JSON.stringify(checkIn?.payload ?? {})).toContain(heldStocktake);

  await page.goto(`/assets/view?id=${held.id}&tab=history`);
  await expect(page.getByText(/Checked in/).first()).toBeVisible();
});
