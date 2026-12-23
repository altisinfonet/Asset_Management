import 'reflect-metadata';
import pino from 'pino';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { JobHandlerRegistry, dailyAtLocalHour } from '../../src/jobs/index.js';
import { LoanAlerts } from '../../src/loaners/loan-alerts.js';
import { CHANNEL_ALERT_TYPES } from '../../src/notifications/channels/catalogue.js';
import { ChannelDispatcher } from '../../src/notifications/channels/dispatcher.js';
import { CHANNEL_SUMMARY_JOB, ChannelRouter } from '../../src/notifications/channels/router.js';
import { OutboxRelay, OutboxSubscribers } from '../../src/outbox/index.js';
import { OUTBOX_PUBLISHER, type OutboxPublisher } from '../../src/ports/index.js';
import { TenancyService } from '../../src/tenancy/index.js';
import { dbEnabled, setTestPlan, type TestPlan } from '../auth/support.js';
import { mode } from '../support/db.js';
import {
  type App,
  type Json,
  type TenantFixture,
  basics,
  contractViolations,
  createTenant,
  inDays,
  keyed,
  newAsset,
  newTenancy,
  ownerTenantSql,
  startRegistryApp,
  testPorts,
  unique,
} from '../lifecycle/support.js';
import { newConsumable } from '../stock/support.js';
import { type FakeChannelApp, newToken, seedChannel, startFakeSlack } from './channel-support.js';

const POST_JOB = 'notification_channel.post';

/**
 * ED-108: which alerts reach a team channel. The real outbox relay runs the real subscriptions, the post job is played
 * as the worker plays it and a local fake is Slack. Covers: the urgent ones at once, the others in the morning summary,
 * once per loan, no names, the channel's types and status, the organisation's rule and plan.
 */
describe.skipIf(!dbEnabled)(`Slack and Teams routing (${mode})`, { timeout: 120_000 }, () => {
  const tenancy = newTenancy();
  let app: App;
  let runtime: TenancyService;
  let outbox: OutboxPublisher;
  let dispatcher: ChannelDispatcher;
  let router: ChannelRouter;
  let slack: FakeChannelApp;

  beforeAll(async () => {
    slack = await startFakeSlack();
    ({ app } = await startRegistryApp({
      OUTBOUND_PRIVATE_ALLOWLIST: new URL(slack.base).host,
      ENTITLEMENTS_CACHE_SECONDS: '0',
    }));
    runtime = app.get(TenancyService, { strict: false });
    outbox = app.get<OutboxPublisher>(OUTBOX_PUBLISHER, { strict: false });
    dispatcher = app.get(ChannelDispatcher, { strict: false });
    router = app.get(ChannelRouter, { strict: false });
  });
  afterAll(async () => {
    await app.close();
    await tenancy.onModuleDestroy();
    await slack.close();
    expect(contractViolations()).toEqual([]);
  });
  afterEach(() => {
    testPorts.jobs.jobs.length = 0;
  });

  const organisation = (plan?: TestPlan) =>
    createTenant(app, tenancy, 'route', plan ? { plan } : {});

  async function channel(t: TenantFixture, types = [...CHANNEL_ALERT_TYPES]) {
    const url = `${slack.base}/services/T0/B0/ok/${newToken()}`;
    const id = await seedChannel(t, { app: 'slack', url, types });
    return { id, path: new URL(url).pathname };
  }

  const relay = (t: TenantFixture) =>
    new OutboxRelay({
      tenancy: runtime,
      tenants: async () => [{ tenantId: t.tenantId }],
      subscribers: app.get(OutboxSubscribers, { strict: false }),
      logger: pino({ level: 'silent' }),
    }).runOnce();

  /** Plays the worker: the queued post jobs. */
  async function postAll(t: TenantFixture): Promise<void> {
    const jobs = testPorts.jobs.jobs.filter(
      (j) => j.name === POST_JOB && j.payload.tenantId === t.tenantId,
    );
    for (const j of jobs) {
      testPorts.jobs.jobs.splice(testPorts.jobs.jobs.indexOf(j), 1);
      await dispatcher.post(
        { tenantId: t.tenantId, postId: j.payload.postId },
        {
          tenantId: t.tenantId,
          withTx: (fn) => runtime.withTenantTx({ tenantId: t.tenantId }, fn),
        },
      );
    }
  }

  /** What a channel was sent, as text. */
  const sent = (c: { path: string }): string[] =>
    slack.received.filter((r) => r.path === c.path).map((r) => JSON.stringify(r.body));

  const rows = async (t: TenantFixture, sql: string, params: unknown[] = []): Promise<Json[]> =>
    (await ownerTenantSql(t.tenantId, sql, params)).rows as Json[];
  const items = (t: TenantFixture, channelId: string) =>
    rows(
      t,
      `select type, summarised_at from app.notification_channel_item where channel_id = $1
        order by created_at, id`,
      [channelId],
    );
  const posts = (t: TenantFixture, channelId: string) =>
    rows(
      t,
      `select kind, type, dedupe_key from app.notification_channel_post where channel_id = $1
        order by created_at, id`,
      [channelId],
    );

  async function publish(
    t: TenantFixture,
    type: string,
    aggregateType: string,
    aggregateId: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    await runtime.withTenantTx({ tenantId: t.tenantId }, (tx) =>
      outbox.publish(tx, { type, aggregateType, aggregateId, payload }),
    );
  }

  /** `CB-014 Chromebook`, lent to Asha Roy (no login) from a pool, two days overdue. */
  async function overdueLoan(t: TenantFixture) {
    const b = await basics(t);
    const pool = (await t.admin.post('/v1/loaner-pools', { name: unique('Cart') })).body as Json;
    const asset = await newAsset(t.admin, b.categoryId, {
      asset_tag: 'CB-014',
      name: 'Chromebook',
    });
    await t.admin.post(`/v1/loaner-pools/${pool.id}/members`, { asset_id: asset.id });
    const person = (await t.admin.post('/v1/people', { display_name: 'Asha Roy' })).body as Json;
    const loan = await t.admin.post(
      `/v1/loaner-pools/${pool.id}/checkout`,
      { person_id: person.id, asset_id: asset.id },
      keyed(),
    );
    expect(loan.status).toBe(201);
    const assignmentId = loan.body.assignment.id as string;
    await ownerTenantSql(
      t.tenantId,
      `update app.assignment set expected_return = $2::date where id = $1`,
      [assignmentId, inDays(-2)],
    );
    return {
      assignmentId,
      event: {
        assignmentId,
        assetId: asset.id,
        personId: person.id as string,
        poolId: pool.id as string,
        daysOverdue: 2,
        alertDate: inDays(0),
      },
    };
  }

  const loanAlerts = (t: TenantFixture, today: string) =>
    runtime.withTenantTx({ tenantId: t.tenantId }, (tx) =>
      app.get(LoanAlerts, { strict: false }).run(
        { tenantId: t.tenantId },
        {
          tenantId: t.tenantId,
          tx,
          jobId: 'test',
          queue: 'loan.alerts',
          retryCount: 0,
          logger: pino({ level: 'silent' }),
        },
        today,
      ),
    );

  async function infectedFile(t: TenantFixture, uploadedBy?: string): Promise<void> {
    const b = await basics(t);
    const asset = await newAsset(t.admin, b.categoryId);
    const res = await t.admin.post('/v1/attachments', {
      entity_type: 'asset',
      entity_id: asset.id,
      kind: 'document',
      filename: 'asha-roy-id.pdf',
      content_type: 'application/pdf',
      size_bytes: 50,
    });
    expect(res.status).toBe(201);
    const id = res.body.attachment.id as string;
    await publish(
      t,
      'attachment.infected',
      'attachment',
      id,
      uploadedBy ? { uploaded_by: uploadedBy } : {},
    );
  }

  async function pausedWebhook(t: TenantFixture): Promise<void> {
    const [hook] = await rows(
      t,
      `insert into app.webhook_endpoint (id, tenant_id, url, events, secret, key_id, status, consecutive_failures,
                                         paused_reason, paused_at)
       values (gen_random_uuid(), $1, $2, array['asset.created'], '\\x00'::bytea, 'k1', 'paused', 50, 'failures', now())
       returning id`,
      [t.tenantId, 'https://hooks.example.com/services/not-shown'],
    );
    await publish(t, 'webhook_endpoint.paused', 'webhook_endpoint', hook!.id, {
      endpointId: hook!.id,
      failures: 50,
    });
  }

  /** Created with nothing on hand: the stock module raises `consumable.low_stock` itself. */
  async function lowStock(t: TenantFixture, name: string): Promise<void> {
    await newConsumable(t.admin, { name, min_qty: 5 });
  }

  async function expiringLicence(t: TenantFixture, name: string): Promise<void> {
    const res = await t.admin.post('/v1/licenses', {
      name,
      seats: 3,
      expiration_date: inDays(10),
    });
    expect(res.status).toBe(201);
    await publish(t, 'license.expiring', 'license', res.body.id, {
      licenseId: res.body.id,
      expiresOn: inDays(10),
      leadDays: 30,
      daysLeft: 10,
    });
  }

  /** The summary job as it runs at `hour`:00 of today (the test organisations are on UTC). */
  const summaryJob = (t: TenantFixture, hour: string) =>
    runtime.withTenantTx({ tenantId: t.tenantId }, (tx) =>
      dailyAtLocalHour(
        CHANNEL_SUMMARY_JOB,
        (payload, ctx, run) => router.summary(payload, ctx, run.today),
        () => new Date(`${inDays(0)}T${hour}:00:00Z`),
      )(
        { tenantId: t.tenantId },
        {
          tenantId: t.tenantId,
          tx,
          jobId: 'test',
          queue: CHANNEL_SUMMARY_JOB,
          retryCount: 0,
          logger: pino({ level: 'silent' }),
        },
      ),
    );

  it('registers the summary handler', () => {
    const registry = app.get(JobHandlerRegistry, { strict: false });
    expect(registry.get(CHANNEL_SUMMARY_JOB)).toBeDefined();
  });

  it('posts an overdue loan at once, once per loan, with the asset tag and no name', async () => {
    const t = await organisation();
    const c = await channel(t);
    const loan = await overdueLoan(t);
    expect(await loanAlerts(t, inDays(0))).toMatchObject({ overdue: 1 });
    await relay(t);
    await postAll(t);
    expect(sent(c)).toHaveLength(1);
    expect(sent(c)[0]).toContain('CB-014');
    expect(sent(c)[0]).not.toContain('Asha');
    expect(sent(c)[0]).not.toContain('Chromebook');

    // the same event delivered again, and the next day's alert for the same loan
    await ownerTenantSql(
      t.tenantId,
      `update app.outbox_event set published_at = null where event_type = 'loan.overdue'`,
    );
    await relay(t);
    expect(await loanAlerts(t, inDays(1))).toMatchObject({ overdue: 1 });
    await relay(t);
    await postAll(t);
    expect(sent(c)).toHaveLength(1);
    expect(await posts(t, c.id)).toEqual([
      { kind: 'alert', type: 'loan.overdue', dedupe_key: `loan.overdue:${loan.assignmentId}` },
    ]);

    // the post of a loan still out outlives the retention of posts, so no later day posts it again
    const sweep = () =>
      runtime.withTenantTx({ tenantId: t.tenantId }, (tx) =>
        dispatcher.sweep({ tenantId: t.tenantId }, { tx }),
      );
    await ownerTenantSql(
      t.tenantId,
      `update app.notification_channel_post set created_at = now() - interval '90 days'`,
    );
    await sweep();
    expect(await posts(t, c.id)).toHaveLength(1);
    await t.admin.post('/v1/loans/return', { codes: ['CB-014'] }, keyed());
    await sweep();
    expect(await posts(t, c.id)).toEqual([]);
  });

  it('posts a loan again at the next daily check when its post was cancelled', async () => {
    const t = await organisation();
    const c = await channel(t);
    const loan = await overdueLoan(t);
    await loanAlerts(t, inDays(0));
    await relay(t);
    expect((await t.admin.post(`/v1/notification-channels/${c.id}/pause`)).status).toBe(200);
    await postAll(t);
    expect(sent(c)).toEqual([]);

    expect((await t.admin.post(`/v1/notification-channels/${c.id}/resume`)).status).toBe(200);
    await loanAlerts(t, inDays(1));
    await relay(t);
    await postAll(t);
    expect(sent(c)).toHaveLength(1);
    expect(
      await rows(
        t,
        `select dedupe_key, status from app.notification_channel_post where channel_id = $1`,
        [c.id],
      ),
    ).toEqual([{ dedupe_key: `loan.overdue:${loan.assignmentId}`, status: 'succeeded' }]);
  });

  it('posts a blocked file and a paused webhook at once, without the file name or the address', async () => {
    const t = await organisation();
    const c = await channel(t);
    await infectedFile(t);
    await pausedWebhook(t);
    await relay(t);
    await postAll(t);
    expect(sent(c)).toHaveLength(2);
    expect(sent(c).join()).toContain('hooks.example.com');
    expect(sent(c).join()).not.toContain('asha-roy');
    expect(sent(c).join()).not.toContain('not-shown');
    expect(await items(t, c.id)).toEqual([]);
  });

  it('keeps the others for the morning: one summary a day, at 08:00 and not before', async () => {
    const t = await organisation();
    const c = await channel(t);
    await lowStock(t, 'Toner 12A');
    await expiringLicence(t, 'Office Suite');
    await relay(t);
    await postAll(t);
    expect(sent(c)).toEqual([]);
    expect((await items(t, c.id)).map((i) => i.type).sort()).toEqual([
      'consumable.low_stock',
      'license.expiring',
    ]);

    await summaryJob(t, '07');
    expect(await posts(t, c.id)).toEqual([]);
    await summaryJob(t, '08');
    await postAll(t);
    expect(sent(c)).toHaveLength(1);
    expect(sent(c)[0]).toContain('Toner 12A');
    expect(sent(c)[0]).toContain('Office Suite');
    expect((await items(t, c.id)).every((i) => i.summarised_at !== null)).toBe(true);

    // the same day again: the job does not run, and a late alert waits for tomorrow
    await lowStock(t, 'Paper A4');
    await relay(t);
    await summaryJob(t, '09');
    const again = await runtime.withTenantTx({ tenantId: t.tenantId }, (tx) =>
      router.summary({ tenantId: t.tenantId }, { tx }, inDays(0)),
    );
    expect(again).toBe(0);
    await postAll(t);
    expect(sent(c)).toHaveLength(1);
    expect((await items(t, c.id)).filter((i) => i.summarised_at === null)).toHaveLength(1);
  });

  it('sends a channel only its own types, and a paused channel neither posts nor items', async () => {
    const t = await organisation();
    const licences = await channel(t, ['license.expiring']);
    const all = await channel(t);
    const paused = await channel(t);
    await ownerTenantSql(
      t.tenantId,
      `update app.notification_channel set status = 'paused', paused_reason = 'manual', paused_at = now()
        where id = $1`,
      [paused.id],
    );
    const loan = await overdueLoan(t);
    await publish(t, 'loan.overdue', 'assignment', loan.assignmentId, loan.event);
    await lowStock(t, 'Toner 12A');
    await relay(t);
    await postAll(t);
    expect(sent(all)).toHaveLength(1);
    expect(sent(licences)).toEqual([]);
    expect(await items(t, licences.id)).toEqual([]);
    expect(await items(t, all.id)).toHaveLength(1);
    expect(await posts(t, paused.id)).toEqual([]);
    expect(await items(t, paused.id)).toEqual([]);
  });

  it('leaves out of the summary what the channel no longer asks for', async () => {
    const t = await organisation();
    const c = await channel(t);
    await lowStock(t, 'Toner 12A');
    await relay(t);
    expect(await items(t, c.id)).toHaveLength(1);
    await ownerTenantSql(
      t.tenantId,
      `update app.notification_channel set types = array['license.expiring'] where id = $1`,
      [c.id],
    );
    await summaryJob(t, '08');
    await postAll(t);
    expect(await posts(t, c.id)).toEqual([]);
    expect(sent(c)).toEqual([]);
    expect((await items(t, c.id)).every((i) => i.summarised_at !== null)).toBe(true);
  });

  it('keeps a type the organisation switched off out of the channels', async () => {
    const t = await organisation();
    const c = await channel(t);
    const loan = await overdueLoan(t);
    const off = await t.admin.put('/v1/notification-rules/loan.overdue', { enabled: false });
    expect(off.status).toBe(200);
    await publish(t, 'loan.overdue', 'assignment', loan.assignmentId, loan.event);
    await relay(t);
    expect(await posts(t, c.id)).toEqual([]);
  });

  it('reaches the channel when no user is a recipient', async () => {
    const t = await organisation();
    const c = await channel(t);
    // no uploader in the event: nobody to tell
    await infectedFile(t);
    await relay(t);
    await postAll(t);
    expect(sent(c)).toHaveLength(1);
    expect(
      await rows(t, `select id from app.notification where type = 'attachment.infected'`),
    ).toEqual([]);
  });

  it('posts nothing on a plan without the feature, and drops what waited', async () => {
    const t = await organisation();
    const c = await channel(t);
    await lowStock(t, 'Toner 12A');
    await relay(t);
    expect(await items(t, c.id)).toHaveLength(1);
    await setTestPlan(t.tenantId, 'free');

    await infectedFile(t);
    await lowStock(t, 'Paper A4');
    await relay(t);
    expect(await posts(t, c.id)).toEqual([]);
    expect(await items(t, c.id)).toHaveLength(1);

    await summaryJob(t, '08');
    expect(await posts(t, c.id)).toEqual([]);
    expect((await items(t, c.id)).every((i) => i.summarised_at !== null)).toBe(true);
    await postAll(t);
    expect(sent(c)).toEqual([]);
  });
});
