import Link from 'next/link';
import { appLinks } from '@site/config';
import { Check, Container, PageHeader, buttonClass } from '@/components/ui';
import { getTranslator, type SiteLanguage } from '@/i18n';
import { guidesHref } from '@/lib/docs-links';
import { pageMetadata } from '@/lib/seo';

export function featuresMetadata(lang: SiteLanguage) {
  const { t } = getTranslator(lang);
  return pageMetadata({
    lang,
    path: '/features/',
    title: t('features.metaTitle'),
    description: t('features.metaDescription'),
  });
}

/**
 * The feature areas (`features.areas.*` of the catalogue). Only what is built (docs/FEATURES.md); keep in step with
 * that page.
 */
export function FeaturesView({ lang }: { lang: SiteLanguage }) {
  const { t, keys } = getTranslator(lang);
  const areas = keys('features.areas');
  return (
    <>
      <PageHeader
        eyebrow={t('features.eyebrow')}
        title={t('features.title')}
        lead={t('features.lead')}
      >
        <nav aria-label={t('features.areasLabel')} className="mt-8">
          <ul className="flex flex-wrap gap-2">
            {areas.map((id) => (
              <li key={id}>
                <a
                  href={`#${id}`}
                  className="inline-block rounded-full border border-border bg-surface px-3 py-1 text-sm hover:border-primary"
                >
                  {t(`features.areas.${id}.title`)}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      </PageHeader>
      <Container className="py-12 sm:py-16">
        <div className="grid gap-6 md:grid-cols-2">
          {areas.map((id) => (
            <section
              key={id}
              id={id}
              aria-labelledby={`${id}-title`}
              className="scroll-mt-24 rounded-xl border border-border bg-surface p-6"
            >
              <h2 id={`${id}-title`} className="text-xl font-semibold">
                {t(`features.areas.${id}.title`)}
              </h2>
              <p className="mt-2 text-muted">{t(`features.areas.${id}.short`)}</p>
              <ul className="mt-4 flex flex-col gap-2.5 text-base">
                {keys(`features.areas.${id}.points`).map((point) => (
                  <li key={point} className="flex gap-2">
                    <Check />
                    <span>{t(`features.areas.${id}.points.${point}`)}</span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
        <div className="mt-12 flex flex-wrap items-center gap-3">
          <a href={appLinks.signup} className={buttonClass('primary', 'lg')}>
            {t('common.startFree')}
          </a>
          <Link href={guidesHref(lang)} className={buttonClass('secondary', 'lg')}>
            {t('features.readGuides')}
          </Link>
        </div>
      </Container>
    </>
  );
}
