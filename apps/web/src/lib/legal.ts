import { SITE_URL } from '@/lib/site-url';

/** The public website's languages with their own pages (`/<lang>/terms/`); English has none (`/terms/`). */
const SITE_PREFIXED = new Set(['hi', 'es', 'fr', 'de', 'ar', 'bn']);

export type LegalPage = 'terms' | 'privacy';

/**
 * The Terms of Service or the Privacy policy on the public website (apps/site, `NEXT_PUBLIC_SITE_URL`), in the
 * reader's language when the website has it (0.8.5, lawyer brief F-6): `https://site/terms/`, `https://site/de/terms/`.
 */
export function legalUrl(page: LegalPage, language: string, siteUrl: string = SITE_URL): string {
  const lang = language.split('-')[0]!.toLowerCase();
  const prefix = SITE_PREFIXED.has(lang) ? `/${lang}` : '';
  return `${siteUrl}${prefix}/${page}/`;
}
