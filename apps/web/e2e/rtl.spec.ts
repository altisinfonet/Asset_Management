import type { Page } from '@playwright/test';
import { LANGUAGES } from '@assettracker/schemas';
import arabic from '../src/i18n/locales/ar.json' with { type: 'json' };
import { MOCK_ACCOUNTS, MOCK_OPERATOR } from '../src/mocks/fixtures';
import { violations } from './axe';
import { assetId, expect, gotoApp, settled, test } from './fixtures';
import { readyAsset } from './m2-helpers';

/**
 * Right to left (step 3 of plan decision 37) against the mock API, in Arabic (0.8.2: the real catalogue,
 * `src/i18n/locales/ar.json`). The mock offers `ar` and the owner reads it: `<html dir="rtl">`, the sidebar on the
 * right, the start side of every row on the right. Axe runs on each screen. Review screenshots (1280 and 375 wide,
 * light) go to `PW_SHOTS_DIR` when it is set.
 */

/** An Arabic text of the catalogue (`ar('dashboard.title')`), with `{name}` placeholders filled. */
function ar(key: string, values: Record<string, string> = {}): string {
  const text = key
    .split('.')
    .reduce<unknown>((node, part) => (node as Record<string, unknown>)[part], arabic);
  if (typeof text !== 'string') throw new Error(`no Arabic text ${key}`);
  return text.replace(/\{(\w+)\}/g, (m, name: string) => values[name] ?? m);
}
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The mock's language state (src/mocks/language-handlers.ts): Arabic offered, the owner reading it. */
async function seedArabic(page: Page): Promise<void> {
  const switches = Object.fromEntries(
    LANGUAGES.map((l) => [
      l.code,
      { available: l.code === 'en' || l.code === 'ar', beta: l.code !== 'en', updated_at: null },
    ]),
  );
  await page.addInitScript(
    ({ state }) => {
      try {
        if (!window.localStorage.getItem('at-mock-languages'))
          window.localStorage.setItem('at-mock-languages', JSON.stringify(state));
        // the signed-out pages (sign-in, the operator console) read the language chosen on the sign-in page
        window.localStorage.setItem('assettracker.language', 'ar');
      } catch {
        // storage unavailable
      }
    },
    {
      state: {
        switches,
        organisations: {},
        people: { [MOCK_ACCOUNTS.owner.toLowerCase()]: { language: 'ar', locale: 'ar-AE' } },
      },
    },
  );
}

async function shots(page: Page, name: string): Promise<void> {
  const dir = process.env.PW_SHOTS_DIR;
  if (!dir) return;
  await page.emulateMedia({ colorScheme: 'light' });
  for (const width of [1280, 375]) {
    await page.setViewportSize({ width, height: width > 400 ? 900 : 812 });
    await settled(page);
    await page.screenshot({ path: `${dir}/${name}-${width}.png`, fullPage: true });
  }
  await page.setViewportSize({ width: 1280, height: 900 });
}

async function rtl(page: Page): Promise<void> {
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.locator('html')).toHaveAttribute('lang', 'ar');
}

/** The start side is on the right: `box` sits in the right half of the page. */
async function onTheRight(page: Page, selector: string): Promise<void> {
  const box = await page.locator(selector).first().boundingBox();
  expect(box).not.toBeNull();
  expect(box!.x).toBeGreaterThan(1280 / 2);
}

test.describe('right to left, in Arabic', () => {
  test.beforeEach(async ({ page }) => {
    await seedArabic(page);
    await page.setViewportSize({ width: 1280, height: 900 });
  });

  test('the dashboard and the assets list mirror', async ({ page }) => {
    await gotoApp(page, '/');
    await rtl(page);
    await expect(
      page.getByRole('heading', { level: 1, name: ar('dashboard.title') }),
    ).toBeVisible();
    // the sidebar moves to the right
    await onTheRight(page, `nav[aria-label="${ar('nav.primary')}"]`);
    await settled(page);
    expect(await violations(page)).toEqual([]);
    await shots(page, 'dashboard');

    await gotoApp(page, '/assets');
    await expect(page.getByRole('heading', { level: 1, name: ar('assets.title') })).toBeVisible();
    await settled(page);
    // the first column (sticky) is on the right
    const first = await page.getByRole('columnheader').first().boundingBox();
    const last = await page.getByRole('columnheader').last().boundingBox();
    expect(first!.x).toBeGreaterThan(last!.x);
    expect(await violations(page)).toEqual([]);
    await shots(page, 'assets-list');
  });

  test('an asset page and its check-out dialog mirror', async ({ page }) => {
    await gotoApp(page, `/assets/view?id=${assetId(124)}`);
    await rtl(page);
    await settled(page);
    expect(await violations(page)).toEqual([]);
    await shots(page, 'asset-page');

    const asset = await readyAsset(page);
    await gotoApp(page, `/assets/view?id=${asset.id}`);
    await expect(page.getByTestId('asset-tag')).toHaveText(asset.asset_tag);
    await page.getByRole('button', { name: ar('custody.tabs.checkout'), exact: true }).click();
    // in a right-to-left language the tag in the title is isolated (U+2068 ... U+2069)
    const [before, after] = ar('custody.titles.checkout').split('{tag}');
    const dialog = page.getByRole('dialog', {
      name: new RegExp(`^${escape(before!)}\\W?${escape(asset.asset_tag)}\\W?${escape(after!)}$`),
    });
    await expect(dialog).toBeVisible();
    // the close button sits at the dialog's start-of-reading end: the top left
    const box = await dialog.boundingBox();
    const close = await dialog
      .getByRole('button', { name: ar('common.close') })
      .first()
      .boundingBox();
    expect(close!.x).toBeLessThan(box!.x + box!.width / 2);
    expect(await violations(page)).toEqual([]);
    await shots(page, 'check-out-dialog');
  });

  test('Settings and Plan and billing mirror', async ({ page }) => {
    await gotoApp(page, '/settings/organisation');
    await rtl(page);
    await expect(page.getByRole('heading', { level: 1, name: ar('settings.title') })).toBeVisible();
    // 0.8.2: the groups of the organisation's settings; a group's heading starts on the right
    const region = page.getByRole('heading', {
      level: 3,
      name: ar('organisationEdit.region.heading'),
    });
    await expect(region).toBeVisible();
    const heading = await region.boundingBox();
    const card = await page.getByTestId('org-settings-card').boundingBox();
    expect(heading!.x + heading!.width).toBeGreaterThan(card!.x + card!.width - 40);
    await settled(page);
    expect(await violations(page)).toEqual([]);
    // the "i" button opens its explanation inside the page
    await page.getByRole('button', { name: ar('organisationEdit.region.about') }).click();
    const panel = await page.getByTestId('org-region-about').boundingBox();
    expect(panel!.x).toBeGreaterThanOrEqual(0);
    expect(await violations(page)).toEqual([]);
    await page.keyboard.press('Escape');
    await shots(page, 'settings-organisation');

    await gotoApp(page, '/settings/plan');
    await expect(page.getByRole('heading', { name: ar('plan.title') }).first()).toBeVisible();
    await settled(page);
    expect(await violations(page)).toEqual([]);
    await shots(page, 'plan-and-billing');
  });

  test('Account > Preferences mirrors', async ({ page }) => {
    await gotoApp(page, '/account/preferences');
    await rtl(page);
    await expect(
      page.getByRole('heading', { level: 1, name: ar('accountPreferences.title') }),
    ).toBeVisible();
    await expect(page.getByTestId('preferences-scope')).toContainText(
      ar('accountPreferences.scope'),
    );
    await settled(page);
    expect(await violations(page)).toEqual([]);
    await shots(page, 'account-preferences');
  });

  test.describe('before sign-in', () => {
    test.use({ session: 'none' });

    test('the sign-in page mirrors', async ({ page }) => {
      await page.goto('/login');
      await rtl(page);
      await expect(page.getByRole('heading', { level: 1, name: ar('login.title') })).toBeVisible();
      await settled(page);
      expect(await violations(page)).toEqual([]);
      await shots(page, 'sign-in');
    });

    test('the operator console mirrors', async ({ page }) => {
      await page.goto('/operator/login');
      await rtl(page);
      await page.getByLabel(new RegExp(`^${ar('operator.login.email')}`)).fill(MOCK_OPERATOR.email);
      await page
        .getByLabel(new RegExp(`^${ar('operator.login.password')}`))
        .fill(MOCK_OPERATOR.password);
      await page.getByLabel(new RegExp(`^${ar('operator.login.code')}`)).fill(MOCK_OPERATOR.code);
      await page.getByRole('button', { name: ar('operator.login.submit') }).click();
      await expect(
        page.getByRole('heading', { level: 1, name: ar('operator.organisations.title') }),
      ).toBeVisible();
      await rtl(page);
      await settled(page);
      expect(await violations(page)).toEqual([]);
      await shots(page, 'operator-console');
    });
  });
});
