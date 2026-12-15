import { notFound } from 'next/navigation';
import { isSiteLanguage, PREFIXED_LANGUAGES, type SiteLanguage } from './languages';

/** The props of a page or layout under app/[lang]. */
export interface LangParams {
  params: Promise<{ lang: string }>;
}

/** The `[lang]` pages built by the static export: one set per language other than English. */
export function langStaticParams(): { lang: string }[] {
  return PREFIXED_LANGUAGES.map((lang) => ({ lang }));
}

/** The language of a `[lang]` route; any other segment is a 404 (English has no prefix). */
export function asLanguage(value: string): SiteLanguage {
  if (!isSiteLanguage(value) || value === 'en') notFound();
  return value;
}
