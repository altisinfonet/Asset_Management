import Link from 'next/link';
import { appLinks, siteConfig } from '@site/config';
import { Container, PageHeader, buttonClass } from '@/components/ui';
import { getTranslator, type SiteLanguage } from '@/i18n';
import { guidesHref } from '@/lib/docs-links';
import { pageMetadata } from '@/lib/seo';

export function contactMetadata(lang: SiteLanguage) {
  const { t } = getTranslator(lang);
  return pageMetadata({
    lang,
    path: '/contact/',
    title: t('contact.metaTitle'),
    description: t('contact.metaDescription'),
  });
}

export function ContactView({ lang }: { lang: SiteLanguage }) {
  const { t } = getTranslator(lang);
  const { supportEmail, companyName, companyCin, contactAddress } = siteConfig;
  return (
    <>
      <PageHeader
        eyebrow={t('contact.eyebrow')}
        title={t('contact.title')}
        lead={t('contact.lead')}
      />
      <Container className="py-12 sm:py-16">
        <div className="grid gap-6 md:grid-cols-3">
          <section
            aria-labelledby="contact-email"
            className="rounded-xl border border-border bg-surface p-6"
          >
            <h2 id="contact-email" className="text-lg font-semibold">
              {t('contact.emailTitle')}
            </h2>
            <p className="mt-2 text-muted">{t('contact.emailText')}</p>
            <p className="mt-4">
              <a
                href={`mailto:${supportEmail}`}
                className="font-medium text-primary-text underline underline-offset-2"
                data-testid="support-email"
              >
                {supportEmail}
              </a>
            </p>
          </section>
          <section
            aria-labelledby="contact-app"
            className="rounded-xl border border-border bg-surface p-6"
          >
            <h2 id="contact-app" className="text-lg font-semibold">
              {t('contact.customerTitle')}
            </h2>
            <p className="mt-2 text-muted">{t('contact.customerText')}</p>
            <p className="mt-4">
              <a
                href={appLinks.help}
                className={`${buttonClass('secondary')} h-auto! min-h-10 whitespace-normal! py-2 text-center`}
                data-testid="contact-app-help"
              >
                {t('contact.customerLink')}
              </a>
            </p>
          </section>
          <section
            aria-labelledby="contact-guides"
            className="rounded-xl border border-border bg-surface p-6"
          >
            <h2 id="contact-guides" className="text-lg font-semibold">
              {t('contact.guidesTitle')}
            </h2>
            <p className="mt-2 text-muted">{t('contact.guidesText')}</p>
            <p className="mt-4">
              <Link href={guidesHref(lang)} className={buttonClass('secondary')}>
                {t('common.openGuides')}
              </Link>
            </p>
          </section>
        </div>
        <address className="mt-10 text-base not-italic text-muted">
          {companyName}
          <br />
          {contactAddress}
          {companyCin ? (
            <>
              <br />
              <span data-testid="company-cin">{t('footer.cin', { cin: companyCin })}</span>
            </>
          ) : null}
        </address>
      </Container>
    </>
  );
}
