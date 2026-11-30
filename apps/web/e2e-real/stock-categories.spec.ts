import { expect, test, type Locator, type Page } from '@playwright/test';
import { runId, signInAsOwner } from './support';

/**
 * Categories of accessories and consumables (0.2.14) against the REAL stack, no mock. One signed-in
 * story on the seeded Acme tenant, in order: Settings > Categories creates an accessory category ->
 * a new accessory in it -> a new consumable whose category is created from its form with
 * "New category" -> both are listed on Stock, and both categories in Settings with their kind.
 *
 * Names carry a per-run suffix, so the suite can run again on the same database.
 */
const id = runId();
const ACCESSORY_CATEGORY = `E2E Headsets ${id}`;
const CONSUMABLE_CATEGORY = `E2E Toner ${id}`;
const ACCESSORY = `E2E Headset ${id}`;
const CONSUMABLE = `E2E Toner 26A ${id}`;

test.describe.configure({ mode: 'serial' });

let page: Page;

test.beforeAll(async ({ browser }) => {
  page = await (await browser.newContext()).newPage();
});
test.afterAll(async () => {
  await page.context().close();
});

/** A Radix select inside `scope`: open it and pick the option. */
async function choose(scope: Locator, label: RegExp | string, option: string) {
  await scope.getByRole('combobox', { name: label }).click();
  await page.getByRole('option', { name: option, exact: true }).click();
}

test('signs in and creates an accessory category in Settings > Categories', async () => {
  await signInAsOwner(page);
  await page.goto('/settings/categories');
  await page.getByRole('button', { name: 'New category' }).click();
  const dialog = page.getByRole('dialog', { name: 'New category' });
  await choose(dialog, /^Kind/, 'Accessory');
  await expect(dialog.getByLabel('Tag prefix')).toHaveCount(0);
  await dialog.getByLabel(/^Name/).fill(ACCESSORY_CATEGORY);
  await dialog.getByRole('button', { name: 'Create category' }).click();
  await expect(dialog).toBeHidden();
  const row = page.getByRole('row', { name: new RegExp(ACCESSORY_CATEGORY) });
  await expect(row).toContainText('Accessory');
  await expect(row.getByRole('link')).toHaveCount(0);
});

test('creates an accessory in that category', async () => {
  await page.goto('/stock');
  await page.getByRole('button', { name: 'New accessory' }).click();
  const form = page.getByRole('dialog', { name: 'New accessory' });
  await form.getByRole('textbox', { name: /^Name/ }).fill(ACCESSORY);
  await choose(form, /^Category/, ACCESSORY_CATEGORY);
  await form.getByRole('spinbutton', { name: /^Total quantity/ }).fill('6');
  await form.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(page).toHaveURL(/\/stock\/view\/?\?kind=accessory&id=/);
  await expect(page.getByRole('heading', { level: 1, name: ACCESSORY })).toBeVisible();
  await expect(page.getByText(ACCESSORY_CATEGORY).first()).toBeVisible();
});

test('creates a consumable whose category is made with New category in its form', async () => {
  await page.goto('/stock?kind=consumable');
  await page.getByRole('button', { name: 'New consumable' }).click();
  const form = page.getByRole('dialog', { name: 'New consumable' });
  await form.getByRole('textbox', { name: /^Name/ }).fill(CONSUMABLE);
  await form.getByRole('button', { name: 'New category' }).click();
  const small = page.getByRole('dialog', { name: 'New consumable category' });
  await small.getByLabel(/^Name/).fill(CONSUMABLE_CATEGORY);
  await small.getByRole('button', { name: 'Create category' }).click();
  await expect(small).toBeHidden();
  await expect(form.getByRole('combobox', { name: /^Category/ })).toHaveText(CONSUMABLE_CATEGORY);
  await form.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(page).toHaveURL(/\/stock\/view\/?\?kind=consumable&id=/);
  await expect(page.getByRole('heading', { level: 1, name: CONSUMABLE })).toBeVisible();
});

test('both items are listed on Stock and both categories in Settings with their kind', async () => {
  await page.goto('/stock');
  await page.getByRole('searchbox', { name: 'Search' }).fill(ACCESSORY);
  await expect(page.getByRole('row', { name: new RegExp(ACCESSORY) })).toBeVisible();
  await page.goto('/stock?kind=consumable');
  await page.getByRole('searchbox', { name: 'Search' }).fill(CONSUMABLE);
  await expect(page.getByRole('row', { name: new RegExp(CONSUMABLE) })).toBeVisible();

  await page.goto('/settings/categories');
  await expect(page.getByRole('row', { name: new RegExp(ACCESSORY_CATEGORY) })).toContainText(
    'Accessory',
  );
  await expect(page.getByRole('row', { name: new RegExp(CONSUMABLE_CATEGORY) })).toContainText(
    'Consumable',
  );
});
