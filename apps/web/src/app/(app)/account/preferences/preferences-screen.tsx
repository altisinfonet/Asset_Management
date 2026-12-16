'use client';

import Link from 'next/link';
import { PersonalLanguage } from '@/components/account/personal-language';
import { PersonalTimeZone } from '@/components/account/personal-time-zone';
import { PageHeader } from '@/components/page-header';
import { PageTitle } from '@/components/page-title';
import { useI18n } from '@/i18n';
import { useAuth } from '@/lib/auth/auth-context';
import { routes } from '@/lib/routes';

/**
 * Account > Preferences (0.8.1): the person's own language and regional format (ED-87) and time zone (ED-84). They
 * were on Account > Security until 0.8.0; they are how the app is shown to the person, not how the account is
 * protected. A support session sees neither section (each returns nothing then).
 *
 * 0.8.2: one line at the top says these are only the person's own and that the organisation's settings still decide
 * what is due and when reminders go out; an Administrator (`organisation:manage`) gets a link to Settings >
 * Organisation, where the defaults these follow are set.
 */
export function PreferencesScreen() {
  const { t } = useI18n();
  const { can } = useAuth();
  return (
    <>
      <PageTitle title={t('accountPreferences.title')} />
      <PageHeader
        title={t('accountPreferences.title')}
        description={t('accountPreferences.description')}
      />
      <div className="flex max-w-3xl flex-col gap-6">
        <p className="text-base text-muted" data-testid="preferences-scope">
          {t('accountPreferences.scope')}
          {can('organisation:manage') ? (
            <>
              {' '}
              <Link
                href={routes.settings('organisation')}
                className="font-medium text-primary-text underline underline-offset-2"
              >
                {t('accountPreferences.organisationLink')}
              </Link>
            </>
          ) : null}
        </p>
        <PersonalLanguage />
        <PersonalTimeZone />
      </div>
    </>
  );
}
