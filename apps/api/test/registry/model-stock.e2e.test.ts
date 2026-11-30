import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import pino from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dbEnabled } from '../auth/support.js';
import { mode } from '../support/db.js';
import { OutboxRelay, OutboxSubscribers } from '../../src/outbox/index.js';
import { TenancyService } from '../../src/tenancy/index.js';
import {
  type App,
  type Basics,
  type Client,
  type TenantFixture,
  auditRows,
  basics,
  contractViolations,
  createTenant,
  createUser,
  historyOf,
  keyed,
  newAsset,
  newLocation,
  newTenancy,
  ownerTenantSql,
  startRegistryApp,
  unique,
} from '../lifecycle/support.js';
import { createScopedUser } from '../scoping/support.js';

/**
 * M2-REG-04 (ED-42): model stock (units by state, location-scoped), the minimum per model with its
 * low-stock notification (crossing, re-arm, de-duplication, recipients), and receiving units.
 */
describe.skipIf(!dbEnabled)(`model stock and receiving (${mode})`, () => {
  const tenancy = newTenancy();
  let app: App;
  let t: TenantFixture;
  let b: Basics;
  let runtime: TenancyService;
  const a = () => t.admin;

  beforeAll(async () => {
    ({ app } = await startRegistryApp());
    t = await createTenant(app, tenancy, 'mstock');
    b = await basics(t);
    runtime = app.get(TenancyService, { strict: false });
  });
  afterAll(async () => {
    await app.close();
    await tenancy.onModuleDestroy();
    expect(contractViolations()).toEqual([]);
  });

  async function relay() {
    const r = new OutboxRelay({
      tenancy: runtime,
      tenants: async () => [{ tenantId: t.tenantId }],
      subscribers: app.get(OutboxSubscribers, { strict: false }),
      logger: pino({ level: 'silent' }),
    });
    // a stock change becomes asset_model.low_stock, which becomes the notification: two hops
    await r.runOnce();
    return r.runOnce();
  }

  async function newModel(extra: Record<string, unknown> = {}) {
    const res = await a().post('/v1/models', {
      category_id: b.categoryId,
      name: unique('Model'),
      ...extra,
    });
    expect(res.status, res.raw).toBe(201);
    return res.body as { id: string; name: string; min_in_stock: number | null };
  }

  const unit = (modelId: string, status: string, extra: Record<string, unknown> = {}) =>
    newAsset(a(), b.categoryId, { model_id: modelId, status_id: b.status[status], ...extra });

  const receive = (client: Client, body: Record<string, unknown>, key = randomUUID()) =>
    client.post('/v1/asset-receipts', body, keyed(undefined, key));

  const serials = (n: number) => Array.from({ length: n }, () => unique('SN').toUpperCase());

  describe('counts', () => {
    it('counts the units of a model by state, the archived ones apart, and each number matches its asset list', async () => {
      const m = await newModel();
      await unit(m.id, 'Ready to deploy');
      await unit(m.id, 'Ready to deploy');
      const out = await unit(m.id, 'Ready to deploy');
      const person = await a().post('/v1/people', { display_name: unique('P') });
      expect(
        (await a().post(`/v1/assets/${out.id}/checkout`, { person_id: person.body.id }, keyed()))
          .status,
      ).toBe(201);
      await unit(m.id, 'In repair');
      await unit(m.id, 'Pending');
      await unit(m.id, 'Retired');
      await unit(m.id, 'Lost or stolen');
      const gone = await unit(m.id, 'Ready to deploy');
      expect(
        (await a().del(`/v1/assets/${gone.id}`, undefined, { headers: { 'if-match': gone.etag } }))
          .status,
      ).toBe(204);

      const one = await a().get(`/v1/models/${m.id}/stock`);
      expect(one.status, one.raw).toBe(200);
      expect(one.body).toMatchObject({
        model_id: m.id,
        name: m.name,
        category: { id: b.categoryId },
        min_in_stock: null,
        low_stock: false,
        counts: { total: 7, in_stock: 2, assigned: 1, not_deployable: 3, lost: 1, archived: 1 },
      });
      const c = one.body.counts;
      expect(c.in_stock + c.assigned + c.not_deployable + c.lost).toBe(c.total);

      const listed = async (query: string) =>
        (await a().get(`/v1/assets?model_id=${m.id}&limit=200${query}`)).body.data.length;
      expect(await listed('')).toBe(c.total);
      expect(await listed('&state_type=deployable')).toBe(c.in_stock);
      expect(await listed('&state_type=deployed')).toBe(c.assigned);
      expect(await listed('&state_type=undeployable,pending,archived')).toBe(c.not_deployable);
      expect(await listed('&state_type=lost')).toBe(c.lost);
      expect(await listed('&archived=only')).toBe(c.archived);

      const page = await a().get(`/v1/model-stock?q=${encodeURIComponent(m.name)}`);
      expect(page.status).toBe(200);
      expect(page.body.data).toHaveLength(1);
      expect(page.body.data[0]).toEqual(one.body);
    });

    it('lists every live model by name with zeros for a model without units, pages and filters', async () => {
      const prefix = unique('Page');
      const ids: string[] = [];
      for (let i = 0; i < 5; i++) ids.push((await newModel({ name: `${prefix} ${i}` })).id);
      const first = await a().get(`/v1/model-stock?q=${prefix}&limit=2&include_total=true`);
      expect(first.body.page).toMatchObject({ has_more: true, total: 5 });
      expect(first.body.data[0].counts).toEqual({
        total: 0,
        in_stock: 0,
        assigned: 0,
        not_deployable: 0,
        lost: 0,
        archived: 0,
      });
      const seen: string[] = first.body.data.map((r: { model_id: string }) => r.model_id);
      let cursor = first.body.page.next_cursor as string | null;
      while (cursor) {
        const next = await a().get(`/v1/model-stock?q=${prefix}&limit=2&cursor=${cursor}`);
        seen.push(...next.body.data.map((r: { model_id: string }) => r.model_id));
        cursor = next.body.page.next_cursor;
      }
      expect(seen).toEqual(ids);
      // a cursor is bound to its filters
      expect(
        (await a().get(`/v1/model-stock?limit=2&cursor=${first.body.page.next_cursor}`)).status,
      ).toBe(400);
      expect((await a().get(`/v1/model-stock?category_id=${randomUUID()}`)).body.data).toEqual([]);
      expect((await a().get(`/v1/models/${randomUUID()}/stock`)).status).toBe(404);
      expect((await a().get('/v1/model-stock?low_stock=maybe')).status).toBe(400);
    });

    it('the low-stock filter and flag compare the minimum with the in-stock units', async () => {
      const low = await newModel({ min_in_stock: 2 });
      const ok = await newModel({ min_in_stock: 1 });
      const none = await newModel();
      await unit(low.id, 'Ready to deploy');
      await unit(ok.id, 'Ready to deploy');
      await unit(ok.id, 'Ready to deploy');
      await unit(none.id, 'Ready to deploy');
      const flag = async (id: string) => (await a().get(`/v1/models/${id}/stock`)).body.low_stock;
      expect(await flag(low.id)).toBe(true);
      expect(await flag(ok.id)).toBe(false);
      expect(await flag(none.id)).toBe(false);
      const lows = (await a().get('/v1/model-stock?low_stock=true&limit=200')).body.data.map(
        (r: { model_id: string }) => r.model_id,
      );
      expect(lows).toContain(low.id);
      expect(lows).not.toContain(ok.id);
      expect(lows).not.toContain(none.id);
      const others = (await a().get('/v1/model-stock?low_stock=false&limit=200')).body.data.map(
        (r: { model_id: string }) => r.model_id,
      );
      expect(others).toEqual(expect.arrayContaining([ok.id, none.id]));
      expect(others).not.toContain(low.id);
    });

    it('a location-scoped user counts only the units inside its scope (ED-26)', async () => {
      const m = await newModel({ min_in_stock: 1 });
      const siteA = await newLocation(a(), { name: unique('Site A') });
      const roomA = await newLocation(a(), { name: unique('Room'), parent_id: siteA.id });
      const siteB = await newLocation(a(), { name: unique('Site B') });
      await unit(m.id, 'Ready to deploy', { location_id: roomA.id });
      await unit(m.id, 'Ready to deploy', { location_id: siteB.id });
      await unit(m.id, 'Ready to deploy', { location_id: siteB.id });
      await unit(m.id, 'In repair', { location_id: siteA.id });
      await unit(m.id, 'Ready to deploy'); // no location: outside every scope
      const scoped = await createScopedUser(app, t, 'technician', [siteA.id], 'mstock-scope');
      const mine = await scoped.client.get(`/v1/models/${m.id}/stock`);
      expect(mine.status, mine.raw).toBe(200);
      expect(mine.body.counts).toMatchObject({ total: 2, in_stock: 1, not_deployable: 1 });
      expect(mine.body.low_stock).toBe(true); // 1 in stock inside the scope, minimum 1
      const all = (await a().get(`/v1/models/${m.id}/stock`)).body;
      expect(all.counts).toMatchObject({ total: 5, in_stock: 4 });
      expect(all.low_stock).toBe(false);
      const row = (await scoped.client.get(`/v1/model-stock?q=${encodeURIComponent(m.name)}`)).body
        .data[0];
      expect(row.counts).toEqual(mine.body.counts);
    });
  });

  describe('the minimum and the low-stock notification', () => {
    const lowFor = async (c: Client, modelId: string) =>
      (
        (await c.get('/v1/notifications?limit=200')).body.data as Array<{
          type: string;
          title: string;
          body: string;
          link: string | null;
          entity_type: string | null;
          entity_id: string | null;
        }>
      ).filter((n) => n.type === 'asset_model.low_stock' && n.entity_id === modelId);
    const alerted = async (modelId: string) =>
      (
        await ownerTenantSql(
          t.tenantId,
          'select count(*)::int as n from app.asset_model_stock_alert where model_id = $1',
          [modelId],
        )
      ).rows[0].n as number;

    it('notifies once when the in-stock count drops to the minimum, re-arms above it, and notifies again on the next crossing', async () => {
      const manager = await createUser(app, t, 'asset_manager');
      const viewer = await createUser(app, t, 'viewer');
      const m = await newModel({ min_in_stock: 2 });
      const units = [];
      for (let i = 0; i < 4; i++) units.push(await unit(m.id, 'Ready to deploy'));
      await relay();
      expect(await lowFor(manager.client, m.id)).toHaveLength(0); // 4 > 2

      const person = (await a().post('/v1/people', { display_name: unique('P') })).body.id;
      const out = (u: { id: string }) =>
        a().post(`/v1/assets/${u.id}/checkout`, { person_id: person }, keyed());
      expect((await out(units[0]!)).status).toBe(201); // 3
      await relay();
      expect(await lowFor(manager.client, m.id)).toHaveLength(0);
      expect((await out(units[1]!)).status).toBe(201); // 2 = the minimum
      await relay();
      const got = await lowFor(manager.client, m.id);
      expect(got).toHaveLength(1);
      expect(got[0]).toMatchObject({
        title: `Low stock: ${m.name}`,
        entity_type: 'asset_model',
        link: `/stock/model?id=${m.id}`,
      });
      expect(got[0]!.body).toContain('2 in stock (minimum 2)');
      expect(await lowFor(a(), m.id)).toHaveLength(1); // the administrator holds *
      expect(await lowFor(viewer.client, m.id)).toHaveLength(0); // viewers do not add assets
      expect(await alerted(m.id)).toBe(1);

      // still low: no second notification, however much changes
      expect((await out(units[2]!)).status).toBe(201); // 1
      await relay();
      await relay();
      expect(await lowFor(manager.client, m.id)).toHaveLength(1);

      // back above the minimum: re-armed
      for (const u of units.slice(0, 3)) {
        expect((await a().post(`/v1/assets/${u.id}/checkin`, {}, keyed())).status).toBe(200);
      }
      await relay();
      expect(await alerted(m.id)).toBe(0);
      expect(await lowFor(manager.client, m.id)).toHaveLength(1);

      // the next crossing alerts again
      expect((await out(units[0]!)).status).toBe(201);
      expect((await out(units[1]!)).status).toBe(201);
      await relay();
      expect(await lowFor(manager.client, m.id)).toHaveLength(2);
    });

    it('setting a minimum above the in-stock count alerts, removing it re-arms; a status change and archiving count too', async () => {
      const m = await newModel();
      const one = await unit(m.id, 'Ready to deploy');
      await unit(m.id, 'Ready to deploy');
      await relay();
      expect(await lowFor(a(), m.id)).toHaveLength(0);
      const model = await a().get(`/v1/models/${m.id}`);
      const set = await a().patch(
        `/v1/models/${m.id}`,
        { min_in_stock: 5 },
        { headers: { 'if-match': String(model.headers.etag) } },
      );
      expect(set.status, set.raw).toBe(200);
      expect(set.body.min_in_stock).toBe(5);
      await relay();
      expect(await lowFor(a(), m.id)).toHaveLength(1);
      // the latch never bumps the model's version (the form's If-Match stays good)
      expect(String((await a().get(`/v1/models/${m.id}`)).headers.etag)).toBe(
        String(set.headers.etag),
      );
      const cleared = await a().patch(
        `/v1/models/${m.id}`,
        { min_in_stock: null },
        { headers: { 'if-match': String(set.headers.etag) } },
      );
      expect(cleared.status).toBe(200);
      await relay();
      expect(await alerted(m.id)).toBe(0);

      // a model created with a minimum and no units is low at once
      const fresh = await newModel({ min_in_stock: 0 });
      await relay();
      expect(await lowFor(a(), fresh.id)).toHaveLength(1);

      // a status change by edit counts: minimum 1, then one of two units goes into repair
      const again = await a().patch(
        `/v1/models/${m.id}`,
        { min_in_stock: 1 },
        { headers: { 'if-match': String(cleared.headers.etag) } },
      );
      expect(again.status).toBe(200);
      await relay();
      expect(await alerted(m.id)).toBe(0);
      const repair = await a().patch(
        `/v1/assets/${one.id}`,
        { status_id: b.status['In repair'] },
        { headers: { 'if-match': one.etag } },
      );
      expect(repair.status, repair.raw).toBe(200);
      await relay();
      expect(await lowFor(a(), m.id)).toHaveLength(2);
    });

    it('queues one re-evaluation per model and transaction, and de-duplicates a redelivered event', async () => {
      const m = await newModel({ min_in_stock: 0 });
      await relay();
      const before = (await lowFor(a(), m.id)).length;
      const res = await receive(a(), { model_id: m.id, serials: serials(20) });
      expect(res.status, res.raw).toBe(201);
      const queued = await ownerTenantSql(
        t.tenantId,
        `select count(*)::int as n from app.outbox_event
          where event_type = 'asset_model.stock_changed' and aggregate_id = $1 and published_at is null`,
        [m.id],
      );
      expect(queued.rows[0].n).toBe(1); // 20 inserts, one event
      await relay();
      expect(await alerted(m.id)).toBe(0); // 20 > 0: re-armed

      // the same low_stock event delivered twice notifies once (dedupe key = event id)
      await ownerTenantSql(
        t.tenantId,
        `delete from app.asset_model_stock_alert where model_id = $1`,
        [m.id],
      );
      await ownerTenantSql(
        t.tenantId,
        `update app.asset_model set min_in_stock = 50 where id = $1`,
        [m.id],
      );
      await relay();
      const after = await lowFor(a(), m.id);
      expect(after).toHaveLength(before + 1);
      await ownerTenantSql(
        t.tenantId,
        `update app.outbox_event set published_at = null
          where event_type = 'asset_model.low_stock' and aggregate_id = $1`,
        [m.id],
      );
      await relay();
      expect(await lowFor(a(), m.id)).toHaveLength(before + 1);
    });

    it('a location-scoped user who adds assets is never told: the count covers the whole organisation', async () => {
      const site = await newLocation(a(), { name: unique('Site') });
      const scoped = await createScopedUser(app, t, 'asset_manager', [site.id], 'mstock-notif');
      const m = await newModel({ min_in_stock: 3 });
      await unit(m.id, 'Ready to deploy', { location_id: site.id });
      await relay();
      expect(await lowFor(a(), m.id)).toHaveLength(1);
      expect(await lowFor(scoped.client, m.id)).toHaveLength(0);
    });
  });

  describe('receiving units', () => {
    it('creates one asset per serial with the next tags, its own history entry, one audit entry, and prints by receipt', async () => {
      const m = await newModel();
      const loc = await newLocation(a());
      const vendor = await a().post('/v1/vendors', { name: unique('Supplier') });
      const list = serials(3);
      const res = await receive(a(), {
        model_id: m.id,
        serials: [` ${list[0]} `, list[1], list[2]],
        purchase_date: '2026-11-30',
        purchase_cost: { amount_minor: 74900, currency: 'USD' },
        vendor_id: vendor.body.id,
        order_number: 'PO-2211',
        location_id: loc.id,
        notes: 'Delivery 1',
      });
      expect(res.status, res.raw).toBe(201);
      expect(res.body).toMatchObject({ model_id: m.id, location_id: loc.id, count: 3 });
      expect(res.body.assets.map((x: { serial: string }) => x.serial)).toEqual(list);
      const tags = res.body.assets.map((x: { asset_tag: string }) => x.asset_tag);
      expect(new Set(tags).size).toBe(3);
      for (const tag of tags) expect(tag).toMatch(/^W1-\d{5}$/);

      const listed = await a().get(`/v1/assets?receipt_id=${res.body.id}&limit=200&sort=asset_tag`);
      expect(listed.body.data).toHaveLength(3);
      for (const asset of listed.body.data) {
        expect(asset).toMatchObject({
          model_id: m.id,
          category_id: b.categoryId,
          location_id: loc.id,
          vendor_id: vendor.body.id,
          order_number: 'PO-2211',
          purchase_date: '2026-11-30',
          purchase_cost: { amount_minor: 74900, currency: 'USD' },
          status: { state_type: 'deployable' },
        });
      }
      const history = await historyOf(a(), res.body.assets[0].id);
      expect(history.map((h) => h.event_type)).toEqual(['created']);
      const audits = await auditRows(t.tenantId, `entity_id = '${res.body.id}'`);
      expect(audits.map((r: { action: string }) => r.action)).toEqual(['asset_receipt.created']);
      const perAsset = await auditRows(
        t.tenantId,
        `action = 'asset.created' and entity_id = '${res.body.assets[0].id}'`,
      );
      expect(perAsset).toHaveLength(0);

      const batch = await a().post(
        '/v1/labels/batches',
        { template_key: 'letter-30up-qr', filter: { receipt_id: res.body.id } },
        keyed(),
      );
      expect(batch.status, batch.raw).toBe(202);
      expect(batch.body.asset_count).toBe(3);

      const stock = (await a().get(`/v1/models/${m.id}/stock`)).body.counts;
      expect(stock).toMatchObject({ total: 3, in_stock: 3 });
    });

    it('refuses duplicates in the list and serials live assets already have, with ED-35 words; check says the same', async () => {
      const m = await newModel();
      const owner = await newAsset(a(), b.categoryId, { serial: unique('TAKEN') });
      const [s1, s2] = serials(2);
      const body = {
        model_id: m.id,
        serials: [s1, owner.body.serial.toLowerCase(), s2, s1!.toLowerCase()],
      };
      const check = await a().post('/v1/asset-receipts/check', { serials: [...body.serials, ' '] });
      expect(check.status, check.raw).toBe(200);
      expect(check.body.data).toEqual([
        {
          index: 1,
          serial: owner.body.serial.toLowerCase(),
          code: 'serial-taken',
          message: `Serial number ${owner.body.serial.toLowerCase()} is already used by ${owner.body.asset_tag}.`,
          asset_id: owner.id,
          asset_tag: owner.body.asset_tag,
        },
        expect.objectContaining({ index: 3, code: 'duplicate' }),
      ]);
      const res = await receive(a(), body);
      expect(res.status).toBe(422);
      expect(res.body.errors).toEqual([
        expect.objectContaining({
          pointer: '/serials/1',
          code: 'serial-taken',
          message: `Serial number ${owner.body.serial.toLowerCase()} is already used by ${owner.body.asset_tag}.`,
        }),
        expect.objectContaining({ pointer: '/serials/3', code: 'duplicate' }),
      ]);
      expect((await a().get(`/v1/models/${m.id}/stock`)).body.counts.total).toBe(0);

      // an archived asset's serial is free again
      await a().del(`/v1/assets/${owner.id}`, undefined, { headers: { 'if-match': owner.etag } });
      expect(
        (await a().post('/v1/asset-receipts/check', { serials: [owner.body.serial] })).body.data,
      ).toEqual([]);
    });

    it('refuses more than 500 serials, a blank one, an unknown model and a deployed status', async () => {
      const m = await newModel();
      const tooMany = await receive(a(), { model_id: m.id, serials: serials(501) });
      expect(tooMany.status).toBe(422);
      expect(tooMany.body.errors[0].pointer).toBe('/serials');
      const blank = await receive(a(), { model_id: m.id, serials: ['A1', '  '] });
      expect(blank.status).toBe(422);
      expect(blank.body.errors[0].pointer).toBe('/serials/1');
      const none = await receive(a(), { model_id: m.id, serials: [] });
      expect(none.status).toBe(422);
      const unknown = await receive(a(), { model_id: randomUUID(), serials: ['A1'] });
      expect(unknown.status).toBe(422);
      expect(unknown.body.errors[0].pointer).toBe('/model_id');
      const deployed = await receive(a(), {
        model_id: m.id,
        serials: serials(1),
        status_id: b.status['Deployed'],
      });
      expect(deployed.status).toBe(422);
      expect(deployed.body.errors[0].pointer).toBe('/status_id');
      expect(
        (await a().post('/v1/asset-receipts', { model_id: m.id, serials: ['X1'] })).status,
      ).toBe(400); // no Idempotency-Key
      const exactly = await receive(a(), { model_id: m.id, serials: serials(500) });
      expect(exactly.status, exactly.raw).toBe(201);
      expect(exactly.body.count).toBe(500);
    }, 120_000);

    it('a retried request with the same key creates nothing twice; the same key with another body is refused', async () => {
      const m = await newModel();
      const key = randomUUID();
      const body = { model_id: m.id, serials: serials(4) };
      const first = await receive(a(), body, key);
      expect(first.status).toBe(201);
      const again = await receive(a(), body, key);
      expect(again.status).toBe(201);
      expect(again.headers['idempotent-replayed']).toBe('true');
      expect(again.body).toEqual(first.body);
      expect((await a().get(`/v1/models/${m.id}/stock`)).body.counts.total).toBe(4);
      const other = await receive(a(), { model_id: m.id, serials: serials(4) }, key);
      expect(other.status).toBe(422);
      expect(other.body.code).toBe('idempotency-key-reuse');
    });

    it('is all or nothing: a unit that fails rolls back the receipt and every unit before it', async () => {
      const m = await newModel();
      const field = unique('reqf')
        .toLowerCase()
        .replace(/[^a-z0-9_]/g, '_');
      // a required custom field of the category fails every unit; the dry run catches it before any write
      const def = await a().post('/v1/custom-fields', {
        key: field,
        label: 'Required',
        data_type: 'text',
        required: true,
        category_id: b.categoryId,
      });
      expect(def.status, def.raw).toBe(201);
      const res = await receive(a(), { model_id: m.id, serials: serials(3) });
      expect(res.status).toBe(422);
      await a().del(`/v1/custom-fields/${def.body.id}`, undefined, {
        headers: { 'if-match': String(def.headers.etag) },
      });

      // a failure in the middle of the units (a unique violation on the 3rd insert, from a test-only
      // trigger) rolls everything back
      const list = serials(3);
      const before = await ownerTenantSql(
        t.tenantId,
        'select count(*)::int as n from app.asset_receipt',
      );
      const fn = `app.test_fail_${randomUUID().replace(/-/g, '')}`;
      await ownerTenantSql(
        t.tenantId,
        `create function ${fn}() returns trigger language plpgsql as $$
         begin raise exception 'test: third unit fails' using errcode = '23505'; end $$`,
      );
      await ownerTenantSql(
        t.tenantId,
        `create trigger ${fn.slice(4)} before insert on app.asset for each row
           when (new.serial = '${list[2]}') execute function ${fn}()`,
      );
      let failed;
      try {
        failed = await receive(a(), { model_id: m.id, serials: list });
      } finally {
        await ownerTenantSql(t.tenantId, `drop trigger ${fn.slice(4)} on app.asset`);
        await ownerTenantSql(t.tenantId, `drop function ${fn}()`);
      }
      expect(failed.status, failed.raw).toBe(409);
      const after = await ownerTenantSql(
        t.tenantId,
        'select count(*)::int as n from app.asset_receipt',
      );
      expect(after.rows[0].n).toBe(before.rows[0].n);
      for (const s of list) {
        expect((await a().get(`/v1/assets?serial=${s}`)).body.data).toEqual([]);
      }
    });

    it('a location-scoped user receives only into its scope and sees other sites\' serials as "another asset"', async () => {
      const m = await newModel();
      const site = await newLocation(a(), { name: unique('Site') });
      const elsewhere = await newLocation(a(), { name: unique('Elsewhere') });
      const scoped = await createScopedUser(app, t, 'asset_manager', [site.id], 'mstock-recv');
      const noLocation = await receive(scoped.client, { model_id: m.id, serials: serials(1) });
      expect(noLocation.status).toBe(422);
      expect(noLocation.body.errors[0]).toMatchObject({
        pointer: '/location_id',
        code: 'required',
      });
      const outside = await receive(scoped.client, {
        model_id: m.id,
        serials: serials(1),
        location_id: elsewhere.id,
      });
      expect(outside.status).toBe(422);
      expect(outside.body.errors[0]).toMatchObject({ pointer: '/location_id', code: 'not-found' });
      const theirs = await newAsset(a(), b.categoryId, {
        serial: unique('OTHER'),
        location_id: elsewhere.id,
      });
      const check = await scoped.client.post('/v1/asset-receipts/check', {
        serials: [theirs.body.serial],
      });
      expect(check.body.data).toEqual([
        expect.objectContaining({
          code: 'serial-taken',
          message: `Serial number ${theirs.body.serial} is already used by another asset.`,
          asset_id: null,
          asset_tag: null,
        }),
      ]);
      expect(JSON.stringify(check.body)).not.toContain(theirs.body.asset_tag);
      const ok = await receive(scoped.client, {
        model_id: m.id,
        serials: serials(2),
        location_id: site.id,
      });
      expect(ok.status, ok.raw).toBe(201);
      const viewer = await createUser(app, t, 'viewer');
      expect((await receive(viewer.client, { model_id: m.id, serials: serials(1) })).status).toBe(
        403,
      );
    });
  });
});
