import { expect, test, type Page } from '@playwright/test';
import { signInAsOwner } from './support';

/**
 * External bug report of 2026-12-04, web screens (AUDIT B.67), against the real API: what the mock could hide.
 * AT-004: the palette with the API's own search answers (tag as label, name as sublabel; people; accessories through
 * their list). AT-019 / AT-032: a sorted second page survives hard reloads through `serve-static.mjs --proxy`.
 */
test.describe.configure({ mode: 'serial' });

let page: Page;

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  await signInAsOwner(page);
});

test.afterAll(async () => {
  await page.close();
});

async function palette(text: string) {
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+k');
  const dialog = page.getByRole('dialog', { name: 'Command palette' });
  await dialog.getByRole('combobox').fill(text);
  return dialog;
}

test('AT-004: a tag, a person and an accessory are found; an unknown tag is not offered', async () => {
  const first = async <T>(url: string): Promise<T> => {
    const response = await page.request.get(url);
    expect(response.ok()).toBe(true);
    return ((await response.json()) as { data: T[] }).data[0]!;
  };
  const asset = await first<{ id: string; asset_tag: string }>('/v1/assets?limit=1');
  const person = await first<{ id: string; display_name: string }>('/v1/people?limit=1');
  const accessory = await first<{ id: string; name: string }>('/v1/accessories?limit=1');

  await page.goto('/');
  await expect(page.locator('main#main')).toBeVisible();

  let dialog = await palette(asset.asset_tag);
  const hit = dialog.getByRole('option', { name: new RegExp(`^${asset.asset_tag}( |$)`) });
  await expect(hit).toBeVisible();
  await expect(dialog.getByRole('option', { name: /^Open asset/ })).toHaveCount(0);
  await expect(dialog.getByText('No results found.')).toHaveCount(0);

  dialog = await palette('ZZ-NOPE-00001');
  await expect(dialog.getByText('No results found.')).toBeVisible();
  await expect(dialog.getByRole('option', { name: /^Open asset/ })).toHaveCount(0);

  dialog = await palette(person.display_name);
  await expect(
    dialog.getByRole('group', { name: 'People' }).getByRole('option').first(),
  ).toBeVisible();

  dialog = await palette(accessory.name);
  const item = dialog
    .getByRole('group', { name: 'Accessories' })
    .getByRole('option', { name: accessory.name });
  await expect(item.first()).toBeVisible();
  await item.first().click();
  await expect(page).toHaveURL(/\/stock\/view\/?\?kind=accessory&id=/);
});

test('AT-019 / AT-032: a sorted second page survives hard reloads, never "could not check your session"', async () => {
  await page.goto('/assets?sort=asset_tag&page=2');
  const range = page.getByTestId('assets-range');
  await expect(range).toHaveText(/^Showing 51-100 of \d+$/);
  for (let reload = 0; reload < 10; reload += 1) {
    await page.reload({ waitUntil: 'commit' });
    await expect(range).toHaveText(/^Showing 51-100 of \d+$/);
    await expect(page.getByText('We could not check your session')).toHaveCount(0);
  }
  await expect(page.getByRole('columnheader', { name: /Tag/ })).toHaveAttribute(
    'aria-sort',
    'ascending',
  );
});
