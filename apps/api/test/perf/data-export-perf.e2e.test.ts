import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEMO_TENANTS, seedDemoData } from '../../src/seed/seed.js';
import { IdentityDb } from '../../src/identity/index.js';
import { TenancyService } from '../../src/tenancy/index.js';
import { dbEnabled } from '../auth/support.js';
import { type FilesHarness, startFilesApp } from '../files/support.js';
import {
  type TenantFixture,
  createTenant,
  insertAssets,
  newTenancy,
  ownerTenantSql,
} from '../registry/support.js';
import { runExportJob, unzip } from '../data-export/support.js';

/**
 * M4-SHA-02 performance note: the full data export of the demo data (one demo organisation: 210 assets, people,
 * loans, repairs) and of a generated organisation with 10,000 assets (each with one history row and custom data),
 * through the real worker code (paged reads under RLS, the zip streamed to a temporary file, stored through the
 * local storage driver). Budget for 10,000 assets: 60 s (enforced with PERF=1; otherwise recorded with a 10x
 * ceiling). Results: `test-results/data-export-perf.json`.
 */
const ENFORCE = !['', '0', 'false'].includes((process.env.PERF ?? '').toLowerCase());
const ASSETS = 10_000;
const BUDGET_MS = 60_000;

describe.skipIf(!dbEnabled)(`data export performance (demo data, ${ASSETS} assets)`, () => {
  const tenancy = newTenancy();
  let h: FilesHarness;
  let big: TenantFixture;
  const results: Record<string, unknown> = {};

  /** Queues an export as the organisation's first user (straight in the table) and times the worker. */
  async function timeExport(tenantId: string) {
    const [user] = (
      await ownerTenantSql(tenantId, 'select id from app.user_account order by created_at limit 1')
    ).rows as Array<{ id: string }>;
    const id = randomUUID();
    await ownerTenantSql(
      tenantId,
      'insert into app.data_export (id, tenant_id, requested_by) values ($1, $2, $3)',
      [id, tenantId, user!.id],
    );
    const started = performance.now();
    await runExportJob(h, tenantId, id);
    const ms = Math.round(performance.now() - started);
    const [row] = (
      await ownerTenantSql(
        tenantId,
        'select status, size_bytes::int as size, counts, storage_key from app.data_export where id = $1',
        [id],
      )
    ).rows as Array<{
      status: string;
      size: number;
      counts: Record<string, number>;
      storage_key: string;
    }>;
    expect(row!.status).toBe('succeeded');
    const chunks: Buffer[] = [];
    for await (const c of await h.storage.read(row!.storage_key)) chunks.push(c as Buffer);
    const files = await unzip(Buffer.concat(chunks));
    const rows = Object.entries(row!.counts)
      .filter(([k]) => k !== 'files')
      .reduce((n, [, v]) => n + v, 0);
    return { ms, bytes: row!.size, rows, entries: files.size, counts: row!.counts };
  }

  beforeAll(async () => {
    h = await startFilesApp({ driver: 'local', scanner: 'fake' });
    big = await createTenant(h.app, tenancy, 'dxperf');
    const category = await big.admin.post('/v1/categories', { name: 'Perf', tag_prefix: 'PX-' });
    const status = (await big.admin.get('/v1/status-labels')).body.data.find(
      (s: { is_default: boolean }) => s.is_default,
    ).id;
    await insertAssets(big.tenantId, category.body.id, status, ASSETS, {
      tagPrefix: 'PX-',
      spread: true,
    });
    await ownerTenantSql(
      big.tenantId,
      `insert into app.asset_history (id, tenant_id, asset_id, at, event_type, summary)
       select gen_random_uuid(), tenant_id, id, created_at, 'created', 'Created' from app.asset`,
    );
  }, 300_000);
  afterAll(async () => {
    await h.close();
    await tenancy.onModuleDestroy();
    mkdirSync('test-results', { recursive: true });
    writeFileSync(
      join('test-results', 'data-export-perf.json'),
      JSON.stringify({ enforced: ENFORCE, budgetMs: BUDGET_MS, ...results }, null, 2),
    );
  });

  it('exports one demo organisation', async () => {
    const tag = randomUUID().slice(0, 8);
    const spec = {
      ...DEMO_TENANTS[0]!,
      name: `Acme ${tag}`,
      slug: `acme-${tag}`,
      domain: `${tag}.acme.example`,
    };
    // the seed writes the sign-in rows through the sign-in pool (M4-DB-01, ED-61)
    const seeded = await seedDemoData(
      {
        tenancy: h.app.get(TenancyService, { strict: false }),
        identity: h.app.get(IdentityDb, { strict: false }),
      },
      {
        nodeEnv: 'test',
        tenants: [spec],
      },
    );
    const r = await timeExport(seeded.tenants[0]!.tenantId);
    results.demo = r;
    expect(r.counts.assets).toBeGreaterThanOrEqual(200);
  }, 300_000);

  it(`exports ${ASSETS} assets within the budget`, async () => {
    const r = await timeExport(big.tenantId);
    results.generated = r;
    expect(r.counts.assets).toBe(ASSETS);
    expect(r.counts.asset_history).toBeGreaterThanOrEqual(ASSETS);
    expect(r.ms).toBeLessThan(ENFORCE ? BUDGET_MS : BUDGET_MS * 10);
  }, 900_000);
});
