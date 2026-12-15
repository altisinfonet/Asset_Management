import { siteConfig } from '@site/config';
import { Faq } from '@/components/faq';
import { CurrencySwitcher, LivePrices, TaxNote } from '@/components/live-prices';
import { PricingTable } from '@/components/pricing-table';
import { Container, PageHeader } from '@/components/ui';
import { getTranslator, type SiteLanguage } from '@/i18n';
import { fallbackPriceList, pricingTableProps } from '@/lib/plans';
import { pageMetadata } from '@/lib/seo';

export function pricingMetadata(lang: SiteLanguage) {
  const { t } = getTranslator(lang);
  return pageMetadata({
    lang,
    path: '/pricing/',
    title: t('pricing.metaTitle'),
    description: t('pricing.metaDescription'),
  });
}

/**
 * The plans and prices. The prices are the app's (0.8.1): the visitor's browser reads the operator's price list from
 * the API and shows it in the visitor's currency, with a currency switcher; the static page carries the build-time
 * rupee prices (site.config.ts PRICES_INR) until the answer arrives, and keeps them when the API cannot be reached.
 */
export function PricingView({ lang }: { lang: SiteLanguage }) {
  const tr = getTranslator(lang);
  const { t, keys } = tr;
  return (
    <>
      <PageHeader
        eyebrow={t('pricing.eyebrow')}
        title={t('pricing.title')}
        lead={t('pricing.lead')}
      />
      <section aria-labelledby="plans-heading" className="py-12 sm:py-16">
        <Container>
          <h2 id="plans-heading" className="sr-only">
            {t('pricing.plansHeading')}
          </h2>
          <LivePrices lang={lang} apiUrl={siteConfig.apiUrl} fallback={fallbackPriceList()}>
            <div className="mb-6 flex justify-center">
              <CurrencySwitcher label={t('prices.currency')} />
            </div>
            <PricingTable {...pricingTableProps(tr)} />
            <TaxNote
              gst={t('pricing.gstNote')}
              local={t('pricing.taxNoteLocal')}
              className="mt-6 text-center text-sm text-muted"
            />
          </LivePrices>
        </Container>
      </section>
      <section
        aria-labelledby="included-heading"
        className="border-t border-border bg-surface py-12 sm:py-16"
      >
        <Container>
          <h2 id="included-heading" className="text-2xl font-semibold tracking-tight">
            {t('pricing.includedHeading')}
          </h2>
          <ul className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
            {keys('pricing.points').map((point) => (
              <li key={point}>
                <h3 className="font-semibold">{t(`pricing.points.${point}.title`)}</h3>
                <p className="mt-2 text-base text-muted">{t(`pricing.points.${point}.text`)}</p>
              </li>
            ))}
          </ul>
        </Container>
      </section>
      <div className="border-t border-border">
        <Faq lang={lang} headingId="pricing-faq" />
      </div>
    </>
  );
}
