import { LegalPage } from '@/components/legal-page';
import { getTranslator, type SiteLanguage } from '@/i18n';
import { pageMetadata } from '@/lib/seo';

/**
 * The privacy policy and the terms (with the refund policy), published texts of 2026-12-29 (F-11): written from the
 * Digital Personal Data Protection Act, 2023 (India) and its Rules, the GDPR and what the product does (docs/FEATURES.md,
 * ED-62, ED-80). Texts `privacy.*` and `terms.*` of the catalogue; the English text is binding.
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
