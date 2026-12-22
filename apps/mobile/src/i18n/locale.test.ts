import { LANGUAGE_CODES } from '@assettracker/schemas';
import { availableLanguage, cataloguedLanguage, directionOf, LANGUAGES } from './languages';
import { readMeLocale, resolveLocale, validLocale } from './locale';

/** A `Me` as the contract of 0.7.2 has it: no language fields. */
const oldMe = {
  id: 'u1',
  effective_time_zone: 'Asia/Kolkata',
  tenant: { time_zone: 'Asia/Kolkata' },
};

describe('readMeLocale (the adapter for effective_language / effective_locale)', () => {
  it('finds nothing in a Me without the fields, or without a Me', () => {
    expect(readMeLocale(oldMe)).toEqual({});
    expect(readMeLocale(null)).toEqual({});
    expect(readMeLocale('en')).toEqual({});
  });

  it('reads the fields when the server sends them', () => {
    expect(readMeLocale({ ...oldMe, effective_language: 'de', effective_locale: 'de-de' })).toEqual(
      { language: 'de', locale: 'de-DE' },
    );
    expect(readMeLocale({ effective_language: 'en-IN' })).toEqual({ language: 'en' });
  });

  it('ignores values that are not language tags', () => {
    expect(readMeLocale({ effective_language: 42, effective_locale: '' })).toEqual({});
    expect(readMeLocale({ effective_locale: 'not a locale!' })).toEqual({});
  });
});

describe('resolveLocale', () => {
  it('without the fields: the device language and region, English texts', () => {
    expect(resolveLocale(oldMe, ['en-IN'])).toEqual({
      language: 'en',
      locale: 'en-IN',
      dir: 'ltr',
    });
    expect(resolveLocale(null, ['en-US'])).toEqual({ language: 'en', locale: 'en-US', dir: 'ltr' });
  });

  it('a device language the phone has no texts for yet: English texts in the device region', () => {
    expect(resolveLocale(null, ['de-DE'])).toEqual({ language: 'en', locale: 'en-DE', dir: 'ltr' });
    expect(resolveLocale(null, [])).toEqual({ language: 'en', locale: 'en', dir: 'ltr' });
  });

  it('with the fields: the server decides the regional format', () => {
    expect(
      resolveLocale({ ...oldMe, effective_language: 'en', effective_locale: 'en-GB' }, ['en-US']),
    ).toEqual({ language: 'en', locale: 'en-GB', dir: 'ltr' });
  });

  it('a server language the phone has no texts for falls back to English texts', () => {
    expect(
      resolveLocale({ effective_language: 'ja', effective_locale: 'ja-JP' }, ['en-IN']),
    ).toEqual({ language: 'en', locale: 'ja-JP', dir: 'ltr' });
  });

  it('Arabic (0.8.2, beta): right to left when the server chose it, never from the phone alone', () => {
    expect(
      resolveLocale({ effective_language: 'ar', effective_locale: 'ar-EG' }, ['en-IN']),
    ).toEqual({ language: 'ar', locale: 'ar-EG', dir: 'rtl' });
    // signed out: English texts, left to right, whatever the phone's language
    expect(resolveLocale(null, ['ar-AE'])).toMatchObject({ language: 'en', dir: 'ltr' });
  });

  it('Hindi when the server says so (the operator switched it on), never from the phone alone', () => {
    expect(
      resolveLocale({ effective_language: 'hi', effective_locale: 'hi-IN' }, ['en-IN']),
    ).toEqual({ language: 'hi', locale: 'hi-IN', dir: 'ltr' });
    expect(resolveLocale(null, ['hi-IN'])).toEqual({ language: 'en', locale: 'en-IN', dir: 'ltr' });
    expect(
      resolveLocale({ effective_language: 'en', effective_locale: 'en-IN' }, ['hi-IN']),
    ).toEqual({ language: 'en', locale: 'en-IN', dir: 'ltr' });
  });

  it('Bengali (beta): shown when the server chose it, never from the phone alone', () => {
    expect(
      resolveLocale({ effective_language: 'bn', effective_locale: 'bn-BD' }, ['en-IN']),
    ).toEqual({ language: 'bn', locale: 'bn-BD', dir: 'ltr' });
    // signed out: English texts, whatever the phone's language
    expect(resolveLocale(null, ['bn-IN'])).toEqual({ language: 'en', locale: 'en-IN', dir: 'ltr' });
    expect(availableLanguage('bn-IN')?.code).toBe('bn');
  });

  it('German (beta): shown when the server chose it, never from the phone alone', () => {
    // the server only answers a language the operator switched on
    expect(
      resolveLocale({ effective_language: 'de', effective_locale: 'de-AT' }, ['en-IN']),
    ).toEqual({ language: 'de', locale: 'de-AT', dir: 'ltr' });
    // signed out: the phone cannot know whether the operator offers German, so English texts
    expect(resolveLocale(null, ['de-DE'])).toEqual({ language: 'en', locale: 'en-DE', dir: 'ltr' });
    // the server chose English although the phone is German (German switched off)
    expect(
      resolveLocale({ effective_language: 'en', effective_locale: 'de-DE' }, ['de-DE']),
    ).toEqual({ language: 'en', locale: 'de-DE', dir: 'ltr' });
  });
});

describe('languages', () => {
  it('has the planned languages of the shared list in its order, each with its texts (Bengali is the seventh, ED-106)', () => {
    const phone = LANGUAGES.map((l) => l.code);
    expect(phone).toEqual([...LANGUAGE_CODES]);
    expect(phone).toEqual(['en', 'hi', 'es', 'fr', 'de', 'ar', 'bn']);
    expect(LANGUAGES.filter((l) => l.available).map((l) => l.code)).toContain('hi');
    expect(availableLanguage('ar-AE')?.code).toBe('ar');
    expect(availableLanguage('en-GB')?.code).toBe('en');
    expect(availableLanguage('ja')).toBeUndefined();
    expect(cataloguedLanguage('ar')?.dir).toBe('rtl');
    expect(cataloguedLanguage('de-DE')?.code).toBe('de');
  });

  it('exposes the writing direction (Arabic right to left)', () => {
    expect(directionOf('ar-EG')).toBe('rtl');
    expect(directionOf('en')).toBe('ltr');
  });

  it('validLocale canonicalises tags', () => {
    expect(validLocale('en_in')).toBe('en-IN');
    expect(validLocale(undefined)).toBeUndefined();
  });
});
