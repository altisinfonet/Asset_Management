import type { MetadataRoute } from 'next';
import { listGuides } from '@/lib/guides';
import { absoluteUrl, STATIC_PATHS } from '@/lib/seo';

export const dynamic = 'force-static';

/** sitemap.xml: every page on the configured domain, the help guides included. */
export default function sitemap(): MetadataRoute.Sitemap {
  return [
    ...STATIC_PATHS.map((path) => ({ url: absoluteUrl(path) })),
    ...listGuides().map((guide) => ({ url: absoluteUrl(`/help/${guide.slug}/`) })),
  ];
}
