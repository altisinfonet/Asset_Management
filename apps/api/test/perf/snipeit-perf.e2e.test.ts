import 'reflect-metadata';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import pino from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SnipeItRunner } from '../../src/integrations/index.js';
import { estimate } from '../../src/integrations/snipeit/objects.js';
import { dbEnabled } from '../auth/support.js';
import {
  type ImportHarness,
  type Json,
  type TenantFixture,
  createTenant,
  newTenancy,
  ownerTenantSql,
  runStepOnce,
  startImportApp,
} from '../importer/support.js';
import {
  FAKE_TOKEN,
  type FakeSnipeIt,
  seedDataset,
  startFakeSnipeIt,
} from '../support/fake-snipeit.js';

/**
 * M5-SNIPE (ED-71) speed check: a fake Snipe-IT with 5,000 assets (1,000 users, history), read at an unthrottled
 * rate (6,000 requests a minute), dry run and committed. Reports the time of each phase, the requests made, and the
 * estimate at Snipe-IT hosted's 120 requests a minute. Budgets are enforced with `PERF=1`; otherwise ten times wider.
 */
const ENFORCE = !['', '0', 'false'].includes((process.env.PERF ?? '').toLowerCase());
// 5,000 assets with PERF=1 (a quiet machine). The default run is smaller: thousands of asset writes in a row
// starve the partition tests of their 200 ms lock window when the files run in parallel.
const ASSETS = ENFORCE ? 5_000 : 600;
const BUDGET_MS = { fetch: 30_000, dry: 120_000, commit: 300_000 } as const;
const limit = (b: number) => (ENFORCE ? b : b * 10);
const logger = pino({ level: 'silent' });

describe.skipIf(!dbEnabled)(`Snipe-IT import performance (${ASSETS} assets)`, () => {
  const tenancy = newTenancy();
  let ih: ImportHarness;
  let runner: SnipeItRunner;
  let fake: FakeSnipeIt;
  let t: TenantFixture;
  const results: Record<string, unknown> = {};

  beforeAll(async () => {
    fake = await startFakeSnipeIt(
      seedDataset({ assets: ASSETS, users: Math.ceil(ASSETS / 5), suffix: 'P', files: false }),
    );
    ih = await startImportApp({
      OUTBOUND_PRIVATE_ALLOWLIST: `127.0.0.1:${fake.port}`,
      IMPORT_BATCH_ROWS: '200',
    });
    runner = ih.h.app.get(SnipeItRunner, { strict: false });
    t = await createTenant(ih.h.app, tenancy, 'snipeperf');
  }, 120_000);
  afterAll(async () => {
    await ih.h.close();
    await tenancy.onModuleDestroy();
    await fake.close();
    mkdirSync(join(process.cwd(), 'test-results'), { recursive: true });
    writeFileSync(
      join(process.cwd(), 'test-results', 'snipeit-perf.json'),
      JSON.stringify(results, null, 2),
    );
  });

  async function drive(runId: string): Promise<Json> {
    for (let i = 0; i < 20_000; i++) {
      const res = await t.admin.get(`/v1/integrations/snipeit/runs/${runId}`);
      if (!['fetching', 'dry_running', 'committing'].includes(res.body.state)) return res.body;
      const children = await ownerTenantSql(
        t.tenantId,
        `select id from app.import_job where source = 'snipeit' and state in ('dry_running','committing')`,
      );
      if (children.rows.length > 0) {
        for (const c of children.rows as Array<{ id: string }>)
          await runStepOnce(ih, t.tenantId, c.id);
        continue;
      }
      await ih.runtime.withTenantTx({ tenantId: t.tenantId }, (tx) =>
        runner.step({ tenantId: t.tenantId, runId }, {
          tenantId: t.tenantId,
          tx,
          jobId: 'perf',
          queue: 'snipeit.step',
          retryCount: 0,
          logger,
        } as never),
      );
    }
    throw new Error('run did not settle');
  }

  it(`reads, dry runs and imports ${ASSETS} assets`, async () => {
    let at = performance.now();
    const created = await t.admin.post('/v1/integrations/snipeit/runs', {
      connection: { base_url: fake.url, token: FAKE_TOKEN, rate_per_minute: 6000 },
      include_history: true,
    });
    expect(created.status, created.raw).toBe(202);
    const fetched = await drive(created.body.id);
    expect(fetched.state, fetched.error ?? '').toBe('fetched');
    results.fetch_ms = Math.round(performance.now() - at);
    results.requests = fetched.requests_made;
    results.estimate_at_120_per_minute = estimate(
      Object.fromEntries(
        Object.entries(fetched.counts as Record<string, Json>).map(([k, c]) => [
          k,
          c.source ?? c.staged,
        ]),
      ),
      120,
      500,
      true,
    );

    at = performance.now();
    await t.admin.post(`/v1/integrations/snipeit/runs/${created.body.id}/dry-run`, {});
    const dry = await drive(created.body.id);
    expect(dry.state, dry.error ?? '').toBe('dry_run_done');
    results.dry_run_ms = Math.round(performance.now() - at);

    at = performance.now();
    await t.admin.post(
      `/v1/integrations/snipeit/runs/${created.body.id}/commit`,
      { dry_run_digest: dry.dry_run_digest },
      { headers: { 'idempotency-key': `perf-${created.body.id}` } },
    );
    const done = await drive(created.body.id);
    expect(done.state, done.error ?? '').toBe('completed');
    results.commit_ms = Math.round(performance.now() - at);
    expect(done.counts.assets.result.created).toBe(ASSETS);
    results.assets_created = done.counts.assets.result.created;
    results.people_created = done.counts.users.result.created;
    results.history_created = done.counts.history.result.created;
    expect(results.fetch_ms as number).toBeLessThan(limit(BUDGET_MS.fetch));
    expect(results.dry_run_ms as number).toBeLessThan(limit(BUDGET_MS.dry));
    expect(results.commit_ms as number).toBeLessThan(limit(BUDGET_MS.commit));
  }, 3_600_000);
});
