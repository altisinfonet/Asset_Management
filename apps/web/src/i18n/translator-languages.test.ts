import { describe, expect, it } from 'vitest';
import { loadCatalogue } from './catalogues';
import { createTranslator } from './translator';

describe('another language (ED-87)', () => {
  // a translation that has only some keys, nested like the English catalogue
  const german = {
    nav: { assets: 'Inventar' },
    table: { selected_one: '1 Zeile ausgewählt', selected_other: '{count} Zeilen ausgewählt' },
  };
  const arabic = {
    table: {
      selected_zero: 'لا صفوف',
      selected_one: 'صف واحد',
      selected_two: 'صفان',
      selected_few: '{count} صفوف',
      selected_many: '{count} صفًا',
      selected_other: '{count} صف',
    },
  };

  it('takes the text from the language, and from English for any key the language lacks', () => {
    const { t, language } = createTranslator({ locale: 'de-DE', language: 'de' }, german);
    expect(language).toBe('de');
    expect(t('nav.assets')).toBe('Inventar');
    expect(t('table.selected', { count: 3 })).toBe('3 Zeilen ausgewählt');
    // not translated yet: English, never the key
    expect(t('table.selectRow', { label: 'AT-1' })).toBe('Select row AT-1');
  });

  it("chooses the plural form by the language's own rules (Arabic has six)", () => {
    const { t } = createTranslator({ locale: 'ar-AE', language: 'ar' }, arabic);
    expect(t('table.selected', { count: 0 })).toBe('لا صفوف');
    expect(t('table.selected', { count: 2 })).toBe('صفان');
    expect(t('table.selected', { count: 5 })).toBe('5 صفوف');
    expect(t('table.selected', { count: 11 })).toBe('11 صفًا');
    expect(t('table.selected', { count: 100 })).toBe('100 صف');
  });

  it('isolates text values in a right-to-left language (step 3), never numbers nor in other languages', () => {
    const values = { tag: 'AT-0042', count: 3 };
    const rtl = createTranslator({ locale: 'ar-AE', language: 'ar' });
    const ltr = createTranslator({ locale: 'en-IN', language: 'en' });
    expect(rtl.t('custody.titles.checkout', values)).toContain('\u2068AT-0042\u2069');
    expect(ltr.t('custody.titles.checkout', values)).not.toContain('\u2068');
    expect(rtl.t('table.selected', { count: 3 })).not.toContain('\u2068');
  });

  it('a plural the language lacks falls back to its _other, then to English', () => {
    const partial = { table: { selected_other: '{count} Zeilen' } };
    const { t } = createTranslator({ locale: 'de-DE', language: 'de' }, partial);
    expect(t('table.selected', { count: 1 })).toBe('1 Zeilen');
    const none = createTranslator({ locale: 'de-DE', language: 'de' }, {});
    expect(none.t('table.selected', { count: 1 })).toBe('1 row selected');
  });

  it('keeps the language of the texts apart from the regional format of dates and numbers', () => {
    const i18n = createTranslator({ locale: 'de-DE', language: 'en', timeZone: 'UTC' });
    expect(i18n.t('nav.assets')).toBe('Assets');
    expect(i18n.formatNumber(1234.5)).toBe('1.234,5');
    expect(i18n.formatDate('2026-12-15', { dateStyle: 'short' })).toBe('15.12.26');
    const india = createTranslator({ locale: 'en-IN', timeZone: 'UTC' });
    expect(india.formatNumber(123456.5)).toBe('1,23,456.5');
  });

  it('a language without a catalogue in this build loads nothing (English shows)', async () => {
    expect(await loadCatalogue('en')).toBeNull();
    expect(await loadCatalogue('xx')).toBeNull();
  });

  it('Arabic (0.8.2, beta) has its catalogue', async () => {
    const ar = (await loadCatalogue('ar')) as { nav?: { locations?: string } } | null;
    expect(ar?.nav?.locations).toBe('المواقع');
  });

  it('German (0.8.1, beta) has its catalogue', async () => {
    const de = (await loadCatalogue('de')) as { nav?: { locations?: string } } | null;
    expect(de?.nav?.locations).toBe('Standorte');
  });
});
