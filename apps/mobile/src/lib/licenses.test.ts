import { ApiError } from '@assettracker/api-client';
import { explainAction, sendAction } from './actions';
import { NetworkError } from './auth-client';
import {
  assignDraft,
  expiryBadge,
  expiryState,
  explainLicenseFailure,
  freeDraft,
  type License,
  type LicenseSeat,
  pickable,
  queueId,
  seatsText,
  undoSeatFailureText,
} from './licenses';
import { json, routedApi } from '@/test/routed';

const lic = (over: Partial<License> = {}): License => ({
  id: 'L1',
  name: 'Office LTSC 2021',
  seats: 60,
  seats_used: 40,
  seats_available: 20,
  over_assigned: false,
  has_key: true,
  expired: false,
  expiration_date: null,
  ...over,
});

const seat: LicenseSeat = {
  id: 'S1',
  license_id: 'L1',
  person_id: null,
  asset_id: 'a1',
  holder_name: 'AT-00125 Laptop',
  license_name: 'Office LTSC 2021',
  active: true,
  assigned_at: '2026-11-02T09:00:00.000Z',
  unassigned_at: null,
};

describe('licence rules on the phone (as the web)', () => {
  it('expiry: perpetual, fine, expiring within 30 days, expired', () => {
    const today = '2026-12-07';
    expect(expiryState(lic(), today)).toBe('none');
    expect(expiryState(lic({ expiration_date: '2027-03-01' }), today)).toBe('ok');
    expect(expiryState(lic({ expiration_date: '2027-01-06' }), today)).toBe('soon');
    expect(expiryState(lic({ expiration_date: '2026-12-06' }), today)).toBe('expired');
    expect(expiryState(lic({ expiration_date: '2027-12-01', expired: true }), today)).toBe(
      'expired',
    );
    expect(expiryBadge('expired')).toEqual({ label: 'Expired', tone: 'danger' });
    expect(expiryBadge('soon')).toEqual({ label: 'Expiring soon', tone: 'warning' });
    expect(expiryBadge('ok')).toBeNull();
  });

  it('seats used, with the singular', () => {
    expect(seatsText(lic())).toBe('40 of 60 seats used');
    expect(seatsText(lic({ seats: 1, seats_used: 1 }))).toBe('1 of 1 seat used');
  });

  it('a full, over-assigned, archived or already held licence cannot be picked, with the reason', () => {
    expect(pickable(lic())).toEqual({ ok: true });
    expect(pickable(lic({ seats_available: 0, seats_used: 60 }))).toEqual({
      ok: false,
      reason: 'Full: every seat is in use',
    });
    expect(pickable(lic({ over_assigned: true, seats_available: 0 }))).toMatchObject({
      reason: expect.stringMatching(/^Over-assigned/),
    });
    expect(pickable(lic({ archived_at: '2026-12-01T00:00:00Z' }))).toMatchObject({
      reason: 'Archived',
    });
    expect(pickable(lic(), new Set(['L1']))).toMatchObject({ reason: 'Already holds a seat' });
  });

  it('the queued actions: an asset by its id, a person as person:<id>', () => {
    const asset = { type: 'asset' as const, id: 'a1', label: 'AT-00125', labelCode: 'LC125' };
    const person = { type: 'person' as const, id: 'p1', label: 'Joy Okafor' };
    expect(assignDraft(lic(), asset, 'k1')).toMatchObject({
      kind: 'license-assign',
      assetId: 'a1',
      ref: 'L1',
      body: { asset_id: 'a1' },
      key: 'k1',
      labelCode: 'LC125',
      summary: 'Give a seat of Office LTSC 2021 to AT-00125',
    });
    expect(assignDraft(lic(), person, 'k2')).toMatchObject({
      assetId: 'person:p1',
      body: { person_id: 'p1' },
      labelCode: null,
    });
    expect(freeDraft(seat, asset, 'k3')).toMatchObject({
      kind: 'license-free',
      ref: 'L1',
      ref2: 'S1',
      summary: 'Free the seat of Office LTSC 2021 held by AT-00125',
    });
    expect(queueId(person)).toBe('person:p1');
  });

  it('sendAction posts the seat and the unassign with their key (the seat id in its own path slot)', async () => {
    const f = routedApi((c) => {
      if (c.method === 'POST' && c.path === '/v1/licenses/L1/seats')
        return json(201, seat, { 'idempotent-replayed': 'false' });
      if (c.method === 'POST' && c.path === '/v1/licenses/L1/seats/S1/unassign')
        return json(200, { ...seat, active: false });
      return null;
    });
    const asset = { type: 'asset' as const, id: 'a1', label: 'AT-00125' };
    const done = await sendAction(f.api, { ...assignDraft(lic(), asset, 'key-assign-1') });
    expect(done).toMatchObject({ other: true, data: { id: 'S1' } });
    await sendAction(f.api, { ...freeDraft(seat, asset, 'key-free-1') });
    const [a, u] = f.posts();
    expect(a!.headers.get('idempotency-key')).toBe('key-assign-1');
    expect(a!.body).toEqual({ asset_id: 'a1' });
    expect(u!.path).toBe('/v1/licenses/L1/seats/S1/unassign');
    expect(u!.headers.get('idempotency-key')).toBe('key-free-1');
  });

  it('refusals in plain words; no free seat shows the API detail as it is', () => {
    const noSeat = new ApiError('x', 409, {
      code: 'no-free-seat',
      detail: 'Every seat of AutoCAD LT is in use (3 of 3).',
    });
    expect(explainLicenseFailure(noSeat)).toEqual({
      title: 'No free seat',
      body: 'Every seat of AutoCAD LT is in use (3 of 3).',
      conflict: true,
    });
    expect(explainLicenseFailure(new ApiError('x', 409, { code: 'conflict' })).title).toBe(
      'Not possible now',
    );
    expect(explainLicenseFailure(new ApiError('x', 403, { code: 'forbidden' })).title).toBe(
      'Not allowed',
    );
    expect(explainLicenseFailure(new ApiError('x', 404, {})).title).toBe('Not found');
    expect(explainLicenseFailure(new ApiError('x', 412, {})).title).toBe('Changed meanwhile');
    expect(explainLicenseFailure(new NetworkError()).title).toBe('Could not reach the server');
    // the queue explains with the same words
    expect(explainAction('license-assign', noSeat).body).toMatch(/AutoCAD LT/);
    expect(undoSeatFailureText(noSeat)).toMatch(/^Could not be undone: Every seat/);
    expect(undoSeatFailureText(new NetworkError())).toMatch(/Could not reach the server/);
  });
});
