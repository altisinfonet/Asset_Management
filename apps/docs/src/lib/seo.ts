import type { Metadata } from 'next';
import { docsConfig } from '@docs/config';
import { getTranslator, localePath, OG_LOCALES, DOCS_LANGUAGES, type DocsLanguage } from '@/i18n';
import type { RenderLabels } from './markdown';

/** Absolute URL of a docs path (paths end in `/`, like the export: `trailingSlash`). */
export function absoluteUrl(path: string): string {
  return `${docsConfig.docsUrl}${path}`;
}

/** The `hreflang` alternates of a page in every language, plus `x-default` (English). */
export function languageAlternates(path: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const lang of DOCS_LANGUAGES) out[lang] = absoluteUrl(localePath(lang, path));
  out['x-default'] = absoluteUrl(path);
  return out;
}

/**
 * Per-page metadata: title (the layout adds " | <product> Docs"), description, canonical URL and Open Graph / Twitter
 * card. A page whose text exists in English only (`translated: false`) names the English page as canonical, so the
 * same text in seven languages' menus counts once; a page whose own words are translated (home, the guide list) lists
 * its seven languages as alternates.
 */
export function pageMetadata({
  lang,
  path,
  title,
  description,
  translated,
}: {
  lang: DocsLanguage;
  /** The page's path without a language prefix (`/guides/`). */
  path: string;
  /** The page's own title; `null` on the home page (the layout's default title). */
  title: string | null;
  description: string;
  translated: boolean;
}): Metadata {
  const { t } = getTranslator(lang);
  const site = `${docsConfig.productName} ${t('common.docs')}`;
  const fullTitle = title ? `${title} | ${site}` : site;
  const url = absoluteUrl(localePath(lang, path));
  return {
    ...(title ? { title } : {}),
    description,
    alternates: translated
      ? { canonical: url, languages: languageAlternates(path) }
      : { canonical: absoluteUrl(path) },
    openGraph: {
      type: 'website',
      siteName: site,
      title: fullTitle,
      description,
      url,
      locale: OG_LOCALES[lang],
      images: [{ url: docsConfig.ogImage, width: 1200, height: 630, alt: site }],
    },
    twitter: {
      card: 'summary_large_image',
      title: fullTitle,
      description,
      images: [docsConfig.ogImage],
    },
  };
}

/** The texts the Markdown renderer puts into a page (copy buttons, heading links). */
export function renderLabels(lang: DocsLanguage): RenderLabels {
  const { t } = getTranslator(lang);
  return {
    copy: t('code.copy'),
    copyLabel: t('code.copyLabel'),
    copied: t('code.copied'),
    anchor: t('heading.anchor'),
  };
}
