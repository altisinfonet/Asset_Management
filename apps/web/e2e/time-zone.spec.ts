import { violations } from './axe';
import { assetId, expect, gotoApp, settled, test } from './fixtures';

/**
 * ED-84: the organisation's time zone (Settings > Organisation) and a person's own one (Account > Preferences), against
 * the mock API. Times are shown in the person's effective zone: the asset history's times move with it.
 */
/** A History row shows the time of day; its date is the heading above. */
const FMT = (zone: string, at: string) =>
  new Intl.DateTimeFormat('en', { timeStyle: 'short', timeZone: zone }).format(new Date(at));

test.describe('time zones', () => {
  test("an Administrator sets the organisation's time zone; it is kept", async ({ page }) => {
    await gotoApp(page, '/settings/organisation');
    const zone = page.getByRole('combobox', { name: /^Organisation time zone/ });
    await expect(zone).toHaveValue('(UTC+05:30) Asia/Kolkata');
    await settled(page);
    expect(await violations(page)).toEqual([]);
    await zone.fill('Europe/Lon');
    await page.getByRole('option', { name: /Europe\/London$/ }).click();
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText('Organisation saved').first()).toBeVisible();
    await page.reload();
    await expect(page.getByRole('combobox', { name: /^Organisation time zone/ })).toHaveValue(
      /\(UTC\+0[01]:00\) Europe\/London/,
    );
  });

  test("a person's own time zone changes the times shown, e.g. in an asset's history", async ({
    page,
  }) => {
    await gotoApp(page, `/assets/view?id=${assetId(124)}&tab=history`);
    const first = page.locator('main time[datetime]').first();
    await expect(first).toBeVisible();
    const at = (await first.getAttribute('datetime'))!;
    // the organisation's zone (Asia/Kolkata) until the person chooses their own
    await expect(first).toHaveText(FMT('Asia/Kolkata', at));

    await gotoApp(page, '/account/preferences');
    const zone = page.getByRole('combobox', { name: /^Time zone/ });
    await expect(zone).toHaveValue('Same as the organisation (Asia/Kolkata)');
    await settled(page);
    expect(await violations(page)).toEqual([]);
    await zone.fill('America/New_Y');
    await page.getByRole('option', { name: /America\/New_York$/ }).click();
    await page.getByRole('button', { name: 'Save time zone' }).click();
    await expect(page.getByText('Time zone saved').first()).toBeVisible();
    await expect(page.getByTestId('account-time-zone-now')).toContainText(
      'Times are shown in America/New_York.',
    );

    await gotoApp(page, `/assets/view?id=${assetId(124)}&tab=history`);
    const again = page.locator(`main time[datetime="${at}"]`).first();
    await expect(again).toHaveText(FMT('America/New_York', at));
  });
});
