import 'reflect-metadata';
import pino from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TIME_ZONES, dayInZone } from '@assettracker/schemas';
import { dbEnabled, ownerSql } from '../auth/support.js';
import { mode } from '../support/db.js';
import { bootstrapTenant } from '../../src/bootstrap/bootstrap-tenant.js';
import { IdentityDb } from '../../src/identity/index.js';
import { dailyAtLocalHour, type TenantJobContext } from '../../src/jobs/index.js';
import { LOAN_ALERTS_JOB, LoanAlerts } from '../../src/loaners/index.js';
import { TenancyService, tenantToday } from '../../src/tenancy/index.js';
import {
  type App,
  type Json,
  type TenantFixture,
  auditRows,
  basics,
  contractViolations,
  createTenant,
  keyed,
  newAsset,
  newTenancy,
  outboxRows,
  ownerTenantSql,
  startRegistryApp,
  testPorts,
  unique,
} from '../lifecycle/support.js';

/**
 * ED-84: the organisation's time zone (settings, audit, `/v1/auth/me`, a new organisation's default), the
 * organisation's day in overdue / due today and in report buckets, the daily jobs at 08:00 local once per local day,
 * and a person's own zone in the mails to them. Direct and through PgBouncer like every e2e suite.
 */
describe.skipIf(!dbEnabled)(`time zones (${mode})`, () => {
  const tenancy = newTenancy();
  let app: App;
  let runtime: TenancyService;
  let t: TenantFixture;
  const a = () => t.admin;

  const zoneOf = async (tenantId: string) =>
    (await ownerTenantSql(tenantId, `select time_zone from app.tenant`)).rows[0]!
      .time_zone as string;
  const setZone = (tenantId: string, zone: string) =>
    ownerTenantSql(tenantId, `update app.tenant set time_zone = $1`, [zone]);
  const ctx = (tenantId: string, tx: TenantJobContext['tx']): TenantJobContext => ({
    tenantId,
    tx,
    jobId: 'test',
    queue: LOAN_ALERTS_JOB,
    retryCount: 0,
    logger: pino({ level: 'silent' }),
  });

  beforeAll(async () => {
    ({ app } = await startRegistryApp());
    runtime = app.get(TenancyService, { strict: false });
    t = await createTenant(app, tenancy, 'tz');
  });
  afterAll(async () => {
    await app.close();
    await tenancy.onModuleDestroy();
    expect(contractViolations()).toEqual([]);
  });

  it('Postgres knows every zone of the shared list (at time zone never fails on a stored zone)', async () => {
    const res = await ownerSql(
      `select z from unnest($1::text[]) z where not exists (select 1 from pg_timezone_names n where n.name = z)`,
      [[...TIME_ZONES]],
    );
    expect(res.rows).toEqual([]);
    expect(TIME_ZONES.length).toBeGreaterThan(400);
  });

  describe('the organisation setting', () => {
    it('GET and PUT carry time_zone: an old name is stored under the current one, audited; left out = unchanged', async () => {
      const got = await a().get('/v1/settings/organisation');
      expect(got.status, got.raw).toBe(200);
      expect(got.body.time_zone).toBe('UTC');
      const put = await a().put(
        '/v1/settings/organisation',
        { name: got.body.name, base_currency: got.body.base_currency, time_zone: 'asia/calcutta' },
        { headers: { 'if-match': String(got.headers.etag) } },
      );
      expect(put.status, put.raw).toBe(200);
      expect(put.body.time_zone).toBe('Asia/Kolkata');
      expect(await zoneOf(t.tenantId)).toBe('Asia/Kolkata');
      const audit = (await auditRows(t.tenantId, `action = 'tenant.updated'`)).at(-1)!;
      expect(audit.diff?.before).toMatchObject({ time_zone: 'UTC' });
      expect(audit.diff?.after).toMatchObject({ time_zone: 'Asia/Kolkata' });

      // a client from before 0.6.9 (no time_zone) keeps the zone
      const again = await a().put(
        '/v1/settings/organisation',
        { name: `${got.body.name} B`, base_currency: got.body.base_currency },
        { headers: { 'if-match': String(put.headers.etag) } },
      );
      expect(again.status, again.raw).toBe(200);
      expect(again.body.time_zone).toBe('Asia/Kolkata');
    });

    it('an unknown zone is 422 at /time_zone and changes nothing', async () => {
      const got = await a().get('/v1/settings/organisation');
      const bad = await a().put(
        '/v1/settings/organisation',
        {
          name: got.body.name,
          base_currency: got.body.base_currency,
          time_zone: 'Mars/Olympus_Mons',
        },
        { headers: { 'if-match': String(got.headers.etag) } },
      );
      expect(bad.status, bad.raw).toBe(422);
      expect(bad.body.errors[0].pointer).toBe('/time_zone');
      expect(await zoneOf(t.tenantId)).toBe(got.body.time_zone);
    });
  });

  describe("/v1/auth/me and a person's own zone", () => {
    it('returns the organisation zone and the effective zone; PATCH sets, audits and clears the own zone', async () => {
      await setZone(t.tenantId, 'Asia/Kolkata');
      const me = await a().get('/v1/auth/me');
      expect(me.body.tenant.time_zone).toBe('Asia/Kolkata');
      expect(me.body.user.timezone).toBeNull();
      expect(me.body.effective_time_zone).toBe('Asia/Kolkata');

      const set = await a().patch('/v1/auth/me', { timezone: 'Europe/London' });
      expect(set.status, set.raw).toBe(200);
      expect(set.body.user.timezone).toBe('Europe/London');
      expect(set.body.effective_time_zone).toBe('Europe/London');
      expect(set.body.tenant.time_zone).toBe('Asia/Kolkata');
      const audit = (await auditRows(t.tenantId, `action = 'user.updated'`)).at(-1)!;
      expect(audit.diff?.after).toMatchObject({ timezone: 'Europe/London' });

      const bad = await a().patch('/v1/auth/me', { timezone: 'Nowhere/Else' });
      expect(bad.status).toBe(422);
      expect(bad.body.errors[0].pointer).toBe('/timezone');

      const cleared = await a().patch('/v1/auth/me', { timezone: null });
      expect(cleared.status).toBe(200);
      expect(cleared.body.effective_time_zone).toBe('Asia/Kolkata');
    });

    it("an invitation mail writes its expiry in the invitee's own zone, with the zone named", async () => {
      const email = `${unique('tz')}@tz.example`.toLowerCase();
      const before = testPorts.mail.sent.length;
      const roles = await a().get('/v1/roles');
      const viewer = (roles.body.data as Json[]).find((r) => r.key === 'viewer')!;
      const res = await a().post('/v1/users', {
        email,
        display_name: 'Zoned person',
        timezone: 'America/New_York',
        role_assignments: [{ role_id: viewer.id }],
      });
      expect(res.status, res.raw).toBe(201);
      const mail = testPorts.mail.sent
        .slice(before)
        .find((m) => m.to === email && m.template === 'auth.invitation')!;
      expect(String(mail.data.expiresAt)).toMatch(/\(America\/New_York\)$/);
      expect(String(mail.data.expiresAt)).not.toContain('T');

      // a person without one gets the organisation's zone
      const other = `${unique('tz')}@tz.example`.toLowerCase();
      await a().post('/v1/users', {
        email: other,
        display_name: 'Unzoned person',
        role_assignments: [{ role_id: viewer.id }],
      });
      const mail2 = testPorts.mail.sent.find((m) => m.to === other)!;
      expect(String(mail2.data.expiresAt)).toMatch(/\(Asia\/Kolkata\)$/);
    });
  });

  it("a new organisation takes the creating browser's zone when it is one of the list, else Asia/Kolkata", async () => {
    const boot = (timeZone: string | null, label: string) =>
      bootstrapTenant(
        { tenancy, identity: app.get(IdentityDb) },
        {
          name: `TZ ${label}`,
          adminEmail: `${unique('o')}@tz.example`.toLowerCase(),
          slug: `tz-${label}-${unique('s')
            .toLowerCase()
            .replace(/[^a-z0-9]/g, '')}`.slice(0, 40),
          timeZone,
        },
      );
    expect(await zoneOf((await boot('America/New_York', 'ny')).tenantId)).toBe('America/New_York');
    expect(await zoneOf((await boot('Asia/Calcutta', 'old')).tenantId)).toBe('Asia/Kolkata');
    expect(await zoneOf((await boot('Not/AZone', 'bad')).tenantId)).toBe('Asia/Kolkata');
    expect(await zoneOf((await boot(null, 'none')).tenantId)).toBe('Asia/Kolkata');
  });

  describe("the organisation's day", () => {
    let o: TenantFixture;
    let pool: Json;
    let categoryId: string;
    beforeAll(async () => {
      o = await createTenant(app, tenancy, 'tzday', { timeZone: 'Asia/Kolkata' });
      categoryId = (await basics(o)).categoryId;
      pool = (await o.admin.post('/v1/loaner-pools', { name: unique('Cart') })).body;
    });
    const loan = async (due: string) => {
      const asset = await newAsset(o.admin, categoryId, { serial: unique('SN') });
      await o.admin.post(`/v1/loaner-pools/${pool.id}/members`, { asset_id: asset.id });
      const person = (await o.admin.post('/v1/people', { display_name: unique('Kid') })).body;
      const res = await o.admin.post(
        `/v1/loaner-pools/${pool.id}/checkout`,
        { person_id: person.id, asset_id: asset.id },
        keyed(),
      );
      expect(res.status, res.raw).toBe(201);
      const id = res.body.assignment.id as string;
      await ownerTenantSql(
        o.tenantId,
        `update app.assignment set expected_return = $1::date where id = $2`,
        [due, id],
      );
      return id;
    };
    const stateOf = async (id: string) =>
      (await o.admin.get(`/v1/loans/${id}`)).body.state as string;

    it('overdue and due today follow the organisation zone, not UTC', async () => {
      // the latest and the earliest date on Earth right now: they always differ
      const latest = dayInZone('Pacific/Kiritimati');
      const earliest = dayInZone('Pacific/Pago_Pago');
      const due = await loan(earliest);
      await setZone(o.tenantId, 'Pacific/Pago_Pago');
      expect(await stateOf(due)).toBe('due_today');
      await setZone(o.tenantId, 'Pacific/Kiritimati');
      expect(await stateOf(due)).toBe('overdue');
      const asset = await o.admin.get(`/v1/loans?state=overdue`);
      expect((asset.body.data as Json[]).some((l) => l.id === due)).toBe(true);

      const ahead = await loan(latest);
      expect(await stateOf(ahead)).toBe('due_today');
      await setZone(o.tenantId, 'Pacific/Pago_Pago');
      expect(await stateOf(ahead)).toBe('on_loan');
      await setZone(o.tenantId, 'Asia/Kolkata');
    });

    it('at the India day boundary: due 2026-12-11 is due today at 18:00Z (23:30 IST) and overdue at 20:00Z (01:30 IST)', async () => {
      const id = await loan('2026-12-11');
      const run = (at: string) =>
        runtime.withTenantTx({ tenantId: o.tenantId }, async (tx) => {
          const today = await tenantToday(tx, new Date(at));
          return app
            .get(LoanAlerts, { strict: false })
            .run({ tenantId: o.tenantId }, ctx(o.tenantId, tx), today);
        });
      const evening = await run('2026-12-11T18:00:00Z');
      expect(evening.today).toBe('2026-12-11');
      const after = await run('2026-12-11T20:00:00Z');
      expect(after.today).toBe('2026-12-12');
      const events = await outboxRows(o.tenantId, `event_type = 'loan.overdue'`);
      const mine = events.filter((e) => e.aggregate_id === id);
      // not overdue on the 11th (its own day), overdue by one day on the 12th
      expect(mine).toHaveLength(1);
      expect(mine[0]!.payload).toMatchObject({ daysOverdue: 1, alertDate: '2026-12-12' });
    });

    it("the Reports overview buckets by the organisation's days and says its zone", async () => {
      const asset = await newAsset(o.admin, categoryId, { name: unique('Old') });
      // 2026-12-10 19:00 UTC is 2026-12-11 00:30 in India
      await ownerTenantSql(
        o.tenantId,
        `update app.asset set created_at = '2026-12-10T19:00:00Z' where id = $1`,
        [asset.id],
      );
      const series = async () => {
        const res = await o.admin.get(
          '/v1/reports/overview?from=2026-12-10&to=2026-12-11&interval=day',
        );
        expect(res.status, res.raw).toBe(200);
        const s = (res.body.charts as Json[])
          .flatMap((c) => c.series as Json[])
          .find((x) => x.key === 'new_assets')!;
        return { zone: res.body.time_zone as string, values: s.values as number[] };
      };
      expect(await series()).toEqual({ zone: 'Asia/Kolkata', values: [0, 1] });
      await setZone(o.tenantId, 'UTC');
      expect(await series()).toEqual({ zone: 'UTC', values: [1, 0] });
      await setZone(o.tenantId, 'Asia/Kolkata');
    });

    it("a daily job runs once per local day, from 08:00 in the organisation's zone", async () => {
      const job = `test.daily-${unique('j')
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '')}`.slice(0, 40);
      const days: string[] = [];
      let clock = new Date();
      const handler = dailyAtLocalHour(
        job,
        async (_p, _c, run) => {
          days.push(run.today);
        },
        () => clock,
      );
      const tick = async (at: string) => {
        clock = new Date(at);
        await runtime.withTenantTx({ tenantId: o.tenantId }, (tx) =>
          handler({ tenantId: o.tenantId }, ctx(o.tenantId, tx)),
        );
      };
      await tick('2026-12-11T02:29:00Z'); // 07:59 in India: too early
      expect(days).toEqual([]);
      await tick('2026-12-11T02:30:00Z'); // 08:00
      await tick('2026-12-11T03:30:00Z'); // 09:00: already ran today
      await tick('2026-12-11T18:00:00Z'); // 23:30: still the 11th
      expect(days).toEqual(['2026-12-11']);
      await tick('2026-12-11T20:00:00Z'); // 01:30 on the 12th: too early
      await tick('2026-12-12T02:35:00Z'); // 08:05 on the 12th
      expect(days).toEqual(['2026-12-11', '2026-12-12']);
      // another zone: 08:00 in New York is 13:00 UTC
      await setZone(o.tenantId, 'America/New_York');
      await tick('2026-12-13T12:59:00Z');
      expect(days).toHaveLength(2);
      await tick('2026-12-13T13:00:00Z');
      expect(days).toEqual(['2026-12-11', '2026-12-12', '2026-12-13']);
      await setZone(o.tenantId, 'Asia/Kolkata');
      const ledger = await ownerTenantSql(
        o.tenantId,
        `select local_date::text as d from app.daily_job_run where job = $1 order by local_date`,
        [job],
      );
      expect(ledger.rows.map((r) => r.d)).toEqual(['2026-12-11', '2026-12-12', '2026-12-13']);
    });

    it('a failed daily run leaves no ledger row: the next hour runs it again', async () => {
      const job = `test.fail-${unique('j')
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '')}`.slice(0, 40);
      let fail = true;
      const handler = dailyAtLocalHour(
        job,
        async () => {
          if (fail) throw new Error('boom');
        },
        () => new Date('2026-12-11T05:00:00Z'),
      );
      await expect(
        runtime.withTenantTx({ tenantId: o.tenantId }, (tx) =>
          handler({ tenantId: o.tenantId }, ctx(o.tenantId, tx)),
        ),
      ).rejects.toThrow('boom');
      fail = false;
      await runtime.withTenantTx({ tenantId: o.tenantId }, (tx) =>
        handler({ tenantId: o.tenantId }, ctx(o.tenantId, tx)),
      );
      const ledger = await ownerTenantSql(
        o.tenantId,
        `select count(*)::int as n from app.daily_job_run where job = $1`,
        [job],
      );
      expect(ledger.rows[0]!.n).toBe(1);
    });
  });
});
