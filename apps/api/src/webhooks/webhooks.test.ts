import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { WEBHOOK_EVENT_TYPES, contextOf, eventTypeList } from './catalogue.js';
import {
  SECRET_PATTERN,
  newWebhookSecret,
  retryDelaySeconds,
  signPayload,
  signatureHeader,
  verifySignature,
} from './signing.js';

describe('webhook signatures (ED-74)', () => {
  const secret = 'whsec_' + 'A'.repeat(43);
  const body = '{"id":"e1","type":"ping"}';

  it('makes secrets of the documented shape, never the same twice', () => {
    const a = newWebhookSecret();
    expect(a).toMatch(SECRET_PATTERN);
    expect(newWebhookSecret()).not.toBe(a);
  });

  it('signs "<timestamp>.<body>" with HMAC-SHA256, hex, as v1=', () => {
    const expected = createHmac('sha256', secret).update(`1700000000.${body}`).digest('hex');
    expect(signPayload(secret, 1700000000, body)).toBe(expected);
    expect(signatureHeader([secret], 1700000000, body)).toBe(`v1=${expected}`);
  });

  it('during a rotation overlap sends both signatures, the new one first; either verifies', () => {
    const old = 'whsec_' + 'B'.repeat(43);
    const header = signatureHeader([secret, old], 1700000000, body);
    expect(header.split(',')).toHaveLength(2);
    expect(verifySignature(secret, header, '1700000000', body, 1700000010)).toBe(true);
    expect(verifySignature(old, header, '1700000000', body, 1700000010)).toBe(true);
    expect(verifySignature('whsec_' + 'C'.repeat(43), header, '1700000000', body, 1700000010)).toBe(
      false,
    );
  });

  it('refuses a changed body, a changed timestamp and an old timestamp', () => {
    const header = signatureHeader([secret], 1700000000, body);
    expect(verifySignature(secret, header, '1700000000', `${body} `, 1700000000)).toBe(false);
    expect(verifySignature(secret, header, '1700000001', body, 1700000000)).toBe(false);
    expect(verifySignature(secret, header, '1700000000', body, 1700000000 + 301)).toBe(false);
  });
});

describe('webhook retry backoff (ED-74)', () => {
  it('grows five-fold from the base to 7 hours: 8 attempts take about 24 hours', () => {
    const mid = () => 0.5;
    const waits = [1, 2, 3, 4, 5, 6, 7].map((n) => retryDelaySeconds(n, 60, mid));
    expect(waits).toEqual([60, 300, 1500, 7500, 25200, 25200, 25200]);
    const hours = waits.reduce((a, b) => a + b, 0) / 3600;
    expect(hours).toBeGreaterThan(22);
    expect(hours).toBeLessThan(26);
  });

  it('adds +-20 % jitter', () => {
    expect(retryDelaySeconds(2, 60, () => 0)).toBe(240);
    expect(retryDelaySeconds(2, 60, () => 1)).toBe(360);
    expect(retryDelaySeconds(1, 0, () => 1)).toBe(0);
  });
});

describe('webhook event catalogue (ED-74)', () => {
  it('lists the backlog events and ping', () => {
    expect(WEBHOOK_EVENT_TYPES).toEqual([
      'asset.created',
      'asset.updated',
      'asset.checked_out',
      'asset.checked_in',
      'asset.status_changed',
      'license.expiring',
      'stocktake.completed',
      'loan.overdue',
    ]);
    expect(eventTypeList().data.map((e) => e.type)).toContain('ping');
  });

  it('context: only the listed payload members, renamed; nothing else of the payload leaves', () => {
    expect(
      contextOf({
        type: 'asset.status_changed',
        payload: { version: 3, fromStatusId: 's1', toStatusId: 's2', tenantId: 't' },
      }),
    ).toEqual({ previous_status_id: 's1', status_id: 's2' });
    expect(
      contextOf({
        type: 'loan.overdue',
        payload: { assignmentId: 'a', daysOverdue: 3, alertDate: 'x' },
      }),
    ).toEqual({ days_overdue: 3 });
    expect(contextOf({ type: 'asset.created', payload: { version: 1, categoryId: 'c' } })).toEqual(
      {},
    );
    expect(contextOf({ type: 'tenant.updated', payload: { a: 'b' } })).toEqual({});
  });
});
