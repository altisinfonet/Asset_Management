import type { Page } from '@playwright/test';
import { violations } from './axe';
import { expect, settled, test } from './fixtures';
import { choose } from './m2-helpers';

/**
 * Categories of accessories and consumables (0.2.14): Settings > Categories lists every kind with
 * a Kind filter, creates a category of a kind, archives and restores one; the accessory and
 * consumable form creates a category of its kind without leaving the form. axe in light and dark.
 */
async function newCategory(page: Page, name: string, kind: 'Accessory' | 'Consumable') {
  await page.getByRole('button', { name: 'New category' }).click();
  const dialog = page.getByRole('dialog', { name: 'New category' });
  await choose(page, dialog.getByRole('combobox', { name: /^Kind/ }), kind, true);
  // tag prefixes are for asset categories only
  await expect(dialog.getByLabel('Tag prefix')).toHaveCount(0);
  await dialog.getByLabel(/^Name/).fill(name);
  await dialog.getByRole('button', { name: 'Create category' }).click();
  await expect(dialog).toBeHidden();
}

test.describe('categories of every kind', () => {
  test('creates accessory and consumable categories, filters by kind, archives and restores one', async ({
    page,
  }) => {
    await page.goto('/settings/categories');
    await expect(page.getByRole('row', { name: /Laptop/ })).toContainText('Asset');
    await expect(page.getByRole('row', { name: /Chargers/ })).toContainText('Accessory');

    await newCategory(page, 'Headsets', 'Accessory');
    await newCategory(page, 'Toner cartridges', 'Consumable');
    const headsets = page.getByRole('row', { name: /Headsets/ });
    await expect(headsets).toContainText('Accessory');
    // custom fields are for asset categories only: a dash, no link
    await expect(headsets.getByRole('link')).toHaveCount(0);
    await expect(headsets).toContainText('Custom fields apply to asset categories only');
    await expect(page.getByRole('row', { name: /Toner cartridges/ })).toContainText('Consumable');

    await choose(page, page.getByRole('combobox', { name: 'Kind' }), 'Consumable', true);
    await expect(page.getByRole('row', { name: /Toner cartridges/ })).toBeVisible();
    await expect(page.getByRole('row', { name: /Headsets/ })).toHaveCount(0);
    await expect(page.getByRole('row', { name: /Laptop/ })).toHaveCount(0);
    await choose(page, page.getByRole('combobox', { name: 'Kind' }), 'All kinds', true);

    // an accessory category in use says how many accessories use it, and the API refuses
    await page.getByRole('button', { name: 'Archive Chargers' }).click();
    const refused = page.getByRole('dialog', { name: 'Archive Chargers?' });
    await expect(refused.getByRole('status')).toContainText('4 accessories use this category');
    await refused.getByRole('button', { name: 'Cancel' }).click();

    await page.getByRole('button', { name: 'Archive Headsets' }).click();
    const confirm = page.getByRole('dialog', { name: 'Archive Headsets?' });
    await expect(confirm).toContainText('cannot be chosen for new accessories');
    await expect(confirm.getByRole('status')).toHaveText('No accessories use this category.');
    await confirm.getByRole('button', { name: 'Archive' }).click();
    await expect(page.getByRole('row', { name: /Headsets/ })).toHaveCount(0);

    await page.getByRole('checkbox', { name: 'Show archived' }).click();
    await expect(page.getByRole('row', { name: /Headsets/ })).toContainText('archived');
    await page.getByRole('button', { name: 'Restore Headsets' }).click();
    await expect(page.getByText('Category restored.').first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Archive Headsets' })).toBeVisible();
  });

  test('the accessory form creates a category of its kind and selects it', async ({ page }) => {
    await page.goto('/stock');
    await page.getByRole('button', { name: 'New accessory' }).click();
    const form = page.getByRole('dialog', { name: 'New accessory' });
    await form.getByRole('textbox', { name: /^Name/ }).fill('Wireless mouse');
    await form.getByRole('button', { name: 'New category' }).click();
    const small = page.getByRole('dialog', { name: 'New accessory category' });
    await small.getByLabel(/^Name/).fill('Mice');
    await small.getByRole('button', { name: 'Create category' }).click();
    await expect(small).toBeHidden();
    // the outer form stays open with the new category chosen
    await expect(form.getByRole('combobox', { name: /^Category/ })).toHaveText('Mice');
    await form.getByRole('spinbutton', { name: /^Total quantity/ }).fill('5');
    await form.getByRole('button', { name: 'Create', exact: true }).click();
    await expect(page).toHaveURL(/\/stock\/view\/?\?kind=accessory&id=/);
    await expect(page.getByRole('heading', { level: 1, name: 'Wireless mouse' })).toBeVisible();

    // the category is listed in Settings > Categories as an accessory category
    await page.goto('/settings/categories');
    await expect(page.getByRole('row', { name: /^Mice/ })).toContainText('Accessory');
  });
});

const SCENARIOS: Array<{ name: string; open: (p: Page) => Promise<void> }> = [
  {
    name: 'settings: categories of every kind, with archived ones',
    open: async (p) => {
      await p.goto('/settings/categories');
      await p.getByRole('checkbox', { name: 'Show archived' }).click();
      await expect(p.getByRole('button', { name: 'Restore Old adapters' })).toBeVisible();
      await settled(p);
    },
  },
  {
    name: 'settings: new category form with the kind',
    open: async (p) => {
      await p.goto('/settings/categories');
      await p.getByRole('button', { name: 'New category' }).click();
      await expect(p.getByRole('dialog', { name: 'New category' })).toBeVisible();
    },
  },
  {
    name: 'settings: archive an accessory category',
    open: async (p) => {
      await p.goto('/settings/categories');
      await p.getByRole('button', { name: 'Archive Peripherals' }).click();
      await expect(
        p.getByRole('dialog', { name: 'Archive Peripherals?' }).getByRole('status'),
      ).toHaveText('No accessories use this category.');
    },
  },
  {
    name: 'stock: consumable form with the New category dialog open',
    open: async (p) => {
      await p.goto('/stock?kind=consumable');
      await p.getByRole('button', { name: 'New consumable' }).click();
      await p
        .getByRole('dialog', { name: 'New consumable' })
        .getByRole('button', { name: 'New category' })
        .click();
      await expect(p.getByRole('dialog', { name: 'New consumable category' })).toBeVisible();
    },
  },
];

for (const scheme of ['light', 'dark'] as const) {
  for (const scenario of SCENARIOS) {
    test(`axe: ${scenario.name} (${scheme})`, async ({ page: p }) => {
      await p.emulateMedia({ colorScheme: scheme });
      await scenario.open(p);
      expect(await violations(p)).toEqual([]);
    });
  }
}

test.describe('categories at 375, 768 and 1440 px', () => {
  for (const width of [375, 768, 1440]) {
    test(`/settings/categories has no horizontal page scroll at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/settings/categories');
      await expect(page.getByRole('row', { name: /Chargers/ })).toBeVisible();
      await settled(page);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);
    });
  }
});
