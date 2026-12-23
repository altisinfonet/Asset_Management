import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CHANNEL_ALERT_TYPES, MAX_CHANNELS } from '../../src/notifications/channels/catalogue.js';
import { ChannelDispatcher } from '../../src/notifications/channels/dispatcher.js';
import { dbEnabled } from '../auth/support.js';
import { mode } from '../support/db.js';
import {
  type App,
  type Json,
  type TenantFixture,
  auditRows,
  contractViolations,
  createTenant,
  createUser,
  ifMatch,
  newLocation,
  newTenancy,
  ownerTenantSql,
  startRegistryApp,
} from '../lifecycle/support.js';
import {
  type FakeChannelApp,
  newToken,
  seedChannel,
  startFakeSlack,
  startFakeTeams,
} from './channel-support.js';

const BASE = '/v1/notification-channels';

/**
 * ED-108: the channel endpoints. The link is write-only, checked before anything is saved; "Send a test" posts while
 * the request waits; adding, changing, resuming and testing need a paid plan.
 */
describe.skipIf(!dbEnabled)(`Slack and Teams channels API (${mode})`, { timeout: 120_000 }, () => {
  const tenancy = newTenancy();
  let app: App;
  let slack: FakeChannelApp;
  let teams: FakeChannelApp;
  let t: TenantFixture;
  let other: TenantFixture;
  let free: TenantFixture;
  const a = () => t.admin;

  beforeAll(async () => {
    slack = await startFakeSlack();
    teams = await startFakeTeams();
    ({ app } = await startRegistryApp({
      OUTBOUND_PRIVATE_ALLOWLIST: [slack, teams].map((f) => new URL(f.base).host).join(','),
      WEBHOOK_TIMEOUT_MS: '1000',
    }));
    // the real hosts of Slack and Teams resolve to a public address here: nothing is ever sent to them
    const dispatcher = app.get(ChannelDispatcher, { strict: false });
    (dispatcher as unknown as { deps: { resolve: unknown } }).deps.resolve = (
      _host: string,
      _options: unknown,
      done: (err: null, list: Array<{ address: string; family: number }>) => void,
    ) => done(null, [{ address: '93.184.216.34', family: 4 }]);
    t = await createTenant(app, tenancy, 'chan');
    other = await createTenant(app, tenancy, 'chanb');
    free = await createTenant(app, tenancy, 'chanfree', { plan: 'free' });
  });
  afterAll(async () => {
    await app?.close();
    await tenancy.onModuleDestroy();
    await slack?.close();
    await teams?.close();
    expect(contractViolations()).toEqual([]);
  });

  const okLink = (token = newToken()) => `${slack.base}/services/T0/B0/ok${token}`;
  const count = async (tenant: TenantFixture) =>
    (await tenant.admin.get(BASE)).body.data.length as number;

  async function add(url = okLink(), extra: Json = {}) {
    const res = await a().post(BASE, { name: 'IT alerts', app: 'slack', url, ...extra });
    expect(res.status, res.raw).toBe(201);
    return res;
  }

  it('saves a channel and never shows its link again', async () => {
    const token = newToken();
    const url = okLink(token);
    const created = await add(url);
    const id = created.body.id as string;
    expect(created.headers.location).toBe(`${BASE}/${id}`);
    expect(created.body.link_hint).toBe(`…${url.slice(-4)}`);
    expect(created.body.types).toEqual([...CHANNEL_ALERT_TYPES]);
    expect(created.body.status).toBe('active');

    const answers = [created.raw];
    const list = await a().get(BASE);
    expect(list.status).toBe(200);
    const got = await a().get(`${BASE}/${id}`);
    expect(got.status).toBe(200);
    const renamed = await a().patch(
      `${BASE}/${id}`,
      { name: 'Renamed' },
      ifMatch(got.headers.etag),
    );
    expect(renamed.status, renamed.raw).toBe(200);
    expect(renamed.body.name).toBe('Renamed');
    const paused = await a().post(`${BASE}/${id}/pause`);
    expect(paused.status, paused.raw).toBe(200);
    expect(paused.body).toMatchObject({ status: 'paused', paused_reason: 'manual' });
    const resumed = await a().post(`${BASE}/${id}/resume`);
    expect(resumed.status, resumed.raw).toBe(200);
    expect(resumed.body).toMatchObject({ status: 'active', paused_reason: null });

    // a PATCH of the name alone kept the link
    const tested = await a().post(`${BASE}/${id}/test`);
    expect(tested.status, tested.raw).toBe(200);
    expect(tested.body).toMatchObject({ ok: true, status: 200 });
    expect(slack.received.at(-1)?.path).toBe(new URL(url).pathname);
    answers.push(list.raw, got.raw, renamed.raw, paused.raw, resumed.raw, tested.raw);
    for (const raw of answers) expect(raw).not.toContain(token);

    const gone = await a().del(
      `${BASE}/${id}`,
      undefined,
      ifMatch((await a().get(`${BASE}/${id}`)).headers.etag),
    );
    expect(gone.status, gone.raw).toBe(204);
    expect((await a().get(`${BASE}/${id}`)).status).toBe(404);

    const rows = await auditRows(t.tenantId, `entity_id = '${id}'`);
    expect(rows.map((r: Json) => r.action).sort()).toEqual(
      ['created', 'deleted', 'paused', 'resumed', 'tested', 'updated'].map(
        (v) => `notification_channel.${v}`,
      ),
    );
    expect(JSON.stringify(rows)).not.toContain(token);
  });

  it('a manual pause drops what waited for the morning summary', async () => {
    const id = await seedChannel(t, { app: 'slack', url: okLink() });
    await ownerTenantSql(
      t.tenantId,
      `insert into app.notification_channel_item (id, tenant_id, channel_id, type, vars, dedupe_key)
       values (gen_random_uuid(), $1, $2, 'license.expiring', '{"name":"Office"}', 'waiting')`,
      [t.tenantId, id],
    );
    const paused = await a().post(`${BASE}/${id}/pause`);
    expect(paused.status, paused.raw).toBe(200);
    const left = await ownerTenantSql(
      t.tenantId,
      `select id from app.notification_channel_item where channel_id = $1`,
      [id],
    );
    expect(left.rows).toEqual([]);
  });

  it('replaces a link: the health starts over and the audit says only that it changed', async () => {
    const created = await add();
    const id = created.body.id as string;
    await ownerTenantSql(
      t.tenantId,
      `update app.notification_channel
          set consecutive_failures = 3, failing_since = now(), last_error = 'x', last_post_at = now(),
              last_post_status = 'failed' where id = $1`,
      [id],
    );
    const token = newToken();
    const got = await a().get(`${BASE}/${id}`);
    const res = await a().patch(`${BASE}/${id}`, { url: okLink(token) }, ifMatch(got.headers.etag));
    expect(res.status, res.raw).toBe(200);
    expect(res.body).toMatchObject({
      link_hint: `…${token.slice(-4)}`,
      consecutive_failures: 0,
      failing_since: null,
      last_error: null,
      last_post_status: null,
    });
    expect(res.raw).not.toContain(token);
    const rows = await auditRows(
      t.tenantId,
      `entity_id = '${id}' and action = 'notification_channel.updated'`,
    );
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).toContain('link_changed');
    expect(JSON.stringify(rows)).not.toContain(token);
  });

  it('tests a link before it is saved, and a failed test counts for nothing', async () => {
    const before = await count(t);
    const good = await a().post(`${BASE}/test`, { app: 'slack', url: okLink() });
    expect(good.status, good.raw).toBe(200);
    expect(good.body).toMatchObject({ ok: true, status: 200 });
    expect(JSON.stringify(slack.received.at(-1)?.body)).toContain(
      'Axemtra is connected to this channel',
    );
    const card = await a().post(`${BASE}/test`, {
      app: 'teams',
      url: `${teams.base}/workflows/ok${newToken()}`,
    });
    expect(card.body).toMatchObject({ ok: true, status: 202 });

    const token = newToken();
    const bad = await a().post(`${BASE}/test`, {
      app: 'slack',
      url: `${slack.base}/services/T0/B0/gone${token}`,
    });
    expect(bad.status, bad.raw).toBe(200);
    expect(bad.body).toMatchObject({ ok: false, status: 404 });
    expect(bad.raw).not.toContain(token);
    expect(await count(t)).toBe(before);

    const saved = await add(`${slack.base}/services/T0/B0/gone${newToken()}`);
    const failed = await a().post(`${BASE}/${saved.body.id}/test`);
    expect(failed.body).toMatchObject({ ok: false, status: 404 });
    const after = await a().get(`${BASE}/${saved.body.id}`);
    expect(after.body).toMatchObject({ consecutive_failures: 0, status: 'active' });
  });

  it('refuses a link it cannot use before anything is saved', async () => {
    const before = await count(t);
    const cases = [
      ['teams', 'https://outlook.office.com/webhook/abc/IncomingWebhook/def', 'retired-connector'],
      ['teams', 'https://acme.webhook.office.com/webhookb2/abc', 'retired-connector'],
      // pasted with a line break: dropped, then judged like any other
      ['teams', ' https://acme.webhook.office.com/webhookb2/abc \n', 'retired-connector'],
      ['teams', 'https://hooks.slack.com/services/T0/B0/x', 'wrong-app'],
      ['teams', 'https://hooks.slack.com/services/T0/B0/x\n', 'wrong-app'],
      ['slack', 'http://hooks.slack.com/services/T0/B0/x', 'https-required'],
      ['slack', 'not a link at all', 'invalid'],
    ] as const;
    for (const [appName, url, code] of cases) {
      for (const [path, body] of [
        [BASE, { name: 'x', app: appName, url }],
        [`${BASE}/test`, { app: appName, url }],
      ] as const) {
        const res = await a().post(path, body);
        expect(res.status, `${code} ${res.raw}`).toBe(422);
        expect(res.body.errors).toEqual([expect.objectContaining({ pointer: '/url', code })]);
      }
    }
    const types = await a().post(BASE, {
      name: 'x',
      app: 'slack',
      url: okLink(),
      types: ['asset.checked_out'],
    });
    expect(types.status).toBe(422);
    expect(types.body.errors[0].pointer).toBe('/types/0');
    expect(await count(t)).toBe(before);
  });

  it('drops the spaces and line breaks around a pasted link', async () => {
    const url = okLink();
    const created = await add(`  ${url} \r\n`);
    expect(created.body.link_hint).toBe(`…${url.slice(-4)}`);
    const tested = await a().post(`${BASE}/${created.body.id}/test`);
    expect(tested.body.ok).toBe(true);
    expect(slack.received.at(-1)?.path).toBe(new URL(url).pathname);
  });

  it(`keeps at most ${MAX_CHANNELS} channels`, async () => {
    const full = await createTenant(app, tenancy, 'chanfull');
    for (let i = 0; i < MAX_CHANNELS; i++) await seedChannel(full, { app: 'slack', url: okLink() });
    const res = await full.admin.post(BASE, { name: 'One more', app: 'slack', url: okLink() });
    expect(res.status, res.raw).toBe(409);
    expect(await count(full)).toBe(MAX_CHANNELS);
  });

  it('on a plan without the alerts, lists, pauses and deletes, and refuses the rest', async () => {
    const id = await seedChannel(free, { app: 'slack', url: okLink() });
    const list = await free.admin.get(BASE);
    expect(list.status).toBe(200);
    expect(list.body.data).toHaveLength(1);
    const got = await free.admin.get(`${BASE}/${id}`);
    expect(got.status).toBe(200);
    const paused = await free.admin.post(`${BASE}/${id}/pause`);
    expect(paused.status, paused.raw).toBe(200);
    const sent = slack.received.length;
    const refused = [
      await free.admin.post(BASE, { name: 'x', app: 'slack', url: okLink() }),
      await free.admin.patch(`${BASE}/${id}`, { name: 'y' }, ifMatch(paused.headers.etag)),
      await free.admin.post(`${BASE}/${id}/resume`),
      await free.admin.post(`${BASE}/${id}/test`),
      await free.admin.post(`${BASE}/test`, { app: 'slack', url: okLink() }),
    ];
    for (const res of refused) {
      expect(res.status, res.raw).toBe(403);
      expect(res.body).toMatchObject({ code: 'plan-feature', feature: 'chat_alerts' });
    }
    expect(slack.received.length).toBe(sent);
    const gone = await free.admin.del(`${BASE}/${id}`, undefined, ifMatch(paused.headers.etag));
    expect(gone.status, gone.raw).toBe(204);
    expect((await free.admin.get('/v1/plan')).body.features.chat_alerts).toBe(false);
  });

  it('needs notification:manage for the whole organisation', async () => {
    const id = await seedChannel(t, { app: 'slack', url: okLink() });
    const viewer = (await createUser(app, t, 'viewer')).client;
    const site = await newLocation(a(), { kind: 'site' });
    const scoped = await createUser(app, t, 'viewer', 'scoped');
    const user = await a().get(`/v1/users/${scoped.id}`);
    const granted = await a().post(
      `/v1/users/${scoped.id}/role-assignments`,
      { role_id: t.roles.tenant_admin, scope_type: 'location', location_id: site.id },
      ifMatch(user.headers.etag),
    );
    expect(granted.status, granted.raw).toBe(201);
    // a new role ends the person's sessions
    await scoped.client.login(scoped.email, scoped.password);
    for (const client of [viewer, scoped.client]) {
      for (const res of [
        await client.get(BASE),
        await client.get(`${BASE}/${id}`),
        await client.post(BASE, { name: 'x', app: 'slack', url: okLink() }),
        await client.post(`${BASE}/test`, { app: 'slack', url: okLink() }),
        await client.post(`${BASE}/${id}/test`),
      ]) {
        expect(res.status, res.raw).toBe(403);
        expect(res.body.code).toBe('forbidden');
      }
    }
  });

  it("does not know another organisation's channel", async () => {
    const id = await seedChannel(other, { app: 'slack', url: okLink() });
    for (const res of [
      await a().get(`${BASE}/${id}`),
      await a().patch(`${BASE}/${id}`, { name: 'y' }, ifMatch('W/"1"')),
      await a().patch(`${BASE}/${id}`, { url: okLink() }, ifMatch('W/"1"')),
      await a().del(`${BASE}/${id}`, undefined, ifMatch('W/"1"')),
      await a().post(`${BASE}/${id}/pause`),
      await a().post(`${BASE}/${id}/resume`),
      await a().post(`${BASE}/${id}/test`),
    ])
      expect(res.status, res.raw).toBe(404);
    expect(await count(other)).toBe(1);
  });
});
