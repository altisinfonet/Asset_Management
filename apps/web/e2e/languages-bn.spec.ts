import type { Page } from '@playwright/test';
import { LANGUAGES } from '@assettracker/schemas';
import { MOCK_ACCOUNTS } from '../src/mocks/fixtures';
import { assetId, expect, gotoApp, settled, test } from './fixtures';

/**
 * ED-106: the Bengali catalogue (`src/i18n/locales/bn.json`) once the operator switched Bengali on (beta) and a person
 * chose it with the Indian Bengali regional format. Bengali is written with Latin digits (0-9) everywhere in the
 * product, never with ০-৯. Review screenshots (1280 wide, light) when `PW_SHOTS_DIR` is set; nothing otherwise.
 * Needs the real `bn.json`, so it runs once the four parts of the catalogue are joined.
 */
const BENGALI_DIGITS = /[০-৯]/;
const BENGALI_LETTERS = /[অ-হ]/;

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env.PW_SHOTS_DIR;
  if (!dir) return;
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.emulateMedia({ colorScheme: 'light' });
  await settled(page);
  await page.screenshot({ path: `${dir}/bn-${name}.png` });
}

/** The mock's language state (src/mocks/language-handlers.ts): Bengali switched on as beta; `person` reads Bengali. */
async function bengaliOn(page: Page, person?: string): Promise<void> {
  const switches = Object.fromEntries(
    LANGUAGES.map((l) => [
      l.code,
      { available: l.code === 'en' || l.code === 'bn', beta: l.code !== 'en', updated_at: null },
    ]),
  );
  const people = person ? { [person.toLowerCase()]: { language: 'bn', locale: 'bn-IN' } } : {};
  await page.addInitScript(
    (state) => {
      localStorage.setItem('at-mock-languages', JSON.stringify(state));
    },
    { switches, organisations: {}, people },
  );
}

test.describe('Bengali (beta)', () => {
  test('a person who reads Bengali sees the app in Bengali, with Latin digits', async ({
    page,
  }) => {
    await bengaliOn(page, MOCK_ACCOUNTS.owner);
    await gotoApp(page, '/assets');
    await expect(page.locator('html')).toHaveAttribute('lang', 'bn');
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
    await expect(page.getByRole('heading', { level: 1 }).first()).toHaveText(BENGALI_LETTERS);
    await settled(page);
    const list = await page.locator('main').innerText();
    // the asset list's date column (a year in Latin digits) and no Bengali digit anywhere
    expect(list).toMatch(/\b20\d\d\b/);
    expect(list).not.toMatch(BENGALI_DIGITS);
    await shot(page, 'assets');

    await gotoApp(page, `/assets/view?id=${assetId(5)}`);
    await settled(page);
    expect(await page.locator('main').innerText()).not.toMatch(BENGALI_DIGITS);
    await shot(page, 'asset');
  });

  test.describe('before sign-in', () => {
    test.use({ session: 'none' });

    test('the sign-in page offers বাংলা (beta) and switches to it', async ({ page }) => {
      await bengaliOn(page);
      await page.goto('/login');
      const picker = page.getByRole('combobox', { name: 'Language' });
      await picker.click();
      await expect(page.getByRole('option')).toHaveText(['English', 'বাংলা (beta)']);
      await page.getByRole('option', { name: 'বাংলা (beta)' }).click();
      await expect(page.locator('html')).toHaveAttribute('lang', 'bn');
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(BENGALI_LETTERS);
      await shot(page, 'sign-in');
    });
  });
});
