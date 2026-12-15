import type { ReactNode } from 'react';
import { appLinks, siteConfig } from '@site/config';
import { Container, DraftBanner, PageHeader } from '@/components/ui';
import { GRACE_DAYS } from '@/content/delete-account';
import { getTranslator, type SiteLanguage } from '@/i18n';
import { pageMetadata } from '@/lib/seo';

export function deleteAccountMetadata(lang: SiteLanguage) {
  const { t } = getTranslator(lang);
  return pageMetadata({
    lang,
    path: '/delete-account/',
    title: t('deleteAccount.title'),
    description: t('deleteAccount.intro'),
  });
}

function Section({ id, heading, children }: { id: string; heading: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="mt-8">
      <h2 id={id} className="text-xl font-semibold">
        {heading}
      </h2>
      <div className="mt-3">{children}</div>
    </section>
  );
}

/**
 * The public "Delete your account" page: the web link for the App Store and Google Play listings (the web app keeps
 * its own /delete-account). English texts: src/content/delete-account.ts, a copy of the app's; DRAFT FOR THE LAWYER.
 */
export function DeleteAccountView({ lang }: { lang: SiteLanguage }) {
  const { t: translate, rich } = getTranslator(lang);
  const t = (key: string) => translate(`deleteAccount.${key}`, { days: GRACE_DAYS });
  const email = (
    <a
      href={`mailto:${siteConfig.supportEmail}`}
      className="text-primary-text underline underline-offset-2"
    >
      {siteConfig.supportEmail}
    </a>
  );
  const withEmail = (key: string) => rich(`deleteAccount.${key}`, { email }, { days: GRACE_DAYS });
  return (
    <>
      <DraftBanner marker={translate('legal.draftMarker')}>{t('draft')}</DraftBanner>
      <PageHeader title={t('title')} lead={t('intro')} />
      <Container className="py-10 sm:py-14">
        <div className="max-w-[72ch] text-md">
          <Section id="delete-how" heading={t('howHeading')}>
            <ul className="flex list-disc flex-col gap-2 pl-5">
              <li>{t('howApp')}</li>
              <li>{t('howWeb')}</li>
              <li>{t('howOthers')}</li>
              <li>{withEmail('howEmail')}</li>
            </ul>
          </Section>
          <Section id="delete-deleted" heading={t('deletedHeading')}>
            <ul className="flex list-disc flex-col gap-2 pl-5">
              <li>{t('deletedNow')}</li>
              <li>{t('deletedLater')}</li>
            </ul>
          </Section>
          <Section id="delete-kept" heading={t('keptHeading')}>
            <p>{t('kept')}</p>
          </Section>
          <Section id="delete-timing" heading={t('timingHeading')}>
            <p>{t('timing')}</p>
          </Section>
          <Section id="delete-admin" heading={t('adminHeading')}>
            <p>{t('admin')}</p>
          </Section>
          <Section id="delete-contact" heading={t('contactHeading')}>
            <p>{withEmail('contact')}</p>
          </Section>
          <p className="mt-10">
            <a
              href={appLinks.login}
              className="font-medium text-primary-text underline underline-offset-2"
            >
              {t('signIn')}
            </a>
          </p>
        </div>
      </Container>
    </>
  );
}
