/**
 * The languages of the public website (0.8.1, plan decision 37): English at `/`, every other language under its own
 * prefix (`/hi/`, `/es/`, `/fr/`, `/de/`) with the same pages. No texts here (client components import this file;
 * the catalogues stay on the server: `./index.ts`).
 */
export const SITE_LANGUAGES = ['en', 'hi', 'es', 'fr', 'de'] as const;
export type SiteLanguage = (typeof SITE_LANGUAGES)[number];

/** The languages other than English: the `[lang]` routes. */
export const PREFIXED_LANGUAGES = SITE_LANGUAGES.filter(
  (l): l is Exclude<SiteLanguage, 'en'> => l !== 'en',
);

/**
 * Machine translations not yet reviewed by a native speaker: their pages say so and link to the English page.
 * Remove a language from this list once it is reviewed (docs/engineering/translations.md).
 */
export const BETA_LANGUAGES: readonly SiteLanguage[] = ['hi', 'es', 'fr', 'de'];

/** Each language in its own name, for the language switcher. */
export const LANGUAGE_NAMES: Record<SiteLanguage, string> = {
  en: 'English',
  hi: 'हिन्दी',
  es: 'Español',
  fr: 'Français',
  de: 'Deutsch',
};

/**
 * The locale numbers and prices are written in, per page language (English keeps the Indian grouping the prices
 * always had: ₹1,09,990). Client components format the live prices with it (src/lib/live-prices.ts).
 */
export const NUMBER_LOCALES: Record<SiteLanguage, string> = {
  en: 'en-IN',
  hi: 'hi-IN',
  es: 'es',
  fr: 'fr',
  de: 'de',
};

export function isSiteLanguage(value: string | undefined): value is SiteLanguage {
  return (SITE_LANGUAGES as readonly string[]).includes(value ?? '');
}

/** A site path (`/pricing/`) in a language: `/pricing/` in English, `/de/pricing/` in German. */
export function localePath(lang: SiteLanguage, path: string): string {
  return lang === 'en' ? path : `/${lang}${path}`;
}

/** The language of a URL path and the path without its prefix: `/de/pricing/` -> ['de', '/pricing/']. */
export function splitLocalePath(pathname: string): [SiteLanguage, string] {
  const match = /^\/([a-z]{2})(\/.*)?$/.exec(pathname);
  if (match && match[1] !== 'en' && isSiteLanguage(match[1])) return [match[1], match[2] ?? '/'];
  return ['en', pathname || '/'];
}

/**
 * The same page in another language. A help guide is English only: its other languages lead to their guide list.
 */
export function pathInLanguage(pathname: string, target: SiteLanguage): string {
  const [, rest] = splitLocalePath(pathname);
  const path = rest.endsWith('/') ? rest : `${rest}/`;
  const page = target !== 'en' && /^\/help\/[^/]+\/$/.test(path) ? '/help/' : path;
  return localePath(target, page);
}
