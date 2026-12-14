import { dateAfter, today } from './custody';
import { lateDays, todayUtc } from './loans';
import { dayToInstant } from './repairs';
import {
  dayText,
  formatDateTime,
  instantDay,
  instantTime,
  organisationToday,
  setTimeZones,
} from './time-zone';

/** ED-84: the phone reads days in the organisation's zone and shows times in the person's effective zone. */
describe('time zones on the phone', () => {
  afterEach(() => setTimeZones(null));

  const india = { tenant: { time_zone: 'Asia/Kolkata' }, effective_time_zone: 'Asia/Kolkata' };
  const newYork = {
    tenant: { time_zone: 'Asia/Kolkata' },
    effective_time_zone: 'America/New_York',
  };

  it('shows one instant differently for Asia/Kolkata and America/New_York', () => {
    const at = '2026-12-11T18:00:00.000Z';
    setTimeZones(india);
    expect(formatDateTime(at)).toBe('11 Dec 2026, 23:30');
    expect(instantTime(new Date(at))).toBe('23:30');
    setTimeZones(newYork);
    expect(formatDateTime(at)).toBe('11 Dec 2026, 13:00');
    // 20:00Z is already the 12th in India, still the 11th in New York
    expect(instantDay('2026-12-11T20:00:00.000Z')).toBe('2026-12-11');
    setTimeZones(india);
    expect(instantDay('2026-12-11T20:00:00.000Z')).toBe('2026-12-12');
  });

  it('a date without a time is a calendar day, never shifted', () => {
    setTimeZones(newYork);
    expect(dayText('2026-12-11')).toBe('11 Dec 2026');
    setTimeZones(india);
    expect(dayText('2026-12-11')).toBe('11 Dec 2026');
  });

  it("today is the organisation's day, whatever the person's own zone", () => {
    setTimeZones(newYork); // organisation Asia/Kolkata
    const late = new Date('2026-12-11T20:00:00.000Z'); // 01:30 on the 12th in India
    expect(organisationToday(late)).toBe('2026-12-12');
    expect(today(late)).toBe('2026-12-12');
    expect(todayUtc(late)).toBe('2026-12-12');
    expect(dateAfter({ days: 1 }, late)).toBe('2026-12-13');
    // a loan due on the 11th is a day late at 01:30 IST on the 12th, not yet at 23:30 IST on the 11th
    expect(lateDays('2026-12-11', late)).toBe(1);
    expect(lateDays('2026-12-11', new Date('2026-12-11T18:00:00.000Z'))).toBe(0);
  });

  it('a day-only form value is sent as noon of that day in the organisation', () => {
    setTimeZones(india);
    expect(dayToInstant('2026-12-11')).toBe('2026-12-11T06:30:00.000Z');
  });

  it('before the session loaded: the earlier behaviour (UTC for due dates, noon UTC)', () => {
    const at = new Date('2026-12-11T20:00:00.000Z');
    expect(todayUtc(at)).toBe('2026-12-11');
    expect(organisationToday(at, 'utc')).toBe('2026-12-11');
    expect(dayToInstant('2026-12-11')).toBe('2026-12-11T12:00:00.000Z');
  });
});
