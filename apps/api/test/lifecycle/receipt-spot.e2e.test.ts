import 'reflect-metadata';
import { randomBytes } from 'node:crypto';
import pino from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dbEnabled, ownerSql } from '../auth/support.js';
import { env, mode } from '../support/db.js';
import { FakeStorageAdapter } from '../../src/ports/fakes.js';
import { erasePerson } from '../../src/retention/index.js';
import { OutboxRelay, OutboxSubscribers } from '../../src/outbox/index.js';
import { TenancyService } from '../../src/tenancy/index.js';
import {
  type App,
  type Basics,
  type Json,
  type TenantFixture,
  auditRows,
  basics,
  contractViolations,
  createTenant,
  createUser,
  historyOf,
  key,
  keyed,
  newAsset,
  newLocation,
  newPerson,
  newTenancy,
  outboxRows,
  ownerTenantSql,
  startRegistryApp,
} from './support.js';

/**
 * V1.1-6 (ED-109): the receiver's answer on the staff member's screen, Mark as sorted, the history
 * of both and the notification of a hand-over reported as not right.
 */
describe.skipIf(!dbEnabled)(`receiver's confirmation on the spot (${mode})`, () => {
  const tenancy = newTenancy();
  let app: App;
  let t: TenantFixture;
  let other: TenantFixture;
  let b: Basics;
  const a = () => t.admin;

  beforeAll(async () => {
    ({ app } = await startRegistryApp());
    t = await createTenant(app, tenancy, 'receipt');
    other = await createTenant(app, tenancy, 'receipt2');
    b = await basics(t);
  });
  afterAll(async () => {
    await app.close();
    await tenancy.onModuleDestroy();
    expect(contractViolations()).toEqual([]);
  });

  async function pending(
    by = a(),
    assetExtra: Record<string, unknown> = {},
    extra: Record<string, unknown> = { acceptance_required: true },
  ) {
    const asset = await newAsset(a(), b.categoryId, assetExtra);
    const person = await newPerson(a());
    const res = await by.post(
      `/v1/assets/${asset.id}/checkout`,
      { person_id: person.id, ...extra },
      key(),
    );
    expect(res.status, res.raw).toBe(201);
    return { asset, person, res, id: res.body.assignment.id as string };
  }
  const answer = (id: string, body: Record<string, unknown>, by = a()) =>
    by.post(`/v1/assignments/${id}/receipt/confirm-here`, body, key());
  const yes = { answer: 'confirmed', typed_name: 'Asha Roy', device: 'web' };
  const no = { ...yes, answer: 'not_right' };
  const sorted = (id: string, by = a()) =>
    by.post(`/v1/assignments/${id}/receipt/sorted`, {}, key());
  const detail = (id: string, by = a()) => by.get(`/v1/assignments/${id}/receipt`);
  const etagOf = async (assetId: string) =>
    String((await a().get(`/v1/assets/${assetId}`)).headers.etag);
  const history = async (assetId: string) =>
    (await historyOf(a(), assetId)).filter((h) => String(h.event_type).startsWith('receipt_'));
  const meId = async () => (await a().get('/v1/auth/me')).body.user.id as string;

  const addToken = (assignmentId: string) =>
    ownerSql(
      `insert into identity.receipt_token (token_hash, tenant_id, assignment_id, expires_at)
       values ($1, $2, $3, now() + interval '14 days')`,
      [randomBytes(32), t.tenantId, assignmentId],
    );
  const tokens = async (assignmentId: string) =>
    (
      await ownerSql(`select 1 from identity.receipt_token where assignment_id = $1`, [
        assignmentId,
      ])
    ).rows.length;

  it('shows a waiting hand-over', async () => {
    const h = await pending();
    const res = await detail(h.id);
    expect(res.status, res.raw).toBe(200);
    expect(res.body).toMatchObject({
      assignment_id: h.id,
      asset_id: h.asset.id,
      asset: { asset_tag: h.res.body.asset.asset_tag },
      person_id: h.person.id,
      person_name: h.person.body.display_name,
      checked_out_by: { id: await meId() },
      state: 'pending',
      answered_at: null,
      via: null,
      device: null,
      typed_name: null,
      staff_user: null,
      comment: null,
      sorted_at: null,
      sorted_by: null,
      link_sent_at: null,
      can_send_link: false,
    });
    const withMail = await newPerson(a(), { email: 'receiver.one@example.com' });
    const asset = await newAsset(a(), b.categoryId);
    const out = await a().post(
      `/v1/assets/${asset.id}/checkout`,
      { person_id: withMail.id, acceptance_required: true },
      key(),
    );
    expect((await detail(out.body.assignment.id)).body.can_send_link).toBe(true);
  });

  it('records a confirmation on the spot; the asset is not changed and the history holds no name', async () => {
    const h = await pending();
    const etag = await etagOf(h.asset.id);
    await addToken(h.id);
    const res = await answer(h.id, { ...yes, typed_name: '  Asha Roy  ' });
    expect(res.status, res.raw).toBe(200);
    expect(res.body).toMatchObject({
      state: 'accepted',
      via: 'on_the_spot',
      device: 'web',
      typed_name: 'Asha Roy',
      staff_user: { id: await meId() },
      comment: null,
      can_send_link: false,
    });
    expect(res.body.answered_at).toEqual(expect.any(String));
    expect(await etagOf(h.asset.id)).toBe(etag);
    expect(await tokens(h.id)).toBe(0);
    const events = await history(h.asset.id);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ event_type: 'receipt_confirmed', actor_type: 'user' });
    expect(events[0]!.payload).toEqual({ assignment_id: h.id, via: 'on_the_spot', device: 'web' });
    expect(JSON.stringify(events)).not.toContain('Asha');
    const audit = await auditRows(t.tenantId, `entity_id = '${h.id}'`);
    expect(audit.map((r) => r.action)).toContain('assignment.receipt_confirmed');
    expect(JSON.stringify(audit)).not.toContain('Asha');
    const events2 = await outboxRows(t.tenantId, `aggregate_id = '${h.id}'`);
    expect(events2.map((e) => e.event_type)).toContain('assignment.receipt_confirmed');
    expect((await answer(h.id, yes)).status).toBe(409);
  });

  it('refuses an empty or too long name or comment', async () => {
    const h = await pending();
    for (const [over, pointer] of [
      [{ typed_name: '   ' }, '/typed_name'],
      [{ typed_name: 'x'.repeat(201) }, '/typed_name'],
      [{ typed_name: 'Asha\nRoy' }, '/typed_name'],
      [{ comment: 'x'.repeat(501) }, '/comment'],
    ] as const) {
      const res = await answer(h.id, { ...yes, ...over });
      expect(res.status, res.raw).toBe(422);
      expect(res.body.errors[0].pointer).toBe(pointer);
    }
    expect((await detail(h.id)).body.state).toBe('pending');
  });

  it('is for custody roles, the own tenant and the own location scope', async () => {
    const site = await newLocation(a());
    const elsewhere = await newLocation(a());
    const h = await pending(a(), { location_id: elsewhere.id });
    const viewer = await createUser(app, t, 'viewer');
    expect((await answer(h.id, yes, viewer.client)).status).toBe(403);
    expect((await sorted(h.id, viewer.client)).status).toBe(403);
    expect((await detail(h.id, viewer.client)).status).toBe(200);
    expect((await answer(h.id, yes, other.admin)).status).toBe(404);
    expect((await sorted(h.id, other.admin)).status).toBe(404);
    expect((await detail(h.id, other.admin)).status).toBe(404);
    const tech = await createUser(app, t, 'technician');
    await ownerTenantSql(
      t.tenantId,
      `update app.role_assignment set scope_type = 'location', scope_location_id = '${site.id}'
        where user_id = (select id from app.user_account where email = '${tech.email}')`,
    );
    expect((await answer(h.id, yes, tech.client)).status).toBe(404);
    expect((await sorted(h.id, tech.client)).status).toBe(404);
    expect((await detail(h.id, tech.client)).status).toBe(404);
    expect((await detail(h.id)).body.state).toBe('pending');
  });

  it('tells the person who checked it out and the administrators about a report, and nobody else', async () => {
    const tech = await createUser(app, t, 'technician');
    const bystander = await createUser(app, t, 'technician');
    const viewer = await createUser(app, t, 'viewer');
    const h = await pending(tech.client);
    const res = await answer(h.id, { ...no, comment: ' No charger ' }, tech.client);
    expect(res.status, res.raw).toBe(200);
    expect(res.body).toMatchObject({ state: 'declined', comment: 'No charger' });
    await relay();
    const reports = async (client = a()) =>
      (await client.get('/v1/notifications?limit=100')).body.data.filter(
        (n: Json) => n.type === 'assignment.receipt_reported' && n.entity_id === h.asset.id,
      );
    for (const client of [a(), tech.client]) {
      const list = await reports(client);
      expect(list).toHaveLength(1);
      expect(list[0].body).toContain('No charger');
      expect(list[0].body).toContain(h.person.body.display_name);
      expect(list[0].link).toBe(`/assets/view?id=${h.asset.id}`);
    }
    expect(await reports(bystander.client)).toHaveLength(0);
    expect(await reports(viewer.client)).toHaveLength(0);

    // the receiver changes their mind: confirmed, the words stay, both events stay
    const later = await answer(h.id, yes, tech.client);
    expect(later.body).toMatchObject({ state: 'accepted', comment: 'No charger' });
    expect((await history(h.asset.id)).map((e) => e.event_type).sort()).toEqual([
      'receipt_confirmed',
      'receipt_reported',
    ]);
  });

  it.skipIf(!env.retentionUrl)(
    "keeps the report's words after a later confirmation, out of the history, until the person is erased",
    async () => {
      const h = await pending();
      expect((await answer(h.id, { ...no, comment: 'Charger is missing' })).status).toBe(200);
      // the confirmation brings words of its own: they are not written
      const res = await answer(h.id, { ...yes, comment: 'All good now' });
      expect(res.status, res.raw).toBe(200);
      expect(res.body).toMatchObject({ state: 'accepted', comment: 'Charger is missing' });
      expect((await detail(h.id)).body.comment).toBe('Charger is missing');
      for (const rows of [
        await history(h.asset.id),
        await auditRows(t.tenantId, `entity_id = '${h.id}'`),
        await outboxRows(t.tenantId, `aggregate_id = '${h.id}'`),
      ]) {
        expect(JSON.stringify(rows)).not.toContain('Charger');
      }

      const retention = newTenancy(env.retentionUrl!, 3);
      try {
        const slug = (
          await ownerSql('select slug from identity.tenant_directory where tenant_id = $1', [
            t.tenantId,
          ])
        ).rows[0]!.slug as string;
        await erasePerson(
          { retention, storage: new FakeStorageAdapter() },
          { slug, who: h.person.id, confirm: h.person.id, actor: { subject: 'e2e' } },
        );
      } finally {
        await retention.onModuleDestroy();
      }
      expect((await detail(h.id)).body).toMatchObject({ state: 'accepted', comment: null });
    },
  );

  it('marks a report as sorted, which is final', async () => {
    const h = await pending();
    expect((await sorted(h.id)).status).toBe(409);
    await answer(h.id, no);
    await addToken(h.id);
    const etag = await etagOf(h.asset.id);
    const res = await sorted(h.id);
    expect(res.status, res.raw).toBe(200);
    expect(res.body).toMatchObject({ state: 'declined', sorted_by: { id: await meId() } });
    expect(res.body.sorted_at).toEqual(expect.any(String));
    expect(await etagOf(h.asset.id)).toBe(etag);
    expect(await tokens(h.id)).toBe(0);
    const event = (await history(h.asset.id)).find((e) => e.event_type === 'receipt_sorted')!;
    expect(event.payload).toEqual({ assignment_id: h.id });
    const events = await outboxRows(t.tenantId, `aggregate_id = '${h.id}'`);
    expect(events.map((e) => e.event_type)).toContain('assignment.receipt_sorted');
    expect((await answer(h.id, yes)).status).toBe(409);
    expect((await sorted(h.id)).status).toBe(409);
    // a report that was sorted before it was delivered tells nobody
    await relay();
    const list = (await a().get('/v1/notifications?limit=100')).body.data;
    expect(
      list.filter(
        (n: Json) => n.entity_id === h.asset.id && n.type === 'assignment.receipt_reported',
      ),
    ).toEqual([]);
  });

  it('refuses a closed or not-asked hand-over, and one that is not an asset’s', async () => {
    const h = await pending();
    expect((await a().post(`/v1/assets/${h.asset.id}/checkin`, {}, key())).status).toBe(200);
    for (const res of [await answer(h.id, yes), await sorted(h.id)]) {
      expect(res.status, res.raw).toBe(409);
      expect(res.body.detail).toMatch(/\.$/);
    }
    expect((await detail(h.id)).status).toBe(200);
    const plain = await pending(a(), {}, {});
    expect((await answer(plain.id, yes)).status).toBe(409);
    expect((await detail(plain.id)).status).toBe(409);
    const unknown = '0192a000-0000-7000-8000-00000000ffff';
    expect((await detail(unknown)).status).toBe(404);
    expect((await answer(unknown, yes)).status).toBe(404);
  });

  it('can still undo the check-out after a confirmation', async () => {
    const h = await pending();
    expect((await answer(h.id, yes)).status).toBe(200);
    const undone = await a().post(
      `/v1/assets/${h.asset.id}/undo-custody`,
      { assignment_id: h.id },
      keyed(String(h.res.headers.etag)),
    );
    expect(undone.status, undone.raw).toBe(200);
    expect(undone.body.undone).toBe('checkout');
  });

  /** Delivers the pending outbox events to the notification subscriptions, like the worker does. */
  function relay() {
    return new OutboxRelay({
      tenancy: app.get(TenancyService, { strict: false }),
      tenants: async () => [{ tenantId: t.tenantId }],
      subscribers: app.get(OutboxSubscribers, { strict: false }),
      logger: pino({ level: 'silent' }),
    }).runOnce();
  }
});
