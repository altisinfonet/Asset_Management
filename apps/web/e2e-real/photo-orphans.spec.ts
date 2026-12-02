import { expect, test, type Page } from '@playwright/test';
import { api, runId, signInAsOwner } from './support';

/**
 * ED-48 against the REAL stack (compose api + worker + scheduler + Postgres + MinIO + ClamAV): a picture
 * picked in the asset form's Photo field but never saved does not stay behind.
 *
 *   pick (uploaded to MinIO, scanned by ClamAV, "Ready") -> Cancel -> the file is gone from the Attachments
 *   tab and its signed MinIO URL no longer answers (the purge job removed the object) -> pick, pick
 *   another, Save -> only the saved one is left -> pick, close the tab -> the keepalive DELETE removed it.
 *   With E2E_PICTURE_SWEEP_SECONDS set (the stack's FILES_PENDING_PICTURE_MAX_AGE_SECONDS), the server's
 *   sweep deletes a pending picture the browser never deleted, and leaves an ordinary file of the same
 *   age alone (waits up to one sweep period, 5 minutes).
 *
 * Names carry a per-run suffix, so the suite can run again on the same database.
 */
const id = runId();
const NAME = `Orphan check ${id}`;

/** Small valid PNGs (1x1), different pixels. */
const PNG = [
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
].map((b64) => Buffer.from(b64, 'base64'));

const READY = 'Ready. It becomes the asset photo when you save.';

test.describe.configure({ mode: 'serial' });

let page: Page;
let assetId = '';

interface AttachmentBody {
  id: string;
  filename: string;
  scan_status: string;
  download_url: string | null;
  thumbnail_url: string | null;
}
interface ListBody {
  data: AttachmentBody[];
}

const photo = (p: Page) => p.getByRole('group', { name: 'Photo' });

async function files(): Promise<AttachmentBody[]> {
  const res = await api<ListBody>(
    page,
    'GET',
    `/v1/attachments?entity_type=asset&entity_id=${assetId}&limit=100`,
  );
  expect(res.status).toBe(200);
  return res.json.data;
}

/** The asset's live file with this name (uploaded and scanned clean), with its signed URLs. */
async function fileNamed(name: string): Promise<AttachmentBody> {
  let found: AttachmentBody | undefined;
  await expect
    .poll(
      async () => {
        found = (await files()).find((f) => f.filename === name);
        return found?.download_url ? 'clean' : (found?.scan_status ?? 'missing');
      },
      { timeout: 60_000 },
    )
    .toBe('clean');
  return found!;
}

/** A signed MinIO URL stops answering 200 once the purge job removed the object. */
async function gone(url: string | null) {
  if (!url) return;
  await expect
    .poll(async () => (await page.request.get(url)).status(), { timeout: 30_000 })
    .toBeGreaterThanOrEqual(400);
}

async function pickFile(p: Page, name: string, buffer: Buffer, replace = false) {
  if (replace) {
    const chooser = p.waitForEvent('filechooser');
    await photo(p).getByRole('button', { name: 'Replace photo' }).click();
    await (await chooser).setFiles({ name, mimeType: 'image/png', buffer });
  } else {
    await photo(p)
      .locator('input[type=file]')
      .setInputFiles({ name, mimeType: 'image/png', buffer });
  }
  await expect(photo(p).getByText(name)).toBeVisible();
  await expect(photo(p).getByText(READY)).toBeVisible({ timeout: 60_000 });
}

test.beforeAll(async ({ browser }) => {
  page = await (await browser.newContext()).newPage();
});
test.afterAll(async () => {
  await page.context().close();
});

test('Cancel: the picked picture leaves the Attachments tab and MinIO', async () => {
  await signInAsOwner(page);
  const category = await api<{ id: string }>(page, 'POST', '/v1/categories', {
    name: `Orphan kit ${id}`,
    kind: 'asset',
  });
  expect(category.status).toBe(201);
  const asset = await api<{ id: string }>(page, 'POST', '/v1/assets', {
    category_id: category.json.id,
    name: NAME,
  });
  expect(asset.status).toBe(201);
  assetId = asset.json.id;

  await page.goto(`/assets/edit?id=${assetId}`);
  await pickFile(page, 'cancelled.png', PNG[0]!);
  const picked = await fileNamed('cancelled.png');
  expect((await page.request.get(picked.download_url!)).status()).toBe(200);

  await page.getByRole('link', { name: 'Cancel' }).click();
  await expect(page.getByRole('heading', { name: NAME, level: 1 })).toBeVisible();
  await expect
    .poll(async () => (await files()).map((f) => f.filename))
    .not.toContain('cancelled.png');
  expect((await api(page, 'GET', `/v1/attachments/${picked.id}`)).status).toBe(404);
  await gone(picked.download_url);
  await gone(picked.thumbnail_url);

  await page.getByRole('tab', { name: 'Attachments' }).click();
  await expect(page.getByText('No files attached yet.')).toBeVisible();
});

test('pick, pick another, Save: only the saved picture remains', async () => {
  await page.goto(`/assets/edit?id=${assetId}`);
  await pickFile(page, 'first-pick.png', PNG[0]!);
  const first = await fileNamed('first-pick.png');
  await pickFile(page, 'second-pick.png', PNG[1]!, true);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('heading', { name: NAME, level: 1 })).toBeVisible();

  const saved = await api<{ image_attachment_id: string | null }>(
    page,
    'GET',
    `/v1/assets/${assetId}`,
  );
  const left = await files();
  expect(left.map((f) => f.filename)).toEqual(['second-pick.png']);
  expect(saved.json.image_attachment_id).toBe(left[0]!.id);
  await gone(first.download_url);

  await page.getByRole('tab', { name: 'Attachments' }).click();
  const list = page.getByRole('list', { name: 'Attached files' });
  await expect(list.getByRole('listitem')).toHaveCount(1);
  await expect(list.getByRole('listitem')).toContainText('second-pick.png');
  await expect(list.getByRole('listitem')).toContainText('Asset photo');
});

test('closing the tab with an unsaved pick deletes it (keepalive DELETE on pagehide)', async () => {
  const tab = await page.context().newPage();
  await tab.goto(`/assets/edit?id=${assetId}`);
  await expect(photo(tab).getByText('Current photo')).toBeVisible();
  await pickFile(tab, 'closed-tab.png', PNG[0]!, true);
  const picked = await fileNamed('closed-tab.png');
  await tab.close({ runBeforeUnload: true });
  await expect
    .poll(async () => (await files()).map((f) => f.filename), { timeout: 30_000 })
    .toEqual(['second-pick.png']);
  await gone(picked.download_url);
});

test('the sweep deletes a pending picture the browser never deleted, and only that', async () => {
  const age = Number(process.env.E2E_PICTURE_SWEEP_SECONDS ?? 0);
  test.skip(
    !age,
    'set E2E_PICTURE_SWEEP_SECONDS to the stack FILES_PENDING_PICTURE_MAX_AGE_SECONDS',
  );
  test.setTimeout((age + 420) * 1000);

  /** Uploads like the Photo field (`purpose: picture`) or like the Attachments tab (no purpose). */
  const upload = async (name: string, buffer: Buffer, purpose?: 'picture') => {
    const created = await api<{
      attachment: { id: string };
      upload: { url: string; headers?: Record<string, string> };
    }>(page, 'POST', '/v1/attachments', {
      entity_type: 'asset',
      entity_id: assetId,
      kind: 'photo',
      filename: name,
      content_type: 'image/png',
      size_bytes: buffer.length,
      ...(purpose ? { purpose } : {}),
    });
    expect(created.status).toBe(201);
    const put = await page.request.put(created.json.upload.url, {
      headers: created.json.upload.headers ?? {},
      data: buffer,
    });
    expect(put.status()).toBe(200);
    const done = await api(page, 'POST', `/v1/attachments/${created.json.attachment.id}/complete`);
    expect(done.status).toBe(200);
    return fileNamed(name);
  };
  const pending = await upload('lost-pick.png', PNG[0]!, 'picture');
  const ordinary = await upload('tab-file.png', PNG[1]!);

  // the scheduler queues the sweep every 5 minutes; once the pick is older than the age, it goes
  await expect
    .poll(async () => (await api(page, 'GET', `/v1/attachments/${pending.id}`)).status, {
      timeout: (age + 400) * 1000,
      intervals: [10_000],
    })
    .toBe(404);
  await gone(pending.download_url);
  // the ordinary file of the same age, and the saved picture, are untouched
  expect((await api(page, 'GET', `/v1/attachments/${ordinary.id}`)).status).toBe(200);
  expect((await page.request.get((await fileNamed('tab-file.png')).download_url!)).status()).toBe(
    200,
  );
  expect((await files()).map((f) => f.filename).sort()).toEqual([
    'second-pick.png',
    'tab-file.png',
  ]);
});
