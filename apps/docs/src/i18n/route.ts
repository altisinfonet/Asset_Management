import { notFound } from 'next/navigation';
import { isDocsLanguage, PREFIXED_LANGUAGES, type DocsLanguage } from './languages';

/** The props of a page or layout under app/[lang]. */
export interface LangParams {
  params: Promise<{ lang: string }>;
}

/** The `[lang]` pages built by the static export: one set per language other than English. */
export function langStaticParams(): { lang: string }[] {
  return PREFIXED_LANGUAGES.map((lang) => ({ lang }));
}

/** The language of a `[lang]` route; any other segment is a 404 (English has no prefix). */
export function asLanguage(value: string): DocsLanguage {
  if (!isDocsLanguage(value) || value === 'en') notFound();
  return value;
}
