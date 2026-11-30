import { expect, test, type Locator, type Page } from '@playwright/test';
import { api, runId, signInAsOwner } from './support';

/**
 * Model stock and receiving (M2-REG-04, ED-42) against the REAL stack, no mock. One signed-in story
 * on the seeded Acme tenant, in order: a model of this run (so its counts start known) -> its row on
 * the Models tab of Stock -> receive 3 units with a serial number per line -> "3 assets created" ->
 * the print-labels dialog for exactly these 3 assets (the batch filter `receipt_id`) -> the asset
 * list of the receipt -> the Models tab counts the 3 units in Total and In stock.
 *
 * Names and serials carry a per-run suffix, so the suite can run again on the same database.
 */
const id = runId();
const MODEL = `E2E Model ${id}`;
const SERIALS = [1, 2, 3].map((n) => `E2E-${id}-${n}`);

test.describe.configure({ mode: 'serial' });

let page: Page;
let modelId = '';
let before = { total: 0, inStock: 0 };

interface Page_<T> {
  data: T[];
  page: { next_cursor: string | null; has_more: boolean; total?: number };
}

/** The Models tab searched down to this run's model; returns its row. */
async function modelRow(p: Page) {
  await p.goto('/stock?kind=model');
  await expect(p.getByRole('tab', { name: 'Models' })).toHaveAttribute('aria-selected', 'true');
  await p.getByRole('searchbox', { name: 'Search' }).fill(MODEL);
  const row = p.getByRole('row', { name: new RegExp(MODEL) });
  await expect(row).toBeVisible();
  return row;
}

const count = async (row: Locator, key: 'total' | 'in_stock') =>
  Number(await row.getByTestId(`count-${key}`).innerText());

test.beforeAll(async ({ browser }) => {
  page = await (await browser.newContext()).newPage();
});
test.afterAll(async () => {
  await page.context().close();
});

test('signs in and creates the model of the run', async () => {
  await signInAsOwner(page);
  const category = (
    await api<Page_<{ id: string }>>(page, 'GET', '/v1/categories?kind=asset&limit=1')
  ).json.data[0]!;
  const created = await api<{ id: string }>(page, 'POST', '/v1/models', {
    name: MODEL,
    category_id: category.id,
    model_number: `MS-${id}`,
  });
  expect(created.status).toBe(201);
  modelId = created.json.id;
});

test('the Models tab shows the model with its counts, each a link to the asset list', async () => {
  const row = await modelRow(page);
  before = { total: await count(row, 'total'), inStock: await count(row, 'in_stock') };
  expect(before).toEqual({ total: 0, inStock: 0 });
  await expect(row.getByTestId('count-in_stock')).toHaveAttribute(
    'href',
    // the production export links with a trailing slash (`/assets/?...`, trailingSlash: true)
    new RegExp(`/assets/?\\?model_id=${modelId}&state_type=deployable`),
  );
  await expect(row.getByRole('link', { name: `Receive units of ${MODEL}` })).toBeVisible();
});

test('receives 3 units of the model, one serial number per line', async () => {
  await page.goto(`/stock/receive?model=${modelId}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Receive units' })).toBeVisible();
  await expect(page.getByRole('combobox', { name: /Model/ })).toHaveValue(new RegExp(MODEL));
  const serials = page.getByRole('textbox', { name: /Serial numbers, one per line/ });
  await serials.click();
  // a scanner: the serial, then Enter (a new line, never a submit)
  for (const serial of SERIALS) {
    await page.keyboard.type(serial);
    await page.keyboard.press('Enter');
  }
  await expect(page.getByTestId('serial-count')).toContainText('3 serial numbers');
  await page.getByLabel('Order number').fill(`PO-${id}`);
  const create = page.getByRole('button', { name: 'Create 3 assets' });
  await expect(create).toBeEnabled();
  await expect(page.getByTestId('serial-problems')).toHaveCount(0);
  await create.click();
  await expect(page.getByRole('heading', { name: '3 assets created' })).toBeVisible();
});

test('prints the labels of exactly these 3 assets, and lists them', async () => {
  await page.getByRole('button', { name: 'Print labels for these assets' }).click();
  const dialog = page.getByRole('dialog', { name: 'Print labels' });
  await expect(dialog.getByTestId('labels-source')).toHaveText('3 assets match the current filter');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();

  await page.getByRole('link', { name: 'View assets' }).click();
  await expect(page).toHaveURL(/\/assets\/?\?receipt_id=/);
  await expect(page.getByTestId('assets-range')).toHaveText('Showing 1-3 of 3');
  await expect(page.getByTestId('receipt-filter')).toBeVisible();
});

test('the Models tab counts the 3 units in Total and In stock', async () => {
  const row = await modelRow(page);
  await expect.poll(() => count(row, 'total')).toBe(before.total + 3);
  expect(await count(row, 'in_stock')).toBe(before.inStock + 3);
  const stock = await api<{ counts: { total: number; in_stock: number } }>(
    page,
    'GET',
    `/v1/models/${modelId}/stock`,
  );
  expect(stock.json.counts).toMatchObject({ total: 3, in_stock: 3 });
});
