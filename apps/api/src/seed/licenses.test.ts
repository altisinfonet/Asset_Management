import { describe, expect, it } from 'vitest';
import { DEMO_LICENSES, demoLicenseKey } from './licenses.js';

describe('demo licences (M5-LIC demo data)', () => {
  it('generates clearly fake keys, a new one each time', () => {
    const a = demoLicenseKey();
    expect(a).toMatch(/^DEMO-[A-Z0-9]{5}-[A-Z0-9]{5}-[A-Z0-9]{5}-[A-Z0-9]{5}$/);
    expect(demoLicenseKey()).not.toBe(a);
  });

  it('has unique names and one licence for each state the screens show', () => {
    const names = DEMO_LICENSES.map((l) => l.name.toLowerCase());
    expect(new Set(names).size).toBe(names.length);
    const people = (l: (typeof DEMO_LICENSES)[number]) => l.holders.people?.length ?? 0;
    // expiring within 30 days, expired, perpetual, free
    expect(
      DEMO_LICENSES.filter(
        (l) => l.expiresInDays !== null && l.expiresInDays > 0 && l.expiresInDays <= 30,
      ),
    ).toHaveLength(1);
    expect(
      DEMO_LICENSES.filter((l) => l.expiresInDays !== null && l.expiresInDays < 0),
    ).toHaveLength(1);
    expect(DEMO_LICENSES.some((l) => l.expiresInDays === null)).toBe(true);
    expect(DEMO_LICENSES.some((l) => l.costUsdMinor === 0)).toBe(true);
    // full: every seat held by a person
    expect(DEMO_LICENSES.some((l) => !l.renewedSeats && people(l) === l.seats)).toBe(true);
    // over-assigned: renewed below the seats in use; the others stay within their seats
    const over = DEMO_LICENSES.filter((l) => l.renewedSeats !== undefined);
    expect(over).toHaveLength(1);
    expect(people(over[0]!)).toBeGreaterThan(over[0]!.renewedSeats!);
    for (const l of DEMO_LICENSES) {
      expect(people(l) + (l.holders.assets?.count ?? 0)).toBeLessThanOrEqual(l.seats);
      for (const f of l.freed ?? []) expect(f.assignedDaysAgo).toBeGreaterThan(f.freedDaysAgo);
    }
    // most have a key
    expect(DEMO_LICENSES.filter((l) => l.key).length * 2).toBeGreaterThan(DEMO_LICENSES.length);
  });
});
