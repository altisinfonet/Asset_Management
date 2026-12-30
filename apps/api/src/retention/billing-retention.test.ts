import { describe, expect, it } from 'vitest';
import { BILLING_RETENTION_YEARS, billingRetentionCutoff } from './billing-retention.js';

describe('billing retention (AUDIT B.163, ED-112)', () => {
  it('keeps 8 whole Indian financial years after the one of the record', () => {
    expect(BILLING_RETENTION_YEARS).toBe(8);
    // any day of the financial year 2035-36: the records of 2026-27 and earlier go
    expect(billingRetentionCutoff(new Date('2035-04-01T00:00:00+05:30')).toISOString()).toBe(
      '2027-03-31T18:30:00.000Z',
    );
    expect(billingRetentionCutoff(new Date('2036-03-31T23:59:00+05:30')).toISOString()).toBe(
      '2027-03-31T18:30:00.000Z',
    );
    // the last minute of 2034-35 (Indian time): still 2026-27 kept
    expect(billingRetentionCutoff(new Date('2035-03-31T23:59:00+05:30')).toISOString()).toBe(
      '2026-03-31T18:30:00.000Z',
    );
  });

  it('is never less than 8 years after the record itself', () => {
    for (const day of ['2026-04-01T00:00:00+05:30', '2027-03-31T23:59:00+05:30']) {
      const record = new Date(day);
      // the first day its group can go: the cutoff passes it
      let now = new Date(record.getTime());
      while (billingRetentionCutoff(now).getTime() <= record.getTime()) {
        now = new Date(now.getTime() + 86_400_000);
      }
      const years = (now.getTime() - record.getTime()) / (365.25 * 86_400_000);
      expect(years).toBeGreaterThanOrEqual(8);
      expect(years).toBeLessThan(9.01);
    }
  });
});
