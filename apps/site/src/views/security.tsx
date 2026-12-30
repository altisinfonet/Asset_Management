import Link from 'next/link';
import { Check, Container, PageHeader } from '@/components/ui';
import { getTranslator, type SiteLanguage } from '@/i18n';
import { siteConfig } from '@site/config';
import { pageMetadata } from '@/lib/seo';

export function securityMetadata(lang: SiteLanguage) {
  const { t } = getTranslator(lang);
  return pageMetadata({
    lang,
    path: '/security/',
    title: t('security.metaTitle'),
    description: t('security.metaDescription'),
  });
}

/** Topics not built yet: the page says so (none since 2026-12-29: the service and its backups run). */
const PLANNED = new Set<string>();

export function SecurityView({ lang }: { lang: SiteLanguage }) {
  const { t, keys, rich, path } = getTranslator(lang);
  return (
    <>
      <PageHeader
        eyebrow={t('security.eyebrow')}
        title={t('security.title')}
        lead={t('security.lead')}
      />
      <Container className="py-12 sm:py-16">
        <div className="grid gap-6 md:grid-cols-2">
          {keys('security.topics').map((id) => (
            <section
              key={id}
              id={id === 'yourData' ? 'your-data' : id}
              aria-labelledby={`${id}-title`}
              className="rounded-xl border border-border bg-surface p-6"
            >
              <h2
                id={`${id}-title`}
                className="flex flex-wrap items-center gap-2 text-xl font-semibold"
              >
                {t(`security.topics.${id}.title`)}
                {PLANNED.has(id) ? (
                  <span className="rounded-full bg-info-subtle px-2.5 py-0.5 text-xs font-medium text-info-text">
                    {t('security.planned')}
                  </span>
                ) : null}
              </h2>
              <ul className="mt-4 flex flex-col gap-2.5 text-base">
                {keys(`security.topics.${id}.points`).map((point) => (
                  <li key={point} className="flex gap-2">
                    <Check />
                    <span>{t(`security.topics.${id}.points.${point}`)}</span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
        <section
          id="report"
          aria-labelledby="report-title"
          className="mt-10 max-w-3xl rounded-xl border border-border bg-surface p-6 text-base"
        >
          <h2 id="report-title" className="font-semibold">
            {t('security.report.title')}
          </h2>
          <p className="mt-2 text-muted">
            {rich('security.report.text', {
              securityEmail: (
                <a
                  href={`mailto:${siteConfig.securityEmail}`}
                  className="text-primary-text underline underline-offset-2"
                >
                  {siteConfig.securityEmail}
                </a>
              ),
            })}
          </p>
          <p className="mt-2 text-muted">{t('security.report.rules')}</p>
        </section>
        <div className="mt-6 max-w-3xl rounded-xl border border-border bg-sunken p-6 text-base">
          <h2 className="font-semibold">{t('security.certificationsTitle')}</h2>
          <p className="mt-2 text-muted">
            {rich('security.certifications', {
              contactLink: (
                <Link
                  href={path('/contact/')}
                  className="text-primary-text underline underline-offset-2"
                >
                  {t('security.certificationsContactLink')}
                </Link>
              ),
            })}
          </p>
        </div>
      </Container>
    </>
  );
}
