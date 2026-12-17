import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PasswordService } from '../../src/auth/index.js';
import { base32Decode, hotp, totpStep } from '../../src/auth/totp.js';
import { withOwnerClient } from '../../src/db/maintenance.js';
import {
  createOperatorAccount,
  type IssuedOperatorCredentials,
  OPERATOR_COOKIE,
} from '../../src/operator/index.js';
import type { TenancyService } from '../../src/tenancy/index.js';
import {
  addRequest,
  emptyCounters,
  usageRecorder,
  UsageModule,
  UsageStore,
  USAGE_STORE,
} from '../../src/usage/index.js';
import { contractViolations, observe } from '../support/contract-observer.js';
import { mode, withClient } from '../support/db.js';
import {
  awayFromStepEnd,
  createTenant,
  dbEnabled,
  env,
  freshIp,
  newTenancy,
  startApp,
  testPorts,
  type TenantFixture,
  uniq,
} from '../auth/support.js';

/**
 * Per-organisation usage and errors (M6-TOPS-03, ED-96): every request of an organisation is counted in memory by
 * route PATTERN and status, added to the hourly row by the flush (several processes at once), summarised for the
 * organisation list (sort, filter, `usage`), shown per organisation on the Usage page (audited), rolled up into days
 * and deleted after 30 days / 13 months. No personal data in any row. Direct and through PgBouncer.
 */

interface Resp {
  status: number;
  body: any; // eslint-disable-line @typescript-eslint/no-explicit-any
  raw: string;
}

const ownerSql = (sql: string, values: unknown[] = []) =>
  withClient(env.migratorUrl!, (c) => c.query(sql, values));

const HOUR = 3_600_000;

describe.skipIf(!dbEnabled || !env.operatorUrl)(
  `operator console: per-organisation usage (${mode})`,
  () => {
    let app: NestFastifyApplication;
    let tenancy: TenancyService;
    let op: IssuedOperatorCredentials;
    let cookie: string | undefined;
    let store: UsageStore;
    let usage: UsageModule;
    let busy: TenantFixture;
    let quiet: TenantFixture;
    const ip = freshIp();
    const token = `usage${uniq()}`;
    const missingAsset = randomUUID();

    const get = async (url: string, as: string | false = cookie ?? false): Promise<Resp> => {
      const headers: Record<string, string> = { 'x-forwarded-for': ip };
      if (as) headers.cookie = as;
      const res = await app.inject({ method: 'GET', url, headers });
      observe('GET', url, res.statusCode);
      let body: unknown;
      try {
        body = res.body ? JSON.parse(res.body) : undefined;
      } catch {
        body = undefined;
      }
      return { status: res.statusCode, body, raw: res.body };
    };

    const hourly = async (tenantId: string) =>
      (
        await ownerSql(
          `select requests, errors_4xx, errors_5xx, throttled, duration_ms, latency_buckets, routes, jobs
             from identity.tenant_usage_hourly where tenant_id = $1 order by hour`,
          [tenantId],
        )
      ).rows;

    beforeAll(async () => {
      // the flush is driven by the test (a long interval keeps the timer out of the way)
      ({ app } = await startApp({
        OPERATOR_DATABASE_URL: env.operatorUrl!,
        USAGE_RECORDING: 'true',
        USAGE_FLUSH_SECONDS: '600',
      }));
      tenancy = newTenancy();
      store = app.get<UsageStore>(USAGE_STORE);
      usage = app.get(UsageModule);
      const deps = {
        passwords: app.get(PasswordService),
        secretBox: testPorts.secretBox,
        totpIssuer: 'Asset Tracker',
      };
      op = await withOwnerClient(env.migratorUrl!, (c) =>
        createOperatorAccount(c, deps, {
          email: `usage-${uniq()}@operators.example`,
          displayName: 'Operator usage',
        }),
      );
      await awayFromStepEnd();
      const login = await app.inject({
        method: 'POST',
        url: '/v1/operator/auth/login',
        headers: { 'x-forwarded-for': ip },
        payload: {
          email: op.email,
          password: op.password,
          code: hotp(base32Decode(op.totpSecret), totpStep(Date.now()) - 1),
        },
      });
      expect(login.statusCode, login.body).toBe(200);
      const set = login.headers['set-cookie'];
      const line = (Array.isArray(set) ? set : [String(set)]).find((l) =>
        l.startsWith(`${OPERATOR_COOKIE}=`),
      )!;
      cookie = line.split(';')[0];
      busy = await createTenant(app, tenancy, `${token}busy`);
      quiet = await createTenant(app, tenancy, `${token}quiet`);
      // whatever the set-up requests left in memory is flushed now, so the counts below start from what is stored
      await usage.flush();
    });

    afterAll(async () => {
      await app?.close();
      await tenancy?.onModuleDestroy();
      expect(contractViolations()).toEqual([]);
    });

    it("counts an organisation's requests by route pattern and status, with no personal data", async () => {
      const before = (await hourly(busy.tenantId)).reduce((n, r) => n + Number(r.requests), 0);
      for (let i = 0; i < 6; i++)
        expect((await busy.admin.get('/v1/assets?limit=1')).status).toBe(200);
      expect((await busy.admin.get(`/v1/assets/${missingAsset}?x=secret-ish`)).status).toBe(404);
      expect((await quiet.admin.get('/v1/assets?limit=1')).status).toBe(200);
      await usage.flush();

      const rows = await hourly(busy.tenantId);
      const total = rows.reduce((n, r) => n + Number(r.requests), 0);
      expect(total - before).toBe(7);
      const latest = rows.at(-1)!;
      expect(Number(latest.errors_4xx)).toBeGreaterThanOrEqual(1);
      expect(latest.latency_buckets).toHaveLength(12);
      const routes = Object.keys(latest.routes as object);
      expect(routes).toContain('GET /v1/assets');
      expect(routes).toContain('GET /v1/assets/:id');
      // route patterns only: no id, no query string, no email, no IP address anywhere in the row
      const text = JSON.stringify(rows);
      expect(text).not.toContain(missingAsset);
      expect(text).not.toContain('secret-ish');
      expect(text).not.toContain(busy.adminEmail);
      expect(text).not.toContain(ip);
    });

    it('adds the counts of several processes to the same hour without losing any (rows locked in order)', async () => {
      const hour = Math.floor(Date.now() / HOUR) * HOUR - 5 * HOUR;
      const other = new UsageStore(env.operatorUrl!, 'usage-e2e-second');
      try {
        const delta = (n: number, route: string) => {
          const c = emptyCounters();
          for (let i = 0; i < n; i++) addRequest(c, route, i % 10 === 0 ? 500 : 200, 20);
          return c;
        };
        const flushes: Array<Promise<number>> = [];
        for (let i = 0; i < 10; i++) {
          const s = i % 2 ? store : other;
          flushes.push(
            s.flush([
              { tenantId: quiet.tenantId, hour, counters: delta(10, 'GET /v1/people') },
              { tenantId: busy.tenantId, hour, counters: delta(10, `GET /v1/r${i}`) },
            ]),
          );
        }
        await Promise.all(flushes);
      } finally {
        await other.close();
      }
      const { rows } = await ownerSql(
        `select tenant_id::text as t, requests, errors_5xx, routes from identity.tenant_usage_hourly
          where hour = $1 and tenant_id = any($2::uuid[]) order by tenant_id`,
        [new Date(hour), [busy.tenantId, quiet.tenantId]],
      );
      const byTenant = Object.fromEntries(rows.map((r) => [r.t, r]));
      expect(Number(byTenant[quiet.tenantId].requests)).toBe(100);
      expect(Number(byTenant[quiet.tenantId].errors_5xx)).toBe(10);
      expect(Number(byTenant[busy.tenantId].requests)).toBe(100);
      expect(Object.keys(byTenant[busy.tenantId].routes)).toHaveLength(10);
    });

    it('summarises the last 24 hours for the organisation list: usage, sort and filter', async () => {
      // the quiet organisation gets a server error this hour (counted like a real 5xx)
      usageRecorder.recordHttp(quiet.tenantId, 'POST', '/v1/assets', 503, 12);
      for (let i = 0; i < 300; i++)
        usageRecorder.recordHttp(busy.tenantId, 'GET', '/v1/assets', 200, 3);
      await usage.flush();
      await store.refreshSummary();

      const byRequests = await get(`/v1/operator/organisations?q=${token}&sort=-requests_24h`);
      expect(byRequests.status, byRequests.raw).toBe(200);
      expect(byRequests.body.data.map((o: { id: string }) => o.id)).toEqual([
        busy.tenantId,
        quiet.tenantId,
      ]);
      const [first, second] = byRequests.body.data;
      expect(first.usage.requests_24h).toBeGreaterThan(300);
      expect(first.usage.p95_ms_24h).not.toBeNull();
      expect(second.usage.errors_5xx_24h).toBeGreaterThanOrEqual(11);
      expect(second.usage.summarised_at).not.toBeNull();

      const byErrors = await get(`/v1/operator/organisations?q=${token}&sort=-errors_24h&limit=1`);
      expect(byErrors.body.data[0].id).toBe(quiet.tenantId);
      // the cursor carries the usage sort
      const next = await get(
        `/v1/operator/organisations?q=${token}&sort=-errors_24h&limit=1&cursor=${byErrors.body.page.next_cursor}`,
      );
      expect(next.status, next.raw).toBe(200);
      expect(next.body.data[0].id).toBe(busy.tenantId);

      const idle = await get(`/v1/operator/organisations?q=${token}&usage=idle`);
      expect(idle.body.data).toEqual([]);
      const active = await get(`/v1/operator/organisations?q=${token}&usage=active,throttled`);
      expect(active.body.data).toHaveLength(2);
      const bad = await get(`/v1/operator/organisations?usage=noisy`);
      expect(bad.status).toBe(400);
      expect(JSON.stringify(bad.body)).toContain('query:usage');
    });

    it("shows one organisation's usage, jobs and size, and writes the read to the operator audit log", async () => {
      usageRecorder.recordJob(busy.tenantId, 'import.analyze', 'completed', 120);
      usageRecorder.recordJob(busy.tenantId, 'export.run', 'failed', 40);
      usageRecorder.recordJob(busy.tenantId, 'tenant.heartbeat', 'completed', 1);
      await usage.flush();

      const res = await get(`/v1/operator/organisations/${busy.tenantId}/usage?range=24h`);
      expect(res.status, res.raw).toBe(200);
      const u = res.body;
      expect(u.organisation.id).toBe(busy.tenantId);
      expect(u.interval).toBe('hour');
      expect(u.series).toHaveLength(24);
      expect(u.totals.requests).toBeGreaterThan(300);
      expect(u.totals.p95_ms).not.toBeNull();
      // the 10 routes with the most time, the busiest first (route patterns, never a URL)
      expect(u.routes).toHaveLength(10);
      expect(u.routes.map((r: { route: string }) => r.route)).toContain('/v1/assets');
      expect(u.jobs.map((j: { queue: string }) => j.queue)).toEqual([
        'export.run',
        'import.analyze',
      ]);
      expect(u.imports).toEqual({ runs: 1, failed: 0 });
      expect(u.exports).toEqual({ runs: 1, failed: 1 });
      expect(u.size.storage_bytes).toBe(0);
      expect(u.size.users).toBeGreaterThanOrEqual(1);
      expect(u.as_of).not.toBeNull();

      const week = await get(`/v1/operator/organisations/${busy.tenantId}/usage`);
      expect(week.body.range).toBe('7d');
      expect(week.body.series).toHaveLength(168);

      const audit = await ownerSql(
        `select detail from identity.operator_audit
          where action = 'operator.organisation.usage_viewed' and tenant_id = $1 and operator_id = $2`,
        [busy.tenantId, op.id],
      );
      expect(audit.rows.map((r) => r.detail.range).sort()).toEqual(['24h', '7d']);

      expect((await get(`/v1/operator/organisations/${randomUUID()}/usage`)).status).toBe(404);
      const badRange = await get(`/v1/operator/organisations/${busy.tenantId}/usage?range=1y`);
      expect(badRange.status).toBe(400);
      expect(JSON.stringify(badRange.body)).toContain('query:range');
      expect((await get(`/v1/operator/organisations/${busy.tenantId}/usage`, false)).status).toBe(
        401,
      );
      const asTenant = await busy.admin.get(`/v1/operator/organisations/${busy.tenantId}/usage`);
      expect(asTenant.status).toBe(401);
    });

    it('rolls hours up into days, reads old days from them, and keeps 30 days of hours and 13 months of days', async () => {
      const today = Math.floor(Date.now() / 86_400_000) * 86_400_000;
      const fortyDaysAgo = today - 40 * 86_400_000;
      const day = new Date(fortyDaysAgo).toISOString().slice(0, 10);
      // two hours of a day 40 days ago (written directly: the hourly retention would delete them on its next run)
      for (const [h, n] of [
        [3, 40],
        [15, 60],
      ] as const) {
        await ownerSql(
          `insert into identity.tenant_usage_hourly (tenant_id, hour, requests, errors_5xx, duration_ms, latency_buckets, routes)
           values ($1, $2, $3, 1, $4, '{0,0,0,0,${n},0,0,0,0,0,0,0}', $5)`,
          [
            quiet.tenantId,
            new Date(fortyDaysAgo + h * HOUR),
            n,
            n * 80,
            JSON.stringify({ 'GET /v1/people': { n, e4: 0, e5: 1, ms: n * 80 } }),
          ],
        );
      }
      expect(await store.rollupDay(day)).toBeGreaterThanOrEqual(1);
      expect(await store.rollupDay(day)).toBeGreaterThanOrEqual(1); // idempotent
      const { rows: daily } = await ownerSql(
        `select requests, errors_5xx, duration_ms, routes from identity.tenant_usage_daily where tenant_id = $1 and day = $2`,
        [quiet.tenantId, day],
      );
      expect(daily).toHaveLength(1);
      expect(Number(daily[0].requests)).toBe(100);
      expect(Number(daily[0].errors_5xx)).toBe(2);
      expect(daily[0].routes['GET /v1/people'].n).toBe(100);

      const quarter = await get(`/v1/operator/organisations/${quiet.tenantId}/usage?range=90d`);
      expect(quarter.status, quarter.raw).toBe(200);
      expect(quarter.body.interval).toBe('day');
      expect(quarter.body.series).toHaveLength(90);
      const point = quarter.body.series.find((p: { start: string }) => p.start.startsWith(day));
      expect(point.requests).toBe(100);

      // retention: the old hours go, a daily row older than 13 months goes, a 29-day-old hour stays
      await ownerSql(
        `insert into identity.tenant_usage_daily (tenant_id, day, requests) values ($1, (now() - interval '14 months')::date, 5)`,
        [quiet.tenantId],
      );
      await ownerSql(
        `insert into identity.tenant_usage_hourly (tenant_id, hour, requests) values ($1, date_trunc('hour', now() - interval '29 days'), 7)`,
        [quiet.tenantId],
      );
      const deleted = await store.applyRetention();
      expect(deleted.hourly).toBeGreaterThanOrEqual(2);
      expect(deleted.daily).toBeGreaterThanOrEqual(1);
      const { rows: left } = await ownerSql(
        `select (select count(*)::int from identity.tenant_usage_hourly where tenant_id = $1 and hour < now() - interval '30 days') as old_hours,
                (select count(*)::int from identity.tenant_usage_hourly where tenant_id = $1 and requests = 7) as kept_hours,
                (select count(*)::int from identity.tenant_usage_daily where tenant_id = $1 and day < (now() - interval '13 months')::date) as old_days,
                (select count(*)::int from identity.tenant_usage_daily where tenant_id = $1 and day = $2) as kept_days`,
        [quiet.tenantId, day],
      );
      expect(left[0]).toEqual({ old_hours: 0, kept_hours: 1, old_days: 0, kept_days: 1 });
    });
  },
);
