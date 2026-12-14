import { afterEach, describe, expect, it } from 'vitest';
import { createTranslator } from '@/i18n';
import { dateAfter, today } from '@/lib/custody/helpers';
import { todayUtc as licenceToday } from '@/lib/licenses/helpers';
import {
  browserTimeZone,
  organisationToday,
  sessionZones,
  setOrganisationTimeZone,
  timeZoneOptions,
} from './time-zone';

const INSTANT = '2026-12-11T20:00:00Z'; // 01:30 on the 12th in India, 15:00 on the 11th in New York

describe('time zones on the client (ED-84)', () => {
  afterEach(() => setOrganisationTimeZone(null));

  it('formats a time in the effective zone, not the browser zone', () => {
    const india = createTranslator({ locale: 'en-GB', timeZone: 'Asia/Kolkata' });
    const newYork = createTranslator({ locale: 'en-GB', timeZone: 'America/New_York' });
    expect(india.formatDateTime(INSTANT, { hourCycle: 'h23' })).toBe('12 Dec 2026, 01:30');
    expect(newYork.formatDateTime(INSTANT, { hourCycle: 'h23' })).toBe('11 Dec 2026, 15:00');
    expect(india.formatDate(INSTANT)).toBe('12 Dec 2026');
    expect(newYork.formatDate(INSTANT)).toBe('11 Dec 2026');
  });

  it('never shifts a date without a time', () => {
    for (const timeZone of ['Asia/Kolkata', 'America/New_York', 'Pacific/Kiritimati']) {
      const i18n = createTranslator({ locale: 'en-GB', timeZone });
      expect(i18n.formatDate('2026-12-11')).toBe('11 Dec 2026');
    }
  });

  it("today is the organisation's day once it is known", () => {
    const at = new Date(INSTANT);
    expect(organisationToday(at, 'utc')).toBe('2026-12-11');
    setOrganisationTimeZone('Asia/Kolkata');
    expect(organisationToday(at)).toBe('2026-12-12');
    expect(today(at)).toBe('2026-12-12');
    expect(dateAfter({ days: 7 }, at)).toBe('2026-12-19');
    expect(dateAfter({ months: 1 }, at)).toBe('2027-01-12');
    expect(licenceToday(at)).toBe('2026-12-12');
    setOrganisationTimeZone('America/New_York');
    expect(today(at)).toBe('2026-12-11');
  });

  it("the session's zones: the person's own, else the organisation's", () => {
    const tenant = { time_zone: 'Asia/Kolkata' } as never;
    expect(
      sessionZones({
        tenant,
        user: { timezone: null } as never,
        effective_time_zone: 'Asia/Kolkata',
      }),
    ).toEqual({
      organisation: 'Asia/Kolkata',
      personal: null,
      effective: 'Asia/Kolkata',
    });
    expect(
      sessionZones({
        tenant,
        user: { timezone: 'Europe/London' } as never,
        effective_time_zone: 'Europe/London',
      }).effective,
    ).toBe('Europe/London');
  });

  it('offers every zone with its offset, and the browser zone under its current name', () => {
    const options = timeZoneOptions(new Date('2026-01-15T12:00:00Z'));
    expect(options.find((o) => o.value === 'Asia/Kolkata')?.label).toBe('(UTC+05:30) Asia/Kolkata');
    expect(options.find((o) => o.value === 'America/New_York')?.label).toBe(
      '(UTC-05:00) America/New_York',
    );
    expect(browserTimeZone()).not.toBe('Asia/Calcutta');
  });
});
