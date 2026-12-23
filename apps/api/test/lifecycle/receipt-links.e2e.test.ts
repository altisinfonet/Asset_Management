import 'reflect-metadata';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client, dbEnabled, ownerSql } from '../auth/support.js';
import { mode } from '../support/db.js';
import { hashToken } from '../../src/identity/index.js';
import {
  type App,
  type Basics,
  type Json,
  type TenantFixture,
  basics,
  contractViolations,
  createTenant,
  faults,
  historyOf,
  key,
  newAsset,
  newPerson,
  newTenancy,
  outboxRows,
  auditRows,
  startRegistryApp,
  testPorts,
  unique,
} from './support.js';

/**
 * V1.1-6 (ED-109): the receiver's confirmation by an e-mailed one-time link: the mail of a check-out, the public
 * page (`GET /v1/receipt-links/{token}`: shows, never answers), the answer (`POST /v1/receipt-links/answer`: once),
 * the link's end (expired, used, hand-over ended, answered), Send the link again and the throttles.
 */
describe.skipIf(!dbEnabled)(`receiver's confirmation by e-mailed link (${mode})`, () => {
  const tenancy = newTenancy();
  let app: App;
  let t: TenantFixture;
  let other: TenantFixture;
  let b: Basics;
  let staffName: string;
  const a = () => t.admin;

  beforeAll(async () => {
    ({ app } = await startRegistryApp());
    t = await createTenant(app, tenancy, 'rlink');
    other = await createTenant(app, tenancy, 'rlink2');
    b = await basics(t);
    staffName = (await a().get('/v1/auth/me')).body.user.display_name as string;
  });
  afterAll(async () => {
    await app.close();
    await tenancy.onModuleDestroy();
    // The receipt operations (and the public receipt-link routes) enter the contract
    // (docs/engineering/openapi.yaml) with the contract task of this feature; until then they are not checked here.
    expect(
      contractViolations().filter(
        (v) => !v.request.includes('/receipt') && !v.request.includes('/receipt-links'),
      ),
    ).toEqual([]);
  });

  const mailsTo = (to: string, from: number) =>
    testPorts.mail.sent.slice(from).filter((m) => m.to === to);
  const tokenOf = (mail: { data: Record<string, unknown> }) =>
    new URL(String(mail.data.confirmUrl)).searchParams.get('token')!;

  /** A check-out to a person (with an address unless `email` is null) that asks for confirmation. */
  async function handOver(
    opts: { email?: string | null; fixture?: TenantFixture; basicsOf?: Basics } = {},
  ) {
    const owner = opts.fixture ?? t;
    const cats = opts.basicsOf ?? b;
    const email = opts.email === undefined ? `${unique('receiver')}@example.com` : opts.email;
    const asset = await newAsset(owner.admin, cats.categoryId, { name: 'Chromebook 04' });
    const person = await newPerson(owner.admin, email ? { email } : {});
    const before = testPorts.mail.sent.length;
    const res = await owner.admin.post(
      `/v1/assets/${asset.id}/checkout`,
      { person_id: person.id, acceptance_required: true },
      key(),
    );
    expect(res.status, res.raw).toBe(201);
    const mails = email ? mailsTo(email, before) : [];
    return {
      asset,
      person,
      email,
      res,
      id: res.body.assignment.id as string,
      mails,
      token: mails[0] ? tokenOf(mails[0]) : null,
    };
  }

  const anon = () => new Client(app);
  const look = (token: string, by = anon()) => by.get(`/v1/receipt-links/${token}`);
  const reply = (token: string, answer: string, by = anon(), extra: Json = {}) =>
    by.post('/v1/receipt-links/answer', { token, answer, ...extra });
  const detail = (id: string, by = a()) => by.get(`/v1/assignments/${id}/receipt`);
  const sendAgain = (id: string, by = a()) =>
    by.post(`/v1/assignments/${id}/receipt/send-link`, {}, key());
  const tokenRows = async (assignmentId: string) =>
    (
      await ownerSql(
        `select used_at, answer, expires_at from identity.receipt_token where assignment_id = $1`,
        [assignmentId],
      )
    ).rows;
  const receiptHistory = async (assetId: string) =>
    (await historyOf(a(), assetId)).filter((h) => String(h.event_type).startsWith('receipt_'));
  const expectClosed = (res: { status: number; body: Json; raw: string }, reason: string) => {
    expect(res.status, res.raw).toBe(410);
    expect(res.body).toMatchObject({ code: 'receipt-link-closed', reason });
    expect(typeof res.body.ask).toBe('string');
  };

  it('mails one link on a check-out that asks a person with an address; nothing for one without', async () => {
    const h = await handOver();
    expect(h.mails).toHaveLength(1);
    const mail = h.mails[0]!;
    expect(mail.template).toBe('custody.receipt-request');
    expect(mail.data).toMatchObject({
      handedOverBy: staffName,
      asset: `${h.res.body.asset.asset_tag} (Chromebook 04)`,
    });
    expect(String(mail.data.confirmUrl)).toMatch(/^http:\/\/web\.test\/confirm-receipt\?token=/);
    const rows = await tokenRows(h.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.used_at).toBeNull();
    const days = (new Date(rows[0]!.expires_at).getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(13.9);
    expect(days).toBeLessThanOrEqual(14);
    expect((await detail(h.id)).body.link_sent_at).toEqual(expect.any(String));

    const before = testPorts.mail.sent.length;
    const none = await handOver({ email: null });
    expect(
      testPorts.mail.sent.slice(before).filter((m) => m.template === 'custody.receipt-request'),
    ).toEqual([]);
    expect(await tokenRows(none.id)).toEqual([]);
    expect((await detail(none.id)).body.link_sent_at).toBeNull();
  });

  it('shows the hand-over without answering it, however often the link is opened, and without the receiver', async () => {
    const h = await handOver();
    const res = await look(h.token!);
    expect(res.status, res.raw).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body).toMatchObject({
      organisation_name: t.name,
      language: expect.any(String),
      locale: expect.any(String),
      time_zone: expect.any(String),
      asset: { asset_tag: h.res.body.asset.asset_tag, name: 'Chromebook 04', model_name: null },
      handed_over_by: staffName,
      handed_over_at: h.res.body.assignment.checked_out_at,
      expires_at: expect.any(String),
    });
    const text = JSON.stringify(res.body);
    expect(text).not.toContain(h.person.body.display_name);
    expect(text).not.toContain(h.email!);
    expect(text).not.toContain(h.id);

    const browser = anon();
    for (let i = 0; i < 70; i++) {
      const again = await look(h.token!, browser);
      expect(again.status, again.raw).toBe(200);
    }
    expect((await detail(h.id)).body.state).toBe('pending');
    expect((await tokenRows(h.id))[0]!.used_at).toBeNull();
  });

  it('takes one answer; the same answer again is a no-op, another one is refused', async () => {
    const h = await handOver();
    const res = await reply(h.token!, 'confirmed');
    expect(res.status, res.raw).toBe(200);
    expect(res.body).toEqual({ answer: 'confirmed', answered_at: expect.any(String) });
    const d = (await detail(h.id)).body;
    expect(d).toMatchObject({ state: 'accepted', via: 'email', staff_user: null });
    const events = await receiptHistory(h.asset.id);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ event_type: 'receipt_confirmed', actor_type: 'system' });
    expect(events[0]!.payload).toEqual({ assignment_id: h.id, via: 'email' });

    const twice = await reply(h.token!, 'confirmed');
    expect(twice.status, twice.raw).toBe(200);
    expect(twice.body).toEqual(res.body);
    expect(await receiptHistory(h.asset.id)).toHaveLength(1);
    expect((await tokenRows(h.id))[0]).toMatchObject({ answer: 'confirmed' });

    expectClosed(await reply(h.token!, 'not_right'), 'used');
    expectClosed(await look(h.token!), 'used');
    expect((await detail(h.id)).body.state).toBe('accepted');
  });

  it('a failed answer leaves the link unused: it still works afterwards', async () => {
    const h = await handOver();
    faults.outboxFailsFor = 'assignment.receipt_confirmed';
    try {
      const res = await reply(h.token!, 'confirmed');
      expect(res.status, res.raw).toBe(500);
    } finally {
      faults.outboxFailsFor = null;
    }
    expect((await tokenRows(h.id))[0]).toMatchObject({ used_at: null, answer: null });
    expect((await detail(h.id)).body.state).toBe('pending');
    expect(await receiptHistory(h.asset.id)).toEqual([]);
    const res = await reply(h.token!, 'confirmed');
    expect(res.status, res.raw).toBe(200);
    expect((await detail(h.id)).body.state).toBe('accepted');
  });

  it('records a report with its words from the link', async () => {
    const h = await handOver();
    const res = await reply(h.token!, 'not_right', anon(), { comment: '  Screen is cracked ' });
    expect(res.status, res.raw).toBe(200);
    expect((await detail(h.id)).body).toMatchObject({
      state: 'declined',
      via: 'email',
      comment: 'Screen is cracked',
    });
    const bad = await reply(h.token!, 'not_right', anon(), { comment: 'x'.repeat(501) });
    expect(bad.status, bad.raw).toBe(422);
  });

  it('an expired link says so and names who to ask', async () => {
    const h = await handOver();
    await ownerSql(
      `update identity.receipt_token set expires_at = now() - interval '1 minute' where token_hash = $1`,
      [hashToken(h.token!)],
    );
    const res = await look(h.token!);
    expectClosed(res, 'expired');
    expect(res.body.ask).toBe(staffName);
    expectClosed(await reply(h.token!, 'confirmed'), 'expired');
    expect((await detail(h.id)).body.state).toBe('pending');
  });

  it('dies with the hand-over: check-in, an answer on the spot, a new link, sorted', async () => {
    const back = await handOver();
    const ret = await a().post(`/v1/assets/${back.asset.id}/checkin`, {}, key());
    expect(ret.status, ret.raw).toBe(200);
    expectClosed(await look(back.token!), 'ended');
    expectClosed(await reply(back.token!, 'confirmed'), 'ended');

    const spot = await handOver();
    const here = await a().post(
      `/v1/assignments/${spot.id}/receipt/confirm-here`,
      { answer: 'confirmed', typed_name: 'Asha Roy', device: 'web' },
      key(),
    );
    expect(here.status, here.raw).toBe(200);
    for (const res of [await look(spot.token!), await reply(spot.token!, 'confirmed')]) {
      expect(res.status, res.raw).toBe(404);
      expect(res.body.code).toBe('token-invalid');
    }

    const again = await handOver();
    const before = testPorts.mail.sent.length;
    const sent = await sendAgain(again.id);
    expect(sent.status, sent.raw).toBe(200);
    expect(sent.body).toMatchObject({ assignment_id: again.id, link_sent_at: expect.any(String) });
    const mails = mailsTo(again.email!, before);
    expect(mails).toHaveLength(1);
    const fresh = tokenOf(mails[0]!);
    expect(fresh).not.toBe(again.token);
    expect((await look(again.token!)).status).toBe(404);
    expect((await look(fresh)).status).toBe(200);
    const audit = await auditRows(t.tenantId, `entity_id = '${again.id}'`);
    expect(audit.map((r) => r.action)).toContain('assignment.receipt_link_sent');
    expect(JSON.stringify(audit)).not.toContain(again.email!);
    const events = await outboxRows(t.tenantId, `aggregate_id = '${again.id}'`);
    expect(events.map((e) => e.event_type)).toContain('assignment.receipt_link_sent');
    expect(JSON.stringify(events)).not.toContain(again.email!);

    const report = await handOver();
    expect((await reply(report.token!, 'not_right')).status).toBe(200);
    const done = await a().post(`/v1/assignments/${report.id}/receipt/sorted`, {}, key());
    expect(done.status, done.raw).toBe(200);
    expectClosed(await look(report.token!), 'answered');
    expectClosed(await reply(report.token!, 'not_right'), 'answered');
  });

  it('an unknown token is 404 and a security event; 60 of them from one address block the 61st', async () => {
    const guesser = anon();
    const guess = randomBytes(32).toString('base64url');
    const res = await look(guess, guesser);
    expect(res.status, res.raw).toBe(404);
    expect(res.body.code).toBe('token-invalid');
    const logged = await ownerSql(
      `select count(*)::int as n from identity.security_event
        where event_type = 'receipt_link_invalid' and ip = $1::inet`,
      [guesser.ip],
    );
    expect(logged.rows[0].n).toBe(1);
    for (let i = 1; i < 60; i++) {
      const r =
        i % 2 === 0
          ? await look(randomBytes(32).toString('base64url'), guesser)
          : await reply(randomBytes(32).toString('base64url'), 'confirmed', guesser);
      expect(r.status, r.raw).toBe(404);
    }
    const h = await handOver();
    const blocked = await look(h.token!, guesser);
    expect(blocked.status, blocked.raw).toBe(429);
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    expect((await reply(h.token!, 'confirmed', guesser)).status).toBe(429);
    expect((await detail(h.id)).body.state).toBe('pending');
  });

  it('Send the link again: three per address in the window, a 409 without an address', async () => {
    const h = await handOver();
    for (let i = 0; i < 3; i++) {
      const res = await sendAgain(h.id);
      expect(res.status, res.raw).toBe(200);
    }
    const fourth = await sendAgain(h.id);
    expect(fourth.status, fourth.raw).toBe(429);
    expect(Number(fourth.headers['retry-after'])).toBeGreaterThan(0);

    const none = await handOver({ email: null });
    const res = await sendAgain(none.id);
    expect(res.status, res.raw).toBe(409);
    expect(res.body.detail).toBe(
      `${none.person.body.display_name} has no e-mail address. Add one on their page, or let them confirm on this screen.`,
    );
    expect((await sendAgain(h.id, other.admin)).status).toBe(404);
  });

  it("a token resolves its own organisation's hand-over only", async () => {
    const ob = await basics(other);
    const theirs = await handOver({ fixture: other, basicsOf: ob });
    const ours = await handOver();
    const page = await look(ours.token!);
    expect(page.body.organisation_name).toBe(t.name);
    expect(JSON.stringify(page.body)).not.toContain(other.name);
    expect((await look(theirs.id)).status).toBe(404);
    expect((await reply(ours.token!, 'confirmed')).status).toBe(200);
    expect((await detail(theirs.id, other.admin)).body.state).toBe('pending');
    const theirPage = await look(theirs.token!);
    expect(theirPage.body.organisation_name).toBe(other.name);
    expect(theirPage.body.asset.asset_tag).toBe(theirs.res.body.asset.asset_tag);
  });
});
