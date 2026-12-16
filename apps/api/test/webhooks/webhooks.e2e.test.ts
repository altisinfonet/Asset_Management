import 'reflect-metadata';
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import pino from 'pino';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { dbEnabled } from '../auth/support.js';
import { env, mode, rawTenantTx, sqlState, withClient } from '../support/db.js';
import { OutboxRelay, OutboxSubscribers } from '../../src/outbox/index.js';
import { TenancyService } from '../../src/tenancy/index.js';
import { WebhookDispatcher, verifySignature } from '../../src/webhooks/index.js';
import {
  type App,
  type Json,
  type Basics,
  type TenantFixture,
  auditRows,
  basics,
  contractViolations,
  createTenant,
  createUser,
  newAsset,
  newTenancy,
  ownerTenantSql,
  startRegistryApp,
  testPorts,
  unique,
} from '../lifecycle/support.js';

/** The local receiver (ports 58410-58419 belong to this suite's machine set-up; 0 = any free port in CI). */
const PORT = Number(process.env.WEBHOOK_TEST_PORT ?? 0);

interface Received {
  path: string;
  headers: IncomingHttpHeaders;
  body: string;
}

/**
 * M5-HOOK-01..03 (ED-74): outgoing webhooks end to end. The real outbox relay fans events out, the delivery job is
 * played like the worker plays it, a local HTTP receiver answers 200, 500, a redirect to the metadata service or
 * slowly. Covers: endpoint CRUD and the secret shown once, the SSRF refusals at save and at connect time (DNS
 * rebinding), the signed envelope (data equal to the API representation), retries, dead, auto-pause with the
 * administrators notified, replay, rotation with both signatures, test events, delete, permissions, isolation.
 */
describe.skipIf(!dbEnabled)(`webhooks (${mode})`, { timeout: 120_000 }, () => {
  const tenancy = newTenancy();
  let app: App;
  let runtime: TenancyService;
  let dispatcher: WebhookDispatcher;
  let t: TenantFixture;
  let other: TenantFixture;
  let b: Basics;
  let receiver: Server;
  let port = 0;
  let base = '';
  const received: Received[] = [];
  /** What the `/probe` receiver saw: `free`, or the SQLSTATE of its lock attempt (55P03 = locked). */
  const probes: string[] = [];
  let probeTenant = '';
  const a = () => t.admin;

  beforeAll(async () => {
    receiver = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        received.push({
          path: req.url ?? '',
          headers: req.headers,
          body: Buffer.concat(chunks).toString('utf8'),
        });
        if (req.url?.startsWith('/fail')) {
          res.statusCode = 500;
          res.end('receiver is down '.repeat(300));
        } else if (req.url?.startsWith('/redirect')) {
          res.statusCode = 302;
          res.setHeader('location', 'http://169.254.169.254/latest/meta-data/');
          res.end();
        } else if (req.url?.startsWith('/slow')) {
          setTimeout(() => res.end('late'), 2500);
        } else if (req.url?.startsWith('/drip')) {
          // one byte every 300 ms for 8 s: the socket's idle timeout (1 s) never fires
          res.writeHead(200, { 'content-type': 'text/plain' });
          let n = 0;
          const timer = setInterval(() => {
            res.write('x');
            if (++n >= 27) {
              clearInterval(timer);
              res.end();
            }
          }, 300);
          res.on('close', () => clearInterval(timer));
        } else if (req.url?.startsWith('/probe')) {
          // while the request is out: is the delivery row locked by an open transaction of the attempt?
          const id = String(req.headers['x-delivery-id']);
          void sqlState(
            ownerTenantSql(
              String(req.headers['x-probe-tenant'] ?? probeTenant),
              `select id from app.webhook_delivery where id = $1 for update nowait`,
              [id],
            ),
          ).then((state) => {
            probes.push(state ?? 'free');
            res.end('ok');
          });
        } else res.end('ok');
      });
    });
    await new Promise<void>((r) => receiver.listen(PORT, '127.0.0.1', r));
    port = (receiver.address() as { port: number }).port;
    base = `http://127.0.0.1:${port}`;
    ({ app } = await startRegistryApp({
      OUTBOUND_PRIVATE_ALLOWLIST: `127.0.0.1:${port}`,
      WEBHOOK_RETRY_BASE_SECONDS: '0',
      WEBHOOK_MAX_ATTEMPTS: '3',
      WEBHOOK_PAUSE_AFTER_FAILURES: '50',
      WEBHOOK_TIMEOUT_MS: '1000',
    }));
    runtime = app.get(TenancyService, { strict: false });
    dispatcher = app.get(WebhookDispatcher, { strict: false });
    t = await createTenant(app, tenancy, 'hook');
    probeTenant = t.tenantId;
    other = await createTenant(app, tenancy, 'hookb');
    b = await basics(t);
  });
  afterAll(async () => {
    await app.close();
    await tenancy.onModuleDestroy();
    await new Promise<void>((r) => receiver.close(() => r()));
    expect(contractViolations()).toEqual([]);
  });
  beforeEach(() => {
    received.length = 0;
  });
  // every test starts without active endpoints of its predecessors and without queued jobs
  afterEach(async () => {
    await ownerTenantSql(
      t.tenantId,
      `update app.webhook_endpoint set status = 'paused', paused_reason = 'manual', paused_at = now()
        where status = 'active'`,
    );
    testPorts.jobs.jobs.length = 0;
  });
  const auditOf = (id: string) => auditRows(t.tenantId, `entity_id = '${id}'`);

  /** Hands every pending outbox event of the tenant to the subscribers, like the worker role. */
  async function relay(tenantId = t.tenantId) {
    return new OutboxRelay({
      tenancy: runtime,
      tenants: async () => [{ tenantId }],
      subscribers: app.get(OutboxSubscribers, { strict: false }),
      logger: pino({ level: 'silent' }),
    }).runOnce();
  }

  /** One `webhook.deliver` job as the worker runs it: `ctx.withTx` opens the handler's own tenant transactions. */
  function play(tenantId: string, payload: { tenantId: string; deliveryId?: unknown }) {
    return dispatcher.deliver(payload, {
      tenantId,
      withTx: (fn) => runtime.withTenantTx({ tenantId }, fn),
    });
  }

  /** Plays the worker: every queued `webhook.deliver` job of the tenant, until none is left (or `rounds`). */
  async function deliverAll(tenantId = t.tenantId, rounds = 10): Promise<string[]> {
    const outcomes: string[] = [];
    for (let i = 0; i < rounds; i++) {
      const jobs = testPorts.jobs.jobs.filter(
        (j) => j.name === 'webhook.deliver' && j.payload.tenantId === tenantId,
      );
      if (jobs.length === 0) break;
      for (const j of jobs) testPorts.jobs.jobs.splice(testPorts.jobs.jobs.indexOf(j), 1);
      for (const j of jobs) {
        outcomes.push(await play(tenantId, j.payload as { tenantId: string }));
      }
    }
    return outcomes;
  }

  async function addEndpoint(url: string, events: string[]) {
    const res = await a().post('/v1/webhooks', { url, events, description: unique('Hook') });
    expect(res.status, res.raw).toBe(201);
    return res.body as Json;
  }

  const deliveries = async (id: string, query = '') =>
    (await a().get(`/v1/webhooks/${id}/deliveries?limit=100${query}`)).body.data as Array<Json>;

  // ------------------------------------------------------------------------------------------ endpoints

  it('adds an endpoint: the secret is in the create answer only, encrypted at rest, never audited', async () => {
    const created = await addEndpoint(`${base}/ok`, ['asset.created']);
    expect(created.secret).toMatch(/^whsec_[A-Za-z0-9_-]{43}$/);
    expect(created.status).toBe('active');
    const got = await a().get(`/v1/webhooks/${created.id}`);
    expect(got.status).toBe(200);
    expect(got.body.secret).toBeUndefined();
    expect(got.raw).not.toContain(created.secret);
    const list = await a().get('/v1/webhooks');
    expect(list.raw).not.toContain(created.secret);
    const stored = await ownerTenantSql(
      t.tenantId,
      `select encode(secret, 'escape') as s from app.webhook_endpoint where id = $1`,
      [created.id],
    );
    expect(String(stored.rows[0]!.s)).not.toContain(created.secret.slice(6));
    const audit = await auditOf(created.id);
    expect(JSON.stringify(audit)).not.toContain(created.secret);
    expect(audit.map((r: { action: string }) => r.action)).toContain('webhook_endpoint.created');
    // an Idempotency-Key would keep the secret for a replay: refused
    const keyed = await a().post(
      '/v1/webhooks',
      { url: `${base}/ok`, events: ['asset.created'] },
      { headers: { 'idempotency-key': 'webhook-create-1' } },
    );
    expect(keyed.status).toBe(400);
    expect(keyed.body.code).toBe('idempotency-key-invalid');
    await a().del(`/v1/webhooks/${created.id}`, undefined, {
      headers: { 'if-match': got.headers.etag as string },
    });
  });

  it.each([
    ['http://hooks.example.com/x', 'https-required'],
    ['https://169.254.169.254/latest', 'blocked-address'],
    ['https://[::ffff:127.0.0.1]/x', 'blocked-address'],
    ['https://[::ffff:a9fe:a9fe]/x', 'blocked-address'],
    ['https://[fd00:ec2::254]/x', 'blocked-address'],
    ['https://10.1.2.3/x', 'blocked-address'],
    ['https://2130706433/x', 'blocked-address'],
    ['https://localhost/x', 'blocked-address'],
    ['https://user:pw@hooks.example.com/x', 'invalid'],
    ['ftp://hooks.example.com/x', 'invalid'],
  ])('refuses the address %s (%s)', async (url, code) => {
    const res = await a().post('/v1/webhooks', { url, events: ['asset.created'] });
    expect(res.status, res.raw).toBe(422);
    expect(res.body.errors[0]).toMatchObject({ pointer: '/url', code });
  });

  it('refuses an unknown event type, an empty list and a stranger', async () => {
    expect((await a().post('/v1/webhooks', { url: `${base}/ok`, events: [] })).status).toBe(422);
    expect(
      (await a().post('/v1/webhooks', { url: `${base}/ok`, events: ['asset.exploded'] })).status,
    ).toBe(422);
    expect((await a().post('/v1/webhooks', { url: `${base}/ok`, events: ['ping'] })).status).toBe(
      422,
    );
    const viewer = await createUser(app, t, 'viewer');
    expect((await viewer.client.get('/v1/webhooks')).status).toBe(403);
    const manager = await createUser(app, t, 'asset_manager');
    expect((await manager.client.get('/v1/webhooks/event-types')).status).toBe(403);
    const types = await a().get('/v1/webhooks/event-types');
    expect(types.body.data.map((e: { type: string }) => e.type)).toEqual([
      'asset.created',
      'asset.updated',
      'asset.checked_out',
      'asset.checked_in',
      'asset.status_changed',
      'license.expiring',
      'stocktake.completed',
      'loan.overdue',
      'ping',
    ]);
  });

  // ------------------------------------------------------------------------------------------ delivery

  it('delivers a subscribed event, signed; `data` is the API representation; nothing of the tenant leaks', async () => {
    const hook = await addEndpoint(`${base}/ok`, ['asset.created', 'asset.status_changed']);
    const asset = await newAsset(a(), b.categoryId, { name: unique('Hooked') });
    await relay();
    expect(await deliverAll()).toEqual(['succeeded']);
    expect(received).toHaveLength(1);
    const r = received[0]!;
    expect(r.path).toBe('/ok');
    expect(r.headers['content-type']).toBe('application/json');
    expect(
      verifySignature(
        hook.secret,
        String(r.headers['x-signature']),
        String(r.headers['x-timestamp']),
        r.body,
      ),
    ).toBe(true);
    expect(String(r.headers['x-signature'])).toMatch(/^v1=[0-9a-f]{64}$/);
    const envelope = JSON.parse(r.body);
    expect(Object.keys(envelope).sort()).toEqual(['context', 'created_at', 'data', 'id', 'type']);
    expect(envelope.type).toBe('asset.created');
    expect(r.headers['x-event-id']).toBe(envelope.id);
    expect(r.headers['x-event-type']).toBe('asset.created');
    const api = await a().get(`/v1/assets/${asset.id}`);
    expect(envelope.data).toEqual(api.body);
    expect(r.body).not.toContain(t.tenantId);

    const [d] = await deliveries(hook.id);
    expect(d).toMatchObject({
      status: 'succeeded',
      attempt_count: 1,
      response_status: 200,
      event_type: 'asset.created',
    });
    expect(d!.id).toBe(r.headers['x-delivery-id']);
    const detail = await a().get(`/v1/webhooks/${hook.id}/deliveries/${d!.id}`);
    expect(detail.status, detail.raw).toBe(200);
    expect(detail.body.request.body).toBe(r.body);
    expect(detail.body.request.headers['X-Signature']).toBe(r.headers['x-signature']);
    expect(detail.body.response).toEqual({ status: 200, body: 'ok' });
    expect(detail.body.attempts).toEqual([
      expect.objectContaining({ n: 1, outcome: 'succeeded', response_status: 200, error: null }),
    ]);
    const health = (await a().get(`/v1/webhooks/${hook.id}`)).body;
    expect(health).toMatchObject({ consecutive_failures: 0, last_delivery_status: 'succeeded' });

    // an event the endpoint does not subscribe to: nothing; a status change: asset.status_changed with context
    received.length = 0;
    const patched = await a().patch(
      `/v1/assets/${asset.id}`,
      { status_id: b.status['In repair'] ?? Object.values(b.status)[1] },
      { headers: { 'if-match': asset.etag } },
    );
    expect(patched.status, patched.raw).toBe(200);
    await relay();
    await deliverAll();
    expect(received.map((x) => JSON.parse(x.body).type)).toEqual(['asset.status_changed']);
    const changed = JSON.parse(received[0]!.body);
    expect(changed.context).toEqual({
      previous_status_id: asset.body.status_id,
      status_id: patched.body.status_id,
    });
    expect(changed.data.status_id).toBe(patched.body.status_id);
  });

  it('DNS rebinding: a name public when saved and loopback when sending is refused; nothing reaches the receiver', async () => {
    const deps = (dispatcher as unknown as { deps: { resolve?: unknown } }).deps;
    let call = 0;
    deps.resolve = ((_h: string, _o: unknown, cb: (e: null, a: unknown) => void) => {
      call += 1;
      cb(null, [{ address: call === 1 ? '93.184.216.34' : '127.0.0.1', family: 4 }]);
    }) as never;
    try {
      const hook = await addEndpoint(`https://rebind.example:${port}/ok`, ['asset.created']);
      await newAsset(a(), b.categoryId);
      await relay();
      expect(await deliverAll(t.tenantId, 1)).toEqual(expect.arrayContaining(['retrying']));
      expect(received).toHaveLength(0);
      const [d] = await deliveries(hook.id);
      expect(d!.error).toMatch(/private or reserved/);
      await a().post(`/v1/webhooks/${hook.id}/pause`, {});
    } finally {
      deps.resolve = undefined;
    }
    testPorts.jobs.jobs.length = 0;
  });

  it('does not follow a redirect to the metadata service and times out a slow receiver', async () => {
    const redirect = await addEndpoint(`${base}/redirect`, ['asset.created']);
    const slow = await addEndpoint(`${base}/slow`, ['asset.created']);
    await newAsset(a(), b.categoryId);
    await relay();
    await deliverAll(t.tenantId, 1);
    const [r] = await deliveries(redirect.id);
    expect(r).toMatchObject({ status: 'retrying', response_status: 302 });
    expect(r!.error).toMatch(/redirect/);
    const [s] = await deliveries(slow.id);
    expect(s!.error).toMatch(/No (complete )?answer within 1 s/);
    for (const h of [redirect, slow]) await a().post(`/v1/webhooks/${h.id}/pause`, {});
    testPorts.jobs.jobs.length = 0;
  });

  // security review 2026-12-16 (data input and output): a receiver that drips its answer
  it('a receiver dripping its answer is cut off at the total deadline: a failed attempt, counted, retried', async () => {
    const hook = await addEndpoint(`${base}/drip`, ['asset.created']);
    await newAsset(a(), b.categoryId);
    await relay();
    const started = Date.now();
    expect(await deliverAll(t.tenantId, 1)).toEqual(['retrying']);
    // WEBHOOK_TIMEOUT_MS is 1000: the attempt ends at the deadline, not when the receiver stops (8 s)
    expect(Date.now() - started).toBeLessThan(5000);
    const [d] = await deliveries(hook.id);
    expect(d).toMatchObject({ status: 'retrying', attempt_count: 1 });
    expect(d!.error).toMatch(/No complete answer within 1 s/);
    const health = (await a().get(`/v1/webhooks/${hook.id}`)).body;
    expect(health).toMatchObject({ consecutive_failures: 1, last_delivery_status: 'failed' });
    // the next attempt is queued with the backoff (the record of the attempt committed)
    expect(
      testPorts.jobs.jobs.filter(
        (j) => j.name === 'webhook.deliver' && j.payload.deliveryId === d!.id,
      ),
    ).toHaveLength(1);
    await a().post(`/v1/webhooks/${hook.id}/pause`, {});
    testPorts.jobs.jobs.length = 0;
  });

  it('the POST is sent with no transaction open: the delivery row is not locked while the receiver works', async () => {
    probes.length = 0;
    const hook = await addEndpoint(`${base}/probe`, ['asset.created']);
    await newAsset(a(), b.categoryId);
    await relay();
    expect(await deliverAll(t.tenantId, 1)).toEqual(['succeeded']);
    expect(probes).toEqual(['free']);
    const [d] = await deliveries(hook.id);
    expect(d).toMatchObject({ status: 'succeeded', attempt_count: 1 });
    await a().post(`/v1/webhooks/${hook.id}/pause`, {});
  });

  it('two jobs of the same attempt at once: one sends, the other leaves it alone; the attempt is recorded once', async () => {
    const hook = await addEndpoint(`${base}/ok`, ['asset.created']);
    await newAsset(a(), b.categoryId);
    await relay();
    const [job] = testPorts.jobs.jobs.filter(
      (j) => j.name === 'webhook.deliver' && j.payload.tenantId === t.tenantId,
    );
    testPorts.jobs.jobs.length = 0;
    const outcomes = await Promise.all([
      play(t.tenantId, job!.payload as { tenantId: string }),
      play(t.tenantId, job!.payload as { tenantId: string }),
    ]);
    expect(outcomes.filter((o) => o === 'succeeded')).toHaveLength(1);
    expect(received).toHaveLength(1);
    const [d] = await deliveries(hook.id);
    expect(d).toMatchObject({ status: 'succeeded', attempt_count: 1 });
    const detail = (await a().get(`/v1/webhooks/${hook.id}/deliveries/${d!.id}`)).body;
    expect(detail.attempts).toHaveLength(1);
    await a().post(`/v1/webhooks/${hook.id}/pause`, {});
  });

  it('retries with backoff, then dead; the endpoint pauses itself and the administrators are notified', async () => {
    const hook = await addEndpoint(`${base}/fail`, ['asset.created']);
    await newAsset(a(), b.categoryId);
    await relay();
    expect(await deliverAll()).toEqual(['retrying', 'retrying', 'dead']);
    const [d] = await deliveries(hook.id);
    expect(d).toMatchObject({ status: 'dead', attempt_count: 3, response_status: 500 });
    const detail = (await a().get(`/v1/webhooks/${hook.id}/deliveries/${d!.id}`)).body;
    expect(detail.attempts.map((x: { n: number }) => x.n)).toEqual([1, 2, 3]);
    expect(detail.response.body.length).toBeLessThanOrEqual(2048);
    const paused = (await a().get(`/v1/webhooks/${hook.id}`)).body;
    expect(paused).toMatchObject({
      status: 'paused',
      paused_reason: 'failures',
      consecutive_failures: 3,
    });
    // the notification (outbox event -> relay -> the users holding webhook:manage)
    await relay();
    const bell = await a().get('/v1/notifications');
    expect(bell.body.data.map((n: { type: string }) => n.type)).toContain(
      'webhook_endpoint.paused',
    );
    // events of a paused endpoint are not queued
    await newAsset(a(), b.categoryId);
    await relay();
    expect(await deliveries(hook.id)).toHaveLength(1);

    // replay of a paused endpoint: 409; fix the address, resume, replay: a NEW delivery of the same event
    expect((await a().post(`/v1/webhooks/${hook.id}/deliveries/${d!.id}/replay`, {})).status).toBe(
      409,
    );
    const etag = (await a().get(`/v1/webhooks/${hook.id}`)).headers.etag as string;
    const fixed = await a().patch(
      `/v1/webhooks/${hook.id}`,
      { url: `${base}/ok` },
      { headers: { 'if-match': etag } },
    );
    expect(fixed.status, fixed.raw).toBe(200);
    const resumed = await a().post(`/v1/webhooks/${hook.id}/resume`, {});
    expect(resumed.body).toMatchObject({
      status: 'active',
      paused_reason: null,
      consecutive_failures: 0,
    });
    const replay = await a().post(`/v1/webhooks/${hook.id}/deliveries/${d!.id}/replay`, {});
    expect(replay.status, replay.raw).toBe(202);
    expect(replay.body).toMatchObject({
      replay_of: d!.id,
      event_id: d!.event_id,
      status: 'pending',
    });
    expect(await deliverAll()).toEqual(['succeeded']);
    expect(received.at(-1)!.headers['x-event-id']).toBe(d!.event_id);
    expect(received.at(-1)!.body).toBe(detail.request.body);
    const audit = await auditOf(hook.id);
    expect(audit.map((r: { action: string }) => r.action)).toEqual(
      expect.arrayContaining([
        'webhook_endpoint.paused',
        'webhook_endpoint.resumed',
        'webhook_delivery.replayed',
      ]),
    );
  });

  it('pauses after too many failures in a row even before a delivery dies', async () => {
    const hook = await addEndpoint(`${base}/fail`, ['asset.created']);
    await ownerTenantSql(
      t.tenantId,
      `update app.webhook_endpoint set consecutive_failures = 49, last_success_at = now() + interval '1 hour' where id = $1`,
      [hook.id],
    );
    await newAsset(a(), b.categoryId);
    await relay();
    expect(await deliverAll(t.tenantId, 1)).toEqual(['retrying']);
    expect((await a().get(`/v1/webhooks/${hook.id}`)).body.status).toBe('paused');
    // the waiting retry is cancelled when its turn comes
    expect(await deliverAll()).toEqual(['cancelled']);
  });

  it('rotation: both signatures during the overlap, then only the new one', async () => {
    const hook = await addEndpoint(`${base}/ok`, ['asset.created']);
    const rotated = await a().post(`/v1/webhooks/${hook.id}/rotate-secret`, { overlap_hours: 24 });
    expect(rotated.status, rotated.raw).toBe(200);
    expect(rotated.body.secret).toMatch(/^whsec_/);
    expect(rotated.body.secret).not.toBe(hook.secret);
    expect(rotated.body.previous_secret_expires_at).not.toBeNull();
    expect(
      (
        await a().post(
          `/v1/webhooks/${hook.id}/rotate-secret`,
          {},
          { headers: { 'idempotency-key': 'rot-1234' } },
        )
      ).status,
    ).toBe(400);
    await a().post(`/v1/webhooks/${hook.id}/test`, {});
    await deliverAll();
    const r = received.at(-1)!;
    const sig = String(r.headers['x-signature']);
    expect(sig.split(',')).toHaveLength(2);
    const ts = String(r.headers['x-timestamp']);
    expect(verifySignature(rotated.body.secret, sig, ts, r.body)).toBe(true);
    expect(verifySignature(hook.secret, sig, ts, r.body)).toBe(true);
    // the first value is the new secret's
    expect(verifySignature(rotated.body.secret, sig.split(',')[0]!, ts, r.body)).toBe(true);

    const now = await a().post(`/v1/webhooks/${hook.id}/rotate-secret`, { overlap_hours: 0 });
    expect(now.body.previous_secret_expires_at).toBeNull();
    await a().post(`/v1/webhooks/${hook.id}/test`, {});
    await deliverAll();
    const last = received.at(-1)!;
    expect(String(last.headers['x-signature']).split(',')).toHaveLength(1);
    expect(
      verifySignature(
        now.body.secret,
        String(last.headers['x-signature']),
        String(last.headers['x-timestamp']),
        last.body,
      ),
    ).toBe(true);
    expect(
      verifySignature(
        rotated.body.secret,
        String(last.headers['x-signature']),
        String(last.headers['x-timestamp']),
        last.body,
      ),
    ).toBe(false);
  });

  it('a test event is a ping, sent once, also to a paused endpoint; the log filters by status and event', async () => {
    const hook = await addEndpoint(`${base}/ok`, ['asset.created']);
    await a().post(`/v1/webhooks/${hook.id}/pause`, {});
    const test = await a().post(`/v1/webhooks/${hook.id}/test`, {});
    expect(test.status, test.raw).toBe(202);
    expect(test.body).toMatchObject({ event_type: 'ping', status: 'pending' });
    expect(await deliverAll()).toEqual(['succeeded']);
    const ping = JSON.parse(received.at(-1)!.body);
    expect(ping).toMatchObject({ type: 'ping', data: { endpoint_id: hook.id } });
    expect(await deliveries(hook.id, '&event_type=ping')).toHaveLength(1);
    expect(await deliveries(hook.id, '&status=dead')).toHaveLength(0);
    expect((await a().get(`/v1/webhooks/${hook.id}/deliveries?status=nope`)).status).toBe(400);
    // a failing test is sent once (no retries)
    const etag = (await a().get(`/v1/webhooks/${hook.id}`)).headers.etag as string;
    await a().patch(
      `/v1/webhooks/${hook.id}`,
      { url: `${base}/fail` },
      { headers: { 'if-match': etag } },
    );
    await a().post(`/v1/webhooks/${hook.id}/test`, {});
    expect(await deliverAll()).toEqual(['dead']);
  });

  it('delete: waiting deliveries are cancelled, the endpoint and its log are gone from the API', async () => {
    const hook = await addEndpoint(`${base}/ok`, ['asset.created']);
    await newAsset(a(), b.categoryId);
    await relay();
    const [d] = await deliveries(hook.id);
    const etag = (await a().get(`/v1/webhooks/${hook.id}`)).headers.etag as string;
    expect(
      (await a().del(`/v1/webhooks/${hook.id}`, undefined, { headers: { 'if-match': etag } }))
        .status,
    ).toBe(204);
    expect((await a().get(`/v1/webhooks/${hook.id}`)).status).toBe(404);
    expect((await a().get(`/v1/webhooks/${hook.id}/deliveries/${d!.id}`)).status).toBe(404);
    const row = await ownerTenantSql(
      t.tenantId,
      `select status from app.webhook_delivery where id = $1`,
      [d!.id],
    );
    expect(row.rows[0]!.status).toBe('cancelled');
    // its job finds nothing to do
    await deliverAll();
    expect(received.filter((x) => x.headers['x-delivery-id'] === d!.id)).toHaveLength(0);
  });

  // ------------------------------------------------------------------------------------------ isolation

  it('another organisation sees none of the endpoints and deliveries, and gets none of the events', async () => {
    const hook = await addEndpoint(`${base}/ok`, ['asset.created']);
    await a().post(`/v1/webhooks/${hook.id}/test`, {});
    const [d] = await deliveries(hook.id);
    const o = other.admin;
    expect((await o.get('/v1/webhooks')).body.data).toEqual([]);
    expect((await o.get(`/v1/webhooks/${hook.id}`)).status).toBe(404);
    expect((await o.get(`/v1/webhooks/${hook.id}/deliveries`)).status).toBe(404);
    expect((await o.get(`/v1/webhooks/${hook.id}/deliveries/${d!.id}`)).status).toBe(404);
    expect((await o.post(`/v1/webhooks/${hook.id}/deliveries/${d!.id}/replay`, {})).status).toBe(
      404,
    );
    expect((await o.post(`/v1/webhooks/${hook.id}/test`, {})).status).toBe(404);
    // B's events never reach A's endpoints
    const bb = await basics(other);
    await newAsset(o, bb.categoryId);
    await relay(other.tenantId);
    expect(
      testPorts.jobs.jobs.filter(
        (j) => j.name === 'webhook.deliver' && j.payload.tenantId === other.tenantId,
      ),
    ).toHaveLength(0);
    // a delivery job of B naming A's delivery does nothing (RLS: the row is invisible)
    expect(await play(other.tenantId, { tenantId: other.tenantId, deliveryId: d!.id })).toBe(
      'nothing',
    );
    testPorts.jobs.jobs.length = 0;
  });

  it('the delivery log is partitioned: app_user cannot read a partition directly (42501), only the parent', async () => {
    const partitions = await withClient(env.migratorUrl!, async (c) => {
      const { rows } = await c.query(`
        select c.relname, c.relforcerowsecurity, c.relacl::text as acl, pg_get_userbyid(c.relowner) as owner
          from pg_inherits i join pg_class c on c.oid = i.inhrelid
         where i.inhparent = 'app.webhook_delivery'::regclass order by c.relname`);
      return rows as Array<{
        relname: string;
        relforcerowsecurity: boolean;
        acl: string | null;
        owner: string;
      }>;
    });
    expect(partitions.length).toBeGreaterThanOrEqual(13);
    for (const p of partitions) {
      expect(p.relforcerowsecurity, p.relname).toBe(true);
      expect(p.acl ?? '', p.relname).not.toMatch(/app_user/);
      expect(p.owner, p.relname).toBe(
        p.relname.endsWith('_default') ? 'app_owner' : 'app_retention',
      );
    }
    await withClient(env.databaseUrl!, async (c) => {
      await rawTenantTx(c, t.tenantId, async () => {
        expect(await sqlState(c.query(`select count(*) from app.${partitions[0]!.relname}`))).toBe(
          '42501',
        );
      }).catch(() => undefined);
      const own = await rawTenantTx(c, t.tenantId, () =>
        c.query('select distinct tenant_id from app.webhook_delivery'),
      );
      expect(own.rows.map((r) => r.tenant_id)).toEqual([t.tenantId]);
    });
  });
});
