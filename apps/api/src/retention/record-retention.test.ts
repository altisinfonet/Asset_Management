import { describe, expect, it } from 'vitest';
import { monthsBefore, recordCutoffs, type RecordRetention } from './record-retention.js';

const defaults: RecordRetention = {
  sessionDays: 90,
  securityEventMonths: 12,
  operatorAuditMonths: 24,
  notificationMonths: 12,
  supportRequestMonths: 24,
  signupDays: 30,
  batchSize: 5000,
};

describe('monthsBefore', () => {
  it('keeps the day of the month', () => {
    expect(monthsBefore(new Date('2026-12-17T10:00:00Z'), 12).toISOString()).toBe(
      '2025-12-17T10:00:00.000Z',
    );
  });
  it('ends on the last day of a shorter month', () => {
    expect(monthsBefore(new Date('2026-03-31T00:00:00Z'), 1).toISOString()).toBe(
      '2026-02-28T00:00:00.000Z',
    );
    expect(monthsBefore(new Date('2028-03-31T00:00:00Z'), 1).toISOString()).toBe(
      '2028-02-29T00:00:00.000Z',
    );
  });
  it('crosses years', () => {
    expect(monthsBefore(new Date('2026-01-15T00:00:00Z'), 24).toISOString()).toBe(
      '2024-01-15T00:00:00.000Z',
    );
  });
});

describe('recordCutoffs', () => {
  it('applies the proposed defaults', () => {
    const c = recordCutoffs(new Date('2026-12-17T00:00:00Z'), defaults);
    expect(c.session!.toISOString()).toBe('2026-09-18T00:00:00.000Z');
    expect(c.security_event!.toISOString()).toBe('2025-12-17T00:00:00.000Z');
    expect(c.operator_audit!.toISOString()).toBe('2024-12-17T00:00:00.000Z');
    expect(c.notification!.toISOString()).toBe('2025-12-17T00:00:00.000Z');
    expect(c.support_request!.toISOString()).toBe('2024-12-17T00:00:00.000Z');
    expect(c.signup_request!.toISOString()).toBe('2026-11-17T00:00:00.000Z');
    expect(c.receipt_token!.toISOString()).toBe('2026-11-17T00:00:00.000Z');
  });
});
