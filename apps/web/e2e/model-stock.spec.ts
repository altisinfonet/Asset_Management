import type { Page } from '@playwright/test';
import { MOCK_ACCOUNTS } from '../src/mocks/fixtures';
import { uid } from '../src/mocks/registry-fixtures';
import { violations } from './axe';
import { expect, settled, test } from './fixtures';
import { api, loadApp } from './w3-helpers';

/**
 * Model stock and receiving (M2-REG-04, ED-42): the Models tab of Stock with the units of each model
 * by state (each number opens the asset list with that filter), one model's page, receiving units
 * with a serial number per line (a taken serial is flagged on its line, fixed, then the assets are
 * created), printing the labels of exactly those assets and listing them. Then axe in light and dark
 * for the new screens, and the layout at the three reference widths.
 */
const LATITUDE = uid('model', 4);
const EB_X49 = uid('model', 9);

/** A serial number a live asset of the seed already has, and that asset's tag. */
async function takenSerial(page: Page): Promise<{ serial: string; tag: string }> {
  const page1 = await api<{ data: Array<{ serial: string | null; asset_tag: string }> }>(
    page,
    'GET',
    '/v1/assets?limit=1&sort=asset_tag',
  );
  const asset = page1.json.data[0]!;
  return { serial: asset.serial!, tag: asset.asset_tag };
}

const countOf = async (page: Page, testId: string) =>
  Number(
    await page
      .getByRole('row', { name: /Latitude 5440/ })
      .getByTestId(testId)
      .innerText(),
  );

const unique = (n: number) =>
  Array.from({ length: n }, (_, i) => `E2E-${Date.now().toString(36)}-${i + 1}`);

test.describe('model stock', () => {
  test('the Models tab, its count links and the model page', async ({ page }) => {
    await page.goto('/stock?kind=model');
    await expect(page.getByRole('tab', { name: 'Models' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    const row = page.getByRole('row', { name: /Latitude 5440/ });
    await expect(row).toBeVisible();
    await expect(page.getByRole('row', { name: /EB-X49/ })).toContainText('Low stock');
    const inStock = await countOf(page, 'count-in_stock');

    // the In stock number opens the asset list with the same filter, and the same count
    await row.getByTestId('count-in_stock').click();
    await expect(page).toHaveURL(
      new RegExp(`/assets/?\\?model_id=${LATITUDE}&state_type=deployable`),
    );
    await expect(page.getByTestId('assets-range')).toContainText(`of ${inStock}`);
    await expect(page.getByRole('combobox', { name: 'Model' })).toContainText('Latitude 5440');

    // Total is every live unit: the asset list of the model shows the same number
    await page.goBack();
    const total = await countOf(page, 'count-total');
    await page
      .getByRole('row', { name: /Latitude 5440/ })
      .getByTestId('count-total')
      .click();
    await expect(page).toHaveURL(new RegExp(`/assets/?\\?model_id=${LATITUDE}$`));
    await expect(page.getByTestId('assets-range')).toContainText(`of ${total}`);

    await page.goBack();
    await page.getByRole('checkbox', { name: 'Low stock only' }).click();
    await expect(page.getByTestId('model-stock-range')).toHaveText('Showing 1-1 of 1');
    await page.getByRole('link', { name: 'EB-X49', exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/stock/model/?\\?id=${EB_X49}`));
    await expect(page.getByRole('heading', { level: 1, name: 'EB-X49' })).toBeVisible();
    await expect(page.getByTestId('model-minimum')).toHaveText('3');
    await expect(page.getByTestId('model-low-banner')).toContainText('(minimum 3)');
  });

  test('receive units: a taken serial is flagged, fixed, created; their labels and their list', async ({
    page,
  }) => {
    await loadApp(page);
    const taken = await takenSerial(page);
    await page.goto('/stock?kind=model');
    await expect(page.getByRole('row', { name: /Latitude 5440/ })).toBeVisible();
    const before = {
      total: await countOf(page, 'count-total'),
      inStock: await countOf(page, 'count-in_stock'),
    };

    await page.getByRole('link', { name: 'Latitude 5440', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Latitude 5440' })).toBeVisible();
    await page.getByRole('link', { name: 'Receive units' }).click();
    await expect(page).toHaveURL(new RegExp(`/stock/receive/?\\?model=${LATITUDE}`));
    await expect(page.getByRole('combobox', { name: /Model/ })).toHaveValue('Dell Latitude 5440');

    // a scanner types each serial and Enter: a new line, never a submit
    const [a, b, c] = unique(3);
    const serials = page.getByRole('textbox', { name: /Serial numbers, one per line/ });
    await serials.click();
    for (const serial of [a!, taken.serial, c!]) {
      await page.keyboard.type(serial);
      await page.keyboard.press('Enter');
    }
    await expect(page.getByTestId('serial-count')).toContainText('3 serial numbers');
    await expect(page.getByTestId('serial-problems')).toContainText(
      `Line 2: Serial number ${taken.serial} is already used by ${taken.tag}.`,
    );
    const create = page.getByRole('button', { name: /^Create \d+ assets?$/ });
    await expect(create).toBeDisabled();

    await serials.fill([a, b, c].join('\n'));
    await expect(page.getByTestId('serial-problems')).toHaveCount(0);
    await page.getByLabel('Order number').fill('PO-E2E');
    await expect(create).toBeEnabled();
    await create.click();
    await expect(page.getByRole('heading', { name: '3 assets created' })).toBeVisible();

    // the print-labels dialog for exactly these assets
    await page.getByRole('button', { name: 'Print labels for these assets' }).click();
    const dialog = page.getByRole('dialog', { name: 'Print labels' });
    await expect(dialog.getByTestId('labels-source')).toHaveText(
      '3 assets match the current filter',
    );
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();

    // ... and the asset list of the receipt
    await page.getByRole('link', { name: 'View assets' }).click();
    await expect(page).toHaveURL(/\/assets\/?\?receipt_id=/);
    await expect(page.getByTestId('assets-range')).toHaveText('Showing 1-3 of 3');
    await expect(page.getByTestId('receipt-filter')).toContainText('Received together');
    await expect(page.getByRole('row', { name: /Latitude 5440/ })).toHaveCount(3);

    // the Models tab counts them
    await page.goto('/stock?kind=model');
    await expect(page.getByRole('row', { name: /Latitude 5440/ })).toBeVisible();
    await expect.poll(async () => countOf(page, 'count-total')).toBe(before.total + 3);
    expect(await countOf(page, 'count-in_stock')).toBe(before.inStock + 3);
  });

  test('the Assets page offers Receive units next to New asset', async ({ page }) => {
    await page.goto('/assets');
    await expect(page.getByRole('link', { name: 'Receive units' })).toHaveAttribute(
      'href',
      /\/stock\/receive\/?$/,
    );
  });
});

test.describe('model stock for a reader', () => {
  test.use({ session: MOCK_ACCOUNTS.viewer });

  test('sees the counts but no Receive units and no Edit minimum', async ({ page }) => {
    await page.goto('/stock?kind=model');
    await expect(page.getByRole('row', { name: /Latitude 5440/ })).toBeVisible();
    await expect(page.getByRole('link', { name: /Receive units/ })).toHaveCount(0);
    await page.goto(`/stock/model?id=${EB_X49}`);
    await expect(page.getByRole('heading', { level: 1, name: 'EB-X49' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Edit minimum' })).toHaveCount(0);
    await page.goto('/stock/receive');
    await expect(
      page.getByRole('heading', { name: 'You do not have access to this page' }),
    ).toBeVisible();
  });
});

// ---- axe in light and dark, and the layout at three widths ---------------------------------------

interface Scenario {
  name: string;
  open: (page: Page) => Promise<void>;
}

const SCENARIOS: Scenario[] = [
  {
    name: 'stock: models tab',
    open: async (p) => {
      await p.goto('/stock?kind=model');
      await expect(p.getByRole('row', { name: /EB-X49/ })).toContainText('Low stock');
      await settled(p);
    },
  },
  {
    name: 'stock: one model',
    open: async (p) => {
      await p.goto(`/stock/model?id=${EB_X49}`);
      await expect(p.getByTestId('model-low-banner')).toBeVisible();
      await settled(p);
    },
  },
  {
    name: 'stock: edit minimum dialog',
    open: async (p) => {
      await p.goto(`/stock/model?id=${EB_X49}`);
      await p.getByRole('button', { name: 'Edit minimum' }).click();
      await expect(p.getByRole('dialog', { name: 'Minimum in stock of EB-X49' })).toBeVisible();
    },
  },
  {
    name: 'stock: receive with problems',
    open: async (p) => {
      await loadApp(p);
      const taken = await takenSerial(p);
      await p.goto(`/stock/receive?model=${LATITUDE}`);
      const [a] = unique(1);
      await p
        .getByRole('textbox', { name: /Serial numbers, one per line/ })
        .fill([a, taken.serial, a].join('\n'));
      await expect(p.getByTestId('serial-problems')).toContainText('already used by');
      await settled(p);
    },
  },
  {
    name: 'stock: receive done',
    open: async (p) => {
      await p.goto(`/stock/receive?model=${LATITUDE}`);
      await p
        .getByRole('textbox', { name: /Serial numbers, one per line/ })
        .fill(unique(2).join('\n'));
      const create = p.getByRole('button', { name: 'Create 2 assets' });
      await expect(create).toBeEnabled();
      await create.click();
      await expect(p.getByRole('heading', { name: '2 assets created' })).toBeVisible();
    },
  },
  {
    name: 'assets: the assets of a receipt',
    open: async (p) => {
      await loadApp(p);
      const receipt = await api<{ id: string }>(p, 'POST', '/v1/asset-receipts', {
        model_id: LATITUDE,
        serials: unique(2),
      });
      await p.goto(`/assets?receipt_id=${receipt.json.id}`);
      await expect(p.getByTestId('assets-range')).toHaveText('Showing 1-2 of 2');
      await settled(p);
    },
  },
];

for (const scheme of ['light', 'dark'] as const) {
  for (const scenario of SCENARIOS) {
    test(`axe: ${scenario.name} (${scheme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await scenario.open(page);
      expect(await violations(page)).toEqual([]);
    });
  }
}

test.describe('responsive layout of the model stock screens (375, 768, 1440)', () => {
  const FIT = ['stock: models tab', 'stock: one model', 'stock: receive with problems'];
  for (const width of [375, 768, 1440]) {
    for (const scenario of SCENARIOS.filter((s) => FIT.includes(s.name))) {
      test(`${scenario.name} has no horizontal page scroll at ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        await scenario.open(page);
        await settled(page);
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(overflow).toBeLessThanOrEqual(0);
      });
    }
  }
});
