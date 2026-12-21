import { MOCK_ACCOUNTS, MOCK_PASSWORD } from '../src/mocks/fixtures';
import { expect, test } from './fixtures';

/**
 * "Sign in with Google" and "Sign in with Microsoft" (ED-98) against the mock API, whose stand-in provider answers at
 * once: Google is the account of the mock owner (signs in), Microsoft a new person whose email it verified (the
 * sign-up form, then "Create your organisation"). The real provider pages are only reached on the Cloud.
 */
test.describe('signed out', () => {
  test.use({ session: 'none' });

  test('Sign in with Google lands on the dashboard; the code is not left in the address bar', async ({
    page,
  }) => {
    await page.goto('/login');
    await page.getByRole('button', { name: 'Sign in with Google' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeVisible();
    await expect(page).not.toHaveURL(/code=/);
  });

  test('Sign up with Microsoft asks for the name, a password and the Terms, then the organisation', async ({
    page,
  }) => {
    await page.goto('/signup');
    await page.getByRole('button', { name: 'Sign up with Microsoft' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Finish signing up' })).toBeVisible();
    await expect(page).toHaveURL(/\/auth\/callback\/microsoft\/$/);
    await page.getByLabel(/^Password/).fill('a long enough password');
    await page.getByRole('checkbox').check();
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(
      page.getByRole('heading', { level: 1, name: 'Create your organisation' }),
    ).toBeVisible();
  });
});

test.describe('signed in', () => {
  test.use({ session: MOCK_ACCOUNTS.owner });

  test('Account > Security links Google after the password and unlinks it', async ({ page }) => {
    await page.goto('/account/security');
    const google = page.getByTestId('federated-google');
    await expect(google.getByText('Not linked')).toBeVisible();
    await page.getByRole('button', { name: 'Link Google' }).click();
    const dialog = page.getByRole('dialog', { name: 'Link Google' });
    await dialog.getByLabel(/^Current password/).fill(MOCK_PASSWORD);
    await dialog.getByRole('button', { name: 'Continue to Google' }).click();
    await expect(page.getByText('Google is linked. You can now sign in with it.')).toBeVisible();
    await expect(page).toHaveURL(/\/account\/security\/?$/);
    await expect(google.getByText('Linked', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Unlink Google' }).click();
    await page
      .getByRole('dialog', { name: 'Unlink Google?' })
      .getByRole('button', { name: 'Unlink' })
      .click();
    await expect(page.getByText('Google was unlinked.', { exact: true })).toBeVisible();
    await expect(google.getByText('Not linked')).toBeVisible();
  });
});
