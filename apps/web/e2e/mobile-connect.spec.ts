import { violations } from './axe';
import { expect, settled, test } from './fixtures';

/**
 * 0.3.1 (M3-MOB-03, M3-AUTH-01; ED-44): the setup QR of Settings > Organisation > Connect the mobile
 * app, and a phone signed in to the mobile app in the Security page's device list. axe in light and
 * dark, and no horizontal page scroll on a phone-sized window.
 */
test.describe('connect the mobile app', () => {
  test('shows a setup QR for this server and the organisation, and follows the address field', async ({
    page,
  }) => {
    await page.goto('/settings/organisation');
    const panel = page.getByTestId('mobile-app-connect');
    await expect(panel.getByRole('heading', { name: 'Connect the mobile app' })).toBeVisible();
    const origin = new URL(page.url()).origin;
    const link = panel.getByTestId('mobile-setup-link');
    await expect(link).toHaveText(
      `assettracker://setup?server=${encodeURIComponent(origin)}&tenant=acme`,
    );
    await expect(
      panel.getByRole('img', { name: /Setup QR code for the Asset Tracker app/ }),
    ).toBeVisible();

    const field = panel.getByLabel(/^Server address the phones use/);
    await field.fill('http://192.168.1.101:3000');
    await expect(link).toHaveText(
      'assettracker://setup?server=http%3A%2F%2F192.168.1.101%3A3000&tenant=acme',
    );
    await expect(panel.getByText(/Plain http:\/\/ works only with Expo Go/)).toBeVisible();
    await panel.getByRole('checkbox', { name: /Preselect this organisation/ }).click();
    await expect(link).toHaveText('assettracker://setup?server=http%3A%2F%2F192.168.1.101%3A3000');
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
    test(`axe: organisation with the setup QR (${scheme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.goto('/settings/organisation');
      await expect(page.getByTestId('mobile-setup-qr')).toBeVisible();
      await settled(page);
      expect(await violations(page)).toEqual([]);
    });

    test(`axe: security page with a phone (${scheme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.goto('/account/security');
      await expect(page.getByText("Sam's iPhone · Mobile app (iPhone or iPad)")).toBeVisible();
      await settled(page);
      expect(await violations(page)).toEqual([]);
    });
  }

  test('no horizontal page scroll at 375px', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    await page.goto('/settings/organisation');
    await expect(page.getByTestId('mobile-setup-qr')).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });
});
