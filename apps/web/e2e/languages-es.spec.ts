import type { Page } from '@playwright/test';
import { MOCK_ACCOUNTS } from '../src/mocks/fixtures';
import { assetId, expect, gotoApp, settled, test } from './fixtures';

/**
 * Step 2 of plan decision 37: the Spanish catalogue (`src/i18n/locales/es.json`) once the operator switched Spanish on
 * (beta) and a person chose it. Review screenshots (1280 wide, light) when `PW_SHOTS_DIR` is set; nothing otherwise.
 */
async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env.PW_SHOTS_DIR;
  if (!dir) return;
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.emulateMedia({ colorScheme: 'light' });
  await settled(page);
  await page.screenshot({ path: `${dir}/es-${name}.png` });
}

/** The mock's language state (src/mocks/language-handlers.ts): Spanish switched on as beta; `person` reads Spanish. */
async function spanishOn(page: Page, person?: string): Promise<void> {
  await page.addInitScript((email) => {
    const codes = ['en', 'hi', 'es', 'fr', 'de', 'ar', 'bn'];
    const switches = Object.fromEntries(
      codes.map((c) => [
        c,
        { available: c === 'en' || c === 'es', beta: c !== 'en', updated_at: null },
      ]),
    );
    const people = email ? { [email]: { language: 'es', locale: 'es-ES' } } : {};
    localStorage.setItem(
      'at-mock-languages',
      JSON.stringify({ switches, organisations: {}, people }),
    );
  }, person ?? null);
}

test.describe('Spanish (beta)', () => {
  test('a person who reads Spanish sees the app in Spanish', async ({ page }) => {
    await spanishOn(page, MOCK_ACCOUNTS.owner);
    await gotoApp(page, '/');
    await expect(page.locator('html')).toHaveAttribute('lang', 'es');
    await expect(page.getByRole('link', { name: 'Activos', exact: true }).first()).toBeVisible();
    await shot(page, 'dashboard');

    await gotoApp(page, '/assets');
    await expect(page.getByRole('heading', { level: 1, name: 'Activos' })).toBeVisible();
    await shot(page, 'assets');

    await gotoApp(page, `/assets/view?id=${assetId(5)}`);
    await shot(page, 'asset');

    await gotoApp(page, '/settings/organisation');
    await shot(page, 'settings-organisation');

    await gotoApp(page, '/settings/plan');
    await shot(page, 'plan');
  });

  test.describe('before sign-in', () => {
    test.use({ session: 'none' });

    test('the sign-in page offers Español (beta) and switches to it', async ({ page }) => {
      await spanishOn(page);
      await page.goto('/login');
      const picker = page.getByRole('combobox', { name: 'Language' });
      await picker.click();
      await expect(page.getByRole('option')).toHaveText(['English', 'Español (beta)']);
      await page.getByRole('option', { name: 'Español (beta)' }).click();
      await expect(page.locator('html')).toHaveAttribute('lang', 'es');
      await expect(page.getByRole('heading', { level: 1, name: 'Iniciar sesión' })).toBeVisible();
      await shot(page, 'sign-in');
    });
  });
});
