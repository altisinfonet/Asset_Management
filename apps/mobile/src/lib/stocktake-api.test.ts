import { ApiError } from '@assettracker/api-client';
import { type Call, json, queueFor, routedApi } from '@/test/routed';
import { NetworkError } from './auth-client';
import { explainAction, isOtherDone, sendAction } from './actions';
import type { OutboxEntry, SubmitOutcome } from './outbox';
import {
  cancelDraft,
  completeDraft,
  flagDraft,
  listItems,
  listStocktakes,
  markDraft,
  scanDraft,
  startBody,
  startDraft,
} from './stocktake-api';

const COUNTS = {
  expected: 2,
  found: 1,
  missing: 0,
  pending: 1,
  unexpected: 0,
  unknown: 0,
  misplaced: 0,
};

const scanned = (code: string) => ({
  outcome: 'found',
  duplicate: false,
  item: { id: `i-${code}`, asset_tag: code, result: 'found' },
  counts: COUNTS,
});

function api(opts: { offline?: () => boolean; status?: number; body?: unknown } = {}) {
  return routedApi((c: Call) => {
    if (c.method === 'POST' && opts.offline?.()) throw new NetworkError();
    if (c.method === 'POST' && opts.status) return json(opts.status, opts.body ?? {});
    if (c.method === 'POST' && c.path === '/v1/stocktakes/s1/scans')
      return json(200, scanned(String(c.body!.code)));
    if (c.method === 'POST') return json(200, { ok: true });
    if (c.path === '/v1/stocktakes') return json(200, { data: [], page: {} });
    if (c.path === '/v1/stocktakes/s1/items')
      return json(200, { data: [{ id: 'x' }], page: { next_cursor: 'c2', has_more: true } });
    return null;
  });
}

describe('the stocktake requests (one per queued action, its key on every one)', () => {
  it('start, scan, mark, flag, complete and cancel: paths, bodies and keys', async () => {
    const f = api();
    const drafts = [
      startDraft(
        { name: ' Q4 ', locationId: 'l1', locationName: 'Library', includeSublocations: false },
        'key-start-1',
      ),
      scanDraft({ stocktakeId: 's1', stocktakeName: 'Q4', code: 'AT-1', key: 'key-scan-01' }),
      markDraft({
        stocktakeId: 's1',
        stocktakeName: 'Q4',
        item: { id: 'it-7', asset_tag: 'AT-7', code: null },
        result: 'missing',
        key: 'key-mark-01',
      }),
      flagDraft({
        stocktakeId: 's1',
        stocktakeName: 'Q4',
        item: { id: 'it-9', asset_tag: 'MOB00019', code: null },
        flagged: true,
        key: 'key-flag-01',
      }),
      flagDraft({
        stocktakeId: 's1',
        stocktakeName: 'Q4',
        item: { id: 'it-9', asset_tag: 'MOB00019', code: null },
        flagged: false,
        key: 'key-flag-02',
      }),
      completeDraft({
        stocktakeId: 's1',
        stocktakeName: 'Q4',
        body: { missing_action: 'mark_lost', unexpected_action: 'ignore', resolutions: [] },
        key: 'key-done-01',
      }),
      cancelDraft({ stocktakeId: 's1', stocktakeName: 'Q4', key: 'key-cancel1' }),
    ];
    for (const d of drafts) await sendAction(f.api, d);
    expect(f.calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      'POST /v1/stocktakes',
      'POST /v1/stocktakes/s1/scans',
      'POST /v1/stocktakes/s1/items/it-7/mark',
      'POST /v1/stocktakes/s1/items/it-9/flag',
      'POST /v1/stocktakes/s1/items/it-9/flag',
      'POST /v1/stocktakes/s1/complete',
      'POST /v1/stocktakes/s1/cancel',
    ]);
    expect(f.calls.map((c) => c.headers.get('idempotency-key'))).toEqual([
      'key-start-1',
      'key-scan-01',
      'key-mark-01',
      'key-flag-01',
      'key-flag-02',
      'key-done-01',
      'key-cancel1',
    ]);
    expect(f.calls.map((c) => c.body)).toEqual([
      { name: 'Q4', location_id: 'l1', include_sublocations: false },
      { code: 'AT-1' },
      { result: 'missing' },
      { flagged: true },
      { flagged: false },
      { missing_action: 'mark_lost', unexpected_action: 'ignore', resolutions: [] },
      {},
    ]);
    // every write of one stocktake is one ordered line of the queue
    expect(new Set(drafts.slice(1).map((d) => d.assetId))).toEqual(new Set(['stocktake:s1']));
    expect(drafts.every((d) => d.inOrder)).toBe(true);
    expect(drafts[2]!.summary).toBe('Mark AT-7 missing in Q4');
    expect(drafts[3]!.summary).toBe('Flag MOB00019 for review in Q4');
    expect(drafts[4]!.summary).toBe('Clear the flag of MOB00019 in Q4');
    expect(drafts[0]!.summary).toBe('Start the stocktake Q4');
  });

  it('a start without a name, place or filter reads as a whole sentence', () => {
    const draft = startDraft({}, 'key-start-2');
    expect(draft.summary).toBe('Start a new stocktake');
    expect(draft.assetTag).toBe('New stocktake');
  });

  it('the start body: a place (with what is below by default) or a saved filter', () => {
    expect(startBody({ locationId: 'l1' })).toEqual({
      location_id: 'l1',
      include_sublocations: true,
    });
    expect(startBody({ savedViewId: 'v1', name: '  ' })).toEqual({ saved_view_id: 'v1' });
  });

  it('the lists: statuses of a group, results of a list, the cursor', async () => {
    const f = api();
    await listStocktakes(f.api, 'active');
    await listStocktakes(f.api, 'closed');
    const page = await listItems(f.api, 's1', 'unexpected', 'c1');
    // the client sends lists comma-separated, as the API reads them
    expect(f.calls[0]!.query.get('status')).toBe('open,in_progress');
    expect(f.calls[1]!.query.get('status')).toBe('completed,cancelled');
    expect(f.calls[2]!.query.get('result')).toBe('unexpected,unknown');
    expect(f.calls[2]!.query.get('cursor')).toBe('c1');
    expect(f.calls[2]!.query.get('limit')).toBe('50');
    expect(page).toEqual({ items: [{ id: 'x' }], next: 'c2' });
  });

  it('refusals are explained in the stocktake words', () => {
    const closed = new ApiError('closed', 409, { code: 'stocktake-closed' });
    for (const kind of [
      'stocktake-start',
      'stocktake-scan',
      'stocktake-mark',
      'stocktake-flag',
      'stocktake-complete',
      'stocktake-cancel',
    ] as const) {
      expect(explainAction(kind, closed).title).toBe('Stocktake closed');
    }
  });
});

describe('the stocktake through the retry queue', () => {
  it('no answer: the scan is kept, the next scans queue behind it (never sent first), all sent in order with their own keys', async () => {
    let offline = true;
    const f = api({ offline: () => offline });
    const q = await queueFor(f.api);
    const heard: Array<{ entry: OutboxEntry; outcome: SubmitOutcome }> = [];
    q.box.onSettled((entry, outcome) => heard.push({ entry, outcome }));
    const first = await q.box.submit(
      scanDraft({ stocktakeId: 's1', stocktakeName: 'Q4', code: 'AT-1', key: 'k-first-1' }),
    );
    expect(first.status).toBe('queued');
    offline = false;
    // online again, but an earlier scan waits: this one must not overtake it
    const second = await q.box.submit(
      scanDraft({ stocktakeId: 's1', stocktakeName: 'Q4', code: 'AT-2', key: 'k-second1' }),
    );
    expect(second.status).toBe('queued');
    expect(second.status === 'queued' && second.entry.error?.code).toBe('behind');
    const sentBefore = f.posts().length;
    expect(sentBefore).toBe(1);
    const drained = await q.box.drain();
    expect(drained).toMatchObject({ sent: 2, waiting: 0, failed: 0 });
    const scans = f.posts().filter((c) => c.path === '/v1/stocktakes/s1/scans');
    expect(scans.map((c) => [c.body!.code, c.headers.get('idempotency-key')])).toEqual([
      ['AT-1', 'k-first-1'], // the failed first try
      ['AT-1', 'k-first-1'], // the same key again
      ['AT-2', 'k-second1'],
    ]);
    // the screen hears each answer (the counts follow)
    expect(heard.map((h) => h.entry.body.code)).toEqual(['AT-1', 'AT-2']);
    expect(heard.every((h) => h.outcome.status === 'done' && isOtherDone(h.outcome.done))).toBe(
      true,
    );
  });

  it('a refusal (403, 409 closed, 422) is shown, never queued', async () => {
    for (const [status, code] of [
      [403, 'forbidden'],
      [409, 'stocktake-closed'],
      [422, 'validation'],
      [404, 'not-found'],
    ] as const) {
      const f = api({ status, body: { code } });
      const q = await queueFor(f.api);
      const out = await q.box.submit(
        scanDraft({ stocktakeId: 's1', stocktakeName: 'Q4', code: 'AT-1', key: `key-${status}-x` }),
      );
      expect(out.status).toBe('refused');
      expect(q.value.snapshot.entries).toEqual([]);
    }
  });

  it('a refused action sent by a drain is failed and heard; the ones behind it wait', async () => {
    let mode: 'offline' | 'closed' = 'offline';
    const f = routedApi((c) => {
      if (mode === 'offline') throw new NetworkError();
      if (c.path.endsWith('/scans')) return json(409, { code: 'stocktake-closed' });
      return null;
    });
    const q = await queueFor(f.api);
    const heard: string[] = [];
    q.box.onSettled((_e, o) => heard.push(o.status));
    await q.box.submit(
      scanDraft({ stocktakeId: 's1', stocktakeName: 'Q4', code: 'A', key: 'key-a-1234' }),
    );
    await q.box.submit(
      scanDraft({ stocktakeId: 's1', stocktakeName: 'Q4', code: 'B', key: 'key-b-1234' }),
    );
    mode = 'closed';
    await q.box.drain();
    expect(heard).toEqual(['refused']);
    expect(q.value.snapshot.entries.map((e) => e.state)).toEqual(['failed', 'waiting']);
  });
});
