/**
 * The languages of the documentation site, the same seven as the website (apps/site, plan decision 37): English at
 * `/`, every other language under its own prefix (`/hi/`, `/es/`, `/fr/`, `/de/`, `/ar/`, `/bn/`) with the same pages. The
 * menus, search and labels are translated (src/i18n/locales); the guide and developer texts stay in English until a
 * reviewed translation exists (src/lib/content.ts looks for `docs/guides/<lang>/<slug>.md` first). No texts here:
 * client components import this file.
 */
export const DOCS_LANGUAGES = ['en', 'hi', 'es', 'fr', 'de', 'ar', 'bn'] as const;
export type DocsLanguage = (typeof DOCS_LANGUAGES)[number];

/** The languages other than English: the `[lang]` routes. */
export const PREFIXED_LANGUAGES = DOCS_LANGUAGES.filter(
  (l): l is Exclude<DocsLanguage, 'en'> => l !== 'en',
);

/** Each language in its own name, for the language menu. */
export const LANGUAGE_NAMES: Record<DocsLanguage, string> = {
  en: 'English',
  hi: 'हिन्दी',
  es: 'Español',
  fr: 'Français',
  de: 'Deutsch',
  ar: 'العربية',
  bn: 'বাংলা',
};

/** Open Graph locales. */
export const OG_LOCALES: Record<DocsLanguage, string> = {
  en: 'en_IN',
  hi: 'hi_IN',
  es: 'es_ES',
  fr: 'fr_FR',
  de: 'de_DE',
  ar: 'ar_AE',
  bn: 'bn_IN',
};

/** The languages written right to left: `<html dir="rtl">` (the CSS uses logical directions only). */
export const RTL_LANGUAGES: readonly string[] = ['ar'];

export function languageDirection(lang: string): 'ltr' | 'rtl' {
  return RTL_LANGUAGES.includes(lang) ? 'rtl' : 'ltr';
}

export function isDocsLanguage(value: string | undefined): value is DocsLanguage {
  return (DOCS_LANGUAGES as readonly string[]).includes(value ?? '');
}

/** A docs path (`/guides/`) in a language: `/guides/` in English, `/de/guides/` in German. */
export function localePath(lang: DocsLanguage, path: string): string {
  return lang === 'en' ? path : `/${lang}${path}`;
}

/** The language of a URL path and the path without its prefix: `/de/guides/` -> ['de', '/guides/']. */
export function splitLocalePath(pathname: string): [DocsLanguage, string] {
  const match = /^\/([a-z]{2})(\/.*)?$/.exec(pathname);
  if (match && match[1] !== 'en' && isDocsLanguage(match[1])) return [match[1], match[2] ?? '/'];
  return ['en', pathname || '/'];
}

/** The same page in another language (every page exists in every language). */
export function pathInLanguage(pathname: string, target: DocsLanguage): string {
  const [, rest] = splitLocalePath(pathname);
  return localePath(target, rest.endsWith('/') ? rest : `${rest}/`);
}
