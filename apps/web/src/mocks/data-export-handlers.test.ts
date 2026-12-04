import { ApiError } from '@assettracker/api-client';
import { beforeEach, describe, expect, it } from 'vitest';
import { dataExportsApi } from '@/lib/data-export/api';
import { notificationsApi } from '@/lib/notifications/api';
import { seedSession } from '@/test/render';
import { MOCK_ZIP_URL } from './data-export-handlers';
import { MOCK_ACCOUNTS } from './fixtures';

/**
 * The data export mock follows docs/engineering/openapi.yaml (`createDataExport`, `listDataExports`,
 * `getDataExport`, `downloadDataExport`): a seeded history, one export at a time (409), progress on
 * every read until it succeeds, a download link only for a ready export, `organisation:manage` only.
 */
async function fails(promise: Promise<unknown>): Promise<ApiError> {
  try {
    await promise;
  } catch (err) {
    expect(err).toBeInstanceOf(ApiError);
    return err as ApiError;
  }
  throw new Error('expected the request to fail');
}

const code = (err: ApiError) => (err.body as { code: string }).code;

describe('mock data export', () => {
  beforeEach(() => seedSession(MOCK_ACCOUNTS.owner));

  it('seeds a ready export and one whose archive was deleted, newest first', async () => {
    const { data, page } = await dataExportsApi.list();
    expect(data.map((e) => e.status)).toEqual(['succeeded', 'expired']);
    expect(data[0]!.filename).toMatch(/^data-export-\d{4}-\d{2}-\d{2}\.zip$/);
    expect(data[0]!.counts.assets).toBeGreaterThan(0);
    expect(data[0]!.requested_by_name).toBe('Alice Owner');
    expect(page.has_more).toBe(false);
  });

  it('queues an export, refuses a second one, moves it on with every read and notifies when ready', async () => {
    const before = await notificationsApi.unreadCount();
    const created = await dataExportsApi.create();
    expect(created).toMatchObject({ status: 'queued', progress: 0, phase: null });
    const second = await fails(dataExportsApi.create());
    expect(second.status).toBe(409);
    expect(code(second)).toBe('conflict');
    // not ready yet: no link
    expect((await fails(dataExportsApi.download(created.id))).status).toBe(409);

    const first = await dataExportsApi.get(created.id);
    expect(first).toMatchObject({ status: 'running', progress: 20, phase: 'data/assets.csv' });
    await dataExportsApi.get(created.id);
    await dataExportsApi.get(created.id);
    const done = await dataExportsApi.get(created.id);
    expect(done).toMatchObject({ status: 'succeeded', progress: 100, phase: null });
    expect(done.size_bytes).toBeGreaterThan(0);
    expect(done.counts.files).toBe(done.file_count);
    expect(Date.parse(done.expires_at!)).toBeGreaterThan(Date.now() + 6 * 86_400_000);
    expect(await notificationsApi.unreadCount()).toBe(before + 1);
    const latest = (await notificationsApi.list()).data[0]!;
    expect(latest).toMatchObject({ type: 'data_export.ready', link: '/settings/data-export' });

    const link = await dataExportsApi.download(created.id);
    expect(link).toMatchObject({ url: MOCK_ZIP_URL, filename: done.filename });
    // the history lists it first, and another export can start now
    expect((await dataExportsApi.list()).data[0]!.id).toBe(created.id);
    expect((await dataExportsApi.create()).status).toBe('queued');
  });

  it('answers 409 for a deleted archive and 404 for an unknown export', async () => {
    const expired = (await dataExportsApi.list()).data.find((e) => e.status === 'expired')!;
    const gone = await fails(dataExportsApi.download(expired.id));
    expect(gone.status).toBe(409);
    expect((await fails(dataExportsApi.get('0190a6b2-00de-7000-8000-0000000fffff'))).status).toBe(
      404,
    );
  });

  it('refuses everyone without organisation:manage', async () => {
    for (const email of [MOCK_ACCOUNTS.manager, MOCK_ACCOUNTS.viewer, MOCK_ACCOUNTS.scopedAdmin]) {
      seedSession(email);
      expect((await fails(dataExportsApi.list())).status).toBe(403);
      expect((await fails(dataExportsApi.create())).status).toBe(403);
    }
  });
});
