import { ApiError } from '@assettracker/api-client';
import { beforeEach, describe, expect, it } from 'vitest';
import { webhooksApi } from '@/lib/webhooks/api';
import { seedSession } from '@/test/render';
import { MOCK_ACCOUNTS } from './fixtures';
import { server } from './server';
import { MOCK_WEBHOOK_IDS, setMockWebhookTiming } from './webhook-handlers';

/**
 * The webhooks mock follows docs/engineering/openapi.yaml (tag Webhooks, M5-HOOK): the seeded endpoints
 * and log, the secret only in the create and rotate answers (which go without an Idempotency-Key), 422
 * with field pointers, If-Match on edit and delete, pause / resume, test and replay that settle, 409 for
 * a replay on a paused endpoint, and `webhook:manage` only.
 */
async function fails(promise: Promise<unknown>): Promise<ApiError> {
  try {
    await promise;
  } catch (err) {
    expect(err).toBeInstanceOf(ApiError);
    return err as ApiError;
  }
  throw new Error('expected the request to fail');
}
const body = (err: ApiError) =>
  err.body as { code?: string; errors?: Array<{ pointer: string; message: string }> };

const SECRET = /^whsec_[A-Za-z0-9_-]{43}$/;

describe('mock webhooks (Administrator)', () => {
  beforeEach(() => {
    seedSession(MOCK_ACCOUNTS.owner);
    setMockWebhookTiming(0);
  });

  it('seeds an active endpoint with a mixed log and one paused after failures, never with a secret', async () => {
    const { data } = await webhooksApi.list();
    expect(data).toHaveLength(2);
    const helpdesk = data.find((e) => e.id === MOCK_WEBHOOK_IDS.helpdesk)!;
    const crm = data.find((e) => e.id === MOCK_WEBHOOK_IDS.crm)!;
    expect(helpdesk).toMatchObject({ status: 'active', paused_reason: null });
    expect(crm).toMatchObject({ status: 'paused', paused_reason: 'failures' });
    expect(JSON.stringify(data)).not.toContain('whsec_');

    const log = await webhooksApi.deliveries(helpdesk.id, { limit: 25 });
    expect(log.page.has_more).toBe(true);
    const statuses = new Set(log.data.map((d) => d.status));
    expect(statuses).toEqual(new Set(['retrying', 'succeeded', 'dead']));
    const dead = await webhooksApi.delivery(helpdesk.id, MOCK_WEBHOOK_IDS.dead);
    expect(dead.attempts).toHaveLength(8);
    expect(dead.attempts.every((a) => a.outcome === 'failed' && a.response_status === 500)).toBe(
      true,
    );
    const replay = log.data.find((d) => d.id === MOCK_WEBHOOK_IDS.replay)!;
    expect(replay).toMatchObject({ status: 'succeeded', replay_of: MOCK_WEBHOOK_IDS.dead });
    expect(replay.event_id).toBe(dead.event_id);
    expect(JSON.parse(dead.request.body)).toMatchObject({ type: 'asset.status_changed' });
    expect(dead.request.headers['X-Signature']).toMatch(/^v1=[0-9a-f]{64}$/);

    const next = await webhooksApi.deliveries(helpdesk.id, {
      limit: 25,
      cursor: log.page.next_cursor!,
    });
    expect(next.data.length).toBeGreaterThan(0);
    expect(next.page.has_more).toBe(false);
    const filtered = await webhooksApi.deliveries(helpdesk.id, { status: 'dead' });
    expect(filtered.data.map((d) => d.id)).toEqual([MOCK_WEBHOOK_IDS.dead]);
    const pings = await webhooksApi.deliveries(helpdesk.id, { event_type: 'ping' });
    expect(pings.data.every((d) => d.event_type === 'ping')).toBe(true);
  });

  it('lists the event catalogue with ping', async () => {
    const types = await webhooksApi.eventTypes();
    expect(types.map((t) => t.type)).toContain('ping');
    expect(types).toHaveLength(9);
  });

  it('creates an endpoint with its secret once, without an Idempotency-Key, and refuses one', async () => {
    let key: string | null = 'unset';
    server.events.on('request:start', ({ request }) => {
      if (request.method === 'POST' && new URL(request.url).pathname === '/v1/webhooks') {
        key = request.headers.get('idempotency-key');
      }
    });
    const created = await webhooksApi.create({
      url: 'https://hooks.example.com/asset-tracker',
      description: 'Chat',
      events: ['asset.created'],
    });
    server.events.removeAllListeners();
    expect(key).toBeNull();
    expect(created.secret).toMatch(SECRET);
    expect(created).toMatchObject({ status: 'active', consecutive_failures: 0 });
    const read = await webhooksApi.get(created.id);
    expect(read.value).not.toHaveProperty('secret');
    expect(read.etag).toBe('W/"1"');

    const refused = await fails(
      fetch(new URL('/v1/webhooks', window.location.origin), {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-csrf-token': 'csrf-test',
          'idempotency-key': 'k-1',
        },
        body: JSON.stringify({ url: 'https://a.example.com/x', events: ['asset.created'] }),
      }).then(async (r) => {
        if (!r.ok) throw new ApiError('refused', r.status, await r.json());
      }),
    );
    expect(refused.status).toBe(400);
    expect(body(refused).code).toBe('idempotency-key-invalid');
  });

  it('answers 422 with field pointers for a bad address and no events', async () => {
    const http = await fails(webhooksApi.create({ url: 'http://hooks.example.com/x', events: [] }));
    expect(http.status).toBe(422);
    const pointers = body(http).errors!.map((e) => e.pointer);
    expect(pointers).toEqual(['/url', '/events']);
    const local = await fails(
      webhooksApi.create({ url: 'https://192.168.1.20/hook', events: ['asset.created'] }),
    );
    expect(body(local).errors![0]).toMatchObject({ pointer: '/url' });
    expect(body(local).errors![0]!.message).toMatch(/private or local network/);
  });

  it('edits with If-Match, pauses, resumes and deletes', async () => {
    const id = MOCK_WEBHOOK_IDS.helpdesk;
    const { etag } = await webhooksApi.get(id);
    const edited = await webhooksApi.update(id, { description: 'Helpdesk' }, etag);
    expect(edited.value.description).toBe('Helpdesk');
    expect((await fails(webhooksApi.update(id, { description: 'x' }, etag))).status).toBe(412);

    const paused = await webhooksApi.pause(id);
    expect(paused).toMatchObject({ status: 'paused', paused_reason: 'manual' });
    const resumed = await webhooksApi.resume(MOCK_WEBHOOK_IDS.crm);
    expect(resumed).toMatchObject({
      status: 'active',
      paused_reason: null,
      consecutive_failures: 0,
    });

    const current = await webhooksApi.get(id);
    await webhooksApi.remove(id, current.etag);
    expect((await fails(webhooksApi.get(id))).status).toBe(404);
    expect((await webhooksApi.list()).data).toHaveLength(1);
  });

  it('rotates the secret with an overlap, or stops the old one at once', async () => {
    const id = MOCK_WEBHOOK_IDS.helpdesk;
    const kept = await webhooksApi.rotateSecret(id, 24);
    expect(kept.secret).toMatch(SECRET);
    const until = Date.parse(kept.previous_secret_expires_at!);
    expect(until - Date.now()).toBeGreaterThan(23 * 3_600_000);
    expect(kept.secret_rotated_at).not.toBeNull();
    const stopped = await webhooksApi.rotateSecret(id, 0);
    expect(stopped.secret).not.toBe(kept.secret);
    expect(stopped.previous_secret_expires_at).toBeNull();
    expect((await fails(webhooksApi.rotateSecret(id, 200))).status).toBe(422);
  });

  it('sends a test that settles, and replays a delivery (409 while paused)', async () => {
    const id = MOCK_WEBHOOK_IDS.helpdesk;
    const test = await webhooksApi.sendTest(id);
    expect(test).toMatchObject({ status: 'pending', event_type: 'ping', attempt_count: 0 });
    const settled = await webhooksApi.delivery(id, test.id);
    expect(settled).toMatchObject({ status: 'succeeded', response_status: 200, attempt_count: 1 });
    expect(JSON.parse(settled.request.body).data).toMatchObject({ endpoint_id: id });
    expect((await webhooksApi.get(id)).value).toMatchObject({
      consecutive_failures: 0,
      last_delivery_status: 'succeeded',
    });

    const replay = await webhooksApi.replay(id, MOCK_WEBHOOK_IDS.dead);
    expect(replay).toMatchObject({ status: 'pending', replay_of: MOCK_WEBHOOK_IDS.dead });
    expect((await webhooksApi.delivery(id, replay.id)).status).toBe('succeeded');

    // the paused CRM endpoint: replay refused, a test still goes (and fails: its host is down)
    const crm = MOCK_WEBHOOK_IDS.crm;
    const crmDead = (await webhooksApi.deliveries(crm, { status: 'dead' })).data[0]!;
    const refused = await fails(webhooksApi.replay(crm, crmDead.id));
    expect(refused.status).toBe(409);
    const crmTest = await webhooksApi.sendTest(crm);
    expect((await webhooksApi.delivery(crm, crmTest.id)).status).toBe('dead');
  });
});

describe('mock webhooks: other roles', () => {
  it('refuses the Viewer, the Asset manager and a location-scoped administrator (403)', async () => {
    for (const email of [MOCK_ACCOUNTS.viewer, MOCK_ACCOUNTS.manager, MOCK_ACCOUNTS.scopedAdmin]) {
      seedSession(email);
      expect((await fails(webhooksApi.list())).status).toBe(403);
      expect((await fails(webhooksApi.eventTypes())).status).toBe(403);
      expect(
        (
          await fails(
            webhooksApi.create({ url: 'https://hooks.example.com/x', events: ['asset.created'] }),
          )
        ).status,
      ).toBe(403);
      expect((await fails(webhooksApi.sendTest(MOCK_WEBHOOK_IDS.helpdesk))).status).toBe(403);
    }
  });
});
