/**
 * The stocktake on the phone (MOB-06, M3-STK-02): the list of sessions, a new stocktake (a place or a
 * saved filter), the counting screen (scans found / unexpected / unknown / repeated with their haptics
 * and the Last: line, the Found / Missing buttons, the unexpected sheet and its kept choice), the finish
 * (summary, mark lost only for a role that changes assets, the flagged warning, Submit's body with the
 * resolutions, Keep open, Cancel), a scan without an answer saved and counted later with its key, a
 * closed stocktake refused and never queued, 200 scans without a refetch, and Home's entry. Real typed
 * client, real retry queue, real stocktake memory, the camera stand-in, a small stocktake server.
 */
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import { type ReactElement, useEffect, useState } from 'react';
import { NetworkError } from '@/lib/auth-client';
import { forgetLabels } from '@/lib/label-names';
import type { Me } from '@/lib/session';
import type { StocktakeItem } from '@/lib/stocktake';
import { memoryValue, type StocktakeMemoryValue } from '@/lib/stocktake-context';
import { StocktakeMemory } from '@/lib/stocktake-memory';
import { type Call, json, queueFor, routedApi, wrap } from '@/test/routed';
import { HomeScreen } from './HomeScreen';
import { NewStocktakeScreen } from './NewStocktakeScreen';
import { StocktakeScreen } from './StocktakeScreen';
import { StocktakesScreen } from './StocktakesScreen';

const camera = jest.requireMock('expo-camera').__camera as {
  scan: (data: string) => boolean;
  permission: { granted: boolean };
};

const TECHNICIAN = [
  'asset:read',
  'location:read',
  'asset:update',
  'asset:checkout',
  'stocktake:read',
  'stocktake:manage',
];
const AUDITOR = ['asset:read', 'location:read', 'audit:read', 'stocktake:read', 'stocktake:manage'];
const CHECKS_IN = [...TECHNICIAN, 'asset:checkin'];

// ---- a small stocktake server ------------------------------------------------------------------------

/** The printed QR label of AT-001: its 32-character code (what the label's URL ends with). */
const LABEL_001 = '0afcfe71d2e94c3b8a5f6d7e1c2f907c';
const LABELS: Record<string, string> = { [LABEL_001]: 'AT-001' };

function stocktakeServer(
  opts: {
    expected?: number;
    offline?: () => boolean;
    closed?: boolean;
    status?: 'open' | 'in_progress' | 'completed' | 'cancelled';
  } = {},
) {
  const n = opts.expected ?? 3;
  const items: StocktakeItem[] = [];
  const pad = (i: number) => String(i).padStart(3, '0');
  for (let i = 1; i <= n; i++) {
    items.push({
      id: `item-${pad(i)}`,
      stocktake_id: 's1',
      asset_id: `asset-${pad(i)}`,
      asset_tag: `AT-${pad(i)}`,
      asset_name: `iPad ${i}`,
      asset_status_name: 'Ready',
      asset_state_type: 'deployable',
      code: null,
      expected: true,
      result: 'pending',
      method: null,
      expected_location_id: 'loc-lib',
      expected_location_name: 'Library',
      scanned_location_id: null,
      scanned_location_name: null,
      misplaced: false,
      counted_at: null,
      counted_by: null,
      counted_by_name: null,
      resolution: null,
      resolution_status: null,
      resolution_error: null,
      resolved_at: null,
      unexpected_reason: null,
      checked_out: null,
      flagged: false,
      flagged_at: null,
      flagged_by: null,
      flagged_by_name: null,
    });
  }
  const state = { status: opts.status ?? ('in_progress' as string), created: 0 };
  const counts = () => {
    const c = {
      expected: items.filter((i) => i.expected).length,
      found: 0,
      missing: 0,
      pending: 0,
      unexpected: 0,
      unknown: 0,
      misplaced: 0,
      checked_out: 0,
      flagged: 0,
      needs_attention: 0,
    };
    for (const i of items) {
      c[i.result] += 1;
      if (i.unexpected_reason === 'checked_out') c.checked_out += 1;
      if (i.flagged) c.flagged += 1;
      if (i.result !== 'found' || i.flagged) c.needs_attention += 1;
    }
    return c;
  };
  const stocktake = () => {
    const c = counts();
    return {
      id: 's1',
      name: 'Library Q4 audit',
      status: state.status,
      location_id: 'loc-lib',
      location_name: 'Library',
      include_sublocations: true,
      category_id: null,
      category_name: null,
      saved_view_id: null,
      saved_view_name: null,
      filters: {},
      note: null,
      counts: c,
      progress_percent: c.expected ? Math.floor(((c.found + c.missing) * 100) / c.expected) : 100,
      started_at: '2026-12-02T08:00:00Z',
      completed_at: null,
    };
  };
  const scan = (code: string) => {
    const hit = items.find((i) => i.asset_tag === code || i.code === code);
    if (hit?.expected) {
      const duplicate = hit.result === 'found';
      hit.result = 'found';
      hit.method = 'scan';
      return { outcome: 'found', duplicate, item: { ...hit }, counts: counts() };
    }
    if (hit) return { outcome: hit.result, duplicate: true, item: { ...hit }, counts: counts() };
    // AT-9xx: registered in the Gym; MOB-8xx: checked out to Julie Dahl (MOB-899 overdue); AT-7xx:
    // registered in a room inside the Library (ED-54)
    const out = /^MOB-8\d\d$/.test(code);
    const inside = /^AT-7\d\d$/.test(code);
    const known = /^AT-9\d\d$/.test(code) || out || inside;
    const made: StocktakeItem = {
      ...items[0]!,
      id: `item-x-${code}`,
      asset_id: known ? `asset-${code}` : null,
      asset_tag: known ? code : null,
      asset_name: known ? 'Projector' : null,
      code: known ? null : code,
      expected: false,
      result: known ? 'unexpected' : 'unknown',
      method: 'scan',
      expected_location_id: !known ? null : out || inside ? 'loc-lib-a' : 'loc-gym',
      expected_location_name: !known ? null : out || inside ? 'Library / Shelf A' : 'Gym',
      unexpected_reason: !known ? null : out ? 'checked_out' : inside ? 'in_place' : 'elsewhere',
      checked_out: out
        ? {
            holder_type: 'person',
            holder_id: 'person-julie',
            holder_name: code === 'MOB-898' ? null : 'Julie Dahl',
            due_on: code === 'MOB-899' ? '2026-11-20' : '2026-12-10',
            overdue: code === 'MOB-899',
          }
        : null,
    };
    items.push(made);
    return { outcome: made.result, duplicate: false, item: { ...made }, counts: counts() };
  };
  const f = routedApi((c: Call) => {
    if (c.method === 'POST' && opts.offline?.()) throw new NetworkError();
    if (c.method === 'POST' && (opts.closed || !['open', 'in_progress'].includes(state.status))) {
      if (c.path.startsWith('/v1/stocktakes/s1/'))
        return json(409, { code: 'stocktake-closed', detail: 'closed' });
    }
    const flagMatch = /^\/v1\/stocktakes\/s1\/items\/([^/]+)\/flag$/.exec(c.path);
    if (c.method === 'POST' && flagMatch) {
      const it = items.find((i) => i.id === flagMatch[1])!;
      it.flagged = c.body!.flagged === true;
      it.flagged_at = it.flagged ? '2026-12-02T09:00:00Z' : null;
      return json(200, { item: { ...it }, counts: counts() });
    }
    const markMatch = /^\/v1\/stocktakes\/s1\/items\/([^/]+)\/mark$/.exec(c.path);
    if (c.method === 'POST' && markMatch) {
      const it = items.find((i) => i.id === markMatch[1]);
      if (!it?.expected)
        return json(422, { code: 'validation', errors: [{ code: 'not-expected' }] });
      it.result = c.body!.result as StocktakeItem['result'];
      it.method = it.result === 'pending' ? null : 'manual';
      return json(200, { item: { ...it }, counts: counts() });
    }
    switch (`${c.method} ${c.path}`) {
      case 'GET /v1/stocktakes': {
        const wanted = (c.query.get('status') ?? '').split(',');
        const rows = [
          stocktake(),
          {
            ...stocktake(),
            id: 's2',
            name: 'Room 101 spot check',
            status: 'open',
            progress_percent: 10,
          },
          {
            ...stocktake(),
            id: 's3',
            name: 'Gym Q3 audit',
            status: 'completed',
            progress_percent: 100,
          },
        ].filter((s) => wanted.includes(s.status));
        return json(200, { data: rows, page: { next_cursor: null, has_more: false } });
      }
      case 'POST /v1/stocktakes':
        state.created += 1;
        return json(201, {
          ...stocktake(),
          id: 's-new',
          name: (c.body!.name as string) || 'Library 2 Dec 2026',
        });
      case 'GET /v1/stocktakes/s1':
        return json(200, stocktake());
      case 'GET /v1/stocktakes/s1/variance':
        return json(200, {
          stocktake_id: 's1',
          status: state.status,
          counts: counts(),
          progress_percent: stocktake().progress_percent,
          variance: 0,
          resolutions: null,
        });
      case 'GET /v1/stocktakes/s1/items': {
        const wanted = (c.query.get('result') ?? '').split(',');
        const all = items
          .filter((i) => wanted.includes(i.result))
          .sort((a, b) => (a.asset_tag ?? a.code ?? '').localeCompare(b.asset_tag ?? b.code ?? ''));
        const from = Number(c.query.get('cursor') ?? 0);
        const limit = Number(c.query.get('limit') ?? 50);
        const data = all.slice(from, from + limit);
        const more = from + limit < all.length;
        return json(200, {
          data,
          page: { next_cursor: more ? String(from + limit) : null, has_more: more },
        });
      }
      case 'POST /v1/stocktakes/s1/scans':
        return json(200, scan(LABELS[String(c.body!.code)] ?? String(c.body!.code)));
      case 'POST /v1/stocktakes/s1/complete': {
        state.status = 'completed';
        const resolutions = (c.body!.resolutions as unknown[]) ?? [];
        return json(200, {
          stocktake: stocktake(),
          summary: { applied: resolutions.length, failed: 0, ignored: 1 },
          failures: [],
        });
      }
      case 'POST /v1/stocktakes/s1/cancel':
        state.status = 'cancelled';
        return json(200, stocktake());
      case 'GET /v1/locations':
        return json(200, {
          data: [
            { id: 'loc-lib', name: 'Library', code: 'LIB' },
            { id: 'loc-gym', name: 'Gym', code: null },
          ],
          page: {},
        });
      case 'GET /v1/saved-views':
        return json(200, {
          data: [
            { id: 'view-1', name: 'Chromebooks', is_shared: true },
            { id: 'view-2', name: 'My laptops', is_shared: false },
          ],
          page: {},
        });
      default:
        return null;
    }
  });
  return { ...f, items, state, counts };
}

// ---- the stocktake memory, live like the provider ---------------------------------------------------

function memoryStorage() {
  let text: string | null = null;
  return {
    text: () => text,
    read: async () => text,
    write: async (t: string) => {
      text = t;
    },
    clear: async () => {
      text = null;
    },
  };
}

function WithMemory({
  memory,
  render,
}: {
  memory: StocktakeMemory;
  render: (value: StocktakeMemoryValue) => ReactElement;
}) {
  const [snap, setSnap] = useState(memory.snapshot());
  useEffect(() => memory.subscribe(setSnap), [memory]);
  return render(memoryValue(memory, snap));
}

async function openSession(
  f: ReturnType<typeof stocktakeServer>,
  permissions: string[] = TECHNICIAN,
  extra: { onDone?: jest.Mock; onOpenAsset?: jest.Mock } = {},
) {
  const q = await queueFor(f.api);
  const storage = memoryStorage();
  const memory = await StocktakeMemory.open(storage, 'srv me');
  const feedback = { success: jest.fn(), warning: jest.fn(), error: jest.fn() };
  const onDone = extra.onDone ?? jest.fn();
  await wrap(
    <WithMemory
      memory={memory}
      render={(m) => (
        <StocktakeScreen
          api={f.api}
          stocktakeId="s1"
          outbox={q.value}
          memory={m}
          permissions={permissions}
          onBack={jest.fn()}
          onDone={onDone}
          {...(extra.onOpenAsset ? { onOpenAsset: extra.onOpenAsset } : {})}
          feedback={feedback}
        />
      )}
    />,
  );
  await screen.findByText('Library Q4 audit');
  return { q, memory, storage, feedback, onDone };
}

async function scan(code: string) {
  await act(async () => {
    camera.scan(code);
  });
}

const settle = async () => {
  await act(async () => {
    await new Promise((r) => setImmediate(r));
  });
};

beforeEach(() => {
  camera.permission.granted = true;
  forgetLabels();
  jest.useFakeTimers({
    now: new Date('2026-12-02T09:00:00Z'),
    doNotFake: ['nextTick', 'setImmediate'],
  });
});
afterEach(() => {
  jest.useRealTimers();
});

// ---- the list ---------------------------------------------------------------------------------------

describe('the stocktakes (MOB-06 list)', () => {
  it('In progress and Completed with their progress; + New; a row opens its session', async () => {
    const f = stocktakeServer();
    const onOpen = jest.fn();
    const onNew = jest.fn();
    await wrap(<StocktakesScreen api={f.api} onBack={jest.fn()} onOpen={onOpen} onNew={onNew} />);
    const row = await screen.findByTestId('stocktake-s1');
    expect(row).toHaveTextContent(/Library Q4 audit/);
    expect(row).toHaveTextContent(/Library and below · 0 of 3 found/);
    expect(screen.getByTestId('stocktake-s1-status')).toHaveTextContent('0%');
    expect(screen.getByTestId('stocktake-s2-status')).toHaveTextContent('10%');
    expect(screen.getByTestId('stocktake-s3-status')).toHaveTextContent('Done');
    expect(screen.getByText('In progress')).toBeTruthy();
    expect(screen.getByText('Completed')).toBeTruthy();
    await fireEvent.press(row);
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: 's1' }));
    await fireEvent.press(screen.getByTestId('stocktakes-new'));
    expect(onNew).toHaveBeenCalled();
  });

  it('offline: says so', async () => {
    await wrap(
      <StocktakesScreen api={null} onBack={jest.fn()} onOpen={jest.fn()} onNew={jest.fn()} />,
    );
    expect(await screen.findByTestId('stocktakes-offline')).toBeTruthy();
  });
});

// ---- new ---------------------------------------------------------------------------------------------

describe('a new stocktake', () => {
  async function openNew(limited = false) {
    const f = stocktakeServer();
    const q = await queueFor(f.api);
    const onStarted = jest.fn();
    const onQueued = jest.fn();
    await wrap(
      <NewStocktakeScreen
        api={f.api}
        outbox={q.value}
        limited={limited}
        onBack={jest.fn()}
        onStarted={onStarted}
        onQueued={onQueued}
      />,
    );
    return { f, q, onStarted, onQueued };
  }

  async function pickPlace(name: RegExp) {
    await fireEvent.changeText(screen.getByTestId('new-stocktake-place-search'), 'li');
    await act(async () => {
      jest.advanceTimersByTime(400);
    });
    await fireEvent.press(await screen.findByLabelText(name));
  }

  it('a place, only that place, a name: Start sends it once with a key and opens the session', async () => {
    const { f, onStarted } = await openNew();
    expect(screen.getByTestId('new-stocktake-start')).toBeDisabled();
    await pickPlace(/^Library/);
    await fireEvent.press(screen.getByTestId('new-stocktake-below-no'));
    await fireEvent.changeText(screen.getByTestId('new-stocktake-name'), 'Library Q4 audit');
    await fireEvent.press(screen.getByTestId('new-stocktake-start'));
    await waitFor(() => expect(onStarted).toHaveBeenCalled());
    const [post] = f.posts();
    expect(post!.path).toBe('/v1/stocktakes');
    expect(post!.body).toEqual({
      name: 'Library Q4 audit',
      location_id: 'loc-lib',
      include_sublocations: false,
    });
    expect(post!.headers.get('idempotency-key')).toBeTruthy();
    expect(onStarted).toHaveBeenCalledWith(expect.objectContaining({ id: 's-new' }));
  });

  it('a saved filter (own and shared); a person limited to some locations must also name a place', async () => {
    const { f, onStarted } = await openNew(true);
    await fireEvent.press(screen.getByTestId('new-stocktake-by-filter'));
    await fireEvent.press(await screen.findByTestId('new-stocktake-filter-view-1'));
    expect(screen.getByLabelText('Chromebooks (shared)')).toBeTruthy();
    // limited: the place is still required
    expect(screen.getByTestId('new-stocktake-start')).toBeDisabled();
    await pickPlace(/^Library/);
    await fireEvent.press(screen.getByTestId('new-stocktake-start'));
    await waitFor(() => expect(onStarted).toHaveBeenCalled());
    expect(f.posts()[0]!.body).toEqual({
      location_id: 'loc-lib',
      include_sublocations: true,
      saved_view_id: 'view-1',
    });
  });

  it('a saved filter alone for an unlimited person; no answer: saved and the list says it starts later', async () => {
    const f = stocktakeServer({ offline: () => true });
    const q = await queueFor(f.api);
    const onQueued = jest.fn();
    await wrap(
      <NewStocktakeScreen
        api={f.api}
        outbox={q.value}
        limited={false}
        onBack={jest.fn()}
        onStarted={jest.fn()}
        onQueued={onQueued}
      />,
    );
    await fireEvent.press(screen.getByTestId('new-stocktake-by-filter'));
    await fireEvent.press(await screen.findByTestId('new-stocktake-filter-view-2'));
    await fireEvent.press(screen.getByTestId('new-stocktake-start'));
    await waitFor(() => expect(onQueued).toHaveBeenCalled());
    expect(q.value.snapshot.entries).toHaveLength(1);
    expect(q.value.snapshot.entries[0]!.body).toEqual({ saved_view_id: 'view-2' });
  });
});

// ---- counting -----------------------------------------------------------------------------------------

describe('counting a stocktake (MOB-06 session)', () => {
  it('header: name, progress, "0 of 3 found", the counters; the expected list with Found / Missing', async () => {
    const f = stocktakeServer();
    await openSession(f);
    expect(screen.getByTestId('stocktake-progress')).toHaveTextContent(/0%\s*0 of 3 found/);
    expect(screen.getByTestId('count-pending')).toHaveTextContent('Expected 3');
    expect(screen.getByTestId('count-found')).toHaveTextContent('Found 0');
    expect(screen.getByTestId('count-missing')).toHaveTextContent('Missing 0');
    expect(screen.getByTestId('count-unexpected')).toHaveTextContent('Unexp. 0');
    expect(await screen.findByTestId('item-item-001')).toHaveTextContent(/AT-001/);
    expect(screen.getByTestId('item-item-001-found')).toBeTruthy();
    expect(screen.getByTestId('item-item-001-missing')).toBeTruthy();
  });

  it('scan found, the same again (already counted), unexpected (the sheet), unknown: words, haptics, counts', async () => {
    const f = stocktakeServer();
    const onOpenAsset = jest.fn();
    const { feedback, memory } = await openSession(f, TECHNICIAN, { onOpenAsset });
    await screen.findByTestId('item-item-001');

    await scan('AT-001');
    await waitFor(() =>
      expect(screen.getByTestId('stocktake-last')).toHaveTextContent(/Last: AT-001\s*Found/),
    );
    expect(feedback.success).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('stocktake-progress')).toHaveTextContent(/33%\s*1 of 3 found/);
    expect(screen.getByTestId('count-pending')).toHaveTextContent('Expected 2');
    expect(screen.queryByTestId('item-item-001')).toBeNull();
    // tap the Last: line: the asset card
    await fireEvent.press(screen.getByTestId('stocktake-last'));
    expect(onOpenAsset).toHaveBeenCalledWith('AT-001');

    // the same label again after the repeat window: the server says duplicate, nothing changes
    await act(async () => {
      jest.advanceTimersByTime(2500);
    });
    await scan('AT-001');
    await waitFor(() =>
      expect(screen.getByTestId('stocktake-last-word')).toHaveTextContent('Already counted'),
    );
    expect(feedback.warning).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('count-found')).toHaveTextContent('Found 1');

    await scan('AT-911');
    expect(await screen.findByTestId('unexpected-sheet')).toBeTruthy();
    expect(screen.getByTestId('unexpected-question')).toHaveTextContent(
      'AT-911 is registered in Gym.',
    );
    expect(feedback.warning).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('unexpected-move')).toHaveTextContent('Move to Library');
    await fireEvent.press(screen.getByTestId('unexpected-move'));
    expect(screen.queryByTestId('unexpected-sheet')).toBeNull();
    await waitFor(() =>
      expect(memory.decisionsOf('s1')).toEqual({
        'item-x-AT-911': { action: 'move', tag: 'AT-911', reason: 'elsewhere' },
      }),
    );
    expect(screen.getByTestId('count-unexpected')).toHaveTextContent('Unexp. 1');

    await scan('NOPE-42');
    await waitFor(() =>
      expect(screen.getByTestId('stocktake-last')).toHaveTextContent(/Last: NOPE-42\s*Unknown/),
    );
    expect(feedback.error).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('count-unexpected')).toHaveTextContent('Unexp. 2');

    // the scans: one request each, each with its own key
    const scans = f.posts().filter((c) => c.path === '/v1/stocktakes/s1/scans');
    expect(scans.map((c) => c.body!.code)).toEqual(['AT-001', 'AT-001', 'AT-911', 'NOPE-42']);
    expect(new Set(scans.map((c) => c.headers.get('idempotency-key'))).size).toBe(4);

    // the Unexpected list: the choice is shown, a tap reopens the sheet; Ignore / Flag change it
    await fireEvent.press(screen.getByTestId('count-unexpected'));
    expect(await screen.findByTestId('item-item-x-AT-911-decision')).toHaveTextContent('To move');
    expect(screen.getByTestId('item-item-x-NOPE-42')).toHaveTextContent(/Unknown/);
    await fireEvent.press(screen.getByTestId('item-item-x-AT-911'));
    await fireEvent.press(await screen.findByTestId('unexpected-flag'));
    await waitFor(() =>
      expect(screen.getByTestId('item-item-x-AT-911-decision')).toHaveTextContent('Flagged'),
    );
  });

  it('Found / Missing buttons mark by hand (one request each), the row leaves, the counts follow', async () => {
    const f = stocktakeServer();
    const { feedback } = await openSession(f);
    await fireEvent.press(await screen.findByTestId('item-item-002-found'));
    await waitFor(() => expect(screen.getByTestId('count-found')).toHaveTextContent('Found 1'));
    await fireEvent.press(screen.getByTestId('item-item-003-missing'));
    await waitFor(() => expect(screen.getByTestId('count-missing')).toHaveTextContent('Missing 1'));
    expect(screen.queryByTestId('item-item-002')).toBeNull();
    expect(screen.queryByTestId('item-item-003')).toBeNull();
    const marks = f.posts().filter((c) => c.path.endsWith('/mark'));
    expect(marks.map((c) => [c.path, c.body])).toEqual([
      ['/v1/stocktakes/s1/items/item-002/mark', { result: 'found' }],
      ['/v1/stocktakes/s1/items/item-003/mark', { result: 'missing' }],
    ]);
    expect(marks.every((c) => c.headers.get('idempotency-key'))).toBe(true);
    expect(feedback.success).toHaveBeenCalled();
    // the Missing list: Found or back to not counted
    await fireEvent.press(screen.getByTestId('count-missing'));
    await fireEvent.press(await screen.findByTestId('item-item-003-pending'));
    await waitFor(() => expect(screen.getByTestId('count-missing')).toHaveTextContent('Missing 0'));
    expect(f.posts().at(-1)!.body).toEqual({ result: 'pending' });
  });

  it('Finish: the summary, mark the missing as lost, the flagged warning; Submit sends the resolutions', async () => {
    const f = stocktakeServer();
    const { memory, onDone } = await openSession(f);
    await screen.findByTestId('item-item-001');
    await scan('AT-001');
    await waitFor(() => expect(screen.getByTestId('count-found')).toHaveTextContent('Found 1'));
    await scan('AT-911');
    await fireEvent.press(await screen.findByTestId('unexpected-move'));
    await scan('AT-912');
    await fireEvent.press(await screen.findByTestId('unexpected-flag'));
    await scan('AT-913');
    await fireEvent.press(await screen.findByTestId('unexpected-ignore'));
    await fireEvent.press(screen.getByTestId('item-item-002-missing'));
    await waitFor(() => expect(screen.getByTestId('count-missing')).toHaveTextContent('Missing 1'));

    await fireEvent.press(screen.getByTestId('stocktake-finish'));
    expect(await screen.findByTestId('finish-found')).toHaveTextContent(/Found\s*1/);
    expect(screen.getByTestId('finish-missing')).toHaveTextContent(/Missing\s*1/);
    expect(screen.getByTestId('finish-pending')).toHaveTextContent(/Not counted yet\s*1/);
    expect(screen.getByTestId('finish-unexpected')).toHaveTextContent(/Unexpected\s*3/);
    expect(screen.getByTestId('finish-unknown')).toHaveTextContent(/Unknown codes\s*0/);
    expect(screen.getByTestId('finish-decisions')).toHaveTextContent(
      '1 to move here, 1 ignored, 1 flagged',
    );
    expect(screen.getByTestId('finish-flagged')).toHaveTextContent(
      /1 item is flagged for review\. It stays flagged after you submit and can be decided on the web/,
    );
    expect(screen.getByTestId('finish-lost-lost')).toHaveTextContent(
      'Mark the 2 missing assets as lost',
    );

    // Keep open: back to counting, nothing sent
    await fireEvent.press(screen.getByTestId('finish-keep-open'));
    expect(await screen.findByTestId('stocktake-strip')).toBeTruthy();
    expect(f.posts().some((c) => c.path.endsWith('/complete'))).toBe(false);

    await fireEvent.press(screen.getByTestId('stocktake-finish'));
    await fireEvent.press(await screen.findByTestId('finish-lost-lost'));
    await fireEvent.press(screen.getByTestId('finish-submit'));
    expect(await screen.findByTestId('stocktake-done-text')).toHaveTextContent(
      /Stocktake completed: 2 changes applied, 1 left as it was\./,
    );
    const done = f.posts().find((c) => c.path === '/v1/stocktakes/s1/complete')!;
    expect(done.headers.get('idempotency-key')).toBeTruthy();
    expect(done.body).toEqual({
      missing_action: 'mark_lost',
      unexpected_action: 'ignore',
      resolutions: [
        { item_id: 'item-x-AT-911', action: 'move' },
        { item_id: 'item-x-AT-913', action: 'ignore' },
      ],
    });
    // the session and its choices are forgotten on this phone
    expect(memory.decisionsOf('s1')).toEqual({});
    expect(memory.currentId()).toBeNull();
    await fireEvent.press(screen.getByTestId('stocktake-done-button'));
    expect(onDone).toHaveBeenCalled();
  });

  it('an Auditor (no asset:update): no Move in the sheet, no mark-lost choice, Submit ignores', async () => {
    const f = stocktakeServer();
    await openSession(f, AUDITOR);
    await screen.findByTestId('item-item-001');
    await scan('AT-911');
    expect(await screen.findByTestId('unexpected-sheet')).toBeTruthy();
    expect(screen.queryByTestId('unexpected-move')).toBeNull();
    await fireEvent.press(screen.getByTestId('unexpected-ignore'));
    await fireEvent.press(screen.getByTestId('stocktake-finish'));
    await screen.findByTestId('finish-found');
    expect(screen.queryByTestId('finish-lost')).toBeNull();
    await fireEvent.press(screen.getByTestId('finish-submit'));
    await screen.findByTestId('stocktake-done-text');
    expect(f.posts().find((c) => c.path.endsWith('/complete'))!.body).toEqual({
      missing_action: 'ignore',
      unexpected_action: 'ignore',
      resolutions: [{ item_id: 'item-x-AT-911', action: 'ignore' }],
    });
  });

  it('a checked-out asset found here: who holds it, the due date or Overdue, Check in here (no Move); Submit sends check_in', async () => {
    const f = stocktakeServer();
    const { memory, feedback } = await openSession(f, CHECKS_IN);
    await screen.findByTestId('item-item-001');

    await scan('MOB-801');
    expect(await screen.findByTestId('unexpected-sheet')).toBeTruthy();
    expect(screen.getByTestId('unexpected-question')).toHaveTextContent(
      'MOB-801 is checked out to Julie Dahl, but it was found here.',
    );
    expect(screen.getByTestId('unexpected-due')).toHaveTextContent('Due 10 Dec 2026');
    expect(screen.queryByTestId('unexpected-overdue')).toBeNull();
    expect(screen.queryByTestId('unexpected-move')).toBeNull();
    expect(screen.getByTestId('unexpected-ignore')).toBeTruthy();
    expect(screen.getByTestId('unexpected-flag')).toBeTruthy();
    expect(screen.getByTestId('unexpected-close')).toHaveTextContent('Decide later');
    const checkIn = screen.getByTestId('unexpected-checkin');
    expect(checkIn).toHaveTextContent('Check in here');
    expect(checkIn).toBeEnabled();
    expect(screen.queryByTestId('unexpected-checkin-reason')).toBeNull();
    // the Last: line and the haptic (unexpected: a warning)
    expect(screen.getByTestId('stocktake-last')).toHaveTextContent(
      /Last: MOB-801: checked out to Julie Dahl, found here\s*Unexpected/,
    );
    expect(feedback.warning).toHaveBeenCalledTimes(1);
    await fireEvent.press(checkIn);
    expect(screen.queryByTestId('unexpected-sheet')).toBeNull();
    await waitFor(() =>
      expect(memory.decisionsOf('s1')['item-x-MOB-801']).toEqual({
        action: 'check_in',
        tag: 'MOB-801',
        reason: 'checked_out',
      }),
    );

    // overdue: the badge; a holder without a name
    await scan('MOB-899');
    await screen.findByTestId('unexpected-sheet');
    expect(screen.getByTestId('unexpected-overdue')).toHaveTextContent('Overdue');
    expect(screen.getByTestId('unexpected-due')).toHaveTextContent(/Was due 20 Nov 2026/);
    await fireEvent.press(screen.getByTestId('unexpected-close'));
    await scan('MOB-898');
    await screen.findByTestId('unexpected-sheet');
    expect(screen.getByTestId('unexpected-question')).toHaveTextContent(
      'MOB-898 is checked out to someone, but it was found here.',
    );
    await fireEvent.press(screen.getByTestId('unexpected-ignore'));

    // the list says who holds it and the choice
    await fireEvent.press(screen.getByTestId('count-unexpected'));
    expect(await screen.findByTestId('item-item-x-MOB-801')).toHaveTextContent(
      /checked out to Julie Dahl/,
    );
    expect(screen.getByTestId('item-item-x-MOB-801-decision')).toHaveTextContent('To check in');

    await fireEvent.press(screen.getByTestId('stocktake-finish'));
    expect(await screen.findByTestId('finish-checked-out')).toHaveTextContent(
      /Checked out, found here\s*3/,
    );
    expect(screen.getByTestId('finish-decisions')).toHaveTextContent(
      /^1 to check in here, 1 ignored, 1 without a choice/,
    );
    await fireEvent.press(screen.getByTestId('finish-submit'));
    await screen.findByTestId('stocktake-done-text');
    const done = f.posts().filter((c) => c.path === '/v1/stocktakes/s1/complete');
    expect(done).toHaveLength(1);
    expect(done[0]!.body).toEqual({
      missing_action: 'ignore',
      unexpected_action: 'ignore',
      resolutions: [
        { item_id: 'item-x-MOB-801', action: 'check_in' },
        { item_id: 'item-x-MOB-898', action: 'ignore' },
      ],
    });
  });

  it('Check in here is disabled with the reason for a role without asset:checkin (and never sent)', async () => {
    const f = stocktakeServer();
    const { memory } = await openSession(f, AUDITOR);
    await screen.findByTestId('item-item-001');
    await scan('MOB-801');
    await screen.findByTestId('unexpected-sheet');
    const checkIn = screen.getByTestId('unexpected-checkin');
    expect(checkIn).toBeDisabled();
    expect(checkIn.props.accessibilityHint).toBe('Your role cannot check assets in.');
    expect(screen.getByTestId('unexpected-checkin-reason')).toHaveTextContent(
      'Your role cannot check assets in.',
    );
    expect(screen.queryByTestId('unexpected-move')).toBeNull();
    await fireEvent.press(checkIn);
    expect(screen.getByTestId('unexpected-sheet')).toBeTruthy();
    expect(memory.decisionsOf('s1')).toEqual({});
  });

  it('an asset registered inside the counted place: said so, no Move (only Ignore / Flag)', async () => {
    const f = stocktakeServer();
    await openSession(f, CHECKS_IN);
    await screen.findByTestId('item-item-001');
    await scan('AT-701');
    await screen.findByTestId('unexpected-sheet');
    expect(screen.getByTestId('unexpected-question')).toHaveTextContent(
      'AT-701 is registered in Library / Shelf A, inside this place.',
    );
    expect(screen.queryByTestId('unexpected-move')).toBeNull();
    expect(screen.queryByTestId('unexpected-checkin')).toBeNull();
    expect(screen.getByTestId('unexpected-ignore')).toBeTruthy();
    expect(screen.getByTestId('unexpected-flag')).toBeTruthy();
  });

  it('Flag for review is sent at once through the queue; another choice clears it the same way', async () => {
    const f = stocktakeServer();
    const { q, memory } = await openSession(f, CHECKS_IN);
    await screen.findByTestId('item-item-001');
    await scan('MOB-801');
    await fireEvent.press(await screen.findByTestId('unexpected-flag'));
    await waitFor(() => expect(f.items.find((i) => i.id === 'item-x-MOB-801')!.flagged).toBe(true));
    const flags = () => f.posts().filter((c) => c.path.endsWith('/flag'));
    expect(flags().map((c) => [c.path, c.body])).toEqual([
      ['/v1/stocktakes/s1/items/item-x-MOB-801/flag', { flagged: true }],
    ]);
    expect(flags()[0]!.headers.get('idempotency-key')).toBeTruthy();
    expect(memory.decisionsOf('s1')['item-x-MOB-801']!.action).toBe('flag');

    // the list shows it flagged; Check in here replaces the flag and clears it on the server
    await fireEvent.press(screen.getByTestId('count-unexpected'));
    await waitFor(() =>
      expect(screen.getByTestId('item-item-x-MOB-801-decision')).toHaveTextContent('Flagged'),
    );
    await fireEvent.press(screen.getByTestId('item-item-x-MOB-801'));
    await fireEvent.press(await screen.findByTestId('unexpected-checkin'));
    await waitFor(() =>
      expect(f.items.find((i) => i.id === 'item-x-MOB-801')!.flagged).toBe(false),
    );
    expect(flags().map((c) => c.body)).toEqual([{ flagged: true }, { flagged: false }]);
    expect(new Set(flags().map((c) => c.headers.get('idempotency-key'))).size).toBe(2);
    await waitFor(() =>
      expect(screen.getByTestId('item-item-x-MOB-801-decision')).toHaveTextContent('To check in'),
    );
    // Ignore of an item never flagged sends nothing more
    await scan('AT-911');
    await fireEvent.press(await screen.findByTestId('unexpected-ignore'));
    await settle();
    expect(flags()).toHaveLength(2);
    expect(q.value.snapshot.entries).toEqual([]);
  });

  it('Flag without an answer waits in the queue (its key) and is sent once back online; closed: refused, not queued', async () => {
    let offline = false;
    const f = stocktakeServer({ offline: () => offline });
    const { q } = await openSession(f, CHECKS_IN);
    await screen.findByTestId('item-item-001');
    await scan('AT-911');
    await screen.findByTestId('unexpected-sheet');
    offline = true;
    await fireEvent.press(screen.getByTestId('unexpected-flag'));
    await waitFor(() => expect(q.value.snapshot.entries).toHaveLength(1));
    const entry = q.value.snapshot.entries[0]!;
    expect(entry).toMatchObject({ kind: 'stocktake-flag', assetId: 'stocktake:s1' });
    offline = false;
    await act(async () => {
      await q.value.drain();
    });
    expect(q.value.snapshot.entries).toEqual([]);
    expect(f.items.find((i) => i.id === 'item-x-AT-911')!.flagged).toBe(true);
    const sent = f.posts().filter((c) => c.path.endsWith('/flag'));
    expect(new Set(sent.map((c) => c.headers.get('idempotency-key')))).toEqual(
      new Set([entry.key]),
    );

    // the stocktake is completed elsewhere meanwhile: clearing the flag is refused (409), not queued
    f.state.status = 'completed';
    await fireEvent.press(screen.getByTestId('count-unexpected'));
    await fireEvent.press(await screen.findByTestId('item-item-x-AT-911'));
    await fireEvent.press(await screen.findByTestId('unexpected-ignore'));
    expect(await screen.findByTestId('stocktake-notice')).toHaveTextContent(/Stocktake closed/);
    expect(q.value.snapshot.entries).toEqual([]);
    await waitFor(() => expect(screen.getByTestId('stocktake-closed')).toBeTruthy());
  });

  it('Cancel the stocktake is asked twice, sent through the queue, and goes back to the list', async () => {
    const f = stocktakeServer();
    const { onDone } = await openSession(f);
    await fireEvent.press(screen.getByTestId('stocktake-finish'));
    await fireEvent.press(await screen.findByTestId('finish-cancel'));
    expect(f.posts()).toHaveLength(0);
    await fireEvent.press(screen.getByTestId('finish-cancel-confirm'));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(f.posts().map((c) => c.path)).toEqual(['/v1/stocktakes/s1/cancel']);
  });

  it('no answer: the scan is saved ("counted when back online"); the drain counts it with the same key', async () => {
    let offline = true;
    const f = stocktakeServer({ offline: () => offline });
    const { q, feedback } = await openSession(f);
    await screen.findByTestId('item-item-001');
    await scan('AT-001');
    await waitFor(() =>
      expect(screen.getByTestId('stocktake-last')).toHaveTextContent(/Last: AT-001\s*Saved/),
    );
    expect(feedback.warning).toHaveBeenCalled();
    await act(async () => {
      jest.advanceTimersByTime(2500);
    });
    await scan('AT-002');
    await waitFor(() =>
      expect(screen.getByTestId('stocktake-waiting')).toHaveTextContent(/^2 scans saved/),
    );
    expect(q.value.snapshot.entries).toHaveLength(2);
    const keys = q.value.snapshot.entries.map((e) => e.key);
    expect(screen.getByTestId('count-found')).toHaveTextContent('Found 0');

    offline = false;
    await act(async () => {
      await q.value.drain();
    });
    await waitFor(() => expect(screen.getByTestId('count-found')).toHaveTextContent('Found 2'));
    expect(q.value.snapshot.entries).toHaveLength(0);
    const sent = f.posts().filter((c) => c.path.endsWith('/scans'));
    // failed tries (the scan itself, the drain the second scan started) and then each scan once, in
    // order, always with the key it got when it was scanned
    expect(sent.slice(-2).map((c) => c.headers.get('idempotency-key'))).toEqual(keys);
    expect(new Set(sent.map((c) => c.headers.get('idempotency-key')))).toEqual(new Set(keys));
    expect(f.counts().found).toBe(2);
  });

  it('offline, a scanned QR label reads "the scanned label" until the answer names its tag; seen once, its tag (B.51)', async () => {
    let offline = true;
    const f = stocktakeServer({ offline: () => offline });
    const { q } = await openSession(f);
    await screen.findByTestId('item-item-001');
    await scan(`http://192.168.1.101:3001/s/${LABEL_001}`);
    await waitFor(() =>
      expect(screen.getByTestId('stocktake-last')).toHaveTextContent(
        /^Last: the scanned label\s*Saved$/,
      ),
    );
    expect(screen.getByTestId('stocktake-last').props.accessibilityLabel).toBe(
      'Last: the scanned label Saved. No connection: the scanned label is saved and will be counted when back online.',
    );
    const [entry] = q.value.snapshot.entries;
    expect(entry!.summary).toBe('Count the scanned label in Library Q4 audit');
    expect(entry!.assetTag).toBe('');
    expect(entry!.body).toEqual({ code: LABEL_001 });

    offline = false;
    await act(async () => {
      await q.value.drain();
    });
    await waitFor(() =>
      expect(screen.getByTestId('stocktake-last')).toHaveTextContent(/^Last: AT-001\s*Found$/),
    );

    // the same label again offline: the phone knows its tag now
    offline = true;
    await act(async () => {
      jest.advanceTimersByTime(2500);
    });
    await scan(`http://192.168.1.101:3001/s/${LABEL_001}`);
    await waitFor(() =>
      expect(screen.getByTestId('stocktake-last')).toHaveTextContent(/^Last: AT-001\s*Saved$/),
    );
    expect(q.value.snapshot.entries.at(-1)!.summary).toBe('Count AT-001 in Library Q4 audit');
    // a typed tag or a barcode stays as is
    await act(async () => {
      jest.advanceTimersByTime(2500);
    });
    await scan('AT-002');
    await waitFor(() =>
      expect(screen.getByTestId('stocktake-last')).toHaveTextContent(/^Last: AT-002\s*Saved$/),
    );
  });

  it('a closed stocktake refuses the scan (409): shown, never queued, scanning stops', async () => {
    const f = stocktakeServer({ closed: true });
    const { q, feedback } = await openSession(f);
    await screen.findByTestId('item-item-001');
    await scan('AT-001');
    expect(await screen.findByTestId('stocktake-notice')).toHaveTextContent(/Stocktake closed/);
    expect(feedback.error).toHaveBeenCalled();
    expect(q.value.snapshot.entries).toEqual([]);
    await waitFor(() => expect(screen.getByTestId('stocktake-closed')).toBeTruthy());
    expect(screen.queryByTestId('stocktake-strip')).toBeNull();
  });

  it('a completed stocktake opens read-only (no scanner, no mark buttons, Summary)', async () => {
    const f = stocktakeServer({ status: 'completed' });
    await openSession(f);
    expect(await screen.findByTestId('stocktake-closed')).toHaveTextContent(/completed/);
    expect(screen.queryByTestId('stocktake-strip')).toBeNull();
    await screen.findByTestId('item-item-001');
    expect(screen.queryByTestId('item-item-001-found')).toBeNull();
    expect(screen.getByTestId('stocktake-finish')).toHaveTextContent('Summary');
  });

  it('200 scans stay responsive: counts from each answer, the list is read once, rows not refetched', async () => {
    const f = stocktakeServer({ expected: 200 });
    camera.permission.granted = false;
    await openSession(f);
    await screen.findByTestId('item-item-001');
    const reads = () =>
      f.calls.filter((c) => c.method === 'GET' && c.path.endsWith('/items')).length;
    const before = reads();
    const started = Date.now();
    for (let i = 1; i <= 200; i++) {
      await fireEvent.changeText(
        screen.getByTestId('stocktake-strip-code'),
        `AT-${String(i).padStart(3, '0')}`,
      );
      await fireEvent.press(screen.getByTestId('stocktake-strip-add'));
      await settle();
    }
    await waitFor(() =>
      expect(screen.getByTestId('stocktake-progress')).toHaveTextContent(/100%\s*200 of 200 found/),
    );
    expect(f.posts().filter((c) => c.path.endsWith('/scans'))).toHaveLength(200);
    expect(reads()).toBe(before);
    expect(screen.getByTestId('count-pending')).toHaveTextContent('Expected 0');
    expect(Date.now() - started).toBeLessThan(60_000);
    expect(
      within(screen.getByTestId('stocktake-screen')).queryByTestId('item-item-200'),
    ).toBeNull();
  });
});

// ---- resume -------------------------------------------------------------------------------------------

describe('resume after the app was killed', () => {
  it('the open session is remembered (current) and its choices survive a new start', async () => {
    const f = stocktakeServer();
    const { storage, memory } = await openSession(f);
    await waitFor(() => expect(memory.currentId()).toBe('s1'));
    await scan('AT-911');
    await fireEvent.press(await screen.findByTestId('unexpected-flag'));
    await waitFor(() => expect(storage.text()).toMatch(/item-x-AT-911/));
    const again = await StocktakeMemory.open(storage, 'srv me');
    expect(again.currentId()).toBe('s1');
    expect(again.decisionsOf('s1')['item-x-AT-911']).toEqual({
      action: 'flag',
      tag: 'AT-911',
      reason: 'elsewhere',
    });
  });

  it('Back leaves the session on purpose: it is not reopened at the next start', async () => {
    const f = stocktakeServer();
    const { memory } = await openSession(f);
    await waitFor(() => expect(memory.currentId()).toBe('s1'));
    await fireEvent.press(screen.getByTestId('stocktake-back'));
    await waitFor(() => expect(memory.currentId()).toBeNull());
  });
});

// ---- Home ---------------------------------------------------------------------------------------------

describe("Home's Stocktake entry", () => {
  const me = (permissions: string[], role = 'Technician') =>
    ({
      user: { id: 'u', display_name: 'Tess', email: 't@x.org' },
      tenant: { id: 't', name: 'Acme', slug: 'acme' },
      permissions,
      location_scope: null,
      mfa_enrolment_required: false,
      role,
    }) as unknown as Me;

  it('a technician opens the stocktakes; a stocktake left open offers Continue', async () => {
    const onStocktake = jest.fn();
    const onResume = jest.fn();
    await wrap(
      <HomeScreen
        me={me(TECHNICIAN)}
        api={null}
        onScan={jest.fn()}
        onStocktake={onStocktake}
        onResumeStocktake={onResume}
      />,
    );
    const entry = screen.getByTestId('action-stocktake');
    // 0.3.6: the tile shows the title; the subtitle is read with it (ED-55).
    expect(entry).toHaveTextContent(/Stocktake/);
    expect(entry.props.accessibilityLabel).toMatch(/Audit a room by scanning/);
    expect(entry.props.accessibilityLabel).not.toMatch(/coming in/);
    await fireEvent.press(entry);
    expect(onStocktake).toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId('home-resume-stocktake'));
    expect(onResume).toHaveBeenCalled();
  });

  it('a viewer has no Stocktake entry', async () => {
    await wrap(
      <HomeScreen
        me={me(['asset:read', 'location:read', 'stocktake:read'], 'Viewer')}
        api={null}
        onScan={jest.fn()}
        onStocktake={jest.fn()}
      />,
    );
    expect(screen.queryByTestId('action-stocktake')).toBeNull();
  });
});
