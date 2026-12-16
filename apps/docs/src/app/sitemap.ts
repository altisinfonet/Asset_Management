import type { MetadataRoute } from 'next';
import { localePath, PREFIXED_LANGUAGES } from '@/i18n';
import { allPagePaths } from '@/lib/content';
import { PATHS } from '@/lib/routes';
import { absoluteUrl, languageAlternates } from '@/lib/seo';

export const dynamic = 'force-static';

/** The pages whose own words are translated (the others name their English page as canonical). */
const TRANSLATED = new Set<string>([PATHS.home, PATHS.guides]);

/**
 * sitemap.xml: every page in English, and the translated pages (home, the guide list) in every language with their
 * `hreflang` alternates. A guide in another language's menus is not listed: it is the English text (canonical).
 */
export default function sitemap(): MetadataRoute.Sitemap {
  return allPagePaths().flatMap((path) =>
    TRANSLATED.has(path)
      ? [
          { url: absoluteUrl(path), alternates: { languages: languageAlternates(path) } },
          ...PREFIXED_LANGUAGES.map((lang) => ({
            url: absoluteUrl(localePath(lang, path)),
            alternates: { languages: languageAlternates(path) },
          })),
        ]
      : [{ url: absoluteUrl(path) }],
  );
}
