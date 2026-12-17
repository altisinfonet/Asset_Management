import 'reflect-metadata';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { exportTenantArchive, TenantArchiveRefusedError } from '../../src/data-export/index.js';
import { uuidv7 } from '../../src/ids/uuidv7.js';
import { FakeStorageAdapter } from '../../src/ports/fakes.js';
import { newObjectKey } from '../../src/storage/index.js';
import type { TenancyService } from '../../src/tenancy/index.js';
import { createTenant, newTenancy, startApp, type TenantFixture } from '../auth/support.js';
import { dbEnabled, mode } from '../support/db.js';
import { csvObjects, unzip } from './support.js';

/**
 * M6-MON-03 single-organisation restore (AUDIT B.117): `tenant:export` writes ONE organisation's full data export
 * (the M4-SHA-02 archive) to a local file from whatever database it is pointed at, typically one restored to a side
 * server. It reads under that organisation's RLS context as the runtime role, so another organisation's rows can
 * never reach the file, and it writes nothing to the database.
 */

const unique = (p: string) => `${p}-${uuidv7().slice(-8)}`;

/** An asset with a marker name and a clean photo of it, in the organisation's own transaction. */
async function seedAsset(
  tenancy: TenancyService,
  storage: FakeStorageAdapter,
  t: TenantFixture,
  marker: string,
): Promise<string> {
  const assetId = uuidv7();
  await tenancy.withTenantTx({ tenantId: t.tenantId }, async (trx) => {
    const company = await trx.company.findFirstOrThrow({ select: { id: true } });
    const status = await trx.status_label.findFirstOrThrow({
      where: { is_default: true },
      select: { id: true },
    });
    const categoryId = uuidv7();
    await trx.category.create({
      data: { id: categoryId, tenant_id: t.tenantId, name: `Restore ${marker}`, tag_prefix: 'RST' },
    });
    await trx.asset.create({
      data: {
        id: assetId,
        tenant_id: t.tenantId,
        company_id: company.id,
        asset_tag: `RST-${assetId.slice(-6)}`,
        name: marker,
        category_id: categoryId,
        status_id: status.id,
      },
    });
    const fileId = uuidv7();
    const key = newObjectKey(t.tenantId, { objectId: fileId });
    await trx.$executeRaw`insert into app.attachment
      (id, tenant_id, entity_type, entity_id, storage_key, filename, content_type, size_bytes, scan_status, uploaded_at)
      values (${fileId}::uuid, ${t.tenantId}::uuid, 'asset', ${assetId}::uuid, ${key}, ${`${marker}.jpg`},
              'image/jpeg', 3, 'clean', now())`;
    storage.putObject(key, 'jpg', 'image/jpeg');
  });
  return assetId;
}

describe.skipIf(!dbEnabled)(`tenant:export, one organisation's data to a file (${mode})`, () => {
  const tenancy = newTenancy();
  const storage = new FakeStorageAdapter();
  let app: NestFastifyApplication;
  let A: TenantFixture;
  let B: TenantFixture;
  let dir: string;
  const markerA = unique('ORG-A-ASSET');
  const markerB = unique('ORG-B-ASSET');
  let assetA = '';
  let assetB = '';

  beforeAll(async () => {
    ({ app } = await startApp());
    A = await createTenant(app, tenancy, 'expA');
    B = await createTenant(app, tenancy, 'expB');
    assetA = await seedAsset(tenancy, storage, A, markerA);
    assetB = await seedAsset(tenancy, storage, B, markerB);
    dir = await mkdtemp(join(tmpdir(), 'tenant-export-e2e-'));
  });
  afterAll(async () => {
    await app?.close();
    await tenancy.onModuleDestroy();
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it("writes A's archive with A's rows and files and nothing of B, and writes nothing to the database", async () => {
    const before = await tenancy.withTenantTx({ tenantId: A.tenantId }, (trx) =>
      trx.data_export.count(),
    );
    const out = join(dir, 'a.zip');
    const result = await exportTenantArchive(
      { tenancy, storage },
      { slug: A.slug, out, appVersion: 'e2e', requestedBy: 'cli:e2e' },
    );
    expect(result.tenantId).toBe(A.tenantId);
    expect(result.fileCount).toBe(1);
    expect(result.missingFiles).toBe(0);

    const raw = await readFile(out);
    expect(raw.length).toBe(result.sizeBytes);
    const archive = await unzip(raw);
    const assets = csvObjects(archive.get('data/assets.csv'));
    expect(assets.map((a) => a.id)).toContain(assetA);
    expect(assets.map((a) => a.id)).not.toContain(assetB);
    expect(result.counts.assets).toBe(assets.length);

    // nothing of B anywhere in the archive: not its id, not its asset, not its marker text
    for (const [name, body] of archive) {
      const text = body.toString('utf8');
      expect(text.includes(B.tenantId), name).toBe(false);
      expect(text.includes(assetB), name).toBe(false);
      expect(text.includes(markerB), name).toBe(false);
    }
    expect([...archive.keys()].some((k) => k.startsWith('files/') && k.includes(markerA))).toBe(
      true,
    );
    const manifest = JSON.parse(archive.get('manifest.json')!.toString('utf8')) as {
      requested_by: { email: string };
    };
    expect(manifest.requested_by.email).toBe('cli:e2e');

    const after = await tenancy.withTenantTx({ tenantId: A.tenantId }, (trx) =>
      trx.data_export.count(),
    );
    expect(after).toBe(before);
  });

  it('refuses an unknown slug', async () => {
    await expect(
      exportTenantArchive(
        { tenancy, storage },
        {
          slug: unique('no-such-org'),
          out: join(dir, 'x.zip'),
          appVersion: 'e2e',
          requestedBy: 'e2e',
        },
      ),
    ).rejects.toBeInstanceOf(TenantArchiveRefusedError);
  });
});
