import { describe, expect, it } from 'vitest';
import { daysUntil, expiryState, formatLeadDays, holderBody, parseLeadDays } from './helpers';

describe('licence helpers', () => {
  it('counts the days to an expiry date in UTC', () => {
    expect(daysUntil('2026-12-14', '2026-12-04')).toBe(10);
    expect(daysUntil('2026-12-01', '2026-12-04')).toBe(-3);
  });

  it('tells perpetual, expired, expiring soon and fine licences apart', () => {
    const today = '2026-12-04';
    expect(expiryState({ expiration_date: null, expired: false }, today)).toBe('none');
    expect(expiryState({ expiration_date: '2026-12-01', expired: true }, today)).toBe('expired');
    expect(expiryState({ expiration_date: '2026-12-20', expired: false }, today)).toBe('soon');
    expect(expiryState({ expiration_date: '2027-06-01', expired: false }, today)).toBe('ok');
  });

  it('reads lead times typed by hand', () => {
    expect(parseLeadDays('7, 60 30')).toEqual([60, 30, 7]);
    expect(parseLeadDays('')).toEqual([]);
    expect(parseLeadDays('30, 30')).toBeNull();
    expect(parseLeadDays('400')).toBeNull();
    expect(parseLeadDays('-1')).toBeNull();
    expect(parseLeadDays('1,2,3,4,5,6')).toBeNull();
    expect(parseLeadDays('ten')).toBeNull();
    expect(formatLeadDays([60, 30, 7])).toBe('60, 30, 7');
  });

  it('builds the holder of a seat request', () => {
    expect(holderBody({ type: 'person', id: 'p' })).toEqual({ person_id: 'p' });
    expect(holderBody({ type: 'asset', id: 'a' })).toEqual({ asset_id: 'a' });
  });
});
