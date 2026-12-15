import type { MetadataRoute } from 'next';
import { localePath, SITE_LANGUAGES } from '@/i18n';
import { listGuides } from '@/lib/guides';
import { absoluteUrl, languageAlternates, STATIC_PATHS } from '@/lib/seo';

export const dynamic = 'force-static';

/**
 * sitemap.xml: every page in every language on the configured domain, each with its `hreflang` alternates, and the
 * help guides (English only).
 */
export default function sitemap(): MetadataRoute.Sitemap {
  return [
    ...STATIC_PATHS.flatMap((path) =>
      SITE_LANGUAGES.map((lang) => ({
        url: absoluteUrl(localePath(lang, path)),
        alternates: { languages: languageAlternates(path) },
      })),
    ),
    ...listGuides().map((guide) => ({ url: absoluteUrl(`/help/${guide.slug}/`) })),
  ];
}
