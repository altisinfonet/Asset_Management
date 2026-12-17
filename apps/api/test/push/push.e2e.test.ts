import 'reflect-metadata';
import { randomBytes, randomUUID } from 'node:crypto';
import pino from 'pino';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { NotificationService } from '../../src/notifications/index.js';
import { FakeStorageAdapter } from '../../src/ports/fakes.js';
import { PushSender } from '../../src/push/index.js';
import { erasePerson } from '../../src/retention/index.js';
import { TenancyService } from '../../src/tenancy/index.js';
import { mobileSignIn } from '../auth/mobile-support.js';
import { Client, dbEnabled } from '../auth/support.js';
import { env, mode, newTenancy as newPool } from '../support/db.js';
import { FakeExpoPush } from '../support/fake-expo-push.js';
import {
  type App,
  type TenantFixture,
  contractViolations,
  createTenant,
  createUser,
  newTenancy,
  ownerTenantSql,
  startRegistryApp,
  testPorts,
} from '../lifecycle/support.js';

/**
 * M6-MOBL-03 (ED-95): push notifications on the phone. The phone registers its Expo push token for its own sign-in;
 * the notifier queues a push for each person with a phone who wants the type (the Phone column of the preferences);
 * the worker's `push.send` sends to a fake of Expo's push service in batches of 100 with generic text and ids only,
 * retries what Expo could not take, and removes a phone Expo reports `DeviceNotRegistered` (ticket or receipt); the
 * token goes with the sign-in (sign-out, revocation, a new sign-in on the same phone) and with an erased person.
 * Runs directly and through PgBouncer like every e2e suite.
 */
describe.skipIf(!dbEnabled)(`push notifications (${mode})`, () => {
  const tenancy = newTenancy();
  const expo = new FakeExpoPush();
  let app: App;
  let t: TenantFixture;
  let other: TenantFixture;
  let runtime: TenancyService;
  let notifications: NotificationService;
  let sender: PushSender;

  beforeAll(async () => {
    await expo.start();
    // Expo's enhanced security: the access token is generated per run, never a fixed value
    expo.accessToken = randomBytes(24).toString('base64url');
    ({ app } = await startRegistryApp({
      PUSH_ENABLED: 'true',
      EXPO_PUSH_API_URL: expo.baseUrl,
      EXPO_ACCESS_TOKEN: expo.accessToken,
    }));
    t = await createTenant(app, tenancy, 'push');
    other = await createTenant(app, tenancy, 'push2');
    runtime = app.get(TenancyService, { strict: false });
    notifications = app.get(NotificationService, { strict: false });
    sender = app.get(PushSender, { strict: false });
  });
  afterAll(async () => {
    await app.close();
    await tenancy.onModuleDestroy();
    await expo.stop();
    expect(contractViolations()).toEqual([]);
  });
  afterEach(() => expo.reset());

  const ctx = (tenantId: string, queue = 'push.send') => ({
    tenantId,
    withTx: <T>(
      fn: (tx: Parameters<Parameters<TenancyService['withTenantTx']>[1]>[0]) => Promise<T>,
    ) => runtime.withTenantTx({ tenantId }, fn),
    jobId: randomUUID(),
    queue,
    retryCount: 0,
    logger: pino({ level: 'silent' }),
  });
  const runSend = (tenantId = t.tenantId) => sender.send(ctx(tenantId));
  const runReceipts = (tenantId = t.tenantId) => sender.receipts(ctx(tenantId, 'push.receipts'));

  /** A user of `t` signed in on a phone, with the phone registered. */
  async function phoneUser(role = 'technician', platform: 'android' | 'ios' = 'android') {
    const user = await createUser(app, t, role, 'push');
    const phone = await mobileSignIn(app, user.email, user.password);
    const token = FakeExpoPush.newToken();
    const res = await phone.client.put('/v1/auth/push-device', { token, platform });
    expect(res.status, res.raw).toBe(200);
    return { user, phone, token };
  }

  const notify = (
    userId: string,
    type = 'asset.checked_out',
    entity?: { type: string; id: string },
  ) =>
    runtime.withTenantTx({ tenantId: t.tenantId }, (tx) =>
      notifications.notify(tx, {
        type,
        recipients: [userId],
        vars: { asset_tag: 'TAG-1', asset_name: 'Laptop' },
        ...(entity ? { entity } : {}),
        dedupeKey: `push-test:${randomUUID()}`,
      }),
    );

  const devices = async (tenantId: string, userId?: string) =>
    (
      await ownerTenantSql(
        tenantId,
        `select id::text, session_id::text, platform, token_enc from app.push_device
          ${userId ? 'where user_id = $1' : ''} order by created_at`,
        userId ? [userId] : [],
      )
    ).rows as Array<{ id: string; session_id: string; platform: string; token_enc: Buffer }>;

  const messages = async (userId: string) =>
    (
      await ownerTenantSql(
        t.tenantId,
        `select id::text, status, attempts, error, next_attempt_at from app.push_message where user_id = $1
          order by created_at, id`,
        [userId],
      )
    ).rows as Array<{
      id: string;
      status: string;
      attempts: number;
      error: string | null;
      next_attempt_at: Date;
    }>;

  const pushLog = async (userId: string) =>
    (
      await ownerTenantSql(
        t.tenantId,
        `select status, reason from app.notification_delivery where user_id = $1 and channel = 'push'
          order by created_at, id`,
        [userId],
      )
    ).rows as Array<{ status: string; reason: string | null }>;

  describe('registration', () => {
    it('is the phone sign-in only: a browser is refused; a bad token is 422; the token is stored encrypted', async () => {
      expect((await t.admin.get('/v1/auth/push-device')).status).toBe(403);
      expect(
        (
          await t.admin.put('/v1/auth/push-device', {
            token: FakeExpoPush.newToken(),
            platform: 'ios',
          })
        ).status,
      ).toBe(403);

      const user = await createUser(app, t, 'viewer', 'reg');
      const phone = await mobileSignIn(app, user.email, user.password);
      const before = await phone.client.get('/v1/auth/push-device');
      expect(before.status).toBe(200);
      expect(before.body).toMatchObject({ available: true, registered: false, platform: null });

      const bad = await phone.client.put('/v1/auth/push-device', {
        token: 'not-a-push-token',
        platform: 'ios',
      });
      expect(bad.status).toBe(422);
      const extra = await phone.client.put('/v1/auth/push-device', {
        token: FakeExpoPush.newToken(),
        platform: 'ios',
        name: 'x',
      });
      expect(extra.status).toBe(422);

      const token = FakeExpoPush.newToken();
      const ok = await phone.client.put('/v1/auth/push-device', { token, platform: 'ios' });
      expect(ok.status, ok.raw).toBe(200);
      expect(ok.body).toMatchObject({ available: true, registered: true, platform: 'ios' });
      // again: the same row, refreshed
      expect(
        (await phone.client.put('/v1/auth/push-device', { token, platform: 'ios' })).status,
      ).toBe(200);
      const rows = await devices(t.tenantId, user.id);
      expect(rows).toHaveLength(1);
      expect(rows[0]!.session_id).toBe(phone.sessionId);
      expect(Buffer.from(rows[0]!.token_enc).toString('utf8')).not.toContain(token);

      // the phone switches push off
      expect((await phone.client.del('/v1/auth/push-device')).status).toBe(204);
      expect(await devices(t.tenantId, user.id)).toHaveLength(0);
      expect((await phone.client.get('/v1/auth/push-device')).body.registered).toBe(false);
    });

    it('one token belongs to one sign-in: registered by a second sign-in, it moves there', async () => {
      const { user, phone, token } = await phoneUser('viewer');
      const second = await mobileSignIn(app, user.email, user.password);
      expect(
        (await second.client.put('/v1/auth/push-device', { token, platform: 'android' })).status,
      ).toBe(200);
      const rows = await devices(t.tenantId, user.id);
      expect(rows.map((r) => r.session_id)).toEqual([second.sessionId]);
      expect((await phone.client.get('/v1/auth/push-device')).body.registered).toBe(false);
    });

    it('another organisation never sees the rows (RLS)', async () => {
      await phoneUser('viewer');
      expect((await devices(t.tenantId)).length).toBeGreaterThan(0);
      const seen = await runtime.withTenantTx({ tenantId: other.tenantId }, (tx) =>
        tx.push_device.count({ where: { tenant_id: t.tenantId } }),
      );
      expect(seen).toBe(0);
    });
  });

  describe('sending', () => {
    it('queues a push with the notification and sends generic text with ids only, with the access token', async () => {
      const { user, token } = await phoneUser('technician', 'android');
      const entity = { type: 'asset', id: randomUUID() };
      const jobsBefore = testPorts.jobs.jobs.length;
      const result = await notify(user.id, 'asset.checked_out', entity);
      expect(result.created).toBe(1);
      expect((await messages(user.id)).map((m) => m.status)).toEqual(['pending']);
      expect(testPorts.jobs.jobs.slice(jobsBefore)).toContainEqual({
        name: 'push.send',
        payload: { tenantId: t.tenantId },
      });
      expect(await pushLog(user.id)).toEqual([{ status: 'queued', reason: null }]);

      await runSend();
      const sends = expo.sendRequests();
      expect(sends).toHaveLength(1);
      expect(expo.requests[0]!.authorization).toBe(`Bearer ${expo.accessToken}`);
      const [message] = sends[0]!;
      expect(message).toMatchObject({
        to: token,
        title: 'An asset was checked out to you',
        body: 'Open Asset Tracker to see it.',
        channelId: 'default',
      });
      expect(message!.data).toEqual({
        notification_id: expect.any(String),
        type: 'asset.checked_out',
        entity_type: 'asset',
        entity_id: entity.id,
      });
      // nothing of the record itself: no tag, no name
      expect(JSON.stringify(message)).not.toMatch(/TAG-1|Laptop/);
      expect((await messages(user.id)).map((m) => m.status)).toEqual(['sent']);
      expect(await pushLog(user.id)).toEqual([
        { status: 'queued', reason: null },
        { status: 'delivered', reason: null },
      ]);
      const tickets = await ownerTenantSql(
        t.tenantId,
        'select count(*)::int as n from app.push_ticket',
      );
      expect(tickets.rows[0].n).toBeGreaterThan(0);
    });

    it('follows the Phone column of the preferences, and nothing is queued without a phone', async () => {
      const { user, phone } = await phoneUser('technician');
      const prefs = await phone.client.get('/v1/notification-preferences');
      expect(prefs.status).toBe(200);
      const row = prefs.body.data.find((p: { type: string }) => p.type === 'asset.checked_out');
      expect(row).toMatchObject({ push: true });
      const low = prefs.body.data.find((p: { type: string }) => p.type === 'consumable.low_stock');
      if (low) expect(low.push).toBe(false);

      const off = await phone.client.put('/v1/notification-preferences/asset.checked_out', {
        push: false,
      });
      expect(off.status, off.raw).toBe(200);
      expect(off.body.push).toBe(false);
      await notify(user.id);
      expect(await messages(user.id)).toEqual([]);

      // a person without a phone gets no push row either
      const plain = await createUser(app, t, 'technician', 'nophone');
      await notify(plain.id);
      expect(await messages(plain.id)).toEqual([]);
    });

    it('sends at most 100 messages per request to Expo', async () => {
      const { user } = await phoneUser('technician');
      for (let i = 0; i < 150; i++) await notify(user.id);
      await runSend();
      const sizes = expo.sendRequests().map((r) => r.length);
      expect(sizes).toEqual([100, 50]);
      expect((await messages(user.id)).every((m) => m.status === 'sent')).toBe(true);
    });

    it('retries what Expo could not take, later; a single 5xx is retried in the same run', async () => {
      const { user } = await phoneUser('technician');
      await notify(user.id);
      expo.failNext = { status: 503, count: 1 };
      await runSend();
      expect((await messages(user.id)).map((m) => m.status)).toEqual(['sent']);

      await notify(user.id);
      expo.failNext = { status: 500, count: 3 };
      await runSend();
      const [, waiting] = await messages(user.id);
      expect(waiting).toMatchObject({ status: 'pending', attempts: 1, error: 'expo-unavailable' });
      expect(new Date(waiting!.next_attempt_at).getTime()).toBeGreaterThan(Date.now());

      // its time comes: the next run sends it
      await ownerTenantSql(
        t.tenantId,
        `update app.push_message set next_attempt_at = now() where id = $1`,
        [waiting!.id],
      );
      await runSend();
      expect((await messages(user.id)).map((m) => m.status)).toEqual(['sent', 'sent']);
    }, 30_000);

    it('a ticket DeviceNotRegistered removes the phone at once', async () => {
      const { user, token } = await phoneUser('technician');
      expo.gone(token);
      await notify(user.id);
      await runSend();
      expect(await devices(t.tenantId, user.id)).toEqual([]);
      expect((await messages(user.id)).map((m) => [m.status, m.error])).toEqual([
        ['failed', 'DeviceNotRegistered'],
      ]);
      expect((await pushLog(user.id)).at(-1)).toEqual({
        status: 'failed',
        reason: 'DeviceNotRegistered',
      });
    });

    it('a receipt DeviceNotRegistered removes the phone; answered tickets are forgotten', async () => {
      const { user, token } = await phoneUser('technician');
      await notify(user.id);
      await runSend();
      expo.goneLater.add(token);
      // Expo's receipts are read some 15 minutes after the send
      await ownerTenantSql(
        t.tenantId,
        `update app.push_ticket set created_at = now() - interval '20 minutes'`,
      );
      await runReceipts();
      const asked = expo.requests.filter((r) => r.path.endsWith('/getReceipts'));
      expect(asked.length).toBeGreaterThan(0);
      expect(await devices(t.tenantId, user.id)).toEqual([]);
      // every ticket Expo answered for is forgotten (tickets it has no receipt for yet wait for the next run)
      const left = await ownerTenantSql(
        t.tenantId,
        `select ticket_id from app.push_ticket where created_at < now() - interval '15 minutes'`,
      );
      const answered = new Set(expo.tickets.keys());
      expect(answered.size).toBeGreaterThan(0);
      expect(left.rows.filter((r: { ticket_id: string }) => answered.has(r.ticket_id))).toEqual([]);
    });
  });

  describe('the token goes with the sign-in', () => {
    it('sign-out', async () => {
      const { user, phone } = await phoneUser('viewer');
      expect((await phone.client.post('/v1/auth/logout')).status).toBe(204);
      expect(await devices(t.tenantId, user.id)).toEqual([]);
    });

    it('revocation of the phone sign-in by the person or an Administrator', async () => {
      const a = await phoneUser('viewer');
      const browser = new Client(app);
      expect((await browser.login(a.user.email, a.user.password)).status).toBe(200);
      expect((await browser.del(`/v1/auth/sessions/${a.phone.sessionId}`)).status).toBe(204);
      expect(await devices(t.tenantId, a.user.id)).toEqual([]);

      const b = await phoneUser('viewer');
      expect(
        (await t.admin.del(`/v1/users/${b.user.id}/sessions/${b.phone.sessionId}`)).status,
      ).toBe(204);
      expect(await devices(t.tenantId, b.user.id)).toEqual([]);
    });

    it('a new sign-in on the same phone replaces the old one and its token', async () => {
      const { user, phone } = await phoneUser('viewer');
      await mobileSignIn(app, user.email, user.password, { deviceId: phone.deviceId });
      expect(await devices(t.tenantId, user.id)).toEqual([]);
    });

    it("an erased person's phones and push rows are deleted", async () => {
      const { user } = await phoneUser('viewer');
      await notify(user.id);
      const retention = newPool(env.retentionUrl!, 2);
      try {
        await erasePerson(
          { retention, storage: new FakeStorageAdapter() },
          { slug: t.slug, who: user.email, confirm: user.email, actor: { subject: 'test' } },
        );
      } finally {
        await retention.onModuleDestroy();
      }
      expect(await devices(t.tenantId, user.id)).toEqual([]);
      expect(await messages(user.id)).toEqual([]);
    });
  });
});

describe.skipIf(!dbEnabled)(`push notifications switched off (${mode})`, () => {
  const tenancy = newTenancy();
  let app: App;
  let t: TenantFixture;

  beforeAll(async () => {
    ({ app } = await startRegistryApp());
    t = await createTenant(app, tenancy, 'nopush');
  });
  afterAll(async () => {
    await app.close();
    await tenancy.onModuleDestroy();
    expect(contractViolations()).toEqual([]);
  });

  it('PUSH_ENABLED unset: the phone is told push is not available and cannot register', async () => {
    const user = await createUser(app, t, 'viewer', 'off');
    const phone = await mobileSignIn(app, user.email, user.password);
    const status = await phone.client.get('/v1/auth/push-device');
    expect(status.body).toMatchObject({ available: false, registered: false });
    const res = await phone.client.put('/v1/auth/push-device', {
      token: FakeExpoPush.newToken(),
      platform: 'android',
    });
    expect(res.status).toBe(409);
  });
});
