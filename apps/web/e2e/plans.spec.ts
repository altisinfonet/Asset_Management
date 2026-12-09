import type { Page } from '@playwright/test';
import { MOCK_OPERATOR, MOCK_SIGNUP_TOKENS } from '../src/mocks/fixtures';
import { violations } from './axe';
import { expect, gotoApp, settled, test } from './fixtures';

/**
 * Plans and self-service sign-up (M6-BILL-02, M6-BILL-05, M6-TOPS-01; ED-77, ED-78) against the mock API:
 * Settings > Plan and billing, the limit message on the asset form, sign-up in two steps (the person, then
 * "Create your organisation" with the invitations first), the "second Free organisation" choice, Create an
 * organisation in the user menu, and the operator's Plan action.
 */

/** The mock organisation's plan (`at-mock-plan`), set before the app loads and kept across reloads. */
async function mockPlan(page: Page, value: Record<string, unknown>): Promise<void> {
  await page.addInitScript((v) => {
    try {
      if (!window.localStorage.getItem('at-mock-plan')) {
        window.localStorage.setItem('at-mock-plan', JSON.stringify(v));
      }
    } catch {
      // storage unavailable
    }
  }, value);
}

async function choose(page: Page, label: RegExp | string, option: RegExp | string) {
  await page.getByRole('combobox', { name: label }).click();
  await page.getByRole('option', { name: option }).click();
}

test.describe('Plan and billing', () => {
  test('a Free plan near its limit: the banner, the usage, and the placeholder checkout to Starter', async ({
    page,
  }) => {
    await mockPlan(page, { plan: { key: 'free', assetsInUse: 232 } });
    await gotoApp(page, '/assets');
    const banner = page.getByTestId('plan-banner');
    await expect(banner).toContainText('You are using 232 of 250 active assets on the Free plan.');
    await banner.getByRole('link', { name: 'See your plan' }).click();
    await expect(page).toHaveURL(/\/settings\/plan\/?$/);
    await expect(page.getByRole('heading', { name: 'Free plan' })).toBeVisible();
    await expect(page.getByRole('meter', { name: 'Active assets' })).toBeVisible();
    await expect(page.getByText(/Placeholder checkout: no payment is taken/)).toBeVisible();
    await settled(page);
    expect(await violations(page)).toEqual([]);
    await page.getByRole('button', { name: 'Choose Starter' }).click();
    await expect(page.getByRole('heading', { name: 'Starter plan' })).toBeVisible();
    await expect(page.getByText('Paid by card')).toBeVisible();
  });

  test('at the limit, a new asset is refused with the plan message and a link to the plans', async ({
    page,
  }) => {
    await mockPlan(page, { plan: { key: 'free', assetsInUse: 250 } });
    await gotoApp(page, '/assets/new');
    await choose(page, /^Category/, 'Laptop');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    const refused = page
      .getByRole('alert')
      .filter({ hasText: 'Your plan allows 250 active assets. Retire assets or upgrade.' });
    await expect(refused).toBeVisible();
    await expect(page.getByTestId('plan-limit-link')).toHaveAttribute(
      'href',
      /\/settings\/plan\/?$/,
    );
    // one message about the limit: the banner steps aside while the refusal is shown
    await expect(page.getByTestId('plan-banner')).toHaveCount(0);
    await expect(
      page.getByText('Your plan allows 250 active assets. Retire assets or upgrade.'),
    ).toHaveCount(1);
  });

  test('an invoiced plan is managed by the account manager', async ({ page }) => {
    await mockPlan(page, { plan: { key: 'pro', payment: 'invoiced', contractEnd: '2027-12-31' } });
    await gotoApp(page, '/settings/plan');
    await expect(page.getByText('Your plan is managed by your account manager.')).toBeVisible();
    await expect(page.getByRole('button', { name: /^Choose/ })).toHaveCount(0);
  });
});

test.describe('self-service sign-up (two steps, ED-78 2026-12-09)', () => {
  test.use({ session: 'none' });

  test('from "Don\'t have an account? Sign up" to "Check your email"', async ({ page }) => {
    await page.goto('/login');
    await expect(page.getByText("Don't have an account?")).toBeVisible();
    await page.getByRole('link', { name: 'Sign up', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Sign up' })).toBeVisible();
    await expect(page.getByLabel(/^Organisation name/)).toHaveCount(0);
    expect(await violations(page)).toEqual([]);
    await page.getByLabel(/^Your name/).fill('Ana Silva');
    await page.getByLabel(/^Work email/).fill('ana.silva@example.org');
    await page.getByLabel(/^Password/).fill('a long enough passphrase');
    await page.getByRole('button', { name: 'Sign up' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Check your email' })).toBeVisible();
    await expect(page.getByText(/We sent a link to ana\.silva@example\.org/)).toBeVisible();
    await page.getByRole('button', { name: 'Send again' }).click();
    await expect(page.getByText('We sent the link again.')).toBeVisible();
  });

  test('the link opens "Create your organisation": an invitation first, Join signs in there', async ({
    page,
  }) => {
    await page.goto(`/signup/verify?token=${MOCK_SIGNUP_TOKENS.invited}`);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Create your organisation' }),
    ).toBeVisible();
    await expect(page.getByRole('heading', { name: 'You have been invited' })).toBeVisible();
    expect(await violations(page)).toEqual([]);
    await page.getByRole('button', { name: 'Join Oak Valley School' }).click();
    await expect(page.locator('main#main')).toBeVisible();
    await expect(page).not.toHaveURL(/signup/);
  });

  test('creating the organisation signs the owner in', async ({ page }) => {
    await page.goto(`/signup/verify?token=${MOCK_SIGNUP_TOKENS.valid}`);
    await page.getByLabel(/^Organisation name/).fill('Pine Ridge Academy');
    await page.getByRole('button', { name: 'Create organisation' }).click();
    await expect(page.locator('main#main')).toBeVisible();
    await expect(page.getByTestId('tenant-name')).toHaveText('Pine Ridge Academy');
  });

  test('a second Free organisation: a paid plan or our approval', async ({ page }) => {
    await page.goto(`/signup/verify?token=${MOCK_SIGNUP_TOKENS.second}`);
    await page.getByLabel(/^Organisation name/).fill('Hillside Primary');
    await page.getByRole('button', { name: 'Create organisation' }).click();
    await expect(
      page.getByRole('heading', { name: 'You already have a Free organisation' }),
    ).toBeVisible();
    expect(await violations(page)).toEqual([]);
    await page.getByRole('button', { name: 'Ask for approval' }).click();
    await expect(
      page.getByText('We have asked. You will get an email when it is approved.'),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Create on Starter' }).click();
    await expect(page.locator('main#main')).toBeVisible();
    await expect(page).not.toHaveURL(/signup/);
  });

  test('Finish creating your organisation sends a new link', async ({ page }) => {
    await page.goto('/login');
    await page.getByRole('link', { name: 'Finish creating your organisation' }).click();
    await page.getByLabel(/^Work email/).fill('ana.silva@example.org');
    await page.getByRole('button', { name: 'Send the link' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Check your email' })).toBeVisible();
  });
});

test.describe('Create an organisation in the user menu (ED-78 2026-12-09)', () => {
  test('creates one and switches to it', async ({ page }) => {
    await gotoApp(page, '/');
    await page.getByRole('button', { name: 'User menu' }).click();
    await page.getByRole('menuitem', { name: 'Create an organisation' }).click();
    const dialog = page.getByRole('dialog', { name: 'Create an organisation' });
    await expect(dialog.getByText('Oak Valley School')).toBeVisible();
    expect(await violations(page)).toEqual([]);
    await dialog.getByLabel(/^Organisation name/).fill('Second Site School');
    await dialog.getByRole('button', { name: 'Create organisation' }).click();
    await expect(page.getByTestId('tenant-name')).toHaveText('Second Site School');
  });
});

test.describe('operator console', () => {
  test.use({ session: 'none' });

  test('the Plan action sets an invoiced plan with a contract', async ({ page }) => {
    await page.goto('/operator/login');
    await page.getByLabel(/^Email/).fill(MOCK_OPERATOR.email);
    await page.getByLabel(/^Password/).fill(MOCK_OPERATOR.password);
    await page.getByLabel(/^Authenticator code/).fill(MOCK_OPERATOR.code);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Organisations' })).toBeVisible();
    await page.getByRole('button', { name: 'Plan of Initech Labs' }).click();
    const dialog = page.getByRole('dialog', { name: 'Plan of Initech Labs' });
    await expect(dialog.getByTestId('plan-effective')).toHaveText(
      'Now in force: Free, up to 250 active assets',
    );
    await choose(page, /^Plan/, 'Enterprise');
    await choose(page, /^How it is paid/, 'Invoiced by us');
    await dialog.getByLabel(/^Contract end/).fill('2027-12-31');
    await dialog.getByLabel(/^Note/).fill('PO 2026-118');
    expect(await violations(page)).toEqual([]);
    await dialog.getByRole('button', { name: 'Save plan' }).click();
    await expect(dialog.getByTestId('plan-effective')).toHaveText(
      'Now in force: Enterprise, up to 10,000 active assets',
    );
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    const row = page.getByTestId('plan-initech-labs');
    await expect(row).toContainText('Enterprise');
    await expect(row).toContainText('Invoiced by us');

    await page.getByRole('link', { name: 'Sign-ups' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Sign-ups' })).toBeVisible();
    await expect(page.getByText('ana.silva@example.org')).toBeVisible();
  });
});
