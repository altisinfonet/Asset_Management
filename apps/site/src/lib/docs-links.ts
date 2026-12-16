import { siteConfig } from '@site/config';
import { localePath, type SiteLanguage } from '@/i18n/languages';

/**
 * Where the website sends a visitor for the guides. With the documentation site published (`docsUrl` in
 * site.config.ts, `NEXT_PUBLIC_SITE_DOCS_URL`) every guide link leads there (ADR 0013): the guide list is
 * `${docsUrl}/guides/` (in the page's language: `/de/guides/`), a guide `${docsUrl}/guides/<slug>/` (same file names
 * as /help/<slug>/), and the old /help/ pages forward to them. Without it the guides stay on this site's /help/
 * pages, as before. No texts here (client components import this file).
 */
export function docsEnabled(docsUrl: string = siteConfig.docsUrl): boolean {
  return docsUrl !== '';
}

/** A page of the documentation site in a language (`path` without a language prefix, e.g. `/guides/`). */
export function docsPage(
  path: string,
  lang: SiteLanguage = 'en',
  docsUrl = siteConfig.docsUrl,
): string {
  return `${docsUrl}${lang === 'en' ? '' : `/${lang}`}${path}`;
}

/** The guide list: the docs site's, or this site's /help/. */
export function guidesHref(lang: SiteLanguage, docsUrl = siteConfig.docsUrl): string {
  return docsEnabled(docsUrl) ? docsPage('/guides/', lang, docsUrl) : localePath(lang, '/help/');
}

/** One guide (English: the guides are not translated yet): the docs site's page, or /help/<slug>/. */
export function guideHref(slug: string, docsUrl = siteConfig.docsUrl): string {
  return docsEnabled(docsUrl) ? docsPage(`/guides/${slug}/`, 'en', docsUrl) : `/help/${slug}/`;
}
