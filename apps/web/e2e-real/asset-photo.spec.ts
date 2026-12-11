import { expect, test, type Locator, type Page } from '@playwright/test';
import { api, choose, runId, signInAsOwner } from './support';

/**
 * The asset's main photo (ED-46) against the REAL stack (compose api + worker + Postgres + MinIO +
 * ClamAV), no mock:
 *
 *   a photo chosen in the new-asset form is uploaded once the asset exists (browser PUT to MinIO,
 *   real ClamAV scan) and set as `image_attachment_id` -> the asset page shows it at the top and opens
 *   the full picture (both signed URLs load) -> Replace in the edit form (the upload is "Ready" before
 *   Save) -> the photo file cannot be deleted under Attachments while it is the photo (409 worded in
 *   the dialog) -> Remove clears it, and the page shows no picture.
 *
 * Names carry a per-run suffix, so the suite can run again on the same database.
 */
const id = runId();
const CATEGORY = `Photo kit ${id}`;
const NAME = `Camera stand ${id}`;

/** Small valid PNGs (1x1), two different pixels. */
const PNG_A = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);
const PNG_B = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

test.describe.configure({ mode: 'serial' });

let page: Page;
let assetId = '';
let firstPhoto = '';

interface AssetBody {
  asset_tag: string;
  image_attachment_id: string | null;
}
interface AttachmentBody {
  id: string;
  entity_type: string;
  entity_id: string;
  filename: string;
  scan_status: string;
  download_url: string | null;
}

const photo = (p: Page) => p.getByRole('group', { name: 'Photo' });

/** The image really loaded (a signed MinIO URL that answered with a picture). */
async function loaded(img: Locator) {
  await expect
    .poll(() => img.evaluate((el) => (el as HTMLImageElement).naturalWidth), { timeout: 15_000 })
    .toBeGreaterThan(0);
}

test.beforeAll(async ({ browser }) => {
  page = await (await browser.newContext()).newPage();
});
test.afterAll(async () => {
  await page.context().close();
});

test('a photo chosen in the new-asset form becomes the photo once the asset exists', async () => {
  await signInAsOwner(page);
  const category = await api(page, 'POST', '/v1/categories', { name: CATEGORY, kind: 'asset' });
  expect(category.status).toBe(201);

  await page.goto('/assets/new');
  await choose(page, /^Category/, CATEGORY);
  await page.getByLabel(/^Name( \(optional\))?$/).fill(NAME);
  await photo(page)
    .locator('input[type=file]')
    .setInputFiles({ name: 'stand-front.png', mimeType: 'image/png', buffer: PNG_A });
  await expect(photo(page).getByText('stand-front.png')).toBeVisible();
  await page.getByRole('button', { name: 'Save', exact: true }).click();

  // created, then the photo is uploaded, scanned by ClamAV and set; then the asset page opens
  await expect(page.getByRole('heading', { name: NAME, level: 1 })).toBeVisible({
    timeout: 60_000,
  });
  assetId = new URL(page.url()).searchParams.get('id') ?? '';
  const asset = await api<AssetBody>(page, 'GET', `/v1/assets/${assetId}`);
  expect(asset.json.image_attachment_id).toBeTruthy();
  firstPhoto = asset.json.image_attachment_id!;
  const file = await api<AttachmentBody>(page, 'GET', `/v1/attachments/${firstPhoto}`);
  expect(file.json).toMatchObject({
    entity_type: 'asset',
    entity_id: assetId,
    filename: 'stand-front.png',
    scan_status: 'clean',
  });
});

test('the asset page shows the photo at the top and opens the full picture', async () => {
  const open = page.getByRole('button', { name: /^Open the photo of / });
  await expect(open).toBeVisible();
  await loaded(open.locator('img'));
  await open.click();
  const dialog = page.getByRole('dialog', { name: /^Photo of / });
  const full = dialog.getByRole('img', { name: /^Photo of / });
  await expect(full).toBeVisible();
  await loaded(full);
  await expect(
    dialog.getByRole('link', { name: 'Open the original in a new tab' }),
  ).toHaveAttribute('href', /^https?:\/\//);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});

test('Replace in the edit form: the new file is ready before Save, then it is the photo', async () => {
  await page.goto(`/assets/edit?id=${assetId}`);
  await expect(photo(page).getByText('Current photo')).toBeVisible();
  await loaded(photo(page).locator('img'));
  const chooser = page.waitForEvent('filechooser');
  await photo(page).getByRole('button', { name: 'Replace photo' }).click();
  await (await chooser).setFiles({ name: 'stand-side.png', mimeType: 'image/png', buffer: PNG_B });
  await expect(
    photo(page).getByText('Ready. It becomes the asset photo when you save.'),
  ).toBeVisible({ timeout: 60_000 });
  // nothing changes before Save
  expect(
    (await api<AssetBody>(page, 'GET', `/v1/assets/${assetId}`)).json.image_attachment_id,
  ).toBe(firstPhoto);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('heading', { name: NAME, level: 1 })).toBeVisible();
  const now = (await api<AssetBody>(page, 'GET', `/v1/assets/${assetId}`)).json.image_attachment_id;
  expect(now).not.toBe(firstPhoto);
  expect((await api<AttachmentBody>(page, 'GET', `/v1/attachments/${now}`)).json.filename).toBe(
    'stand-side.png',
  );
  await loaded(page.getByRole('button', { name: /^Open the photo of / }).locator('img'));
});

test('the photo file cannot be deleted while it is the photo; the replaced one stays a file', async () => {
  await page.getByRole('tab', { name: 'Attachments' }).click();
  const files = page.getByRole('list', { name: 'Attached files' });
  const current = files.getByRole('listitem').filter({ hasText: 'stand-side.png' });
  await expect(current).toContainText('Asset photo');
  await expect(files.getByRole('listitem').filter({ hasText: 'stand-front.png' })).toContainText(
    'Ready',
  );
  await current.getByRole('button', { name: 'Delete stand-side.png' }).click();
  const dialog = page.getByRole('dialog', { name: 'Delete stand-side.png?' });
  await dialog.getByRole('button', { name: 'Delete' }).click();
  await expect(
    dialog.getByText(/This file is the photo of the asset\. Remove it as the photo first/),
  ).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
});

test('Remove clears the photo; the page then shows no picture', async () => {
  await page.goto(`/assets/edit?id=${assetId}`);
  await photo(page).getByRole('button', { name: 'Remove photo' }).click();
  await expect(
    photo(page).getByText(/The photo is removed from the asset when you save/),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('heading', { name: NAME, level: 1 })).toBeVisible();
  expect(
    (await api<AssetBody>(page, 'GET', `/v1/assets/${assetId}`)).json.image_attachment_id,
  ).toBeNull();
  await expect(page.getByTestId('asset-photo')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Open the photo of / })).toHaveCount(0);
});
