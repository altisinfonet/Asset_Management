import { readdirSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { docsConfig } from '@docs/config';
import { ChangelogView, GuidesIndexView, HomeView } from '@/views/docs-pages';
// the languages of the product (packages/schemas): the docs site offers each one it has a translation for
import { intlLocale, LANGUAGES } from '../../../../packages/schemas/src/languages';
import { DOCS_LANGUAGES, getTranslator, LANGUAGE_NAMES, OG_LOCALES, PREFIXED_LANGUAGES } from '.';

const LOCALES = path.resolve(import.meta.dirname, 'locales');

describe('the documentation site in every language', () => {
  it('has a translation file for every language but English, named as the product names it', () => {
    const files = readdirSync(LOCALES)
      .filter((f) => f.endsWith('.json'))
      .map((f) => f.replace('.json', ''))
      .sort();
    expect(files).toEqual(DOCS_LANGUAGES.filter((l) => l !== 'en').sort());
    expect([...DOCS_LANGUAGES].sort()).toEqual(LANGUAGES.map((l) => l.code).sort());
    for (const lang of DOCS_LANGUAGES) {
      expect(LANGUAGES.find((l) => l.code === lang)?.name).toBe(LANGUAGE_NAMES[lang]);
      expect(OG_LOCALES[lang].startsWith(lang)).toBe(true);
    }
  });

  it('Bengali (0.8.12): /bn/ is a prefixed language with a Bengali menu and the product name unchanged', () => {
    expect(PREFIXED_LANGUAGES).toContain('bn');
    const { t, path: localised } = getTranslator('bn');
    expect(localised('/guides/')).toBe('/bn/guides/');
    for (const key of ['nav.guides', 'nav.developers', 'nav.changelog', 'search.button']) {
      expect(t(key)).toMatch(/[ঀ-৿]{2,}/);
    }
    expect(t('home.title')).toContain(docsConfig.productName);
    expect(t('home.title')).not.toContain('{product}');
    for (const html of [
      renderToStaticMarkup(<HomeView lang="bn" />),
      renderToStaticMarkup(<GuidesIndexView lang="bn" />),
    ]) {
      expect(html).toMatch(/[ঀ-৿]{3,}/);
    }
  });

  it('Bengali pages show no Bengali digits: numbers and the changelog dates are Latin', () => {
    expect(getTranslator('bn').number(1234567)).toBe('12,34,567');
    expect(getTranslator('bn').number(1234567)).toBe(
      new Intl.NumberFormat(intlLocale('bn-IN')).format(1234567),
    );
    const html = renderToStaticMarkup(<ChangelogView lang="bn" />);
    expect(html).toMatch(/[ঀ-৿]{3,}/); // the menu text around the page
    expect(html).not.toMatch(/[০-৯]/);
    // a release date of the changelog stays "22 December 2026" (Latin digits), never ২২ December ২০২৬
    expect(html).toMatch(/\(\d{1,2} [A-Z][a-z]+ \d{4}\)/);
  });
});
