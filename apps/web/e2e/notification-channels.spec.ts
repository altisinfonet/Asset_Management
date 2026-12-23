import type { Page } from '@playwright/test';
import { LANGUAGES } from '@assettracker/schemas';
import { MOCK_ACCOUNTS } from '../src/mocks/fixtures';
import { violations } from './axe';
import { expect, gotoApp, settled, test } from './fixtures';

/**
 * V1.1-3 (ED-108): Settings > Notification rules, the Channels section, against the mock API. An
 * Administrator adds a Slack channel, sends a test, pauses it and deletes it; axe finds nothing on the
 * section and its dialog in light and dark; in Arabic the section is right to left.
 */
// built from obviously fake parts: no link in the tests looks like a real one
const link = ['https:/', 'hooks.slack.com', 'services', 'FAKE', 'FAKE', 'not-a-secret-Q7w9'].join(
  '/',
);

const section = (page: Page) => page.getByRole('region', { name: 'Channels' });

async function open(page: Page): Promise<void> {
  await gotoApp(page, '/settings/notifications');
  await expect(section(page).getByRole('listitem')).toHaveCount(2);
  await settled(page);
}

test('add a Slack channel, send a test, pause and delete it', async ({ page }) => {
  await open(page);
  await section(page).getByRole('button', { name: 'Add a channel' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a channel' });
  await dialog.getByLabel(/^Name/).fill('Operations');
  await expect(dialog.getByRole('radio', { name: 'Slack' })).toBeChecked();
  await dialog.getByLabel(/^Link/).fill(link);
  await dialog.getByRole('button', { name: 'Send a test' }).click();
  await expect(dialog.getByText('It arrived.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Add channel' }).click();
  await expect(dialog).toBeHidden();

  const row = section(page).getByRole('listitem').filter({ hasText: 'Operations' });
  await expect(row).toContainText('…Q7w9');
  await expect(row).toContainText('Active');
  await expect(page.getByText(link)).toHaveCount(0);

  await row.getByRole('button', { name: 'Pause Operations' }).click();
  await expect(row).toContainText('Paused by you');

  await row.getByRole('button', { name: 'Delete Operations' }).click();
  const confirm = page.getByRole('dialog', { name: 'Delete this channel?' });
  await confirm.getByRole('button', { name: 'Delete' }).click();
  await expect(section(page).getByRole('listitem')).toHaveCount(2);
});

for (const scheme of ['light', 'dark'] as const) {
  test(`axe: the channels and the add dialog (${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await open(page);
    expect(await violations(page)).toEqual([]);
    await section(page).getByRole('button', { name: 'Add a channel' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add a channel' });
    await dialog.getByText('How to get the link in Slack').click();
    await dialog.getByLabel(/^Link/).fill(link);
    await dialog.getByRole('button', { name: 'Send a test' }).click();
    await expect(dialog.getByText('It arrived.')).toBeVisible();
    expect(await violations(page)).toEqual([]);
  });
}

test('no sideways scroll on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

test('in Arabic the section is right to left', async ({ page }) => {
  // the mock's language state (src/mocks/language-handlers.ts), as rtl.spec.ts seeds it
  const switches = Object.fromEntries(
    LANGUAGES.map((l) => [
      l.code,
      { available: l.code === 'en' || l.code === 'ar', beta: l.code !== 'en', updated_at: null },
    ]),
  );
  await page.addInitScript(
    ({ state }) => {
      window.localStorage.setItem('at-mock-languages', JSON.stringify(state));
      window.localStorage.setItem('assettracker.language', 'ar');
    },
    {
      state: {
        switches,
        organisations: {},
        people: { [MOCK_ACCOUNTS.owner.toLowerCase()]: { language: 'ar', locale: 'ar-AE' } },
      },
    },
  );
  await page.setViewportSize({ width: 1280, height: 900 });
  await gotoApp(page, '/settings/notifications');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  const heading = page.getByRole('heading', { level: 2, name: 'القنوات' });
  await expect(heading).toBeVisible();
  const channels = page.getByRole('region', { name: 'القنوات' });
  await expect(channels.getByRole('listitem')).toHaveCount(2);
  await settled(page);
  // the start side is on the right: the name sits right of the row's buttons
  const row = channels.getByRole('listitem').first();
  const name = (await row.getByText('IT team').boundingBox())!;
  const button = (await row.getByRole('button').last().boundingBox())!;
  expect(name.x).toBeGreaterThan(button.x);
  expect(await violations(page)).toEqual([]);
});
