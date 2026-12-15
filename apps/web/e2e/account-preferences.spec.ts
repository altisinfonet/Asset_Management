import type { Page, TestInfo } from '@playwright/test';
import { violations } from './axe';
import { expect, gotoApp, settled, test } from './fixtures';

/**
 * 0.8.1: Account > Preferences holds the person's own language and regional format, then their time zone (until
 * 0.8.0 on Account > Security). Security keeps two-step verification, the signed-in devices and Delete my account;
 * an old link to Security's time zone or language section lands on Preferences.
 */

/** Review screenshots (1280 wide, light and dark) when `PW_SHOTS_DIR` is set; nothing otherwise. */
async function shot(page: Page, info: TestInfo, name: string): Promise<void> {
  const dir = process.env.PW_SHOTS_DIR;
  if (!dir) return;
  const scheme = info.project.use.colorScheme === 'dark' ? 'dark' : 'light';
  await page.setViewportSize({ width: 1280, height: 1000 });
  for (const mode of [scheme, scheme === 'dark' ? 'light' : 'dark'] as const) {
    await page.emulateMedia({ colorScheme: mode });
    await settled(page);
    // let the colour transitions of the theme switch finish (review screenshots only)
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${dir}/${name}-${mode}.png`, fullPage: true });
  }
  await page.emulateMedia({ colorScheme: scheme });
}

/** The closed control shows its whole text: nothing cut off at the end. */
async function fullyShown(page: Page, name: RegExp): Promise<boolean> {
  return page
    .getByRole('combobox', { name })
    .evaluate((el) => (el as HTMLInputElement).scrollWidth <= (el as HTMLInputElement).clientWidth);
}

test.describe('Account > Preferences', () => {
  test('the user menu opens Preferences: language and format first, then the time zone', async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await gotoApp(page, '/');
    await page.getByRole('button', { name: 'User menu' }).click();
    await page.getByRole('menuitem', { name: 'Preferences' }).click();
    await expect(page).toHaveURL(/\/account\/preferences\/?$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Preferences' })).toBeVisible();

    const language = page.getByTestId('account-language');
    const zone = page.getByTestId('account-time-zone');
    await expect(language).toBeVisible();
    await expect(zone).toBeVisible();
    const top = async (l: typeof language) => (await l.boundingBox())!.y;
    expect(await top(language)).toBeLessThan(await top(zone));

    const format = language.getByRole('combobox', { name: /^Date and number format/ });
    await expect(format).toHaveValue('Organisation: English (US)');
    expect(await fullyShown(page, /^Date and number format/)).toBe(true);
    await settled(page);
    expect(await violations(page)).toEqual([]);
    await shot(page, info, 'preferences');
  });

  test('Security keeps two-step verification and the devices, without the time zone or language', async ({
    page,
  }, info) => {
    await gotoApp(page, '/account/security');
    await expect(page.getByRole('heading', { name: /^Two-step verification/ })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Signed-in devices' })).toBeVisible();
    await expect(page.getByTestId('account-time-zone')).toHaveCount(0);
    await expect(page.getByTestId('account-language')).toHaveCount(0);
    await shot(page, info, 'security');
  });

  test("an old link to Security's time zone section opens Preferences", async ({ page }) => {
    await gotoApp(page, '/account/security#account-time-zone');
    await expect(page).toHaveURL(/\/account\/preferences\/?#account-time-zone$/);
    await expect(page.getByTestId('account-time-zone')).toBeVisible();
  });

  test('at phone width the date and number format reads in full', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    await gotoApp(page, '/account/preferences');
    await expect(page.getByTestId('account-language')).toBeVisible();
    expect(await fullyShown(page, /^Date and number format/)).toBe(true);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    if (process.env.PW_SHOTS_DIR) {
      await settled(page);
      await page.screenshot({ path: `${process.env.PW_SHOTS_DIR}/preferences-phone.png` });
    }
  });
});
