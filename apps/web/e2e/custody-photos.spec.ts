import type { Page } from '@playwright/test';
import { buildSeed, uid } from '../src/mocks/registry-fixtures';
import { violations } from './axe';
import { expect, settled, test } from './fixtures';
import { pick, PNG, readyAt } from './m2-helpers';

/**
 * Check-out and check-in photos on the web (AUDIT B.45) against the mock API. The photos are linked
 * to the assignment by the custody action, so the asset's own file list never had them: they show as
 * thumbnails under the History event and in the "Check-out and check-in photos" section of the
 * Attachments tab. Axe in light and dark for both; screenshots when SCREENSHOT_DIR is set.
 */
const HANDOVER = uid('attachment', 101);

/** The seeded asset whose past custody period has photos (one at check-out, two at check-in). */
function photoAsset(): string {
  const seed = buildSeed();
  const photo = seed.attachments.find((a) => a.id === HANDOVER)!;
  return seed.assignments.find((a) => a.id === photo.entity_id)!.asset_id!;
}

async function openHistory(page: Page, assetId: string) {
  await page.goto(`/assets/view?id=${assetId}&tab=history`);
  await page.getByRole('tab', { name: /History/ }).click();
  const history = page.getByRole('list', { name: 'History' });
  await expect(history.getByRole('button', { name: 'Open the photo handover.jpg' })).toBeVisible();
  await expect(
    history.getByRole('button', { name: 'Open the photo bezel-damage.jpg' }),
  ).toBeVisible();
  return history;
}

async function openSection(page: Page, assetId: string) {
  await page.goto(`/assets/view?id=${assetId}&tab=attachments`);
  await page.getByRole('tab', { name: 'Attachments' }).click();
  const section = page.getByRole('list', { name: 'Check-out and check-in photos' });
  await expect(section.getByText('handover.jpg')).toBeVisible();
  return section;
}

async function shoot(page: Page, name: string) {
  const dir = process.env.SCREENSHOT_DIR;
  if (!dir) return;
  await settled(page);
  await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
}

test.describe('custody photos', () => {
  test('History shows the thumbnails of a check-out and a check-in; one opens at full size', async ({
    page,
  }) => {
    const history = await openHistory(page, photoAsset());
    // the deleted photo of the check-in says so
    await expect(history.getByText('Photo removed')).toBeVisible();
    await expect(history.getByText('2 photos')).toBeVisible();
    await history.getByRole('button', { name: 'Open the photo handover.jpg' }).click();
    const dialog = page.getByRole('dialog', { name: 'handover.jpg' });
    await expect(dialog.getByRole('img', { name: /^handover\.jpg, Check-out to / })).toBeVisible();
    await expect(
      dialog.getByRole('link', { name: 'Open the original in a new tab' }),
    ).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  });

  test('the Attachments tab lists them in their own read-only section, newest first', async ({
    page,
  }) => {
    const section = await openSection(page, photoAsset());
    const rows = section.getByRole('listitem');
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(0)).toContainText('bezel-damage.jpg');
    await expect(rows.nth(0)).toContainText(/Check-in from /);
    await expect(rows.nth(1)).toContainText('Photo removed');
    await expect(rows.nth(2)).toContainText('handover.jpg');
    await expect(rows.nth(2)).toContainText(/Check-out to /);
    await expect(section.getByRole('button', { name: /^Delete/ })).toHaveCount(0);
    // the asset's own files are not mixed in
    await expect(
      page.getByRole('list', { name: 'Attached files' }).getByText('handover.jpg'),
    ).toHaveCount(0);
    await rows.nth(0).getByRole('button', { name: 'Open the photo bezel-damage.jpg' }).click();
    await expect(
      page
        .getByRole('dialog', { name: 'bezel-damage.jpg' })
        .getByRole('link', { name: 'Open the original in a new tab' }),
    ).toBeVisible();
  });

  test('a photo taken with a check-out on the web appears under the event and in the section', async ({
    page,
  }) => {
    const asset = await readyAt(page, 6);
    await page.goto(`/assets/view?id=${asset.id}`);
    await page.getByRole('button', { name: 'Check out', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: `Check out ${asset.asset_tag}` });
    await pick(page, dialog.getByRole('combobox', { name: /Person/ }), 'Maria', /Maria Reyes/);
    await dialog.locator('input[type=file]').setInputFiles({
      name: 'handed-over.png',
      mimeType: 'image/png',
      buffer: PNG,
    });
    await expect(dialog.getByRole('list', { name: 'Attached photos' })).toContainText(
      'handed-over.png',
    );
    await dialog.getByRole('button', { name: 'Check out', exact: true }).click();
    await expect(
      page.getByText(`${asset.asset_tag} checked out to Maria Reyes.`).first(),
    ).toBeVisible({ timeout: 15_000 });

    await page.getByRole('tab', { name: /History/ }).click();
    const history = page.getByRole('list', { name: 'History' });
    await expect(
      history.getByRole('button', { name: 'Open the photo handed-over.png' }),
    ).toBeVisible({ timeout: 15_000 });
    await page.getByRole('tab', { name: 'Attachments' }).click();
    await expect(
      page
        .getByRole('list', { name: 'Check-out and check-in photos' })
        .getByText('handed-over.png'),
    ).toBeVisible();
    // it left the asset's own files
    await expect(
      page.getByRole('list', { name: 'Attached files' }).getByText('handed-over.png'),
    ).toHaveCount(0);
  });

  test('no horizontal page scroll at 375px with the thumbnails', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    await openHistory(page, photoAsset());
    let overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    await openSection(page, photoAsset());
    overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });
});

for (const scheme of ['light', 'dark'] as const) {
  test(`axe: History with custody photos (${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await openHistory(page, photoAsset());
    await settled(page);
    expect(await violations(page)).toEqual([]);
    await shoot(page, `history-${scheme}`);
    await page
      .getByRole('list', { name: 'History' })
      .getByRole('button', { name: 'Open the photo handover.jpg' })
      .click();
    const dialog = page.getByRole('dialog', { name: 'handover.jpg' });
    await expect(dialog.getByRole('img')).toBeVisible();
    // the dialog fades in: axe measures contrast after the animation, like a person sees it
    await dialog.evaluate((el) =>
      Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)),
    );
    expect(await violations(page)).toEqual([]);
    await shoot(page, `photo-dialog-${scheme}`);
  });

  test(`axe: Attachments tab with the custody photos section (${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await openSection(page, photoAsset());
    await settled(page);
    expect(await violations(page)).toEqual([]);
    await shoot(page, `attachments-${scheme}`);
  });
}
