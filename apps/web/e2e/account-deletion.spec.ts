import { MOCK_ACCOUNTS, MOCK_DELETION_TOKENS, MOCK_PASSWORD } from '../src/mocks/fixtures';
import { violations } from './axe';
import { expect, gotoApp, test } from './fixtures';

/**
 * M6-MOBL-02 (ED-80): "Delete my account" against the mock API: Account > Security > Delete my account, the
 * refusal for the only Administrator, the public "being deleted" page, the public `/delete-account` page (not linked
 * from the sign-in page, founder 2026-12-11), and the cancel link.
 */
test.describe('delete my account', () => {
  test.describe('a person who may delete their account', () => {
    test.use({ session: MOCK_ACCOUNTS.manager });

    test('Security links to Delete account; the password and the typed email delete it and sign out', async ({
      page,
    }) => {
      await gotoApp(page, '/account/security');
      await page.getByRole('link', { name: 'Delete my account...' }).click();
      await expect(page).toHaveURL(/\/account\/delete\/?$/);
      await expect(page.getByRole('heading', { name: 'What is deleted' })).toBeVisible();
      await expect(page.getByText(/1 item is still checked out to you/)).toBeVisible();
      expect(await violations(page)).toEqual([]);

      await page.getByLabel(/^Password/).fill(MOCK_PASSWORD);
      await page.getByLabel(/Type your email address/).fill(MOCK_ACCOUNTS.manager);
      await page.getByRole('button', { name: 'Delete my account' }).click();

      await expect(page).toHaveURL(/\/account-deleted\/?\?erase=\d{4}-\d{2}-\d{2}/);
      await expect(
        page.getByRole('heading', { name: 'Your account is being deleted' }),
      ).toBeVisible();
      expect(await violations(page)).toEqual([]);
      // signed out: the app sends the browser to the sign-in page, and the password no longer works
      await page.goto('/assets');
      await expect(page).toHaveURL(/\/login/);
    });
  });

  test.describe('the only Administrator', () => {
    test.use({ session: MOCK_ACCOUNTS.owner });

    test('is refused up front, with the way out', async ({ page }) => {
      await gotoApp(page, '/account/delete');
      await expect(page.getByText(/You are the only Administrator of/)).toBeVisible();
      await expect(page.getByRole('link', { name: 'Open Users' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Delete my account' })).toHaveCount(0);
      expect(await violations(page)).toEqual([]);
    });
  });

  test.describe('public pages', () => {
    test.use({ session: 'none' });

    test('/delete-account works without signing in; the sign-in page does not link to it', async ({
      page,
    }) => {
      await page.goto('/login');
      await expect(page.getByRole('link', { name: /Delete your account/ })).toHaveCount(0);
      await page.goto('/delete-account');
      await expect(
        page.getByRole('heading', { level: 1, name: 'Delete your Asset Tracker account' }),
      ).toBeVisible();
      await expect(page.getByRole('heading', { name: 'What is kept' })).toBeVisible();
      expect(await violations(page)).toEqual([]);
    });

    test('the cancel link switches the account on again', async ({ page }) => {
      await page.goto(`/account-deletion/cancel?token=${MOCK_DELETION_TOKENS.cancel}`);
      await page.getByRole('button', { name: 'Cancel the deletion' }).click();
      await expect(page.getByRole('heading', { name: /is active again/ })).toBeVisible();
    });
  });
});
