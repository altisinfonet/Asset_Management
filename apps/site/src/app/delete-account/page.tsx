import type { ReactNode } from 'react';
import { appLinks, siteConfig } from '@site/config';
import { Container, DraftBanner, PageHeader } from '@/components/ui';
import { deleteAccountText, GRACE_DAYS, type DeleteAccountKey } from '@/content/delete-account';
import { pageMetadata } from '@/lib/seo';

/** The text with the product name, the support mailbox and the grace period filled in. */
function t(key: DeleteAccountKey): string {
  return deleteAccountText[key]
    .split('{product}')
    .join(siteConfig.productName)
    .split('{days}')
    .join(String(GRACE_DAYS));
}

export const metadata = pageMetadata({
  path: '/delete-account/',
  title: t('title'),
  description: t('intro'),
});

/** "{email}" in a text as a mailto link. */
function withEmail(key: DeleteAccountKey): ReactNode {
  const [before, after] = t(key).split('{email}');
  return (
    <>
      {before}
      <a
        href={`mailto:${siteConfig.supportEmail}`}
        className="text-primary-text underline underline-offset-2"
      >
        {siteConfig.supportEmail}
      </a>
      {after}
    </>
  );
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
 * its own /delete-account). Texts: src/content/delete-account.ts, a copy of the app's, DRAFT FOR THE LAWYER.
 */
export default function DeleteAccountPage() {
  return (
    <>
      <DraftBanner>{t('draft')}</DraftBanner>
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
              Sign in to delete your account
            </a>
          </p>
        </div>
      </Container>
    </>
  );
}
