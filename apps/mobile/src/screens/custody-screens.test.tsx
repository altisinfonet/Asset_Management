/**
 * The custody sheets (MOB-04, MOB-05, transfer; M3-FLOW-01, M3-FLOW-02), the retry queue's screen and
 * banner (MOB-10, M3-FLOW-03) and Home's active actions, against the app's real typed client over a
 * routed fake server, and the real retry queue over in-memory storage.
 */
import { createTypedClient, type TypedClient } from '@axemtra/api-client';
import { tokens } from '@assettracker/ui-tokens';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import * as ReactNative from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { NetworkError } from '@/lib/auth-client';
import { router } from 'expo-router';
import CustodyRoute from '@/app/(app)/custody/[code]';
import { sendAction } from '@/lib/actions';
import { type FileUploader, uploadPhoto } from '@/lib/custody-api';
import { Outbox, type OutboxSnapshot } from '@/lib/outbox';
import * as outboxContext from '@/lib/outbox-context';
import type { OutboxValue } from '@/lib/outbox-context';
import * as session from '@/lib/session';
import { OutboxBanner } from '@/ui/OutboxBanner';
import { cardFromResolve } from '@/lib/asset-card';
import { KEYS, secureStore } from '@/lib/storage';
import { CustodyScreen } from './CustodyScreen';
import { HomeScreen } from './HomeScreen';
import { QueueScreen } from './QueueScreen';

// only the custody route uses it (the screens take callbacks)
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => true },
  useLocalSearchParams: () => ({ code: 'AB12CD34', action: 'checkout' }),
}));

const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, left: 0, right: 0, bottom: 34 },
};
const wrap = (ui: ReactElement) =>
  render(<SafeAreaProvider initialMetrics={metrics}>{ui}</SafeAreaProvider>);

// ------------------------------------------------------------------------------- fake server

interface Call {
  method: string;
  path: string;
  headers: Headers;
  body: Record<string, unknown> | undefined;
}

const asset = (over: Record<string, unknown> = {}) => ({
  id: 'a1',
  asset_tag: 'AT-00124',
  label_code: 'AB12CD34',
  name: 'Chromebook 3100',
  serial: null,
  category_id: 'c1',
  status_id: 's1',
  location_id: 'l1',
  custom_data: {},
  status: { id: 's1', name: 'Ready to deploy', state_type: 'deployable' },
  current_assignment: null,
  image_attachment_id: null,
  ...over,
});

const OUT = {
  assignment_id: 'as0',
  target_type: 'person',
  target_id: 'p9',
  target_name: 'J. Okafor',
  expected_return: null,
  overdue: false,
};

type Handler = (call: Call) => Response | Promise<Response> | undefined;

function server(opts: { asset?: ReturnType<typeof asset>; allowed?: string[]; on?: Handler } = {}) {
  const calls: Call[] = [];
  const state = { asset: opts.asset ?? asset(), allowed: opts.allowed ?? ['checkout'], version: 3 };
  const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), {
      status,
      headers: {
        'content-type': status >= 400 ? 'application/problem+json' : 'application/json',
        ...headers,
      },
    });
  const fetchFn = (async (input: RequestInfo | URL) => {
    const request = input as Request;
    const url = new URL(request.url);
    const text = await request.text();
    const call: Call = {
      method: request.method,
      path: url.pathname,
      headers: request.headers,
      body: text ? (JSON.parse(text) as Record<string, unknown>) : undefined,
    };
    calls.push(call);
    const custom = await opts.on?.(call);
    if (custom) return custom;
    const etag = `W/"${state.version}"`;
    switch (`${call.method} ${call.path}`) {
      case 'GET /v1/scan/resolve':
        return json(200, {
          match_type: 'label_code',
          entity_type: 'asset',
          asset: state.asset,
          allowed_actions: state.allowed,
        });
      case `GET /v1/assets/${state.asset.id}`:
        return json(
          200,
          { ...state.asset, expanded: { location: { id: 'l1', name: 'Room 204' } } },
          { etag },
        );
      case 'GET /v1/status-labels':
        return json(200, {
          data: [
            { id: 's1', name: 'Ready to deploy', state_type: 'deployable' },
            { id: 's2', name: 'Deployed', state_type: 'deployed' },
            { id: 's9', name: 'In repair', state_type: 'undeployable' },
          ],
          page: {},
        });
      case 'GET /v1/settings/custody':
        return json(200, { default_expected_return_days: 7, loan_reminder_days: 2 });
      case 'GET /v1/people':
        return json(200, {
          data: [
            { id: 'p1', display_name: 'Ana Silva', email: 'ana@acme.example' },
            { id: 'p2', display_name: 'Ben Okoro', email: null },
          ],
          page: {},
        });
      case 'GET /v1/locations':
        return json(200, { data: [{ id: 'l2', name: 'Store room', code: null }], page: {} });
      case `POST /v1/assets/${state.asset.id}/checkout`:
      case `POST /v1/assets/${state.asset.id}/transfer`: {
        state.version += 1;
        const target = {
          ...OUT,
          target_name: 'Ana Silva',
          target_id: 'p1',
          expected_return: call.body?.expected_return ?? null,
        };
        state.asset = { ...state.asset, current_assignment: target } as never;
        return json(
          201,
          {
            asset: state.asset,
            assignment: {
              id: 'as1',
              acceptance_state: call.body?.acceptance_required ? 'pending' : 'not_required',
            },
          },
          { etag: `W/"${state.version}"` },
        );
      }
      case `POST /v1/assets/${state.asset.id}/checkin`:
        state.version += 1;
        state.asset = { ...state.asset, current_assignment: null };
        return json(
          200,
          { asset: state.asset, assignment: { id: 'as0' } },
          { etag: `W/"${state.version}"` },
        );
      case `POST /v1/assets/${state.asset.id}/undo-custody`:
        state.version += 1;
        return json(
          200,
          { asset: state.asset, assignment: { id: 'as1' } },
          { etag: `W/"${state.version}"` },
        );
      case 'POST /v1/attachments':
        return json(201, {
          attachment: { id: 'att-1', scan_status: 'pending' },
          upload: {
            method: 'PUT',
            url: 'http://minio:9000/b/k?sig',
            headers: { 'content-type': 'image/jpeg' },
          },
        });
      case 'POST /v1/attachments/att-1/complete':
        return json(200, { id: 'att-1', scan_status: 'pending' });
      case 'GET /v1/attachments/att-1':
        return json(200, { id: 'att-1', scan_status: 'clean' });
      default:
        return json(404, { code: 'not-found' });
    }
  }) as typeof fetch;
  const api = createTypedClient({ baseUrl: 'http://192.168.1.101:3000', fetch: fetchFn });
  return { api, calls, state, posts: () => calls.filter((c) => c.method === 'POST') };
}

const okUploader: FileUploader = jest.fn(async (_r, onProgress) => {
  onProgress?.(0.5);
  onProgress?.(1);
  return { status: 200 };
});

/** The real retry queue over memory, sending through the app's calls (like OutboxProvider). */
async function queueFor(api: TypedClient, uploader: FileUploader = okUploader) {
  let text: string | null = null;
  const box = await Outbox.open({
    storage: {
      read: async () => text,
      write: async (t) => {
        text = t;
      },
      clear: async () => {
        text = null;
      },
    },
    owner: 'x s',
    send: (e) => sendAction(api, e),
    upload: async (e, p, onProgress) => ({
      id: (await uploadPhoto(api, uploader, e.assetId, p, onProgress)).id,
    }),
    removeFile: async () => undefined,
    removeAllFiles: async () => undefined,
    newKey: () => `k-${Math.random().toString(36).slice(2, 12)}`,
  });
  const value: OutboxValue = {
    get snapshot() {
      return box.snapshot();
    },
    ready: true,
    submit: (d) => box.submit(d),
    drain: async () => {
      await box.drain();
    },
    discard: (id) => box.discard(id),
    rememberPerson: (p) => box.rememberPerson(p),
    recentPeople: () => box.recentPeople(),
    ownsFile: (uri) => box.ownsFile(uri),
  };
  return { box, value, stored: () => (text ? JSON.parse(text) : null) };
}

const feedback = () => ({ found: jest.fn(), warn: jest.fn() });

async function openSheet(
  kind: 'checkout' | 'checkin' | 'transfer',
  s: ReturnType<typeof server>,
  extra: Partial<Parameters<typeof CustodyScreen>[0]> = {},
) {
  const q = await queueFor(s.api, extra.uploader ?? okUploader);
  const props = {
    api: s.api,
    kind,
    code: 'AB12CD34',
    outbox: q.value,
    uploader: okUploader,
    onClose: jest.fn(),
    onScanNext: jest.fn(),
    feedback: feedback(),
    ...extra,
  };
  const view = await wrap(<CustodyScreen {...props} />);
  await screen.findByTestId('custody-screen');
  return { ...q, props, view };
}

async function choosePerson(name = 'Ana Silva') {
  await screen.findByTestId('custody-target-search');
  await fireEvent.changeText(screen.getByTestId('custody-target-search'), 'ana');
  await fireEvent.press(await screen.findByLabelText(new RegExp(`^${name}`)));
}

// ------------------------------------------------------------------------------- check-out

const settings =
  (mode: string, categories: string[] = []): Handler =>
  (call) =>
    call.path === '/v1/settings/custody'
      ? new Response(
          JSON.stringify({
            default_expected_return_days: null,
            loan_reminder_days: 2,
            receiver_confirmation: { mode, category_ids: categories },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      : undefined;

const ticked = () => screen.getByTestId('custody-ask').props.accessibilityState.checked;

describe('asking the receiver to confirm (ED-109)', () => {
  it('setting always: ticked for a person; the done screen offers to confirm now', async () => {
    const s = server({ on: settings('always') });
    const onConfirmNow = jest.fn();
    await openSheet('checkout', s, { onConfirmNow });
    await choosePerson();
    expect(screen.getByText('Ask Ana Silva to confirm')).toBeTruthy();
    await waitFor(() => expect(ticked()).toBe(true));
    await fireEvent.press(screen.getByTestId('custody-submit'));
    await screen.findByTestId('custody-done');
    expect(s.posts()[0]!.body).toMatchObject({ person_id: 'p1', acceptance_required: true });
    await fireEvent.press(screen.getByLabelText('Let Ana Silva confirm now'));
    expect(onConfirmNow).toHaveBeenCalledWith('as1');
  });

  const emailed =
    (sentAt: string | null): Handler =>
    (call) =>
      call.path === '/v1/assets/a1/checkout'
        ? new Response(
            JSON.stringify({
              asset: asset(),
              assignment: {
                id: 'as1',
                acceptance_state: 'pending',
                acceptance_link_sent_at: sentAt,
              },
            }),
            { status: 201, headers: { 'content-type': 'application/json' } },
          )
        : settings('always')(call);

  it.each([
    ['2026-12-01T10:00:00.000Z', 'We e-mailed Ana Silva a link.'],
    [null, 'Ana Silva has no e-mail address.'],
  ])('the done screen says whether a link went out (sent at %s)', async (sentAt, sentence) => {
    const s = server({ on: emailed(sentAt) });
    await openSheet('checkout', s);
    await choosePerson();
    await waitFor(() => expect(ticked()).toBe(true));
    await fireEvent.press(screen.getByTestId('custody-submit'));
    await screen.findByTestId('custody-done');
    expect(screen.getByTestId('custody-emailed')).toHaveTextContent(sentence);
  });

  it('confirm now is pushed over the done screen, so Undo is still there on Back', async () => {
    const s = server({ on: settings('always') });
    const q = await queueFor(s.api);
    jest.spyOn(session, 'useSession').mockReturnValue({
      api: s.api,
      me: { permissions: ['asset:checkout'] },
    } as unknown as ReturnType<typeof session.useSession>);
    jest.spyOn(outboxContext, 'useOutbox').mockReturnValue(q.value);
    await wrap(<CustodyRoute />);
    await choosePerson();
    await waitFor(() => expect(ticked()).toBe(true));
    await fireEvent.press(screen.getByTestId('custody-submit'));
    await fireEvent.press(await screen.findByTestId('custody-confirm-now'));
    expect(router.push).toHaveBeenCalledWith({
      pathname: '/hand-over/[assignment]',
      params: { assignment: 'as1' },
    });
    expect(router.replace).not.toHaveBeenCalled();
    expect(screen.getByTestId('custody-undo')).toBeTruthy();
  });

  it('by category, and unticked by hand: nobody is asked and there is no button', async () => {
    const s = server({ on: settings('categories', ['c1']) });
    await openSheet('checkout', s, { onConfirmNow: jest.fn() });
    await choosePerson();
    await waitFor(() => expect(ticked()).toBe(true));
    await fireEvent.press(screen.getByTestId('custody-ask'));
    expect(ticked()).toBe(false);
    await fireEvent.press(screen.getByTestId('custody-submit'));
    await screen.findByTestId('custody-done');
    expect(s.posts()[0]!.body).toMatchObject({ acceptance_required: false });
    expect(screen.queryByTestId('custody-confirm-now')).toBeNull();
  });

  it('settings without the value: unticked; a location has no tick box', async () => {
    const s = server({ allowed: ['transfer'] });
    await openSheet('transfer', s);
    await choosePerson();
    expect(ticked()).toBe(false);
    await fireEvent.press(screen.getByTestId('custody-target-type-location'));
    expect(screen.queryByTestId('custody-ask')).toBeNull();
  });

  it('queued: says you can confirm once this is sent, with no button', async () => {
    let offline = false;
    const s = server({
      on: (call) => {
        if (offline && call.method === 'POST') throw new NetworkError('down');
        return settings('always')(call);
      },
    });
    await openSheet('checkout', s, { onConfirmNow: jest.fn() });
    await choosePerson();
    await waitFor(() => expect(ticked()).toBe(true));
    offline = true;
    await fireEvent.press(screen.getByTestId('custody-submit'));
    expect(await screen.findByTestId('custody-queued-banner')).toBeTruthy();
    expect(screen.getByText('You can confirm once this is sent')).toBeTruthy();
    expect(screen.queryByTestId('custody-confirm-now')).toBeNull();
  });
});

describe('asking the receiver when the setting cannot be read (ED-109)', () => {
  beforeEach(() => secureStore.remove(KEYS.receiverSetting));

  const down =
    (...paths: string[]): Handler =>
    (call) => {
      if (paths.includes(call.path)) throw new NetworkError('down');
      return undefined;
    };
  const card = () =>
    cardFromResolve({
      asset: asset(),
      allowed_actions: ['checkout'],
    } as unknown as Parameters<typeof cardFromResolve>[0]);
  const hint = () => screen.queryByTestId('custody-ask-unknown');

  /** One sheet that reads the setting (and so remembers it), then closed. */
  async function readOnce(mode: string, categories: string[] = []) {
    const s = server({ on: settings(mode, categories) });
    const { view } = await openSheet('checkout', s);
    await choosePerson();
    await waitFor(() => expect(secureStore.get(KEYS.receiverSetting)).resolves.toContain(mode));
    await view.unmount();
  }

  it('the live read fails and `always` was remembered: ticked, no hint', async () => {
    await readOnce('always');
    await openSheet('checkout', server({ on: down('/v1/settings/custody') }));
    await choosePerson();
    await waitFor(() => expect(ticked()).toBe(true));
    expect(hint()).toBeNull();
  });

  it('the live read fails and the category is known: the remembered categories decide', async () => {
    await readOnce('categories', ['other']);
    await openSheet('checkout', server({ on: down('/v1/settings/custody') }));
    await choosePerson();
    expect(ticked()).toBe(false);
    expect(hint()).toBeNull();
  });

  it('offline card, categories remembered and the category unknown: ticked', async () => {
    await readOnce('categories', ['other']);
    const s = server({ on: down('/v1/scan/resolve', '/v1/settings/custody') });
    await openSheet('checkout', s, { start: card() });
    await choosePerson();
    await waitFor(() => expect(ticked()).toBe(true));
  });

  it('nothing remembered: unticked, with a hint that goes once ticked', async () => {
    const s = server({ on: down('/v1/scan/resolve', '/v1/settings/custody') });
    await openSheet('checkout', s, { start: card() });
    await choosePerson();
    expect(ticked()).toBe(false);
    expect(
      await screen.findByText(
        "Couldn't read your organisation's setting. Tick to ask Ana Silva to confirm.",
      ),
    ).toBeTruthy();
    await fireEvent.press(screen.getByTestId('custody-ask'));
    expect(hint()).toBeNull();
  });
});

describe('check-out (MOB-04)', () => {
  it('warns about an open repair and still checks the asset out (AT-014)', async () => {
    const s = server({
      on: (call) =>
        call.method === 'GET' && call.path === '/v1/repairs'
          ? new Response(
              JSON.stringify({
                data: [
                  {
                    id: 'r1',
                    asset_id: 'a1',
                    title: 'Cracked hinge',
                    status: 'open',
                    reported_at: '2026-12-01T12:00:00.000Z',
                  },
                ],
                page: { has_more: false, next_cursor: null },
              }),
              { status: 200, headers: { 'content-type': 'application/json' } },
            )
          : undefined,
    });
    await openSheet('checkout', s, { canReadRepairs: true });
    expect(await screen.findByTestId('custody-open-repair')).toHaveTextContent(
      /This asset has an open repair \(logged 1\sDec\s2026: Cracked hinge\)\. Check it out anyway\?/,
    );
    const read = s.calls.find((c) => c.path === '/v1/repairs')!;
    expect(read).toBeDefined();
    await choosePerson();
    await fireEvent.press(screen.getByTestId('custody-submit'));
    await waitFor(() => expect(s.posts().map((c) => c.path)).toContain('/v1/assets/a1/checkout'));
  });

  it('reads no repairs without repair:read and shows no warning (AT-014)', async () => {
    const s = server();
    await openSheet('checkout', s);
    await screen.findByTestId('custody-target-search');
    expect(screen.queryByTestId('custody-open-repair')).toBeNull();
    expect(s.calls.some((c) => c.path === '/v1/repairs')).toBe(false);
  });

  it('pre-fills the return date from the organisation, needs a person, sends key and If-Match, then Done with Undo', async () => {
    const s = server();
    const { props } = await openSheet('checkout', s);
    expect(screen.getByTestId('custody-title')).toHaveTextContent('Check out AT-00124');
    // today + 7 (Settings > Organisation) once the settings arrive
    await waitFor(() =>
      expect(screen.getByTestId('custody-return').props.value).toMatch(/^\d{4}-\d{2}-\d{2}$/),
    );

    await fireEvent.press(screen.getByTestId('custody-submit'));
    expect(await screen.findByText('Choose who or where it goes.')).toBeTruthy();
    expect(s.posts()).toEqual([]);
    expect(props.feedback.warn).toHaveBeenCalled();

    await choosePerson();
    expect(screen.getByTestId('custody-target-value')).toHaveTextContent('Ana Silva');
    await fireEvent.press(screen.getByTestId('custody-return-tomorrow'));
    await fireEvent.changeText(screen.getByTestId('custody-note'), ' exam week ');
    await fireEvent.press(screen.getByTestId('custody-submit'));

    expect(await screen.findByTestId('custody-done')).toBeTruthy();
    const [post] = s.posts();
    expect(post!.path).toBe('/v1/assets/a1/checkout');
    expect(post!.body).toMatchObject({ person_id: 'p1', note: 'exam week' });
    expect(post!.body!.expected_return).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(post!.headers.get('if-match')).toBe('W/"3"');
    expect(post!.headers.get('idempotency-key')).toMatch(/^[0-9a-f-]{36}$/);
    expect(screen.getByTestId('custody-done-title')).toHaveTextContent('Checked out');
    expect(screen.getByTestId('custody-done-line')).toHaveTextContent('AT-00124 → Ana Silva');
    expect(props.feedback.found).toHaveBeenCalled();

    // Undo: the inverse operation with the ETag the check-out answered with
    expect(screen.getByTestId('custody-undo')).toHaveTextContent(/Undo \(\d+s\)/);
    await fireEvent.press(screen.getByTestId('custody-undo'));
    expect(await screen.findByText('AT-00124 is back as it was.')).toBeTruthy();
    const undo = s.posts()[1]!;
    expect(undo.path).toBe('/v1/assets/a1/undo-custody');
    expect(undo.body).toEqual({ assignment_id: 'as1' });
    expect(undo.headers.get('if-match')).toBe('W/"4"');

    await fireEvent.press(screen.getByTestId('custody-scan-next'));
    expect(props.onScanNext).toHaveBeenCalled();
  });

  it('remembers the person: the next sheet offers them under Recent', async () => {
    const s = server();
    const { value } = await openSheet('checkout', s);
    await choosePerson();
    await fireEvent.press(screen.getByTestId('custody-submit'));
    await screen.findByTestId('custody-done');
    await waitFor(() => expect(value.recentPeople()).toEqual([{ id: 'p1', label: 'Ana Silva' }]));
  });

  it('already checked out (409): the asset is read again and the sheet says by whom; a new key next time', async () => {
    const s = server({
      on: (c) =>
        c.method === 'POST' && c.path === '/v1/assets/a1/checkout'
          ? new Response(JSON.stringify({ code: 'asset-already-checked-out', status: 409 }), {
              status: 409,
              headers: { 'content-type': 'application/problem+json' },
            })
          : undefined,
    });
    const { stored } = await openSheet('checkout', s);
    await choosePerson();
    // someone checks it out on the web meanwhile
    s.state.asset = asset({ current_assignment: OUT });
    s.state.allowed = ['checkin', 'transfer'];
    await fireEvent.press(screen.getByTestId('custody-submit'));
    const banner = await screen.findByTestId('custody-error');
    expect(banner).toHaveTextContent(/Already checked out/);
    expect(banner).toHaveTextContent(/already checked out to J\. Okafor/);
    // never queued
    expect(stored().entries).toEqual([]);
    // the reloaded asset no longer allows a check-out
    expect(await screen.findByTestId('custody-not-allowed')).toBeTruthy();
  });

  it('changed since it was opened (412): reloaded with the new ETag; the retry sends a new key and the new ETag', async () => {
    let first = true;
    const s = server({
      on: (c) => {
        if (c.method === 'POST' && first) {
          first = false;
          return new Response(JSON.stringify({ code: 'precondition-failed', status: 412 }), {
            status: 412,
            headers: { 'content-type': 'application/problem+json' },
          });
        }
        return undefined;
      },
    });
    await openSheet('checkout', s);
    await choosePerson();
    s.state.version = 5;
    await fireEvent.press(screen.getByTestId('custody-submit'));
    expect(await screen.findByTestId('custody-error')).toHaveTextContent(/This asset was changed/);
    await fireEvent.press(screen.getByTestId('custody-submit'));
    await screen.findByTestId('custody-done');
    const [a, b] = s.posts();
    expect(a!.headers.get('if-match')).toBe('W/"3"');
    expect(b!.headers.get('if-match')).toBe('W/"5"');
    expect(a!.headers.get('idempotency-key')).not.toBe(b!.headers.get('idempotency-key'));
  });

  it('no answer: "Saved, will retry", kept with its key; Retry now sends it with the same key', async () => {
    let offline = true;
    const s = server({
      on: (c) => {
        if (c.method === 'POST' && offline) throw new NetworkError();
        return undefined;
      },
    });
    const { stored, value } = await openSheet('checkout', s);
    await choosePerson();
    await fireEvent.press(screen.getByTestId('custody-submit'));
    expect(await screen.findByTestId('custody-queued-banner')).toHaveTextContent(
      /Saved, will retry: Check out AT-00124 to Ana Silva/,
    );
    const [entry] = stored().entries;
    expect(entry).toMatchObject({ state: 'waiting', kind: 'checkout', ifMatch: 'W/"3"' });
    offline = false;
    await act(async () => {
      await value.drain();
    });
    const posts = s.posts();
    expect(posts).toHaveLength(2);
    expect(posts[1]!.headers.get('idempotency-key')).toBe(entry.key);
    expect(posts[1]!.headers.get('idempotency-key')).toBe(posts[0]!.headers.get('idempotency-key'));
    expect(stored().entries).toEqual([]);
  });

  it('with a photo: taken, downscaled, uploaded with progress, linked by attachment_ids', async () => {
    const s = server();
    const prepare = jest.fn(async () => ({
      uri: 'file:///doc/outbox/photos/p1.jpg',
      size: 300,
      filename: 'photo-1.jpg',
      contentType: 'image/jpeg',
      createKey: 'create-1',
      width: 1600,
      height: 1200,
    }));
    await openSheet('checkout', s, {
      prepare,
      takePicture: async () => ({ uri: 'file:///cache/raw.jpg', width: 4032, height: 3024 }),
    });
    await choosePerson();
    await fireEvent.press(screen.getByTestId('photo-take'));
    await fireEvent.press(await screen.findByTestId('photo-shutter'));
    await waitFor(() =>
      expect(screen.getByTestId('photo-0-status')).toHaveTextContent(
        'Uploaded, being checked for viruses',
      ),
    );
    expect(prepare).toHaveBeenCalledWith({
      uri: 'file:///cache/raw.jpg',
      width: 4032,
      height: 3024,
    });
    await fireEvent.press(screen.getByTestId('custody-submit'));
    await screen.findByTestId('custody-done');
    const checkout = s.posts().find((p) => p.path === '/v1/assets/a1/checkout')!;
    expect(checkout.body).toMatchObject({ person_id: 'p1', attachment_ids: ['att-1'] });
    const create = s.posts().find((p) => p.path === '/v1/attachments')!;
    expect(create.body).toMatchObject({
      entity_type: 'asset',
      entity_id: 'a1',
      kind: 'photo',
      size_bytes: 300,
    });
  });

  it('a photo that cannot be uploaded now (offline) waits and goes with the action; the action is not blocked', async () => {
    const s = server();
    const offlineUploader: FileUploader = jest.fn(async () => Promise.reject(new NetworkError()));
    await openSheet('checkout', s, {
      uploader: offlineUploader,
      prepare: async () => ({
        uri: 'file:///doc/outbox/photos/p2.jpg',
        size: 300,
        filename: 'photo-2.jpg',
        contentType: 'image/jpeg',
        createKey: 'create-2',
        width: 1600,
        height: 1200,
      }),
      pickPicture: async () => ({ uri: 'file:///gallery/x.jpg', width: 800, height: 600 }),
    });
    await choosePerson();
    await fireEvent.press(screen.getByTestId('photo-pick'));
    await waitFor(() =>
      expect(screen.getByTestId('photo-0-status')).toHaveTextContent(/No connection/),
    );
    await fireEvent.press(screen.getByTestId('custody-submit'));
    // the queue tries the photo first (still offline): the action waits for it, saved
    expect(await screen.findByTestId('custody-queued-banner')).toBeTruthy();
    expect(s.posts().some((p) => p.path === '/v1/assets/a1/checkout')).toBe(false);
  });
});

// ------------------------------------------------------------------------------- check-in, transfer

describe('check-in (MOB-05) and transfer', () => {
  it('check-in: from whom, condition Damaged offers the repair hint, status after, location kept', async () => {
    const s = server({
      asset: asset({ current_assignment: OUT }),
      allowed: ['checkin', 'transfer'],
    });
    await openSheet('checkin', s);
    expect(await screen.findByTestId('custody-holder')).toHaveTextContent('From J. Okafor');
    expect(screen.queryByTestId('custody-repair-hint')).toBeNull();
    await fireEvent.press(screen.getByTestId('custody-condition-damaged'));
    // without repair:manage the hint names who can log it (and no Log a repair afterwards)
    expect(screen.getByTestId('custody-repair-hint')).toHaveTextContent(
      /Someone who manages repairs/,
    );
    await fireEvent.press(await screen.findByTestId('custody-status-s9'));
    expect(await screen.findByTestId('custody-location-value')).toHaveTextContent('Room 204');
    await fireEvent.changeText(screen.getByTestId('custody-note'), 'cracked screen');
    await fireEvent.press(screen.getByTestId('custody-submit'));
    await screen.findByTestId('custody-done');
    const [post] = s.posts();
    expect(post!.path).toBe('/v1/assets/a1/checkin');
    // the location did not change, so it is not sent
    expect(post!.body).toEqual({ condition: 'damaged', status_id: 's9', note: 'cracked screen' });
    expect(screen.getByTestId('custody-done-title')).toHaveTextContent('Checked in');
    expect(screen.queryByTestId('custody-log-repair')).toBeNull();
  });

  it('check-in Damaged by a role that manages repairs: Log a repair on the done screen (0.3.4)', async () => {
    const s = server({ asset: asset({ current_assignment: OUT }), allowed: ['checkin'] });
    const onLogRepair = jest.fn();
    await openSheet('checkin', s, { onLogRepair });
    await fireEvent.press(await screen.findByTestId('custody-condition-poor'));
    expect(screen.getByTestId('custody-repair-hint')).toHaveTextContent(/press Log a repair/);
    await fireEvent.press(screen.getByTestId('custody-submit'));
    await screen.findByTestId('custody-done');
    await fireEvent.press(screen.getByTestId('custody-log-repair'));
    expect(onLogRepair).toHaveBeenCalled();
  });

  it('check-in to another location sends checkin_location_id', async () => {
    const s = server({ asset: asset({ current_assignment: OUT }), allowed: ['checkin'] });
    await openSheet('checkin', s);
    await fireEvent.press(await screen.findByTestId('custody-location-change'));
    await fireEvent.press(await screen.findByTestId('custody-location-option-l2'));
    await fireEvent.press(screen.getByTestId('custody-submit'));
    await screen.findByTestId('custody-done');
    expect(s.posts()[0]!.body).toEqual({ checkin_location_id: 'l2' });
  });

  it('transfer: one step to a new holder; the current holder is refused locally', async () => {
    const s = server({
      asset: asset({ current_assignment: OUT }),
      allowed: ['checkin', 'transfer'],
    });
    await openSheet('transfer', s);
    expect(await screen.findByTestId('custody-holder')).toHaveTextContent('From J. Okafor');
    await choosePerson();
    await fireEvent.changeText(screen.getByTestId('custody-reason'), 'swap');
    await fireEvent.press(screen.getByTestId('custody-return-no-date'));
    await fireEvent.press(screen.getByTestId('custody-submit'));
    await screen.findByTestId('custody-done');
    expect(s.posts()[0]).toMatchObject({
      path: '/v1/assets/a1/transfer',
      body: { person_id: 'p1', reason: 'swap' },
    });
    expect(screen.getByTestId('custody-done-title')).toHaveTextContent('Transferred');
  });

  it('a viewer (no allowed actions) gets no form', async () => {
    const s = server({ allowed: [] });
    await openSheet('checkout', s);
    expect(await screen.findByTestId('custody-not-allowed')).toBeTruthy();
    expect(screen.queryByTestId('custody-submit')).toBeNull();
  });
});

// ------------------------------------------------------------------------------- queue, banner, home

const entry = (over: Record<string, unknown> = {}) =>
  ({
    id: 'e1',
    kind: 'checkout',
    assetId: 'a1',
    assetTag: 'AT-1',
    labelCode: 'L1',
    summary: 'Check out AT-1 to Ana',
    body: {},
    key: 'k',
    ifMatch: null,
    photos: [],
    frozen: true,
    createdAt: Date.now(),
    attempts: 1,
    lastTriedAt: null,
    state: 'waiting',
    error: { title: 'Could not reach the server', body: '', code: 'network' },
    notes: [],
    ...over,
  }) as OutboxSnapshot['entries'][number];

const snap = (
  entries: OutboxSnapshot['entries'],
  over: Partial<OutboxSnapshot> = {},
): OutboxSnapshot => ({
  entries,
  draining: false,
  progress: {},
  lastSent: [],
  ...over,
});

describe('the retry queue on screen (MOB-10)', () => {
  it('banner: waiting with Retry now and View; sending; failed with the reason; nothing when empty', async () => {
    const onRetry = jest.fn();
    const onView = jest.fn();
    const view = await wrap(
      <OutboxBanner snapshot={snap([entry()])} onRetry={onRetry} onView={onView} />,
    );
    expect(screen.getByTestId('outbox-banner')).toHaveTextContent(
      /No connection.*1 action waiting to send/,
    );
    await fireEvent.press(screen.getByTestId('outbox-retry'));
    await fireEvent.press(screen.getByTestId('outbox-view'));
    expect(onRetry).toHaveBeenCalled();
    expect(onView).toHaveBeenCalled();

    await view.rerender(
      <SafeAreaProvider initialMetrics={metrics}>
        <OutboxBanner
          snapshot={snap([entry(), entry({ id: 'e2' })], { draining: true })}
          onRetry={onRetry}
          onView={onView}
        />
      </SafeAreaProvider>,
    );
    expect(screen.getByTestId('outbox-banner')).toHaveTextContent(/Sending 2 actions/);

    await view.rerender(
      <SafeAreaProvider initialMetrics={metrics}>
        <OutboxBanner
          snapshot={snap([
            entry({ state: 'failed', error: { title: 'Already checked out', body: '' } }),
          ])}
          onRetry={onRetry}
          onView={onView}
        />
      </SafeAreaProvider>,
    );
    expect(screen.getByTestId('outbox-banner')).toHaveTextContent(
      /1 action failed.*Check out AT-1 to Ana: Already checked out/,
    );
    expect(screen.queryByTestId('outbox-retry')).toBeNull();

    await view.rerender(
      <SafeAreaProvider initialMetrics={metrics}>
        <OutboxBanner snapshot={snap([])} onRetry={onRetry} onView={onView} />
      </SafeAreaProvider>,
    );
    expect(screen.queryByTestId('outbox-banner')).toBeNull();
  });

  it('queue list: Retry now, Discard asked twice then removed', async () => {
    const s = server({
      on: (c) => (c.method === 'POST' ? Promise.reject(new NetworkError()) : undefined),
    });
    const q = await queueFor(s.api);
    await q.box.submit({
      kind: 'checkout',
      assetId: 'a1',
      assetTag: 'AT-00124',
      labelCode: 'AB12CD34',
      summary: 'Check out AT-00124 to Ana Silva',
      body: { person_id: 'p1' },
      key: 'key-12345678',
      ifMatch: null,
      photos: [],
    });
    const onOpen = jest.fn();
    const view = await wrap(
      <QueueScreen outbox={q.value} onBack={jest.fn()} onOpenAsset={onOpen} />,
    );
    expect(screen.getByTestId('queue-item-0')).toHaveTextContent(/Check out AT-00124 to Ana Silva/);
    expect(screen.getByTestId('queue-item-0-state')).toHaveTextContent(
      /Waiting to send: Could not reach the server/,
    );
    await fireEvent.press(screen.getByText('Open the asset'));
    expect(onOpen).toHaveBeenCalledWith('AB12CD34');
    await fireEvent.press(screen.getByTestId('queue-retry'));
    await fireEvent.press(screen.getByTestId('queue-item-0-discard'));
    expect(screen.getByText(/If it already reached the server/)).toBeTruthy();
    await fireEvent.press(screen.getByTestId('queue-item-0-confirm'));
    await waitFor(() => expect(q.box.snapshot().entries).toEqual([]));
    await view.rerender(
      <SafeAreaProvider initialMetrics={metrics}>
        <QueueScreen outbox={q.value} onBack={jest.fn()} onOpenAsset={onOpen} />
      </SafeAreaProvider>,
    );
    expect(screen.getByTestId('queue-empty')).toBeTruthy();
  });

  it("Home's Check out, Check in, Transfer and Repairs start the scanner; Loaner pool opens the pools (0.3.4)", async () => {
    const onStart = jest.fn();
    const me = {
      user: { display_name: 'Tess' },
      tenant: { name: 'Acme' },
      permissions: [
        'asset:read',
        'asset:checkout',
        'asset:checkin',
        'asset:transfer',
        'repair:manage',
        'loaner:checkout',
      ],
      location_scope: null,
    } as never;
    const onLoaners = jest.fn();
    await wrap(
      <HomeScreen
        me={me}
        api={null}
        onScan={jest.fn()}
        onStart={onStart}
        onLoaners={onLoaners}
        outbox={{ snapshot: snap([entry()]), drain: jest.fn() }}
        onViewQueue={jest.fn()}
      />,
    );
    expect(screen.getByTestId('outbox-banner')).toHaveTextContent(/1 action waiting to send/);
    for (const k of ['checkout', 'checkin', 'transfer'] as const) {
      await fireEvent.press(screen.getByTestId(`action-${k}`));
      expect(onStart).toHaveBeenLastCalledWith(k);
    }
    await fireEvent.press(screen.getByTestId('action-repairs'));
    expect(onStart).toHaveBeenLastCalledWith('repair');
    await fireEvent.press(screen.getByTestId('action-loaners'));
    expect(onLoaners).toHaveBeenCalled();
  });
});

// ------------------------------------------------------------------------------- checklist: look and a11y

interface Node {
  type: string;
  props: Record<string, unknown> & { style?: unknown };
  children?: unknown[];
}
function nodes(tree: unknown): Node[] {
  const out: Node[] = [];
  const visit = (n: unknown) => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) return n.forEach(visit);
    out.push(n as Node);
    (n as Node).children?.forEach(visit);
  };
  visit(tree);
  return out;
}
const flat = (style: unknown) => ReactNative.StyleSheet.flatten(style as never) ?? {};

describe('0.3.3 checklist: dark mode, larger text, screen reader on the sheets', () => {
  afterEach(() => jest.restoreAllMocks());

  it.each(['light', 'dark'] as const)('the sheets use the %s tokens only', async (scheme) => {
    jest.spyOn(ReactNative, 'useColorScheme').mockReturnValue(scheme);
    const c = tokens.mobile.color[scheme];
    const other = tokens.mobile.color[scheme === 'dark' ? 'light' : 'dark'];
    for (const kind of ['checkout', 'checkin'] as const) {
      const s = server({
        asset: asset(kind === 'checkin' ? { current_assignment: OUT } : {}),
        allowed: [kind],
      });
      const { view } = await openSheet(kind, s);
      await screen.findByTestId('custody-submit');
      const all = nodes(view.toJSON());
      const backgrounds = all.map((n) => flat(n.props.style).backgroundColor).filter(Boolean);
      const colors = all.map((n) => flat(n.props.style).color).filter(Boolean);
      expect(backgrounds).toContain(c.bg);
      expect(colors).toContain(c.text);
      expect(backgrounds).not.toContain(other.bg);
      expect(colors).not.toContain(other.text);
      const submit = all.find((n) => n.props.testID === 'custody-submit')!;
      expect(flat(submit.props.style).backgroundColor).toBe(c.brand.start);
      await view.unmount();
    }
  });

  it('every control is labelled, at least 44 pt, grows with the text; choices say their state', async () => {
    const s = server();
    const { view } = await openSheet('checkout', s);
    await screen.findByTestId('custody-target-search');
    for (const n of nodes(view.toJSON())) {
      expect(n.props.allowFontScaling).not.toBe(false);
      if (n.type === 'Text' || n.type === 'TextInput') {
        expect(flat(n.props.style).height).toBeUndefined();
        expect(n.props.numberOfLines).toBeUndefined();
      }
      const role = n.props.accessibilityRole;
      if (role === 'button' || role === 'radio') {
        expect(n.props.accessibilityLabel).toBeTruthy();
        const style = flat(n.props.style);
        expect(style.height).toBeUndefined();
        expect(Number(style.minHeight)).toBeGreaterThanOrEqual(44);
      }
    }
    expect(screen.getByRole('radio', { name: 'Person' }).props.accessibilityState).toMatchObject({
      checked: true,
    });
    expect(screen.getByRole('button', { name: 'Check out' })).toBeTruthy();
    expect(screen.getByLabelText('Expected return (optional)')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Take photo' })).toBeTruthy();
  });
});
