import { describe, expect, it } from 'vitest';
import { looksLikePhone } from './phone';

describe('looksLikePhone (AT-022)', () => {
  it('accepts the usual ways of writing a number, and an empty field', () => {
    for (const ok of [
      '',
      '  ',
      '+91 98765 43210',
      '(033) 2345-6789',
      '020 7946 0958',
      '555.123.4567',
      '+1-202-555-0143 ext. 12',
      '0123 456 789 x 7',
      '4711#22',
      '112',
    ]) {
      expect(looksLikePhone(ok), ok).toBe(true);
    }
  });

  it('refuses words and numbers too short to call', () => {
    for (const bad of ['abc', 'n/a', 'call reception', '12', '+', '555-CALL', '12 ext']) {
      expect(looksLikePhone(bad), bad).toBe(false);
    }
  });
});
