import type { Metadata } from 'next';
import { siteConfig, siteUrl } from '@site/config';
import { localePath, ogLocale, SITE_LANGUAGES, type SiteLanguage } from '@/i18n';

/**
 * The pages of the site, in sitemap order (the help guides are added from docs/guides). Every one exists in every
 * language of the site (`/` English, `/hi/`, `/es/`, `/fr/`, `/de/`); the guides themselves are English only.
 */
export const STATIC_PATHS = [
  '/',
  '/features/',
  '/pricing/',
  '/security/',
  '/help/',
  '/contact/',
  '/privacy/',
  '/terms/',
  '/delete-account/',
] as const;

/** Absolute URL of a site path (paths end in `/`, like the export: `trailingSlash`). */
export function absoluteUrl(path: string): string {
  return `${siteUrl}${path}`;
}

/**
 * The `hreflang` alternates of a page: its URL in each language of `languages` (default: all), plus `x-default`
 * (the English page).
 */
export function languageAlternates(
  path: string,
  languages: readonly SiteLanguage[] = SITE_LANGUAGES,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const lang of languages) out[lang] = absoluteUrl(localePath(lang, path));
  out['x-default'] = absoluteUrl(path);
  return out;
}

/**
 * Per-page metadata: title (the layout adds " | <product>"), description, canonical URL in the page's language, its
 * `hreflang` alternates and the Open Graph / Twitter card, all from the site settings.
 */
export function pageMetadata({
  lang = 'en',
  path,
  title,
  description,
  languages,
}: {
  lang?: SiteLanguage;
  /** The page's path without a language prefix (`/pricing/`). */
  path: string;
  /** The page's own title; `null` on the home page (the layout's default title is used). */
  title: string | null;
  description: string;
  /** The languages the page exists in (default: all; the help guides: English only). */
  languages?: readonly SiteLanguage[];
}): Metadata {
  const fullTitle = title ? `${title} | ${siteConfig.productName}` : siteConfig.productName;
  const url = absoluteUrl(localePath(lang, path));
  return {
    ...(title ? { title } : {}),
    description,
    alternates: { canonical: url, languages: languageAlternates(path, languages) },
    openGraph: {
      type: 'website',
      siteName: siteConfig.productName,
      title: fullTitle,
      description,
      url,
      locale: ogLocale(lang),
      images: [{ url: siteConfig.ogImage, width: 1200, height: 630, alt: siteConfig.productName }],
    },
    twitter: {
      card: 'summary_large_image',
      title: fullTitle,
      description,
      images: [siteConfig.ogImage],
    },
  };
}
