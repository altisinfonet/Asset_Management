import type { Metadata } from 'next';
import { siteConfig, siteUrl } from '@site/config';

/** The pages of the site, in sitemap order (the help guides are added from docs/guides). */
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
 * Per-page metadata: title (the layout adds " | <product>"), description, canonical URL and Open Graph / Twitter
 * card, all from the site settings.
 */
export function pageMetadata({
  path,
  title,
  description,
}: {
  path: string;
  /** The page's own title; `null` on the home page (the layout's default title is used). */
  title: string | null;
  description: string;
}): Metadata {
  const fullTitle = title ? `${title} | ${siteConfig.productName}` : siteConfig.productName;
  return {
    ...(title ? { title } : {}),
    description,
    alternates: { canonical: absoluteUrl(path) },
    openGraph: {
      type: 'website',
      siteName: siteConfig.productName,
      title: fullTitle,
      description,
      url: absoluteUrl(path),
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
