import { GUIDES, SUPPORT_EMAIL } from '@assettracker/schemas';
import { MOCK_ACCOUNTS } from '../src/mocks/fixtures';
import { violations } from './axe';
import { expect, gotoApp, settled, test } from './fixtures';

/**
 * M6-TOPS-06 (ED-83): Help and support against the mock API. The user menu opens the page; the page shows the
 * support address, the guides and what happens when support needs to look into the data (an Administrator gets
 * the link to Settings > Support access, anybody else is told to ask their Administrator); Contact support refuses
 * a short message and, sent, shows the reference and "We reply by email".
 */
test.describe('Administrator', () => {
  test.use({ session: MOCK_ACCOUNTS.owner });

  test('the user menu opens Help and support; a message is checked, sent and answered with its reference', async ({
    page,
  }) => {
    await gotoApp(page, '/');
    await page.getByRole('button', { name: 'User menu' }).click();
    await page.getByRole('menuitem', { name: 'Help and support' }).click();
    await expect(page).toHaveURL(/\/help\/?$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Help and support' })).toBeVisible();
    await expect(page.getByRole('link', { name: SUPPORT_EMAIL })).toHaveAttribute(
      'href',
      `mailto:${SUPPORT_EMAIL}`,
    );
    await expect(page.getByRole('link', { name: 'Open Settings > Support access' })).toBeVisible();
    // the guides link to the public website (NEXT_PUBLIC_SITE_URL; the local site by default), in a new tab
    const labels = page.getByRole('link', { name: 'Print and apply labels (opens in a new tab)' });
    await expect(labels).toHaveAttribute(
      'href',
      'http://localhost:3005/help/03-print-and-apply-labels/',
    );
    await expect(labels).toHaveAttribute('target', '_blank');
    await expect(page.getByTestId('help-guide-list').getByRole('link')).toHaveCount(GUIDES.length);
    await expect(page.getByLabel('Your email address')).toHaveValue(MOCK_ACCOUNTS.owner);
    await settled(page);
    expect(await violations(page)).toEqual([]);

    // too short: refused on the page, nothing sent
    await page.getByLabel('Message').fill('Help me');
    await page.getByRole('button', { name: 'Send message' }).click();
    await expect(page.getByText('Write at least 10 characters.')).toBeVisible();

    await page.getByRole('radio', { name: 'Something is not working' }).check();
    await page
      .getByLabel('Message')
      .fill('Labels print blank on our Brother printer since this morning.');
    await page.getByRole('button', { name: 'Send message' }).click();
    const sent = page.getByTestId('help-sent');
    await expect(sent).toContainText(/We received your message SR-[0-9A-Z]{8}/);
    await expect(sent).toContainText(`We reply by email to ${MOCK_ACCOUNTS.owner}`);
    expect(await violations(page)).toEqual([]);

    // the link for Administrators goes to Settings > Support access
    await page.getByRole('link', { name: 'Open Settings > Support access' }).click();
    await expect(page.getByRole('heading', { name: 'Support access', exact: true })).toBeVisible();
  });
});

test.describe('not an Administrator', () => {
  test.use({ session: MOCK_ACCOUNTS.viewer });

  test('is told to ask their Administrator and can still contact support', async ({ page }) => {
    await gotoApp(page, '/help');
    await expect(page.getByText(/ask your Administrator/)).toBeVisible();
    await expect(page.getByRole('link', { name: 'Open Settings > Support access' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Send message' })).toBeVisible();
    await settled(page);
    expect(await violations(page)).toEqual([]);
  });
});
