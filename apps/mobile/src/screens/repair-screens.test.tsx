/**
 * The repair log on the phone (MOB-08, M3-FLOW-05; ED-49) and the card's Repairs and custody photos:
 * log a repair with date, what happened, cost in the organisation's currency, the in-repair status and
 * a photo (uploaded against the asset, linked by the create); a checked-out asset is refused as on the
 * web; close a repair with its ETag, the final cost and the status after; the card lists open and
 * recent repairs with Close repair, and the photos of the last check-out and check-in.
 */
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { NetworkError } from '@/lib/auth-client';
import { type Call, json, okUploader, queueFor, routedApi, wrap } from '@/test/routed';
import { AssetCardScreen } from './AssetCardScreen';
import { RepairScreen } from './RepairScreen';

const asset = (over: Record<string, unknown> = {}) => ({
  id: 'a1',
  asset_tag: 'AT-00125',
  label_code: 'LC125',
  name: 'Chromebook 3100',
  serial: null,
  location_id: 'l1',
  status: { id: 's1', name: 'Ready to deploy', state_type: 'deployable' },
  current_assignment: null,
  image_attachment_id: null,
  ...over,
});

const REPAIR = {
  id: 'r1',
  asset_id: 'a1',
  kind: 'repair',
  title: 'Cracked screen',
  reported_at: '2026-11-30T12:00:00.000Z',
  status: 'open',
  cost: { amount_minor: 6400, currency: 'USD' },
  restore_status_id: null,
  completed_at: null,
};

function api(
  opts: {
    a?: ReturnType<typeof asset>;
    allowed?: string[];
    offline?: boolean;
    on?: (c: Call) => Response | null | undefined;
  } = {},
) {
  const a = opts.a ?? asset();
  return routedApi((c) => {
    if (opts.offline && c.method === 'POST' && !c.path.startsWith('/v1/attachments'))
      throw new NetworkError();
    const custom = opts.on?.(c);
    if (custom) return custom;
    switch (`${c.method} ${c.path}`) {
      case 'GET /v1/scan/resolve':
        return json(200, {
          match_type: 'label_code',
          entity_type: 'asset',
          asset: a,
          allowed_actions: opts.allowed ?? ['checkout', 'open_repair'],
        });
      case 'GET /v1/assets/a1':
        return json(200, a, { etag: 'W/"3"' });
      case 'GET /v1/status-labels':
        return json(200, {
          data: [
            { id: 's1', name: 'Ready to deploy', state_type: 'deployable' },
            { id: 's9', name: 'In repair', state_type: 'undeployable' },
            { id: 's8', name: 'Broken', state_type: 'undeployable' },
          ],
          page: {},
        });
      case 'GET /v1/repairs/r1':
        return json(200, REPAIR, { etag: 'W/"7"' });
      case 'POST /v1/repairs':
        return json(201, { ...REPAIR, id: 'r2' }, { etag: 'W/"1"' });
      case 'POST /v1/repairs/r1/complete':
        return json(200, { ...REPAIR, status: 'completed' }, { etag: 'W/"8"' });
      case 'POST /v1/attachments':
        return json(201, {
          attachment: { id: 'att-1', scan_status: 'pending' },
          upload: { method: 'PUT', url: 'http://minio:9000/b/k?sig', headers: {} },
        });
      case 'POST /v1/attachments/att-1/complete':
        return json(200, { id: 'att-1', scan_status: 'pending' });
      case 'GET /v1/attachments/att-1':
        return json(200, { id: 'att-1', scan_status: 'clean' });
      default:
        return null;
    }
  });
}

async function openRepair(f: ReturnType<typeof api>, extra: Record<string, unknown> = {}) {
  const q = await queueFor(f.api);
  const onClose = jest.fn();
  await wrap(
    <RepairScreen
      api={f.api}
      mode="open"
      code="LC125"
      currency="USD"
      outbox={q.value}
      uploader={okUploader}
      onClose={onClose}
      feedback={{ ok: jest.fn(), warn: jest.fn() }}
      prepare={async (p) => ({
        uri: `file:///doc/outbox/photos/${p.uri.split('/').pop()}`,
        size: 300,
        filename: 'photo.jpg',
        contentType: 'image/jpeg',
        createKey: 'ck-1',
        width: 1600,
        height: 1200,
      })}
      takePicture={async () => ({ uri: 'file:///cache/cam.jpg', width: 1200, height: 900 })}
      {...extra}
    />,
  );
  await screen.findByTestId('repair-what-field');
  return { q, onClose };
}

describe('log a repair (FLOW-05)', () => {
  it('date, what happened, cost in USD, In repair preselected, a photo linked; Repair logged', async () => {
    const f = api();
    await openRepair(f);
    expect(screen.getByTestId('repair-title')).toHaveTextContent('Log repair AT-00125');
    // the first in-repair status is preselected, as on the web
    expect(screen.getByTestId('repair-status-s9').props.accessibilityState.checked).toBe(true);
    expect(screen.getByText(/In USD\./)).toBeTruthy();
    await fireEvent.press(screen.getByTestId('repair-submit'));
    expect(await screen.findByText('Describe what needs doing.')).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId('repair-what-field'), 'Cracked screen');
    await fireEvent.changeText(screen.getByTestId('repair-cost'), '64.5');
    await fireEvent.press(screen.getByTestId('repair-date-yesterday'));
    await fireEvent.press(screen.getByTestId('photo-take'));
    await fireEvent.press(await screen.findByTestId('photo-shutter'));
    await waitFor(() =>
      expect(screen.getByTestId('photo-0-status')).toHaveTextContent(/checked for viruses|Ready/),
    );
    await fireEvent.press(screen.getByTestId('repair-submit'));
    expect(await screen.findByTestId('repair-done-title')).toHaveTextContent('Repair logged');
    const post = f.calls.find((c) => c.method === 'POST' && c.path === '/v1/repairs')!;
    expect(post.headers.get('idempotency-key')).toBeTruthy();
    expect(post.body).toEqual({
      asset_id: 'a1',
      kind: 'repair',
      title: 'Cracked screen',
      reported_at: expect.stringMatching(/T12:00:00\.000Z$/),
      cost: { amount_minor: 6450, currency: 'USD' },
      set_status_id: 's9',
      attachment_ids: ['att-1'],
    });
    // the photo was uploaded against the asset (the create moves it to the repair)
    const created = f.calls.find((c) => c.path === '/v1/attachments')!;
    expect(created.body).toMatchObject({ entity_type: 'asset', entity_id: 'a1', kind: 'photo' });
  });

  it('a checked-out asset: check it in first (no request)', async () => {
    const f = api({
      a: asset({
        current_assignment: { target_type: 'person', target_id: 'p1', target_name: 'J. Okafor' },
      }),
      allowed: ['checkin'],
    });
    const q = await queueFor(f.api);
    await wrap(
      <RepairScreen
        api={f.api}
        mode="open"
        code="LC125"
        currency="USD"
        outbox={q.value}
        uploader={okUploader}
        onClose={jest.fn()}
      />,
    );
    expect(await screen.findByTestId('repair-not-allowed')).toHaveTextContent(
      /AT-00125 is checked out to J\. Okafor\. Check it in first; the check-in offers Log a repair\./,
    );
    expect(f.calls.some((c) => c.method === 'POST')).toBe(false);
  });

  it('no answer: saved with its key and sent once later', async () => {
    const f = api({ offline: true });
    const { q } = await openRepair(f);
    await fireEvent.changeText(screen.getByTestId('repair-what-field'), 'Battery');
    await fireEvent.press(screen.getByTestId('repair-submit'));
    expect(await screen.findByTestId('repair-queued-banner')).toHaveTextContent(
      /Saved, will retry: Log a repair for AT-00125: Battery/,
    );
    expect(q.value.snapshot.entries[0]!.kind).toBe('repair');
  });

  it('a 422 from the server shows under the field, and a new key is used for the corrected request', async () => {
    let first = true;
    const f = api({
      on: (c) => {
        if (c.method === 'POST' && c.path === '/v1/repairs' && first) {
          first = false;
          return json(422, {
            code: 'validation',
            detail: 'Check the fields.',
            errors: [{ pointer: '/set_status_id', message: 'not an in-repair status' }],
          });
        }
        return null;
      },
    });
    await openRepair(f);
    await fireEvent.changeText(screen.getByTestId('repair-what-field'), 'Keyboard');
    await fireEvent.press(screen.getByTestId('repair-submit'));
    expect(await screen.findByTestId('repair-error')).toHaveTextContent(/Check the form/);
    await fireEvent.press(screen.getByTestId('repair-submit'));
    await screen.findByTestId('repair-done');
    const keys = f.calls
      .filter((c) => c.method === 'POST' && c.path === '/v1/repairs')
      .map((c) => c.headers.get('idempotency-key'));
    expect(keys).toHaveLength(2);
    expect(keys[0]).not.toBe(keys[1]);
  });
});

describe('close a repair (FLOW-05)', () => {
  it('with the repair ETag, the final cost prefilled, the status after; Repair closed', async () => {
    const f = api();
    const q = await queueFor(f.api);
    await wrap(
      <RepairScreen
        api={f.api}
        mode="close"
        code="LC125"
        repairId="r1"
        currency="EUR"
        outbox={q.value}
        uploader={okUploader}
        onClose={jest.fn()}
      />,
    );
    expect(await screen.findByTestId('repair-what')).toHaveTextContent(
      'Cracked screen · reported 30 Nov 2026 · quoted USD 64.00',
    );
    // the repair's own currency wins over the organisation's
    expect(screen.getByTestId('repair-cost').props.value).toBe('64.00');
    expect(screen.getByText('In USD.')).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId('repair-details'), 'New screen fitted');
    await fireEvent.changeText(screen.getByTestId('repair-cost'), '80');
    await fireEvent.press(screen.getByTestId('repair-status-s1'));
    await fireEvent.press(screen.getByTestId('repair-submit'));
    expect(await screen.findByTestId('repair-done-title')).toHaveTextContent('Repair closed');
    const post = f.calls.find((c) => c.path === '/v1/repairs/r1/complete')!;
    expect(post.headers.get('if-match')).toBe('W/"7"');
    expect(post.body).toEqual({
      completed_at: expect.stringMatching(/T12:00:00\.000Z$/),
      resolution_notes: 'New screen fitted',
      cost: { amount_minor: 8000, currency: 'USD' },
      restore_status_id: 's1',
    });
  });

  it('offline when it opens: a close needs the repair read first', async () => {
    const q = await queueFor(api().api);
    await wrap(
      <RepairScreen
        api={null}
        mode="close"
        code="LC125"
        repairId="r1"
        currency="USD"
        outbox={q.value}
        uploader={okUploader}
        onClose={jest.fn()}
      />,
    );
    expect(await screen.findByTestId('repair-offline')).toHaveTextContent(/needs the connection/);
  });
});

describe('the card: Repairs and custody photos (0.3.4)', () => {
  const card = (over: Record<string, unknown> = {}) =>
    api({
      on: (c) => {
        switch (`${c.method} ${c.path}`) {
          case 'GET /v1/repairs':
            return json(200, {
              data: [
                REPAIR,
                {
                  ...REPAIR,
                  id: 'r0',
                  title: 'Battery swap',
                  status: 'completed',
                  completed_at: '2026-10-02T12:00:00.000Z',
                  cost: null,
                },
              ],
              page: {},
            });
          case 'GET /v1/assets/a1/assignments':
            return json(200, {
              data: [
                {
                  id: 's2',
                  checked_out_at: '2026-12-01T09:00:00Z',
                  checked_in_at: null,
                  target_name: 'Ana Silva',
                  attachment_ids: ['ph-out', 'ph-dirty'],
                  checkin_attachment_ids: [],
                },
                {
                  id: 's1',
                  checked_out_at: '2026-11-20T09:00:00Z',
                  checked_in_at: '2026-11-28T15:00:00Z',
                  attachment_ids: [],
                  checkin_attachment_ids: ['ph-in'],
                },
              ],
              page: {},
            });
          case 'GET /v1/attachments/ph-out':
            return json(200, {
              id: 'ph-out',
              scan_status: 'clean',
              thumbnail_url: 'http://m/out.jpg',
            });
          case 'GET /v1/attachments/ph-dirty':
            return json(200, { id: 'ph-dirty', scan_status: 'pending', thumbnail_url: null });
          case 'GET /v1/attachments/ph-in':
            return json(200, {
              id: 'ph-in',
              scan_status: 'clean',
              thumbnail_url: 'http://m/in.jpg',
            });
          default:
            return null;
        }
      },
      ...over,
    });

  it('lists open and recent repairs; Close repair for a role that manages them', async () => {
    const f = card();
    const onCloseRepair = jest.fn();
    await wrap(
      <AssetCardScreen
        api={f.api}
        code="LC125"
        onBack={jest.fn()}
        canReadRepairs
        canManageRepairs
        onLogRepair={jest.fn()}
        onCloseRepair={onCloseRepair}
      />,
    );
    expect(await screen.findByTestId('card-repair-r1-status')).toHaveTextContent('Open');
    expect(screen.getByTestId('card-repair-r1')).toHaveTextContent(
      /Reported 30 Nov 2026 · USD 64\.00/,
    );
    expect(screen.getByTestId('card-repair-r0-status')).toHaveTextContent('Done');
    expect(screen.queryByTestId('card-repair-r0-close')).toBeNull();
    await fireEvent.press(screen.getByTestId('card-repair-r1-close'));
    expect(onCloseRepair).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'a1' }),
      expect.objectContaining({ id: 'r1' }),
    );
    expect(f.calls.find((c) => c.path === '/v1/repairs')!.query.get('asset_id')).toBe('a1');
  });

  it('a viewer (repair:read only) sees the repairs without Close', async () => {
    const f = card();
    await wrap(<AssetCardScreen api={f.api} code="LC125" onBack={jest.fn()} canReadRepairs />);
    await screen.findByTestId('card-repair-r1');
    expect(screen.queryByTestId('card-repair-r1-close')).toBeNull();
  });

  it('without repair:read no repairs are read', async () => {
    const g = card();
    await wrap(<AssetCardScreen api={g.api} code="LC125" onBack={jest.fn()} />);
    await screen.findByTestId('card-checkout-photos');
    expect(g.calls.some((c) => c.path === '/v1/repairs')).toBe(false);
    expect(screen.queryByTestId('card-repair-r1')).toBeNull();
  });

  it('shows the last check-out and check-in photos (clean ones only)', async () => {
    const f = card();
    await wrap(<AssetCardScreen api={f.api} code="LC125" onBack={jest.fn()} />);
    expect(await screen.findByTestId('card-checkout-photos')).toHaveTextContent(
      'Last check-out, 1 Dec 2026 to Ana Silva',
    );
    expect(screen.getByTestId('card-checkout-photos-0').props.source).toEqual({
      uri: 'http://m/out.jpg',
    });
    expect(screen.queryByTestId('card-checkout-photos-1')).toBeNull();
    expect(screen.getByTestId('card-checkin-photos')).toHaveTextContent(
      'Last check-in, 28 Nov 2026',
    );
  });

  it('a checked-out asset tells a repair manager to check it in first', async () => {
    const f = api({
      a: asset({
        current_assignment: { target_type: 'person', target_id: 'p1', target_name: 'J. Okafor' },
      }),
      allowed: ['checkin'],
    });
    await wrap(
      <AssetCardScreen
        api={f.api}
        code="LC125"
        onBack={jest.fn()}
        onAction={jest.fn()}
        canManageRepairs
        onLogRepair={jest.fn()}
      />,
    );
    expect(await screen.findByTestId('card-repair-after-checkin')).toHaveTextContent(
      /check it in first/,
    );
    expect(screen.queryByTestId('card-action-open_repair')).toBeNull();
  });
});
