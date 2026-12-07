/**
 * Licences on the phone (0.5.1, founder decision 2026-12-07): the card's Licences section, the person
 * view, Add licence (search, full licence disabled with its reason, the queue path, a refusal shown with
 * the API's words, Undo) and Free seat with its confirm, gated by `license:read` / `license:manage`.
 */
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { NetworkError } from '@/lib/auth-client';
import { type Call, json, queueFor, routedApi, wrap } from '@/test/routed';
import { AssetCardScreen } from './AssetCardScreen';
import { PersonScreen } from './PersonScreen';

const day = (offset: number) =>
  new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

const ASSET = {
  id: 'a1',
  asset_tag: 'AT-00125',
  label_code: 'LC125',
  name: 'Latitude 7440',
  serial: null,
  location_id: 'l1',
  status: { id: 's1', name: 'Deployed', state_type: 'deployed' },
  current_assignment: { target_type: 'person', target_id: 'p1', target_name: 'Joy Okafor' },
  image_attachment_id: null,
};

const LICENCES = {
  office: {
    id: 'L1',
    name: 'Office LTSC 2021',
    manufacturer_id: 'm1',
    seats: 60,
    seats_used: 40,
    seats_available: 20,
    over_assigned: false,
    has_key: true,
    expired: false,
    expiration_date: null,
  },
  autocad: {
    id: 'L2',
    name: 'AutoCAD LT',
    manufacturer_id: 'm2',
    seats: 3,
    seats_used: 3,
    seats_available: 0,
    over_assigned: false,
    has_key: false,
    expired: false,
    expiration_date: day(200),
  },
  zoom: {
    id: 'L3',
    name: 'Zoom Workplace Pro',
    manufacturer_id: null,
    seats: 10,
    seats_used: 4,
    seats_available: 6,
    over_assigned: false,
    has_key: false,
    expired: true,
    expiration_date: day(-10),
  },
  adobe: {
    id: 'L4',
    name: 'Adobe Creative Cloud',
    manufacturer_id: null,
    seats: 5,
    seats_used: 2,
    seats_available: 3,
    over_assigned: false,
    has_key: false,
    expired: false,
    expiration_date: day(20),
  },
};

const seatOf = (
  licence: { id: string; name: string },
  id: string,
  holder: { asset_id?: string; person_id?: string } = { asset_id: 'a1' },
) => ({
  id,
  license_id: licence.id,
  person_id: holder.person_id ?? null,
  asset_id: holder.asset_id ?? null,
  holder_name: 'AT-00125 Latitude 7440',
  license_name: licence.name,
  active: true,
  assigned_at: '2026-11-02T09:00:00.000Z',
  unassigned_at: null,
});

function api(
  opts: {
    seats?: Array<ReturnType<typeof seatOf>>;
    personSeats?: Array<ReturnType<typeof seatOf>>;
    offline?: boolean;
    on?: (c: Call) => Response | null | undefined;
  } = {},
) {
  let seats = [...(opts.seats ?? [])];
  let personSeats = [...(opts.personSeats ?? [])];
  const state = { offline: !!opts.offline };
  const f = routedApi((c) => {
    if (state.offline && c.method === 'POST') throw new NetworkError();
    const custom = opts.on?.(c);
    if (custom) return custom;
    const licence = Object.values(LICENCES).find((l) => c.path === `/v1/licenses/${l.id}`);
    if (c.method === 'GET' && licence) return json(200, licence);
    switch (`${c.method} ${c.path}`) {
      case 'GET /v1/scan/resolve':
        return json(200, {
          match_type: 'label_code',
          entity_type: 'asset',
          asset: ASSET,
          allowed_actions: ['checkin'],
        });
      case 'GET /v1/assets/a1':
        return json(200, ASSET, { etag: 'W/"3"' });
      case 'GET /v1/assets/a1/license-seats':
        return json(200, { data: seats, page: {} });
      case 'GET /v1/people/p1/license-seats':
        return json(200, { data: personSeats, page: {} });
      case 'GET /v1/people/p1':
        return json(200, { id: 'p1', display_name: 'Joy Okafor', email: 'joy@acme.example' });
      case 'GET /v1/manufacturers/m1':
        return json(200, { id: 'm1', name: 'Microsoft' });
      case 'GET /v1/manufacturers/m2':
        return json(200, { id: 'm2', name: 'Autodesk' });
      case 'GET /v1/licenses':
        return json(200, { data: Object.values(LICENCES), page: {} });
      default:
        break;
    }
    const assign = /^\/v1\/licenses\/(L\d)\/seats$/.exec(c.path);
    if (c.method === 'POST' && assign) {
      const l = Object.values(LICENCES).find((x) => x.id === assign[1])!;
      const made = seatOf(l, `S-new-${l.id}`, c.body as { asset_id?: string; person_id?: string });
      if (c.body?.person_id) personSeats = [made, ...personSeats];
      else seats = [made, ...seats];
      return json(201, made);
    }
    const unassign = /^\/v1\/licenses\/(L\d)\/seats\/([^/]+)\/unassign$/.exec(c.path);
    if (c.method === 'POST' && unassign) {
      const gone = [...seats, ...personSeats].find((s) => s.id === unassign[2]);
      seats = seats.filter((s) => s.id !== unassign[2]);
      personSeats = personSeats.filter((s) => s.id !== unassign[2]);
      return json(200, { ...gone, active: false });
    }
    return null;
  });
  return { ...f, state };
}

async function openCard(
  f: ReturnType<typeof api>,
  props: { read?: boolean; manage?: boolean; onOpenPerson?: jest.Mock } = {},
) {
  const q = await queueFor(f.api);
  await wrap(
    <AssetCardScreen
      api={f.api}
      code="LC125"
      onBack={jest.fn()}
      outbox={{ ...q.value, drain: q.value.drain }}
      canReadLicenses={props.read ?? true}
      canManageLicenses={props.manage ?? false}
      {...(props.onOpenPerson ? { onOpenPerson: props.onOpenPerson } : {})}
    />,
  );
  return q;
}

describe('Licences on the asset card', () => {
  it('lists the seats: product, publisher, Expired / Expiring soon, since', async () => {
    const f = api({
      seats: [
        seatOf(LICENCES.office, 'S1'),
        seatOf(LICENCES.zoom, 'S2'),
        seatOf(LICENCES.adobe, 'S3'),
      ],
    });
    await openCard(f);
    const row = await screen.findByTestId('card-licences-seat-S1');
    expect(row).toHaveTextContent(/Office LTSC 2021/);
    await waitFor(() => expect(row).toHaveTextContent(/Microsoft · since 2 Nov 2026/));
    expect(screen.getByTestId('card-licences-seat-S2-expiry')).toHaveTextContent('Expired');
    expect(screen.getByTestId('card-licences-seat-S3-expiry')).toHaveTextContent('Expiring soon');
    expect(screen.queryByTestId('card-licences-seat-S1-expiry')).toBeNull();
    // a reader cannot add or free
    expect(screen.queryByTestId('card-licences-add')).toBeNull();
    expect(screen.queryByTestId('card-licences-seat-S1-free')).toBeNull();
  });

  it('no seats: nothing for a reader; "No licences" with Add licence for a manager', async () => {
    const f = api();
    await openCard(f);
    await waitFor(() =>
      expect(f.calls.some((c) => c.path === '/v1/assets/a1/license-seats')).toBe(true),
    );
    await screen.findByTestId('card-model');
    expect(screen.queryByTestId('card-licences')).toBeNull();
    screen.unmount();

    await openCard(api(), { manage: true });
    expect(await screen.findByTestId('card-licences-none')).toHaveTextContent('No licences');
    expect(screen.getByTestId('card-licences-add')).toBeTruthy();
  });

  it('without license:read nothing is read or shown', async () => {
    const f = api({ seats: [seatOf(LICENCES.office, 'S1')] });
    await openCard(f, { read: false });
    await screen.findByTestId('card-model');
    expect(f.calls.some((c) => c.path.includes('license'))).toBe(false);
    expect(screen.queryByTestId('card-licences')).toBeNull();
    expect(screen.queryByTestId('card-holder-licences')).toBeNull();
  });

  it('Add licence: search, a full licence disabled with its reason, give a seat, Undo', async () => {
    const f = api();
    await openCard(f, { manage: true });
    await fireEvent.press(await screen.findByTestId('card-licences-add'));
    expect(await screen.findByTestId('licence-sheet-title')).toHaveTextContent('Add licence');
    const full = await screen.findByTestId('licence-option-L2');
    expect(full.props.accessibilityState).toMatchObject({ disabled: true });
    expect(screen.getByTestId('licence-option-L2-reason')).toHaveTextContent(
      'Full: every seat is in use',
    );
    await waitFor(() =>
      expect(screen.getByTestId('licence-option-L1')).toHaveTextContent(
        /Microsoft · 40 of 60 seats used/,
      ),
    );
    expect(screen.getByTestId('licence-sheet-give').props.accessibilityState.disabled).toBe(true);
    await fireEvent.press(screen.getByTestId('licence-option-L1'));
    expect(screen.getByTestId('licence-sheet-give')).toHaveTextContent(/Give a seat to AT-00125/);
    await fireEvent.press(screen.getByTestId('licence-sheet-give'));

    expect(await screen.findByTestId('card-licences-message')).toHaveTextContent(
      /Seat given.*Office LTSC 2021 to AT-00125/,
    );
    const post = f.posts().find((c) => c.path === '/v1/licenses/L1/seats')!;
    expect(post.body).toEqual({ asset_id: 'a1' });
    expect(post.headers.get('idempotency-key')).toBeTruthy();
    // the list was read again and shows the new seat
    expect(await screen.findByTestId('card-licences-seat-S-new-L1')).toBeTruthy();

    // Undo within 10 s frees the new seat again (sent at once, its own key)
    await fireEvent.press(screen.getByTestId('card-licences-message-undo'));
    await waitFor(() =>
      expect(screen.getByTestId('card-licences-message')).toHaveTextContent(/Undone/),
    );
    const undo = f.posts().find((c) => c.path === '/v1/licenses/L1/seats/S-new-L1/unassign')!;
    expect(undo.headers.get('idempotency-key')).not.toBe(post.headers.get('idempotency-key'));
    await waitFor(() => expect(screen.queryByTestId('card-licences-seat-S-new-L1')).toBeNull());
  });

  it('a refusal (no free seat meanwhile) shows the API detail in the sheet; nothing is queued', async () => {
    const f = api({
      on: (c) =>
        c.method === 'POST' && c.path === '/v1/licenses/L1/seats'
          ? json(409, {
              status: 409,
              code: 'no-free-seat',
              detail: 'Every seat of Office LTSC 2021 is in use.',
            })
          : null,
    });
    const q = await openCard(f, { manage: true });
    await fireEvent.press(await screen.findByTestId('card-licences-add'));
    await fireEvent.press(await screen.findByTestId('licence-option-L1'));
    await fireEvent.press(screen.getByTestId('licence-sheet-give'));
    expect(await screen.findByTestId('licence-sheet-refused')).toHaveTextContent(
      /No free seat.*Every seat of Office LTSC 2021 is in use\./,
    );
    expect(q.value.snapshot.entries).toEqual([]);
    expect(screen.getByTestId('licence-sheet-title')).toBeTruthy();
  });

  it('no answer: saved on the phone with its key, sent exactly once later, the list follows', async () => {
    const f = api({ offline: true });
    const q = await openCard(f, { manage: true });
    await fireEvent.press(await screen.findByTestId('card-licences-add'));
    await fireEvent.press(await screen.findByTestId('licence-option-L1'));
    await fireEvent.press(screen.getByTestId('licence-sheet-give'));
    expect(await screen.findByTestId('card-licences-message')).toHaveTextContent(
      /Saved on this phone.*Give a seat of Office LTSC 2021 to AT-00125/,
    );
    const [entry] = q.value.snapshot.entries;
    expect(entry).toMatchObject({ kind: 'license-assign', assetId: 'a1', state: 'waiting' });

    f.state.offline = false;
    await q.value.drain();
    const sent = f.posts().filter((c) => c.path === '/v1/licenses/L1/seats');
    // the try that got no answer and the one the drain sent: the same key (the server applies it once)
    expect(sent).toHaveLength(2);
    expect(sent.map((c) => c.headers.get('idempotency-key'))).toEqual([entry!.key, entry!.key]);
    expect(await q.value.drain()).toBeUndefined();
    expect(f.posts().filter((c) => c.path === '/v1/licenses/L1/seats')).toHaveLength(2);
    expect(await screen.findByTestId('card-licences-seat-S-new-L1')).toBeTruthy();
    expect(q.value.snapshot.entries).toEqual([]);
  });

  it('Free seat asks first, then frees through the queue; a refusal is shown plainly', async () => {
    let refuse = true;
    const f = api({
      seats: [seatOf(LICENCES.office, 'S1')],
      on: (c) => {
        if (c.method === 'POST' && c.path.endsWith('/unassign') && refuse) {
          refuse = false;
          return json(409, {
            status: 409,
            code: 'conflict',
            detail: 'The seat was already freed.',
          });
        }
        return null;
      },
    });
    const q = await openCard(f, { manage: true });
    await fireEvent.press(await screen.findByTestId('card-licences-seat-S1-free'));
    expect(screen.getByTestId('card-licences-seat-S1-confirm')).toHaveTextContent(
      /Free this seat of Office LTSC 2021\?/,
    );
    await fireEvent.press(screen.getByTestId('card-licences-seat-S1-free-cancel'));
    expect(f.posts()).toEqual([]);

    await fireEvent.press(screen.getByTestId('card-licences-seat-S1-free'));
    await fireEvent.press(screen.getByTestId('card-licences-seat-S1-free-confirm'));
    expect(await screen.findByTestId('card-licences-message')).toHaveTextContent(
      /Not possible now.*The seat was already freed\./,
    );
    expect(q.value.snapshot.entries).toEqual([]);

    await fireEvent.press(screen.getByTestId('card-licences-seat-S1-free'));
    await fireEvent.press(screen.getByTestId('card-licences-seat-S1-free-confirm'));
    expect(await screen.findByTestId('card-licences-message')).toHaveTextContent(/Seat freed/);
    await waitFor(() => expect(screen.queryByTestId('card-licences-seat-S1')).toBeNull());
    expect(f.posts().map((c) => c.path)).toEqual([
      '/v1/licenses/L1/seats/S1/unassign',
      '/v1/licenses/L1/seats/S1/unassign',
    ]);
  });

  it('the holding person opens their licences', async () => {
    const onOpenPerson = jest.fn();
    await openCard(api(), { onOpenPerson });
    await fireEvent.press(await screen.findByTestId('card-holder-licences'));
    expect(onOpenPerson).toHaveBeenCalledWith('p1', 'Joy Okafor');
  });
});

describe('the person view', () => {
  it("lists the person's seats; a manager adds one for the person", async () => {
    const f = api({ personSeats: [seatOf(LICENCES.adobe, 'P1', { person_id: 'p1' })] });
    const q = await queueFor(f.api);
    await wrap(
      <PersonScreen
        api={f.api}
        personId="p1"
        name="Joy Okafor"
        outbox={q.value}
        canReadLicenses
        canManageLicenses
        onBack={jest.fn()}
      />,
    );
    expect(await screen.findByTestId('person-detail')).toHaveTextContent('joy@acme.example');
    expect(await screen.findByTestId('person-licences-seat-P1-expiry')).toHaveTextContent(
      'Expiring soon',
    );
    await fireEvent.press(screen.getByTestId('person-licences-add'));
    await fireEvent.press(await screen.findByTestId('licence-option-L1'));
    await fireEvent.press(screen.getByTestId('licence-sheet-give'));
    expect(await screen.findByTestId('person-licences-message')).toHaveTextContent(
      /Seat given.*to Joy Okafor/,
    );
    expect(f.posts()[0]!.body).toEqual({ person_id: 'p1' });
  });

  it('a reader sees "No licences" and no Add licence; without license:read nothing is read', async () => {
    const f = api();
    await wrap(
      <PersonScreen
        api={f.api}
        personId="p1"
        name="Joy Okafor"
        canReadLicenses
        onBack={jest.fn()}
      />,
    );
    expect(await screen.findByTestId('person-licences-none')).toHaveTextContent('No licences');
    expect(screen.queryByTestId('person-licences-add')).toBeNull();
    screen.unmount();

    const g = api();
    await wrap(
      <PersonScreen
        api={g.api}
        personId="p1"
        name="Joy Okafor"
        canReadLicenses={false}
        onBack={jest.fn()}
      />,
    );
    expect(await screen.findByTestId('person-no-licences')).toBeTruthy();
    expect(g.calls.some((c) => c.path.includes('license'))).toBe(false);
  });
});
