import { violations } from './axe';
import { expect, settled, test } from './fixtures';

/**
 * 0.3.1 (M3-AUTH-01; ED-44): a phone signed in to the mobile app in the Security page's device list,
 * axe in light and dark. Since 0.6.1 Settings > Organisation has no "Connect the mobile app" card (the
 * app has the Cloud address built in, plan decision 32).
 */
test.describe('the mobile app on the web', () => {
  test('Settings > Organisation has no setup QR card', async ({ page }) => {
    await page.goto('/settings/organisation');
    await expect(page.getByRole('heading', { name: 'About', exact: true })).toBeVisible();
    await expect(page.getByText('Connect the mobile app')).toHaveCount(0);
    await expect(page.getByTestId('mobile-app-connect')).toHaveCount(0);
  });

  test('the Security page lists a phone of the mobile app by name and signs it out', async ({
    page,
  }) => {
    await page.goto('/account/security');
    const table = page.getByRole('table', { name: 'Signed-in devices' });
    await expect(table.getByText("Sam's iPhone · Mobile app (iPhone or iPad)")).toBeVisible();
    await page
      .getByRole('button', { name: "Sign out Sam's iPhone · Mobile app (iPhone or iPad)" })
      .click();
    await expect(page.getByText('Device signed out.', { exact: true }).first()).toBeVisible();
    await expect(table.getByText("Sam's iPhone · Mobile app (iPhone or iPad)")).toHaveCount(0);
  });

  for (const scheme of ['light', 'dark'] as const) {
    test(`axe: security page with a phone (${scheme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.goto('/account/security');
      await expect(page.getByText("Sam's iPhone · Mobile app (iPhone or iPad)")).toBeVisible();
      await settled(page);
      expect(await violations(page)).toEqual([]);
    });
  }
});
