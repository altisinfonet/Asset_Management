import { ApiError } from '@assettracker/api-client';
import { beforeEach, describe, expect, it } from 'vitest';
import { exportsApi } from '@/lib/exports/api';
import { assetsApi } from '@/lib/registry/api';
import { stocktakesApi, type StocktakeItem } from '@/lib/stocktakes/api';
import { seedSession } from '@/test/render';
import { MOCK_ACCOUNTS } from './fixtures';
import { uid } from './registry-fixtures';
import { registry } from './registry-state';

/**
 * The stocktake mock endpoints mirror M3-STK-01 (apps/api/src/stocktakes): the screens and the
 * Playwright specs are written against them.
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
const body = (error: ApiError) =>
  error.body as { code?: string; errors?: Array<{ pointer: string; code?: string }> };

const ROOM_101 = uid('location', 3);
const ROOM_204 = uid('location', 4);
const MAIN = uid('location', 2);
let n = 0;
const key = () => `key-stocktake-${String((n += 1)).padStart(5, '0')}`;

/** A tag of a ready asset in a room that is not checked out (expected in a stocktake of it). */
function shelfTag(locationId: string, skip = 0): string {
  const data = registry();
  return data.assets
    .filter(
      (a) =>
        a.location_id === locationId &&
        !a.archived_at &&
        !a.current_assignment &&
        data.statusLabels.find((s) => s.id === a.status_id)?.state_type === 'deployable',
    )
    .sort((a, b) => a.asset_tag.localeCompare(b.asset_tag))[skip]!.asset_tag;
}

async function room101() {
  return stocktakesApi.create({ location_id: ROOM_101, name: 'Room 101 audit' });
}

describe('mock stocktakes', () => {
  beforeEach(() => seedSession(MOCK_ACCOUNTS.owner));

  it('snapshots the expected set: no archived, lost or person-held assets', async () => {
    const created = await room101();
    const data = registry();
    const expected = data.assets.filter(
      (a) =>
        a.location_id === ROOM_101 &&
        !a.archived_at &&
        data.statusLabels.find((s) => s.id === a.status_id)?.state_type !== 'lost' &&
        a.current_assignment?.target_type !== 'person' &&
        a.current_assignment?.target_type !== 'asset',
    );
    expect(created).toMatchObject({
      name: 'Room 101 audit',
      status: 'open',
      location_name: 'Room 101',
      include_sublocations: true,
      progress_percent: 0,
      started_by_name: 'Alice Owner',
    });
    expect(created.counts).toEqual({
      expected: expected.length,
      found: 0,
      missing: 0,
      pending: expected.length,
      unexpected: 0,
      unknown: 0,
      misplaced: 0,
    });
    expect((await stocktakesApi.list({ status: ['open', 'in_progress'] })).data[0]!.id).toBe(
      created.id,
    );
  });

  it('names a stocktake after its place and refuses one with nothing to count', async () => {
    const named = await stocktakesApi.create({ location_id: MAIN });
    expect(named.name).toMatch(/^Main building \d{4}-\d{2}-\d{2}$/);
    const error = await fails(stocktakesApi.create({ note: 'nothing' }));
    expect(error.status).toBe(422);
    expect(body(error).errors?.[0]).toMatchObject({ pointer: '/location_id', code: 'required' });
  });

  it('classifies scans: found, again, unexpected, unknown; the first count starts it', async () => {
    const s = await room101();
    const tag = shelfTag(ROOM_101);
    const found = await stocktakesApi.scan(s.id, { code: tag }, key());
    expect(found).toMatchObject({ outcome: 'found', duplicate: false });
    expect(found.item).toMatchObject({ asset_tag: tag, result: 'found', method: 'scan' });
    expect(found.counts.found).toBe(1);
    expect((await stocktakesApi.get(s.id)).status).toBe('in_progress');

    const again = await stocktakesApi.scan(s.id, { code: tag.toLowerCase() }, key());
    expect(again).toMatchObject({ outcome: 'found', duplicate: true });
    expect(again.counts.found).toBe(1);

    const other = shelfTag(ROOM_204);
    const unexpected = await stocktakesApi.scan(s.id, { code: other }, key());
    expect(unexpected).toMatchObject({ outcome: 'unexpected', duplicate: false });
    expect(unexpected.item).toMatchObject({
      expected: false,
      expected_location_name: 'Room 204',
      scanned_location_name: 'Room 101',
    });
    const unknown = await stocktakesApi.scan(s.id, { code: 'NOPE-404' }, key());
    expect(unknown).toMatchObject({ outcome: 'unknown' });
    expect(unknown.item).toMatchObject({ asset_id: null, code: 'NOPE-404' });
    expect(unknown.counts).toMatchObject({ unexpected: 1, unknown: 1 });
  });

  it('replays a scan sent again with its key instead of counting it twice', async () => {
    const s = await room101();
    const k = key();
    await stocktakesApi.scan(s.id, { code: 'GHOST-1' }, k);
    const replay = await stocktakesApi.scan(s.id, { code: 'GHOST-1' }, k);
    expect(replay.duplicate).toBe(false);
    expect((await stocktakesApi.get(s.id)).counts.unknown).toBe(1);
    const reuse = await fails(stocktakesApi.scan(s.id, { code: 'GHOST-2' }, k));
    expect(body(reuse).code).toBe('idempotency-key-reuse');
  });

  it('marks expected items by hand, takes a mark back, refuses an unexpected one', async () => {
    const s = await room101();
    const [first] = (await stocktakesApi.items(s.id, { result: ['pending'], limit: 1 })).data;
    const missing = await stocktakesApi.mark(s.id, first!.id, 'missing');
    expect(missing.item).toMatchObject({ result: 'missing', method: 'manual' });
    expect(missing.counts.missing).toBe(1);
    const back = await stocktakesApi.mark(s.id, first!.id, 'pending');
    expect(back.item.result).toBe('pending');
    const scan = await stocktakesApi.scan(s.id, { code: shelfTag(ROOM_204) }, key());
    const error = await fails(stocktakesApi.mark(s.id, scan.item.id, 'found'));
    expect(body(error).errors?.[0]?.code).toBe('not-expected');
  });

  it('finds a room asset counted in another room misplaced, and lists the variance', async () => {
    const s = await stocktakesApi.create({ location_id: MAIN });
    const tag = shelfTag(ROOM_204);
    const scan = await stocktakesApi.scan(s.id, { code: tag, location_id: ROOM_101 }, key());
    expect(scan.item).toMatchObject({ result: 'found', misplaced: true });
    expect(scan.counts.misplaced).toBe(1);
    const variance = await stocktakesApi.items(s.id, { variance: true, q: tag });
    expect(variance.data.map((i) => i.asset_tag)).toEqual([tag]);
    const outside = await fails(
      stocktakesApi.scan(s.id, { code: tag, location_id: uid('location', 1) }, key()),
    );
    expect(body(outside).errors?.[0]).toMatchObject({ pointer: '/location_id' });
  });

  it('completes with mark lost and move: the assets change and say so in their history', async () => {
    const s = await room101();
    const pending = (await stocktakesApi.items(s.id, { result: ['pending'], limit: 3 })).data;
    await stocktakesApi.scan(s.id, { code: pending[0]!.asset_tag! }, key());
    const stray = await stocktakesApi.scan(s.id, { code: shelfTag(ROOM_204) }, key());
    await stocktakesApi.scan(s.id, { code: 'UNKNOWN-9' }, key());
    const lost = pending[1]!;
    const result = await stocktakesApi.complete(
      s.id,
      {
        missing_action: 'ignore',
        unexpected_action: 'ignore',
        resolutions: [
          { item_id: lost.id, action: 'mark_lost' },
          { item_id: stray.item.id, action: 'move' },
        ],
        note: 'Done',
      },
      key(),
    );
    expect(result.stocktake).toMatchObject({ status: 'completed', note: 'Done' });
    expect(result.summary.applied).toBe(2);
    expect(result.summary.failed).toBe(0);
    expect(result.summary.ignored).toBe(result.stocktake.counts.missing - 1 + 1);
    const asset = (await assetsApi.get(lost.asset_id!)).value;
    expect(registry().statusLabels.find((l) => l.id === asset.status_id)?.state_type).toBe('lost');
    const moved = (await assetsApi.get(stray.item.asset_id!)).value;
    expect(moved.location_id).toBe(ROOM_101);
    const history = await assetsApi.history(stray.item.asset_id!);
    expect(history.data[0]).toMatchObject({ event_type: 'location_changed' });
    const variance = await stocktakesApi.variance(s.id);
    expect(variance.resolutions).toMatchObject({ marked_lost: 1, moved: 1, failed: 0 });
    const items = await stocktakesApi.allItems(s.id, { variance: true });
    const lostItem = items.find((i: StocktakeItem) => i.id === lost.id)!;
    expect(lostItem).toMatchObject({ resolution: 'mark_lost', resolution_status: 'applied' });

    const closed = await fails(stocktakesApi.scan(s.id, { code: 'X' }, key()));
    expect(closed.status).toBe(409);
    expect(body(closed).code).toBe('stocktake-closed');
  });

  it('refuses a resolution an item cannot take', async () => {
    const s = await room101();
    const [item] = (await stocktakesApi.items(s.id, { result: ['pending'], limit: 1 })).data;
    await stocktakesApi.scan(s.id, { code: item!.asset_tag! }, key());
    const error = await fails(
      stocktakesApi.complete(
        s.id,
        { resolutions: [{ item_id: item!.id, action: 'mark_lost' }] },
        key(),
      ),
    );
    expect(body(error).errors?.[0]).toMatchObject({ pointer: '/resolutions/0/action' });
  });

  it('cancels without touching assets', async () => {
    const s = await room101();
    const cancelled = await stocktakesApi.cancel(s.id, 'Wrong room');
    expect(cancelled).toMatchObject({ status: 'cancelled', note: 'Wrong room' });
    expect((await stocktakesApi.list({ status: ['cancelled'] })).data).toHaveLength(1);
  });

  it('exports the variance as a CSV job', async () => {
    const s = await room101();
    await stocktakesApi.scan(s.id, { code: 'UNKNOWN-CSV' }, key());
    const job = await exportsApi.create({
      resource: 'stocktake_items',
      filters: { stocktake_id: s.id, variance: true },
    });
    expect(job.status).toBe('queued');
    const missing = await fails(exportsApi.create({ resource: 'stocktake_items', filters: {} }));
    expect(body(missing).errors?.[0]).toMatchObject({ pointer: '/filters/stocktake_id' });
  });
});

describe('mock stocktakes and roles', () => {
  it('lets an Auditor count and complete with Ignore, but not mark lost', async () => {
    seedSession(MOCK_ACCOUNTS.auditor);
    const s = await room101();
    const [item] = (await stocktakesApi.items(s.id, { result: ['pending'], limit: 1 })).data;
    const refused = await fails(
      stocktakesApi.complete(
        s.id,
        { resolutions: [{ item_id: item!.id, action: 'mark_lost' }] },
        key(),
      ),
    );
    expect(refused.status).toBe(403);
    const lostByDefault = await fails(
      stocktakesApi.complete(s.id, { missing_action: 'mark_lost' }, key()),
    );
    expect(lostByDefault.status).toBe(403);
    const done = await stocktakesApi.complete(s.id, {}, key());
    expect(done.summary).toMatchObject({ applied: 0, failed: 0 });
    expect(done.summary.ignored).toBe(done.stocktake.counts.expected);
  });

  it('refuses a Viewer', async () => {
    seedSession(MOCK_ACCOUNTS.viewer);
    expect((await fails(stocktakesApi.list())).status).toBe(403);
  });

  it('shows a location-limited technician only the stocktakes of their room', async () => {
    seedSession(MOCK_ACCOUNTS.owner);
    const main = await stocktakesApi.create({ location_id: MAIN });
    const room = await room101();
    seedSession(MOCK_ACCOUNTS.scopedTechnician);
    const list = await stocktakesApi.list();
    expect(list.data.map((s) => s.id)).toEqual([room.id]);
    expect((await fails(stocktakesApi.get(main.id))).status).toBe(404);
    const noPlace = await fails(stocktakesApi.create({ category_id: uid('category', 1) }));
    expect(body(noPlace).errors?.[0]).toMatchObject({ pointer: '/location_id', code: 'required' });
    // an asset of another room reads as unknown
    const scan = await stocktakesApi.scan(room.id, { code: shelfTag(ROOM_204) }, key());
    expect(scan.outcome).toBe('unknown');
  });
});
