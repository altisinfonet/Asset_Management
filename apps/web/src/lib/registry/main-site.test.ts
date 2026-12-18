import { describe, expect, it } from 'vitest';
import { mainSiteOf } from './locations';
import type { Location } from './types';

const loc = (id: string, extra: Partial<Location> = {}) =>
  ({ id, name: id, parent_id: null, archived_at: null, ...extra }) as Location;

describe('mainSiteOf (0.8.6, B.127)', () => {
  it('the live location marked as the main site, else undefined', () => {
    expect(mainSiteOf([loc('a'), loc('b', { is_main_site: true })])?.id).toBe('b');
    expect(mainSiteOf([loc('a'), loc('b', { is_main_site: false })])).toBeUndefined();
    expect(mainSiteOf(undefined)).toBeUndefined();
    // never an archived one (the API clears the mark on archive; a stale list must not resurrect it)
    expect(
      mainSiteOf([loc('c', { is_main_site: true, archived_at: '2026-12-17T00:00:00Z' })]),
    ).toBeUndefined();
  });
});
