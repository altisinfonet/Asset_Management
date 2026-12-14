import { dayInZone } from '@assettracker/schemas';

/**
 * ED-84: an instant in a mail, in the RECIPIENT's time zone (their own, else their organisation's), with the zone
 * named: `11 Dec 2026, 23:30 (Asia/Kolkata)`. The locale is the mail's (`en-GB` style by default).
 */
export function mailTime(at: Date, zone: string, locale?: string | null): string {
  const format = (tag: string) =>
    new Intl.DateTimeFormat(tag, {
      dateStyle: 'medium',
      timeStyle: 'short',
      hourCycle: 'h23',
      timeZone: zone,
    }).format(at);
  let text: string;
  try {
    text = format(locale || 'en-GB');
  } catch {
    text = format('en-GB');
  }
  return `${text} (${zone})`;
}

/** ED-84: the recipient's calendar day of an instant (`YYYY-MM-DD`), for "on {date}" texts. */
export const mailDay = (at: Date, zone: string): string => dayInZone(zone, at);
