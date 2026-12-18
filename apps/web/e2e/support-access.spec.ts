import type { Page } from '@playwright/test';
import { MOCK_ACCOUNTS, MOCK_OPERATOR } from '../src/mocks/fixtures';
import { violations } from './axe';
import { expect, gotoApp, settled, test } from './fixtures';

/**
 * M6-TOPS-04 (ED-82): the support console against the mock API. The organisation's Administrator grants
 * support access in Settings > Support access; the operator starts a support session from the operator
 * console (a reason and the authenticator code again); the customer's app opens in support mode with its
 * permanent banner, refuses every change of a read-only session, and End session goes back to the console;
 * the Administrator then sees who looked in and what they did.
 */
test.use({ session: MOCK_ACCOUNTS.owner });

async function grant(page: Page, level: 'Read-only' | 'Allow changes' = 'Read-only') {
  await gotoApp(page, '/settings/support-access');
  await expect(page.getByText(/Support access is off/)).toBeVisible();
  if (level === 'Allow changes') await page.getByRole('radio', { name: /^Allow changes/ }).check();
  await page.getByLabel(/^Note or ticket reference/).fill('HD-2291: labels print blank');
  await page.getByRole('button', { name: 'Grant support access' }).click();
  await expect(page.getByTestId('support-active-grant')).toBeVisible();
}

async function operatorSignIn(page: Page) {
  await page.goto('/operator/login');
  await page.getByLabel(/^Email/).fill(MOCK_OPERATOR.email);
  await page.getByLabel(/^Password/).fill(MOCK_OPERATOR.password);
  await page.getByLabel(/^Authenticator code/).fill(MOCK_OPERATOR.code);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Organisations' })).toBeVisible();
}

async function startSession(page: Page) {
  const acme = page.getByRole('row').filter({ hasText: 'acme-schools' });
  // one short badge in the Support access column; the session starts from the row's Actions menu
  await expect(acme.getByTestId('operator-support-grant')).toContainText(/Read-only\s*until/);
  await acme.getByRole('button', { name: 'Actions for Acme Schools' }).click();
  await page.getByRole('menuitem', { name: 'Start support session...' }).click();
  const dialog = page.getByRole('dialog', { name: 'Start a support session in Acme Schools' });
  await dialog.getByLabel(/^Reason or ticket/).fill('HD-2291: labels print blank');
  await dialog.getByLabel(/^Authenticator code/).fill(MOCK_OPERATOR.code);
  await dialog.getByRole('button', { name: 'Start session' }).click();
  await expect(page.getByTestId('support-banner')).toBeVisible();
}

test('the Administrator grants and revokes support access; without a grant the console offers no way in', async ({
  page,
}) => {
  await gotoApp(page, '/settings/support-access');
  await expect(page.getByRole('heading', { name: 'Support access', exact: true })).toBeVisible();
  await settled(page);
  expect(await violations(page)).toEqual([]);

  await operatorSignIn(page);
  await expect(
    page.getByRole('row').filter({ hasText: 'acme-schools' }).getByText('None', { exact: true }),
  ).toBeVisible();

  await grant(page);
  await expect(page.getByTestId('support-active-grant')).toContainText(
    'Read-only: support can look but not change anything.',
  );
  await page.getByRole('button', { name: 'Revoke support access' }).click();
  await page
    .getByRole('dialog', { name: 'Revoke support access?' })
    .getByRole('button', { name: 'Revoke support access' })
    .click();
  await expect(page.getByText(/Support access is off/)).toBeVisible();
});

test('a read-only support session: banner on every page, changes refused, End session, then the activity', async ({
  page,
}) => {
  await grant(page);
  await operatorSignIn(page);
  await startSession(page);

  const banner = page.getByTestId('support-banner');
  await expect(banner).toContainText(
    /Support session for Acme Schools by Olivia Operator — read-only — ends at/,
  );
  // the personal parts are not there
  await expect(page.getByRole('button', { name: /^Notifications/ })).toHaveCount(0);
  await settled(page);
  expect(await violations(page)).toEqual([]);

  // reading works, on every page with the banner
  await gotoApp(page, '/assets');
  await expect(banner).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'Assets' })).toBeVisible();

  // a change is refused: nothing was changed
  await page.goto('/locations');
  await page.getByRole('treeitem', { name: /^Riverside Elementary/ }).click();
  await page.getByRole('button', { name: 'Add inside' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a location' });
  await dialog.getByLabel(/^Name/).fill('Support lab');
  await dialog.getByRole('button', { name: 'Add location' }).click();
  await expect(
    page.getByText('This is a read-only support session: nothing was changed.').first(),
  ).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  // the deny-list: Settings > Support access is not offered
  await gotoApp(page, '/settings/organisation');
  await expect(page.getByRole('link', { name: 'Support access' })).toHaveCount(0);

  await banner.getByRole('button', { name: 'End session' }).click();
  await expect(page).toHaveURL(/\/operator\/?$/);
  const sessions = page.getByRole('table', { name: 'Support sessions' });
  await expect(sessions.getByRole('row').nth(1)).toContainText('Ended');

  // the Administrator's own session again: who looked in and what they did
  await gotoApp(page, '/settings/support-access');
  await expect(page.getByTestId('support-banner')).toHaveCount(0);
  await page
    .getByRole('button', { name: /^Show activity of Olivia Operator/ })
    .first()
    .click();
  const activity = page.getByRole('table', { name: 'What Olivia Operator did' }).first();
  await expect(activity).toContainText('support.session.ended');
  await expect(activity).toContainText('POST /v1/locations');
  await expect(activity).toContainText('Refused (support-read-only)');
});
