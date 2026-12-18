import path from 'node:path';
import type { Page } from '@playwright/test';
import { MOCK_OPERATOR } from '../src/mocks/fixtures';
import { MOCK_ORGANISATIONS } from '../src/mocks/operator-state';
import { violations } from './axe';
import { expect, settled, test } from './fixtures';

/**
 * The operator console's Support requests page (M6-TOPS-06 follow-up, ED-83) against the mock API: the nav item, the
 * newest messages with the organisation (a link to its row), the person and the subject, "Load more", the drawer with
 * the whole message, the filters kept in the address, and axe in light and dark. With
 * `OPERATOR_SUPPORT_REQUESTS_SHOTS=<dir>` it also saves screenshots at 1280 px, light and dark.
 */
test.use({ session: 'none', viewport: { width: 1280, height: 900 } });

const SHOTS = process.env.OPERATOR_SUPPORT_REQUESTS_SHOTS;

async function signIn(page: Page) {
  await page.goto('/operator/login');
  await page.getByLabel(/^Email/).fill(MOCK_OPERATOR.email);
  await page.getByLabel(/^Password/).fill(MOCK_OPERATOR.password);
  await page.getByLabel(/^Authenticator code/).fill(MOCK_OPERATOR.code);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Organisations' })).toBeVisible();
}

/** The drawer has slid in: no animation runs (axe measures contrast through a half-faded panel otherwise). */
async function drawerOpen(page: Page) {
  await expect(page.getByTestId('op-sr-drawer')).toBeVisible();
  await page.mouse.move(1270, 10);
  await page.waitForFunction(() =>
    document.getAnimations().every((a) => a.playState !== 'running'),
  );
  await settled(page);
}

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  await settled(page);
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true });
}

const table = (page: Page) => page.getByRole('region', { name: 'Support requests' });

test('the support requests: list, load more, the drawer, the organisation link and the filters', async ({
  page,
}) => {
  await signIn(page);
  await page
    .getByRole('navigation', { name: 'Operator console' })
    .getByRole('link', { name: 'Support requests' })
    .click();
  await expect(page).toHaveURL(/\/operator\/support-requests\/?$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Support requests' })).toBeVisible();
  // the header and a page of 25; then the other 5
  await expect(table(page).getByRole('row')).toHaveCount(26);
  await page.getByRole('button', { name: 'Load more' }).click();
  await expect(table(page).getByRole('row')).toHaveCount(31);
  await expect(page.getByRole('button', { name: 'Load more' })).toHaveCount(0);

  // the whole message in the drawer (the made-up three-line one)
  const row = table(page).getByRole('row').filter({ hasText: 'Labels print blank' }).first();
  await row.getByRole('button', { name: /^Read SR-/ }).click();
  const drawer = page.getByTestId('op-sr-drawer');
  await expect(drawer.getByTestId('op-sr-message')).toContainText(
    'We tried two rolls and restarted the printer.',
  );
  await expect(drawer.getByText('Something is not working').first()).toBeVisible();
  await expect(drawer.getByRole('link', { name: 'Reply by email' })).toHaveAttribute(
    'href',
    /^mailto:[^?]+\?subject=%5BSR-[0-9A-Z]{8}%5D$/,
  );
  await drawerOpen(page);
  expect(await violations(page)).toEqual([]);

  // only this organisation: the address says so, every line is of it
  await drawer.getByRole('button', { name: 'Only this organisation' }).click();
  await expect(page).toHaveURL(new RegExp(`organisation=${MOCK_ORGANISATIONS.acme}`));
  const lines = table(page).getByRole('row');
  await expect(lines.nth(1)).toContainText('Acme');
  for (const text of await lines.allTextContents()) {
    if (!text.includes('Received')) expect(text).toContain('Acme');
  }

  // the subject filter joins it; Clear filters shows everything again
  await page.getByRole('combobox', { name: 'Subject' }).click();
  await page.getByRole('option', { name: 'Billing' }).click();
  await expect(page).toHaveURL(/category=billing/);
  for (const text of (await lines.allTextContents()).slice(1)) expect(text).toContain('Billing');
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(page).toHaveURL(/\/operator\/support-requests\/?$/);
  await expect(table(page).getByRole('row')).toHaveCount(26);

  // the organisation's name goes to its row in Organisations
  await table(page).getByRole('row').nth(1).getByRole('link').click();
  await expect(page.getByRole('heading', { level: 1, name: 'Organisations' })).toBeVisible();
  await expect(page).toHaveURL(/\/operator\/?\?q=/);
});

test('a filtered address opens filtered; the end before the start is shown, nothing is listed', async ({
  page,
}) => {
  await signIn(page);
  await page.goto(
    `/operator/support-requests?organisation=${MOCK_ORGANISATIONS.globex}&from=2030-01-02&to=2030-01-01`,
  );
  await expect(page.getByText('The end date is before the start date.')).toBeVisible();
  await page.getByLabel('Received from').fill('');
  await expect(table(page).getByRole('row').nth(1)).toContainText(/Globex/);
});

for (const scheme of ['light', 'dark'] as const) {
  test(`axe: operator support requests list and drawer (${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await signIn(page);
    await page.goto('/operator/support-requests');
    await expect(table(page).getByRole('row')).toHaveCount(26);
    await settled(page);
    expect(await violations(page)).toEqual([]);
    await shot(page, `operator-support-requests-${scheme}`);
    await table(page)
      .getByRole('row')
      .filter({ hasText: 'Labels print blank' })
      .first()
      .getByRole('button', { name: /^Read SR-/ })
      .click();
    await drawerOpen(page);
    expect(await violations(page)).toEqual([]);
    await shot(page, `operator-support-requests-drawer-${scheme}`);
  });
}
