import { act, renderHook } from '@testing-library/react-native';
import { applyMe, i18n, resetI18nForTests, t, useI18n } from './index';
import { setDeviceLocalesForTests } from './locale';
import { en } from './messages/en';
import { fallbackPluralRule } from './plural';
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
    for (const locale of ['en', 'hi', 'es', 'fr', 'de', 'ar']) {
      const intl = new Intl.PluralRules(locale);
      const own = fallbackPluralRule(locale);
      for (const n of [0, 1, 2, 3, 5, 10, 11, 21, 99, 100, 101, 102, 111, 1000, 1_000_000, 1.5]) {
        expect(`${locale} ${n} ${own(n)}`).toBe(`${locale} ${n} ${intl.select(n)}`);
      }
    }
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
