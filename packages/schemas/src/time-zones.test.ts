import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TIME_ZONE,
  TIME_ZONES,
  dayInZone,
  effectiveTimeZone,
  formatUtcOffset,
  hourInZone,
  initialTimeZone,
  isTimeZone,
  normaliseTimeZone,
  startOfDayInZone,
  timeZoneLabel,
} from './time-zones.js';

describe('time zones (ED-84)', () => {
  it('lists sorted, unique IANA names including UTC and Asia/Kolkata (not the old Asia/Calcutta)', () => {
    expect([...TIME_ZONES].sort()).toEqual(TIME_ZONES);
    expect(new Set(TIME_ZONES).size).toBe(TIME_ZONES.length);
    expect(TIME_ZONES).toContain('UTC');
    expect(TIME_ZONES).toContain(DEFAULT_TIME_ZONE);
    expect(TIME_ZONES).not.toContain('Asia/Calcutta');
    for (const z of TIME_ZONES)
      expect(() => new Intl.DateTimeFormat('en', { timeZone: z })).not.toThrow();
    // ~400 formatters, the first ones loading the time zone data: over 5 s on a busy CI runner
  }, 30_000);

  it('normalises letter case and old names, and refuses what is not a zone', () => {
    expect(normaliseTimeZone('asia/kolkata')).toBe('Asia/Kolkata');
    expect(normaliseTimeZone('Asia/Calcutta')).toBe('Asia/Kolkata');
    expect(normaliseTimeZone('Etc/UTC')).toBe('UTC');
    expect(normaliseTimeZone('Mars/Olympus_Mons')).toBeNull();
    expect(normaliseTimeZone('')).toBeNull();
    expect(normaliseTimeZone(null)).toBeNull();
    expect(isTimeZone('Asia/Kolkata')).toBe(true);
    expect(isTimeZone('asia/kolkata')).toBe(false);
    expect(isTimeZone('Asia/Calcutta')).toBe(false);
  });

  it('a new organisation takes the browser zone when valid, else India', () => {
    expect(initialTimeZone('America/New_York')).toBe('America/New_York');
    expect(initialTimeZone('Asia/Calcutta')).toBe('Asia/Kolkata');
    expect(initialTimeZone('Nowhere/Else')).toBe('Asia/Kolkata');
    expect(initialTimeZone(undefined)).toBe('Asia/Kolkata');
  });

  it('the effective zone is the personal one, else the organisation one', () => {
    expect(effectiveTimeZone(null, 'Asia/Kolkata')).toBe('Asia/Kolkata');
    expect(effectiveTimeZone('Europe/London', 'Asia/Kolkata')).toBe('Europe/London');
    expect(effectiveTimeZone('bogus', 'Asia/Kolkata')).toBe('Asia/Kolkata');
  });

  it('reads days and hours of an instant in a zone (the IST day boundary)', () => {
    const at = new Date('2026-12-11T18:00:00Z'); // 23:30 IST on the 11th
    expect(dayInZone('Asia/Kolkata', at)).toBe('2026-12-11');
    expect(hourInZone('Asia/Kolkata', at)).toBe(23);
    const later = new Date('2026-12-11T20:00:00Z'); // 01:30 IST on the 12th
    expect(dayInZone('Asia/Kolkata', later)).toBe('2026-12-12');
    expect(dayInZone('UTC', later)).toBe('2026-12-11');
    expect(dayInZone('America/New_York', later)).toBe('2026-12-11');
    expect(hourInZone('UTC', new Date('2026-12-11T00:30:00Z'))).toBe(0);
  });

  it('formats UTC offsets, also across a DST change', () => {
    expect(formatUtcOffset('Asia/Kolkata')).toBe('+05:30');
    expect(formatUtcOffset('UTC')).toBe('+00:00');
    expect(formatUtcOffset('America/New_York', new Date('2026-01-15T12:00:00Z'))).toBe('-05:00');
    expect(formatUtcOffset('America/New_York', new Date('2026-07-15T12:00:00Z'))).toBe('-04:00');
    expect(timeZoneLabel('Asia/Kolkata')).toBe('(UTC+05:30) Asia/Kolkata');
  });

  it('finds the instant a local day starts', () => {
    expect(startOfDayInZone('Asia/Kolkata', '2026-12-11').toISOString()).toBe(
      '2026-12-10T18:30:00.000Z',
    );
    expect(startOfDayInZone('UTC', '2026-12-11').toISOString()).toBe('2026-12-11T00:00:00.000Z');
    expect(startOfDayInZone('America/New_York', '2026-07-04').toISOString()).toBe(
      '2026-07-04T04:00:00.000Z',
    );
    // 2026-03-08: New York moves from -05:00 to -04:00 at 02:00; midnight is still -05:00.
    expect(startOfDayInZone('America/New_York', '2026-03-08').toISOString()).toBe(
      '2026-03-08T05:00:00.000Z',
    );
  });
});
