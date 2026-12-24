/**
 * The hand-over screen turned towards the receiver (ED-109) and the asset card's line about the open
 * confirmation, against the app's real typed client over a routed fake server.
 */
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { NetworkError } from '@/lib/auth-client';
import { json, routedApi, wrap, type Route } from '@/test/routed';
import { AssetCardScreen } from './AssetCardScreen';
import { HandOverScreen } from './HandOverScreen';

const detail = (over: Record<string, unknown> = {}) => ({
  assignment_id: 'as1',
  asset_id: 'a1',
  asset: { asset_tag: 'AT-00124', name: 'Chromebook 3100', model_name: 'Dell 3100' },
  person_id: 'p1',
  person_name: 'Asha',
  checked_out_at: '2026-12-01T10:00:00.000Z',
  checked_out_by: { id: 'u1', name: 'Sam Staff' },
  state: 'pending',
  answered_at: null,
  via: null,
  device: null,
  typed_name: null,
  staff_user: null,
  comment: null,
  sorted_at: null,
  sorted_by: null,
  link_sent_at: null,
  can_send_link: false,
  ...over,
});

const asset = (assignment: string | null, state = 'pending') => ({
  id: 'a1',
  asset_tag: 'AT-00124',
  label_code: 'AB12CD34',
  name: 'Chromebook 3100',
  status: { id: 's2', name: 'Deployed', state_type: 'deployed' },
  current_assignment: assignment
    ? {
        assignment_id: assignment,
        target_type: 'person',
        target_id: 'p1',
        target_name: 'Asha',
        acceptance_state: state,
      }
    : null,
});

function server(opts: { on?: Route; current?: string } = {}) {
  return routedApi((call) => {
    const custom = opts.on?.(call);
    if (custom) return custom;
    if (call.path === '/v1/assignments/as1/receipt') return json(200, detail());
    if (call.path === '/v1/assets/a1') return json(200, asset(opts.current ?? 'as1'));
    if (call.path === '/v1/assignments/as1/receipt/confirm-here') {
      return json(200, detail({ state: 'accepted' }));
    }
    return null;
  });
}

async function open(f: ReturnType<typeof server>, canConfirm = true) {
  const onBack = jest.fn();
  await wrap(
    <HandOverScreen
      api={f.api}
      assignmentId="as1"
      staffName="Sam Staff"
      canConfirm={canConfirm}
      onBack={onBack}
    />,
  );
  return { onBack };
}

const disabled = () => screen.getByTestId('handover-confirm').props.accessibilityState.disabled;
const tick = () => fireEvent.press(screen.getByTestId('handover-received'));
const typeName = (v: string) => fireEvent.changeText(screen.getByTestId('handover-name'), v);

describe('HandOverScreen (ED-109)', () => {
  it('shows the asset and keeps Confirm disabled until "I received it" is ticked', async () => {
    const f = server();
    await open(f);
    expect(await screen.findByText('Sam Staff is giving you AT-00124')).toBeTruthy();
    expect(screen.getByText('Dell 3100')).toBeTruthy();
    expect(screen.getByText("This is recorded with Sam Staff's account.")).toBeTruthy();
    expect(disabled()).toBe(true);
    await tick();
    expect(disabled()).toBe(false);
  });

  it('an empty name blocks; then it sends the trimmed name as the phone and says thank you', async () => {
    const f = server();
    const { onBack } = await open(f);
    await screen.findByTestId('handover-received');
    await tick();
    await typeName('   ');
    await fireEvent.press(screen.getByTestId('handover-confirm'));
    expect(await screen.findByText('This field is required.')).toBeTruthy();
    expect(f.posts()).toEqual([]);
    await typeName(' Asha Rao ');
    await fireEvent.press(screen.getByTestId('handover-confirm'));
    expect(await screen.findByText('Thank you')).toBeTruthy();
    const [post] = f.posts();
    expect(post!.body).toEqual({ answer: 'confirmed', typed_name: 'Asha Rao', device: 'phone' });
    expect(post!.headers.get('idempotency-key')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('handover-back'));
    expect(onBack).toHaveBeenCalled();
  });

  it("This isn't right: the words go with the answer, at most 500", async () => {
    const f = server();
    await open(f);
    await screen.findByTestId('handover-received');
    await typeName('Asha');
    await fireEvent.press(screen.getByTestId('handover-not-right'));
    await fireEvent.changeText(screen.getByTestId('handover-words'), 'x'.repeat(501));
    await fireEvent.press(screen.getByTestId('handover-send'));
    expect(await screen.findByText('At most 500 characters.')).toBeTruthy();
    expect(f.posts()).toEqual([]);
    await fireEvent.changeText(screen.getByTestId('handover-words'), 'No charger');
    expect(screen.getByText('10 / 500')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('handover-send'));
    expect(await screen.findByText('Thank you')).toBeTruthy();
    expect(f.posts()[0]!.body).toEqual({
      answer: 'not_right',
      typed_name: 'Asha',
      comment: 'No charger',
      device: 'phone',
    });
  });

  it("a 409 shows the API's sentence and keeps what was typed", async () => {
    const f = server({
      on: (call) =>
        call.method === 'POST'
          ? json(409, { code: 'conflict', detail: 'This hand-over is busy. Try again.' })
          : null,
    });
    await open(f);
    await screen.findByTestId('handover-received');
    await tick();
    await typeName('Asha');
    await fireEvent.press(screen.getByTestId('handover-confirm'));
    expect(await screen.findByText('This hand-over is busy. Try again.')).toBeTruthy();
    expect(screen.getByTestId('handover-name').props.value).toBe('Asha');
  });

  it('after a 409 the reloaded hand-over that is answered shows the closed sentence', async () => {
    let answered = false;
    const f = server({
      on: (call) => {
        if (call.method === 'POST') {
          answered = true;
          return json(409, { code: 'conflict', detail: 'Already answered.' });
        }
        return answered && call.path.endsWith('/receipt')
          ? json(200, detail({ state: 'accepted' }))
          : null;
      },
    });
    await open(f);
    await screen.findByTestId('handover-received');
    await tick();
    await typeName('Asha');
    await fireEvent.press(screen.getByTestId('handover-confirm'));
    expect(await screen.findByText('This hand-over is already confirmed.')).toBeTruthy();
  });

  it('a network failure keeps the same Idempotency-Key for the next try', async () => {
    let offline = true;
    const f = server({
      on: (call) => {
        if (call.method === 'POST' && offline) throw new NetworkError('down');
        return null;
      },
    });
    await open(f);
    await screen.findByTestId('handover-received');
    await tick();
    await typeName('Asha');
    await fireEvent.press(screen.getByTestId('handover-confirm'));
    expect(
      await screen.findByText('Could not reach the server. Check the connection and try again.'),
    ).toBeTruthy();
    offline = false;
    await fireEvent.press(screen.getByTestId('handover-confirm'));
    expect(await screen.findByText('Thank you')).toBeTruthy();
    const keys = f.posts().map((c) => c.headers.get('idempotency-key'));
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
  });

  it('an ended hand-over says so instead of the form', async () => {
    const f = server({ current: 'as9' });
    await open(f);
    expect(await screen.findByText('This hand-over has ended.')).toBeTruthy();
    expect(screen.queryByTestId('handover-confirm')).toBeNull();
  });

  it('without the permission: says so and Confirm stays disabled', async () => {
    await open(server(), false);
    await screen.findByTestId('handover-received');
    await tick();
    expect(disabled()).toBe(true);
    expect(
      screen.getByText('You need permission to hand out assets to record a confirmation.'),
    ).toBeTruthy();
  });

  it('a hand-over that cannot be read says why', async () => {
    const f = server({
      on: (call) =>
        call.path.endsWith('/receipt') ? json(404, { detail: 'No such hand-over.' }) : null,
    });
    await open(f);
    expect(await screen.findByText('No such hand-over.')).toBeTruthy();
  });
});

describe('the asset card: the open confirmation (ED-109)', () => {
  const card = async (state: string, on?: Route, onConfirmHere = jest.fn()) => {
    const f = routedApi((call) => {
      const custom = on?.(call);
      if (custom) return custom;
      if (call.path === '/v1/scan/resolve') {
        return json(200, {
          match_type: 'label_code',
          entity_type: 'asset',
          asset: asset('as1', state),
          allowed_actions: ['checkin'],
        });
      }
      return call.path === '/v1/assets/a1' ? json(200, asset('as1', state)) : null;
    });
    await wrap(
      <AssetCardScreen
        api={f.api}
        code="AB12CD34"
        onBack={jest.fn()}
        onConfirmHere={onConfirmHere}
      />,
    );
    await screen.findByTestId('card-title');
    return { f, onConfirmHere };
  };

  it('pending: says it waits and opens the hand-over screen', async () => {
    const { onConfirmHere } = await card('pending');
    expect(screen.getByText('Waiting for confirmation')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('card-confirm-here'));
    expect(onConfirmHere).toHaveBeenCalledWith('as1');
  });

  it('declined: says who reported it', async () => {
    await card('declined');
    expect(screen.getByText('Reported as not right by Asha')).toBeTruthy();
    expect(screen.getByTestId('card-confirm-here')).toBeTruthy();
  });

  it('a report marked as sorted says so and offers no button', async () => {
    await card('declined', (call) =>
      call.path.endsWith('/receipt')
        ? json(
            200,
            detail({
              state: 'declined',
              sorted_at: '2026-12-02T10:00:00.000Z',
              sorted_by: { id: 'u1', name: 'Sam Staff' },
            }),
          )
        : null,
    );
    await waitFor(() => expect(screen.getByText(/^Sorted by Sam Staff, /)).toBeTruthy());
    expect(screen.queryByTestId('card-confirm-here')).toBeNull();
  });

  it('accepted after a report: keeps the earlier words', async () => {
    await card('accepted', (call) =>
      call.path.endsWith('/receipt')
        ? json(200, detail({ state: 'accepted', comment: 'No charger' }))
        : null,
    );
    await waitFor(() => expect(screen.getByText('Earlier report: “No charger”')).toBeTruthy());
    expect(screen.queryByTestId('card-confirm-here')).toBeNull();
  });

  it('accepted: no line', async () => {
    await card('accepted');
    expect(screen.queryByTestId('card-receipt')).toBeNull();
  });
});
