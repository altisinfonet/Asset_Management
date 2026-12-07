import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { json, routedApi, wrap } from '@/test/routed';
import { ASSET_FILTERS, filterQuery, mergePages } from '@/lib/assets-list';
import { AssetsScreen } from './AssetsScreen';

/** The Assets tab (0.3.6, ED-55) over a routed fake of `GET /v1/assets`. */
function asset(n: number, over: Record<string, unknown> = {}) {
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    asset_tag: `AT-${String(n).padStart(5, '0')}`,
    name: `Chromebook ${n}`,
    label_code: `LC${n}`,
    category_id: 'c',
    status_id: 's',
    custom_data: {},
    status: { id: 's', name: 'Ready', state_type: 'deployable' },
    current_assignment: null,
    ...over,
  };
}

function server(total = 30, { fail = false } = {}) {
  const all = Array.from({ length: total }, (_, i) => asset(i + 1));
  return routedApi((call) => {
    if (call.path !== '/v1/assets') return null;
    if (fail) return json(503, { code: 'unavailable', detail: 'Down.' });
    let rows = all;
    const q = call.query.get('q');
    if (q) rows = rows.filter((a) => a.name.includes(q) || a.asset_tag.includes(q));
    if (call.query.get('overdue') === 'true')
      rows = [asset(99, { name: 'Late laptop', current_assignment: { overdue: true } })];
    const start = Number(call.query.get('cursor') ?? 0);
    const limit = Number(call.query.get('limit'));
    const page = rows.slice(start, start + limit);
    const more = start + limit < rows.length;
    return json(200, {
      data: page,
      page: { next_cursor: more ? String(start + limit) : null, has_more: more },
    });
  });
}

describe('the Assets tab', () => {
  it('lists the first page newest change first, opens the card, loads more at the end', async () => {
    const s = server(30);
    const onOpen = jest.fn();
    await wrap(<AssetsScreen api={s.api} onOpenAsset={onOpen} debounceMs={0} />);
    expect(await screen.findByText('Chromebook 1')).toBeTruthy();
    const first = s.calls[0]!;
    expect(first.query.get('limit')).toBe('25');
    expect(first.query.getAll('sort')).toEqual(['-updated_at']);
    await fireEvent.press(screen.getByTestId('asset-row-AT-00001'));
    expect(onOpen).toHaveBeenCalledWith('LC1');
    // The row reads its name, tag and status.
    expect(screen.getByLabelText('Chromebook 1, AT-00001, Ready')).toBeTruthy();
    await fireEvent(screen.getByTestId('assets-list'), 'endReached');
    await waitFor(() => expect(s.calls.some((c) => c.query.get('cursor') === '25')).toBe(true));
  });

  it('searches with q and filters with the chips (the Home count filters)', async () => {
    const s = server(30);
    await wrap(<AssetsScreen api={s.api} onOpenAsset={jest.fn()} debounceMs={0} />);
    await screen.findByText('Chromebook 1');
    await fireEvent.changeText(screen.getByLabelText('Search assets'), 'Chromebook 3');
    await waitFor(() => expect(s.calls.at(-1)!.query.get('q')).toBe('Chromebook 3'));
    await fireEvent.press(screen.getByRole('button', { name: 'Overdue' }));
    await waitFor(() => expect(s.calls.at(-1)!.query.get('overdue')).toBe('true'));
    expect(await screen.findByText('Late laptop')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Overdue' }).props.accessibilityState).toEqual({
      selected: true,
    });
  });

  it('says when nothing matches', async () => {
    const s = server(0);
    await wrap(<AssetsScreen api={s.api} onOpenAsset={jest.fn()} debounceMs={0} />);
    expect(await screen.findByText('No assets yet.')).toBeTruthy();
  });

  it('offline or on an error says so and offers Try again', async () => {
    const s = server(3, { fail: true });
    await wrap(<AssetsScreen api={s.api} onOpenAsset={jest.fn()} debounceMs={0} />);
    expect(await screen.findByText('Could not load the assets.')).toBeTruthy();
    const before = s.calls.length;
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(s.calls.length).toBeGreaterThan(before));
  });

  it('the filters are the list filters of the Home counts; pages never repeat an asset', () => {
    expect(filterQuery('ready')).toEqual({ state_type: ['deployable'] });
    expect(filterQuery('out')).toEqual({ assigned: true });
    expect(filterQuery('overdue')).toEqual({ overdue: true });
    expect(filterQuery('repair')).toEqual({ state_type: ['undeployable'] });
    // AT-033: the chip counts every undeployable status (Broken too), so it says so, as the web does
    expect(ASSET_FILTERS.find((f) => f.key === 'repair')?.label).toBe('Not deployable');
    expect(filterQuery('all')).toEqual({});
    const a = asset(1) as never;
    const b = asset(2) as never;
    expect(mergePages([a], [a, b])).toEqual([a, b]);
  });
});
