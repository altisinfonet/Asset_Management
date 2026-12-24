/**
 * The loaner quick flows (MOB-07, M3-FLOW-04; ED-49): the pools with their counts, a quick check-out
 * (borrower by badge scan or search, due date chips, devices scanned one after another with each
 * result, a device refused by its status before any request, the server's refusals in the desk's
 * words, no answer = saved with its key), lend next available, bulk check-in with lateness, the open
 * loans with overdue badges and Check in. Real typed client, real retry queue, the camera stand-in.
 */
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { NetworkError } from '@/lib/auth-client';
import { forgetLabels } from '@/lib/label-names';
import { type Call, json, queueFor, routedApi, wrap } from '@/test/routed';
import { LoanDeskScreen } from './LoanDeskScreen';
import { LoanersScreen } from './LoanersScreen';

const camera = jest.requireMock('expo-camera').__camera as {
  scan: (data: string) => boolean;
  permission: { granted: boolean };
};

const POOL = {
  id: 'pool-1',
  name: 'Student Chromebooks',
  effective_default_loan_days: 3,
  default_loan_days: 3,
  max_loan_days: 14,
  max_loans_per_person: 2,
  is_active: true,
  member_count: 24,
  available_count: 9,
  checked_out_count: 7,
  overdue_count: 3,
  due_today_count: 0,
};

const device = (tag: string, state = 'deployable', name = 'Ready') => ({
  id: `id-${tag}`,
  asset_tag: tag,
  label_code: `L-${tag}`,
  name: `Chromebook ${tag}`,
  status: { id: `s-${state}`, name, state_type: state },
  current_assignment: null,
});

/** The 32-character code of AT-315's printed QR label (what its URL ends with). */
const LABEL_315 = 'f65fd013a9c24b7e8d1f0e3c5b6e00ea';

const DEVICES: Record<string, ReturnType<typeof device>> = {
  'AT-311': device('AT-311'),
  'AT-312': device('AT-312'),
  'AT-313': device('AT-313'),
  'AT-314': device('AT-314'),
  'AT-315': { ...device('AT-315'), label_code: LABEL_315 },
  'AT-400': device('AT-400', 'undeployable', 'In repair'),
};

/** The device a sent code means (a tag or a label code), as the server finds it. */
const deviceOf = (code: string) =>
  DEVICES[code] ?? Object.values(DEVICES).find((d) => d.label_code === code);

/** The pool's counts the server answers now (changed by a test as loans and returns happen). */
let poolNow = { ...POOL };

const item = (
  code: string,
  status: number,
  error?: Record<string, unknown>,
  due = '2026-12-05',
) => {
  const tag = deviceOf(code)?.asset_tag ?? code;
  return {
    index: 0,
    status,
    code,
    ...(error
      ? { error }
      : {
          data: {
            asset: { id: `id-${tag}`, asset_tag: tag },
            assignment: { id: `as-${tag}`, expected_return: due },
          },
        }),
  };
};

function api(
  opts: {
    refuse?: Record<string, Record<string, unknown>>;
    offline?: () => boolean;
    /** No answer at all (reads too): airplane mode. */
    noNetwork?: () => boolean;
  } = {},
) {
  return routedApi((c: Call) => {
    if (opts.noNetwork?.()) throw new NetworkError();
    if (c.method === 'POST' && opts.offline?.()) throw new NetworkError();
    const code = c.query.get('code') ?? '';
    switch (`${c.method} ${c.path}`) {
      case 'GET /v1/loaner-pools':
        return json(200, { data: [poolNow], page: {} });
      case 'GET /v1/loaner-pools/pool-1':
        return json(200, poolNow);
      case 'GET /v1/loans':
        return json(200, {
          data: [
            {
              id: 'loan-1',
              asset_id: 'id-AT-299',
              asset_tag: 'AT-299',
              person_name: 'D. Park',
              expected_return: '2026-11-27',
              state: 'overdue',
              days_overdue: 5,
            },
          ],
          page: {},
        });
      case 'GET /v1/people':
        return json(200, {
          data:
            c.query.get('q') === 'B-100'
              ? [{ id: 'p1', display_name: 'Ana Silva', email: 'ana@x.org', employee_ref: 'B-100' }]
              : [
                  {
                    id: 'p1',
                    display_name: 'Ana Silva',
                    email: 'ana@x.org',
                    employee_ref: 'B-100',
                  },
                  { id: 'p2', display_name: 'Ben Okoro', email: null, employee_ref: 'B-101' },
                ],
          page: {},
        });
      case 'GET /v1/scan/resolve': {
        const d = deviceOf(code);
        return d
          ? json(200, {
              match_type: 'asset_tag',
              entity_type: 'asset',
              asset: d,
              allowed_actions: [],
            })
          : json(404, { code: 'not-found' });
      }
      case 'POST /v1/loaner-pools/pool-1/quick-checkout': {
        const sent = (c.body!.codes as string[])[0]!;
        const refusal = opts.refuse?.[sent];
        return json(200, {
          person: { id: 'p1', display_name: 'Ana Silva' },
          expected_return: c.body!.expected_return,
          results: [
            refusal
              ? item(sent, Number(refusal.status), refusal)
              : item(sent, 201, undefined, String(c.body!.expected_return)),
          ],
          summary: {},
        });
      }
      case 'POST /v1/loaner-pools/pool-1/checkout':
        return json(201, {
          asset: { id: 'id-AT-320', asset_tag: 'AT-320' },
          assignment: { id: 'as-320', expected_return: c.body!.expected_return },
        });
      case 'POST /v1/loans/return': {
        const sent = (c.body!.codes as string[])[0]!;
        const refusal = opts.refuse?.[sent];
        return json(200, {
          results: [
            refusal
              ? item(sent, Number(refusal.status), refusal)
              : item(sent, 200, undefined, '2026-11-29'),
          ],
          summary: {},
        });
      }
      default:
        return null;
    }
  });
}

async function scan(code: string) {
  await act(async () => {
    camera.scan(code);
  });
}

beforeEach(() => {
  camera.permission.granted = true;
  poolNow = { ...POOL };
  forgetLabels();
  jest.useFakeTimers({
    now: new Date('2026-12-02T09:00:00Z'),
    doNotFake: ['nextTick', 'setImmediate'],
  });
});
afterEach(() => {
  jest.useRealTimers();
});

describe('the loaner pools (MOB-07)', () => {
  it('lists the pools with Available / On loan / Overdue; a pool opens its quick check-out', async () => {
    const f = api();
    const q = await queueFor(f.api);
    const onOpenPool = jest.fn();
    const onBulkReturn = jest.fn();
    await wrap(
      <LoanersScreen
        api={f.api}
        onBack={jest.fn()}
        onOpenPool={onOpenPool}
        onBulkReturn={onBulkReturn}
        outbox={q.value}
      />,
    );
    const card = await screen.findByTestId('pool-pool-1');
    expect(card).toHaveTextContent(/Student Chromebooks/);
    expect(card).toHaveTextContent(/Available 9/);
    expect(card).toHaveTextContent(/On loan 7/);
    expect(card).toHaveTextContent(/Overdue 3/);
    expect(card).toHaveTextContent(/Lends for 3 days, 14 at most; up to 2 per borrower/);
    expect(f.calls[0]!.query.get('is_active')).toBe('true');
    await fireEvent.press(card);
    expect(onOpenPool).toHaveBeenCalledWith(expect.objectContaining({ id: 'pool-1' }));
    await fireEvent.press(screen.getByTestId('loaners-bulk-return'));
    expect(onBulkReturn).toHaveBeenCalled();
  });

  it('offline: says so and that returns can still be scanned', async () => {
    const q = await queueFor(api().api);
    await wrap(
      <LoanersScreen
        api={null}
        onBack={jest.fn()}
        onOpenPool={jest.fn()}
        onBulkReturn={jest.fn()}
        outbox={q.value}
      />,
    );
    expect(await screen.findByTestId('loaners-offline')).toHaveTextContent(
      /Returns can still be scanned/,
    );
  });
});

describe('quick check-out (FLOW-04)', () => {
  async function openDesk(f: ReturnType<typeof api>) {
    const q = await queueFor(f.api);
    const feedback = { ok: jest.fn(), warn: jest.fn() };
    await wrap(
      <LoanDeskScreen
        api={f.api}
        poolId="pool-1"
        initialMode="lend"
        outbox={q.value}
        onBack={jest.fn()}
        feedback={feedback}
      />,
    );
    await screen.findByText('Student Chromebooks');
    return { q, feedback };
  }

  it('the borrower by a badge scan, the pool default date, then three devices lent one after another', async () => {
    const f = api();
    await openDesk(f);
    await screen.findByTestId('borrower-strip');
    await scan('B-100');
    expect(await screen.findByTestId('desk-borrower')).toHaveTextContent('Borrower: Ana Silva');
    // today (2 Dec) + the pool's 3 days
    expect(screen.getByTestId('desk-due').props.value).toBe('2026-12-05');
    for (const tag of ['AT-311', 'AT-312', 'AT-313']) {
      await scan(tag);
      await screen.findByText(`${tag} lent to Ana Silva, due 5 Dec 2026.`);
      // the repeat window passes before the next label
      await act(async () => {
        jest.advanceTimersByTime(2500);
      });
    }
    const loans = f.calls.filter((c) => c.path === '/v1/loaner-pools/pool-1/quick-checkout');
    expect(loans.map((c) => c.body)).toEqual(
      ['AT-311', 'AT-312', 'AT-313'].map((tag) => ({
        person_id: 'p1',
        codes: [tag],
        expected_return: '2026-12-05',
        acceptance_from_setting: true,
      })),
    );
    // one key per device, never shared
    expect(new Set(loans.map((c) => c.headers.get('idempotency-key'))).size).toBe(3);
    expect(screen.getAllByTestId('desk-result-success')).toHaveLength(3);
  });

  it("the borrower's Licences opens the person view (0.5.1), only when given", async () => {
    const f = api();
    await openDesk(f);
    await screen.findByTestId('borrower-strip');
    await scan('B-100');
    await screen.findByTestId('desk-borrower');
    expect(screen.queryByTestId('desk-borrower-licences')).toBeNull();
    screen.unmount();

    const g = api();
    const q = await queueFor(g.api);
    const onOpenPerson = jest.fn();
    await wrap(
      <LoanDeskScreen
        api={g.api}
        poolId="pool-1"
        initialMode="lend"
        outbox={q.value}
        onBack={jest.fn()}
        onOpenPerson={onOpenPerson}
        feedback={{ ok: jest.fn(), warn: jest.fn() }}
      />,
    );
    await screen.findByText('Student Chromebooks');
    await screen.findByTestId('borrower-strip');
    await scan('B-100');
    await fireEvent.press(await screen.findByTestId('desk-borrower-licences'));
    expect(onOpenPerson).toHaveBeenCalledWith('p1', 'Ana Silva');
  });

  it('refusals: In repair by its status (no request), not in this pool and the limit in the desk words', async () => {
    const f = api({
      refuse: {
        'AT-312': {
          status: 422,
          code: 'validation',
          errors: [{ pointer: '/codes/0', code: 'not-in-pool' }],
        },
        'AT-313': { status: 409, code: 'loan-limit-reached', detail: 'limit' },
      },
    });
    const { feedback } = await openDesk(f);
    await fireEvent.changeText(await screen.findByTestId('borrower-search-search'), 'ana');
    await act(async () => {
      jest.advanceTimersByTime(400);
    });
    await fireEvent.press(await screen.findByLabelText(/^Ana Silva/));
    await screen.findByTestId('desk-borrower');
    await scan('AT-400');
    await screen.findByText('AT-400 is In repair and cannot be lent. Choose another device.');
    expect(f.calls.some((c) => (c.body?.codes as string[] | undefined)?.[0] === 'AT-400')).toBe(
      false,
    );
    await act(async () => {
      jest.advanceTimersByTime(2500);
    });
    await scan('AT-312');
    await screen.findByText('AT-312 is not in this loaner pool. Add it to the pool first.');
    await act(async () => {
      jest.advanceTimersByTime(2500);
    });
    await scan('AT-313');
    await screen.findByText('AT-313: Ana Silva already holds the most devices this pool allows.');
    await act(async () => {
      jest.advanceTimersByTime(2500);
    });
    await scan('NOPE-1');
    await screen.findByText('No device matches "NOPE-1".');
    expect(feedback.warn).toHaveBeenCalled();
  });

  it('a due date past the pool limit is refused before sending; chips set it', async () => {
    const f = api();
    await openDesk(f);
    await scan('B-100');
    await screen.findByTestId('desk-borrower');
    await fireEvent.changeText(screen.getByTestId('desk-due'), '2026-12-30');
    await scan('AT-311');
    expect(await screen.findByText('The pool allows loans until 2026-12-16 at most.')).toBeTruthy();
    expect(f.calls.some((c) => c.method === 'POST')).toBe(false);
    await fireEvent.press(screen.getByTestId('desk-due-in-a-week'));
    expect(screen.getByTestId('desk-due').props.value).toBe('2026-12-09');
  });

  it('no answer: the loan is saved with its key and sent once when the connection is back', async () => {
    let offline = true;
    const f = api({ offline: () => offline });
    const { q } = await openDesk(f);
    await scan('B-100');
    await screen.findByTestId('desk-borrower');
    await scan('AT-314');
    await screen.findByText(/No connection\. Saved, will send: Lend AT-314 to Ana Silva/);
    expect(q.value.snapshot.entries).toHaveLength(1);
    const key = q.value.snapshot.entries[0]!.key;
    offline = false;
    await act(async () => {
      await q.value.drain();
    });
    expect(q.value.snapshot.entries).toHaveLength(0);
    const sent = f.calls.filter((c) => c.path.endsWith('/quick-checkout'));
    expect(sent.at(-1)!.headers.get('idempotency-key')).toBe(key);
  });

  it('lend next available: the pool picks the device and the answer names it', async () => {
    const f = api();
    await openDesk(f);
    await scan('B-100');
    await screen.findByTestId('desk-borrower');
    await fireEvent.press(screen.getByTestId('desk-next'));
    await screen.findByText(
      'AT-320 is the next available device: lent to Ana Silva, due 5 Dec 2026. Hand over AT-320.',
    );
    const [post] = f.calls.filter((c) => c.path === '/v1/loaner-pools/pool-1/checkout');
    expect(post!.body).toEqual({
      person_id: 'p1',
      expected_return: '2026-12-05',
      acceptance_from_setting: true,
    });
  });

  it('the open loans: overdue badge, days late, Check in returns it', async () => {
    const f = api();
    await openDesk(f);
    expect(await screen.findByTestId('loan-AT-299-badge')).toHaveTextContent('Overdue');
    expect(screen.getByTestId('loan-AT-299')).toHaveTextContent(
      /D\. Park · due 27 Nov 2026 · 5 days late/,
    );
    await fireEvent.press(screen.getByTestId('loan-AT-299-checkin'));
    await screen.findByText('AT-299 returned, 3 days late.');
  });

  it('the badges follow every Check in, loan and bulk check-in (B.51, 0.3.4 step 7)', async () => {
    const f = api();
    await openDesk(f);
    expect(screen.getByText('Available 9')).toBeTruthy();
    expect(screen.getByText('On loan 7')).toBeTruthy();
    expect(screen.getByText('Overdue 3')).toBeTruthy();
    const poolReads = () => f.calls.filter((c) => c.path === '/v1/loaner-pools/pool-1').length;
    expect(poolReads()).toBe(1);

    // the overdue loan comes back
    poolNow = { ...POOL, available_count: 10, checked_out_count: 6, overdue_count: 2 };
    await fireEvent.press(await screen.findByTestId('loan-AT-299-checkin'));
    await screen.findByText('AT-299 returned, 3 days late.');
    expect(await screen.findByText('Overdue 2')).toBeTruthy();
    expect(screen.getByText('Available 10')).toBeTruthy();
    expect(screen.getByText('On loan 6')).toBeTruthy();

    // a device lent
    await scan('B-100');
    await screen.findByTestId('desk-borrower');
    poolNow = { ...POOL, available_count: 9, checked_out_count: 7, overdue_count: 2 };
    await scan('AT-311');
    await screen.findByText('AT-311 lent to Ana Silva, due 5 Dec 2026.');
    expect(await screen.findByText('On loan 7')).toBeTruthy();
    expect(screen.getByText('Available 9')).toBeTruthy();

    // a device scanned back in the pool's bulk check-in
    await fireEvent.press(screen.getByTestId('desk-mode-return'));
    await act(async () => {
      jest.advanceTimersByTime(2500);
    });
    poolNow = { ...POOL, available_count: 10, checked_out_count: 6, overdue_count: 2 };
    await scan('AT-312');
    await screen.findByText('AT-312 returned, 3 days late.');
    expect(await screen.findByText('On loan 6')).toBeTruthy();
    expect(screen.getByText('Available 10')).toBeTruthy();
    expect(poolReads()).toBe(4);
  });

  it('offline, a scanned QR label reads "the scanned label"; sent later, its line names the tag and the badges follow (B.51)', async () => {
    let noNetwork = false;
    const f = api({ noNetwork: () => noNetwork });
    const { q } = await openDesk(f);
    await scan('B-100');
    await screen.findByTestId('desk-borrower');
    noNetwork = true;
    await scan(`http://192.168.1.101:3001/s/${LABEL_315}`);
    const saved = await screen.findByText(
      'No connection. Saved, will send: Lend the device of the scanned label to Ana Silva. Nothing is applied twice.',
    );
    expect(saved).toBeTruthy();
    expect(screen.queryByText(new RegExp(LABEL_315.slice(0, 8)))).toBeNull();
    // the queue's entry reads the same, no code in the tag font
    const [entry] = q.value.snapshot.entries;
    expect(entry!.summary).toBe('Lend the device of the scanned label to Ana Silva');
    expect(entry!.assetTag).toBe('');
    expect(entry!.labelCode).toBe(LABEL_315);
    expect(entry!.body).toEqual({
      person_id: 'p1',
      codes: [LABEL_315],
      expected_return: '2026-12-05',
      acceptance_from_setting: true,
    });

    poolNow = { ...POOL, available_count: 8, checked_out_count: 8 };
    noNetwork = false;
    await act(async () => {
      await q.value.drain();
    });
    expect(await screen.findByText('AT-315 lent to Ana Silva, due 5 Dec 2026.')).toBeTruthy();
    expect(screen.queryByText(/No connection/)).toBeNull();
    expect(await screen.findByText('On loan 8')).toBeTruthy();
    expect(screen.getByText('Available 8')).toBeTruthy();
  });

  it('a typed tag offline stays as typed', async () => {
    let noNetwork = false;
    const f = api({ noNetwork: () => noNetwork });
    await openDesk(f);
    await scan('B-100');
    await screen.findByTestId('desk-borrower');
    noNetwork = true;
    await scan('AT-313');
    await screen.findByText(
      'No connection. Saved, will send: Lend AT-313 to Ana Silva. Nothing is applied twice.',
    );
  });
});

describe('a label the phone has seen (B.51)', () => {
  it('bulk check-in offline: "the scanned label" at first; once an answer named it, its tag', async () => {
    let noNetwork = true;
    const f = api({ noNetwork: () => noNetwork });
    const q = await queueFor(f.api);
    await wrap(
      <LoanDeskScreen api={f.api} initialMode="return" outbox={q.value} onBack={jest.fn()} />,
    );
    await scan(LABEL_315);
    await screen.findByText(
      'No connection. Saved, will send: Return the device of the scanned label. Nothing is applied twice.',
    );
    expect(q.value.snapshot.entries[0]!.summary).toBe('Return the device of the scanned label');

    noNetwork = false;
    await act(async () => {
      await q.value.drain();
    });
    // the saved line now names the device the server returned
    await screen.findByText('AT-315 returned, 3 days late.');

    noNetwork = true;
    await act(async () => {
      jest.advanceTimersByTime(2500);
    });
    await scan(LABEL_315);
    await screen.findByText(
      'No connection. Saved, will send: Return AT-315. Nothing is applied twice.',
    );
    expect(q.value.snapshot.entries.at(-1)!.assetTag).toBe('AT-315');
  });
});

describe('bulk check-in (FLOW-04)', () => {
  it('each scan returns a device at once; late ones say how late; a device not on loan is refused', async () => {
    const f = api({ refuse: { 'AT-312': { status: 409, code: 'asset-not-checked-out' } } });
    const q = await queueFor(f.api);
    await wrap(
      <LoanDeskScreen api={f.api} initialMode="return" outbox={q.value} onBack={jest.fn()} />,
    );
    expect(screen.getByTestId('desk-title')).toHaveTextContent('Bulk check-in');
    await scan('AT-311');
    await screen.findByText('AT-311 returned, 3 days late.');
    await act(async () => {
      jest.advanceTimersByTime(2500);
    });
    await scan('AT-312');
    await screen.findByText('AT-312 is not on loan.');
    const returns = f.calls.filter((c) => c.path === '/v1/loans/return');
    expect(returns.map((c) => c.body)).toEqual([{ codes: ['AT-311'] }, { codes: ['AT-312'] }]);
    await waitFor(() => expect(q.value.snapshot.entries).toHaveLength(0));
  });

  it('typed by hand works too (no camera permission)', async () => {
    camera.permission.granted = false;
    const f = api();
    const q = await queueFor(f.api);
    await wrap(
      <LoanDeskScreen api={f.api} initialMode="return" outbox={q.value} onBack={jest.fn()} />,
    );
    expect(screen.getByTestId('return-strip-allow')).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId('return-strip-code'), 'AT-313');
    await fireEvent.press(screen.getByTestId('return-strip-add'));
    await screen.findByText('AT-313 returned, 3 days late.');
  });
});
