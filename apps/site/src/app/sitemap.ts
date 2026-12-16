import type { MetadataRoute } from 'next';
import { localePath, SITE_LANGUAGES } from '@/i18n';
import { docsEnabled } from '@/lib/docs-links';
import { listGuides } from '@/lib/guides';
import { absoluteUrl, languageAlternates, STATIC_PATHS } from '@/lib/seo';

export const dynamic = 'force-static';

/**
 * sitemap.xml: every page in every language on the configured domain, each with its `hreflang` alternates, and the
 * help guides (English only).
 */
export default function sitemap(): MetadataRoute.Sitemap {
  return [
    // with the documentation site published, /help/ only forwards there: not listed
    ...STATIC_PATHS.filter((path) => !(docsEnabled() && path === '/help/')).flatMap((path) =>
      SITE_LANGUAGES.map((lang) => ({
        url: absoluteUrl(localePath(lang, path)),
        alternates: { languages: languageAlternates(path) },
      })),
    ),
    ...(docsEnabled() ? [] : listGuides()).map((guide) => ({
      url: absoluteUrl(`/help/${guide.slug}/`),
    })),
  ];
}
