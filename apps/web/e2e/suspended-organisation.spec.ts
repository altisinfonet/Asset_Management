import type { Page } from '@playwright/test';
import { MOCK_ACCOUNTS, MOCK_INVITATIONS, MOCK_PASSWORD } from '../src/mocks/fixtures';
import { alerts, expect, gotoApp, test } from './fixtures';

/**
 * A suspended organisation (operator console, ED-58; checklist operator step 17, B.60). Like the real API, the
 * mock then answers the right password and every request of a session with `403 tenant-inactive`, whichever way
 * the session began. The web says so in the API's words: on the sign-in page (and its later steps) and, for an
 * open session, on a full page with Sign out, never "We could not check your session".
 */

const INACTIVE = 'This workspace is not active. Contact your administrator.';

async function suspend(page: Page): Promise<void> {
  await page.evaluate(() => {
    const raw = JSON.parse(window.localStorage.getItem('at-mock-state') ?? '{}');
    raw.suspended = true;
    window.localStorage.setItem('at-mock-state', JSON.stringify(raw));
  });
}

async function expectInactivePage(page: Page): Promise<void> {
  await expect(
    page.getByRole('heading', { level: 1, name: 'This workspace is not active' }),
  ).toBeVisible();
  await expect(page.getByText('Contact your administrator.')).toBeVisible();
  await expect(page.getByText('We could not check your session')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);
}

test.describe('signing in', () => {
  test.use({ session: 'none' });

  test('the right password of a suspended organisation reads "This workspace is not active", without a request id', async ({
    page,
  }) => {
    await page.goto('/login');
    await suspend(page);
    await page.getByLabel(/^Email/).fill(MOCK_ACCOUNTS.owner);
    await page.getByLabel(/^Password/).fill(MOCK_PASSWORD);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(alerts(page)).toHaveText(INACTIVE);
    await expect(page.getByText(/Request ID/)).toHaveCount(0);
    await expect(page).toHaveURL(/\/login\/?$/);
    // a wrong password still says only that
    await page.getByLabel(/^Password/).fill('not the password');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(alerts(page)).toHaveText('Email or password is incorrect.');
  });

  test('a session from accepting an invitation, then a suspension: the full page, Sign out, and the sign-in page says the same', async ({
    page,
  }) => {
    await page.goto(`/invitation?token=${MOCK_INVITATIONS.valid}`);
    await page.getByLabel(/^Password/).fill('a-long-new-password-1');
    await page.getByLabel(/^Confirm password/).fill('a-long-new-password-1');
    await page.getByRole('checkbox', { name: /^I agree to the Terms of Service/ }).click();
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page).not.toHaveURL(/invitation/);
    await expect(page.locator('main#main')).toBeVisible();

    await suspend(page);
    await page.reload();
    await expectInactivePage(page);

    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(/\/login\/?\?reason=signed_out/);
    await page.getByLabel(/^Email/).fill('new.user@example.org');
    await page.getByLabel(/^Password/).fill('a-long-new-password-1');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(alerts(page)).toHaveText(INACTIVE);

    // Sign out really ended the session: after a reactivation the app asks to sign in
    await page.evaluate(() => {
      const raw = JSON.parse(window.localStorage.getItem('at-mock-state') ?? '{}');
      raw.suspended = false;
      window.localStorage.setItem('at-mock-state', JSON.stringify(raw));
    });
    await page.goto('/assets');
    await expect(page).toHaveURL(/\/login\/?\?next=/);
  });
});

test('a session from signing in behaves the same: a reload shows the full page', async ({
  page,
}) => {
  await gotoApp(page, '/assets');
  await suspend(page);
  await page.reload();
  await expectInactivePage(page);
  await expect(page.locator('main#main')).toHaveCount(0);
});

test('an open page whose next request is refused switches to the full page at once', async ({
  page,
}) => {
  await gotoApp(page, '/assets');
  await expect(page.getByTestId('assets-range')).toContainText('of 195');
  await suspend(page);
  await page.getByRole('button', { name: 'Next page' }).click();
  await expectInactivePage(page);
});

test('after a reactivation the same session works again', async ({ page }) => {
  await gotoApp(page, '/assets');
  await suspend(page);
  await page.reload();
  await expectInactivePage(page);
  await page.evaluate(() => {
    const raw = JSON.parse(window.localStorage.getItem('at-mock-state') ?? '{}');
    raw.suspended = false;
    window.localStorage.setItem('at-mock-state', JSON.stringify(raw));
  });
  await page.reload();
  await expect(page.getByTestId('assets-range')).toContainText('of 195');
});
