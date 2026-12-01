import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dbEnabled, ownerTenantSql } from '../auth/support.js';
import {
  type App,
  type TenantFixture,
  auditRows,
  createTenant,
  newTenancy,
  seedBasics,
} from '../registry/support.js';
import { csv, png } from '../support/file-fixtures.js';
import {
  type Driver,
  type FilesHarness,
  drainJobs,
  fetchUrl,
  rowOf,
  runJob,
  s3Env,
  startFilesApp,
  uploadFile,
} from './support.js';

/**
 * ED-43: a deleted attachment's stored file leaves the storage. `DELETE /v1/attachments/{id}` archives
 * the row (kept as history) and queues `attachment.purge` in the same transaction; the job removes the
 * object and its thumbnail and stamps `purged_at`. Idempotent, retried on storage errors, tenant-safe,
 * and the attachment sweep purges rows archived before 0.2.14 (the backfill). Runs against the local
 * driver and, when S3_ENDPOINT is set, against MinIO.
 */
const variants: Array<{ name: string; driver: Driver }> = [
  { name: 'local storage', driver: 'local' },
  ...(s3Env ? [{ name: 'S3 (MinIO)', driver: 's3' as const }] : []),
];

describe.skipIf(!dbEnabled).each(variants)(
  'deleted files leave the storage: $name',
  ({ driver }) => {
    const tenancy = newTenancy();
    let h: FilesHarness;
    let app: App;
    let A: TenantFixture;
    let B: TenantFixture;
    let assetA: string;

    beforeAll(async () => {
      h = await startFilesApp({ driver, scanner: 'fake' });
      app = h.app;
      A = await createTenant(app, tenancy, 'purgea');
      B = await createTenant(app, tenancy, 'purgeb');
      const { category } = await seedBasics(A.admin);
      assetA = (await A.admin.post('/v1/assets', { category_id: category.id, name: 'Purge asset' }))
        .body.id;
      await seedBasics(B.admin);
    });
    afterAll(async () => {
      await h.close();
      await tenancy.onModuleDestroy();
    });

    const owner = () => ({ entity_type: 'asset', entity_id: assetA });
    const purgeJobs = () => h.jobs.jobs.filter((j) => j.name === 'attachment.purge');
    /** A clean photo of A's asset with its thumbnail, scanned and thumbnailed. */
    const cleanPhoto = async (name = 'photo.png') => {
      const up = await uploadFile(h, A.admin, A.tenantId, owner(), {
        filename: name,
        content_type: 'image/png',
        body: await png(64, 48),
        kind: 'photo',
      });
      await drainJobs(h, ['attachment.scan', 'attachment.thumbnail']);
      const row = await rowOf(A.tenantId, up.id);
      expect(row?.scan_status).toBe('clean');
      expect(row?.thumb_key).toBeTruthy();
      return { id: up.id, key: row!.storage_key, thumb: row!.thumb_key! };
    };
    /** The row's upload URL window ends `FILES_UPLOAD_URL_TTL_SECONDS` after creation: move it into the past. */
    const age = (id: string) =>
      ownerTenantSql(
        A.tenantId,
        `update app.attachment set created_at = now() - interval '2 hours' where id = $1`,
        [id],
      );

    it('DELETE removes the object and the thumbnail after the commit; the row stays as history; nothing is served', async () => {
      const { id, key, thumb } = await cleanPhoto();
      // keys are tenant-prefixed (the purge refuses any other)
      expect(key.startsWith(`tenants/${A.tenantId}/`)).toBe(true);
      expect(thumb).toBe(`${key}.thumb`);
      const before = (await A.admin.get(`/v1/attachments/${id}`)).body;
      expect(before.download_url).toBeTruthy();
      expect(before.thumbnail_url).toBeTruthy();
      expect(await h.storage.head(key)).not.toBeNull();
      expect(await h.storage.head(thumb)).not.toBeNull();

      h.jobs.jobs.length = 0;
      expect((await A.admin.del(`/v1/attachments/${id}`)).status).toBe(204);
      // queued in the archiving transaction, ids only
      expect(purgeJobs().map((j) => j.payload)).toEqual([
        { tenantId: A.tenantId, attachmentId: id },
      ]);
      // archived at once, purged by the job
      expect((await rowOf(A.tenantId, id))?.archived_at).not.toBeNull();
      expect((await rowOf(A.tenantId, id))?.purged_at).toBeNull();
      await drainJobs(h, ['attachment.purge']);
      expect(await h.storage.head(key)).toBeNull();
      expect(await h.storage.head(thumb)).toBeNull();
      const row = await rowOf(A.tenantId, id);
      expect(row?.purged_at).not.toBeNull();
      expect(row?.storage_key).toBe(key); // the row keeps its keys as history
      expect(
        (await auditRows(A.tenantId, `entity_id = '${id}' and action = 'attachment.archived'`))
          .length,
      ).toBe(1);
      expect(
        (await auditRows(A.tenantId, `entity_id = '${id}' and action = 'attachment.purged'`))
          .length,
      ).toBe(1);

      // nothing is served: the API 404s like any archived attachment, and URLs issued before do not work
      expect((await A.admin.get(`/v1/attachments/${id}`)).status).toBe(404);
      expect((await fetchUrl(h, before.download_url)).status).toBeGreaterThanOrEqual(400);
      expect((await fetchUrl(h, before.thumbnail_url)).status).toBeGreaterThanOrEqual(400);
      // a deleted attachment cannot be linked again or deleted twice
      expect((await A.admin.del(`/v1/attachments/${id}`)).status).toBe(404);
    });

    it('a replayed purge is harmless: no error, no second delete call, one audit row', async () => {
      const { id, key } = await cleanPhoto('replay.png');
      expect((await A.admin.del(`/v1/attachments/${id}`)).status).toBe(204);
      await age(id);
      await runJob(h, 'attachment.purge', { tenantId: A.tenantId, attachmentId: id });
      const first = (await rowOf(A.tenantId, id))!.purged_at;
      const calls: string[] = [];
      const original = h.storage.delete.bind(h.storage);
      h.storage.delete = async (k: string) => {
        calls.push(k);
        return original(k);
      };
      try {
        await runJob(h, 'attachment.purge', { tenantId: A.tenantId, attachmentId: id });
        await runJob(h, 'attachment.purge', { tenantId: A.tenantId, attachmentId: id });
      } finally {
        h.storage.delete = original;
      }
      expect(calls).toEqual([]);
      expect((await rowOf(A.tenantId, id))!.purged_at).toEqual(first);
      expect(await h.storage.head(key)).toBeNull();
      expect(
        (await auditRows(A.tenantId, `entity_id = '${id}' and action = 'attachment.purged'`))
          .length,
      ).toBe(1);
    });

    it('a missing object counts as deleted', async () => {
      const { id, key, thumb } = await cleanPhoto('gone.png');
      await h.storage.delete(key);
      await h.storage.delete(thumb);
      expect((await A.admin.del(`/v1/attachments/${id}`)).status).toBe(204);
      await drainJobs(h, ['attachment.purge']);
      expect((await rowOf(A.tenantId, id))?.purged_at).not.toBeNull();
    });

    it('a storage error fails the job (rolled back, so the queue retries) and the retry purges', async () => {
      const { id, key, thumb } = await cleanPhoto('retry.png');
      expect((await A.admin.del(`/v1/attachments/${id}`)).status).toBe(204);
      const original = h.storage.delete.bind(h.storage);
      h.storage.delete = async () => {
        throw new Error('storage is down');
      };
      try {
        await expect(
          runJob(h, 'attachment.purge', { tenantId: A.tenantId, attachmentId: id }),
        ).rejects.toThrow(/storage is down/);
      } finally {
        h.storage.delete = original;
      }
      expect((await rowOf(A.tenantId, id))?.purged_at).toBeNull();
      expect(await h.storage.head(key)).not.toBeNull();
      expect(
        await auditRows(A.tenantId, `entity_id = '${id}' and action = 'attachment.purged'`),
      ).toHaveLength(0);
      await runJob(h, 'attachment.purge', { tenantId: A.tenantId, attachmentId: id });
      expect(await h.storage.head(key)).toBeNull();
      expect(await h.storage.head(thumb)).toBeNull();
      expect((await rowOf(A.tenantId, id))?.purged_at).not.toBeNull();
    });

    it('a live attachment is never purged, and tenant B can never cause the purge of A’s object', async () => {
      const { id, key, thumb } = await cleanPhoto('live.png');
      // a purge job for a live row does nothing
      await runJob(h, 'attachment.purge', { tenantId: A.tenantId, attachmentId: id });
      expect(await h.storage.head(key)).not.toBeNull();
      expect((await rowOf(A.tenantId, id))?.purged_at).toBeNull();

      // B cannot delete it (404, nothing queued)
      h.jobs.jobs.length = 0;
      expect((await B.admin.del(`/v1/attachments/${id}`)).status).toBe(404);
      expect(purgeJobs()).toEqual([]);
      // A deletes it, but the job runs in B's tenant transaction (a forged payload): A's row does not
      // exist there under RLS, so nothing is deleted
      expect((await A.admin.del(`/v1/attachments/${id}`)).status).toBe(204);
      h.jobs.jobs.length = 0;
      await runJob(h, 'attachment.purge', { tenantId: B.tenantId, attachmentId: id });
      expect(await h.storage.head(key)).not.toBeNull();
      expect(await h.storage.head(thumb)).not.toBeNull();
      expect((await rowOf(A.tenantId, id))?.purged_at).toBeNull();
      // and B's sweep never queues A's rows
      await runJob(h, 'attachment.sweep', { tenantId: B.tenantId });
      expect(purgeJobs().map((j) => j.payload.attachmentId)).not.toContain(id);
      // A's own job does it
      await runJob(h, 'attachment.purge', { tenantId: A.tenantId, attachmentId: id });
      expect(await h.storage.head(key)).toBeNull();
    });

    it('inside the upload URL window a second purge follows, so a late PUT through that URL is removed too', async () => {
      const { id, key } = await cleanPhoto('late.png');
      expect((await A.admin.del(`/v1/attachments/${id}`)).status).toBe(204);
      h.jobs.jobs.length = 0;
      await runJob(h, 'attachment.purge', { tenantId: A.tenantId, attachmentId: id });
      expect(await h.storage.head(key)).toBeNull();
      // the row is minutes old: one more purge is queued for after the upload URL expires
      expect(purgeJobs().map((j) => j.payload)).toEqual([
        { tenantId: A.tenantId, attachmentId: id },
      ]);
      const firstPurge = (await rowOf(A.tenantId, id))!.purged_at as Date;
      // run early (the queue honours startAfter; a fake queue does not): nothing happens yet
      await runJob(h, 'attachment.purge', { tenantId: A.tenantId, attachmentId: id });
      expect((await rowOf(A.tenantId, id))!.purged_at).toEqual(firstPurge);

      // a client PUTs the object again through its still-valid URL (simulated), then the window ends
      await h.storage.write(key, await png(10, 10), { contentType: 'image/png' });
      // two hours pass: the row and its first purge move back together
      await ownerTenantSql(
        A.tenantId,
        `update app.attachment set created_at = created_at - interval '2 hours',
                purged_at = purged_at - interval '2 hours' where id = $1`,
        [id],
      );
      const aged = (await rowOf(A.tenantId, id))!.purged_at as Date;
      expect(aged.getTime()).toBeLessThan(firstPurge.getTime());
      h.jobs.jobs.length = 0;
      await runJob(h, 'attachment.purge', { tenantId: A.tenantId, attachmentId: id });
      expect(await h.storage.head(key)).toBeNull();
      const second = (await rowOf(A.tenantId, id))!.purged_at as Date;
      expect(second.getTime()).toBeGreaterThan(aged.getTime());
      // and a further run finds it done
      await runJob(h, 'attachment.purge', { tenantId: A.tenantId, attachmentId: id });
      expect((await rowOf(A.tenantId, id))!.purged_at).toEqual(second);
      expect(purgeJobs()).toEqual([]); // the window is over: no third one
      expect(
        (await auditRows(A.tenantId, `entity_id = '${id}' and action = 'attachment.purged'`))
          .length,
      ).toBe(1);
    });

    it('the sweep purges attachments archived before 0.2.14 (the backfill), and only those', async () => {
      const old = await cleanPhoto('old.png');
      const live = await cleanPhoto('kept.png');
      const doc = await uploadFile(h, A.admin, A.tenantId, owner(), {
        filename: 'old.csv',
        content_type: 'text/csv',
        body: csv(),
      });
      // archived the old way: no purge job, no purged_at
      await ownerTenantSql(
        A.tenantId,
        `update app.attachment set archived_at = now() - interval '90 days' where id = any($1::uuid[])`,
        [[old.id, doc.id]],
      );
      await age(old.id);
      await age(doc.id);
      h.jobs.jobs.length = 0;
      await runJob(h, 'attachment.sweep', { tenantId: A.tenantId });
      const queued = purgeJobs().map((j) => j.payload.attachmentId);
      expect(queued).toEqual(expect.arrayContaining([old.id, doc.id]));
      expect(queued).not.toContain(live.id);
      await drainJobs(h, ['attachment.purge']);
      expect(await h.storage.head(old.key)).toBeNull();
      expect(await h.storage.head(old.thumb)).toBeNull();
      expect(await h.storage.head(doc.key)).toBeNull();
      expect(await h.storage.head(live.key)).not.toBeNull();
      expect((await rowOf(A.tenantId, old.id))?.purged_at).not.toBeNull();
      // the next sweep has nothing left for them
      h.jobs.jobs.length = 0;
      await runJob(h, 'attachment.sweep', { tenantId: A.tenantId });
      expect(purgeJobs().map((j) => j.payload.attachmentId)).not.toContain(old.id);
      expect(purgeJobs().map((j) => j.payload.attachmentId)).not.toContain(doc.id);
    });

    it('a file still used as a picture is never purged (ED-46): DELETE is refused, and a row archived another way is skipped by the job and the sweep', async () => {
      const pic = await cleanPhoto('picture.png');
      const etag = (await A.admin.get(`/v1/assets/${assetA}`)).headers.etag as string;
      const set = await A.admin.patch(
        `/v1/assets/${assetA}`,
        { image_attachment_id: pic.id },
        { headers: { 'if-match': etag } },
      );
      expect(set.status).toBe(200);
      h.jobs.jobs.length = 0;
      const refused = await A.admin.del(`/v1/attachments/${pic.id}`);
      expect(refused.status).toBe(409);
      expect(refused.body.usage).toEqual({ assets: 1, models: 0 });
      expect(purgeJobs()).toEqual([]);

      // a picture archived outside the API (a rule from before ED-46 let a pending file become the
      // picture, and a rejected scan archives the row): the job and the sweep leave its file alone
      await ownerTenantSql(
        A.tenantId,
        `update app.attachment set archived_at = now() - interval '1 day' where id = $1`,
        [pic.id],
      );
      await age(pic.id);
      await runJob(h, 'attachment.purge', { tenantId: A.tenantId, attachmentId: pic.id });
      expect(await h.storage.head(pic.key)).not.toBeNull();
      expect(await h.storage.head(pic.thumb)).not.toBeNull();
      expect((await rowOf(A.tenantId, pic.id))?.purged_at).toBeNull();
      h.jobs.jobs.length = 0;
      await runJob(h, 'attachment.sweep', { tenantId: A.tenantId });
      expect(purgeJobs().map((j) => j.payload.attachmentId)).not.toContain(pic.id);

      // once the asset no longer shows it, the sweep purges it like any deleted file
      await ownerTenantSql(
        A.tenantId,
        `update app.asset set image_attachment_id = null where id = $1`,
        [assetA],
      );
      await runJob(h, 'attachment.sweep', { tenantId: A.tenantId });
      expect(purgeJobs().map((j) => j.payload.attachmentId)).toContain(pic.id);
      await drainJobs(h, ['attachment.purge']);
      expect(await h.storage.head(pic.key)).toBeNull();
      expect((await rowOf(A.tenantId, pic.id))?.purged_at).not.toBeNull();
    });

    it('only an archived row can carry purged_at (the database says so)', async () => {
      const { id } = await cleanPhoto('check.png');
      await expect(
        ownerTenantSql(A.tenantId, `update app.attachment set purged_at = now() where id = $1`, [
          id,
        ]),
      ).rejects.toThrow(/attachment_purged_needs_archive/);
    });
  },
);
