import { ApiError } from '@axemtra/api-client';
import { json, queueFor, routedApi } from '@/test/routed';
import { NetworkError } from './auth-client';
import { explainAction, isOtherDone, itemRefusal, sendAction } from './actions';
import { loanDraft, returnDraft } from './loans-api';

const lent = (index = 0, status = 201, extra: Record<string, unknown> = {}) => ({
  index,
  status,
  code: 'AT-1',
  ...(status < 300
    ? {
        data: {
          asset: { id: 'a1', asset_tag: 'AT-1' },
          assignment: { id: 's1', expected_return: '2026-12-05' },
        },
      }
    : { error: extra }),
});

describe('sendAction: one request per queued action', () => {
  it('a loan: quick-checkout of the pool with its key; the ETag and replay are read', async () => {
    const f = routedApi((c) =>
      c.path === '/v1/loaner-pools/pool-1/quick-checkout'
        ? json(200, { results: [lent()], summary: {} }, { 'idempotent-replayed': 'true' })
        : null,
    );
    const done = await sendAction(f.api, {
      kind: 'loan',
      ref: 'pool-1',
      assetId: 'a1',
      body: { person_id: 'p1', codes: ['AT-1'], expected_return: '2026-12-05' },
      key: 'key-12345678',
      ifMatch: null,
    });
    expect(isOtherDone(done) && done.replayed).toBe(true);
    const [call] = f.calls;
    expect(call!.method).toBe('POST');
    expect(call!.headers.get('idempotency-key')).toBe('key-12345678');
    expect(call!.headers.get('if-match')).toBeNull();
    expect(call!.body).toEqual({ person_id: 'p1', codes: ['AT-1'], expected_return: '2026-12-05' });
  });

  it("a refused device inside a 200 answer is the action's refusal (ApiError with its problem)", async () => {
    const f = routedApi(() =>
      json(200, {
        results: [
          lent(0, 422, {
            code: 'validation',
            errors: [{ pointer: '/codes/0', code: 'not-in-pool' }],
          }),
        ],
        summary: {},
      }),
    );
    const err = await sendAction(f.api, {
      kind: 'return',
      assetId: 'code:AT-1',
      body: { codes: ['AT-1'] },
      key: 'key-12345678',
      ifMatch: null,
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(422);
    expect(explainAction('return', err).body).toBe('The device is not a loaner device.');
    expect(itemRefusal(undefined)?.status).toBe(500);
  });

  it('close a repair: the repair in the path, If-Match and the key', async () => {
    const f = routedApi((c) =>
      c.path === '/v1/repairs/r1/complete' ? json(200, { id: 'r1' }, { etag: 'W/"4"' }) : null,
    );
    const done = await sendAction(f.api, {
      kind: 'repair-close',
      ref: 'r1',
      assetId: 'a1',
      body: { completed_at: '2026-12-02T12:00:00.000Z' },
      key: 'key-12345678',
      ifMatch: 'W/"3"',
    });
    expect(isOtherDone(done) && done.etag).toBe('W/"4"');
    expect(f.calls[0]!.headers.get('if-match')).toBe('W/"3"');
  });

  it('create: POST /v1/assets with the key', async () => {
    const f = routedApi((c) =>
      c.path === '/v1/assets' && c.method === 'POST'
        ? json(201, { id: 'n1', asset_tag: 'AT-9', label_code: 'L9' })
        : null,
    );
    const done = await sendAction(f.api, {
      kind: 'create',
      assetId: 'new:k',
      body: { category_id: 'c1' },
      key: 'key-12345678',
      ifMatch: null,
    });
    expect(isOtherDone(done) && done.data).toEqual({
      id: 'n1',
      asset_tag: 'AT-9',
      label_code: 'L9',
    });
  });
});

describe('the queue with the new actions (same guarantees as custody, ED-47)', () => {
  it('a loan with no answer is kept and resent with the SAME key and body; once sent it is gone', async () => {
    let online = false;
    const f = routedApi((c) => {
      if (!online) throw new NetworkError();
      return c.path === '/v1/loaner-pools/pool-1/quick-checkout'
        ? json(200, { results: [lent()], summary: {} })
        : null;
    });
    const q = await queueFor(f.api);
    const draft = loanDraft({
      poolId: 'pool-1',
      personId: 'p1',
      personName: 'Ana',
      code: 'AT-1',
      device: { id: 'a1', tag: 'AT-1', labelCode: 'L1' },
      due: '2026-12-05',
      key: 'loan-key-1',
    });
    const first = await q.value.submit(draft);
    expect(first.status).toBe('queued');
    expect(q.stored()!.entries).toHaveLength(1);
    online = true;
    await q.value.drain();
    expect(q.value.snapshot.entries).toHaveLength(0);
    const sent = f.calls.filter((c) => c.method === 'POST');
    expect(sent.length).toBeGreaterThanOrEqual(1);
    for (const c of sent) {
      expect(c.headers.get('idempotency-key')).toBe('loan-key-1');
      expect(c.body).toEqual({
        person_id: 'p1',
        codes: ['AT-1'],
        expected_return: '2026-12-05',
        acceptance_from_setting: true,
      });
    }
  });

  it('a refused return is never queued (the sheet shows it); refused on a drain it is failed with the desk words', async () => {
    let online = true;
    const f = routedApi(() => {
      if (!online) throw new NetworkError();
      return json(200, {
        results: [lent(0, 409, { code: 'asset-not-checked-out', detail: 'not out' })],
        summary: {},
      });
    });
    const q = await queueFor(f.api);
    const now = await q.value.submit(
      returnDraft({ code: 'AT-1', device: { id: null, tag: 'AT-1', labelCode: null }, key: 'r-1' }),
    );
    expect(now.status).toBe('refused');
    expect(q.value.snapshot.entries).toHaveLength(0);

    online = false;
    const later = await q.value.submit(
      returnDraft({ code: 'AT-2', device: { id: null, tag: 'AT-2', labelCode: null }, key: 'r-2' }),
    );
    expect(later.status).toBe('queued');
    online = true;
    await q.value.drain();
    const [entry] = q.value.snapshot.entries;
    expect(entry!.state).toBe('failed');
    expect(entry!.error).toMatchObject({ title: 'Not returned', status: 409 });
    expect(entry!.error!.body).toBe('The device is not on loan.');
    expect(explainAction('return', new NetworkError()).title).toBe('Could not reach the server');
  });
});
