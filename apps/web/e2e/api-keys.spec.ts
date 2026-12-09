import type { Page } from '@playwright/test';
import { MOCK_ACCOUNTS, MOCK_API_KEY_IDS } from '../src/mocks/fixtures';
import { violations } from './axe';
import { expect, gotoApp, settled, test } from './fixtures';

/**
 * M5-API-01 (ED-75): Settings > API keys against the mock API. The Administrator creates a key with a
 * preset, sees it once with Copy and an example, filters the list and revokes a key; the seeded list
 * shows a limited and a disabled key. axe in light and dark for the list, the create dialog and the
 * key shown once; no sideways scroll at 390, 768 and 1024 px. Roles without `apikey:manage` get the
 * 403 screen.
 */
const KEY = /^[A-Za-z0-9]{12}\.[A-Za-z0-9_-]{43}$/;

async function openList(page: Page): Promise<void> {
  await gotoApp(page, '/settings/api-keys');
  await expect(page.getByText('Nightly report export').filter({ visible: true })).toBeVisible();
  await settled(page);
}

async function openCreate(page: Page): Promise<void> {
  await openList(page);
  await page.getByRole('button', { name: 'Create API key' }).click();
  const dialog = page.getByRole('dialog', { name: 'Create API key' });
  await dialog.getByRole('button', { name: 'Custodian: check out / check in' }).click();
  await expect(dialog.getByText('6 chosen')).toBeVisible();
}

/** The create dialog with the Assets and Locations areas open and the permission codes shown. */
async function openCreateExpanded(page: Page): Promise<void> {
  await openCreate(page);
  const dialog = page.getByRole('dialog', { name: 'Create API key' });
  await dialog.getByRole('button', { name: /^Assets/ }).click();
  await dialog.getByRole('button', { name: /^Locations/ }).click();
  await dialog.getByRole('checkbox', { name: 'Show permission codes' }).click();
  await expect(dialog.getByText('location:manage')).toBeVisible();
}

async function createKey(page: Page): Promise<void> {
  await openCreate(page);
  const dialog = page.getByRole('dialog', { name: 'Create API key' });
  await dialog.getByLabel(/^Name/).fill('Helpdesk scanner');
  await dialog.getByRole('button', { name: 'Create key' }).click();
  await expect(page.getByTestId('api-key-secret')).toBeVisible();
}

test.describe('API keys', () => {
  test('create with a preset, the key once, filter, revoke', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await gotoApp(page, '/settings/organisation');
    await page
      .getByRole('navigation', { name: 'Settings sections' })
      .getByRole('link', { name: 'API keys' })
      .click();
    await expect(page).toHaveURL(/\/settings\/api-keys\/?$/);
    const table = page.getByRole('table', { name: 'API keys' });
    await expect(table.getByRole('row')).toHaveCount(6);
    await expect(table.getByTestId(`api-key-row-${MOCK_API_KEY_IDS.limited}`)).toContainText(
      'Limited: the owner no longer has See the audit log.',
    );
    await expect(table.getByTestId(`api-key-row-${MOCK_API_KEY_IDS.disabled}`)).toContainText(
      'Disabled',
    );

    await createKey(page);
    const done = page.getByRole('dialog', { name: 'Your new API key' });
    await expect(done.getByText('Copy it now. You will not see it again.')).toBeVisible();
    const secret = (await done.getByTestId('api-key-secret').textContent()) ?? '';
    expect(secret).toMatch(KEY);
    await expect(done.getByTestId('api-key-example')).toContainText(`Bearer ${secret}`);
    await done.getByRole('button', { name: 'Copy key' }).click();
    await expect(done.getByRole('button', { name: 'Copied', exact: true })).toBeVisible();
    await done.getByRole('button', { name: 'Done' }).click();
    await expect(table.getByRole('row')).toHaveCount(7);
    await expect(page.getByText(secret)).toHaveCount(0);

    // filter, kept in the address
    await page.getByRole('button', { name: 'Revoked' }).click();
    await expect(page).toHaveURL(/status=revoked/);
    await expect(table.getByRole('row')).toHaveCount(2);
    await page.getByRole('button', { name: 'All' }).click();
    await expect(table.getByRole('row')).toHaveCount(7);

    // revoke
    const kiosk = table.getByTestId(`api-key-row-${MOCK_API_KEY_IDS.kiosk}`);
    await kiosk.getByRole('button', { name: 'Revoke Stock kiosk' }).click();
    const confirm = page.getByRole('dialog', { name: 'Revoke key "Stock kiosk"?' });
    await expect(confirm).toContainText('Scripts using it stop working at once.');
    await confirm.getByRole('button', { name: 'Revoke key' }).click();
    await expect(kiosk).toContainText('Revoked');
    await expect(kiosk.getByRole('button', { name: /Revoke/ })).toHaveCount(0);
  });

  test('the permission picker: collapsed areas, tri-state, presets, codes toggle, keyboard', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openList(page);
    await page.getByRole('button', { name: 'Create API key' }).click();
    const dialog = page.getByRole('dialog', { name: 'Create API key' });
    const areas = dialog.locator('[data-testid^="api-key-area-"]');
    await expect(areas).toHaveCount(12);
    // collapsed: one row each, a summary, no checkboxes of single permissions, no codes
    const assets = dialog.getByTestId('api-key-area-assets');
    const assetsButton = assets.getByRole('button', { name: /^Assets/ });
    await expect(assetsButton).toHaveAttribute('aria-expanded', 'false');
    await expect(assetsButton).toContainText('None');
    await expect(dialog.getByRole('checkbox', { name: 'See assets' })).toBeHidden();
    await expect(dialog.getByText('asset:read')).toBeHidden();

    // a preset: the summaries follow, the areas stay collapsed, the area box is "mixed"
    await dialog.getByRole('button', { name: 'Read only' }).click();
    await expect(assetsButton).toContainText('3 of 11');
    await expect(assets.getByRole('checkbox', { name: 'All of Assets' })).toHaveAttribute(
      'aria-checked',
      'mixed',
    );
    await expect(assetsButton).toHaveAttribute('aria-expanded', 'false');

    // open with the keyboard, choose one permission, then the whole area
    await assetsButton.focus();
    await page.keyboard.press('Enter');
    await expect(assetsButton).toHaveAttribute('aria-expanded', 'true');
    const controlled = await assetsButton.getAttribute('aria-controls');
    await expect(page.locator(`[id="${controlled}"]`)).toBeVisible();
    await dialog.getByRole('checkbox', { name: 'Check out' }).check();
    await expect(assetsButton).toContainText('4 of 11');
    await assets.getByRole('checkbox', { name: 'All of Assets' }).check();
    await expect(assetsButton).toContainText('11 of 11');
    await expect(assets.getByRole('checkbox', { name: 'All of Assets' })).toBeChecked();
    await assets.getByRole('checkbox', { name: 'All of Assets' }).uncheck();
    await expect(assetsButton).toContainText('None');
    await dialog.getByRole('button', { name: 'Custodian: check out / check in' }).click();
    await expect(dialog.getByText('6 chosen')).toBeVisible();
    await dialog.getByRole('button', { name: 'Clear' }).click();
    await expect(dialog.getByText('0 chosen')).toBeVisible();

    // codes: off by default, a tooltip on the label, on with the toggle and remembered
    await expect(dialog.getByText('asset:read')).toBeHidden();
    await expect(dialog.getByTitle('asset:read')).toBeVisible();
    await dialog.getByRole('checkbox', { name: 'Show permission codes' }).check();
    await expect(dialog.getByText('asset:read', { exact: true })).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem('at.apiKeys.showCodes'))).toBe('1');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await page.getByRole('button', { name: 'Create API key' }).click();
    await expect(
      page
        .getByRole('dialog', { name: 'Create API key' })
        .getByRole('checkbox', { name: 'Show permission codes' }),
    ).toBeChecked();
  });

  test('the area list fits the dialog without a sideways scroll at 390 px', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openList(page);
    await page.getByRole('button', { name: 'Create API key' }).click();
    const dialog = page.getByRole('dialog', { name: 'Create API key' });
    const row = dialog.getByTestId('api-key-area-stock');
    const box = await row.boundingBox();
    const dialogBox = await dialog.boundingBox();
    expect(box!.width).toBeGreaterThan(dialogBox!.width - 60);
  });

  test('keys are cards on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openList(page);
    await expect(page.getByRole('table', { name: 'API keys' })).toBeHidden();
    await expect(page.getByTestId('api-key-cards').getByRole('listitem')).toHaveCount(5);
  });
});

for (const account of [MOCK_ACCOUNTS.viewer, MOCK_ACCOUNTS.manager]) {
  test.describe(`API keys as ${account}`, () => {
    test.use({ session: account });
    test('gets the 403 screen', async ({ page }) => {
      await gotoApp(page, '/settings/api-keys');
      await expect(page.getByTestId('access-denied')).toBeVisible();
    });
  });
}

interface Scenario {
  name: string;
  open: (page: Page) => Promise<void>;
}

const SCENARIOS: Scenario[] = [
  { name: 'api keys: list', open: openList },
  { name: 'api keys: create dialog with the permission picker', open: openCreate },
  {
    name: 'api keys: create dialog with areas open and codes shown',
    open: openCreateExpanded,
  },
  { name: 'api keys: key shown once', open: createKey },
];

test.describe('API keys: axe and widths', () => {
  test.describe.configure({ timeout: 60_000 });

  for (const scheme of ['light', 'dark'] as const) {
    for (const scenario of SCENARIOS) {
      test(`axe: ${scenario.name} (${scheme})`, async ({ page }) => {
        await page.emulateMedia({ colorScheme: scheme });
        await scenario.open(page);
        expect(await violations(page)).toEqual([]);
      });
    }
  }

  for (const width of [390, 768, 1024]) {
    for (const scenario of SCENARIOS) {
      test(`${scenario.name} at ${width}px: no sideways scroll`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        await scenario.open(page);
        await settled(page);
        const overflow = await page.evaluate(() => [
          document.documentElement.scrollWidth - document.documentElement.clientWidth,
          ...[...document.querySelectorAll('[data-testid="api-key-table-box"]')]
            .filter((el) => (el as HTMLElement).offsetParent !== null)
            .map((el) => el.scrollWidth - el.clientWidth),
        ]);
        for (const o of overflow) expect(o).toBeLessThanOrEqual(0);
        if (width === 390) expect(await violations(page)).toEqual([]);
      });
    }
  }
});
