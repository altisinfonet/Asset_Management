import { describe, expect, it } from 'vitest';
import { parseApiLimitSetting } from './api-limit-admin.js';
import { keyStatus } from './api-keys.service.js';
import { rateLimitHeaders, rateLimitProblem, rateLimitState } from './rate-limit.service.js';

describe('rate limit state (M5-API-02, ED-75)', () => {
  it('counts down within the window and refuses the request after the limit', () => {
    expect(rateLimitState(60, 1, 59_400)).toEqual({
      limit: 60,
      remaining: 59,
      resetSeconds: 60,
      exceeded: false,
    });
    expect(rateLimitState(60, 60, 1_000)).toMatchObject({ remaining: 0, exceeded: false });
    expect(rateLimitState(60, 61, 1_000)).toMatchObject({ remaining: 0, exceeded: true });
  });

  it('never announces a reset of 0 seconds (a window ending now resets in 1 s)', () => {
    expect(rateLimitState(10, 3, 0).resetSeconds).toBe(1);
    expect(rateLimitState(10, 3, -50).resetSeconds).toBe(1);
    expect(rateLimitState(10, 3, 1_001).resetSeconds).toBe(2);
  });

  it('writes the IETF draft fields, and the 429 problem adds Retry-After', () => {
    const state = rateLimitState(120, 121, 12_300);
    expect(rateLimitHeaders(state)).toEqual({
      'RateLimit-Limit': '120',
      'RateLimit-Remaining': '0',
      'RateLimit-Reset': '13',
    });
    const p = rateLimitProblem(state);
    expect(p.getStatus()).toBe(429);
    expect(p.code).toBe('too-many-requests');
    expect(p.extraHeaders['Retry-After']).toBe('13');
    expect(p.extraHeaders['RateLimit-Limit']).toBe('120');
  });
});

describe('tenant:api-limit --per-minute', () => {
  it('accepts a number, unlimited and default; refuses the rest', () => {
    expect(parseApiLimitSetting('600')).toEqual({ kind: 'limit', perMinute: 600 });
    expect(parseApiLimitSetting(' Unlimited ')).toEqual({ kind: 'unlimited' });
    expect(parseApiLimitSetting('default')).toEqual({ kind: 'default' });
    for (const bad of [undefined, '', '0', '-5', '1.5', '2000000', 'lots']) {
      expect(parseApiLimitSetting(bad)).toBeNull();
    }
  });
});

describe('API key status (M5-API-01, ED-75)', () => {
  const now = Date.parse('2026-12-08T12:00:00Z');
  const key = (o: { revoked_at?: string; expires_at?: string }) => ({
    revoked_at: o.revoked_at ? new Date(o.revoked_at) : null,
    expires_at: o.expires_at ? new Date(o.expires_at) : null,
  });

  it('revoked beats expired beats the owner', () => {
    expect(keyStatus(key({ revoked_at: '2026-12-01T00:00:00Z' }), true, now)).toBe('revoked');
    expect(
      keyStatus(
        key({ revoked_at: '2026-12-01T00:00:00Z', expires_at: '2026-11-01T00:00:00Z' }),
        false,
        now,
      ),
    ).toBe('revoked');
    expect(keyStatus(key({ expires_at: '2026-12-08T12:00:00Z' }), true, now)).toBe('expired');
    expect(keyStatus(key({ expires_at: '2026-12-08T12:00:01Z' }), true, now)).toBe('active');
  });

  it('a key whose owner is deactivated or archived is disabled', () => {
    expect(keyStatus(key({}), false, now)).toBe('disabled');
    expect(keyStatus(key({}), true, now)).toBe('active');
  });
});
