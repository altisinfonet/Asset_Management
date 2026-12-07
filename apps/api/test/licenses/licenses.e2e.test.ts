import 'reflect-metadata';
import pino from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dbEnabled } from '../auth/support.js';
import { mode } from '../support/db.js';
import { ExpiryAlerts } from '../../src/licenses/index.js';
import { OutboxRelay, OutboxSubscribers } from '../../src/outbox/index.js';
import { TenancyService } from '../../src/tenancy/index.js';
import {
  type App,
  type TenantFixture,
  auditRows,
  contractViolations,
  createTenant,
  createUser,
  ifMatch,
  keyed,
  newPerson,
  newTenancy,
  outboxRows,
  ownerTenantSql,
  startRegistryApp,
  unique,
  newLocation,
} from '../stock/support.js';
import { createScopedUser } from '../scoping/support.js';

/** A JSON body as the test client returns it (untyped on purpose). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = Record<string, any>;

const day = (offset: number): string =>
  new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

/**
 * M5-LIC-01..03 software licences (ED-66): records with an envelope-encrypted key that never leaves through a read,
 * a list, the audit log or an event; the audited reveal (who may, who may not); seats for people and assets that
 * can never exceed the licence, also under concurrency; unassign / reassign with history; over-assignment after
 * lowering the seats; the list filters; the expiry and warranty alerts raised once per lead time.
 */
describe.skipIf(!dbEnabled)(`licences (${mode})`, () => {
  const tenancy = newTenancy();
  let app: App;
  let t: TenantFixture;
  let other: TenantFixture;
  let runtime: TenancyService;
  const a = () => t.admin;

  beforeAll(async () => {
    ({ app } = await startRegistryApp());
    t = await createTenant(app, tenancy, 'lic1');
    other = await createTenant(app, tenancy, 'lic2');
    runtime = app.get(TenancyService, { strict: false });
  });
  afterAll(async () => {
    await app.close();
    await tenancy.onModuleDestroy();
    expect(contractViolations()).toEqual([]);
  });

  async function newLicense(extra: Record<string, unknown> = {}): Promise<Json> {
    const res = await a().post('/v1/licenses', { name: unique('Office'), seats: 5, ...extra });
    if (res.status !== 201) throw new Error(`create licence: ${res.status} ${res.raw}`);
    return res.body as Json;
  }
  async function newAsset(extra: Record<string, unknown> = {}): Promise<Json> {
    const cat = (await a().post('/v1/categories', { name: unique('Laptops') })).body;
    const res = await a().post('/v1/assets', { category_id: cat.id, ...extra });
    if (res.status !== 201) throw new Error(`create asset: ${res.status} ${res.raw}`);
    return res.body as Json;
  }
  const assign = (id: string, body: Record<string, unknown>) =>
    a().post(`/v1/licenses/${id}/seats`, body, keyed());

  describe('records and the key', () => {
    it('creates a licence with an encrypted key that no read, list, audit row or event contains', async () => {
      const key = `KEY-${unique('k')}-QWERTY`;
      const vendor = (await a().post('/v1/vendors', { name: unique('Vendor') })).body;
      const publisher = (await a().post('/v1/manufacturers', { name: unique('Adobe') })).body;
      const category = (
        await a().post('/v1/categories', { name: unique('Design'), kind: 'license' })
      ).body;
      const res = await a().post('/v1/licenses', {
        name: unique('Creative Cloud'),
        seats: 25,
        key,
        vendor_id: vendor.id,
        manufacturer_id: publisher.id,
        category_id: category.id,
        order_number: 'PO-77',
        purchase_date: '2026-01-10',
        purchase_cost: { amount_minor: 990000, currency: 'INR' },
        expiration_date: day(400),
        licensed_to: 'Design team',
        notes: 'renews yearly',
      });
      expect(res.status, res.raw).toBe(201);
      expect(res.headers.location).toBe(`/v1/licenses/${res.body.id}`);
      expect(res.body).toMatchObject({
        seats: 25,
        seats_used: 0,
        seats_available: 25,
        over_assigned: false,
        has_key: true,
        expired: false,
      });
      expect(res.raw).not.toContain(key);
      expect(res.body).not.toHaveProperty('key');

      const got = await a().get(`/v1/licenses/${res.body.id}`);
      expect(got.raw).not.toContain(key);
      const list = await a().get('/v1/licenses?limit=200');
      expect(list.raw).not.toContain(key);
      expect(list.body.data.map((l: Json) => l.id)).toContain(res.body.id);

      // the database holds a ciphertext, never the key
      const stored = await ownerTenantSql(
        t.tenantId,
        `select encode(key_secret, 'escape') as e, encode(key_secret, 'hex') as h from app.license where id = $1`,
        [res.body.id],
      );
      const row = stored.rows[0] as { e: string; h: string };
      expect(row.e).not.toContain(key);
      expect(row.h).not.toContain(Buffer.from(key).toString('hex'));

      const audit = await auditRows(t.tenantId, `entity_id = '${res.body.id}'`);
      expect(audit.map((r) => r.action)).toEqual(['license.created']);
      expect(JSON.stringify(audit)).not.toContain(key);
      expect(JSON.stringify(audit)).toContain('"has_key"');
      const events = await outboxRows(t.tenantId, `aggregate_id = '${res.body.id}'`);
      expect(events.map((e) => e.event_type)).toEqual(['license.created']);
      expect(JSON.stringify(events)).not.toContain(key);

      // the category must be a licence category
      const wrong = (await a().post('/v1/categories', { name: unique('Laptops') })).body;
      const bad = await a().post('/v1/licenses', { name: 'x', seats: 1, category_id: wrong.id });
      expect(bad.status).toBe(422);
      expect(bad.body.errors[0]).toMatchObject({ pointer: '/category_id', code: 'wrong-kind' });

      // the category, the publisher and the vendor of a live licence cannot be archived
      for (const [path, id] of [
        ['categories', category.id],
        ['manufacturers', publisher.id],
        ['vendors', vendor.id],
      ] as const) {
        const etag = String((await a().get(`/v1/${path}/${id}`)).headers.etag);
        const busy = await a().del(`/v1/${path}/${id}`, undefined, ifMatch(etag));
        expect(busy.status, `${path} ${busy.raw}`).toBe(409);
        expect(busy.body.usage.licenses).toBe(1);
      }
    });

    it('reveals the key to the Administrator and the Asset manager only, audited, never cached', async () => {
      const key = `REVEAL-${unique('k')}`;
      const lic = await newLicense({ key });
      const res = await a().post(`/v1/licenses/${lic.id}/reveal-key`, {});
      expect(res.status, res.raw).toBe(200);
      expect(res.body).toEqual({ key });
      expect(String(res.headers['cache-control'])).toContain('no-store');

      const manager = await createUser(app, t, 'asset_manager');
      expect((await manager.client.post(`/v1/licenses/${lic.id}/reveal-key`, {})).body).toEqual({
        key,
      });
      for (const role of ['viewer', 'technician', 'auditor']) {
        const user = await createUser(app, t, role);
        // they read the licence (has_key), never the key
        const read = await user.client.get(`/v1/licenses/${lic.id}`);
        expect(read.status, role).toBe(200);
        expect(read.body.has_key).toBe(true);
        const denied = await user.client.post(`/v1/licenses/${lic.id}/reveal-key`, {});
        expect(denied.status, role).toBe(403);
        expect(denied.raw).not.toContain(key);
        expect((await user.client.post('/v1/licenses', { name: 'x', seats: 1 })).status).toBe(403);
      }

      const audit = await auditRows(
        t.tenantId,
        `entity_id = '${lic.id}' and action = 'license.key_revealed'`,
      );
      expect(audit).toHaveLength(2);
      expect(JSON.stringify(audit)).not.toContain(key);
      expect(JSON.stringify(audit)).toContain('sensitive_read');

      // without a key: null, still audited
      const none = await newLicense();
      expect((await a().post(`/v1/licenses/${none.id}/reveal-key`, {})).body).toEqual({
        key: null,
      });
      // another organisation's licence does not exist
      expect((await other.admin.post(`/v1/licenses/${lic.id}/reveal-key`, {})).status).toBe(404);
    });

    it('changes and removes the key: audited as key_changed, never the key', async () => {
      const lic = await newLicense({ key: 'OLD-KEY-1111' });
      const etag = String((await a().get(`/v1/licenses/${lic.id}`)).headers.etag);
      const upd = await a().patch(`/v1/licenses/${lic.id}`, { key: 'NEW-KEY-2222' }, ifMatch(etag));
      expect(upd.status, upd.raw).toBe(200);
      expect((await a().post(`/v1/licenses/${lic.id}/reveal-key`, {})).body.key).toBe(
        'NEW-KEY-2222',
      );
      const cleared = await a().patch(
        `/v1/licenses/${lic.id}`,
        { key: null },
        ifMatch(String(upd.headers.etag)),
      );
      expect(cleared.body.has_key).toBe(false);
      const audit = await auditRows(t.tenantId, `entity_id = '${lic.id}'`);
      const text = JSON.stringify(audit);
      expect(text).not.toContain('OLD-KEY-1111');
      expect(text).not.toContain('NEW-KEY-2222');
      expect(text).toContain('key_changed');
      // a stale ETag is refused
      const stale = await a().patch(`/v1/licenses/${lic.id}`, { notes: 'x' }, ifMatch(etag));
      expect(stale.status).toBe(412);
    });
  });

  describe('seats', () => {
    it('assigns to a person and an asset, refuses a second seat of one holder and over-assignment', async () => {
      const lic = await newLicense({ seats: 2 });
      const person = await newPerson(a());
      const asset = await newAsset();
      const p = await assign(lic.id, { person_id: person.id, note: 'design' });
      expect(p.status, p.raw).toBe(201);
      expect(p.body).toMatchObject({
        license_id: lic.id,
        person_id: person.id,
        asset_id: null,
        active: true,
        license_name: lic.name,
        note: 'design',
      });
      const twice = await assign(lic.id, { person_id: person.id });
      expect(twice.status).toBe(409);
      expect(twice.body.code).toBe('conflict');
      const d = await assign(lic.id, { asset_id: asset.id });
      expect(d.status, d.raw).toBe(201);
      expect(d.body.holder_name).toContain(asset.asset_tag);

      const third = await assign(lic.id, { person_id: (await newPerson(a())).id });
      expect(third.status).toBe(409);
      expect(third.body.code).toBe('no-free-seat');
      expect(third.body).toMatchObject({ seats: 2, seats_used: 2 });

      expect((await a().get(`/v1/licenses/${lic.id}`)).body).toMatchObject({
        seats_used: 2,
        seats_available: 0,
      });
      // the holder's own lists
      const mine = await a().get(`/v1/people/${person.id}/license-seats`);
      expect(mine.body.data.map((s: Json) => s.license_id)).toEqual([lic.id]);
      const dev = await a().get(`/v1/assets/${asset.id}/license-seats`);
      expect(dev.body.data.map((s: Json) => s.id)).toEqual([d.body.id]);

      // audit and events of the seat changes (ids only)
      const events = await outboxRows(
        t.tenantId,
        `aggregate_id = '${lic.id}' and event_type = 'license.seat_assigned'`,
      );
      expect(events).toHaveLength(2);
      expect(events[0]!.payload).toMatchObject({ seatId: p.body.id, personId: person.id });

      // a holder that does not exist, an inactive person, both holders: 422
      const gone = await newPerson(a());
      await ownerTenantSql(t.tenantId, "update app.person set status = 'inactive' where id = $1", [
        gone.id,
      ]);
      const lic2 = await newLicense({ seats: 3 });
      expect((await assign(lic2.id, { person_id: gone.id })).status).toBe(422);
      expect((await assign(lic2.id, { person_id: person.id, asset_id: asset.id })).status).toBe(
        422,
      );
      const foreignPerson = await newPerson(other.admin);
      expect((await assign(lic2.id, { person_id: foreignPerson.id })).status).toBe(422);
    });

    it('unassigns and reassigns with history; the archived licence refuses seats', async () => {
      const lic = await newLicense({ seats: 1 });
      const ann = await newPerson(a());
      const bob = await newPerson(a());
      const seat = (await assign(lic.id, { person_id: ann.id })).body;
      // full: a reassign frees and gives in one step
      const moved = await a().post(
        `/v1/licenses/${lic.id}/seats/${seat.id}/reassign`,
        { person_id: bob.id, note: 'Ann left' },
        keyed(),
      );
      expect(moved.status, moved.raw).toBe(201);
      expect(moved.body).toMatchObject({ person_id: bob.id, active: true });
      const history = await a().get(`/v1/licenses/${lic.id}/seats?state=all`);
      expect(history.body.data.map((s: Json) => [s.person_id, s.active])).toEqual([
        [bob.id, true],
        [ann.id, false],
      ]);
      expect((await a().get(`/v1/licenses/${lic.id}/seats?state=released`)).body.data).toHaveLength(
        1,
      );
      // freeing a freed seat: 409
      const again = await a().post(`/v1/licenses/${lic.id}/seats/${seat.id}/unassign`, {});
      expect(again.status).toBe(409);
      // archive while a seat is held: 409 with the usage, then after freeing it: 204
      const etag = String((await a().get(`/v1/licenses/${lic.id}`)).headers.etag);
      const busy = await a().del(`/v1/licenses/${lic.id}`, undefined, ifMatch(etag));
      expect(busy.status).toBe(409);
      expect(busy.body.usage).toEqual({ seats_in_use: 1 });
      const freed = await a().post(`/v1/licenses/${lic.id}/seats/${moved.body.id}/unassign`, {
        note: 'returned',
      });
      expect(freed.status, freed.raw).toBe(200);
      expect(freed.body).toMatchObject({ active: false, unassign_note: 'returned' });
      const etag2 = String((await a().get(`/v1/licenses/${lic.id}`)).headers.etag);
      expect((await a().del(`/v1/licenses/${lic.id}`, undefined, ifMatch(etag2))).status).toBe(204);
      const late = await assign(lic.id, { person_id: ann.id });
      expect(late.status).toBe(409);
      expect(late.body.code).toBe('conflict');
    });

    it('lowering the seats below the seats in use makes the licence over-assigned; the filters find it', async () => {
      const lic = await newLicense({ seats: 3, expiration_date: day(20) });
      for (let i = 0; i < 3; i++) await assign(lic.id, { person_id: (await newPerson(a())).id });
      const etag = String((await a().get(`/v1/licenses/${lic.id}`)).headers.etag);
      const low = await a().patch(`/v1/licenses/${lic.id}`, { seats: 2 }, ifMatch(etag));
      expect(low.status, low.raw).toBe(200);
      expect(low.body).toMatchObject({
        seats: 2,
        seats_used: 3,
        seats_available: 0,
        over_assigned: true,
      });
      const refused = await assign(lic.id, { person_id: (await newPerson(a())).id });
      expect(refused.body.code).toBe('no-free-seat');

      const ids = async (q: string) =>
        (await a().get(`/v1/licenses?limit=200&${q}`)).body.data.map((l: Json) => l.id);
      expect(await ids('over_assigned=true')).toContain(lic.id);
      expect(await ids('over_assigned=false')).not.toContain(lic.id);
      expect(await ids('has_free_seats=true')).not.toContain(lic.id);
      expect(await ids('expiring_within_days=30')).toContain(lic.id);
      expect(await ids('expiring_within_days=10')).not.toContain(lic.id);
      const expired = await newLicense({ expiration_date: day(-3) });
      expect(await ids('expired=true')).toContain(expired.id);
      expect(await ids('expired=true')).not.toContain(lic.id);
      expect((await a().get(`/v1/licenses/${expired.id}`)).body.expired).toBe(true);
      // sorted by expiry, perpetual ones last; the cursor pages through them
      const sorted = await a().get('/v1/licenses?sort=expiration_date&limit=2');
      expect(sorted.status, sorted.raw).toBe(200);
      expect(sorted.body.page.has_more).toBe(true);
      const next = await a().get(
        `/v1/licenses?sort=expiration_date&limit=2&cursor=${sorted.body.page.next_cursor}`,
      );
      expect(next.status, next.raw).toBe(200);
    });

    it('concurrent assignments never exceed the seats: 40 requests on 7 seats, exactly 7 succeed', async () => {
      const lic = await newLicense({ seats: 7 });
      const people = await Promise.all(Array.from({ length: 40 }, () => newPerson(a())));
      const results = await Promise.all(people.map((p) => assign(lic.id, { person_id: p.id })));
      const statuses = results.map((r) => r.status);
      expect(
        statuses.filter((s) => s === 201),
        JSON.stringify(statuses),
      ).toHaveLength(7);
      expect(statuses.filter((s) => s === 409)).toHaveLength(33);
      for (const r of results.filter((x) => x.status === 409))
        expect(r.body.code).toBe('no-free-seat');
      const rows = await ownerTenantSql(
        t.tenantId,
        'select count(*)::int as n from app.license_seat where license_id = $1 and unassigned_at is null',
        [lic.id],
      );
      expect(rows.rows[0]).toEqual({ n: 7 });
      expect((await a().get(`/v1/licenses/${lic.id}`)).body).toMatchObject({
        seats_used: 7,
        seats_available: 0,
        over_assigned: false,
      });
    });

    it('the database itself refuses a seat beyond the licence and a reopened seat', async () => {
      const lic = await newLicense({ seats: 1 });
      const p1 = await newPerson(a());
      const p2 = await newPerson(a());
      const seat = (await assign(lic.id, { person_id: p1.id })).body;
      await expect(
        ownerTenantSql(
          t.tenantId,
          `insert into app.license_seat (id, tenant_id, license_id, person_id)
           values (gen_random_uuid(), $1, $2, $3)`,
          [t.tenantId, lic.id, p2.id],
        ),
      ).rejects.toThrow(/no free licence seat/);
      await a().post(`/v1/licenses/${lic.id}/seats/${seat.id}/unassign`, {});
      await expect(
        ownerTenantSql(
          t.tenantId,
          'update app.license_seat set unassigned_at = null where id = $1',
          [seat.id],
        ),
      ).rejects.toThrow(/stays unassigned/);
    });
  });

  describe('a reader limited to a site (ED-26, ED-66)', () => {
    it('sees the licences and only the seats of people and devices in its scope; never manages or reveals', async () => {
      const siteIn = await newLocation(a(), { name: unique('Site in') });
      const siteOut = await newLocation(a(), { name: unique('Site out') });
      const pin = await newPerson(a(), { location_id: siteIn.id });
      const pout = await newPerson(a(), { location_id: siteOut.id });
      const devOut = await newAsset({ location_id: siteOut.id });
      const lic = await newLicense({ seats: 5, key: 'SCOPED-KEY-1' });
      for (const body of [{ person_id: pin.id }, { person_id: pout.id }, { asset_id: devOut.id }])
        expect((await assign(lic.id, body)).status).toBe(201);
      const tech = await createScopedUser(app, t, 'technician', [siteIn.id], 'lictech');
      const read = await tech.client.get(`/v1/licenses/${lic.id}`);
      expect(read.status, read.raw).toBe(200);
      expect(read.body.seats_used).toBe(3);
      const seats = await tech.client.get(`/v1/licenses/${lic.id}/seats?include_total=true`);
      expect(seats.body.data.map((x: Json) => x.person_id)).toEqual([pin.id]);
      expect(seats.body.page.total).toBe(1);
      expect(seats.raw).not.toContain(pout.id);
      expect(seats.raw).not.toContain(devOut.id);
      expect((await tech.client.get(`/v1/people/${pout.id}/license-seats`)).status).toBe(404);
      expect((await tech.client.get(`/v1/assets/${devOut.id}/license-seats`)).status).toBe(404);
      expect((await tech.client.get(`/v1/people/${pin.id}/license-seats`)).body.data).toHaveLength(
        1,
      );
      // a scoped Administrator still cannot manage licences or see a key (org-only)
      const locAdmin = await createScopedUser(app, t, 'tenant_admin', [siteIn.id], 'licadmin');
      expect((await locAdmin.client.post(`/v1/licenses/${lic.id}/reveal-key`, {})).status).toBe(
        403,
      );
      expect((await locAdmin.client.post('/v1/licenses', { name: 'x', seats: 1 })).status).toBe(
        403,
      );
      expect(
        (await locAdmin.client.post(`/v1/licenses/${lic.id}/seats`, { person_id: pin.id }, keyed()))
          .status,
      ).toBe(403);
    });
  });

  describe('expiry and warranty alerts (M5-LIC-03)', () => {
    async function run(today: string) {
      const job = app.get(ExpiryAlerts, { strict: false });
      return runtime.withTenantTx({ tenantId: t.tenantId }, (tx) =>
        job.run({ tenantId: t.tenantId }, { tx, logger: pino({ level: 'silent' }) }, today),
      );
    }
    async function relay() {
      const r = new OutboxRelay({
        tenancy: runtime,
        tenants: async () => [{ tenantId: t.tenantId }],
        subscribers: app.get(OutboxSubscribers, { strict: false }),
        logger: pino({ level: 'silent' }),
      });
      // the relay delivers a batch per pass: drain every pending event of the tenant
      for (let i = 0; i < 100; i++) {
        const pass = await r.runOnce();
        expect(pass.failed).toBe(0);
        if (pass.delivered === 0) return;
      }
    }

    it('raises each lead time once per licence and date, re-arms on renewal, and notifies the managers', async () => {
      // start from known settings
      const s0 = await a().get('/v1/settings/expiry-alerts');
      expect(s0.body).toEqual({ license_days: [60, 30, 7], warranty_days: [30] });
      const put = await a().put(
        '/v1/settings/expiry-alerts',
        { license_days: [7, 60, 30], warranty_days: [30] },
        ifMatch(String(s0.headers.etag)),
      );
      expect(put.status, put.raw).toBe(200);
      expect(put.body.license_days).toEqual([60, 30, 7]);
      expect(
        (await a().put('/v1/settings/expiry-alerts', { license_days: [5, 5] }, ifMatch('*')))
          .status,
      ).toBe(422);

      const today = '2031-01-01';
      const lic = await newLicense({ expiration_date: '2031-01-26', key: 'ALERT-KEY-9' }); // 25 days: the 30-day alert
      const far = await newLicense({ expiration_date: '2031-06-01' }); // outside every lead time
      const asset = await newAsset({ warranty_end: '2031-01-21' }); // 20 days: the 30-day warranty alert

      const first = await run(today);
      expect(first.licenses).toBeGreaterThanOrEqual(1);
      expect(first.warranties).toBeGreaterThanOrEqual(1);
      const events = await outboxRows(
        t.tenantId,
        `event_type in ('license.expiring', 'asset.warranty_expiring') and aggregate_id in ('${lic.id}', '${far.id}', '${asset.id}')`,
      );
      expect(events.map((e) => [e.event_type, e.aggregate_id, e.payload.leadDays])).toEqual([
        ['license.expiring', lic.id, 30],
        ['asset.warranty_expiring', asset.id, 30],
      ]);
      expect(JSON.stringify(events)).not.toContain('ALERT-KEY-9');
      // again the same day, and the next day: nothing new
      expect(await run(today)).toMatchObject({ licenses: 0, warranties: 0 });
      expect((await run('2031-01-02')).licenses).toBe(0);
      // 7 days before: the 7-day alert
      expect((await run('2031-01-19')).licenses).toBe(1);
      // renewed: a new date re-arms the alerts
      const etag = String((await a().get(`/v1/licenses/${lic.id}`)).headers.etag);
      await a().patch(`/v1/licenses/${lic.id}`, { expiration_date: '2031-02-15' }, ifMatch(etag));
      expect((await run('2031-01-20')).licenses).toBe(1);

      // the relay turns them into notifications for the licence managers (the administrator)
      await relay();
      const notes = await ownerTenantSql(
        t.tenantId,
        `select type, entity_type, entity_id, title from app.notification
          where type in ('license.expiring', 'asset.warranty_expiring') order by created_at`,
      );
      const rows = notes.rows as Array<{ type: string; entity_id: string; title: string }>;
      expect(rows.some((r) => r.type === 'license.expiring' && r.entity_id === lic.id)).toBe(true);
      expect(
        rows.some((r) => r.type === 'asset.warranty_expiring' && r.entity_id === asset.id),
      ).toBe(true);
      expect(JSON.stringify(rows)).not.toContain('ALERT-KEY-9');

      // turned off: nothing
      const etag3 = String((await a().get('/v1/settings/expiry-alerts')).headers.etag);
      await a().put(
        '/v1/settings/expiry-alerts',
        { license_days: [], warranty_days: [] },
        ifMatch(etag3),
      );
      await newLicense({ expiration_date: '2031-01-05' });
      expect(await run(today)).toMatchObject({ licenses: 0, warranties: 0 });
    });
  });
});
