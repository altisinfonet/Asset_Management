import 'reflect-metadata';
import pino from 'pino';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { uuidv7 } from '../../src/ids/uuidv7.js';
import { JobHandlerRegistry } from '../../src/jobs/index.js';
import { ChannelDispatcher } from '../../src/notifications/channels/dispatcher.js';
import { OutboxRelay, OutboxSubscribers } from '../../src/outbox/index.js';
import { TenancyService } from '../../src/tenancy/index.js';
import { dbEnabled } from '../auth/support.js';
import { E2E_JOBS_SCHEMA } from '../support/jobs-schema.js';
import { env, mode, rawTenantTx, withClient } from '../support/db.js';
import {
  type App,
  type Json,
  type TenantFixture,
  auditRows,
  contractViolations,
  createTenant,
  newTenancy,
  ownerTenantSql,
  startRegistryApp,
  testPorts,
} from '../lifecycle/support.js';
import {
  type FakeChannelApp,
  newToken,
  seedChannel,
  startFakeSlack,
  startFakeTeams,
} from './channel-support.js';

const JOB = 'notification_channel.post';
const BODY = JSON.stringify({ text: 'CB-014 overdue' });

/**
 * ED-108: posting to Slack and Teams end to end. The post job is played as the worker plays it, local fakes answer
 * 200, 202, 404, 429 or 500. Covers: success, retries and the wait a 429 asks for, dead, the pause and its notice,
 * cancelled posts, the sweep, tenant isolation, and that the link is nowhere but encrypted in its column.
 */
describe.skipIf(!dbEnabled)(`Slack and Teams posts (${mode})`, { timeout: 120_000 }, () => {
  const tenancy = newTenancy();
  let app: App;
  let runtime: TenancyService;
  let dispatcher: ChannelDispatcher;
  let slack: FakeChannelApp;
  let teams: FakeChannelApp;
  let t: TenantFixture;
  let other: TenantFixture;
  /** Every secret part of a seeded link. */
  const tokens: string[] = [];
  /** Every job queued, with its options. */
  const queued: Array<{ name: string; payload: Record<string, unknown>; opts?: Json }> = [];
  /** Everything the process wrote to stdout and stderr (pino writes its lines there). */
  const written: string[] = [];
  const stdout = process.stdout.write;
  const stderr = process.stderr.write;

  const capture = ((chunk: unknown, encoding?: unknown, cb?: unknown) => {
    written.push(String(chunk));
    const done = typeof encoding === 'function' ? encoding : cb;
    if (typeof done === 'function') done();
    return true;
  }) as typeof process.stdout.write;

  beforeAll(async () => {
    slack = await startFakeSlack();
    teams = await startFakeTeams();
    process.stdout.write = capture;
    process.stderr.write = capture;
    ({ app } = await startRegistryApp({
      OUTBOUND_PRIVATE_ALLOWLIST: [slack, teams].map((f) => new URL(f.base).host).join(','),
      WEBHOOK_RETRY_BASE_SECONDS: '0',
      CHANNEL_MAX_ATTEMPTS: '3',
      CHANNEL_PAUSE_AFTER_FAILURES: '4',
      WEBHOOK_TIMEOUT_MS: '1000',
      LOG_LEVEL: 'trace',
    }));
    const enqueue = testPorts.jobs.enqueue.bind(testPorts.jobs);
    testPorts.jobs.enqueue = (name, payload, opts) => {
      // without the transaction handle
      const { tx: _tx, ...rest } = (opts ?? {}) as Json;
      queued.push({ name, payload, opts: rest });
      return enqueue(name, payload, opts);
    };
    runtime = app.get(TenancyService, { strict: false });
    dispatcher = app.get(ChannelDispatcher, { strict: false });
    t = await createTenant(app, tenancy, 'chan');
    other = await createTenant(app, tenancy, 'chanx');
  });
  afterAll(async () => {
    await app.close();
    await tenancy.onModuleDestroy();
    await slack.close();
    await teams.close();
    process.stdout.write = stdout;
    process.stderr.write = stderr;
    expect(contractViolations()).toEqual([]);
  });
  afterEach(() => {
    testPorts.jobs.jobs.length = 0;
  });

  /** A channel whose link ends in a token of its own. */
  async function channel(path: string, on: 'slack' | 'teams' = 'slack', tenant = t) {
    const token = newToken();
    tokens.push(token);
    const base = on === 'slack' ? `${slack.base}/services/T0/B0` : `${teams.base}/workflows`;
    const url = `${base}/${path}/${token}`;
    const id = await seedChannel(tenant, { app: on, url, name: `IT ${path}` });
    return { id, url, token, path: new URL(url).pathname };
  }

  const createPost = (channelId: string, dedupeKey: string | null = null, tenant = t) =>
    runtime.withTenantTx({ tenantId: tenant.tenantId }, (tx) =>
      dispatcher.createPost(tx, tenant.tenantId, {
        channelId,
        kind: 'alert',
        type: 'loan.overdue',
        dedupeKey,
        body: BODY,
      }),
    );

  const play = (postId: string, tenantId = t.tenantId) =>
    dispatcher.post(
      { tenantId, postId },
      { tenantId, withTx: (fn) => runtime.withTenantTx({ tenantId }, fn) },
    );

  /** Plays the worker: every queued post job of the tenant until none is left. */
  async function postAll(rounds = 20): Promise<string[]> {
    const outcomes: string[] = [];
    for (let i = 0; i < rounds; i++) {
      const jobs = testPorts.jobs.jobs.filter(
        (j) => j.name === JOB && j.payload.tenantId === t.tenantId,
      );
      if (jobs.length === 0) break;
      for (const j of jobs) testPorts.jobs.jobs.splice(testPorts.jobs.jobs.indexOf(j), 1);
      for (const j of jobs) outcomes.push(await play(String(j.payload.postId)));
    }
    return outcomes;
  }

  const row = async (table: string, id: string): Promise<Json> =>
    (await ownerTenantSql(t.tenantId, `select * from app.${table} where id = $1`, [id])).rows[0];
  const postRow = (id: string) => row('notification_channel_post', id);
  const channelRow = (id: string) => row('notification_channel', id);

  async function addItem(channelId: string): Promise<string> {
    const id = uuidv7();
    await ownerTenantSql(
      t.tenantId,
      `insert into app.notification_channel_item (id, tenant_id, channel_id, type, vars, dedupe_key)
       values ($1, $2, $3, 'license.expiring', '{"name":"Office"}', $4)`,
      [id, t.tenantId, channelId, `item-${id}`],
    );
    return id;
  }

  const relay = () =>
    new OutboxRelay({
      tenancy: runtime,
      tenants: async () => [{ tenantId: t.tenantId }],
      subscribers: app.get(OutboxSubscribers, { strict: false }),
      logger: pino({ level: 'silent' }),
    }).runOnce();

  it('registers the post and sweep handlers', () => {
    const registry = app.get(JobHandlerRegistry, { strict: false });
    expect(registry.get(JOB)).toBeDefined();
    expect(registry.get('notification_channel.sweep')).toBeDefined();
  });

  it('posts the body as it was made, to Slack (200) and to Teams (202)', async () => {
    for (const on of ['slack', 'teams'] as const) {
      const c = await channel('ok', on);
      const post = (await createPost(c.id))!;
      expect(queued.at(-1)).toMatchObject({
        name: JOB,
        payload: { tenantId: t.tenantId, postId: post },
        opts: { singletonKey: `${post}:1` },
      });
      expect(await postAll()).toEqual(['succeeded']);
      const fake = on === 'slack' ? slack : teams;
      expect(fake.received.filter((r) => r.path === c.path).map((r) => r.body)).toEqual([
        JSON.parse(BODY),
      ]);
      expect(await postRow(post)).toMatchObject({
        status: 'succeeded',
        attempt_count: 1,
        response_status: on === 'slack' ? 200 : 202,
        error: null,
      });
      expect(await channelRow(c.id)).toMatchObject({
        last_post_status: 'succeeded',
        consecutive_failures: 0,
      });
    }
  });

  it('makes one post per dedupe key', async () => {
    const c = await channel('ok');
    expect(await createPost(c.id, 'once')).not.toBeNull();
    expect(await createPost(c.id, 'once')).toBeNull();
    expect(testPorts.jobs.jobs).toHaveLength(1);
  });

  it('waits as long as a 429 asks, and does not count it against the channel', async () => {
    const c = await channel('busy');
    const post = (await createPost(c.id))!;
    testPorts.jobs.jobs.length = 0;
    const before = Date.now();
    expect(await play(post)).toBe('retrying');
    expect(queued.at(-1)!.opts).toMatchObject({
      startAfterSeconds: 1,
      singletonKey: `${post}:2`,
    });
    const waiting = await postRow(post);
    expect(waiting.next_attempt_at.getTime()).toBeGreaterThanOrEqual(before + 500);
    expect(await channelRow(c.id)).toMatchObject({ consecutive_failures: 0, status: 'active' });
    expect(await postAll()).toEqual(['succeeded']);
    expect(await channelRow(c.id)).toMatchObject({ consecutive_failures: 0, status: 'active' });
  });

  it('a burst answered with 429 loses no post and pauses nothing', async () => {
    const c = await channel('flood');
    const posts: string[] = [];
    for (let i = 0; i < 8; i++) posts.push((await createPost(c.id))!);
    const outcomes = await postAll();
    expect(outcomes).toEqual([...Array(8).fill('retrying'), ...Array(8).fill('succeeded')]);
    for (const post of posts) expect((await postRow(post)).status).toBe('succeeded');
    expect(await channelRow(c.id)).toMatchObject({ consecutive_failures: 0, status: 'active' });
  });

  it('a long rate limit does not use up the attempts of a post', async () => {
    const c = await channel('storm');
    const post = (await createPost(c.id))!;
    expect(await postAll()).toEqual([...Array(5).fill('retrying'), 'succeeded']);
    expect(await postRow(post)).toMatchObject({ status: 'succeeded', attempt_count: 6 });
    expect(await channelRow(c.id)).toMatchObject({ consecutive_failures: 0, status: 'active' });
  });

  it('a post still rate limited at the last attempt dies and counts as a failure', async () => {
    const c = await channel('flood');
    const post = (await createPost(c.id))!;
    await ownerTenantSql(
      t.tenantId,
      `update app.notification_channel_post set attempt_count = 19 where id = $1`,
      [post],
    );
    expect(await postAll()).toEqual(['dead']);
    expect(await postRow(post)).toMatchObject({ status: 'dead', attempt_count: 20 });
    // nothing was delivered since the post was made
    expect(await channelRow(c.id)).toMatchObject({
      status: 'paused',
      paused_reason: 'failures',
      consecutive_failures: 1,
    });
  });

  it('does not send a queued post once the plan no longer includes the alerts', async () => {
    const free = await createTenant(app, tenancy, 'chanfree', { plan: 'free' });
    const c = await channel('ok', 'slack', free);
    const post = (await createPost(c.id, null, free))!;
    expect(await play(post, free.tenantId)).toBe('cancelled');
    expect(slack.received.filter((r) => r.path === c.path)).toEqual([]);
    const res = await ownerTenantSql(
      free.tenantId,
      `select * from app.notification_channel_post where id = $1`,
      [post],
    );
    expect(res.rows[0]).toMatchObject({
      status: 'cancelled',
      next_attempt_at: null,
      error: 'The plan no longer includes Slack and Teams alerts.',
    });
  });

  it('retries, then dead; with nothing delivered the channel pauses and the administrators are told', async () => {
    const c = await channel('fail');
    const item = await addItem(c.id);
    const post = (await createPost(c.id))!;
    expect(await postAll()).toEqual(['retrying', 'retrying', 'dead']);
    const dead = await postRow(post);
    expect(dead).toMatchObject({ status: 'dead', attempt_count: 3, response_status: 500 });
    expect(dead.error).toContain(`…${c.token.slice(-4)}`);
    expect(dead.error).not.toContain(c.token);
    expect(await channelRow(c.id)).toMatchObject({
      status: 'paused',
      paused_reason: 'failures',
      consecutive_failures: 3,
      last_post_status: 'failed',
      last_error: dead.error,
    });
    expect(await row('notification_channel_item', item)).toBeUndefined();
    const audit = await auditRows(t.tenantId, `entity_id = '${c.id}'`);
    expect(audit.map((a) => a.action)).toEqual(['notification_channel.paused']);
    expect(audit[0]!.diff!.meta).toEqual({ automatic: true, consecutive_failures: 3 });

    await relay();
    const bell = await t.admin.get('/v1/notifications');
    const notice = (bell.body.data as Json[]).find((n) => n.type === 'notification_channel.paused');
    expect(notice).toMatchObject({ title: 'Channel paused: IT fail' });
    expect(bell.raw).not.toContain(c.token);
  });

  it('a link that is gone is not tried again', async () => {
    const c = await channel('gone');
    const post = (await createPost(c.id))!;
    expect(await postAll()).toEqual(['dead']);
    expect(await postRow(post)).toMatchObject({ attempt_count: 1, response_status: 404 });
    expect((await postRow(post)).error).toContain('(no_service)');
    expect(await channelRow(c.id)).toMatchObject({ status: 'paused', paused_reason: 'failures' });
  });

  it('pauses after enough failed attempts in a row, also when something was delivered in between posts', async () => {
    const c = await channel('fail');
    const first = (await createPost(c.id))!;
    const second = (await createPost(c.id))!;
    // delivered since both posts were made: a dead post alone does not pause
    await ownerTenantSql(
      t.tenantId,
      `update app.notification_channel set last_success_at = now() where id = $1`,
      [c.id],
    );
    testPorts.jobs.jobs.length = 0;
    for (let i = 0; i < 3; i++) await play(first);
    expect((await postRow(first)).status).toBe('dead');
    expect(await channelRow(c.id)).toMatchObject({ status: 'active', consecutive_failures: 3 });
    expect(await play(second)).toBe('retrying');
    expect(await channelRow(c.id)).toMatchObject({ status: 'paused', consecutive_failures: 4 });
    expect(await play(second)).toBe('cancelled');
  });

  it("cancels a post of a paused channel, and does not see another organisation's post", async () => {
    const c = await channel('ok');
    const post = (await createPost(c.id))!;
    await ownerTenantSql(
      t.tenantId,
      `update app.notification_channel set status = 'paused', paused_reason = 'manual', paused_at = now()
        where id = $1`,
      [c.id],
    );
    expect(await play(post)).toBe('cancelled');
    expect(slack.received.filter((r) => r.path === c.path)).toEqual([]);
    expect(await postRow(post)).toMatchObject({ status: 'cancelled', next_attempt_at: null });

    const theirs = await channel('ok', 'slack', other);
    const theirPost = (await createPost(theirs.id, null, other))!;
    expect(await play(theirPost, t.tenantId)).toBe('nothing');
    expect(slack.received.filter((r) => r.path === theirs.path)).toEqual([]);
  });

  it('the sweep queues lost attempts, cancels for paused channels and removes what is old', async () => {
    const live = await channel('ok');
    const paused = await channel('ok');
    const lost = (await createPost(live.id))!;
    const waiting = (await createPost(paused.id))!;
    const old = (await createPost(live.id))!;
    const oldItem = await addItem(live.id);
    const newItem = await addItem(live.id);
    const sql = (text: string, id: string) => ownerTenantSql(t.tenantId, text, [id]);
    await sql(
      `update app.notification_channel_post set next_attempt_at = now() - interval '2 minutes' where id = $1`,
      lost,
    );
    await sql(
      `update app.notification_channel set status = 'paused', paused_reason = 'manual', paused_at = now()
        where id = $1`,
      paused.id,
    );
    await sql(
      `update app.notification_channel_post set status = 'succeeded', created_at = now() - interval '31 days'
        where id = $1`,
      old,
    );
    await sql(
      `update app.notification_channel_item set summarised_at = now() - interval '31 days' where id = $1`,
      oldItem,
    );
    testPorts.jobs.jobs.length = 0;
    await runtime.withTenantTx({ tenantId: t.tenantId }, (tx) =>
      dispatcher.sweep({ tenantId: t.tenantId }, { tx }),
    );
    const again = testPorts.jobs.jobs.map((j) => j.payload.postId);
    expect(again).toContain(lost);
    expect(again).not.toContain(waiting);
    expect((await postRow(waiting)).status).toBe('cancelled');
    expect(await postRow(old)).toBeUndefined();
    expect(await row('notification_channel_item', oldItem)).toBeUndefined();
    expect(await row('notification_channel_item', newItem)).toBeDefined();
  });

  it('the runtime role may update and delete items and posts, of its own organisation only', async () => {
    const c = await channel('ok');
    const post = (await createPost(c.id))!;
    const item = await addItem(c.id);
    const run = (tenantId: string, sql: string, id: string) =>
      withClient(env.databaseUrl!, (client) =>
        rawTenantTx(client, tenantId, () => client.query(sql, [id])),
      ).then((r) => r.rowCount);
    for (const [table, id] of [
      ['notification_channel_post', post],
      ['notification_channel_item', item],
    ] as const) {
      const update = `update app.${table} set updated_at = now() where id = $1`;
      const remove = `delete from app.${table} where id = $1`;
      expect(await run(other.tenantId, update, id), table).toBe(0);
      expect(await run(other.tenantId, remove, id), table).toBe(0);
      expect(await run(t.tenantId, update, id), table).toBe(1);
      expect(await run(t.tenantId, remove, id), table).toBe(1);
    }
  });

  it('never writes the link anywhere but encrypted in its column', async () => {
    // a transport failure too: nothing listens there any more
    const c = await channel('ok');
    const dead = await startFakeSlack();
    await dead.close();
    const token = newToken();
    tokens.push(token);
    const unreachable = await seedChannel(t, {
      app: 'slack',
      url: `${dead.base}/services/T0/B0/x/${token}`,
    });
    await createPost(c.id);
    const lost = (await createPost(unreachable))!;
    await postAll();
    expect((await postRow(lost)).error).toBeTruthy();
    await relay();

    const everything: string[] = [];
    for (const table of [
      'notification_channel',
      'notification_channel_item',
      'notification_channel_post',
      'audit_log',
      'outbox_event',
      'notification',
    ]) {
      for (const tenant of [t, other]) {
        const res = await ownerTenantSql(tenant.tenantId, `select * from app.${table}`);
        for (const r of res.rows as Json[]) {
          const { link_secret, ...rest } = r;
          everything.push(JSON.stringify(rest));
          if (link_secret) everything.push((link_secret as Buffer).toString('utf8'));
        }
      }
    }
    const jobs = await withClient(env.migratorUrl!, (client) =>
      client.query(`select data::text as data from ${E2E_JOBS_SCHEMA}.job`),
    );
    everything.push(JSON.stringify(jobs.rows), JSON.stringify(queued));
    everything.push(JSON.stringify(testPorts.mail.sent));
    // the control: pino's lines were captured
    expect(written.join('')).toContain('"service":"assettracker-api"');
    everything.push(written.join(''));
    const text = everything.join('\n');
    expect(tokens.length).toBeGreaterThan(5);
    for (const secret of tokens) expect(text.includes(secret)).toBe(false);
  });
});
