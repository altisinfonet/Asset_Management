import { SUPPORT_REFERENCE_PATTERN } from '@assettracker/schemas';
import { describe, expect, it } from 'vitest';
import { uuidv7 } from '../ids/uuidv7.js';
import { supportReference } from './reference.js';

describe('the reference of a Contact support message (ED-83)', () => {
  it("is SR- and eight Crockford base-32 characters of the id's last 40 bits", () => {
    expect(supportReference('0193c1a0-0000-7000-8000-000000000000')).toBe('SR-00000000');
    expect(supportReference('0193c1a0-0000-7000-8000-00000000001f')).toBe('SR-0000000Z');
    expect(supportReference('0193c1a0-0000-7000-8000-00ffffffffff')).toBe('SR-ZZZZZZZZ');
    // the time part of a UUIDv7 never shows: two ids made at the same millisecond differ
    expect(supportReference('ffffffff-ffff-7fff-8fff-000000000020')).toBe('SR-00000010');
  });

  it('matches the shared pattern for fresh ids and rarely repeats', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 2000; i++) {
      const ref = supportReference(uuidv7());
      expect(ref).toMatch(SUPPORT_REFERENCE_PATTERN);
      seen.add(ref);
    }
    expect(seen.size).toBe(2000);
  });
});
