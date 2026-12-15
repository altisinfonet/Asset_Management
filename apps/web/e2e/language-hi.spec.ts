import type { Page } from '@playwright/test';
import { LANGUAGES } from '@assettracker/schemas';
import { MOCK_ACCOUNTS } from '../src/mocks/fixtures';
import { assetId, expect, gotoApp, settled, test } from './fixtures';

/**
 * Step 2 of the international plan (plan decision 37): the Hindi texts (`src/i18n/locales/hi.json`) against the mock
 * API, with Hindi switched on (as beta) the way the operator would. Review screenshots (1280 wide, light) go to
 * `PW_SHOTS_DIR` when it is set.
 */

/** The mock's language state (`src/mocks/language-handlers.ts`): Hindi offered; `person` reads Hindi. */
async function hindiOn(page: Page, person?: string): Promise<void> {
  await page.addInitScript(
    ({ codes, person }) => {
      try {
        if (window.localStorage.getItem('at-mock-languages')) return;
        const switches = Object.fromEntries(
          codes.map((code) => [
            code,
            { available: code === 'en' || code === 'hi', beta: code !== 'en', updated_at: null },
          ]),
        );
        const people = person ? { [person]: { language: 'hi', locale: 'en-IN' } } : {};
        window.localStorage.setItem(
          'at-mock-languages',
          JSON.stringify({ switches, organisations: {}, people }),
        );
        if (!person) window.localStorage.setItem('assettracker.language', 'hi');
      } catch {
        // storage unavailable
      }
    },
    { codes: LANGUAGES.map((l) => l.code), person: person?.toLowerCase() },
  );
}

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env.PW_SHOTS_DIR;
  if (!dir) return;
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.emulateMedia({ colorScheme: 'light' });
  await settled(page);
  await page.screenshot({ path: `${dir}/hi-${name}.png`, fullPage: true });
}

test.describe('Hindi (beta)', () => {
  test('a person who reads Hindi sees the app in Hindi', async ({ page }) => {
    await hindiOn(page, MOCK_ACCOUNTS.owner);
    await gotoApp(page, '/');
    await expect(page.locator('html')).toHaveAttribute('lang', 'hi');
    await expect(page.getByRole('heading', { level: 1, name: 'डैशबोर्ड' })).toBeVisible();
    await shot(page, 'dashboard');

    await gotoApp(page, '/assets');
    await expect(page.getByRole('heading', { level: 1, name: 'एसेट' })).toBeVisible();
    await shot(page, 'assets');

    await gotoApp(page, `/assets/view?id=${assetId(124)}`);
    await expect(page.locator('html')).toHaveAttribute('lang', 'hi');
    await shot(page, 'asset');

    await gotoApp(page, '/settings/organisation');
    await expect(page.getByRole('heading', { level: 2, name: 'संगठन' })).toBeVisible();
    await shot(page, 'organisation');

    await gotoApp(page, '/settings/plan');
    await expect(page.getByRole('heading', { name: 'प्लान और बिलिंग' }).first()).toBeVisible();
    await shot(page, 'plan');
  });

  test.describe('before sign-in', () => {
    test.use({ session: 'none' });

    test('the sign-in page in Hindi, offered as beta', async ({ page }) => {
      await hindiOn(page);
      await page.goto('/login');
      await expect(page.locator('html')).toHaveAttribute('lang', 'hi');
      await expect(page.getByRole('heading', { level: 1, name: 'साइन इन' })).toBeVisible();
      await shot(page, 'sign-in');
    });
  });
});
