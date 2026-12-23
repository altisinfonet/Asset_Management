import { MOCK_ACCOUNTS, MOCK_WEBHOOK_IDS } from '../src/mocks/fixtures';
import { expect, gotoApp, test } from './fixtures';

/**
 * M5-HOOK-01..03 (ED-74): Settings > Webhooks against the mock API. The Administrator adds an endpoint
 * and sees its signing secret once, sends a test event, opens the delivery, sends it again, pauses and
 * resumes the endpoint, rotates the secret and deletes the endpoint; the seeded log shows a failed
 * delivery and its replay. Roles without `webhook:manage` get the 403 screen. A test or replay settles
 * in the mock after about a second; the page reads it again until it has a result.
 */
const LONG = { timeout: 15_000 };
const SECRET = /^whsec_[A-Za-z0-9_-]{43}$/;

test.describe('webhooks', () => {
  test('add with the secret once, test, open, send again, pause, resume, rotate, delete', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await gotoApp(page, '/settings/organisation');
    await page
      .getByRole('navigation', { name: 'Settings sections' })
      .getByRole('link', { name: 'Webhooks' })
      .click();
    await expect(page).toHaveURL(/\/settings\/webhooks\/?$/);
    const endpoints = page.getByRole('table', { name: 'Webhook endpoints' });
    await expect(endpoints.getByRole('row')).toHaveCount(3);

    // add: the secret is shown once, with Copy
    await page.getByRole('button', { name: 'Add endpoint' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add webhook endpoint' });
    await dialog.getByLabel(/^Endpoint URL/).fill('https://hooks.example.com/asset-tracker');
    await dialog.getByLabel(/^Description/).fill('Chat alerts');
    // the groups start closed: open Assets and Stocktakes, choose one event in each
    await dialog.getByRole('button', { name: /^Assets/ }).click();
    await dialog.getByRole('checkbox', { name: /An asset was checked out/ }).click();
    await dialog.getByRole('button', { name: /^Stocktakes/ }).click();
    await dialog.getByRole('checkbox', { name: /A stocktake was finished/ }).click();
    await expect(dialog.getByText('2 chosen')).toBeVisible();
    await dialog.getByRole('button', { name: 'Add endpoint' }).click();
    const added = page.getByRole('dialog', { name: 'Endpoint added' });
    await expect(added.getByText('Copy this secret now. You will not see it again.')).toBeVisible();
    const secret = (await added.getByTestId('webhook-secret').textContent()) ?? '';
    expect(secret).toMatch(SECRET);
    await added.getByRole('button', { name: 'Copy secret' }).click();
    await expect(added.getByRole('button', { name: 'Copied', exact: true })).toBeVisible();
    await added.getByRole('button', { name: 'I have copied the secret' }).click();

    // the new endpoint's page; the secret is nowhere any more
    await expect(page).toHaveURL(/\/settings\/webhooks\/view\/?\?id=/);
    await expect(page.getByTestId('webhook-url')).toHaveText(
      'https://hooks.example.com/asset-tracker',
    );
    await expect(page.getByText(secret)).toHaveCount(0);
    await expect(
      page.getByText('No deliveries yet. Send a test event to see one here.'),
    ).toBeVisible();

    // test event: pending, then delivered
    await page.getByRole('button', { name: 'Send test event' }).click();
    const log = page.getByRole('table', { name: 'Deliveries' });
    const first = log.getByRole('row').nth(1);
    await expect(first).toContainText('ping');
    await expect(first).toContainText('Delivered', LONG);
    await expect(page.getByTestId('webhook-failures')).toHaveText('0');

    // open it: request, response, attempts; send it again
    await first.getByRole('button', { name: /^Details of the ping delivery/ }).click();
    const drawer = page.getByRole('dialog', { name: 'Delivery details' });
    await expect(drawer.getByTestId('webhook-request-url')).toHaveText(
      'POST https://hooks.example.com/asset-tracker',
    );
    await expect(drawer.getByTestId('webhook-request-body')).toContainText('"type": "ping"');
    await expect(drawer.getByTestId('webhook-response-status')).toContainText('200');
    await expect(drawer.getByTestId('webhook-attempts').getByRole('listitem')).toHaveCount(1);
    await drawer.getByRole('button', { name: 'Send again' }).click();
    await expect(drawer).toBeHidden();
    await expect(log.getByRole('row')).toHaveCount(3);
    await expect(log.getByRole('row').nth(1)).toContainText('Sent again');
    await expect(log.getByRole('row').nth(1)).toContainText('Delivered', LONG);

    // pause: Send again is refused with the reason; resume
    await page.getByRole('button', { name: 'Pause' }).click();
    await expect(page.getByTestId('webhook-status')).toHaveText('Paused by you');
    await expect(page.getByTestId('webhook-paused-banner')).toBeVisible();
    await log
      .getByRole('row')
      .nth(1)
      .getByRole('button', { name: /^Details of/ })
      .click();
    await expect(drawer.getByRole('button', { name: 'Send again' })).toBeDisabled();
    await expect(drawer.getByText('Resume the endpoint to send deliveries again.')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();
    await page.getByRole('button', { name: 'Resume' }).click();
    await expect(page.getByTestId('webhook-status')).toHaveText('Active');

    // rotate with the default overlap: the new secret once, and until when both are sent
    await page.getByRole('button', { name: 'More', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Rotate secret' }).click();
    const rotate = page.getByRole('dialog', { name: 'Rotate the signing secret?' });
    await expect(rotate.getByRole('radio', { name: /Keep the old secret working/ })).toBeChecked();
    await rotate.getByRole('button', { name: 'Rotate secret' }).click();
    const rotated = page.getByRole('dialog', { name: 'New signing secret' });
    const newSecret = (await rotated.getByTestId('webhook-secret').textContent()) ?? '';
    expect(newSecret).toMatch(SECRET);
    expect(newSecret).not.toBe(secret);
    await expect(rotated.getByTestId('webhook-overlap')).toContainText(
      'each request carries two signatures',
    );
    await rotated.getByRole('button', { name: 'I have copied the secret' }).click();
    await expect(page.getByTestId('webhook-secret-state')).toContainText(
      'The old secret also works until',
    );

    // edit the description
    await page.getByRole('button', { name: 'Edit' }).click();
    const edit = page.getByRole('dialog', { name: 'Edit webhook endpoint' });
    // the groups with a chosen event are open, the others closed
    await expect(edit.getByRole('button', { name: /^Assets/ })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    await expect(edit.getByRole('button', { name: /^Stocktakes/ })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    await expect(edit.getByRole('button', { name: /^Loans/ })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    await expect(edit.getByRole('checkbox', { name: /An asset was checked out/ })).toBeChecked();
    await edit.getByLabel(/^Description/).fill('Chat alerts (team)');
    await edit.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByText('Chat alerts (team)')).toBeVisible();

    // delete
    await page.getByRole('button', { name: 'More', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Delete' }).click();
    const confirm = page.getByRole('dialog', { name: 'Delete this endpoint?' });
    await confirm.getByRole('button', { name: 'Delete' }).click();
    await expect(page).toHaveURL(/\/settings\/webhooks\/?$/);
    await expect(endpoints.getByRole('row')).toHaveCount(3);
    await expect(endpoints).not.toContainText('hooks.example.com/asset-tracker');
  });

  test('the event picker: collapsed groups, tri-state, codes toggle, keyboard', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await gotoApp(page, '/settings/webhooks');
    await page.getByRole('button', { name: 'Add endpoint' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add webhook endpoint' });
    await expect(dialog.locator('[data-testid^="webhook-group-"]')).toHaveCount(4);
    const assets = dialog.getByTestId('webhook-group-assets');
    const assetsButton = assets.getByRole('button', { name: /^Assets/ });
    await expect(assetsButton).toHaveAttribute('aria-expanded', 'false');
    await expect(assetsButton).toContainText('None');
    await expect(dialog.getByRole('checkbox', { name: /An asset was checked in/ })).toBeHidden();
    await expect(dialog.getByText('asset.checked_in')).toBeHidden();

    // open with the keyboard, choose one event: the group box is "mixed"
    await assetsButton.focus();
    await page.keyboard.press('Enter');
    await expect(assetsButton).toHaveAttribute('aria-expanded', 'true');
    await dialog.getByRole('checkbox', { name: /An asset was checked in/ }).check();
    await expect(assetsButton).toContainText('1 of 5');
    await expect(assets.getByRole('checkbox', { name: 'All of Assets' })).toHaveAttribute(
      'aria-checked',
      'mixed',
    );
    await assets.getByRole('checkbox', { name: 'All of Assets' }).check();
    await expect(assetsButton).toContainText('5 of 5');
    await dialog.getByRole('button', { name: 'Select all' }).click();
    await expect(dialog.getByText('8 chosen')).toBeVisible();
    await dialog.getByRole('button', { name: 'Clear all' }).click();
    await expect(dialog.getByText('0 chosen')).toBeVisible();

    // codes: off by default, a tooltip on the label, on with the toggle and remembered
    await expect(dialog.getByTitle('asset.checked_in')).toBeVisible();
    await dialog.getByRole('checkbox', { name: 'Show event codes' }).check();
    await expect(dialog.getByText('asset.checked_in', { exact: true })).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem('at.webhooks.showCodes'))).toBe('1');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await page.getByRole('button', { name: 'Add endpoint' }).click();
    await expect(
      page
        .getByRole('dialog', { name: 'Add webhook endpoint' })
        .getByRole('checkbox', { name: 'Show event codes' }),
    ).toBeChecked();
  });

  test('the seeded log shows a failed delivery with its 8 attempts and its successful replay', async ({
    page,
  }) => {
    await gotoApp(page, '/settings/webhooks');
    await page
      .getByRole('link', { name: 'https://helpdesk.example.com/hooks/asset-tracker' })
      .click();
    await expect(page.getByTestId('webhook-url')).toHaveText(
      'https://helpdesk.example.com/hooks/asset-tracker',
    );
    const log = page.getByRole('table', { name: 'Deliveries' });
    // at 1280 px the whole table fits its box: no sideways scroll, the first row's Details in view
    await page.setViewportSize({ width: 1280, height: 900 });
    const box = log.locator('xpath=..');
    expect(await box.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    const details = log
      .getByRole('row')
      .nth(1)
      .getByRole('button', { name: /^Details of/ });
    const button = (await details.boundingBox())!;
    const frame = (await box.boundingBox())!;
    expect(button.x + button.width).toBeLessThanOrEqual(frame.x + frame.width);
    expect(button.x + button.width).toBeLessThanOrEqual(1280);
    const dead = log.getByTestId(`webhook-delivery-${MOCK_WEBHOOK_IDS.dead}`);
    await expect(dead).toContainText('Failed');
    await expect(dead).toContainText('500');
    await expect(log.getByTestId(`webhook-delivery-${MOCK_WEBHOOK_IDS.replay}`)).toContainText(
      'Sent again',
    );
    await dead.getByRole('button', { name: /^Details of/ }).click();
    const drawer = page.getByRole('dialog', { name: 'Delivery details' });
    await expect(drawer.getByTestId('webhook-attempts').getByRole('listitem')).toHaveCount(8);
    await expect(drawer.getByText('database unavailable')).toBeVisible();
    await page.keyboard.press('Escape');

    // filters and paging
    await expect(log.getByRole('row')).toHaveCount(26);
    await page.getByRole('button', { name: 'Load more' }).click();
    await expect(log.getByRole('row')).toHaveCount(30);
    await page.getByRole('combobox', { name: 'Status' }).click();
    await page.getByRole('option', { name: 'Failed' }).click();
    await expect(log.getByRole('row')).toHaveCount(2);
  });

  test('the endpoint paused after failures explains itself', async ({ page }) => {
    await gotoApp(page, `/settings/webhooks/view?id=${MOCK_WEBHOOK_IDS.crm}`);
    await expect(page.getByTestId('webhook-status')).toHaveText('Paused after failures');
    await expect(page.getByTestId('webhook-paused-banner')).toContainText(
      'We paused this endpoint because it failed again and again.',
    );
  });
});

for (const account of [MOCK_ACCOUNTS.viewer, MOCK_ACCOUNTS.manager]) {
  test.describe(`webhooks as ${account}`, () => {
    test.use({ session: account });
    test('gets the 403 screen', async ({ page }) => {
      await gotoApp(page, '/settings/webhooks');
      await expect(page.getByTestId('access-denied')).toBeVisible();
      await gotoApp(page, `/settings/webhooks/view?id=${MOCK_WEBHOOK_IDS.helpdesk}`);
      await expect(page.getByTestId('access-denied')).toBeVisible();
    });
  });
}
