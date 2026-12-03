import { MOCK_ACCOUNTS, MOCK_TENANTS, MOCK_TOTP_CODE } from '../src/mocks/fixtures';
import { violations } from './axe';
import { expect, gotoApp, settled, test } from './fixtures';

/**
 * M4-TOPS-02 (ED-59): Switch organisation in the user menu, against the mock API. The mock's
 * multi-organisation account has logins in Acme Schools (no second factor) and Globex Clinics (TOTP).
 */
const [ACME, GLOBEX] = MOCK_TENANTS;

async function openSwitch(page: import('@playwright/test').Page) {
  await page.getByRole('button', { name: 'User menu' }).click();
  await page.getByRole('menuitem', { name: 'Switch organisation' }).click();
  await expect(page.getByRole('dialog', { name: 'Switch organisation' })).toBeVisible();
  // the dialog's name changes on the code step (Verify for ...)
  return page.getByRole('dialog');
}

test.describe('switch organisation', () => {
  test.use({ session: MOCK_ACCOUNTS.multiTenant });

  test("switches with the target login's code, lands on the dashboard of the other organisation, forgets the previous one", async ({
    page,
  }) => {
    await gotoApp(page, '/assets');
    await expect(page.getByTestId('tenant-name').first()).toHaveText(ACME.name);
    // something this browser remembers of Acme: a recent asset in the command palette
    await page.evaluate(() =>
      window.localStorage.setItem(
        'at-recent-items',
        JSON.stringify([{ type: 'asset', code: 'AT-00124' }]),
      ),
    );

    const dialog = await openSwitch(page);
    await expect(dialog.getByText(`You are signed in to ${ACME.name}`)).toBeVisible();
    await expect(dialog.getByRole('radio', { name: new RegExp(GLOBEX.name) })).toBeChecked();
    expect(await violations(page)).toEqual([]);
    await dialog.getByRole('button', { name: 'Switch' }).click();

    await expect(dialog.getByRole('heading', { name: `Verify for ${GLOBEX.name}` })).toBeVisible();
    await dialog.getByLabel(/^Authentication code/).fill('000000');
    await dialog.getByRole('button', { name: 'Verify and switch' }).click();
    await expect(dialog.getByText(/That code is not right/)).toBeVisible();
    await dialog.getByLabel(/^Authentication code/).fill(MOCK_TOTP_CODE);
    await dialog.getByRole('button', { name: 'Verify and switch' }).click();

    // a full load at the dashboard of Globex
    await expect(page).toHaveURL(/\/$/);
    await expect(page.locator('main#main')).toBeVisible();
    await expect(page.getByTestId('tenant-name').first()).toHaveText(GLOBEX.name);
    await settled(page);
    expect(await page.evaluate(() => window.localStorage.getItem('at-recent-items'))).toBeNull();
    await page.getByRole('button', { name: 'User menu' }).click();
    await expect(page.getByText(`Organisation: ${GLOBEX.name}`)).toBeVisible();
    await page.keyboard.press('Escape');

    // and back to Acme: no code asked there
    const back = await openSwitch(page);
    await expect(back.getByRole('radio', { name: new RegExp(ACME.name) })).toBeChecked();
    await back.getByRole('button', { name: 'Switch' }).click();
    await expect(page.getByTestId('tenant-name').first()).toHaveText(ACME.name);
  });

  test('another tab of the browser reloads when one tab switches', async ({ page, context }) => {
    await gotoApp(page, '/assets');
    const other = await context.newPage();
    await gotoApp(other, '/people');
    await expect(other).toHaveURL(/\/people/);

    const dialog = await openSwitch(page);
    await dialog.getByRole('button', { name: 'Switch' }).click();
    await dialog.getByLabel(/^Authentication code/).fill(MOCK_TOTP_CODE);
    await dialog.getByRole('button', { name: 'Verify and switch' }).click();
    await expect(page.getByTestId('tenant-name').first()).toHaveText(GLOBEX.name);

    // the other tab left the previous organisation's screen and shows the new one
    await expect(other).toHaveURL(/\/$/);
    await expect(other.getByTestId('tenant-name').first()).toHaveText(GLOBEX.name);
  });
});

test.describe('switch organisation: one organisation', () => {
  test('a person in one organisation has no Switch organisation entry', async ({ page }) => {
    await gotoApp(page, '/');
    await page.getByRole('button', { name: 'User menu' }).click();
    await expect(page.getByText(`Organisation: ${ACME.name}`)).toBeVisible();
    await expect(page.getByRole('menuitem', { name: 'Security' })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: 'Switch organisation' })).toHaveCount(0);
  });
});
