import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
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
import { png } from '../support/file-fixtures.js';
import {
  type Driver,
  type FilesHarness,
  createAttachment,
  drainJobs,
  rowOf,
  runJob,
  s3Env,
  startFilesApp,
  uploadFile,
} from './support.js';

/**
 * ED-48: a picture picked in a Photo field but never saved does not stay behind.
 *
 *  - `POST /v1/attachments` with `purpose: picture` (a photo of an asset or a model only) marks the row
 *    `pending_picture`; saving it as `image_attachment_id` clears the mark in the same transaction (a
 *    PATCH refused for another reason keeps it), and so does linking it to another record (custody).
 *  - The form deletes the uploads it does not save (Cancel, leaving, a replaced pick) with the ordinary
 *    `DELETE /v1/attachments/{id}`: archived, object and thumbnail purged (ED-43).
 *  - `attachment.sweep` archives and purges marked rows older than `FILES_PENDING_PICTURE_MAX_AGE_SECONDS`
 *    (set to 1 hour here) that are not a picture, in the tenant's own transaction; files of the
 *    Attachments tab, custody photos and import files are never marked, so never touched.
 * Runs against the local driver and, when S3_ENDPOINT is set, against MinIO.
 */
const variants: Array<{ name: string; driver: Driver }> = [
  { name: 'local storage', driver: 'local' },
  ...(s3Env ? [{ name: 'S3 (MinIO)', driver: 's3' as const }] : []),
];

describe.skipIf(!dbEnabled).each(variants)(
  'pictures picked but never saved are deleted: $name',
  ({ driver }) => {
    const tenancy = newTenancy();
    let h: FilesHarness;
    let app: App;
    let A: TenantFixture;
    let B: TenantFixture;
    let categoryA: string;
    let modelA: string;
    let categoryB: string;

    beforeAll(async () => {
      h = await startFilesApp({
        driver,
        scanner: 'fake',
        extra: { FILES_PENDING_PICTURE_MAX_AGE_SECONDS: '3600' },
      });
      app = h.app;
      A = await createTenant(app, tenancy, 'picta');
      B = await createTenant(app, tenancy, 'pictb');
      const basics = await seedBasics(A.admin);
      categoryA = basics.category.id as string;
      modelA = basics.model.id as string;
      categoryB = (await seedBasics(B.admin)).category.id as string;
    });
    afterAll(async () => {
      await h.close();
      await tenancy.onModuleDestroy();
    });

    const newAsset = async (t: TenantFixture = A, category = categoryA) => {
      const res = await t.admin.post('/v1/assets', { category_id: category, name: 'Pict asset' });
      expect(res.status, res.raw).toBe(201);
      return res.body.id as string;
    };
    /** A clean photo of the record, uploaded like the Photo field (`purpose: picture`) or not. */
    const photo = async (
      owner: { entity_type: string; entity_id: string },
      opts: { purpose?: 'picture'; t?: TenantFixture; name?: string } = {},
    ) => {
      const t = opts.t ?? A;
      const up = await uploadFile(h, t.admin, t.tenantId, owner, {
        filename: opts.name ?? 'pick.png',
        content_type: 'image/png',
        body: await png(48, 32),
        kind: 'photo',
        ...(opts.purpose ? { purpose: opts.purpose } : {}),
      });
      await drainJobs(h, ['attachment.scan', 'attachment.thumbnail']);
      const row = await rowOf(t.tenantId, up.id);
      expect(row?.scan_status).toBe('clean');
      return { id: up.id, key: row!.storage_key, thumb: row!.thumb_key };
    };
    /** Moves the row's creation `hours` into the past (the sweep's age is measured from `created_at`). */
    const age = (t: TenantFixture, id: string, hours: number) =>
      ownerTenantSql(
        t.tenantId,
        `update app.attachment set created_at = now() - make_interval(mins => $2) where id = $1`,
        [id, Math.round(hours * 60)],
      );
    const sweep = async (t: TenantFixture) => {
      h.jobs.jobs.length = 0;
      await runJob(h, 'attachment.sweep', { tenantId: t.tenantId });
    };
    const purgesQueued = () =>
      h.jobs.jobs.filter((j) => j.name === 'attachment.purge').map((j) => j.payload);
    const patchAsset = (assetId: string, body: Record<string, unknown>) =>
      A.admin.patch(`/v1/assets/${assetId}`, body, { headers: { 'if-match': '*' } });

    it('purpose "picture" marks the upload; only a photo of an asset or a model can have it', async () => {
      const asset = await newAsset();
      const marked = await photo(
        { entity_type: 'asset', entity_id: asset },
        { purpose: 'picture' },
      );
      expect((await rowOf(A.tenantId, marked.id))?.pending_picture).toBe(true);
      const plain = await photo({ entity_type: 'asset', entity_id: asset });
      expect((await rowOf(A.tenantId, plain.id))?.pending_picture).toBe(false);
      const modelPick = await createAttachment(A.admin, {
        entity_type: 'asset_model',
        entity_id: modelA,
        kind: 'photo',
        filename: 'model.png',
        content_type: 'image/png',
        size_bytes: 64,
        purpose: 'picture',
      });
      expect((await rowOf(A.tenantId, modelPick.attachment.id))?.pending_picture).toBe(true);

      const person = await A.admin.post('/v1/people', { display_name: 'Pict person' });
      const imports = await A.admin.post('/v1/imports', { entity_type: 'asset' });
      const refused = [
        // a document is not a picture
        {
          entity_type: 'asset',
          entity_id: asset,
          kind: 'document',
          filename: 'a.pdf',
          content_type: 'application/pdf',
        },
        // kind defaults to document
        { entity_type: 'asset', entity_id: asset, filename: 'b.png', content_type: 'image/png' },
        // a person's photo is not an asset or model picture
        {
          entity_type: 'person',
          entity_id: person.body.id,
          kind: 'photo',
          filename: 'c.png',
          content_type: 'image/png',
        },
        // an import file never
        {
          entity_type: 'import_job',
          entity_id: imports.body.id,
          kind: 'import_file',
          filename: 'd.csv',
          content_type: 'text/csv',
        },
      ];
      for (const body of refused) {
        const res = await A.admin.post('/v1/attachments', {
          ...body,
          size_bytes: 64,
          purpose: 'picture',
        });
        expect(res.status, JSON.stringify(body)).toBe(422);
        expect(res.body.errors[0]).toMatchObject({ pointer: '/purpose', code: 'invalid' });
      }
      const unknown = await A.admin.post('/v1/attachments', {
        entity_type: 'asset',
        entity_id: asset,
        kind: 'photo',
        filename: 'e.png',
        content_type: 'image/png',
        size_bytes: 64,
        purpose: 'avatar',
      });
      expect(unknown.status).toBe(422);
      // and the database refuses the mark on anything else, whatever the code does
      const docRow = await createAttachment(A.admin, {
        entity_type: 'asset',
        entity_id: asset,
        kind: 'document',
        filename: 'f.pdf',
        content_type: 'application/pdf',
        size_bytes: 64,
      });
      await expect(
        ownerTenantSql(
          A.tenantId,
          `update app.attachment set pending_picture = true where id = $1`,
          [docRow.attachment.id],
        ),
      ).rejects.toThrow(/attachment_pending_picture_owner/);
    });

    it('Cancel: the form deletes its pick; the row is archived and the object and thumbnail leave the storage', async () => {
      const asset = await newAsset();
      const pick = await photo({ entity_type: 'asset', entity_id: asset }, { purpose: 'picture' });
      expect(await h.storage.head(pick.key)).not.toBeNull();
      h.jobs.jobs.length = 0;
      expect((await A.admin.del(`/v1/attachments/${pick.id}`)).status).toBe(204);
      await drainJobs(h, ['attachment.purge']);
      const row = await rowOf(A.tenantId, pick.id);
      expect(row?.archived_at).not.toBeNull();
      expect(row?.purged_at).not.toBeNull();
      expect(await h.storage.head(pick.key)).toBeNull();
      if (pick.thumb) expect(await h.storage.head(pick.thumb)).toBeNull();
      // gone from the Attachments tab
      const listed = await A.admin.get(`/v1/attachments?entity_type=asset&entity_id=${asset}`);
      expect(listed.body.data.map((x: { id: string }) => x.id)).not.toContain(pick.id);
    });

    it('a pick replaced before saving is deleted; the saved one loses its mark; a replaced SAVED photo stays under Attachments', async () => {
      const asset = await newAsset();
      const owner = { entity_type: 'asset', entity_id: asset };
      const first = await photo(owner, { purpose: 'picture', name: 'first.png' });
      const second = await photo(owner, { purpose: 'picture', name: 'second.png' });
      // the form deletes the replaced pick at once
      expect((await A.admin.del(`/v1/attachments/${first.id}`)).status).toBe(204);
      // Save
      const saved = await patchAsset(asset, { image_attachment_id: second.id });
      expect(saved.status, saved.raw).toBe(200);
      expect(saved.body.image_attachment_id).toBe(second.id);
      expect((await rowOf(A.tenantId, second.id))?.pending_picture).toBe(false);
      await drainJobs(h, ['attachment.purge']);
      expect(await h.storage.head(first.key)).toBeNull();
      expect(await h.storage.head(second.key)).not.toBeNull();
      const listed = await A.admin.get(`/v1/attachments?entity_type=asset&entity_id=${asset}`);
      expect(listed.body.data.map((x: { id: string }) => x.id)).toEqual([second.id]);

      // later edit: a new pick replaces the saved photo; the old saved photo stays (ED-46), unmarked
      const third = await photo(owner, { purpose: 'picture', name: 'third.png' });
      expect((await patchAsset(asset, { image_attachment_id: third.id })).status).toBe(200);
      await age(A, second.id, 48);
      await age(A, third.id, 48);
      await sweep(A);
      expect((await rowOf(A.tenantId, second.id))?.archived_at).toBeNull();
      expect((await rowOf(A.tenantId, third.id))?.archived_at).toBeNull();
      const after = await A.admin.get(`/v1/attachments?entity_type=asset&entity_id=${asset}`);
      expect(after.body.data.map((x: { id: string }) => x.id).sort()).toEqual(
        [second.id, third.id].sort(),
      );
    });

    it('a PATCH refused for another reason keeps the mark (the clear rolls back with it); a model picture clears it too', async () => {
      const asset = await newAsset();
      const pick = await photo({ entity_type: 'asset', entity_id: asset }, { purpose: 'picture' });
      const refused = await patchAsset(asset, {
        image_attachment_id: pick.id,
        status_id: randomUUID(),
      });
      expect(refused.status).toBe(422);
      expect((await rowOf(A.tenantId, pick.id))?.pending_picture).toBe(true);
      expect((await A.admin.get(`/v1/assets/${asset}`)).body.image_attachment_id).toBeNull();

      const modelPick = await photo(
        { entity_type: 'asset_model', entity_id: modelA },
        { purpose: 'picture', name: 'model.png' },
      );
      const model = await A.admin.get(`/v1/models/${modelA}`);
      const ok = await A.admin.patch(
        `/v1/models/${modelA}`,
        { image_attachment_id: modelPick.id },
        { headers: { 'if-match': String(model.headers.etag) } },
      );
      expect(ok.status, ok.raw).toBe(200);
      expect((await rowOf(A.tenantId, modelPick.id))?.pending_picture).toBe(false);
      await age(A, modelPick.id, 48);
      await sweep(A);
      expect((await rowOf(A.tenantId, modelPick.id))?.archived_at).toBeNull();
    });

    it('a marked photo linked to a check-out is a custody photo now: the mark goes', async () => {
      const asset = await newAsset();
      const pick = await photo({ entity_type: 'asset', entity_id: asset }, { purpose: 'picture' });
      const person = await A.admin.post('/v1/people', { display_name: 'Pict borrower' });
      const out = await A.admin.post(
        `/v1/assets/${asset}/checkout`,
        { person_id: person.body.id, attachment_ids: [pick.id] },
        { headers: { 'idempotency-key': randomUUID() } },
      );
      expect(out.status, out.raw).toBe(201);
      const row = await rowOf(A.tenantId, pick.id);
      expect(row).toMatchObject({ entity_type: 'assignment', pending_picture: false });
    });

    it('the sweep deletes only old pending pictures that are not a picture; never Attachments-tab files, custody photos or import files', async () => {
      const asset = await newAsset();
      const owner = { entity_type: 'asset', entity_id: asset };
      const old = await photo(owner, { purpose: 'picture', name: 'old.png' });
      const young = await photo(owner, { purpose: 'picture', name: 'young.png' });
      const tabFile = await photo(owner, { name: 'tab.png' });
      // a custody photo: uploaded against the asset, linked to the assignment by the check-out
      const custody = await photo(owner, { name: 'custody.png' });
      const person = await A.admin.post('/v1/people', { display_name: 'Pict sweep person' });
      const out = await A.admin.post(
        `/v1/assets/${asset}/checkout`,
        { person_id: person.body.id, attachment_ids: [custody.id] },
        { headers: { 'idempotency-key': randomUUID() } },
      );
      expect(out.status, out.raw).toBe(201);
      // an import file
      const imp = await A.admin.post('/v1/imports', { entity_type: 'asset' });
      const importFile = await createAttachment(A.admin, {
        entity_type: 'import_job',
        entity_id: imp.body.id,
        kind: 'import_file',
        filename: 'assets.csv',
        content_type: 'text/csv',
        size_bytes: 64,
      });
      // a marked row that IS the picture (impossible through the API; the sweep still leaves it)
      const shown = await photo(owner, { purpose: 'picture', name: 'shown.png' });
      expect((await patchAsset(asset, { image_attachment_id: shown.id })).status).toBe(200);
      await ownerTenantSql(
        A.tenantId,
        `update app.attachment set pending_picture = true where id = $1`,
        [shown.id],
      );
      for (const id of [old.id, tabFile.id, custody.id, importFile.attachment.id, shown.id]) {
        await age(A, id, 2);
      }
      await age(A, young.id, 0.5);

      await sweep(A);
      expect(purgesQueued()).toEqual([{ tenantId: A.tenantId, attachmentId: old.id }]);
      expect((await rowOf(A.tenantId, old.id))?.archived_at).not.toBeNull();
      for (const id of [young.id, tabFile.id, custody.id, importFile.attachment.id, shown.id]) {
        expect((await rowOf(A.tenantId, id))?.archived_at, id).toBeNull();
      }
      const audit = await auditRows(
        A.tenantId,
        `entity_id = '${old.id}' and action = 'attachment.archived'`,
      );
      expect(audit).toHaveLength(1);
      expect(audit[0]?.actor_type).toBe('system');
      await drainJobs(h, ['attachment.purge']);
      expect((await rowOf(A.tenantId, old.id))?.purged_at).not.toBeNull();
      expect(await h.storage.head(old.key)).toBeNull();
      for (const f of [young, tabFile, custody, shown]) {
        expect(await h.storage.head(f.key)).not.toBeNull();
      }

      // the next sweep has nothing more to do; the young pick goes once it is old enough
      await sweep(A);
      expect(purgesQueued()).toEqual([]);
      await age(A, young.id, 1.5);
      await sweep(A);
      expect(purgesQueued()).toEqual([{ tenantId: A.tenantId, attachmentId: young.id }]);
    });

    it('cross-tenant: B’s sweep never touches A’s pending pictures, and B cannot delete or save them', async () => {
      const asset = await newAsset();
      const pick = await photo({ entity_type: 'asset', entity_id: asset }, { purpose: 'picture' });
      await age(A, pick.id, 5);
      await sweep(B);
      expect(purgesQueued()).toEqual([]);
      expect((await rowOf(A.tenantId, pick.id))?.archived_at).toBeNull();
      // B's own pending pictures go
      const bAsset = await newAsset(B, categoryB);
      const bPick = await photo(
        { entity_type: 'asset', entity_id: bAsset },
        { purpose: 'picture', t: B },
      );
      await age(B, bPick.id, 5);
      await sweep(B);
      expect(purgesQueued()).toEqual([{ tenantId: B.tenantId, attachmentId: bPick.id }]);
      expect((await rowOf(A.tenantId, pick.id))?.archived_at).toBeNull();
      // B cannot delete A's pick, nor make it a picture of B's asset
      expect((await B.admin.del(`/v1/attachments/${pick.id}`)).status).toBe(404);
      const steal = await B.admin.patch(
        `/v1/assets/${bAsset}`,
        { image_attachment_id: pick.id },
        { headers: { 'if-match': '*' } },
      );
      expect(steal.status).toBe(422);
      expect((await rowOf(A.tenantId, pick.id))?.pending_picture).toBe(true);
      // and a purge job carrying B's tenant for A's row is a no-op
      await runJob(h, 'attachment.purge', { tenantId: B.tenantId, attachmentId: pick.id });
      expect(await h.storage.head(pick.key)).not.toBeNull();
      // A's own sweep does it
      await sweep(A);
      expect(purgesQueued()).toContainEqual({ tenantId: A.tenantId, attachmentId: pick.id });
      expect((await rowOf(A.tenantId, pick.id))?.archived_at).not.toBeNull();
    });
  },
);
