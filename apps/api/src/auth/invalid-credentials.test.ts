import { describe, expect, it } from 'vitest';
import { InvalidCredentialLimiter } from './invalid-credentials.js';

/** Independent security review 2026-12-16 (L1): invalid credentials per address and minute. */
describe('InvalidCredentialLimiter', () => {
  const at = (ms: number) => () => ms;

  it('logs the first of a kind per address and minute, throttles over the limit', () => {
    let now = 120_000;
    const l = new InvalidCredentialLimiter(3, () => now);
    const v = Array.from({ length: 5 }, () => l.observe('10.0.0.1', 'api_key_invalid'));
    expect(v.map((x) => x.log)).toEqual([true, false, false, false, false]);
    expect(v.map((x) => x.throttled)).toEqual([false, false, false, true, true]);
    expect(v[3]!.retryAfter).toBe(60);
    // another kind is logged once too; another address is counted apart
    expect(l.observe('10.0.0.1', 'session_invalid').log).toBe(true);
    expect(l.observe('10.0.0.2', 'api_key_invalid')).toMatchObject({ log: true, throttled: false });
    // next minute: the counts start over and the rest of the last minute comes back as one summary per kind
    now += 60_000;
    const next = l.observe('10.0.0.1', 'api_key_invalid');
    expect(next).toMatchObject({ log: true, throttled: false });
    expect(next.summaries).toEqual([
      { ip: '10.0.0.1', kind: 'api_key_invalid', count: 4, minute: new Date(120_000) },
    ]);
  });

  it('the retry-after is the rest of the minute', () => {
    const l = new InvalidCredentialLimiter(0, at(60_000 + 45_500));
    expect(l.observe(null, 'api_key_invalid')).toMatchObject({ throttled: true, retryAfter: 15 });
  });
});
