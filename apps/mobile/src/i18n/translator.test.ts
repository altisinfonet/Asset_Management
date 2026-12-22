import { act, renderHook } from '@testing-library/react-native';
import { applyMe, i18n, resetI18nForTests, t, useI18n } from './index';
import { setDeviceLocalesForTests } from './locale';
import { en } from './messages/en';
import { fallbackPluralRule, pluralRule } from './plural';
import { createTranslator } from './translator';

function leafKeys(node: unknown, prefix = ''): string[] {
  if (typeof node === 'string') return [prefix];
  return Object.entries(node as Record<string, unknown>).flatMap(([k, v]) =>
    leafKeys(v, prefix ? `${prefix}.${k}` : k),
  );
}

describe('translator', () => {
  const tr = createTranslator({ locale: 'en' });

  it('looks up dotted keys and interpolates placeholders', () => {
    expect(tr.t('common.back')).toBe('Back');
    expect(tr.t('common.dateTime', { date: '18 Dec 2026', time: '23:30' })).toBe(
      '18 Dec 2026, 23:30',
    );
  });

  it('pluralises by count', () => {
    expect(tr.t('queue.waiting', { count: 1 })).toBe('1 action waiting to send');
    expect(tr.t('queue.waiting', { count: 0 })).toBe('0 actions waiting to send');
    expect(tr.t('queue.waiting', { count: 3 })).toBe('3 actions waiting to send');
  });

  it('returns the key for a missing message, and maybe() returns undefined', () => {
    expect(tr.t('common.nope' as never)).toBe('common.nope');
    expect(tr.maybe('common.nope')).toBeUndefined();
    expect(tr.maybe('common.back')).toBe('Back');
  });

  it('keeps unknown placeholders visible', () => {
    expect(tr.t('common.dateTime')).toBe('{date}, {time}');
  });

  it('falls back to English for a text the translation lacks', () => {
    const partial = { common: { back: 'Zurück' } };
    const de = createTranslator({ language: 'de', locale: 'de-DE' }, partial);
    expect(de.t('common.back')).toBe('Zurück');
    expect(de.t('common.cancel')).toBe('Cancel');
    expect(de.t('queue.waiting', { count: 2 })).toBe('2 actions waiting to send');
  });

  it('uses the plural forms of the language (Arabic: zero, one, two, few, many, other)', () => {
    const ar = createTranslator(
      { language: 'ar', locale: 'ar', dir: 'rtl' },
      {
        queue: {
          waiting_zero: 'zero',
          waiting_one: 'one',
          waiting_two: 'two',
          waiting_few: 'few {count}',
          waiting_many: 'many {count}',
          waiting_other: 'other {count}',
        },
      },
    );
    expect([0, 1, 2, 5, 11, 100].map((count) => ar.t('queue.waiting', { count }))).toEqual([
      'zero',
      'one',
      'two',
      'few 5',
      'many 11',
      'other 100',
    ]);
    expect(ar.dir).toBe('rtl');
  });

  it('has no empty messages and every plural base has its _other form', () => {
    const keys = leafKeys(en);
    expect(keys.length).toBeGreaterThan(1000);
    for (const key of keys) {
      const value = key.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown>)[k], en);
      expect(String(value).length).toBeGreaterThan(0);
    }
    for (const key of keys.filter((k) => /_(zero|one|two|few|many)$/.test(k))) {
      expect(keys).toContain(key.replace(/_(zero|one|two|few|many)$/, '_other'));
    }
  });
});

describe('the plural rules Hermes uses (no Intl.PluralRules)', () => {
  it('agrees with Intl.PluralRules for the planned languages', () => {
    for (const locale of ['en', 'hi', 'es', 'fr', 'de', 'ar', 'bn']) {
      const intl = new Intl.PluralRules(locale);
      const own = fallbackPluralRule(locale);
      for (const n of [
        0, 1, 2, 3, 5, 10, 11, 21, 99, 100, 101, 102, 111, 1000, 1_000_000, 0.5, 1.5,
      ]) {
        expect(`${locale} ${n} ${own(n)}`).toBe(`${locale} ${n} ${intl.select(n)}`);
      }
    }
  });
});

describe('Bengali (ED-106): the plural rule and Latin digits', () => {
  const intl = Intl as { PluralRules?: unknown; NumberFormat: typeof Intl.NumberFormat };

  it('one covers 0 and 1, other starts at 2 (without Intl.PluralRules, as on Hermes)', () => {
    const original = intl.PluralRules;
    delete intl.PluralRules;
    try {
      const rule = pluralRule('bn-IN');
      expect([rule(0), rule(1), rule(2), rule(5), rule(100)]).toEqual([
        'one',
        'one',
        'other',
        'other',
        'other',
      ]);
      const bn = createTranslator(
        { language: 'bn', locale: 'bn-IN' },
        {
          queue: { waiting_one: 'one {count}', waiting_other: 'other {count}' },
        },
      );
      expect([0, 1, 2].map((count) => bn.t('queue.waiting', { count }))).toEqual([
        'one 0',
        'one 1',
        'other 2',
      ]);
    } finally {
      intl.PluralRules = original;
    }
  });

  it('formats numbers, money and dates for bn-IN and bn-BD without Bengali digits', () => {
    const short = { day: 'numeric', month: 'short', year: 'numeric' } as const;
    for (const locale of ['bn-IN', 'bn-BD']) {
      const tr = createTranslator({
        language: 'bn',
        locale,
        currency: 'INR',
        timeZone: 'Asia/Kolkata',
      });
      const out = [
        tr.formatNumber(1234567.5),
        tr.formatCurrency(1234.5),
        tr.formatDate('2026-12-18', short),
        tr.formatDate('2026-12-18T10:30:00Z', short),
        tr.formatDateTime('2026-12-18T10:30:00Z'),
      ];
      for (const text of out) expect(text).not.toMatch(/[\u09e6-\u09ef]/);
      expect(out[0]).toMatch(/12,34,567\.5|1,234,567\.5/);
      expect(out[2]).toMatch(/18/);
    }
    // another language's digits are left alone
    expect(createTranslator({ locale: 'ar-EG' }).formatNumber(12)).toMatch(/[\u0660-\u0669]/);
  });

  it('converts again when the engine ignores -u-nu-latn (Hermes) and prints Bengali digits', () => {
    const numberFormat = Intl.NumberFormat;
    const dateTimeFormat = Intl.DateTimeFormat;
    const fake = (text: string) =>
      function () {
        return { format: () => text, resolvedOptions: () => ({ locale: 'bn-IN' }) };
      };
    try {
      Intl.NumberFormat = fake('১,২৩৪.৫') as unknown as typeof Intl.NumberFormat;
      Intl.DateTimeFormat = fake('১৮ ডিসেম্বর, ২০২৬') as unknown as typeof Intl.DateTimeFormat;
      const tr = createTranslator({ language: 'bn', locale: 'bn-IN', currency: 'INR' });
      expect(tr.formatNumber(1234.5)).toBe('1,234.5');
      expect(tr.formatCurrency(1234.5)).toBe('1,234.5');
      expect(tr.formatDate('2026-12-18')).toBe('18 ডিসেম্বর, 2026');
      expect(tr.formatDateTime('2026-12-18T10:30:00Z')).toBe('18 ডিসেম্বর, 2026');
      // Hindi keeps what its regional format prints
      const hi = createTranslator({ language: 'hi', locale: 'hi-IN' });
      expect(hi.formatNumber(1234.5)).toBe('১,২৩৪.৫');
    } finally {
      Intl.NumberFormat = numberFormat;
      Intl.DateTimeFormat = dateTimeFormat;
    }
  });

  it('asks Intl for -u-nu-latn for Bengali only', () => {
    const seen: string[] = [];
    const numberFormat = Intl.NumberFormat;
    try {
      Intl.NumberFormat = function (locale?: string | string[]) {
        seen.push(String(locale));
        return { format: () => '1' };
      } as unknown as typeof Intl.NumberFormat;
      createTranslator({ locale: 'bn-IN' }).formatNumber(1);
      createTranslator({ locale: 'en-IN' }).formatNumber(1);
      createTranslator({ locale: 'hi-IN' }).formatNumber(1);
    } finally {
      Intl.NumberFormat = numberFormat;
    }
    expect(seen).toEqual(['bn-IN-u-nu-latn', 'en-IN', 'hi-IN']);
  });
});

describe('formatting helpers', () => {
  it('formats numbers and money for the locale', () => {
    const inIN = createTranslator({ locale: 'en-IN', currency: 'INR' });
    expect(inIN.formatNumber(1234567)).toBe('12,34,567');
    const de = createTranslator({ locale: 'de-DE', currency: 'EUR' });
    expect(de.formatNumber(1234.5)).toBe('1.234,5');
    expect(createTranslator({ locale: 'en-US' }).formatCurrency(289)).toBe('$289.00');
  });

  it('formats dates in the locale and time zone; a calendar day is never shifted', () => {
    const tz = createTranslator({ locale: 'en-IN', timeZone: 'Asia/Tokyo' });
    const short = { day: 'numeric', month: 'short', year: 'numeric' } as const;
    expect(tz.formatDate('2026-12-18T23:30:00Z', short)).toBe('19 Dec 2026');
    expect(tz.formatDate('2026-12-18', short)).toBe('18 Dec 2026');
    expect(createTranslator({ locale: 'en-US' }).formatDate('2026-12-18', short)).toBe(
      'Dec 18, 2026',
    );
  });
});

describe('the current language of the phone', () => {
  afterEach(() => {
    setDeviceLocalesForTests(['en-IN']);
    resetI18nForTests();
  });

  it('starts from the device (English, en-IN in the tests)', () => {
    expect(i18n().language).toBe('en');
    expect(i18n().locale).toBe('en-IN');
    expect(i18n().dir).toBe('ltr');
    expect(t('common.done')).toBe('Done');
  });

  it('follows Me and the time zone, and re-renders useI18n()', async () => {
    const { result } = await renderHook(() => useI18n());
    expect(result.current.locale).toBe('en-IN');
    await act(async () =>
      applyMe({ effective_language: 'en', effective_locale: 'en-GB' }, 'Europe/London'),
    );
    expect(result.current.locale).toBe('en-GB');
    expect(result.current.timeZone).toBe('Europe/London');
    expect(result.current.t('common.back')).toBe('Back');
  });
});
