import { MOCK_ACCOUNTS, MOCK_FRESH_TENANT, MOCK_INVITATIONS } from '../src/mocks/fixtures';
import { violations } from './axe';
import { expect, gotoApp, settled, test } from './fixtures';

/**
 * M4-TOPS-03 (ED-60): the first-run set-up guide against the mock API. The owner invitation of the
 * mock is the first owner of a brand-new organisation (as the operator console creates it): after
 * accepting, the dashboard takes them to the guide once; every step can be skipped; the guide can be
 * hidden and opened again from Settings. Organisations that are already set up never see it.
 */
const PASSWORD = 'Riverside-owner-2026';

async function acceptOwnerInvitation(page: import('@playwright/test').Page) {
  await page.goto(`/invitation?token=${MOCK_INVITATIONS.owner}`);
  await expect(page.getByText('Role: Administrator')).toBeVisible();
  await page.getByLabel(/^Password/).fill(PASSWORD);
  await page.getByLabel(/^Confirm password/).fill(PASSWORD);
  await page.getByRole('checkbox', { name: /^I agree to the Terms of Service/ }).click();
  await page.getByRole('button', { name: 'Create account' }).click();
}

const step = (page: import('@playwright/test').Page, key: string) =>
  page.getByTestId(`setup-step-${key}`);

test.describe('set-up guide', () => {
  test('the invited owner lands in the guide, names the organisation, skips the rest, and the guide is done', async ({
    page,
  }) => {
    await acceptOwnerInvitation(page);
    await expect(page).toHaveURL(/\/settings\/setup\/?$/);
    await expect(page.getByRole('heading', { name: 'Set-up guide' }).first()).toBeVisible();
    await expect(page.getByTestId('setup-progress')).toHaveText('0 of 5 steps finished');
    await settled(page);
    expect(await violations(page)).toEqual([]);

    // step 1: the organisation's name (the header follows at once)
    const name = step(page, 'details').getByLabel('Organisation name');
    await expect(name).toHaveValue(MOCK_FRESH_TENANT);
    await name.fill('Riverside Primary School');
    await step(page, 'details').getByRole('button', { name: 'Save and continue' }).click();
    await expect(step(page, 'details').getByText('Done')).toBeVisible();
    await expect(page.getByTestId('tenant-name').first()).toHaveText('Riverside Primary School');

    // step 2: the currency
    await step(page, 'currency')
      .getByRole('combobox', { name: /^Currency/ })
      .click();
    await page.getByRole('option', { name: /^INR/ }).click();
    await step(page, 'currency').getByRole('button', { name: 'Save and continue' }).click();
    await expect(step(page, 'currency').getByText('Done')).toBeVisible();

    // step 3: the invitation form of Settings > Users, right here
    await step(page, 'team').getByRole('button', { name: 'Invite a teammate' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel(/^Name/).fill('Tom Teacher');
    await dialog.getByLabel(/^Email/).fill('tom@riverside.example');
    await dialog.getByRole('button', { name: 'Send invitation' }).click();
    await expect(step(page, 'team').getByText('Done')).toBeVisible();

    // steps 4 and 5 lead into the import wizard and the asset list; both can be skipped
    await expect(
      step(page, 'import').getByRole('link', { name: 'Start an import' }),
    ).toHaveAttribute('href', /\/imports\/new/);
    await step(page, 'import').getByRole('button', { name: 'Skip this step' }).click();
    await expect(step(page, 'import').getByText('Skipped')).toBeVisible();
    await expect(
      step(page, 'labels').getByRole('link', { name: 'Choose assets to label' }),
    ).toHaveAttribute('href', /\/assets\/?$/);
    await step(page, 'labels').getByRole('button', { name: 'Skip this step' }).click();

    await expect(page.getByText('Your organisation is set up')).toBeVisible();
    await expect(page.getByTestId('setup-progress')).toHaveText('5 of 5 steps finished');
    expect(await violations(page)).toEqual([]);

    // the dashboard no longer shows the card, and does not send the owner back to the guide
    await page.getByRole('link', { name: 'Go to the dashboard' }).click();
    await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible();
    await settled(page);
    await expect(page.getByTestId('setup-card')).toHaveCount(0);
    await expect(page).toHaveURL(/\/$/);
  });

  test('a skipped guide stays on the dashboard until hidden, and Settings opens it again', async ({
    page,
  }) => {
    await acceptOwnerInvitation(page);
    await expect(page).toHaveURL(/\/settings\/setup\/?$/);
    await step(page, 'details').getByRole('button', { name: 'Skip this step' }).click();
    await expect(step(page, 'details').getByText('Skipped')).toBeVisible();

    // back on the dashboard: the card with the progress (no second redirect)
    await gotoApp(page, '/');
    const card = page.getByTestId('setup-card');
    await expect(card).toBeVisible();
    await expect(card.getByText('1 of 5 steps finished')).toBeVisible();
    expect(await violations(page)).toEqual([]);
    await card.getByRole('button', { name: 'Hide the set-up guide' }).click();
    await expect(card).toHaveCount(0);

    // Settings > Set-up guide: the steps kept, the guide shown again on request
    await gotoApp(page, '/settings/setup');
    await expect(page.getByText('The set-up guide is hidden from your dashboard.')).toBeVisible();
    await expect(step(page, 'details').getByText('Skipped')).toBeVisible();
    await page.getByRole('button', { name: 'Show it on the dashboard again' }).click();
    await expect(page.getByRole('button', { name: 'Hide the guide' })).toBeVisible();
    await gotoApp(page, '/');
    await expect(page.getByTestId('setup-card')).toBeVisible();
  });
});

test.describe('set-up guide: an organisation already in use', () => {
  test.use({ session: MOCK_ACCOUNTS.owner });

  test('no card and no redirect; Settings still lists the guide for the Administrator', async ({
    page,
  }) => {
    await gotoApp(page, '/');
    await settled(page);
    await expect(page.getByTestId('setup-card')).toHaveCount(0);
    await expect(page).toHaveURL(/\/$/);
    await gotoApp(page, '/settings/organisation');
    await expect(page.getByRole('link', { name: 'Set-up guide' })).toBeVisible();
  });
});

test.describe('set-up guide: other roles', () => {
  test.use({ session: MOCK_ACCOUNTS.manager });

  test('never see the card, the Settings entry or the page', async ({ page }) => {
    await gotoApp(page, '/');
    await settled(page);
    await expect(page.getByTestId('setup-card')).toHaveCount(0);
    await gotoApp(page, '/settings/categories');
    await expect(page.getByRole('link', { name: 'Set-up guide' })).toHaveCount(0);
    await gotoApp(page, '/settings/setup');
    await expect(page.getByTestId('setup-progress')).toHaveCount(0);
  });
});
