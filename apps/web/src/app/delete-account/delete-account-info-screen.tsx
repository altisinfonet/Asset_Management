'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { AuthCard, AuthCardFooter, AuthLayout, authLinkClass } from '@/components/auth/auth-layout';
import { useT } from '@/i18n';
import { useSupportEmail } from '@/lib/public-settings';
import { routes } from '@/lib/routes';

/** Days between the switch-off and the erasure (`ACCOUNT_DELETION_GRACE_DAYS`, ED-80); the page is static. */
const GRACE_DAYS = 7;

/**
 * The public page "Delete your Axemtra account" (M6-MOBL-02, ED-80): how (in the app, on the web, by email),
 * what is deleted, what is kept, how long it takes. No sign-in, and it reads in full without the API: Google Play needs a web link that works
 * without the app. DRAFT FOR THE LAWYER: the texts (`deleteAccountInfo` in i18n/messages/account-deletion.ts) are
 * plain, factual drafts the founder's lawyer finalises (F-11, F-31); the page says so.
 */
export function DeleteAccountInfoScreen() {
  const t = useT();
  // ED-83, ED-101: the one support address of the web, the phone app and the API, which the operator can change
  const email = useSupportEmail();
  const mail = (
    <a href={`mailto:${email}`} className="text-primary-text underline underline-offset-2">
      {email}
    </a>
  );
  const section = (id: string, heading: string, body: ReactNode) => (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <h2 id={id} className="text-lg font-semibold">
        {heading}
      </h2>
      {body}
    </section>
  );
  const [before, after] = t('deleteAccountInfo.howEmail', { email: '\u0000' }).split('\u0000');
  const [contactBefore, contactAfter] = t('deleteAccountInfo.contact', { email: '\u0000' }).split(
    '\u0000',
  );
  return (
    <AuthLayout>
      <AuthCard
        title={t('deleteAccountInfo.title')}
        description={t('deleteAccountInfo.intro')}
        wide
      >
        <p className="rounded-md bg-sunken px-3 py-2 text-sm text-muted">
          {t('deleteAccountInfo.draft')}
        </p>
        {section(
          'delete-how',
          t('deleteAccountInfo.howHeading'),
          <ul className="list-disc ps-5 text-base">
            <li>{t('deleteAccountInfo.howApp')}</li>
            <li>{t('deleteAccountInfo.howWeb')}</li>
            <li>{t('deleteAccountInfo.howOthers')}</li>
            <li>
              {before}
              {mail}
              {after}
            </li>
          </ul>,
        )}
        {section(
          'delete-deleted',
          t('deleteAccountInfo.deletedHeading'),
          <ul className="list-disc ps-5 text-base">
            <li>{t('deleteAccountInfo.deletedNow')}</li>
            <li>{t('deleteAccountInfo.deletedLater', { days: GRACE_DAYS })}</li>
          </ul>,
        )}
        {section(
          'delete-kept',
          t('deleteAccountInfo.keptHeading'),
          <p className="text-base">{t('deleteAccountInfo.kept')}</p>,
        )}
        {section(
          'delete-timing',
          t('deleteAccountInfo.timingHeading'),
          <p className="text-base">{t('deleteAccountInfo.timing', { days: GRACE_DAYS })}</p>,
        )}
        {section(
          'delete-admin',
          t('deleteAccountInfo.adminHeading'),
          <p className="text-base">{t('deleteAccountInfo.admin')}</p>,
        )}
        {section(
          'delete-contact',
          t('deleteAccountInfo.contactHeading'),
          <p className="text-base">
            {contactBefore}
            {mail}
            {contactAfter}
          </p>,
        )}
        <AuthCardFooter>
          <Link href={routes.login} className={authLinkClass}>
            {t('deleteAccountInfo.signIn')}
          </Link>
        </AuthCardFooter>
      </AuthCard>
    </AuthLayout>
  );
}
