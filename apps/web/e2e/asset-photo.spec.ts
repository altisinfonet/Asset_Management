import type { Page } from '@playwright/test';
import { violations } from './axe';
import { assetId, expect, settled, test } from './fixtures';
import { PNG } from './m2-helpers';

/**
 * The asset's main photo (ED-46) against the mock API: chosen in the new-asset form and uploaded
 * once the asset exists, shown at the top of the asset page (opens the full picture), replaced and
 * removed in the edit form; axe in light and dark for the form and the page with and without one.
 */
const photo = (page: Page) => page.getByRole('group', { name: 'Photo' });

async function choose(page: Page, label: RegExp | string, option: RegExp | string) {
  await page.getByRole('combobox', { name: label }).click();
  await page.getByRole('option', { name: option }).click();
}

async function pickPhoto(page: Page, name = 'front.png') {
  await photo(page)
    .locator('input[type=file]')
    .setInputFiles({ name, mimeType: 'image/png', buffer: PNG });
}

/** Edit an asset and give it a photo through the form; ends on the asset page. */
async function addPhotoByEdit(page: Page, n: number, name = 'desk.png') {
  await page.goto(`/assets/edit?id=${assetId(n)}`);
  await expect(photo(page)).toBeVisible();
  await pickPhoto(page, name);
  // uploaded against the asset and scanned (the mock scanner answers after 1.5 s)
  await expect(
    photo(page).getByText('Ready. It becomes the asset photo when you save.'),
  ).toBeVisible({
    timeout: 15_000,
  });
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByTestId('asset-tag')).toBeVisible();
}

test.describe('asset photo', () => {
  test('a new asset gets the photo chosen in the form, shown at the top of its page', async ({
    page,
  }) => {
    await page.goto('/assets/new');
    await choose(page, /^Category/, 'Projector');
    await page.getByLabel('Lamp hours').fill('10');
    await pickPhoto(page, 'projector.png');
    await expect(photo(page).getByText('projector.png')).toBeVisible();
    await expect(
      photo(page).getByText('Uploaded and checked for viruses when you save.'),
    ).toBeVisible();
    await expect(photo(page).getByRole('img', { name: 'Preview of projector.png' })).toBeVisible();
    await page.getByRole('button', { name: 'Save', exact: true }).click();

    const tag = page.getByTestId('asset-tag');
    await expect(tag).toBeVisible({ timeout: 15_000 });
    const open = page.getByRole('button', { name: /^Open the photo of / });
    await expect(open).toBeVisible();
    await open.click();
    const dialog = page.getByRole('dialog', { name: /^Photo of / });
    await expect(dialog.getByRole('img', { name: /^Photo of / })).toBeVisible();
    await expect(
      dialog.getByRole('link', { name: 'Open the original in a new tab' }),
    ).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();

    // the file is listed under Attachments, marked as the photo
    await page.getByRole('tab', { name: 'Attachments' }).click();
    await expect(
      page
        .getByRole('list', { name: 'Attached files' })
        .getByRole('listitem')
        .filter({ hasText: 'projector.png' }),
    ).toContainText('Asset photo');
  });

  test('replace and remove in the edit form; deleting the photo file says what to do', async ({
    page,
  }) => {
    await addPhotoByEdit(page, 8, 'first.png');
    await expect(page.getByRole('button', { name: /^Open the photo of AT-00008/ })).toBeVisible();

    await page.goto(`/assets/view?id=${assetId(8)}&tab=attachments`);
    await page.getByRole('button', { name: 'Delete first.png' }).click();
    const dialog = page.getByRole('dialog', { name: 'Delete first.png?' });
    await dialog.getByRole('button', { name: 'Delete' }).click();
    await expect(
      dialog.getByText(/This file is the photo of the asset\. Remove it as the photo first/),
    ).toBeVisible();
    await dialog.getByRole('button', { name: 'Cancel' }).click();

    await page.goto(`/assets/edit?id=${assetId(8)}`);
    await expect(photo(page).getByText('Current photo')).toBeVisible();
    const chooser = page.waitForEvent('filechooser');
    await photo(page).getByRole('button', { name: 'Replace photo' }).click();
    await (await chooser).setFiles({ name: 'second.png', mimeType: 'image/png', buffer: PNG });
    await expect(
      photo(page).getByText('Ready. It becomes the asset photo when you save.'),
    ).toBeVisible({
      timeout: 15_000,
    });
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await page.getByRole('tab', { name: 'Attachments' }).click();
    const files = page.getByRole('list', { name: 'Attached files' });
    await expect(files.getByRole('listitem').filter({ hasText: 'second.png' })).toContainText(
      'Asset photo',
    );
    await expect(files.getByRole('listitem').filter({ hasText: 'first.png' })).not.toContainText(
      'Asset photo',
    );

    await page.goto(`/assets/edit?id=${assetId(8)}`);
    await photo(page).getByRole('button', { name: 'Remove photo' }).click();
    await expect(
      photo(page).getByText(/The photo is removed from the asset when you save/),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByTestId('asset-tag')).toBeVisible();
    await expect(page.getByRole('button', { name: /^Open the photo of/ })).toHaveCount(0);
    await expect(page.getByTestId('asset-photo')).toHaveCount(0);
  });
});

/** The file names listed on the asset's Attachments tab. */
async function attachedNames(page: Page): Promise<string[]> {
  await page.getByRole('tab', { name: 'Attachments' }).click();
  const files = page.getByRole('list', { name: 'Attached files' });
  await expect(files.or(page.getByText('No files attached yet.'))).toBeVisible();
  await settled(page);
  return (await files.getByRole('listitem').allTextContents()).map((text) => text.trim());
}

const READY = 'Ready. It becomes the asset photo when you save.';

test.describe('a picked photo that is not saved is deleted (ED-48)', () => {
  test('Cancel: the picked photo does not stay under Attachments', async ({ page }) => {
    await page.goto(`/assets/edit?id=${assetId(14)}`);
    await pickPhoto(page, 'never-saved.png');
    await expect(photo(page).getByText(READY)).toBeVisible({ timeout: 15_000 });
    await page.getByRole('link', { name: 'Cancel' }).click();
    await expect(page.getByTestId('asset-tag')).toBeVisible();
    await expect
      .poll(async () => (await attachedNames(page)).join('|'))
      .not.toContain('never-saved.png');
  });

  test('a pick replaced before Save is deleted; only the saved one stays', async ({ page }) => {
    await page.goto(`/assets/edit?id=${assetId(15)}`);
    await pickPhoto(page, 'replaced.png');
    await expect(photo(page).getByText(READY)).toBeVisible({ timeout: 15_000 });
    const chooser = page.waitForEvent('filechooser');
    await photo(page).getByRole('button', { name: 'Replace photo' }).click();
    await (await chooser).setFiles({ name: 'kept.png', mimeType: 'image/png', buffer: PNG });
    await expect(photo(page).getByText('kept.png')).toBeVisible();
    await expect(photo(page).getByText(READY)).toBeVisible({ timeout: 15_000 });
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByTestId('asset-tag')).toBeVisible();
    const names = await attachedNames(page);
    expect(names.filter((n) => n.includes('kept.png'))).toHaveLength(1);
    expect(names.join('|')).not.toContain('replaced.png');
    expect(names.find((n) => n.includes('kept.png'))).toContain('Asset photo');
  });

  test('Remove after a pick deletes the pick; the form saves without a photo', async ({ page }) => {
    await page.goto(`/assets/edit?id=${assetId(16)}`);
    await pickPhoto(page, 'dropped.png');
    await expect(photo(page).getByText(READY)).toBeVisible({ timeout: 15_000 });
    await photo(page).getByRole('button', { name: 'Remove photo' }).click();
    await expect(photo(page).getByRole('button', { name: 'Add photo' })).toBeVisible();
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByTestId('asset-tag')).toBeVisible();
    expect((await attachedNames(page)).join('|')).not.toContain('dropped.png');
  });
});

interface Scenario {
  name: string;
  open: (page: Page) => Promise<void>;
}

const SCENARIOS: Scenario[] = [
  {
    name: 'new asset form without a photo',
    open: async (p) => {
      await p.goto('/assets/new');
      await choose(p, /^Category/, 'Projector');
      await expect(photo(p).getByRole('button', { name: 'Add photo' })).toBeVisible();
    },
  },
  {
    name: 'new asset form with a chosen photo',
    open: async (p) => {
      await p.goto('/assets/new');
      await choose(p, /^Category/, 'Projector');
      await pickPhoto(p);
      await expect(photo(p).getByRole('button', { name: 'Replace photo' })).toBeVisible();
    },
  },
  {
    name: 'edit form with a photo',
    open: async (p) => {
      await addPhotoByEdit(p, 9);
      await p.goto(`/assets/edit?id=${assetId(9)}`);
      await expect(photo(p).getByText('Current photo')).toBeVisible();
      await expect(photo(p).locator('img')).toBeVisible();
    },
  },
  {
    name: 'asset page without a photo',
    open: async (p) => {
      await p.goto(`/assets/view?id=${assetId(10)}`);
      await expect(p.getByTestId('asset-tag')).toBeVisible();
      await settled(p);
    },
  },
  {
    name: 'asset page with a photo',
    open: async (p) => {
      await addPhotoByEdit(p, 11);
      await expect(p.getByRole('button', { name: /^Open the photo of/ })).toBeVisible();
      await settled(p);
    },
  },
  {
    name: 'asset page with the photo open',
    open: async (p) => {
      await addPhotoByEdit(p, 12);
      await p.getByRole('button', { name: /^Open the photo of/ }).click();
      await expect(p.getByRole('dialog', { name: /^Photo of/ }).getByRole('img')).toBeVisible();
    },
  },
];

for (const scheme of ['light', 'dark'] as const) {
  for (const scenario of SCENARIOS) {
    test(`axe: asset photo: ${scenario.name} (${scheme})`, async ({ page: p }) => {
      await p.emulateMedia({ colorScheme: scheme });
      await scenario.open(p);
      expect(await violations(p)).toEqual([]);
    });
  }
}

test('the asset page with a photo has no horizontal page scroll at 375px', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await addPhotoByEdit(page, 13);
  await expect(page.getByRole('button', { name: /^Open the photo of/ })).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});
