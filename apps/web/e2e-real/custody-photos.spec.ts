import { expect, test, type Page } from '@playwright/test';
import { runId, signInAsOwner } from './support';

/**
 * Check-out and check-in photos on the web (AUDIT B.45) against the REAL stack (api + worker +
 * Postgres + MinIO + ClamAV), no mock. The photos are sent the way the web dialog and the phone send
 * them: uploaded against the ASSET (`POST /v1/attachments`, PUT to MinIO, `complete`), scanned clean by
 * ClamAV, then named in `attachment_ids` of the check-out / check-in, which re-links them to the
 * assignment. The web must then show them as thumbnails under the History event and in the
 * "Check-out and check-in photos" section of the Attachments tab, and open them at full size.
 */
const id = runId();
const HOLDER = `Cam Photo ${id}`;

/** A tiny valid PNG (1x1). */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

test.describe.configure({ mode: 'serial' });

let page: Page;
let assetId = '';
let assetTag = '';
let personId = '';
let etag = '';
let assignmentId = '';

/** Calls the real API from the signed-in page (cookie + CSRF + an Idempotency-Key). */
async function api<T = unknown>(
  p: Page,
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<{ status: number; json: T; etag: string | null }> {
  return p.evaluate(
    async ({ method, path, body, headers }) => {
      const me = (await (await fetch('/v1/auth/me')).json()) as { csrf_token: string };
      const res = await fetch(path, {
        method,
        headers: {
          // a POST without a body (complete) must not claim a JSON body
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          'x-csrf-token': me.csrf_token,
          'idempotency-key': `e2e-${Math.random().toString(36).slice(2)}-${Date.now()}`,
          ...headers,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await res.text();
      return {
        status: res.status,
        json: (text ? JSON.parse(text) : null) as never,
        etag: res.headers.get('etag'),
      };
    },
    { method, path, body, headers },
  );
}

interface AttachmentDto {
  id: string;
  entity_type: string;
  entity_id: string;
  scan_status: string;
  download_url: string | null;
  thumbnail_url: string | null;
}

/** Upload `name` against the asset like the phone does, and wait until ClamAV calls it clean. */
async function uploadPhoto(name: string): Promise<string> {
  const created = await api<{
    attachment: { id: string };
    upload: { url: string; method: string; headers?: Record<string, string> };
  }>(page, 'POST', '/v1/attachments', {
    entity_type: 'asset',
    entity_id: assetId,
    kind: 'photo',
    filename: name,
    content_type: 'image/png',
    size_bytes: PNG.length,
  });
  expect(created.status).toBe(201);
  const put = await page.request.fetch(created.json.upload.url, {
    method: created.json.upload.method,
    headers: created.json.upload.headers ?? {},
    data: PNG,
  });
  expect(put.status()).toBeLessThan(300);
  const photoId = created.json.attachment.id;
  expect((await api(page, 'POST', `/v1/attachments/${photoId}/complete`)).status).toBe(200);
  await expect
    .poll(
      async () =>
        (await api<AttachmentDto>(page, 'GET', `/v1/attachments/${photoId}`)).json.scan_status,
      { timeout: 120_000, intervals: [1000] },
    )
    .toBe('clean');
  return photoId;
}

async function readEtag(): Promise<string> {
  return (await api(page, 'GET', `/v1/assets/${assetId}`)).etag ?? '';
}

test.beforeAll(async ({ browser }) => {
  page = await (await browser.newContext()).newPage();
});
test.afterAll(async () => {
  await page.context().close();
});

test('signs in and sets up an asset and a person', async () => {
  await signInAsOwner(page);
  // not the Chromebook category: its next tags are the ones import-wizard.spec.ts expects to be free
  const category = (
    await api<{ data: Array<{ id: string; name: string }> }>(
      page,
      'GET',
      '/v1/categories?kind=asset&limit=100',
    )
  ).json.data.find((c) => !/chromebook/i.test(c.name))!;
  const asset = await api<{ id: string; asset_tag: string }>(page, 'POST', '/v1/assets', {
    category_id: category.id,
    name: `Photo laptop ${id}`,
  });
  expect(asset.status).toBe(201);
  assetId = asset.json.id;
  assetTag = asset.json.asset_tag;
  const person = await api<{ id: string }>(page, 'POST', '/v1/people', { display_name: HOLDER });
  expect(person.status).toBe(201);
  personId = person.json.id;
});

test('a check-out with a photo (uploaded against the asset) shows it under the History event', async () => {
  const photoId = await uploadPhoto(`handover-${id}.png`);
  etag = await readEtag();
  const out = await api<{ assignment: { id: string } }>(
    page,
    'POST',
    `/v1/assets/${assetId}/checkout`,
    { person_id: personId, attachment_ids: [photoId] },
    { 'if-match': etag },
  );
  expect(out.status).toBe(201);
  assignmentId = out.json.assignment.id;
  // the photo now belongs to the assignment, not to the asset
  const moved = await api<AttachmentDto>(page, 'GET', `/v1/attachments/${photoId}`);
  expect(moved.json).toMatchObject({ entity_type: 'assignment', entity_id: assignmentId });

  await page.goto(`/assets/view?id=${assetId}&tab=history`);
  await expect(page.getByTestId('asset-tag')).toHaveText(assetTag);
  const history = page.getByRole('list', { name: 'History' });
  await expect(history.getByText('1 photo')).toBeVisible();
  const thumb = history.getByRole('button', { name: `Open the photo handover-${id}.png` });
  await expect(thumb).toBeVisible();
  // the thumbnail is a signed MinIO URL that really loads
  const img = thumb.locator('img');
  await expect
    .poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0))
    .toBe(true);

  await thumb.click();
  const dialog = page.getByRole('dialog', { name: `handover-${id}.png` });
  const full = dialog.getByRole('img', {
    name: new RegExp(`^handover-${id}\\.png, Check-out to ${HOLDER}`),
  });
  await expect(full).toBeVisible();
  await expect
    .poll(() => full.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0))
    .toBe(true);
  const original = dialog.getByRole('link', { name: 'Open the original in a new tab' });
  const href = await original.getAttribute('href');
  const bytes = await page.request.get(href!);
  expect(bytes.status()).toBe(200);
  expect((await bytes.body()).subarray(1, 4).toString()).toBe('PNG');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});

test('the Attachments tab lists it under "Check-out and check-in photos", not with the asset files', async () => {
  await page.goto(`/assets/view?id=${assetId}&tab=attachments`);
  const section = page.getByRole('list', { name: 'Check-out and check-in photos' });
  const row = section.getByRole('listitem').filter({ hasText: `handover-${id}.png` });
  await expect(row).toContainText(`Check-out to ${HOLDER}`);
  await expect(
    row.getByRole('button', { name: `Open the photo handover-${id}.png` }),
  ).toBeVisible();
  await expect(page.getByText('No files attached yet.')).toBeVisible();
});

test('a check-in with a photo shows it too, and the section lists both, newest first', async () => {
  const photoId = await uploadPhoto(`return-${id}.png`);
  etag = await readEtag();
  const back = await api(
    page,
    'POST',
    `/v1/assets/${assetId}/checkin`,
    { condition: 'fair', attachment_ids: [photoId] },
    { 'if-match': etag },
  );
  expect(back.status).toBe(200);

  await page.goto(`/assets/view?id=${assetId}&tab=history`);
  const history = page.getByRole('list', { name: 'History' });
  const checkin = history.getByRole('listitem').filter({ hasText: 'Condition: Fair' });
  await expect(
    checkin.getByRole('button', { name: `Open the photo return-${id}.png` }),
  ).toBeVisible();
  await checkin.getByRole('button', { name: `Open the photo return-${id}.png` }).click();
  const dialog = page.getByRole('dialog', { name: `return-${id}.png` });
  await expect(dialog.getByRole('img')).toBeVisible();
  await expect(dialog.getByRole('link', { name: 'Open the original in a new tab' })).toBeVisible();
  await page.keyboard.press('Escape');

  await page.goto(`/assets/view?id=${assetId}&tab=attachments`);
  const rows = page
    .getByRole('list', { name: 'Check-out and check-in photos' })
    .getByRole('listitem');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText(`return-${id}.png`);
  await expect(rows.nth(0)).toContainText(`Check-in from ${HOLDER}`);
  await expect(rows.nth(1)).toContainText(`handover-${id}.png`);

  // the person's timeline shows the thumbnails as well
  await page.goto(`/people/view?id=${personId}&tab=history`);
  await expect(page.getByRole('button', { name: `Open the photo return-${id}.png` })).toBeVisible();
  await expect(
    page.getByRole('button', { name: `Open the photo handover-${id}.png` }),
  ).toBeVisible();
});

test('a deleted custody photo shows as removed', async () => {
  const list = await api<{ data: AttachmentDto[] }>(
    page,
    'GET',
    `/v1/attachments?entity_type=assignment&entity_id=${assignmentId}`,
  );
  const handover = list.json.data.find((a) => a.scan_status === 'clean')!;
  expect((await api(page, 'DELETE', `/v1/attachments/${handover.id}`)).status).toBe(204);
  await page.goto(`/assets/view?id=${assetId}&tab=attachments`);
  const rows = page
    .getByRole('list', { name: 'Check-out and check-in photos' })
    .getByRole('listitem');
  await expect(rows.filter({ hasText: 'Photo removed' })).toHaveCount(1);
});
