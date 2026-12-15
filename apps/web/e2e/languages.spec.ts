import type { Page, TestInfo } from '@playwright/test';
import { MOCK_OPERATOR } from '../src/mocks/fixtures';
import { violations } from './axe';
import { expect, gotoApp, settled, test } from './fixtures';
import { importAt, loadApp } from './w3-helpers';

/**
 * ED-87: language and regional format against the mock API: the organisation's (Settings > Organisation), a person's
 * own (Account > Security) changing how dates and numbers are shown, the sign-in page's language list, the operator's
 * Languages page, and an import that starts from the organisation's format with its preview.
 */

/** Review screenshots (1280 wide, light and dark) when `PW_SHOTS_DIR` is set; nothing otherwise. */
async function shot(page: Page, info: TestInfo, name: string): Promise<void> {
  const dir = process.env.PW_SHOTS_DIR;
  if (!dir) return;
  const scheme = info.project.use.colorScheme === 'dark' ? 'dark' : 'light';
  await page.setViewportSize({ width: 1280, height: 900 });
  for (const mode of [scheme, scheme === 'dark' ? 'light' : 'dark'] as const) {
    await page.emulateMedia({ colorScheme: mode });
    await settled(page);
    await page.screenshot({ path: `${dir}/${name}-${mode}.png` });
  }
  await page.emulateMedia({ colorScheme: scheme });
}

test.describe('language and regional format', () => {
  test("an Administrator sets the organisation's date and number format; it is kept", async ({
    page,
  }, info) => {
    await gotoApp(page, '/settings/organisation');
    const format = page.getByRole('combobox', { name: /^Date and number format/ });
    await expect(format).toHaveValue('English (United States)');
    await expect(page.getByRole('combobox', { name: /^Language/ })).toContainText('English');
    await settled(page);
    expect(await violations(page)).toEqual([]);
    await format.fill('germany');
    await expect(page.getByRole('option', { name: /German \(Germany\)/ })).toContainText(
      '15.12.2026 · 1.234,50',
    );
    await shot(page, info, 'org-format-picker');
    await page.getByRole('option', { name: /German \(Germany\)/ }).click();
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText('Organisation saved').first()).toBeVisible();
    await page.reload();
    await expect(page.getByRole('combobox', { name: /^Date and number format/ })).toHaveValue(
      'German (Germany)',
    );
    await page.getByTestId('org-language').scrollIntoViewIfNeeded();
    await shot(page, info, 'org-language');
  });

  test('a person chooses their own format: the page writes numbers and dates their way', async ({
    page,
  }, info) => {
    await gotoApp(page, '/account/security');
    const section = page.getByTestId('account-language');
    await expect(section).toBeVisible();
    await expect(section.getByRole('combobox', { name: /^Date and number format/ })).toHaveValue(
      'Same as the organisation (English (United States))',
    );
    await expect(page.getByTestId('account-language-now')).toContainText('12/15/2026, 1,234.50');
    await settled(page);
    expect(await violations(page)).toEqual([]);
    await section.scrollIntoViewIfNeeded();
    await shot(page, info, 'account-language');
    await section.getByRole('combobox', { name: /^Date and number format/ }).fill('India');
    await page.getByRole('option', { name: /English \(India\)/ }).click();
    await page.getByRole('button', { name: 'Save language and format' }).click();
    await expect(page.getByText('Language and format saved').first()).toBeVisible();
    await expect(page.getByTestId('account-language-now')).toContainText('15/12/2026, 1,234.50');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  });

  test.describe('before sign-in', () => {
    test.use({ session: 'none' });

    test('the sign-in page has a language list next to the theme switch', async ({
      page,
    }, info) => {
      await page.goto('/login');
      const picker = page.getByRole('combobox', { name: 'Language' });
      await expect(picker).toContainText('English');
      await expect(page.locator('html')).toHaveAttribute('lang', 'en');
      await settled(page);
      expect(await violations(page)).toEqual([]);
      await picker.click();
      await expect(page.getByRole('option')).toHaveText(['English']);
      await shot(page, info, 'sign-in-language');
      await page.keyboard.press('Escape');
    });

    test("the operator's Languages page: switching German on offers it everywhere", async ({
      page,
    }, info) => {
      await page.goto('/operator/login');
      await page.getByLabel(/^Email/).fill(MOCK_OPERATOR.email);
      await page.getByLabel(/^Password/).fill(MOCK_OPERATOR.password);
      await page.getByLabel(/^Authenticator code/).fill(MOCK_OPERATOR.code);
      await page.getByRole('button', { name: 'Sign in' }).click();
      await expect(page.getByRole('heading', { level: 1, name: 'Organisations' })).toBeVisible();
      await page.getByRole('link', { name: 'Languages' }).click();
      await expect(page.getByRole('heading', { level: 1, name: 'Languages' })).toBeVisible();
      await expect(page.getByRole('table', { name: 'Languages' }).getByRole('row')).toHaveCount(7);
      await settled(page);
      expect(await violations(page)).toEqual([]);
      await page.getByRole('checkbox', { name: 'Offer German' }).click();
      await expect(page.getByText('German updated').first()).toBeVisible();
      await expect(page.getByRole('checkbox', { name: 'Offer German' })).toBeChecked();
      await shot(page, info, 'operator-languages');

      await page.goto('/login');
      const picker = page.getByRole('combobox', { name: 'Language' });
      await picker.click();
      await expect(page.getByRole('option')).toHaveText(['English', 'Deutsch (beta)']);
      await page.getByRole('option', { name: 'Deutsch (beta)' }).click();
      // no German texts in this build yet: the page says German, the words stay English
      await expect(page.locator('html')).toHaveAttribute('lang', 'de');
      await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible();
      await page.reload();
      await expect(page.locator('html')).toHaveAttribute('lang', 'de');
    });
  });

  test("an import starts from the organisation's format and previews how the file reads", async ({
    page,
  }, info) => {
    await loadApp(page);
    const { id } = await importAt(page, 'uploaded', {
      // analysed, its columns matched by the suggestion, the mapping not saved yet
      csv: [
        'Serial Number,Asset ID,Category,Purchase date,Purchase cost',
        '5CG0901,DT-0901,Chromebook,03/04/2026,"1,234.50"',
        '5CG0902,DT-0902,Chromebook,05/06/2026,99',
      ].join('\n'),
    });
    await page.goto(`/imports/job?id=${id}`);
    const preview = page.getByTestId('import-format-preview');
    await expect(preview).toContainText('03/04/2026 is read as March 4, 2026');
    await expect(page.getByTestId('import-formats-origin')).toContainText(
      'English (United States)',
    );
    await page.getByRole('combobox', { name: 'Dates in the file are written' }).click();
    await page.getByRole('option', { name: 'Day/month/year (24/11/2026)' }).click();
    await expect(preview).toContainText('03/04/2026 is read as April 3, 2026');
    await settled(page);
    expect(await violations(page)).toEqual([]);
    await preview.scrollIntoViewIfNeeded();
    await shot(page, info, 'import-formats');
  });
});
