import { describe, expect, it } from 'vitest';
import { en as invoiceEn, INVOICE_CATALOGUES } from '../billing/invoice-texts.js';
import {
  CATALOGUES as NOTIFICATION_CATALOGUES,
  en as notificationEn,
} from '../notifications/templates.js';
import { CATALOGUES, en, resolveLocale } from './i18n.js';
import { legalUrl, renderTemplate } from './templates.js';
import { mailDate, mailDay, mailMoney, mailTime } from './time.js';

/** Bengali digits (U+09E6-U+09EF): never in a formatted value (ED-106, Latin digits for Bengali). */
const BENGALI_DIGIT = /[০-৯]/;

describe('Bengali in the mails (ED-106)', () => {
  it('has a Bengali catalogue for the mails, the notifications and the invoices, with every English key', () => {
    expect(Object.keys(CATALOGUES.bn ?? {}).sort()).toEqual(Object.keys(en).sort());
    expect(Object.keys(NOTIFICATION_CATALOGUES.bn ?? {}).sort()).toEqual(
      Object.keys(notificationEn).sort(),
    );
    expect(Object.keys(INVOICE_CATALOGUES.bn ?? {}).sort()).toEqual(Object.keys(invoiceEn).sort());
    expect(resolveLocale('bn-IN')).toBe('bn');
    expect(resolveLocale('bn-BD')).toBe('bn');
  });

  it('writes amounts, days and times of a Bengali regional format with Latin digits', () => {
    expect(mailMoney(123450, 'INR', 'bn-IN')).toBe('INR 1,234.50');
    expect(mailMoney(-412882, 'INR', 'bn-BD')).toMatch(/^-INR [0-9,]+\.82$/);
    for (const locale of ['bn-IN', 'bn-BD']) {
      const day = mailDate('2026-12-15', locale);
      expect(day).toContain('2026');
      expect(day).not.toMatch(BENGALI_DIGIT);
      const time = mailTime(new Date('2026-12-11T18:00:00Z'), 'Asia/Kolkata', locale);
      expect(time).toContain('23:30');
      expect(time).not.toMatch(BENGALI_DIGIT);
      expect(mailDay(new Date('2026-12-11T18:00:00Z'), 'Asia/Kolkata', locale)).toContain('2026');
    }
  });

  it('leaves the other regional formats as they were', () => {
    expect(mailMoney(123450, 'INR', 'en-IN')).toBe('INR 1,234.50');
    expect(mailMoney(123450, 'EUR', 'de-DE')).toBe('EUR 1.234,50');
    expect(mailDate('2026-12-15', 'de-DE')).toBe('15.12.2026');
  });

  it('renders a mail in Bengali, its values in Latin digits, and links the Bengali legal pages', () => {
    const mail = renderTemplate('auth.password-reset', 'bn-IN', {
      resetUrl: 'https://a.example/r',
      expiresInMinutes: 30,
    });
    expect(mail.locale).toBe('bn');
    expect(mail.subject).toBe('আপনার Axemtra পাসওয়ার্ড রিসেট করুন');
    expect(mail.text).toContain('30 মিনিট');
    expect(mail.text).not.toMatch(BENGALI_DIGIT);
    expect(legalUrl('terms', 'bn-IN', 'https://site.example/')).toBe(
      'https://site.example/bn/terms/',
    );
  });
});
