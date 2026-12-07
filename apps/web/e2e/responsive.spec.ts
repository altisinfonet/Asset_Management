import type { Page } from '@playwright/test';
import { violations } from './axe';
import { expect, settled, test } from './fixtures';
import { api, loadApp } from './w3-helpers';
import { ROOM_101, startStocktake } from './stocktake-helpers';

/**
 * Layout on phones and tablets (external bug report 2026-12-04, AT-007, AT-037 to AT-042, AT-045,
 * AT-047, AT-048): the main screens never scroll sideways at phone and tablet widths, even with a
 * 200-character asset name, and each reported problem has its own check.
 */

/** 200 characters with no space after the first words, the worst case for a table cell or a title. */
const LONG_NAME = `Lenovo ThinkPad 日本語 ĄŁ Ünï ${'x'.repeat(200)}`.slice(0, 200);

interface LongAsset {
  id: string;
  asset_tag: string;
}

/** An asset with the 200-character name, in the last location (so `/assets?location=` lists it). */
async function longAsset(page: Page): Promise<LongAsset & { locationId: string }> {
  const categories = await api<{ data: Array<{ id: string }> }>(
    page,
    'GET',
    '/v1/categories?kind=asset&limit=50',
  );
  const locations = await api<{ data: Array<{ id: string }> }>(
    page,
    'GET',
    '/v1/locations?limit=50',
  );
  const locationId = locations.json.data[locations.json.data.length - 1]!.id;
  // the first category whose required custom fields are none
  for (const category of categories.json.data) {
    const created = await api<LongAsset>(page, 'POST', '/v1/assets', {
      name: LONG_NAME,
      category_id: category.id,
      location_id: locationId,
    });
    if (created.status === 201) return { ...created.json, locationId };
  }
  throw new Error('no category accepts an asset without custom fields');
}

async function pageOverflow(page: Page): Promise<number> {
  return page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
}

const SIZES = [
  { name: 'phone 360', width: 360, height: 740 },
  { name: 'phone 390', width: 390, height: 844 },
  { name: 'tablet 768', width: 768, height: 1024 },
  { name: 'tablet 1024', width: 1024, height: 768 },
] as const;

for (const size of SIZES) {
  test.describe(`no sideways page scroll at ${size.name}`, () => {
    test.use({ viewport: { width: size.width, height: size.height } });

    test('main screens, the notifications drawer and the new accessory dialog', async ({
      page,
    }) => {
      test.slow();
      await loadApp(page);
      const asset = await longAsset(page);
      const stocktake = await startStocktake(page, 'Responsive count', ROOM_101);
      const screens: Array<[string, string]> = [
        ['dashboard', '/'],
        ['assets list with the long name', `/assets?location=${asset.locationId}`],
        ['asset detail with the long name', `/assets/view?id=${asset.id}`],
        ['stock', '/stock'],
        ['repairs', '/repairs'],
        ['stocktakes', '/stocktakes'],
        ['one stocktake', `/stocktakes/view?id=${stocktake.id}`],
        ['loaner desk', '/loaners/desk'],
        ['imports', '/imports'],
        ['people', '/people'],
        ['locations', '/locations'],
      ];
      for (const [name, url] of screens) {
        await page.goto(url);
        await expect(page.locator('main#main')).toBeVisible();
        await expect(page.locator('main h1').first()).toBeVisible();
        await settled(page);
        expect(await pageOverflow(page), `${name} scrolls sideways`).toBeLessThanOrEqual(0);
      }

      await page.goto('/');
      await page.getByRole('button', { name: /^Notifications/ }).click();
      const drawer = page.getByRole('dialog', { name: 'Notifications' });
      await expect(drawer.getByTestId('notification-list')).toBeVisible();
      await expect(drawer).toBeInViewport({ ratio: 1 });
      expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
      await page.keyboard.press('Escape');

      await page.goto('/stock');
      await page.getByRole('button', { name: 'New accessory' }).first().click();
      const dialog = page.getByRole('dialog', { name: 'New accessory' });
      // the whole dialog is inside the window (its body scrolls)
      await expect(dialog).toBeInViewport({ ratio: 1 });
    });
  });
}

test.describe('AT-007: a long asset name', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test('ends in an ellipsis in the list, with the whole name as its tooltip', async ({ page }) => {
    await loadApp(page);
    const asset = await longAsset(page);
    await page.goto(`/assets?location=${asset.locationId}`);
    const table = page.getByRole('grid', { name: 'Assets' });
    const row = table.getByRole('row').filter({ hasText: asset.asset_tag });
    const name = row.getByTitle(LONG_NAME);
    await expect(name).toBeVisible();
    const width = await name.evaluate((el) => el.getBoundingClientRect().width);
    // 20rem at the 14px root font
    expect(width).toBeLessThanOrEqual(281);
    expect(await name.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
    // the columns after it are still on the screen
    await expect(table.getByRole('columnheader', { name: 'Status' })).toBeInViewport({ ratio: 1 });
  });

  test('wraps in the asset page title instead of widening the page', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await loadApp(page);
    const asset = await longAsset(page);
    await page.goto(`/assets/view?id=${asset.id}`);
    const title = page.getByRole('heading', { level: 1, name: LONG_NAME });
    await expect(title).toBeVisible();
    expect((await title.boundingBox())!.width).toBeLessThanOrEqual(390);
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
  });
});

test.describe('on a phone (390 px)', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('AT-037: the asset filters fold behind a Filters button, rows on the first screen', async ({
    page,
  }) => {
    await page.goto('/assets');
    const table = page.getByRole('grid', { name: 'Assets' });
    await expect(table.getByRole('row').nth(1)).toBeVisible();
    await expect(page.getByRole('searchbox', { name: 'Search' })).toBeVisible();
    const status = page.getByRole('combobox', { name: 'Status' });
    await expect(status).toBeHidden();
    // the first row starts on the first screen, without scrolling
    expect((await table.getByRole('row').nth(1).boundingBox())!.y).toBeLessThan(844);
    // the table has no height of its own: the page is the one vertical scroll
    const region = page.getByRole('region', { name: 'Assets' });
    expect(await region.evaluate((el) => getComputedStyle(el).maxHeight)).toBe('none');

    // its name says when some filters are on, so it is found by what it controls
    const toggle = page.locator('button[aria-controls="asset-filters"]');
    await expect(toggle).toHaveAccessibleName('Filters');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(status).toBeVisible();
    await expect(page.getByRole('checkbox', { name: 'Overdue only' })).toBeVisible();
    await page.getByRole('checkbox', { name: 'Overdue only' }).check();
    await toggle.click();
    await expect(status).toBeHidden();
    // closed, it still says that filters are on
    await expect(page.getByRole('button', { name: 'Filters (some on)' })).toBeVisible();
  });

  test('AT-038: the Check out buttons of the stock list stay on the screen', async ({ page }) => {
    await page.goto('/stock');
    const table = page.locator('table[aria-label="Accessories"]');
    await expect(table.getByRole('row').nth(1)).toBeVisible();
    await settled(page);
    // the table is wider than the phone and scrolls inside its box...
    const region = page.getByRole('region', { name: 'Accessories' });
    expect(await region.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
    // ...but the trailing action column is pinned to its end edge
    const checkOut = table.getByRole('button', { name: /^Check out / }).first();
    await checkOut.scrollIntoViewIfNeeded();
    await page.evaluate(() => window.scrollTo(0, window.scrollY));
    await expect(checkOut).toBeInViewport({ ratio: 1 });
    await region.evaluate((el) => (el.scrollLeft = el.scrollWidth));
    await expect(checkOut).toBeInViewport({ ratio: 1 });
    await region.evaluate((el) => (el.scrollLeft = 0));
    await expect(checkOut).toBeInViewport({ ratio: 1 });
  });

  test('AT-039: the repairs table header stays under the top bar when the page scrolls', async ({
    page,
  }) => {
    // a phone on its side (the report's window was about 640 x 350 at its zoom)
    await page.setViewportSize({ width: 640, height: 360 });
    await page.goto('/repairs');
    const table = page.locator('main table').first();
    await expect(table.getByRole('row').nth(1)).toBeVisible();
    await settled(page);
    // scroll the page so the table header passes under the top bar
    await page.evaluate(() => {
      const top = document.querySelector('table')!.getBoundingClientRect().top + window.scrollY;
      // the header row 30px from the top of the window, so half of it is under the top bar
      window.scrollTo(0, top - 30);
    });
    const onTop = await page.evaluate(() => {
      const header = document.querySelector('header')!;
      const bottom = header.getBoundingClientRect().bottom;
      const hits = [40, 150, 300].map((x) => document.elementFromPoint(x, bottom - 4));
      return hits.every((el) => !!el && header.contains(el));
    });
    expect(onTop, 'something covers the top bar').toBe(true);
  });

  test('AT-042: several notifications fit in the drawer at once', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: /^Notifications/ }).click();
    const list = page.getByTestId('notification-list');
    await expect(list).toBeVisible();
    const whole = await list.evaluate(
      (ul) =>
        [...ul.children].filter((li) => {
          const box = li.getBoundingClientRect();
          return box.top >= 0 && box.bottom <= window.innerHeight;
        }).length,
    );
    expect(whole).toBeGreaterThanOrEqual(4);
  });

  test('AT-042: a phone on its side still shows more than one notification', async ({ page }) => {
    await page.setViewportSize({ width: 740, height: 360 });
    await page.goto('/');
    await page.getByRole('button', { name: /^Notifications/ }).click();
    const list = page.getByTestId('notification-list');
    await expect(list).toBeVisible();
    const whole = await list.evaluate(
      (ul) =>
        [...ul.children].filter((li) => {
          const box = li.getBoundingClientRect();
          return box.top >= 0 && box.bottom <= window.innerHeight;
        }).length,
    );
    expect(whole).toBeGreaterThanOrEqual(2);
  });

  test('AT-048: the loaner desk hints fit their fields', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto('/loaners/desk');
    const device = page.getByRole('textbox', { name: 'Device' });
    await expect(device).toBeVisible();
    const fit = await device.evaluate((input: HTMLInputElement) => {
      const style = getComputedStyle(input, '::placeholder');
      const probe = document.createElement('span');
      probe.style.font = style.font;
      probe.style.whiteSpace = 'pre';
      probe.style.position = 'absolute';
      probe.textContent = input.placeholder;
      document.body.append(probe);
      const text = probe.getBoundingClientRect().width;
      probe.remove();
      const own = getComputedStyle(input);
      const room = input.clientWidth - parseFloat(own.paddingLeft) - parseFloat(own.paddingRight);
      return { text, room, family: style.fontFamily };
    });
    // the hint is prose in the UI face (the mono face is for the typed tag)
    expect(fit.family).not.toMatch(/mono/i);
    expect(fit.text).toBeLessThanOrEqual(fit.room);
  });
});

test.describe('on a phone (360 px)', () => {
  test.use({ viewport: { width: 360, height: 740 } });

  test('AT-040: the stocktake tabs keep their labels on one line and scroll sideways', async ({
    page,
  }) => {
    await loadApp(page);
    const stocktake = await startStocktake(page, 'Phone tabs', ROOM_101);
    await page.goto(`/stocktakes/view?id=${stocktake.id}`);
    const tablist = page.getByRole('tablist');
    await expect(tablist.getByRole('tab', { name: /Checked out, found here/ })).toBeAttached();
    const measured = await tablist.evaluate((list) => ({
      scrolls: list.scrollWidth > list.clientWidth,
      heights: [...list.querySelectorAll('[role="tab"]')].map(
        (tab) => tab.getBoundingClientRect().height,
      ),
    }));
    expect(measured.scrolls).toBe(true);
    for (const height of measured.heights) expect(height).toBeLessThanOrEqual(40);
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
  });

  test('AT-047: the top bar shows the page name whole, after a back arrow', async ({ page }) => {
    await page.goto('/assets/new');
    const crumbs = page.getByRole('navigation', { name: 'Breadcrumbs' });
    const back = crumbs.getByRole('link', { name: 'Back to Assets' });
    await expect(back).toBeVisible();
    const current = crumbs.locator('[aria-current="page"]');
    await expect(current).toHaveText('New asset');
    await expect(current).toBeVisible();
    expect(await current.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    // the parent crumb gave way to the arrow
    await expect(crumbs.getByRole('link', { name: 'Assets', exact: true })).toBeHidden();
    await back.click();
    await expect(page.getByRole('heading', { level: 1, name: 'Assets' })).toBeVisible();
  });

  test('AT-047: on a phone the theme moves into the user menu', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Theme' })).toBeHidden();
    await page.getByRole('button', { name: 'User menu' }).click();
    await page.getByRole('menuitemradio', { name: 'Dark' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  });
});

test.describe('AT-041: the sidebar at tablet widths', () => {
  test('is the 56px rail from 1024 to 1279 px, the user can open it there', async ({ page }) => {
    await page.setViewportSize({ width: 1100, height: 800 });
    await page.goto('/');
    const aside = page.locator('aside');
    await expect(page.getByRole('button', { name: 'Expand sidebar' })).toBeVisible();
    expect((await aside.boundingBox())!.width).toBeCloseTo(56, 0);
    await page.getByRole('button', { name: 'Expand sidebar' }).click();
    expect((await aside.boundingBox())!.width).toBeCloseTo(232, 0);
    // the tablet choice is kept, and does not change the desktop one
    await page.reload();
    await expect(page.getByRole('button', { name: 'Collapse sidebar' })).toBeVisible();
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(page.getByRole('button', { name: 'Collapse sidebar' })).toBeVisible();
    expect((await aside.boundingBox())!.width).toBeCloseTo(232, 0);
  });

  test('a desktop window keeps the full sidebar; below 1024 px it is the drawer', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');
    expect((await page.locator('aside').boundingBox())!.width).toBeCloseTo(232, 0);
    await page.setViewportSize({ width: 1279, height: 800 });
    await expect(page.getByRole('button', { name: 'Expand sidebar' })).toBeVisible();
    await page.setViewportSize({ width: 900, height: 800 });
    await expect(page.locator('aside')).toBeHidden();
    await expect(page.getByRole('button', { name: 'Open navigation' })).toBeVisible();
  });
});

test.describe('AT-045: a long dialog on a short window', () => {
  test.use({ viewport: { width: 1280, height: 600 } });

  test('keeps its title and close button in view while the form scrolls', async ({ page }) => {
    await page.goto('/stock');
    await page.getByRole('button', { name: 'New accessory' }).first().click();
    const dialog = page.getByRole('dialog', { name: 'New accessory' });
    const title = dialog.getByRole('heading', { name: 'New accessory' });
    const close = dialog.getByRole('button', { name: 'Close' });
    await expect(title).toBeInViewport({ ratio: 1 });
    await expect(close).toBeInViewport({ ratio: 1 });
    // the dialog is inside the window, its body scrolls
    await expect(dialog).toBeInViewport({ ratio: 1 });
    const box = (await dialog.boundingBox())!;
    await dialog.getByRole('button', { name: 'Create' }).scrollIntoViewIfNeeded();
    await expect(dialog.getByRole('button', { name: 'Create' })).toBeInViewport();
    await expect(title).toBeInViewport({ ratio: 1 });
    await expect(close).toBeInViewport({ ratio: 1 });
    const titleBox = (await title.boundingBox())!;
    expect(titleBox.y).toBeGreaterThanOrEqual(box.y);
  });
});

test.describe('axe on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });
  for (const scheme of ['light', 'dark'] as const) {
    test(`${scheme}: assets with the filters open, the stock list, the new accessory dialog`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.goto('/assets');
      await expect(
        page.getByRole('grid', { name: 'Assets' }).getByRole('row').nth(1),
      ).toBeVisible();
      await page.getByRole('button', { name: 'Filters', exact: true }).click();
      await settled(page);
      expect(await violations(page)).toEqual([]);
      await page.goto('/stock');
      await expect(
        page.locator('table[aria-label="Accessories"]').getByRole('row').nth(1),
      ).toBeVisible();
      await settled(page);
      expect(await violations(page)).toEqual([]);
      await page.getByRole('button', { name: 'New accessory' }).first().click();
      const dialog = page.getByRole('dialog', { name: 'New accessory' });
      await expect(dialog).toBeVisible();
      // contrast is measured once the dialog has faded in
      await dialog.evaluate((el) =>
        Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)),
      );
      expect(await violations(page)).toEqual([]);
    });
  }
});
