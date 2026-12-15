import type { Page } from '@playwright/test';
import { LANGUAGES } from '@assettracker/schemas';
import { MOCK_ACCOUNTS } from '../src/mocks/fixtures';
import { violations } from './axe';
import { assetId, expect, gotoApp, settled, test } from './fixtures';

/**
 * German (beta, 0.8.1, step 2 of plan decision 37) against the mock API: the operator has switched German on and the
 * signed-in owner chose German with the German regional format. The screens read German, the page says `lang="de"`,
 * and the long German words fit. Review screenshots (1280 wide, light) go to `PW_SHOTS_DIR` when it is set.
 */

/** The mock's language state (src/mocks/language-handlers.ts): German offered, the owner reading German. */
async function seedGerman(page: Page): Promise<void> {
  const switches = Object.fromEntries(
    LANGUAGES.map((l) => [
      l.code,
      { available: l.code === 'en' || l.code === 'de', beta: l.code !== 'en', updated_at: null },
    ]),
  );
  await page.addInitScript(
    ({ state }) => {
      try {
        if (!window.localStorage.getItem('at-mock-languages'))
          window.localStorage.setItem('at-mock-languages', JSON.stringify(state));
      } catch {
        // storage unavailable
      }
    },
    {
      state: {
        switches,
        organisations: {},
        people: { [MOCK_ACCOUNTS.owner.toLowerCase()]: { language: 'de', locale: 'de-DE' } },
      },
    },
  );
}

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env.PW_SHOTS_DIR;
  if (!dir) return;
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.emulateMedia({ colorScheme: 'light' });
  await settled(page);
  await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
}

test.describe('German (beta)', () => {
  test.beforeEach(async ({ page }) => {
    await seedGerman(page);
    await page.setViewportSize({ width: 1280, height: 900 });
  });

  test('the dashboard and the assets list read German', async ({ page }) => {
    await gotoApp(page, '/');
    await expect(page.locator('html')).toHaveAttribute('lang', 'de');
    await expect(page.getByRole('link', { name: 'Standorte' }).first()).toBeVisible();
    await expect(page.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeVisible();
    await settled(page);
    expect(await violations(page)).toEqual([]);
    await shot(page, 'dashboard');

    await gotoApp(page, '/assets');
    await expect(page.getByRole('heading', { level: 1, name: 'Assets' })).toBeVisible();
    await settled(page);
    expect(await violations(page)).toEqual([]);
    await shot(page, 'assets-list');
  });

  test('an asset page reads German', async ({ page }) => {
    await gotoApp(page, `/assets/view?id=${assetId(124)}`);
    await expect(page.locator('html')).toHaveAttribute('lang', 'de');
    await settled(page);
    expect(await violations(page)).toEqual([]);
    await shot(page, 'asset-page');
  });

  test('Settings > Organisation and Plan and billing read German', async ({ page }) => {
    await gotoApp(page, '/settings/organisation');
    await expect(page.getByRole('heading', { level: 1, name: 'Einstellungen' })).toBeVisible();
    await settled(page);
    expect(await violations(page)).toEqual([]);
    await shot(page, 'settings-organisation');

    await gotoApp(page, '/settings/plan');
    await expect(page.getByRole('heading', { name: 'Tarif und Abrechnung' }).first()).toBeVisible();
    await settled(page);
    expect(await violations(page)).toEqual([]);
    await shot(page, 'plan-and-billing');
  });

  test.describe('before sign-in', () => {
    test.use({ session: 'none' });

    test('the sign-in page in German', async ({ page }) => {
      await page.goto('/login');
      await page.getByRole('combobox', { name: 'Language' }).click();
      await page.getByRole('option', { name: 'Deutsch (beta)' }).click();
      await expect(page.locator('html')).toHaveAttribute('lang', 'de');
      await expect(page.getByRole('heading', { level: 1, name: 'Anmelden' })).toBeVisible();
      await settled(page);
      expect(await violations(page)).toEqual([]);
      await shot(page, 'sign-in');
    });
  });
});
