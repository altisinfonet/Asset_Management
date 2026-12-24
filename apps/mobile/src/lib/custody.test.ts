import { ApiError } from '@axemtra/api-client';
import { NetworkError } from './auth-client';
import {
  asksConfirmation,
  checkinBody,
  checkoutBody,
  custodyActions,
  dateAfter,
  defaultReturn,
  describeAction,
  explainFailure,
  isTransientRefusal,
  isValidDay,
  mayNeedRepair,
  onlyPhotosRefused,
  refusedPhotoIndexes,
  returnPresets,
  transferBody,
  undoFailureText,
  validateCheckin,
  validateCheckout,
  validateTransfer,
} from './custody';

const NOW = new Date(2026, 11, 1, 10, 0); // 1 Dec 2026, local

describe('dates', () => {
  it('the organisation default pre-fills today + N days, none without one', () => {
    expect(defaultReturn(7, NOW)).toBe('2026-12-08');
    expect(defaultReturn(null, NOW)).toBe('');
    expect(defaultReturn(0, NOW)).toBe('');
  });

  it('quick chips: tomorrow, a week, a month, no date', () => {
    expect(returnPresets(NOW)).toEqual([
      { label: 'Tomorrow', value: '2026-12-02' },
      { label: 'In a week', value: '2026-12-08' },
      { label: 'In a month', value: '2027-01-01' },
      { label: 'No date', value: '' },
    ]);
    expect(dateAfter({ months: 1 }, new Date(2027, 0, 31))).toBe('2027-03-03');
  });

  it('a real calendar date only', () => {
    expect(isValidDay('2026-12-18')).toBe(true);
    expect(isValidDay('2026-02-30')).toBe(false);
    expect(isValidDay('18/12/2026')).toBe(false);
  });
});

describe('check-out', () => {
  const person = { type: 'person' as const, id: 'p1', label: 'Ana' };

  it('needs a target; the date cannot be in the past or malformed', () => {
    expect(
      validateCheckout(
        { target: null, expectedReturn: '', statusId: '', askToConfirm: false, note: '' },
        NOW,
      ),
    ).toEqual({
      target: 'Choose who or where it goes.',
    });
    expect(
      validateCheckout(
        {
          target: person,
          expectedReturn: '2026-11-30',
          statusId: '',
          askToConfirm: false,
          note: '',
        },
        NOW,
      ),
    ).toEqual({ expected_return: 'The date cannot be in the past.' });
    expect(
      validateCheckout(
        { target: person, expectedReturn: '30.11.', statusId: '', askToConfirm: false, note: '' },
        NOW,
      ).expected_return,
    ).toMatch(/YYYY-MM-DD/);
    expect(
      validateCheckout(
        {
          target: person,
          expectedReturn: '2026-12-01',
          statusId: '',
          askToConfirm: false,
          note: '',
        },
        NOW,
      ),
    ).toEqual({});
    expect(
      validateCheckout(
        {
          target: person,
          expectedReturn: '',
          statusId: '',
          askToConfirm: false,
          note: 'x'.repeat(2001),
        },
        NOW,
      ).note,
    ).toMatch(/2000/);
  });

  it('builds exactly the members the web sends (one target, empty ones left out, note trimmed)', () => {
    expect(
      checkoutBody({
        target: person,
        expectedReturn: '',
        statusId: '',
        askToConfirm: false,
        note: '  ',
      }),
    ).toEqual({
      person_id: 'p1',
      acceptance_required: false,
    });
    expect(
      checkoutBody({
        target: { type: 'location', id: 'l1', label: 'Room 204' },
        expectedReturn: '2026-12-18',
        statusId: 's2',
        askToConfirm: false,
        note: ' exam week ',
      }),
    ).toEqual({
      location_id: 'l1',
      expected_return: '2026-12-18',
      status_label_id: 's2',
      note: 'exam week',
    });
    expect(
      checkoutBody({
        target: { type: 'asset', id: 'a9', label: 'AT-9' },
        expectedReturn: '',
        statusId: '',
        askToConfirm: false,
        note: '',
      }),
    ).toEqual({ target_asset_id: 'a9' });
  });
});

describe('check-in', () => {
  it('condition, status, location and note only when given', () => {
    expect(checkinBody({ condition: '', statusId: '', locationId: '', note: '' })).toEqual({});
    expect(
      checkinBody({
        condition: 'damaged',
        statusId: 's9',
        locationId: 'l2',
        note: 'cracked screen',
      }),
    ).toEqual({
      condition: 'damaged',
      status_id: 's9',
      checkin_location_id: 'l2',
      note: 'cracked screen',
    });
    expect(validateCheckin({ condition: '', statusId: '', locationId: '', note: '' })).toEqual({});
  });

  it('poor and damaged offer the repair hint (repairs on the phone come in 0.3.4)', () => {
    expect(mayNeedRepair('damaged')).toBe(true);
    expect(mayNeedRepair('poor')).toBe(true);
    expect(mayNeedRepair('good')).toBe(false);
    expect(mayNeedRepair('')).toBe(false);
  });
});

describe('transfer', () => {
  const to = { type: 'person' as const, id: 'p2', label: 'Ben' };
  it('a new holder that differs from the current one', () => {
    const form = {
      target: to,
      toLocationId: '',
      expectedReturn: '',
      reason: '',
      askToConfirm: false,
      note: '',
    };
    expect(validateTransfer(form, 'p2', NOW).target).toMatch(/already there/);
    expect(validateTransfer(form, 'p1', NOW)).toEqual({});
    expect(validateTransfer({ ...form, reason: 'x'.repeat(501) }, null, NOW).reason).toMatch(/500/);
    expect(transferBody({ ...form, toLocationId: 'l3', reason: ' swap ' })).toEqual({
      person_id: 'p2',
      acceptance_required: false,
      to_location_id: 'l3',
      reason: 'swap',
    });
  });
});

describe('what is said', () => {
  it('summaries for the done screen and the queue', () => {
    expect(describeAction('checkout', 'AT-1', 'Ana')).toBe('Check out AT-1 to Ana');
    expect(describeAction('checkin', 'AT-1')).toBe('Check in AT-1');
    expect(describeAction('transfer', 'AT-1', 'Ben')).toBe('Transfer AT-1 to Ben');
    expect(custodyActions(['update', 'transfer', 'checkin', 'open_repair'])).toEqual([
      'checkin',
      'transfer',
    ]);
  });

  it('conflicts explain what changed, with the current holder', () => {
    const out = explainFailure(
      new ApiError('x', 409, { code: 'asset-already-checked-out' }),
      'J. Okafor',
    );
    expect(out).toMatchObject({ title: 'Already checked out', conflict: true });
    expect(out.body).toContain('already checked out to J. Okafor');
    const stale = explainFailure(new ApiError('x', 412, { code: 'precondition-failed' }), 'Ana');
    expect(stale).toMatchObject({ title: 'This asset was changed', conflict: true });
    expect(stale.body).toContain('now with Ana');
    expect(explainFailure(new ApiError('x', 409, { code: 'asset-not-checked-out' })).title).toBe(
      'Not checked out',
    );
    expect(explainFailure(new ApiError('x', 409, { code: 'asset-not-deployable' })).conflict).toBe(
      true,
    );
  });

  it('403, 404, 422 with field errors, network', () => {
    expect(explainFailure(new ApiError('x', 403, {})).title).toBe('Not allowed');
    expect(explainFailure(new ApiError('x', 404, {})).body).toContain('outside your locations');
    const v = explainFailure(
      new ApiError('x', 422, {
        detail: 'Invalid request',
        errors: [{ pointer: '/person_id', message: 'This person is inactive.' }],
      }),
    );
    expect(v.fields).toEqual({ person_id: 'This person is inactive.' });
    expect(explainFailure(new NetworkError()).body).toContain('Nothing is applied twice');
  });

  it('photos refused by a custody request', () => {
    const err = new ApiError('x', 422, {
      errors: [
        { pointer: '/attachment_ids/1', message: 'rejected' },
        { pointer: '/attachment_ids/0', message: 'not found' },
      ],
    });
    expect(refusedPhotoIndexes(err)).toEqual([1, 0]);
    expect(onlyPhotosRefused(err)).toBe(true);
    expect(
      onlyPhotosRefused(
        new ApiError('x', 422, {
          errors: [
            { pointer: '/attachment_ids/0', message: 'x' },
            { pointer: '/person_id', message: 'y' },
          ],
        }),
      ),
    ).toBe(false);
  });

  it('only "still running" and overload answers clear by themselves', () => {
    expect(isTransientRefusal(new ApiError('x', 409, { code: 'idempotency-key-in-flight' }))).toBe(
      true,
    );
    expect(isTransientRefusal(new ApiError('x', 503, {}))).toBe(true);
    expect(isTransientRefusal(new ApiError('x', 409, { code: 'asset-already-checked-out' }))).toBe(
      false,
    );
    expect(isTransientRefusal(new ApiError('x', 412, {}))).toBe(false);
    // ED-58: a suspended organisation keeps the action queued; any other 403 is a refusal
    expect(isTransientRefusal(new ApiError('x', 403, { code: 'tenant-inactive' }))).toBe(true);
    expect(isTransientRefusal(new ApiError('x', 403, { code: 'forbidden' }))).toBe(false);
    expect(isTransientRefusal(new NetworkError())).toBe(false);
  });

  it("undo's refusals (the web's sentences)", () => {
    expect(undoFailureText(new ApiError('x', 412, {}), 'AT-1')).toBe(
      'AT-1 changed in the meantime, so this cannot be undone.',
    );
    expect(undoFailureText(new ApiError('x', 409, { code: 'undo-expired' }), 'AT-1')).toBe(
      'Too late to undo AT-1.',
    );
    expect(undoFailureText(new NetworkError(), 'AT-1')).toContain('Could not reach the server');
  });
});

describe('asking the receiver to confirm (ED-109)', () => {
  const base = { expectedReturn: '', statusId: '', note: '' };

  it('a person is asked or not; a location never carries the field', () => {
    const person = { type: 'person' as const, id: 'p1', label: 'Asha' };
    const room = { type: 'location' as const, id: 'l1', label: 'Room 204' };
    expect(checkoutBody({ ...base, target: person, askToConfirm: true })).toEqual({
      person_id: 'p1',
      acceptance_required: true,
    });
    expect(checkoutBody({ ...base, target: room, askToConfirm: true })).toEqual({
      location_id: 'l1',
    });
    const transfer = { toLocationId: '', expectedReturn: '', reason: '', note: '' };
    expect(transferBody({ ...transfer, target: person, askToConfirm: true })).toEqual({
      person_id: 'p1',
      acceptance_required: true,
    });
    expect(transferBody({ ...transfer, target: room, askToConfirm: true })).toEqual({
      location_id: 'l1',
    });
  });

  it('the setting of the organisation decides the tick box; unknown is no', () => {
    expect(asksConfirmation(null, 'c1')).toBe(false);
    expect(asksConfirmation({ mode: 'off', category_ids: ['c1'] }, 'c1')).toBe(false);
    expect(asksConfirmation({ mode: 'always', category_ids: [] }, null)).toBe(true);
    expect(asksConfirmation({ mode: 'categories', category_ids: ['c1'] }, 'c1')).toBe(true);
    expect(asksConfirmation({ mode: 'categories', category_ids: ['c1'] }, 'c2')).toBe(false);
    expect(asksConfirmation({ mode: 'categories', category_ids: ['c1'] }, null)).toBe(false);
  });
});
