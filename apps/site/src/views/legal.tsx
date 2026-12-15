import { LegalPage } from '@/components/legal-page';
import { getTranslator, type SiteLanguage } from '@/i18n';
import { pageMetadata } from '@/lib/seo';

/**
 * The privacy policy and the terms, DRAFTS FOR THE LAWYER (F-11, F-31): a structure that follows the Digital Personal
 * Data Protection Act, 2023 (India) and plain statements of what the product does (docs/FEATURES.md, ED-62, ED-80).
 * Texts `privacy.*` and `terms.*` of the catalogue.
 */
export function legalMetadata(lang: SiteLanguage, page: 'privacy' | 'terms') {
  const { t } = getTranslator(lang);
  return pageMetadata({
    lang,
    path: `/${page}/`,
    title: t(`${page}.metaTitle`),
    description: t(`${page}.metaDescription`),
  });
}

export function PrivacyView({ lang }: { lang: SiteLanguage }) {
  return <LegalPage lang={lang} page="privacy" />;
}

export function TermsView({ lang }: { lang: SiteLanguage }) {
  return <LegalPage lang={lang} page="terms" />;
}
