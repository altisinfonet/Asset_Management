import { ApiError } from '@assettracker/api-client';
import {
  cardFromResolve,
  clearHandoffs,
  enrichCard,
  formatDay,
  handOff,
  stateTone,
  takeHandoff,
} from './asset-card';
import type { ScanResolveResult } from './scan';

const asset = (over: Record<string, unknown> = {}) =>
  ({
    id: 'a1',
    asset_tag: 'AT-00124',
    label_code: 'AB12CD34',
    name: null,
    serial: '5CG1234XYZ',
    category_id: 'c1',
    status_id: 's1',
    custom_data: {},
    status: { id: 's1', name: 'Ready to deploy', state_type: 'deployable' },
    current_assignment: null,
    image_attachment_id: null,
    ...over,
  }) as unknown as ScanResolveResult['asset'];

const resolved = (a = asset(), allowed: string[] = ['checkout']) =>
  ({
    match_type: 'label_code',
    entity_type: 'asset',
    asset: a,
    allowed_actions: allowed,
  }) as unknown as ScanResolveResult;

/** A fake typed client: `GET(path, {params})` answered from a table; a missing entry is a 404. */
function fakeApi(routes: Record<string, unknown>) {
  const calls: string[] = [];
  const GET = jest.fn(async (path: string, init?: { params?: { path?: { id?: string } } }) => {
    const key = path.replace('{id}', init?.params?.path?.id ?? '');
    calls.push(key);
    if (!(key in routes)) throw new ApiError(`GET ${key} failed with 404`, 404);
    const value = routes[key];
    if (value instanceof Error) throw value;
    return { data: value };
  });
  return { api: { GET } as never, calls };
}

describe('cardFromResolve', () => {
  it('an asset in stock: status, no holder, no due date', () => {
    const card = cardFromResolve(resolved());
    expect(card).toMatchObject({
      id: 'a1',
      tag: 'AT-00124',
      labelCode: 'AB12CD34',
      title: 'AT-00124',
      status: { name: 'Ready to deploy', stateType: 'deployable' },
      holder: null,
      due: null,
      overdue: false,
      archived: false,
      allowed: ['checkout'],
    });
    // the rest is still loading
    expect(card.model).toBeUndefined();
    expect(card.location).toBeUndefined();
    expect(card.photoUrl).toBeUndefined();
  });

  it('checked out to a person, overdue', () => {
    const card = cardFromResolve(
      resolved(
        asset({
          name: 'Chromebook 3100',
          current_assignment: {
            assignment_id: 'x',
            target_type: 'person',
            target_id: 'p',
            target_name: 'J. Okafor',
            checked_out_at: '2026-11-01T08:00:00Z',
            expected_return: '2026-11-20',
            overdue: true,
          },
        }),
        ['checkin', 'transfer'],
      ),
    );
    expect(card).toMatchObject({
      title: 'Chromebook 3100',
      holder: { type: 'person', name: 'J. Okafor' },
      due: '2026-11-20',
      overdue: true,
    });
  });

  it('checked out to a location without a return date; archived', () => {
    const card = cardFromResolve(
      resolved(
        asset({
          archived_at: '2026-11-30T00:00:00Z',
          current_assignment: {
            assignment_id: 'x',
            target_type: 'location',
            target_id: 'l',
            target_name: 'Library',
            checked_out_at: '2026-11-01T08:00:00Z',
            expected_return: null,
            overdue: false,
          },
        }),
        [],
      ),
    );
    expect(card).toMatchObject({
      holder: { type: 'location', name: 'Library' },
      due: null,
      overdue: false,
      archived: true,
      allowed: [],
    });
  });
});

describe('enrichCard', () => {
  const base = cardFromResolve(resolved(asset({ image_attachment_id: 'img1' })));

  it('adds the model with its manufacturer, the category, the location path and the thumbnail', async () => {
    const { api, calls } = fakeApi({
      '/v1/assets/a1': {
        ...asset({ image_attachment_id: 'img1' }),
        expanded: {
          model: { id: 'm1', name: 'Latitude 7440', manufacturer_id: 'mf1' },
          category: { id: 'c1', name: 'Laptops' },
          location: { id: 'l3', name: 'Room 204', ancestor_ids: ['l1', 'l2', 'l3'] },
        },
      },
      '/v1/manufacturers/mf1': { id: 'mf1', name: 'Dell' },
      '/v1/locations/l1': { id: 'l1', name: 'North Campus' },
      '/v1/locations/l2': { id: 'l2', name: 'Block B' },
      '/v1/attachments/img1': {
        id: 'img1',
        thumbnail_url: 'https://files/t.webp',
        download_url: 'https://files/full.jpg',
      },
    });
    const card = await enrichCard(api, base);
    expect(card).toMatchObject({
      title: 'Latitude 7440',
      model: 'Dell Latitude 7440',
      category: 'Laptops',
      location: 'North Campus / Block B / Room 204',
      photoUrl: 'https://files/t.webp',
      allowed: ['checkout'],
    });
    expect(calls).toContain('/v1/assets/a1');
  });

  it('a location above the user scope (404) is left out of the path; no thumbnail yet uses the picture', async () => {
    const { api } = fakeApi({
      '/v1/assets/a1': {
        ...asset({ image_attachment_id: 'img1' }),
        expanded: {
          model: { id: 'm1', name: 'Latitude 7440', manufacturer_id: null },
          category: null,
          location: { id: 'l3', name: 'Room 204', ancestor_ids: ['l1', 'l2', 'l3'] },
        },
      },
      '/v1/locations/l2': { id: 'l2', name: 'Block B' },
      '/v1/attachments/img1': {
        id: 'img1',
        thumbnail_url: null,
        download_url: 'https://files/full.jpg',
      },
    });
    const card = await enrichCard(api, base);
    expect(card).toMatchObject({
      model: 'Latitude 7440',
      category: null,
      location: 'Block B / Room 204',
      photoUrl: 'https://files/full.jpg',
    });
  });

  it('no picture, no location, no model', async () => {
    const { api, calls } = fakeApi({
      '/v1/assets/a1': {
        ...asset(),
        expanded: { model: null, category: { id: 'c', name: 'Laptops' }, location: null },
      },
    });
    const card = await enrichCard(api, cardFromResolve(resolved()));
    expect(card).toMatchObject({
      model: null,
      location: null,
      photoUrl: null,
      category: 'Laptops',
    });
    expect(calls.some((c) => c.startsWith('/v1/attachments'))).toBe(false);
  });

  it('a picture that cannot be read (still being scanned, offline) is no picture', async () => {
    const { api } = fakeApi({
      '/v1/assets/a1': { ...asset({ image_attachment_id: 'img1' }), expanded: {} },
      '/v1/attachments/img1': new Error('offline'),
    });
    expect((await enrichCard(api, base)).photoUrl).toBeNull();
  });

  it('the asset cannot be read again (offline): the card keeps what it had, the rest reads "-"', async () => {
    const { api } = fakeApi({});
    const card = await enrichCard(api, base);
    expect(card).toMatchObject({ tag: 'AT-00124', model: null, location: null, photoUrl: null });
  });
});

describe('handoff', () => {
  it('is taken once, by its code', () => {
    handOff('AB12CD34', resolved(), 5, 'camera');
    expect(takeHandoff('OTHER')).toBeUndefined();
    expect(takeHandoff('AB12CD34')).toMatchObject({ startedAt: 5, source: 'camera' });
    expect(takeHandoff('AB12CD34')).toBeUndefined();
    handOff('AB12CD34', resolved(), 6, 'manual');
    clearHandoffs();
    expect(takeHandoff('AB12CD34')).toBeUndefined();
  });
});

describe('formatDay and stateTone', () => {
  it('formats a date without a time-zone shift', () => {
    expect(formatDay('2026-12-18')).toBe('18 Dec 2026');
    expect(formatDay('2026-01-01')).toBe('1 Jan 2026');
    expect(formatDay('garbage')).toBe('garbage');
  });

  it('colours as the web badge does', () => {
    expect(stateTone('deployable')).toBe('success');
    expect(stateTone('deployed')).toBe('primary');
    expect(stateTone('pending')).toBe('info');
    expect(stateTone('undeployable')).toBe('warning');
    expect(stateTone('lost')).toBe('danger');
    expect(stateTone('archived')).toBe('neutral');
  });
});
