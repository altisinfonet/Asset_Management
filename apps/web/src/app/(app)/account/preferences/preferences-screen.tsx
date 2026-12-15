'use client';

import { PersonalLanguage } from '@/components/account/personal-language';
import { PersonalTimeZone } from '@/components/account/personal-time-zone';
import { PageHeader } from '@/components/page-header';
import { PageTitle } from '@/components/page-title';
import { useI18n } from '@/i18n';

/**
 * Account > Preferences (0.8.1): the person's own language and regional format (ED-87) and time zone (ED-84). They
 * were on Account > Security until 0.8.0; they are how the app is shown to the person, not how the account is
 * protected. A support session sees neither section (each returns nothing then).
 */
export function PreferencesScreen() {
  const { t } = useI18n();
  return (
    <>
      <PageTitle title={t('accountPreferences.title')} />
      <PageHeader
        title={t('accountPreferences.title')}
        description={t('accountPreferences.description')}
      />
      <div className="flex max-w-3xl flex-col gap-6">
        <PersonalLanguage />
        <PersonalTimeZone />
      </div>
    </>
  );
}
