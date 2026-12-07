import type { Page } from '@playwright/test';
import { MOCK_ACCOUNTS } from '../src/mocks/fixtures';
import { violations } from './axe';
import { expect, settled, test } from './fixtures';
import { pick, readyAsset } from './m2-helpers';

/**
 * Software licences (M5-LIC-04, ED-66) against the mock API: the list and its filters, a new licence
 * with a key, the key shown to an administrator (recorded) and never to a viewer, seats given to a
 * person and to a device, a full licence refusing one more, freeing a seat into the history, the
 * Licences card on the asset, and axe in light and dark.
 */
const LICENSE = (n: number) => `0190a6b2-0031-7000-8000-${String(n).padStart(12, '0')}`;
const OFFICE = LICENSE(1);
const ANTIVIRUS = LICENSE(3);
const ZOOM = LICENSE(4);

const openLicense = async (page: Page, id: string) => {
  await page.goto(`/licenses/view?id=${id}`);
  await expect(page.getByTestId('license-seat-summary')).toBeVisible();
};

test.describe('licences', () => {
  test('lists licences and filters them', async ({ page }) => {
    await page.goto('/licenses');
    await expect(page.getByRole('heading', { level: 1, name: 'Licences' })).toBeVisible();
    await expect(page.getByTestId('licenses-range')).toHaveText('1-4 of 4');
    await expect(page.getByRole('row', { name: /Endpoint antivirus/ })).toContainText(
      'Over-assigned',
    );
    await expect(page.getByRole('row', { name: /Zoom Pro/ })).toContainText('Expired');
    await expect(page.getByRole('row', { name: /Adobe Creative Cloud/ })).toContainText(
      'Expiring soon',
    );

    await page.getByRole('combobox', { name: 'Expiring' }).click();
    await page.getByRole('option', { name: 'Within 30 days' }).click();
    await expect(page.getByTestId('licenses-range')).toHaveText('1-1 of 1');
    await expect(page.getByRole('row', { name: /Adobe Creative Cloud/ })).toBeVisible();
    await page.getByRole('button', { name: 'Clear filters' }).click();
    await page.getByRole('checkbox', { name: 'Expired only' }).click();
    await expect(page.getByTestId('licenses-range')).toHaveText('1-1 of 1');
    await expect(page.getByRole('row', { name: /Zoom Pro/ })).toBeVisible();
    // the navigation has the entry
    await expect(page.getByRole('link', { name: 'Licences' }).first()).toBeVisible();
  });

  test('creates a licence with a key and reveals it (recorded in the audit log)', async ({
    page,
  }) => {
    await page.goto('/licenses');
    await page.getByRole('button', { name: 'New licence' }).click();
    const dialog = page.getByRole('dialog', { name: 'New licence' });
    await dialog.getByRole('textbox', { name: /^Product/ }).fill('Figma Professional');
    await dialog.getByRole('spinbutton', { name: /^Seats/ }).fill('4');
    await dialog.getByLabel(/^Licence key/).fill('FIGMA-KEY-0001');
    await dialog.getByRole('button', { name: 'Create licence' }).click();
    await expect(page).toHaveURL(/\/licenses\/view\/?\?id=/);
    await expect(page.getByRole('heading', { level: 1, name: 'Figma Professional' })).toBeVisible();
    await expect(page.getByTestId('license-seat-summary')).toHaveText('0 of 4 seats used');
    await expect(page.getByText('FIGMA-KEY-0001')).toHaveCount(0);
    await page.getByRole('button', { name: 'Show key' }).click();
    await expect(page.getByTestId('license-key')).toHaveText('FIGMA-KEY-0001');
    await expect(page.getByText('This was recorded in the audit log.')).toBeVisible();
    await page.getByRole('button', { name: 'Hide key' }).click();
    await expect(page.getByTestId('license-key')).toHaveCount(0);
  });

  test('the licence form creates a publisher and selects it (founder request 2026-12-07)', async ({
    page,
  }) => {
    await page.goto('/licenses');
    await page.getByRole('button', { name: 'New licence' }).click();
    const dialog = page.getByRole('dialog', { name: 'New licence' });
    await dialog.getByRole('textbox', { name: /^Product/ }).fill('Figma Professional');
    await dialog.getByRole('button', { name: 'New publisher' }).click();
    const small = page.getByRole('dialog', { name: 'New publisher' });
    await expect(small).toContainText('Publishers are kept in Settings > Manufacturers.');
    // a name already in use is refused on the field
    await small.getByLabel(/^Name/).fill('Dell');
    await small.getByRole('button', { name: 'Create publisher' }).click();
    await expect(small.getByLabel(/^Name/)).toHaveAttribute('aria-invalid', 'true');
    await small.getByLabel(/^Name/).fill('Figma');
    await small.getByRole('button', { name: 'Create publisher' }).click();
    await expect(small).toBeHidden();
    // the licence form stays open with the new publisher chosen, and the field has the focus
    const publisher = dialog.getByRole('combobox', { name: /^Publisher/ });
    await expect(publisher).toHaveText('Figma');
    await expect(publisher).toBeFocused();
    await dialog.getByRole('button', { name: 'Create licence' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Figma Professional' })).toBeVisible();
    await expect(page.getByText('Figma', { exact: true }).first()).toBeVisible();
  });

  test('assigns seats to a person and to a device, frees one into the history', async ({
    page,
  }) => {
    const asset = await readyAsset(page);
    await openLicense(page, ZOOM);
    await expect(page.getByTestId('license-seat-summary')).toHaveText('0 of 5 seats used');

    await page.getByRole('button', { name: 'Assign seat' }).click();
    let dialog = page.getByRole('dialog', { name: 'Assign a seat of Zoom Pro' });
    await pick(page, dialog.getByRole('combobox', { name: /Person/ }), 'Alice', /Alice Owner/);
    await dialog.getByRole('button', { name: 'Assign seat' }).click();
    await expect(page.getByText('Seat of Zoom Pro given to Alice Owner.').first()).toBeVisible();

    await page.getByRole('button', { name: 'Assign seat' }).click();
    dialog = page.getByRole('dialog', { name: 'Assign a seat of Zoom Pro' });
    await dialog.getByRole('radio', { name: 'Device' }).check();
    await pick(
      page,
      dialog.getByRole('combobox', { name: /Device/ }),
      asset.asset_tag,
      new RegExp(asset.asset_tag),
    );
    await dialog.getByRole('button', { name: 'Assign seat' }).click();
    await expect(page.getByTestId('license-seat-summary')).toHaveText('2 of 5 seats used');

    const seats = page.getByRole('table', { name: 'Seats of the licence' });
    await seats.getByRole('button', { name: 'Free seat of Alice Owner' }).click();
    const free = page.getByRole('dialog', { name: 'Free the seat of Alice Owner?' });
    await free.getByRole('textbox', { name: /^Note/ }).fill('Left the team');
    await free.getByRole('button', { name: 'Free seat' }).click();
    await expect(page.getByTestId('license-seat-summary')).toHaveText('1 of 5 seats used');
    await page.getByRole('tab', { name: 'History' }).click();
    await expect(page.getByRole('row', { name: /Alice Owner/ })).toContainText('Left the team');

    // the asset's page lists the licence it holds
    await page.goto(`/assets/view?id=${asset.id}`);
    const card = page.getByTestId('license-seats-card');
    await expect(card.getByRole('link', { name: 'Zoom Pro' })).toBeVisible();
  });

  test('refuses a seat beyond the licence with a clear message', async ({ page }) => {
    await openLicense(page, ANTIVIRUS);
    await expect(page.getByTestId('over-assigned-banner')).toBeVisible();
    await page.getByRole('button', { name: 'Assign seat' }).click();
    const dialog = page.getByRole('dialog', { name: 'Assign a seat of Endpoint antivirus' });
    await expect(dialog).toContainText('The only seat is in use. Free it first.');
    await pick(page, dialog.getByRole('combobox', { name: /Person/ }), 'Alice', /Alice Owner/);
    await dialog.getByRole('button', { name: 'Assign seat' }).click();
    await expect(
      dialog.getByText(/The only seat of Endpoint antivirus is in use/).first(),
    ).toBeVisible();
    await expect(page.getByTestId('license-seat-summary')).toHaveText('2 of 1 seat used');
  });

  test.describe('as a viewer', () => {
    test.use({ session: MOCK_ACCOUNTS.viewer });

    test('reads licences, but no key and no seat actions', async ({ page }) => {
      await openLicense(page, OFFICE);
      await expect(page.getByText('Key stored')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Show key' })).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Assign seat' })).toHaveCount(0);
      await expect(page.getByRole('button', { name: /^Free seat of/ })).toHaveCount(0);
    });
  });
});

for (const scheme of ['light', 'dark'] as const) {
  test(`axe: licences list (${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto('/licenses');
    await expect(page.getByRole('row', { name: /Zoom Pro/ })).toBeVisible();
    await settled(page);
    expect(await violations(page)).toEqual([]);
  });

  test(`axe: licence with seats and the key shown (${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await openLicense(page, ANTIVIRUS);
    await openLicense(page, OFFICE);
    await page.getByRole('button', { name: 'Show key' }).click();
    await expect(page.getByTestId('license-key')).toBeVisible();
    await settled(page);
    expect(await violations(page)).toEqual([]);
  });

  test(`axe: new publisher dialog (${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto('/licenses');
    await page.getByRole('button', { name: 'New licence' }).click();
    await page
      .getByRole('dialog', { name: 'New licence' })
      .getByRole('button', { name: 'New publisher' })
      .click();
    await expect(page.getByRole('dialog', { name: 'New publisher' })).toBeVisible();
    await settled(page);
    expect(await violations(page)).toEqual([]);
  });

  test(`axe: assign seat dialog (${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await openLicense(page, OFFICE);
    await page.getByRole('button', { name: 'Assign seat' }).click();
    await expect(page.getByRole('dialog', { name: /^Assign a seat of/ })).toBeVisible();
    await settled(page);
    expect(await violations(page)).toEqual([]);
  });
}
